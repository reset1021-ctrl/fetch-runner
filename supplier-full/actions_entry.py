#!/usr/bin/env python3
"""supplier-full を GitHub Actions で回すための入口（移行準備・未有効化）。

設計（競合確認の第2層と同じ考え方）:
- 状態の正本は Google Drive の状態フォルダ。開始時に必要な分だけ落とし、
  店が1つ終わるたびにその場で Drive へ戻す。ジョブが途中で止まっても、
  次の定時実行が「現在の巡回でまだ終わっていない店」から続きを始める。
- 1巡の単位は暦日ではなく「巡回番号」。進み具合は cycle_state.json
  （巡回番号・その巡回の対象店・完了した店）に持ち、1巡が全部終わったら
  次の巡回が始まる（目標は1〜2時間ごとに全件を取り直す形）。
  日報1行と italist 未取得リストだけは日付単位の集計として残す。
- 店設定（shops.json）の正本は Drive 状態フォルダに置く。開始時に
  取得して自ディレクトリの shops.json を置き換えてから使うので、
  リポジトリ側に控えは持たない（同梱の shops.json は Drive に正本が
  無い初回だけ投入する種）。Drive 側が壊れた JSON の場合は実行を止める。
- supplier_full.py の標準出力・標準エラーはファイルに捕捉して Drive の
  logs/ へ送るだけ。Actions のログには段階マーカー
  （[supplier-full] phase=... shop=... status=...）しか出さない。
  値段・原価・利益・取得結果の中身はログにもリポジトリにも出さない。
- 認証は ADC（google-github-actions/auth の Workload Identity 連携）。
  鍵ファイル・トークンの直書きはしない。ID 類は環境変数で受ける
  （既存ワークフローでもシート ID は平文 env が前例。鍵ではない）。

環境変数:
  SUPPLIER_FULL_STATE_FOLDER_ID  状態フォルダ（Drive）の ID（必須）
  SUPPLIER_FULL_SHEET_ID         日報・緊急タブを書くスプレッドシート ID（任意。
                                 無い場合は Drive 側ファイルのみ書く）
  SUPPLIER_FULL_ORDER_SHEET_ID   注文一覧シートの ID（任意。日報の1行に
                                 注文の見張りの最終成功を載せるために読む。
                                 未設定・読めない場合は「読めない」と明記する）
  INCLUDE_WEEKLY                 '1' で週1店を曜日に関係なく対象に含める
"""
import argparse, hashlib, io, json, os, subprocess, sys, time
from datetime import datetime, timedelta, timezone

JST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
BODY = os.path.join(HERE, "supplier_full.py")
SMALL_STATE = ["gone_state.json", "stops.json", "runs.jsonl",
               "last-run-summary.json", "cycle_state.json"]
SYNC_DIRS = ["snapshots", "snapshots_sale", "diffs", "diffs_sale",
             "alerts", "unreachable"]
KEEP_SNAPSHOTS = 2          # 店ごとに Drive に残す世代数（差分には直近2つが必要）
SALE_INTERVAL_SEC = 1800    # SALE層の最低間隔（既存ラッパーと同じ30分）

DRIVE_SCOPE = "https://www.googleapis.com/auth/drive"
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"


def now_jst():
    return datetime.now(JST)


def today_jst():
    return now_jst().strftime("%Y-%m-%d")


def marker(**kv):
    """Actions ログに出してよい唯一の形式。値段・件数・中身は入れない。"""
    print("[supplier-full] " + " ".join(f"{k}={v}" for k, v in kv.items()),
          flush=True)


# ---------------------------------------------------------------- Drive

class Drive:
    def __init__(self):
        import google.auth
        from googleapiclient.discovery import build
        creds, _ = google.auth.default(scopes=[DRIVE_SCOPE, SHEETS_SCOPE])
        self.drive = build("drive", "v3", credentials=creds,
                           cache_discovery=False)
        self.sheets = build("sheets", "v4", credentials=creds,
                            cache_discovery=False)
        self._folder_cache = {}

    def _list(self, folder_id, name=None):
        q = f"'{folder_id}' in parents and trashed = false"
        if name:
            q += f" and name = '{name}'"
        out, token = [], None
        while True:
            r = self.drive.files().list(
                q=q, fields="nextPageToken, files(id,name,mimeType,modifiedTime)",
                pageToken=token, pageSize=1000).execute()
            out.extend(r.get("files", []))
            token = r.get("nextPageToken")
            if not token:
                return out

    def folder(self, parent_id, name, create=True):
        key = (parent_id, name)
        if key in self._folder_cache:
            return self._folder_cache[key]
        hits = [f for f in self._list(parent_id, name)
                if f["mimeType"] == "application/vnd.google-apps.folder"]
        if hits:
            fid = hits[0]["id"]
        elif create:
            fid = self.drive.files().create(
                body={"name": name, "parents": [parent_id],
                      "mimeType": "application/vnd.google-apps.folder"},
                fields="id").execute()["id"]
        else:
            fid = None
        self._folder_cache[key] = fid
        return fid

    def folder_path(self, root_id, parts, create=True):
        fid = root_id
        for p in parts:
            fid = self.folder(fid, p, create=create)
            if fid is None:
                return None
        return fid

    def download(self, folder_id, name, local_path):
        hits = self._list(folder_id, name)
        if not hits:
            return False
        from googleapiclient.http import MediaIoBaseDownload
        req = self.drive.files().get_media(fileId=hits[0]["id"])
        os.makedirs(os.path.dirname(local_path), exist_ok=True)
        with io.FileIO(local_path, "wb") as fh:
            dl = MediaIoBaseDownload(fh, req, chunksize=8 * 1024 * 1024)
            done = False
            while not done:
                _, done = dl.next_chunk()
        return True

    def upload(self, folder_id, name, local_path):
        from googleapiclient.http import MediaFileUpload
        media = MediaFileUpload(local_path, resumable=True)
        hits = self._list(folder_id, name)
        if hits:
            self.drive.files().update(fileId=hits[0]["id"],
                                      media_body=media).execute()
            return hits[0]["id"]
        return self.drive.files().create(
            body={"name": name, "parents": [folder_id]},
            media_body=media, fields="id").execute()["id"]

    def delete(self, file_id):
        self.drive.files().delete(fileId=file_id).execute()


# ---------------------------------------------------------------- 状態同期

def md5_of(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class StateSync:
    """Drive 状態フォルダ ⇄ ローカル root の同期。manifest は relpath→md5。"""

    def __init__(self, drive, folder_id, root):
        self.d = drive
        self.fid = folder_id
        self.root = root
        self.manifest = {}

    def _local(self, rel):
        return os.path.join(self.root, rel)

    def pull_small_state(self):
        for name in SMALL_STATE:
            lp = self._local(name)
            if self.d.download(self.fid, name, lp):
                self.manifest[name] = md5_of(lp)

    def pull_snapshots(self, shop):
        for ns in ("snapshots", "snapshots_sale"):
            df = self.d.folder_path(self.fid, [ns, shop], create=False)
            if not df:
                continue
            files = sorted(self.d._list(df), key=lambda f: f["name"],
                           reverse=True)
            for f in files[:KEEP_SNAPSHOTS]:
                rel = f"{ns}/{shop}/{f['name']}"
                lp = self._local(rel)
                if self.d.download(df, f["name"], lp):
                    self.manifest[rel] = md5_of(lp)

    def push(self):
        # 小さい状態ファイルは毎回（変わった時だけ）
        for name in SMALL_STATE:
            lp = self._local(name)
            if os.path.exists(lp) and self.manifest.get(name) != md5_of(lp):
                self.d.upload(self.fid, name, lp)
                self.manifest[name] = md5_of(lp)
        # 生成物ディレクトリは新規・変更分だけ
        for top in SYNC_DIRS:
            base = os.path.join(self.root, top)
            if not os.path.isdir(base):
                continue
            for dirpath, _dirs, files in os.walk(base):
                for fn in files:
                    lp = os.path.join(dirpath, fn)
                    rel = os.path.relpath(lp, self.root)
                    if self.manifest.get(rel) == md5_of(lp):
                        continue
                    parts = rel.split(os.sep)
                    df = self.d.folder_path(self.fid, parts[:-1])
                    self.d.upload(df, parts[-1], lp)
                    self.manifest[rel] = md5_of(lp)
        self.prune_snapshots()

    def prune_snapshots(self):
        for ns in ("snapshots", "snapshots_sale"):
            top = self.d.folder_path(self.fid, [ns], create=False)
            if not top:
                continue
            for shop_f in self.d._list(top):
                if shop_f["mimeType"] != "application/vnd.google-apps.folder":
                    continue
                files = sorted(self.d._list(shop_f["id"]),
                               key=lambda f: f["name"], reverse=True)
                for f in files[KEEP_SNAPSHOTS:]:
                    self.d.delete(f["id"])

    def put_extra(self, parts, name, local_path):
        df = self.d.folder_path(self.fid, parts)
        return self.d.upload(df, name, local_path)


# ---------------------------------------------------------------- 記録の読み

def read_runs(root):
    path = os.path.join(root, "runs.jsonl")
    out = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        out.append(json.loads(line))
                    except json.JSONDecodeError:
                        pass
    return out


def shop_done_today(runs, shop, date_str):
    return any(e.get("phase") == "fetch" and e.get("namespace") == "snapshots"
               and e.get("shop") == shop and e.get("status") == "complete"
               and str(e.get("started_at", "")).startswith(date_str)
               for e in runs)


def shop_status_latest(runs, shop):
    hits = [e for e in runs if e.get("phase") == "fetch"
            and e.get("namespace") == "snapshots" and e.get("shop") == shop]
    return hits[-1].get("status", "unknown") if hits else "unknown"


def last_sale_at(runs, shop):
    hits = [e for e in runs if e.get("namespace") == "snapshots_sale"
            and e.get("shop") == shop and e.get("started_at")]
    if not hits:
        return None
    try:
        return datetime.fromisoformat(hits[-1]["started_at"])
    except ValueError:
        return None


def load_shops():
    with open(os.path.join(HERE, "shops.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    return cfg["shops"]


# ---------------------------------------------------------------- 店設定

CONFIG_NAME = "shops.json"


class ConfigError(Exception):
    """Drive 側の店設定が使えない形だった時に実行を止めるための例外。"""


def shops_diff(master_obj, other_obj):
    """店設定2つの差分を「店.項目: 正本=… / 控え=…」の文字列リストで返す。
    店の並び順・キー順に左右されないよう正規化して比べる。"""
    def by_name(obj):
        return {s.get("name"): s for s in obj.get("shops", [])}
    a, b = by_name(master_obj), by_name(other_obj)
    out = []
    for name in sorted(set(a) | set(b), key=lambda n: str(n)):
        if name not in a:
            out.append(f"{name}: 正本に無い（控え側だけにある）")
        elif name not in b:
            out.append(f"{name}: 控えに無い（正本だけにある）")
        else:
            for k in sorted(set(a[name]) | set(b[name])):
                va, vb = a[name].get(k), b[name].get(k)
                if va != vb:
                    out.append(
                        f"{name}.{k}: "
                        f"正本={json.dumps(va, ensure_ascii=False)} / "
                        f"控え={json.dumps(vb, ensure_ascii=False)}")
    for k in sorted(set(master_obj) | set(other_obj)):
        if k != "shops" and master_obj.get(k) != other_obj.get(k):
            out.append(f"(全体).{k}: "
                       f"正本={json.dumps(master_obj.get(k), ensure_ascii=False)} / "
                       f"控え={json.dumps(other_obj.get(k), ensure_ascii=False)}")
    return out


def sync_shops_config(drive, folder_id, here_dir):
    """店設定の正本（Drive 状態フォルダの shops.json）を取得し、
    here_dir/shops.json を置き換える。入口も本体（supplier_full.py）も
    自ディレクトリの shops.json を読むため、これで両方に効く。
    Drive に正本が無ければ、同梱分を正本として投入する（初回だけ）。
    Drive 側が壊れた JSON・想定外の形なら ConfigError で止める
    （壊れた設定で巡回を始めない）。
    戻り値: {"status": "from-drive"|"seeded", "md5": ..., "diff": [...]}
    diff は正本と同梱分（種）の差分。種は初回投入用なので、運用が
    始まってからは差が出るのが普通で、止める理由にはしない。"""
    local_path = os.path.join(here_dir, CONFIG_NAME)
    bundled = None
    if os.path.exists(local_path):
        with open(local_path, encoding="utf-8") as f:
            bundled = json.load(f)
    tmp = local_path + ".drive-tmp"
    if not drive.download(folder_id, CONFIG_NAME, tmp):
        if bundled is None:
            raise ConfigError("Drive にも同梱にも shops.json が無い")
        drive.upload(folder_id, CONFIG_NAME, local_path)
        return {"status": "seeded", "md5": md5_of(local_path), "diff": []}
    try:
        with open(tmp, encoding="utf-8") as f:
            drive_obj = json.load(f)
    except (json.JSONDecodeError, OSError) as e:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise ConfigError(f"Drive の shops.json が読めない: {e}")
    if not isinstance(drive_obj.get("shops"), list):
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise ConfigError("Drive の shops.json に shops の一覧が無い")
    diff = shops_diff(drive_obj, bundled) if bundled is not None else []
    os.replace(tmp, local_path)
    return {"status": "from-drive", "md5": md5_of(local_path), "diff": diff}


# ---------------------------------------------------------------- 巡回

CYCLE_STATE = "cycle_state.json"


def cycle_targets_for(shops_all, include_weekly):
    """その巡回の対象店。週1店は include_weekly の時だけ入る。"""
    return [s["name"] for s in shops_all
            if s.get("mode") != "weekly" or include_weekly]


def new_cycle_state(shops_all, number, include_weekly):
    return {"cycle": number,
            "include_weekly": bool(include_weekly),
            "targets": cycle_targets_for(shops_all, include_weekly),
            "done": [],
            "started_at": now_jst().isoformat(timespec="seconds")}


def save_cycle_state(root, state):
    path = os.path.join(root, CYCLE_STATE)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def load_cycle_state(root, shops_all, include_weekly_default):
    """cycle_state.json を読む。無い・壊れている時は巡回1から作る。
    店設定との食い違いはここでそろえる: 消えた店は対象・完了から外し、
    増えた店は現在の巡回の対象に足す（週1店はその巡回の
    include_weekly が真の時だけ）。"""
    path = os.path.join(root, CYCLE_STATE)
    state = None
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                state = json.load(f)
        except (json.JSONDecodeError, OSError):
            state = None
    if not state or "cycle" not in state or "targets" not in state:
        state = new_cycle_state(shops_all, 1, include_weekly_default)
        save_cycle_state(root, state)
        return state
    known = {s["name"] for s in shops_all}
    state["targets"] = [n for n in state.get("targets", []) if n in known]
    state["done"] = [n for n in state.get("done", [])
                     if n in known and n in state["targets"]]
    for name in cycle_targets_for(shops_all, state.get("include_weekly")):
        if name not in state["targets"]:
            state["targets"].append(name)
    return state


def cycle_pending(state):
    return [n for n in state["targets"] if n not in state["done"]]


# ---------------------------------------------------------------- シート

class Sheet:
    def __init__(self, drive, sheet_id):
        self.api = drive.sheets
        self.id = sheet_id

    def ensure_tab(self, title, header):
        meta = self.api.spreadsheets().get(
            spreadsheetId=self.id, fields="sheets.properties.title").execute()
        if title not in [s["properties"]["title"]
                         for s in meta.get("sheets", [])]:
            self.api.spreadsheets().batchUpdate(
                spreadsheetId=self.id,
                body={"requests": [{"addSheet": {"properties": {"title": title}}}]}
            ).execute()
            self.api.spreadsheets().values().update(
                spreadsheetId=self.id, range=f"'{title}'!A1",
                valueInputOption="RAW", body={"values": [header]}).execute()

    def append(self, title, header, row):
        self.ensure_tab(title, header)
        self.api.spreadsheets().values().append(
            spreadsheetId=self.id, range=f"'{title}'!A1",
            valueInputOption="RAW", insertDataOption="INSERT_ROWS",
            body={"values": [row]}).execute()

    def read_rows(self, title):
        """タブのデータ行（見出しを除く）を返す。タブが無ければ []。
        値の並びはそのまま（整形済み文字列）で受け取る。"""
        meta = self.api.spreadsheets().get(
            spreadsheetId=self.id, fields="sheets.properties.title").execute()
        if title not in [s["properties"]["title"]
                         for s in meta.get("sheets", [])]:
            return []
        r = self.api.spreadsheets().values().get(
            spreadsheetId=self.id, range=f"'{title}'!A2:C").execute()
        return r.get("values", [])


# ---------------------------------------------------------------- 通知

def scan_new_alerts(root, before_files):
    """before_files に無かった alerts/ ファイルを (店, 種別) で返す。
    ファイル名は <店>-<種別>-<run_id>.json（本体の write_alert の形式）。"""
    out = []
    base = os.path.join(root, "alerts")
    for dirpath, _dirs, files in os.walk(base):
        for fn in files:
            p = os.path.join(dirpath, fn)
            if p in before_files or not fn.endswith(".json"):
                continue
            stem = fn[:-5]
            parts = stem.split("-")
            shop = parts[0] if parts else "unknown"
            kind = parts[1] if len(parts) > 1 else "alert"
            out.append({"shop": shop, "kind": kind})
    return out


def alert_files_snapshot(root):
    base = os.path.join(root, "alerts")
    out = set()
    for dirpath, _dirs, files in os.walk(base):
        for fn in files:
            out.add(os.path.join(dirpath, fn))
    return out


def write_urgent(drive, sync, sheet, items):
    """急ぎ分：Drive の urgent.json を即時に書き、シート「緊急」にも1件1行。
    中身は店名・種別・時刻だけ（値段や結果の詳細は alerts/ のファイルが正本）。"""
    at = now_jst().isoformat(timespec="seconds")
    payload = {"at": at, "items": items}
    tmp = os.path.join(sync.root, "_urgent.json")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    sync.put_extra([], "urgent.json", tmp)
    if sheet:
        for it in items:
            sheet.append("緊急", ["日時", "店", "種別"],
                         [at, it["shop"], it["kind"]])
    marker(phase="notify", status="urgent")


def count_today_diffs(root, date_str):
    """日報1行用の集計（件数のみ）。差分ファイルの行を種別ごとに数える。"""
    counts = {}
    total = 0
    ddir = os.path.join(root, "diffs", date_str)
    if os.path.isdir(ddir):
        for fn in os.listdir(ddir):
            if not fn.endswith(".jsonl"):
                continue
            with open(os.path.join(ddir, fn), encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    total += 1
                    try:
                        e = json.loads(line)
                        k = e.get("event") or e.get("kind") or "other"
                    except json.JSONDecodeError:
                        k = "other"
                    counts[k] = counts.get(k, 0) + 1
    alerts = 0
    adir = os.path.join(root, "alerts", date_str)
    if os.path.isdir(adir):
        alerts = len([f for f in os.listdir(adir) if f.endswith(".json")])
    return counts, total, alerts


UNSENT_TAB = "急ぎ未送信"  # Apps Script 側が1日上限で送らなかった行を記録するタブ


def suppressed_today(sheet, date_str):
    """「急ぎ未送信」タブから、その日の分の (件数, 店名リスト) を返す。
    日時は文字列（yyyy-MM-dd HH:mm:ss、区切りが / の形もあり得る）から
    日付を取り出して照合する。店名は重なりを除いて出現順に並べる。
    中身は日時・店・種別だけ（お客様の名前・住所・原価はタブの列に無い）。"""
    import re
    n = 0
    shops = []
    for row in sheet.read_rows(UNSENT_TAB):
        if not row:
            continue
        m = re.search(r"(\d{4})[-/](\d{2})[-/](\d{2})", str(row[0]))
        if not m or "-".join(m.groups()) != date_str:
            continue
        n += 1
        if len(row) > 1 and str(row[1]) and str(row[1]) not in shops:
            shops.append(str(row[1]))
    return n, shops


HEARTBEAT_TAB = "最後に動いた時刻"  # 注文一覧シート側の心拍タブ
HEARTBEAT_STALE_MIN = 120           # これ以上古ければ「止まっている」と明記


def parse_heartbeat_ts(raw):
    """心拍セルの文字列を JST の datetime にする。読めなければ None。"""
    s = str(raw).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M",
                "%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=JST)
        except ValueError:
            pass
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt.astimezone(JST) if dt.tzinfo else dt.replace(tzinfo=JST)
    except ValueError:
        return None


def order_heartbeat_segment(order_sheet):
    """日報の1行に載せる「注文の見張りの最終成功」の節を作る。

    心拍の正本は注文一覧シートの「最後に動いた時刻」タブ2行目1列目
    （orderHeartbeatCheck が成功した時だけ書く）。注文の見張りと
    それを確かめる Apps Script 側の見張りは同じ1日90分の枠に乗って
    いるため、枠を使い切った日は両方止まる。GitHub 側の日報にも
    載せることで、片方が止まってももう片方から分かる形にする。
    未設定・権限なし・タブなし等で読めない場合は「読めない」と
    明記し、日報自体は落とさない。"""
    unreadable = "注文見張りの最終成功 読めない"
    if order_sheet is None:
        return unreadable
    try:
        rows = order_sheet.read_rows(HEARTBEAT_TAB)
    except Exception:
        return unreadable
    if not rows or not rows[0] or not str(rows[0][0]).strip():
        return unreadable
    raw = str(rows[0][0]).strip()
    ts = parse_heartbeat_ts(raw)
    if ts is None:
        return f"注文見張りの最終成功 {raw}（時刻の形式が不明）"
    mins = max(0, int((now_jst() - ts).total_seconds() // 60))
    seg = f"注文見張りの最終成功 {ts.strftime('%Y-%m-%d %H:%M')} ({mins}分前"
    seg += "・2時間以上停止)" if mins >= HEARTBEAT_STALE_MIN else ")"
    return seg


def maybe_write_daily_line(drive, sync, sheet, root, cyc, order_sheet=None):
    """1日1行：その日の巡回の進み具合と差分の集計を書く。23時台まで
    現在の巡回が終わっていなければ未完了ありの形で書く（日報にその日の
    行が必ず1行だけ残るように）。差分の集計だけは日付単位
    （diffs/<日付>/ が本体の置き方）。注文の見張りの最終成功も必ず
    載せる（Apps Script 側の見張りと二重化し、片方が止まっても
    もう片方から分かるように）。"""
    date_str = today_jst()
    marker_name = f"daily-line-done-{date_str}"
    if drive._list(sync.fid, marker_name):
        return
    pending = cycle_pending(cyc)
    if pending and now_jst().hour < 23:
        return
    counts, _total, alerts = count_today_diffs(root, date_str)
    seg = "・".join(f"{k} {v}件" for k, v in sorted(counts.items()))
    unsent_n, unsent_shops = (suppressed_today(sheet, date_str)
                              if sheet else (0, []))
    line = (f"仕入れ全件 {date_str}: 第{cyc['cycle']}巡 "
            f"{len(cyc['done'])}/{len(cyc['targets'])}店"
            + (f"・差分 {seg}" if seg else "・差分なし")
            + (f"・隔離 {alerts}件" if alerts else "")
            + (f"・急ぎで送らなかった分 {unsent_n}件"
               f"（{'、'.join(unsent_shops)}）" if unsent_n else "")
            + f"・{order_heartbeat_segment(order_sheet)}"
            + (f"・未完了 {'、'.join(pending)}" if pending else ""))
    tmp = os.path.join(root, f"_daily-{date_str}.txt")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(line + "\n")
    sync.put_extra(["daily"], f"{date_str}.txt", tmp)
    sync.put_extra([], marker_name, tmp)
    if sheet:
        sheet.append("日報", ["日付", "内容"], [date_str, line])
    marker(phase="notify", status="daily-line")


# ---------------------------------------------------------------- 本体実行

def run_body(root, shops_arg, log_dir, tag):
    """supplier_full.py を子プロセスで回し、出力はファイルに捕捉する。
    Actions のログには一切流さない。"""
    os.makedirs(log_dir, exist_ok=True)
    log_path = os.path.join(log_dir, f"{tag}-{int(time.time())}.log")
    cmd = [sys.executable, BODY] + shops_arg + ["--root", root]
    with open(log_path, "w", encoding="utf-8") as lf:
        r = subprocess.run(cmd, stdout=lf, stderr=subprocess.STDOUT)
    return r.returncode, log_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.join(HERE, "state"))
    ap.add_argument("--budget-min", type=int, default=150)
    ap.add_argument("--shops", default="")
    ap.add_argument("--skip-sale", action="store_true")
    args = ap.parse_args()

    folder_id = os.environ.get("SUPPLIER_FULL_STATE_FOLDER_ID", "")
    if not folder_id:
        marker(phase="init", status="missing-state-folder")
        return 2
    sheet_id = os.environ.get("SUPPLIER_FULL_SHEET_ID", "")
    order_sheet_id = os.environ.get("SUPPLIER_FULL_ORDER_SHEET_ID", "")
    root = os.path.abspath(args.root)
    os.makedirs(root, exist_ok=True)
    log_dir = os.path.join(root, "_logs")

    drive = Drive()
    sync = StateSync(drive, folder_id, root)
    sheet = Sheet(drive, sheet_id) if sheet_id else None
    # 注文一覧シートは日報の心拍読み取り専用（書き込まない）
    order_sheet = Sheet(drive, order_sheet_id) if order_sheet_id else None
    sync.pull_small_state()
    marker(phase="init", status="ok")

    # 店設定は Drive 状態フォルダの正本に差し替えてから読む
    # （リポジトリ側の控えは持たない。同梱分は初回投入用の種）
    try:
        cfg = sync_shops_config(drive, folder_id, HERE)
    except ConfigError:
        marker(phase="config", status="invalid-drive-config")
        return 2
    marker(phase="config", status=cfg["status"], md5=cfg["md5"][:8])
    if cfg["diff"]:
        # 種との差分の詳細はログに流さず、Drive の logs/ にだけ残す
        os.makedirs(log_dir, exist_ok=True)
        diff_path = os.path.join(log_dir,
                                 f"config-diff-{int(time.time())}.json")
        with open(diff_path, "w", encoding="utf-8") as f:
            json.dump({"at": now_jst().isoformat(timespec="seconds"),
                       "diff": cfg["diff"]}, f, ensure_ascii=False, indent=1)
        sync.put_extra(["logs"], os.path.basename(diff_path), diff_path)
        marker(phase="config", status="differs-from-bundled")

    shops_all = load_shops()
    date_str = today_jst()
    include_weekly = (os.environ.get("INCLUDE_WEEKLY") == "1"
                       or now_jst().weekday() == 0)
    cyc = load_cycle_state(root, shops_all, include_weekly)
    save_cycle_state(root, cyc)
    sync.push()
    marker(phase="init", cycle=cyc["cycle"], status="cycle-loaded")

    deadline = time.time() + args.budget_min * 60

    def process_shop(shop):
        """1店分の本体実行＋状態同期＋急ぎ検知。完了したら True。"""
        name = shop["name"]
        before_alerts = alert_files_snapshot(root)
        sync.pull_snapshots(name)
        extra = ["--include-weekly"] if shop.get("mode") == "weekly" else []
        _rc, log_path = run_body(root, ["run", "--shops", name] + extra,
                                 log_dir, f"run-{name}")
        sync.put_extra(["logs"], os.path.basename(log_path), log_path)
        sync.push()
        status = shop_status_latest(read_runs(root), name)
        marker(phase="run", shop=name, status=status)
        urgent = scan_new_alerts(root, before_alerts)
        if status == "stopped_403_429":
            urgent.append({"shop": name, "kind": "stopped_403_429"})
        if urgent:
            write_urgent(drive, sync, sheet, urgent)
        return status == "complete"

    if args.shops:
        # 手動指定の回：巡回の進み具合には、対象店が完了した時だけ反映する
        wanted = set(args.shops.split(","))
        for shop in shops_all:
            if shop["name"] not in wanted:
                continue
            if time.time() > deadline:
                marker(phase="run", shop=shop["name"], status="budget-stop")
                break
            if process_shop(shop) and shop["name"] in cyc["targets"] \
                    and shop["name"] not in cyc["done"]:
                cyc["done"].append(shop["name"])
                save_cycle_state(root, cyc)
                sync.push()
    else:
        # 巡回ベース：現在の巡回の未完了店から続け、全部終わったら
        # 次の巡回を始める。予算が残っている間は巡回をまたいで回す。
        # 失敗した店がある巡回は次回も同じ巡回からやり直す（番号は進めない）。
        while True:
            pending = cycle_pending(cyc)
            if not pending:
                cyc = new_cycle_state(shops_all, cyc["cycle"] + 1,
                                      include_weekly)
                save_cycle_state(root, cyc)
                sync.push()
                marker(phase="cycle", cycle=cyc["cycle"], status="start")
                pending = cycle_pending(cyc)
            stop = False
            for name in pending:
                if time.time() > deadline:
                    marker(phase="run", shop=name, status="budget-stop")
                    stop = True
                    break
                shop = next(s for s in shops_all if s["name"] == name)
                if process_shop(shop):
                    cyc["done"].append(name)
                    save_cycle_state(root, cyc)
                    sync.push()
            if stop or cycle_pending(cyc) or time.time() > deadline:
                break

    # SALE層（設定のある店だけ・最低間隔を空ける）
    if not args.shops and not args.skip_sale:
        runs = read_runs(root)
        for shop in shops_all:
            if not shop.get("sale_collections"):
                continue
            last = last_sale_at(runs, shop["name"])
            if last and (now_jst() - last).total_seconds() < SALE_INTERVAL_SEC:
                continue
            if time.time() > deadline:
                break
            name = shop["name"]
            before_alerts = alert_files_snapshot(root)
            sync.pull_snapshots(name)
            rc, log_path = run_body(root, ["sale", "--shop", name],
                                    log_dir, f"sale-{name}")
            sync.put_extra(["logs"], os.path.basename(log_path), log_path)
            sync.push()
            marker(phase="sale", shop=name, status="done")
            urgent = scan_new_alerts(root, before_alerts)
            if urgent:
                write_urgent(drive, sync, sheet, urgent)

    # italist の未取得リスト（その日の巡回が終わった店がある時だけ・1日1回）
    runs = read_runs(root)
    if shop_done_today(runs, "italist", date_str):
        ul = os.path.join(root, "unreachable",
                          f"italist-unreachable-{date_str}.csv")
        if not os.path.exists(ul):
            rc, log_path = run_body(root, ["unreachable", "--shop", "italist"],
                                    log_dir, "unreachable-italist")
            sync.put_extra(["logs"], os.path.basename(log_path), log_path)
            sync.push()
            marker(phase="unreachable", shop="italist", status="done")

    maybe_write_daily_line(drive, sync, sheet, root, cyc, order_sheet)
    marker(phase="end", status="ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
