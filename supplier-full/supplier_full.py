#!/usr/bin/env python3
"""仕入れ先「毎回全件取り直し＋前回差分」方式（本番準備版・読み取りのみ）。

設計の正本: ../supplier-watch-2026-12-18/full-catalog-feasibility-2026-12-18.md
既存の supplier_watch.py（本番稼働中）には一切触らない。出力は --root 配下のみ。

安全条件6点の実装対応:
  (a) 取得失敗・欠けを消滅と読まない → run が complete でない店は差分を出さない。
      消滅は「2巡連続で不在＋個別確認（.js が 404）」を通った物だけ gone_confirmed。
  (b) 1店で2割以上の同時変動 → その店の差分を隔離し alerts/ に通知ファイル。
  (c) 通貨の統一 → 店ごとに products_base（ロケール込み）と currency を shops.json で
      固定。設定ハッシュが前回と違うスナップショット同士は比較しない。さらに
      共通バリアントの8割以上が一律比率で動いた場合は通貨ドリフトとして隔離。
  (d) 在庫差分はバリアント（サイズ）単位。
  (e) 店別の取得速度・件数を runs.jsonl に毎巡記録。
  (f) SALE層は sale サブコマンドで別系統（snapshots_sale/）・短間隔運用。

403/429 が出た店はその日止める（stops.json）。IP分割などの制限回避はしない。
取得は curl（既存実測で urllib は全店429になるため）。

使い方:
  python3 supplier_full.py run  [--shops SNS,SVRN] [--root DIR] [--include-weekly]
  python3 supplier_full.py fetch --shop SNS [--root DIR]
  python3 supplier_full.py diff  --shop SNS [--root DIR]
  python3 supplier_full.py sale  --shop SNS [--root DIR]
  python3 supplier_full.py unreachable --shop italist [--root DIR]
"""
import argparse, gzip, hashlib, json, os, re, statistics, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
JST = timezone(timedelta(hours=9))
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
PAGE_LIMIT = 250
PLAIN_PAGE_CAP = 100  # products.json は page*limit>25000 で HTTP 400（検証レポート）
CHANGE_QUARANTINE_RATIO = 0.20       # 安全条件(b)
DRIFT_MIN_SHARE = 0.80               # 安全条件(c) ドリフト判定: 共通分の価格変化割合
DRIFT_MIN_DEVIATION = 0.02           # 中央値比率の 1.0 からの乖離


def now_iso():
    return datetime.now(JST).isoformat(timespec="seconds")


def today_jst():
    return datetime.now(JST).strftime("%Y-%m-%d")


def run_id_now():
    return datetime.now(JST).strftime("%Y%m%d-%H%M%S")


def load_shops():
    cfg = json.load(open(os.path.join(HERE, "shops.json")))
    return {s["name"]: s for s in cfg["shops"]}


def config_hash(shop):
    raw = "|".join([shop.get("products_base") or shop.get("base_url") or "",
                    shop.get("currency") or "", shop.get("type") or ""])
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def load_json(path, default):
    if os.path.exists(path):
        try:
            return json.load(open(path))
        except Exception:
            return default
    return default


def save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    json.dump(obj, open(tmp, "w"), ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def append_jsonl(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a") as f:
        f.write(json.dumps(obj, ensure_ascii=False) + "\n")


class StopShop(Exception):
    """403/429: その店はその日止める。"""


class FetchError(Exception):
    pass


def http_get(url, timeout=60):
    """curl で取得。(status, body) を返す。403/429 は StopShop。"""
    # 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）
    if os.environ.get("PRESENCE_NO_FETCH") == "1":
        raise FetchError("取得なし（試し）: PRESENCE_NO_FETCH=1")
    cmd = ["curl", "-s", "-L", "-A", UA, "--max-time", str(timeout),
           "-w", "\n%{http_code}", url]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 15)
    except subprocess.TimeoutExpired:
        raise FetchError(f"timeout: {url}")
    body = out.stdout or ""
    nl = body.rfind("\n")
    status_s = body[nl + 1:].strip() if nl >= 0 else ""
    payload = body[:nl] if nl >= 0 else body
    try:
        status = int(status_s)
    except ValueError:
        raise FetchError(f"no status (curl rc={out.returncode}): {url}")
    if status in (403, 429):
        raise StopShop(f"HTTP {status}: {url}")
    return status, payload


def http_get_json(url, timeout=60):
    status, payload = http_get(url, timeout)
    if status != 200:
        raise FetchError(f"HTTP {status}: {url}")
    try:
        return json.loads(payload)
    except Exception:
        raise FetchError(f"JSON parse failed: {url}")


def stops_path(root):
    return os.path.join(root, "stops.json")


def is_stopped_today(root, shop_name):
    stops = load_json(stops_path(root), {})
    return stops.get(shop_name, {}).get("date") == today_jst()


def mark_stopped(root, shop_name, reason):
    stops = load_json(stops_path(root), {})
    stops[shop_name] = {"date": today_jst(), "at": now_iso(), "reason": reason}
    save_json(stops_path(root), stops)


def record_run(root, entry):
    entry = dict(entry)
    entry["recorded_at"] = now_iso()
    append_jsonl(os.path.join(root, "runs.jsonl"), entry)  # 安全条件(e)


# ---------------------------------------------------------------- fetch

def variant_rows(shop, product):
    base = shop["products_base"]
    handle = product.get("handle") or ""
    url = f"{base}/products/{handle}"
    rows = []
    for v in product.get("variants") or []:
        size_parts = [v.get("option1"), v.get("option2"), v.get("option3")]
        size = " / ".join(p for p in size_parts if p) or (v.get("title") or "")
        rows.append({
            "shop": shop["name"],
            "pid": product.get("id"),
            "vid": v.get("id"),
            "handle": handle,
            "title": (product.get("title") or "")[:120],
            "sku": v.get("sku") or "",
            "size": size,
            "price": str(v.get("price")) if v.get("price") is not None else None,
            "compare_at_price": (str(v.get("compare_at_price"))
                                 if v.get("compare_at_price") is not None else None),
            "available": bool(v.get("available")),
            "url": url,
            "currency": shop.get("currency"),
        })
    return rows


def fetch_products_json_pages(shop, url_base, stats, max_pages=None):
    """url_base/products.json を全ページ取る。products のリストを返す。

    終了条件は「新規の商品IDが増えなくなったページ」。
    SVRN のように limit=250 でも 248 件しか返さない店があるため、
    件数 < limit では止めない（検証レポートの SVRN 注意への対応）。
    """
    products = []
    seen = set()
    page = 1
    while True:
        url = f"{url_base}/products.json?limit={PAGE_LIMIT}&page={page}"
        data = http_get_json(url)
        stats["requests"] += 1
        batch = data.get("products") or []
        fresh = [p for p in batch if p.get("id") not in seen]
        for p in fresh:
            seen.add(p.get("id"))
        products.extend(fresh)
        if not fresh:
            break
        if max_pages and page >= max_pages:
            break
        page += 1
        time.sleep(shop.get("interval_sec", 1.0))
    return products


def fetch_shopify(shop, stats):
    """products.json 全件。25,000件超の店（big）はコレクション経路を併用。"""
    base = shop["products_base"]
    interval = shop.get("interval_sec", 1.0)
    by_id = {}
    plain = fetch_products_json_pages(shop, base, stats,
                                      max_pages=PLAIN_PAGE_CAP if shop.get("big") else None)
    for p in plain:
        by_id[p.get("id")] = p
    if shop.get("big") and len(plain) >= PAGE_LIMIT * PLAIN_PAGE_CAP:
        # コレクション別取得で 25,000 件の壁の先を取る
        collections = []
        page = 1
        while True:
            data = http_get_json(f"{base}/collections.json?limit=250&page={page}")
            stats["requests"] += 1
            batch = data.get("collections") or []
            collections.extend(batch)
            if not batch:
                break
            page += 1
            time.sleep(interval)
        for col in collections:
            handle = col.get("handle")
            if not handle:
                continue
            prods = fetch_products_json_pages(
                shop, f"{base}/collections/{handle}", stats)
            for p in prods:
                by_id[p.get("id")] = p
            time.sleep(interval)
    rows = []
    for p in by_id.values():
        rows.extend(variant_rows(shop, p))
    return rows, len(by_id)


def http_get_text(url, timeout=60):
    """gzip 圧縮されたサイトマップにも対応するテキスト取得。"""
    # 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）
    if os.environ.get("PRESENCE_NO_FETCH") == "1":
        raise FetchError("取得なし（試し）: PRESENCE_NO_FETCH=1")
    cmd = ["curl", "-s", "-L", "-A", UA, "--max-time", str(timeout),
           "-w", "\n%{http_code}", url]
    try:
        out = subprocess.run(cmd, capture_output=True, timeout=timeout + 15)
    except subprocess.TimeoutExpired:
        raise FetchError(f"timeout: {url}")
    raw = out.stdout or b""
    nl = raw.rfind(b"\n")
    status_s = raw[nl + 1:].decode("ascii", "replace").strip() if nl >= 0 else ""
    payload = raw[:nl] if nl >= 0 else raw
    try:
        status = int(status_s)
    except ValueError:
        raise FetchError(f"no status: {url}")
    if status in (403, 429):
        raise StopShop(f"HTTP {status}: {url}")
    if payload[:2] == b"\x1f\x8b":
        payload = gzip.decompress(payload)
    return status, payload.decode("utf-8", "replace")


def fetch_sitemap_urls(shop, stats):
    """サイトマップ（インデックス可）から商品URLを列挙する。

    子サイトマップは .xml / .xml.gz の両対応。shops.json の
    sitemap_filter（例: sitemap_product）と sitemap_locale（例: it）で
    対象を固定する（THEBS は8ロケール×同内容のため、既存の正本URLが
    使う /it/ に固定しないと母集団が8倍に膨れる）。
    """
    def get_locs(url):
        status, payload = http_get_text(url)
        stats["requests"] += 1
        if status != 200:
            raise FetchError(f"HTTP {status}: {url}")
        return re.findall(r"<loc>([^<]+)</loc>", payload)

    locs = get_locs(shop["sitemap_index"])
    children = [u for u in locs
                if u.endswith(".xml") or u.endswith(".xml.gz")]
    name_filter = shop.get("sitemap_filter")
    if name_filter:
        children = [u for u in children if name_filter in u]
    locale = shop.get("sitemap_locale")
    if locale:
        children = [u for u in children if f"/{locale}/" in u]
    urls = []
    if children:
        for child in children:
            urls.extend(get_locs(child))
            time.sleep(shop.get("interval_sec", 1.0))
    elif any("/products/" in u for u in locs):
        urls = [u for u in locs if "/products/" in u]
    else:
        urls = locs
    base = shop["base_url"].rstrip("/") + "/"
    urls = [u for u in urls if u != base and u != shop["base_url"]]
    return sorted(set(urls))


def write_snapshot(root, namespace, shop, rows, meta):
    snap_dir = os.path.join(root, namespace, shop["name"])
    os.makedirs(snap_dir, exist_ok=True)
    path = os.path.join(snap_dir, meta["run_id"] + ".jsonl.gz")
    with gzip.open(path, "wt", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    meta = dict(meta)
    meta["file"] = os.path.basename(path)
    save_json(os.path.join(snap_dir, meta["run_id"] + ".meta.json"), meta)
    save_json(os.path.join(snap_dir, "latest.json"), meta)
    return meta


def do_fetch(root, shop, namespace="snapshots"):
    name = shop["name"]
    if is_stopped_today(root, name):
        return {"shop": name, "status": "skipped_stopped_today"}
    stats = {"requests": 0}
    meta = {"shop": name, "run_id": run_id_now(), "started_at": now_iso(),
            "currency": shop.get("currency"), "config_hash": config_hash(shop),
            "status": "incomplete"}
    t0 = time.time()
    try:
        if shop["type"] == "shopify":
            rows, n_products = fetch_shopify(shop, stats)
            meta["products"] = n_products
            meta["variants"] = len(rows)
        elif shop["type"] == "sitemap":
            urls = fetch_sitemap_urls(shop, stats)
            rows = [{"shop": name, "url": u, "currency": None} for u in urls]
            meta["products"] = len(urls)
            meta["variants"] = len(urls)
        else:
            raise FetchError(f"unknown type: {shop['type']}")
        meta["status"] = "complete"
    except StopShop as e:
        mark_stopped(root, name, str(e))
        meta["status"] = "stopped_403_429"
        meta["error"] = str(e)
        rows = []
    except FetchError as e:
        meta["error"] = str(e)
        rows = []
    meta["finished_at"] = now_iso()
    meta["duration_sec"] = round(time.time() - t0, 1)
    meta["requests"] = stats["requests"]
    if rows:
        write_snapshot(root, namespace, shop, rows, meta)
    record_run(root, {"phase": "fetch", "namespace": namespace, **meta})
    return meta


# ---------------------------------------------------------------- diff

def read_snapshot(root, namespace, shop_name, which="latest"):
    snap_dir = os.path.join(root, namespace, shop_name)
    metas = []
    if os.path.isdir(snap_dir):
        for fn in sorted(os.listdir(snap_dir)):
            if fn.endswith(".meta.json"):
                metas.append(load_json(os.path.join(snap_dir, fn), {}))
    metas = [m for m in metas if m.get("status") == "complete"]
    metas.sort(key=lambda m: m.get("run_id", ""))
    if which == "latest":
        meta = metas[-1] if metas else None
    else:
        meta = metas[-2] if len(metas) >= 2 else None
    if not meta:
        return None, []
    path = os.path.join(snap_dir, meta["file"])
    rows = []
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return meta, rows


def write_alert(root, shop_name, kind, detail):
    path = os.path.join(root, "alerts", today_jst(),
                        f"{shop_name}-{kind}-{run_id_now()}.json")
    save_json(path, {"shop": shop_name, "kind": kind, "at": now_iso(),
                     "detail": detail})
    return path


def verify_gone(shop, handle):
    """個別確認: 商品 .js が 404 なら消滅確定。200 なら生存。
    403/429・その他は判定保留（None）。"""
    url = f"{shop['products_base']}/products/{handle}.js"
    try:
        status, _ = http_get(url)
    except StopShop:
        return None
    except FetchError:
        return None
    if status == 404:
        return True
    if status == 200:
        return False
    return None


def do_diff(root, shop, namespace="snapshots", diff_namespace="diffs"):
    name = shop["name"]
    curr_meta, curr_rows = read_snapshot(root, namespace, name, "latest")
    prev_meta, prev_rows = read_snapshot(root, namespace, name, "previous")
    summary = {"shop": name, "phase": "diff", "namespace": namespace}
    if not curr_meta:
        summary["status"] = "no_complete_snapshot"
        record_run(root, summary)
        return summary
    if not prev_meta:
        summary["status"] = "baseline_only"
        summary["curr_run"] = curr_meta["run_id"]
        record_run(root, summary)
        return summary
    summary["prev_run"] = prev_meta["run_id"]
    summary["curr_run"] = curr_meta["run_id"]

    # 安全条件(c): 設定（通貨・ロケール）が違うスナップショット同士は比べない
    if prev_meta.get("config_hash") != curr_meta.get("config_hash"):
        alert = write_alert(root, name, "currency_config_mismatch", {
            "prev": prev_meta.get("config_hash"), "curr": curr_meta.get("config_hash"),
            "prev_currency": prev_meta.get("currency"),
            "curr_currency": curr_meta.get("currency")})
        summary.update(status="quarantined", reason="currency_config_mismatch",
                       alert=alert)
        record_run(root, summary)
        return summary

    if shop["type"] == "sitemap":
        events, extra = diff_sitemap(root, shop, prev_rows, curr_rows)
        summary.update(extra)
    else:
        events, extra = diff_shopify(root, shop, prev_rows, curr_rows)
        summary.update(extra)

    if shop["type"] == "sitemap":
        changed_pids = {e["url"] for e in events if "url" in e}
        prev_pids = {r["url"] for r in prev_rows if "url" in r}
    else:
        changed_pids = {e["pid"] for e in events if "pid" in e}
        prev_pids = {r["pid"] for r in prev_rows if "pid" in r}
    ratio = (len(changed_pids) / len(prev_pids)) if prev_pids else 0.0
    summary["changed_products"] = len(changed_pids)
    summary["prev_products"] = len(prev_pids)
    summary["change_ratio"] = round(ratio, 4)
    summary["events"] = len(events)

    # 安全条件(b): 2割以上の同時変動は隔離して通知、下流へ流さない
    if ratio >= CHANGE_QUARANTINE_RATIO:
        alert = write_alert(root, name, "mass_change_quarantine", {
            "change_ratio": summary["change_ratio"],
            "changed_products": len(changed_pids),
            "prev_products": len(prev_pids),
            "curr_run": curr_meta["run_id"], "prev_run": prev_meta["run_id"]})
        qpath = os.path.join(root, "alerts", today_jst(),
                             f"{name}-quarantined-diff-{curr_meta['run_id']}.jsonl")
        os.makedirs(os.path.dirname(qpath), exist_ok=True)
        with open(qpath, "w") as f:
            for e in events:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
        summary.update(status="quarantined", reason="mass_change",
                       alert=alert, quarantined_diff=qpath)
        record_run(root, summary)
        return summary

    out = os.path.join(root, diff_namespace, today_jst(),
                       f"{name}-{curr_meta['run_id']}.jsonl")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as f:
        for e in events:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    summary.update(status="ok", diff_file=out)
    record_run(root, summary)
    return summary


def diff_shopify(root, shop, prev_rows, curr_rows):
    name = shop["name"]
    prev = {r["vid"]: r for r in prev_rows}
    curr = {r["vid"]: r for r in curr_rows}
    events = []
    ts = now_iso()

    def ev(kind, r, **kw):
        e = {"shop": name, "kind": kind, "at": ts, "pid": r.get("pid"),
             "vid": r.get("vid"), "handle": r.get("handle"),
             "sku": r.get("sku"), "size": r.get("size"), "url": r.get("url")}
        e.update(kw)
        events.append(e)

    # 価格変化の比率分布（安全条件c のドリフト検知）
    ratios = []
    price_changed_vids = 0
    common = [vid for vid in prev if vid in curr]
    for vid in common:
        p, c = prev[vid], curr[vid]
        if p.get("price") != c.get("price"):
            price_changed_vids += 1
            try:
                po, pn = float(p["price"]), float(c["price"])
                if po > 0:
                    ratios.append(pn / po)
            except (TypeError, ValueError):
                pass
    if common and price_changed_vids / len(common) >= DRIFT_MIN_SHARE and ratios:
        med = statistics.median(ratios)
        if abs(med - 1.0) > DRIFT_MIN_DEVIATION:
            # 通貨ドリフトの疑い: 差分イベントは作らず隔離側に倒すため
            # changed として全件を数えさせ、(b) の隔離に委ねる
            for vid in common:
                ev("price_change_suspected_currency_drift", curr[vid],
                   old_price=prev[vid].get("price"),
                   new_price=curr[vid].get("price"))
            return events, {"drift_median_ratio": round(med, 4),
                            "drift_share": round(price_changed_vids / len(common), 4)}

    for vid in common:
        p, c = prev[vid], curr[vid]
        if p.get("price") != c.get("price") or \
           p.get("compare_at_price") != c.get("compare_at_price"):
            ev("price_change", c, old_price=p.get("price"),
               new_price=c.get("price"),
               old_compare_at=p.get("compare_at_price"),
               new_compare_at=c.get("compare_at_price"))
            try:
                po = float(p["price"]) if p.get("price") else None
                pn = float(c["price"]) if c.get("price") else None
                co = float(p["compare_at_price"]) if p.get("compare_at_price") else None
                cn = float(c["compare_at_price"]) if c.get("compare_at_price") else None
            except (TypeError, ValueError):
                po = pn = co = cn = None
            if co in (None, po) and cn is not None and pn is not None and cn > pn:
                ev("sale_started", c, price=pn, compare_at=cn)
            if co is not None and po is not None and co > po and \
               (cn is None or cn <= (pn or 0)):
                ev("sale_ended", c, price=pn, compare_at=cn)
        if p.get("available") != c.get("available"):  # 安全条件(d) サイズ単位
            ev("stockout_size" if not c.get("available") else "restock_size", c)

    prev_pids = {r["pid"] for r in prev_rows}
    curr_pids = {r["pid"] for r in curr_rows}
    for pid in sorted(curr_pids - prev_pids, key=lambda x: str(x)):
        rep = next(r for r in curr_rows if r["pid"] == pid)
        ev("new_product", rep, variants=sum(1 for r in curr_rows if r["pid"] == pid))

    # 安全条件(a): 消滅は候補止まり → 2巡連続＋個別確認で初めて確定
    gone = load_json(os.path.join(root, "gone_state.json"), {})
    gshop = gone.setdefault(name, {})
    # 今回不在の商品 = (前回いたが今回いない) ∪ (候補のまま今回もいない)
    missing_now = set(prev_pids - curr_pids)
    for key in list(gshop.keys()):
        try:
            pid = int(key)
        except ValueError:
            continue
        if pid not in curr_pids:
            missing_now.add(pid)
    prev_by_pid = {}
    for r in prev_rows:
        prev_by_pid.setdefault(r["pid"], r)
    for pid in sorted(missing_now, key=lambda x: str(x)):
        rep = prev_by_pid.get(pid) or {
            "pid": pid, "vid": None, "sku": "", "size": "",
            "handle": gshop.get(str(pid), {}).get("handle"),
            "url": gshop.get(str(pid), {}).get("url")}
        key = str(pid)
        entry = gshop.get(key)
        if entry is None:
            gshop[key] = {"missed_runs": 1, "handle": rep.get("handle"),
                          "url": rep.get("url"), "first_missing_at": ts}
            ev("gone_candidate", rep)
        else:
            entry["missed_runs"] = entry.get("missed_runs", 1) + 1
            if entry["missed_runs"] >= 2:
                verdict = verify_gone(shop, rep.get("handle"))
                if verdict is True:
                    ev("gone_confirmed", rep,
                       missed_runs=entry["missed_runs"])
                    gshop.pop(key, None)
                elif verdict is False:
                    # 個別確認で生存 → 取得の欠けだった。候補を取り消す
                    ev("gone_candidate_cleared_alive", rep)
                    gshop.pop(key, None)
                else:
                    ev("gone_candidate", rep,
                       missed_runs=entry["missed_runs"],
                       note="individual check inconclusive")
    # 候補だったが戻ってきた物は掃除
    for key in list(gshop.keys()):
        try:
            pid = int(key)
        except ValueError:
            pid = key
        if pid in curr_pids:
            gshop.pop(key, None)
    gone[name] = gshop
    save_json(os.path.join(root, "gone_state.json"), gone)
    return events, {}


def diff_sitemap(root, shop, prev_rows, curr_rows):
    name = shop["name"]
    ts = now_iso()
    prev_urls = {r["url"] for r in prev_rows}
    curr_urls = {r["url"] for r in curr_rows}
    events = []
    for u in sorted(curr_urls - prev_urls):
        events.append({"shop": name, "kind": "url_new", "at": ts, "url": u})
    gone = load_json(os.path.join(root, "gone_state.json"), {})
    gshop = gone.setdefault(name, {})
    for u in sorted(prev_urls - curr_urls):
        entry = gshop.get(u)
        if entry is None:
            gshop[u] = {"missed_runs": 1, "first_missing_at": ts}
            events.append({"shop": name, "kind": "url_removed_candidate",
                           "at": ts, "url": u})
        else:
            entry["missed_runs"] = entry.get("missed_runs", 1) + 1
            if entry["missed_runs"] >= 2:
                try:
                    status, _ = http_get(u)
                    alive = status == 200
                    dead = status == 404
                except (StopShop, FetchError):
                    alive = dead = False
                if dead:
                    events.append({"shop": name, "kind": "url_removed_confirmed",
                                   "at": ts, "url": u,
                                   "missed_runs": entry["missed_runs"]})
                    gshop.pop(u, None)
                elif alive:
                    gshop.pop(u, None)
                else:
                    events.append({"shop": name,
                                   "kind": "url_removed_candidate",
                                   "at": ts, "url": u,
                                   "missed_runs": entry["missed_runs"],
                                   "note": "individual check inconclusive"})
    for key in list(gshop.keys()):
        if key in curr_urls:
            gshop.pop(key, None)
    gone[name] = gshop
    save_json(os.path.join(root, "gone_state.json"), gone)
    return events, {}


# ---------------------------------------------------------------- sale層（安全条件f）

def do_sale(root, shop):
    """SALEコレクションだけを短間隔で見る層。snapshots_sale/ に分離。"""
    name = shop["name"]
    handles = shop.get("sale_collections") or []
    if shop["type"] != "shopify" or not handles:
        return {"shop": name, "status": "no_sale_collections_configured"}
    if is_stopped_today(root, name):
        return {"shop": name, "status": "skipped_stopped_today"}
    stats = {"requests": 0}
    meta = {"shop": name, "run_id": run_id_now(), "started_at": now_iso(),
            "currency": shop.get("currency"),
            "config_hash": config_hash(shop), "status": "incomplete",
            "layer": "sale"}
    t0 = time.time()
    rows = []
    used = []
    try:
        for handle in handles:
            try:
                prods = fetch_products_json_pages(
                    shop, f"{shop['products_base']}/collections/{handle}", stats)
            except FetchError:
                continue  # そのセール棚は無い店として扱う
            if prods:
                used.append(handle)
                for p in prods:
                    rows.extend(variant_rows(shop, p))
            time.sleep(shop.get("interval_sec", 1.0))
        meta["status"] = "complete"
        meta["sale_collections_used"] = used
        meta["products"] = len({r["pid"] for r in rows})
        meta["variants"] = len(rows)
    except StopShop as e:
        mark_stopped(root, name, str(e))
        meta["status"] = "stopped_403_429"
        meta["error"] = str(e)
        rows = []
    meta["finished_at"] = now_iso()
    meta["duration_sec"] = round(time.time() - t0, 1)
    meta["requests"] = stats["requests"]
    if rows or meta["status"] == "complete":
        # セール棚が無い店も「0件」のベースラインを残す（後日のセール開始を拾うため）
        write_snapshot(root, "snapshots_sale", shop, rows, meta)
    record_run(root, {"phase": "fetch", "namespace": "snapshots_sale", **meta})
    diff = do_diff(root, shop, namespace="snapshots_sale",
                   diff_namespace="diffs_sale")
    return {"fetch": meta, "diff": diff}


# ---------------------------------------------------------------- 未取得リスト（italist）

def do_unreachable(root, shop):
    name = shop["name"]
    _, rows = read_snapshot(root, "snapshots", name, "latest")
    have = {r["handle"] for r in rows if r.get("handle")}
    stats = {"requests": 0}
    urls = fetch_sitemap_urls(shop, stats)
    missing = []
    for u in urls:
        m = re.search(r"/products/([^/?#]+)", u)
        handle = m.group(1) if m else u
        if handle not in have:
            missing.append(u)
    out_dir = os.path.join(root, "unreachable")
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f"{name}-unreachable-{today_jst()}.csv")
    with open(path, "w") as f:
        f.write("url\n")
        for u in missing:
            f.write(u + "\n")
    result = {"shop": name, "sitemap_urls": len(urls),
              "snapshot_handles": len(have), "unreachable": len(missing),
              "file": path}
    record_run(root, {"phase": "unreachable", **result})
    return result


# ---------------------------------------------------------------- 実行

def run_all(root, shop_names, include_weekly=False):
    shops = load_shops()
    targets = []
    for n in shop_names:
        s = shops[n]
        if s.get("mode") == "weekly" and not include_weekly:
            continue
        targets.append(s)

    def fetch_one(shop):
        r = subprocess.run(
            [sys.executable, os.path.abspath(__file__), "fetch",
             "--shop", shop["name"], "--root", root],
            capture_output=True, text=True)
        try:
            return json.loads(r.stdout.strip().splitlines()[-1])
        except Exception:
            return {"shop": shop["name"], "status": "fetch_process_error",
                    "stderr": (r.stderr or "")[-500:]}

    results = {}
    with ThreadPoolExecutor(max_workers=min(16, len(targets) or 1)) as ex:
        for meta in ex.map(fetch_one, targets):
            results[meta.get("shop")] = meta
    for shop in targets:
        if shop["type"] == "shopify":
            results[shop["name"] + ":diff"] = do_diff(root, shop)
        elif shop["type"] == "sitemap":
            results[shop["name"] + ":diff"] = do_diff(root, shop)
    summary = {"at": now_iso(), "shops": results}
    save_json(os.path.join(root, "last-run-summary.json"), summary)
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["fetch", "diff", "run", "sale", "unreachable"])
    ap.add_argument("--shop")
    ap.add_argument("--shops")
    ap.add_argument("--root", default=HERE)
    ap.add_argument("--include-weekly", action="store_true")
    args = ap.parse_args()
    root = os.path.abspath(args.root)
    os.makedirs(root, exist_ok=True)
    shops = load_shops()

    if args.cmd == "fetch":
        print(json.dumps(do_fetch(root, shops[args.shop]), ensure_ascii=False))
    elif args.cmd == "diff":
        print(json.dumps(do_diff(root, shops[args.shop]), ensure_ascii=False))
    elif args.cmd == "sale":
        print(json.dumps(do_sale(root, shops[args.shop]), ensure_ascii=False))
    elif args.cmd == "unreachable":
        print(json.dumps(do_unreachable(root, shops[args.shop]),
                         ensure_ascii=False))
    elif args.cmd == "run":
        names = (args.shops.split(",") if args.shops else list(shops.keys()))
        summary = run_all(root, names, include_weekly=args.include_weekly)
        print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
