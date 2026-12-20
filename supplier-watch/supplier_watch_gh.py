#!/usr/bin/env python3
"""変動検知（supplier-watch）GitHub Actions 版の入口（移行第1段・並行稼働用）。

形は supplier-full の actions_entry.py と同じ:
- 状態の正本は Drive の状態フォルダ。開始時に落とし、終わりに戻す。
- 公開ログには段階マーカーと件数だけを出す（値段・URL・品番は出さない）。
- 認証は Workload Identity 連携の既定認証（鍵は置かない）。

1回の実行で行うこと:
  1. 状態ファイル（targets.csv / state.json / runs.json / stops.json /
     diffs.jsonl / accepted.json）を Drive から作業フォルダへ落とす。
  2. 対象店の「前回 accepted の state」を控える（関門の before）。
  3. vendor/supplier_watch.py を対象店だけ実行する（作業フォルダ内で）。
  4. おかしさの関門（sanity_gate.py）で今回の結果を判定する。
     - 通れば: state 等を Drive へ戻し、accepted.json のその店を進める。
     - 当たれば: 本体 state は戻さない（前回 accepted のまま）。
       今回の state は記録用に quarantine 名で Drive へ置き、
       緊急タブ（設定時）へ異常の行を書く。
  5. どちらの場合も「生きている印」（supplier-watch__alive-github.json）を
     Drive へ書く。last_ok_at は巡回が書いた alive.json の値をそのまま使う。

使い方:
  python3 supplier_watch_gh.py --shop BIFFI [--budget-min 45] [--dry-run]
  --dry-run は Drive へ何も書かず、関門の判定だけをマーカーで出す
  （作業フォルダに状態が既にある前提のテスト用）。

環境変数:
  SUPPLIER_WATCH_STATE_FOLDER_ID  状態フォルダ（Drive）の ID（必須）
  SUPPLIER_WATCH_SHEET_ID         緊急タブを書くスプレッドシート ID（任意）
  SUPPLIER_WATCH_FILE_IDS         ファイル名→ID の対応 JSON（任意。
                                  ファイルの特定は ID を優先する）
  SUPPLIER_WATCH_ROOT             作業フォルダ（既定: ./gh-state）
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sanity_gate import evaluate_shop  # noqa: E402

JST = timezone(timedelta(hours=9))
STATE_FILES = ["targets.csv", "state.json", "runs.json", "stops.json",
               "diffs.jsonl", "accepted.json"]
STAMP_NAME = "supplier-watch__alive-github.json"


def now_iso():
    return datetime.now(JST).isoformat(timespec="seconds")


def marker(**kv):
    """公開ログ向けの唯一の出力。件数と段階だけ（値段・URL・品番は出さない）。"""
    print("MARKER " + json.dumps(kv, ensure_ascii=False), flush=True)


def file_ids():
    """Drive 上のファイル名→ID の対応（環境変数 SUPPLIER_WATCH_FILE_IDS）。

    設定の置き場所はここ1か所。壊れた JSON の時は空として扱い、
    名前検索（最新の1件）へ倒す。
    """
    try:
        m = json.loads(os.environ.get("SUPPLIER_WATCH_FILE_IDS") or "{}")
        return m if isinstance(m, dict) else {}
    except Exception:
        return {}


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


class Drive:
    """actions_entry.py と同じ作りの最小 Drive クライアント。"""

    def __init__(self):
        from google.auth import default as ga_default
        from googleapiclient.discovery import build
        creds, _ = ga_default(scopes=[
            "https://www.googleapis.com/auth/drive",
            "https://www.googleapis.com/auth/spreadsheets"])
        self.drive = build("drive", "v3", credentials=creds,
                           cache_discovery=False)
        self.sheets = build("sheets", "v4", credentials=creds,
                            cache_discovery=False)

    def _find(self, folder_id, name):
        # ファイルの特定は ID を優先する（設定は環境変数
        # SUPPLIER_WATCH_FILE_IDS＝{"Drive上の名前": "ファイルID"} の JSON。
        # ワークフローの env に1か所だけ書く）。名前検索だと同名の重複の
        # どれを読むか決まらない事故があったため（2026-12-21 の穴対応）。
        # ID が無い名前だけ名前検索へ倒し、その場合も更新時刻が最新の
        # 1件に決める（先頭の1件を無条件に掴まない）。
        fid = file_ids().get(name)
        if fid:
            return fid
        q = (f"name = '{name}' and '{folder_id}' in parents "
             "and trashed = false")
        r = self.drive.files().list(
            q=q, fields="files(id,name,modifiedTime)").execute()
        files = r.get("files") or []
        if not files:
            return None
        files.sort(key=lambda f: f.get("modifiedTime") or "", reverse=True)
        return files[0]["id"]

    def download(self, folder_id, name, local_path):
        fid = self._find(folder_id, name)
        if not fid:
            return False
        from googleapiclient.http import MediaIoBaseDownload
        import io
        req = self.drive.files().get_media(fileId=fid)
        buf = io.BytesIO()
        dl = MediaIoBaseDownload(buf, req)
        done = False
        while not done:
            _, done = dl.next_chunk()
        with open(local_path, "wb") as f:
            f.write(buf.getvalue())
        return True

    def upload(self, folder_id, name, local_path):
        """アップロード（大きめのファイルは resumable＋再試行）。

        2026-12-21 初回実行で、関門の隔離ファイル（state 1.4MB）の
        一括アップロードが BrokenPipe で落ち、印まで書けなかった実績への
        対処。再試行は最大3回、間隔は少しずつ広げる。
        """
        import time
        from googleapiclient.http import MediaFileUpload
        size = os.path.getsize(local_path)
        resumable = size > 256 * 1024
        last_err = None
        for attempt in range(3):
            try:
                media = MediaFileUpload(local_path, resumable=resumable)
                fid = self._find(folder_id, name)
                if fid:
                    req = self.drive.files().update(
                        fileId=fid, media_body=media)
                else:
                    req = self.drive.files().create(
                        body={"name": name, "parents": [folder_id]},
                        media_body=media, fields="id")
                if resumable:
                    resp = None
                    while resp is None:
                        _, resp = req.next_chunk()
                else:
                    # 非 resumable は execute() で送る。next_chunk() を呼ぶと
                    # 内部の resumable が None で落ちる（2026-12-21 実績）。
                    resp = req.execute()
                return fid or resp["id"]
            except Exception as e:
                last_err = e
                if attempt < 2:
                    time.sleep(5 * (attempt + 1))
        raise last_err

    def append_sheet_row(self, sheet_id, tab, row):
        self.sheets.spreadsheets().values().append(
            spreadsheetId=sheet_id, range=f"'{tab}'!A1",
            valueInputOption="RAW", body={"values": [row]}).execute()


def shop_items(state, shop):
    """state.json から1店分を関門の入力形 {key: {price, sku, in_stock}} にする。"""
    out = {}
    for key, v in (state or {}).items():
        if v.get("shop") != shop:
            continue
        out[key] = {"price": v.get("price_avail_min"),
                    "sku": v.get("sku") or "",
                    "in_stock": v.get("in_stock")}
    return out


def build_stamp(alive, gate, shop, stamp_at):
    alive = alive or {}
    return {
        "source": "github-actions",
        "stamp_at": stamp_at,
        "last_ok_at": alive.get("last_ok_at") or alive.get("at") or "",
        "heartbeat_at": alive.get("heartbeat_at") or "",
        "started_at": alive.get("started_at") or "",
        "shop": shop,
        "processed": alive.get("processed", 0),
        "ok": alive.get("ok", 0),
        "unknown": alive.get("unknown", 0),
        "finished": bool(alive.get("finished", False)),
        "gate_accepted": gate.get("accepted") if gate else None,
        "gate_hits": [h["gate"] for h in (gate or {}).get("hits", [])],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shop", required=True, help="対象店（並行稼働は1店だけ）")
    ap.add_argument("--budget-min", type=int, default=45)
    ap.add_argument("--dry-run", action="store_true",
                    help="Drive へ書かない（判定だけ）")
    args = ap.parse_args()

    folder_id = os.environ.get("SUPPLIER_WATCH_STATE_FOLDER_ID", "")
    sheet_id = os.environ.get("SUPPLIER_WATCH_SHEET_ID", "")
    root = os.environ.get("SUPPLIER_WATCH_ROOT",
                          os.path.join(HERE, "gh-state"))
    os.makedirs(root, exist_ok=True)
    # vendor 側が ~/hooks/state へ書く経路の受け皿（GitHub では記録用に残す）
    os.makedirs(os.path.expanduser("~/hooks/state"), exist_ok=True)

    drive = None if args.dry_run else Drive()
    if not args.dry_run and not folder_id:
        marker(stage="config", ok=False, why="SUPPLIER_WATCH_STATE_FOLDER_ID unset")
        return 2

    # 1) 状態を落とす
    if drive:
        for name in STATE_FILES:
            drive.download(folder_id, f"supplier-watch__{name}",
                           os.path.join(root, name))
        marker(stage="download", ok=True)

    # vendor のプログラム一式を作業フォルダへ（HERE 基準で状態を読むため）
    for name in ("supplier_watch.py", "supplier_check.py"):
        shutil.copy(os.path.join(HERE, "vendor", name),
                    os.path.join(root, name))

    # 2) before（前回 accepted の state から対象店分）
    state_path = os.path.join(root, "state.json")
    before = shop_items(load_json(state_path, {}), args.shop)

    # 3) 巡回（対象店だけ・出品中）
    marker(stage="run", shop=args.shop)
    proc = subprocess.run(
        [sys.executable, "supplier_watch.py", "--shop", args.shop,
         "--source", "出品中", "--force"],
        cwd=root, timeout=args.budget_min * 60,
        capture_output=True, text=True)
    with open(os.path.join(root, "run-output.log"), "w", encoding="utf-8") as f:
        f.write(proc.stdout or "")
        f.write("\n--- stderr ---\n")
        f.write(proc.stderr or "")
    alive = load_json(os.path.join(root, "alive.json"), {})
    marker(stage="run-done", rc=proc.returncode,
           processed=alive.get("processed", 0), ok=alive.get("ok", 0),
           unknown=alive.get("unknown", 0))

    # 4) 関門
    after = shop_items(load_json(state_path, {}), args.shop)
    gate = evaluate_shop(before, after, args.shop)
    marker(stage="gate", accepted=gate["accepted"],
           hits=[h["gate"] for h in gate["hits"]],
           n_before=gate["metrics"]["n_before"],
           n_after=gate["metrics"]["n_after"])

    stamp = build_stamp(alive, gate, args.shop, now_iso())
    if args.dry_run:
        marker(stage="dry-run", stamp_written=False)
        return 0 if proc.returncode == 0 else 1

    # 印は最初に書く（検知の要が止まらないように。2026-12-21 の初回実行で
    # 隔離アップロードの失敗に巻き込まれて印が書けなかった実績への対処）。
    stamp_path = os.path.join(root, "stamp.json")
    with open(stamp_path, "w", encoding="utf-8") as f:
        json.dump(stamp, f, ensure_ascii=False)
    upload_failed = False
    try:
        drive.upload(folder_id, STAMP_NAME, stamp_path)
        marker(stage="stamp", ok=True, last_ok_at=stamp["last_ok_at"])
    except Exception as e:
        upload_failed = True
        marker(stage="stamp", ok=False, why=str(e)[:80])

    # 5) 戻す（関門を通った時だけ本体 state を進める）
    if gate["accepted"]:
        accepted = load_json(os.path.join(root, "accepted.json"), {})
        accepted[args.shop] = {"at": now_iso(),
                               "last_ok_at": stamp["last_ok_at"]}
        with open(os.path.join(root, "accepted.json"), "w",
                  encoding="utf-8") as f:
            json.dump(accepted, f, ensure_ascii=False)
        for name in STATE_FILES:
            p = os.path.join(root, name)
            if os.path.exists(p):
                try:
                    drive.upload(folder_id, f"supplier-watch__{name}", p)
                except Exception as e:
                    upload_failed = True
                    marker(stage="upload", ok=False, file=name,
                           why=str(e)[:80])
        marker(stage="upload", accepted=True)
    else:
        # 隔離ファイルは店ごとの固定名（更新で使い回す）。日付入りの新規作成は
        # 状態フォルダ側でサービスアカウントの作成が 403 になるため。
        # 中身がどの実行の物かは accepted.json と実行ログで追える。
        qname = f"supplier-watch__quarantine-{args.shop}.json"
        try:
            drive.upload(folder_id, qname, state_path)
        except Exception as e:
            upload_failed = True
            marker(stage="upload", ok=False, file=qname,
                   why=str(e)[:80])
        if sheet_id:
            detail = "; ".join(
                f"{h['gate']}={h['value']} (線 {h['threshold']})"
                for h in gate["hits"])
            try:
                drive.append_sheet_row(sheet_id, "緊急", [
                    now_iso(), args.shop, "sanity_gate",
                    f"変動検知GitHub版：関門で停止中。{detail}"])
            except Exception as e:
                marker(stage="alert", ok=False, why=str(e)[:80])
        marker(stage="upload", accepted=False, quarantine=qname)

    return 0 if (proc.returncode == 0 and not upload_failed) else 1


if __name__ == "__main__":
    sys.exit(main())
