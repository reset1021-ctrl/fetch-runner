#!/usr/bin/env python3
"""変動検知（supplier-watch）GitHub Actions 版の入口。

形は supplier-full の actions_entry.py と同じ:
- 状態の正本は Drive の状態フォルダ。開始時に落とし、終わりに戻す。
- 公開ログには段階マーカーと件数だけを出す（値段・URL・品番は出さない）。
- 認証は Workload Identity 連携の既定認証（鍵は置かない）。

1回の実行（1店分）で行うこと:
  1. 状態ファイル（targets.csv / state.json / runs.json / stops.json /
     diffs.jsonl / accepted.json）を Drive から作業フォルダへ落とす
     （ALL モードでは最初に1回だけ落とし、店ごとに使い回す）。
  2. 対象店の「前回 accepted の state」を控える（関門の before）。
  3. vendor/supplier_watch.py を対象店だけ実行する（作業フォルダ内で）。
     実行が長い店では、巡回の途中でも10分ごとに「生きている印」を
     書き直す（last_ok_at が進み続けるように）。
  4. おかしさの関門（sanity_gate.py）で今回の結果を判定する。
     - 通れば: state 等を Drive へ戻し、accepted.json のその店を進める。
     - 当たれば: 本体 state は戻さない（前回 accepted のまま）。
       今回の state は記録用に quarantine 名で Drive へ置き、
       緊急タブ（設定時）へ異常の行を書く。作業フォルダ内の state 等は
       実行前の控えへ戻す（ALL モードで次の店へ汚染を持ち越さない）。
  5. どちらの場合も「生きている印」（supplier-watch__alive-github.json）を
     Drive へ書く。last_ok_at は巡回が書いた alive.json の値をそのまま使う。
  6. 予算を使い切って巡回を打ち切った場合は、その店は失敗として扱い、
     state は戻さず accepted も進めない（印だけは書く）。

使い方:
  python3 supplier_watch_gh.py --shop BIFFI [--budget-min 45] [--dry-run]
  python3 supplier_watch_gh.py --shop ALL [--budget-min 330]
    ALL は全店ローテーション: accepted.json の古い店から順に回し、
    予算が尽きたら次の実行へ持ち越す（定時実行の正本はこちら）。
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
import csv
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sanity_gate import evaluate_shop  # noqa: E402

JST = timezone(timedelta(hours=9))
STATE_FILES = ["targets.csv", "state.json", "runs.json", "stops.json",
               "diffs.jsonl", "accepted.json"]
STAMP_NAME = "supplier-watch__alive-github.json"
# 関門で弾かれた時に作業フォルダへ戻す対象（店の実行前の控えを取る）。
# stops.json は当日停止の安全記録なので戻さない（単店モードで Drive へ
# 戻さないのと同じ扱いを、作業フォルダ内でも維持する）。
SNAPSHOT_FILES = ["state.json", "diffs.jsonl", "runs.json"]
# 巡回中に印を書き直す間隔（秒）。読み手の閾値30分より十分短く置く。
STAMP_REFRESH_SEC = 600
# ALL モードで次の店を始めるのに必要な残り予算（秒）。
MIN_SHOP_BUDGET_SEC = 480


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


ADD_PREFIX = "supplier-watch__add-"


def merge_rows(rows, adds):
    """見張り表へ足す行を重なりなしで混ぜる（純粋関数）。戻り: (足す行, 飛ばした理由ごとの数)。
    同じ商品番号、または出品中の同じ店・同じ品番（記録の鍵が同じ）があれば足さない。"""
    norm = lambda s: "".join(c for c in (s or "").upper() if c.isascii() and c.isalnum())
    ids = {r.get("buyma_id") for r in rows if r.get("buyma_id")}
    keys = {(r.get("shop"), norm(r.get("sku"))) for r in rows if r.get("source") == "出品中"}
    shops = {r.get("shop") for r in rows if r.get("shop")}
    out, skip = [], {"id": 0, "key": 0, "bad": 0, "swap": 0}
    for a in adds:
        k = (a.get("shop"), norm(a.get("sku")))
        if (not a.get("buyma_id") or k[0] not in shops or not k[1]
                or not str(a.get("supplier_url") or "").startswith("https://")):
            skip["bad"] += 1
        elif a["buyma_id"] in ids:
            skip["id"] += 1
        elif k in keys:
            # 出し直しで商品番号だけ変わった物：足す行の replace_id が今の行の番号と同じ時だけ、番号と住所を入れ替える
            old = [r for r in rows if r.get("source") == "出品中" and a.get("replace_id")
                   and r.get("buyma_id") == a["replace_id"] and (r.get("shop"), norm(r.get("sku"))) == k]
            if old:
                old[0].update({c: a[c] for c in ("buyma_id", "name", "supplier_url")})
                ids.add(a["buyma_id"])
                skip["swap"] += 1
            else:
                skip["key"] += 1
        else:
            ids.add(a["buyma_id"])
            keys.add(k)
            out.append(a)
    return out, skip


def add_targets(drive, folder_id, root):
    """状態フォルダの supplier-watch__add-*.csv を targets.csv へ足す。何度読んでも二重にならない。
    巡回の終わりに targets.csv も Drive へ戻すので、外から直接書くと消える。そのため足す物は別の
    ファイルで受け取り、ここで混ぜる（2027-01-02）。失敗しても巡回は今までの表で続ける。"""
    path = os.path.join(root, "targets.csv")
    try:
        r = drive.drive.files().list(
            q=f"name contains '{ADD_PREFIX}' and '{folder_id}' in parents and trashed = false",
            fields="files(id,name)").execute()
        names = sorted({f["name"] for f in r.get("files") or [] if f["name"].startswith(ADD_PREFIX)})
        if not names:
            return 0
        with open(path, encoding="utf-8-sig", newline="") as f:
            rd = csv.DictReader(f)
            cols, rows = rd.fieldnames, list(rd)
        adds = []
        for i, n in enumerate(names):
            p = os.path.join(root, f"add-{i}.csv")
            if drive.download(folder_id, n, p):
                with open(p, encoding="utf-8-sig", newline="") as f:
                    adds += list(csv.DictReader(f))
        new, skip = merge_rows(rows, adds)
        if new or skip["swap"]:
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, cols, extrasaction="ignore", restval="")
                w.writeheader()
                w.writerows(rows + new)
            os.replace(tmp, path)
        marker(stage="add-targets", ok=True, read=len(adds), added=len(new), skip=skip, total=len(rows) + len(new))
        return len(new)
    except Exception as e:
        marker(stage="add-targets", ok=False, why=type(e).__name__)
        return 0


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


def rotation_order(targets_path, accepted):
    """全店ローテーションの順番（純粋関数）。

    targets.csv の「出品中」行（URL あり）に出てくる店を、初出順を土台に:
      1. accepted に無い店（まだ GitHub 側で通っていない店）を先に
      2. 次に accepted の時刻が古い店から
    の順で返す。
    """
    shops = []
    try:
        with open(targets_path, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                if r.get("source") != "出品中":
                    continue
                if not (r.get("supplier_url") or "").strip():
                    continue
                s = r.get("shop") or ""
                if s and s not in shops:
                    shops.append(s)
    except Exception:
        return []
    accepted = accepted or {}

    def key(item):
        idx, shop = item
        at = (accepted.get(shop) or {}).get("at") or ""
        return (0, "", idx) if not at else (1, at, idx)

    return [s for _, s in sorted(enumerate(shops), key=key)]


def _snapshot(root):
    snap = {}
    for name in SNAPSHOT_FILES:
        p = os.path.join(root, name)
        if os.path.exists(p):
            with open(p, "rb") as f:
                snap[name] = f.read()
    return snap


def _restore(root, snap):
    for name, data in snap.items():
        with open(os.path.join(root, name), "wb") as f:
            f.write(data)


def _write_stamp(drive, folder_id, root, shop, gate=None):
    """印を Drive へ書く。戻り値は成功したかどうか。"""
    alive = load_json(os.path.join(root, "alive.json"), {})
    stamp = build_stamp(alive, gate, shop, now_iso())
    stamp_path = os.path.join(root, "stamp.json")
    with open(stamp_path, "w", encoding="utf-8") as f:
        json.dump(stamp, f, ensure_ascii=False)
    try:
        drive.upload(folder_id, STAMP_NAME, stamp_path)
        marker(stage="stamp", ok=True, shop=shop,
               last_ok_at=stamp["last_ok_at"])
        return True
    except Exception as e:
        marker(stage="stamp", ok=False, shop=shop, why=str(e)[:80])
        return False


def _run_patrol(root, shop, budget_sec, drive, folder_id, dry_run):
    """vendor の巡回を子プロセスで回す。戻り: (returncode, timed_out)。

    実行中は STAMP_REFRESH_SEC ごとに印を書き直し、Drive 上の
    last_ok_at が長い店でも進み続けるようにする（dry-run では書かない）。
    予算を使い切ったら子プロセスを止めて timed_out=True を返す。
    """
    out_path = os.path.join(root, "run-output.log")
    with open(out_path, "w", encoding="utf-8") as out:
        proc = subprocess.Popen(
            [sys.executable, "supplier_watch.py", "--shop", shop,
             "--source", "出品中", "--force"],
            cwd=root, stdout=out, stderr=subprocess.STDOUT, text=True)
        started = time.time()
        last_refresh = started
        timed_out = False
        while True:
            rc = proc.poll()
            if rc is not None:
                break
            now = time.time()
            if now - started > budget_sec:
                timed_out = True
                proc.kill()
                rc = proc.wait()
                break
            if (drive is not None and not dry_run
                    and now - last_refresh >= STAMP_REFRESH_SEC):
                last_refresh = now
                _write_stamp(drive, folder_id, root, shop)
            time.sleep(5)
    return rc, timed_out


def run_one_shop(drive, folder_id, sheet_id, root, shop, budget_sec,
                 dry_run=False):
    """1店分の実行（ダウンロード済みの作業フォルダが前提）。

    戻り: {"shop", "accepted", "ok", "timed_out"}
      ok は「巡回が正常終了し、戻す処理まで失敗が無かった」こと。
    """
    state_path = os.path.join(root, "state.json")
    snap = _snapshot(root)

    # before（前回 accepted の state から対象店分）
    before = shop_items(load_json(state_path, {}), shop)

    # 巡回（対象店だけ・出品中）
    marker(stage="run", shop=shop)
    rc, timed_out = _run_patrol(root, shop, budget_sec, drive, folder_id,
                                dry_run)
    alive = load_json(os.path.join(root, "alive.json"), {})
    marker(stage="run-done", shop=shop, rc=rc, timed_out=timed_out,
           processed=alive.get("processed", 0), ok=alive.get("ok", 0),
           unknown=alive.get("unknown", 0))

    if timed_out:
        # 予算切れの打ち切り: state は進めない。印だけ書いて失敗として返す。
        _restore(root, snap)
        if dry_run:
            marker(stage="dry-run", shop=shop, stamp_written=False)
        else:
            _write_stamp(drive, folder_id, root, shop)
        marker(stage="timeout", shop=shop)
        return {"shop": shop, "accepted": False, "ok": False,
                "timed_out": True}

    # 関門
    after = shop_items(load_json(state_path, {}), shop)
    gate = evaluate_shop(before, after, shop)
    marker(stage="gate", shop=shop, accepted=gate["accepted"],
           hits=[h["gate"] for h in gate["hits"]],
           n_before=gate["metrics"]["n_before"],
           n_after=gate["metrics"]["n_after"])

    if dry_run:
        marker(stage="dry-run", shop=shop, stamp_written=False)
        return {"shop": shop, "accepted": gate["accepted"],
                "ok": rc == 0, "timed_out": False}

    # 印は最初に書く（検知の要が止まらないように。2026-12-21 の初回実行で
    # 隔離アップロードの失敗に巻き込まれて印が書けなかった実績への対処）。
    upload_failed = False
    if not _write_stamp(drive, folder_id, root, shop, gate):
        upload_failed = True

    # 戻す（関門を通った時だけ本体 state を進める）
    if gate["accepted"]:
        accepted = load_json(os.path.join(root, "accepted.json"), {})
        stamp = build_stamp(alive, gate, shop, now_iso())
        accepted[shop] = {"at": now_iso(),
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
                    marker(stage="upload", ok=False, shop=shop, file=name,
                           why=str(e)[:80])
        marker(stage="upload", shop=shop, accepted=True)
    else:
        # 隔離ファイルは店ごとの固定名（更新で使い回す）。日付入りの新規作成は
        # 状態フォルダ側でサービスアカウントの作成が 403 になるため。
        # 中身がどの実行の物かは accepted.json と実行ログで追える。
        qname = f"supplier-watch__quarantine-{shop}.json"
        try:
            drive.upload(folder_id, qname, state_path)
        except Exception as e:
            upload_failed = True
            marker(stage="upload", ok=False, shop=shop, file=qname,
                   why=str(e)[:80])
        if sheet_id:
            detail = "; ".join(
                f"{h['gate']}={h['value']} (線 {h['threshold']})"
                for h in gate["hits"])
            try:
                drive.append_sheet_row(sheet_id, "緊急", [
                    now_iso(), shop, "sanity_gate",
                    f"変動検知GitHub版：関門で停止中。{detail}"])
            except Exception as e:
                marker(stage="alert", ok=False, shop=shop,
                       why=str(e)[:80])
        marker(stage="upload", shop=shop, accepted=False, quarantine=qname)
        # 弾かれた結果を次の店へ持ち越さない（作業フォルダを実行前へ戻す）。
        _restore(root, snap)

    return {"shop": shop, "accepted": gate["accepted"],
            "ok": rc == 0 and not upload_failed, "timed_out": False}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shop", required=True,
                    help="対象店（ALL で全店ローテーション）")
    ap.add_argument("--budget-min", type=int, default=45)
    ap.add_argument("--dry-run", action="store_true",
                    help="Drive へ書かない（判定だけ）")
    args = ap.parse_args()

    # 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）。
    # 巡回（仕入れ先への取得）を始める前に止める
    if os.environ.get("PRESENCE_NO_FETCH") == "1":
        print("取得なし（試し）: PRESENCE_NO_FETCH=1 のため仕入れ先を取りに行かない")
        return 0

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
        add_targets(drive, folder_id, root)

    # vendor のプログラム一式を作業フォルダへ（HERE 基準で状態を読むため）
    for name in ("supplier_watch.py", "supplier_check.py"):
        shutil.copy(os.path.join(HERE, "vendor", name),
                    os.path.join(root, name))

    if args.shop != "ALL":
        r = run_one_shop(drive, folder_id, sheet_id, root, args.shop,
                         args.budget_min * 60, dry_run=args.dry_run)
        return 0 if r["ok"] else 1

    # 全店ローテーション
    accepted = load_json(os.path.join(root, "accepted.json"), {})
    order = rotation_order(os.path.join(root, "targets.csv"), accepted)
    if not order:
        marker(stage="rotation", ok=False, why="no shops in targets")
        return 2
    marker(stage="rotation", shops=len(order))
    deadline = time.time() + args.budget_min * 60
    results = []
    for shop in order:
        remaining = deadline - time.time()
        if results and remaining < MIN_SHOP_BUDGET_SEC:
            marker(stage="rotation", budget_out=True,
                   done=len(results), left=len(order) - len(results))
            break
        r = run_one_shop(drive, folder_id, sheet_id, root, shop,
                         max(60, int(remaining)), dry_run=args.dry_run)
        results.append(r)
        if r["timed_out"]:
            break
    ok_any = any(r["accepted"] and r["ok"] for r in results)
    marker(stage="rotation-done", done=len(results),
           accepted=sum(1 for r in results if r["accepted"]),
           shops=len(order))
    return 0 if ok_any else 1


if __name__ == "__main__":
    sys.exit(main())
