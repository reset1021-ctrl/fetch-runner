#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
API送信「受付だけで効いていない」検知（2026-12-19 Claude指摘①）。

送信済みブックの accepted 行について、送信の記録とは別に「実物の状態」を
webhook受信ログ／公開一覧スナップショット／商品ページ価格で確かめ、
送信から threshold（既定2時間）たっても実物が一致していなければ
「受付だけで効いていない」として急ぎ知らせを出す。

モード:
  fetch  送信済みブック・webhookタブ・compare最新結果を inputs/ へ正規化して置く
  check  inputs/ を読んで判定し、台帳と知らせを更新する
  run    fetch + （値下げ未確認分の商品ページ取得） + check

決まり:
  - シートは読み取りのみ（hatch_gws_cli）。本番の送信フローには触らない。
  - BUYMAへはログインしない。商品ページ取得は間隔1.1秒、403/429で当日中止。
  - 取得に失敗した入力がある回は、判定せず exit 3 で記録する（無言で止まらない）。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

JST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))

SENT_BOOK_ID = "1VWgJyYhFYTujk2V-TWvGyOFD574UjualJUHBFs2V3nI"
API_LOG_BOOK_ID = "1AvFIWQPXvjT1zzwNu1dSSPO9bJuaf6m8e4Zj8mTgDJM"
COMPARE_LATEST = os.environ.get("SV_COMPARE_LATEST") or os.path.normpath(
    os.path.join(HERE, "..", "count-diff", "results", "latest.json"))
SHARED_URGENT_F = os.path.expanduser("~/hooks/state/supplier-watch-urgent.json")
# シート読み取りの道具：既定はリポジトリ内の互換シム（daily-chain/gws-shim.mjs）。
# ローカル確認用に HATCH_GWS_CLI（実行ファイルのパス）で差し替え可能。
if os.environ.get("HATCH_GWS_CLI"):
    GWS_CMD = [os.environ["HATCH_GWS_CLI"]]
else:
    GWS_CMD = ["node", os.path.normpath(os.path.join(HERE, "..", "gws-shim.mjs"))]

STOP_STATUSES = {"buyer_suspended", "admin_suspended"}
DEFAULT_THRESHOLD_SEC = 2 * 3600


# ---------------- 時刻 ----------------

def parse_time(s):
    """シートの '2026-12-18 6:17'（JST）や ISO を datetime(JST) にする。"""
    if s is None:
        return None
    s = str(s).strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(JST)
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=JST)
        return dt.astimezone(JST)
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d %H:%M", "%Y/%m/%d %H:%M", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=JST)
        except ValueError:
            continue
    return None


def iso(dt):
    return dt.astimezone(JST).isoformat(timespec="seconds") if dt else None


# ---------------- 入力の取得（fetch） ----------------

def gws_values(book_id, rng):
    params = json.dumps({"spreadsheetId": book_id, "range": rng})
    out = subprocess.run(
        ["timeout", "300", *GWS_CMD, "sheets", "spreadsheets", "values", "get",
         "--params", params],
        capture_output=True, text=True, timeout=330)
    if out.returncode != 0:
        raise RuntimeError(f"gws get failed rc={out.returncode}: {out.stderr[:300]}")
    return json.loads(out.stdout).get("values", [])


def kind_of(ref):
    r = (ref or "").upper()
    if r.startswith("STOP"):
        return "stop"
    if "PRICE" in r:
        return "price"
    return "new"


def is_accepted(result):
    r = (result or "").strip()
    return r.startswith("accepted") or r.startswith("受付")


def fetch_sends():
    values = gws_values(SENT_BOOK_ID, "A1:G10000")
    rows = []
    for r in values[1:]:
        r = (list(r) + [""] * 7)[:7]
        ref, pid, sent_at, result, price = r[0], r[1], r[2], r[3], r[4]
        if not ref or not pid:
            continue
        try:
            price_i = int(str(price).replace(",", "")) if str(price).strip() else None
        except ValueError:
            price_i = None
        st = parse_time(sent_at)
        rows.append({
            "ref": str(ref).strip(),
            "product_id": str(pid).strip(),
            "sent_at": iso(st),
            "result": str(result).strip(),
            "price": price_i,
            "kind": kind_of(ref),
            "accepted": is_accepted(result),
        })
    return rows


def fetch_webhook():
    """webhookタブの A:F だけ読む（raw は読まない）。商品イベントのみ残す。"""
    values = gws_values(API_LOG_BOOK_ID, "webhook!A1:F200000")
    rows = []
    for r in values[1:]:
        r = (list(r) + [""] * 6)[:6]
        received, _event, _uid, _refno, pid, status = r
        pid = str(pid).strip()
        if not pid:
            continue
        t = parse_time(received)
        rows.append({
            "received_at": iso(t),
            "product_id": pid,
            "status": str(status).strip(),
        })
    return rows


def fetch_listing():
    """compare.mjs の最新結果を {fetched_at, ids} に正規化する。"""
    with open(COMPARE_LATEST, encoding="utf-8") as f:
        d = json.load(f)
    ids = d.get("sets", {}).get("buymaIds") or d.get("buymaIds") or []
    return {"fetched_at": d.get("at"), "ids": [str(x) for x in ids],
            "complete": d.get("status") in ("ok", "diff")}


def do_fetch(inputs_dir):
    os.makedirs(inputs_dir, exist_ok=True)
    sends = fetch_sends()
    with open(os.path.join(inputs_dir, "sends.jsonl"), "w", encoding="utf-8") as f:
        for r in sends:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    webhook = fetch_webhook()
    with open(os.path.join(inputs_dir, "webhook.jsonl"), "w", encoding="utf-8") as f:
        for r in webhook:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    listing = fetch_listing()
    with open(os.path.join(inputs_dir, "listing.json"), "w", encoding="utf-8") as f:
        json.dump(listing, f, ensure_ascii=False)
    return {"sends": len(sends), "webhook": len(webhook),
            "listing_ids": len(listing["ids"]), "listing_at": listing["fetched_at"]}


# ---------------- 商品ページ価格（値下げの証拠） ----------------

def fetch_item_price(product_id):
    """公開商品ページの JSON-LD から価格を取る。取れなければ None。
    403/429 は例外（呼び出し側でその回を中止する）。"""
    url = f"https://www.buyma.com/item/{product_id}/"
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            html = res.read().decode("utf-8", "ignore")
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise
        if e.code == 404:
            return {"exists": False, "price": None}
        return {"exists": None, "price": None}
    prices = set()
    for m in re.finditer(r'"price"\s*:\s*"?(\d{3,})"?', html):
        prices.add(int(m.group(1)))
    if len(prices) == 1:
        return {"exists": True, "price": prices.pop()}
    return {"exists": True, "price": None}  # 一意に決まらなければ証拠にしない


# ---------------- 判定（check） ----------------

def load_jsonl(path):
    if not os.path.exists(path):
        return []
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def load_json(path, default):
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return default


def save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def judge(send, wh_by_pid, listing, item_pages, now, threshold):
    """戻り値: (status, detail, evidence dict)
    status: verified / mismatch / pending / unverifiable"""
    sent = parse_time(send["sent_at"])
    pid = send["product_id"]
    kind = send["kind"]
    deadline = sent + timedelta(seconds=threshold)
    past_deadline = now >= deadline

    # webhook: 送信後の全イベント。判定は「最新」ではなく
    # 「意図した状態が送信後に一度でも起きたか」で見る（後から別の送信や
    # 画面操作で状態が変わるのは、その送信自身の成否とは別物）。
    ev_after = [e for e in wh_by_pid.get(pid, [])
                if parse_time(e["received_at"]) and parse_time(e["received_at"]) >= sent]
    latest_after = ev_after[-1] if ev_after else None
    latest_after_status = latest_after["status"] if latest_after else None
    latest_after_at = parse_time(latest_after["received_at"]) if latest_after else None
    # 締切以降の時刻の webhook 証拠があるか
    wh_late = latest_after if (latest_after_at and latest_after_at >= deadline) else None
    stop_hit = any(e["status"] in STOP_STATUSES for e in ev_after)
    public_hit = any(e["status"] == "public" for e in ev_after)

    # 公開一覧: 送信後に取れた完全なスナップショットだけを証拠にする
    lst_at = parse_time(listing.get("fetched_at")) if listing else None
    lst_valid = bool(listing and listing.get("complete", True) and lst_at and lst_at >= sent)
    lst_late = bool(lst_valid and lst_at >= deadline)
    in_listing = (pid in set(listing["ids"])) if lst_valid else None

    ev = {}
    if latest_after:
        ev["webhook_latest"] = f"{latest_after_status}@{latest_after['received_at']}"
        ev["webhook_hits"] = f"stop={stop_hit} public={public_hit}"
    if lst_valid:
        ev["listing"] = f"{'掲載あり' if in_listing else '掲載なし'}@{listing['fetched_at']}"

    if kind == "stop":
        if stop_hit:
            return "verified", "webhookで停止ステータスを確認", ev
        if lst_valid and not in_listing:
            return "verified", "公開一覧から消えている", ev
        if not past_deadline:
            return "pending", "締切前（実物の変化を待っている）", ev
        if (wh_late and latest_after_status == "public") or (lst_late and in_listing):
            return "mismatch", "受付はされたが実物はまだ出品中", ev
        if not ev_after and not lst_valid:
            return "unverifiable", "送信後を覆う証拠が届いていない", ev
        return "pending", "実物の変化を待っている", ev

    if kind == "new":
        if public_hit:
            return "verified", "webhookで公開を確認", ev
        if lst_valid and in_listing:
            return "verified", "公開一覧に載っている", ev
        if latest_after_status == "in_review":
            return "pending", "審査中（正当な中間状態）", ev
        if not past_deadline:
            return "pending", "締切前（実物の変化を待っている）", ev
        if latest_after_status in STOP_STATUSES | {"draft"}:
            return "mismatch", f"受付はされたが一度も公開されず {latest_after_status} のまま", ev
        if lst_late and not in_listing:
            return "mismatch", "受付はされたが公開一覧に載っていない", ev
        if not ev_after and not lst_valid:
            return "unverifiable", "送信後を覆う証拠が届いていない", ev
        return "pending", "実物の変化を待っている", ev

    if kind == "price":
        ip = (item_pages or {}).get(pid)
        ip_at = parse_time(ip.get("fetched_at")) if ip else None
        if ip and ip_at and ip_at >= sent:
            ev["item_page"] = f"価格{ip.get('price')}@{ip['fetched_at']}"
            if ip.get("exists") is False:
                if past_deadline:
                    return "mismatch", "商品ページが無く、値下げ以前に公開されていない", ev
                return "pending", "商品ページが無い（反映待ちの可能性）", ev
            if ip.get("price") is not None:
                if ip["price"] == send["price"]:
                    return "verified", "商品ページの価格が送信価格と一致", ev
                if ip_at >= deadline:
                    return "mismatch", \
                        f"受付はされたが実物の価格は {ip['price']} 円（送信価格 {send['price']} 円）", ev
                return "pending", "価格がまだ送信価格になっていない（締切前）", ev
        # 商品ページ証拠が無い時でも、「送信後に一度も公開されていない」時だけ
        # 値下げ以前の問題として mismatch にできる。公開された実績がある物は
        # 後から止められていても、その値下げの成否とは別なので pending。
        if not past_deadline:
            return "pending", "締切前（商品ページ価格の確認待ち）", ev
        was_public = public_hit or (lst_valid and in_listing)
        if not was_public and (latest_after_status in STOP_STATUSES
                               or (lst_valid and not in_listing)):
            return "mismatch", "商品が公開されておらず値下げが効く状態にない", ev
        if not ev_after and not lst_valid and not ip:
            return "unverifiable", "送信後を覆う証拠が届いていない", ev
        return "pending", "商品ページ価格の確認待ち", ev

    return "unverifiable", f"未知の種別 {kind}", ev


def do_check(inputs_dir, state_dir, shared_urgent_path, now, threshold,
             shared_alert=True):
    sends = load_jsonl(os.path.join(inputs_dir, "sends.jsonl"))
    webhook = load_jsonl(os.path.join(inputs_dir, "webhook.jsonl"))
    listing_path = os.path.join(inputs_dir, "listing.json")
    listing = load_json(listing_path, None) if os.path.exists(listing_path) else None
    item_pages = load_json(os.path.join(inputs_dir, "item_pages.json"), {})

    wh_by_pid = {}
    for e in webhook:
        wh_by_pid.setdefault(e["product_id"], []).append(e)
    for pid in wh_by_pid:
        wh_by_pid[pid].sort(key=lambda e: e["received_at"] or "")

    ledger_path = os.path.join(state_dir, "send-verify-ledger.json")
    ledger = load_json(ledger_path, {})
    urgent_log = os.path.join(state_dir, "urgent-alerts.jsonl")

    counts = {"verified": 0, "mismatch": 0, "pending": 0, "unverifiable": 0,
              "superseded": 0}
    new_alerts, resolved = [], []

    # 値下げは「今の価格」が1つしかないため、同一商品の古い値下げ送信は
    # 最新の送信で代表して判定する（古い送信を今の価格で誤検知しない）。
    latest_price_sent = {}
    for s in sends:
        if s.get("accepted") and s["kind"] == "price":
            cur = latest_price_sent.get(s["product_id"])
            if cur is None or (s["sent_at"] or "") > (cur["sent_at"] or ""):
                latest_price_sent[s["product_id"]] = s

    for s in sends:
        if not s.get("accepted"):
            continue
        key = f"{s['ref']}|{s['sent_at']}"
        prev = ledger.get(key, {})
        if prev.get("status") == "verified" and not prev.get("alerted_at"):
            counts["verified"] += 1
            continue
        if s["kind"] == "price" and latest_price_sent.get(s["product_id"]) is not s:
            ledger[key] = {
                "ref": s["ref"], "product_id": s["product_id"], "kind": s["kind"],
                "sent_at": s["sent_at"], "expected_price": s.get("price"),
                "status": "superseded",
                "detail": "同一商品の新しい値下げ送信があるため、そちらで判定する",
                "evidence": {}, "checked_at": iso(now),
                "alerted_at": prev.get("alerted_at"),
                "resolved_at": prev.get("resolved_at"),
            }
            counts["superseded"] += 1
            continue
        status, detail, ev = judge(s, wh_by_pid, listing, item_pages, now, threshold)
        entry = {
            "ref": s["ref"], "product_id": s["product_id"], "kind": s["kind"],
            "sent_at": s["sent_at"], "expected_price": s.get("price"),
            "status": status, "detail": detail, "evidence": ev,
            "checked_at": iso(now),
            "alerted_at": prev.get("alerted_at"),
            "resolved_at": prev.get("resolved_at"),
        }
        if status == "mismatch" and not prev.get("alerted_at"):
            alert = {
                "id": f"sendverify-{s['ref']}-{re.sub(r'[^0-9]', '', s['sent_at'] or '')[:12]}",
                "kind": "send_not_effective",
                "at": iso(now),
                "ref": s["ref"], "product_id": s["product_id"],
                "send_kind": s["kind"], "sent_at": s["sent_at"],
                "detail": detail, "evidence": ev,
            }
            new_alerts.append(alert)
            entry["alerted_at"] = iso(now)
        if status == "verified" and prev.get("alerted_at") and not prev.get("resolved_at"):
            resolved.append({
                "id": f"sendverify-{s['ref']}-{re.sub(r'[^0-9]', '', s['sent_at'] or '')[:12]}",
                "kind": "send_not_effective_resolved",
                "at": iso(now), "ref": s["ref"], "product_id": s["product_id"],
                "detail": detail,
            })
            entry["resolved_at"] = iso(now)
        ledger[key] = entry
        counts[status] += 1

    save_json(ledger_path, ledger)

    if new_alerts or resolved:
        os.makedirs(state_dir, exist_ok=True)
        with open(urgent_log, "a", encoding="utf-8") as f:
            for a in new_alerts + resolved:
                f.write(json.dumps(a, ensure_ascii=False) + "\n")
    if shared_alert and shared_urgent_path:
        cur = load_json(shared_urgent_path, {"alerts": []})
        lst = [a for a in cur.get("alerts", [])]
        resolved_ids = {r["id"] for r in resolved}
        lst = [a for a in lst if a.get("id") not in resolved_ids]
        new_ids = {a["id"] for a in new_alerts}
        lst = [a for a in lst if a.get("id") not in new_ids] + new_alerts
        save_json(shared_urgent_path, {"updated_at": iso(now), "alerts": lst})

    summary = {"at": iso(now), "threshold_sec": threshold, "counts": counts,
               "new_alerts": len(new_alerts), "resolved": len(resolved),
               "targets": sum(counts.values())}
    save_json(os.path.join(state_dir, "last-check-summary.json"), summary)
    return summary, new_alerts


# ---------------- 商品ページ取得（run の前段） ----------------

def fill_item_pages(inputs_dir, state_dir, now, threshold):
    """値下げの未確認分（締切を過ぎた物だけ）の商品ページ価格を取る。"""
    sends = load_jsonl(os.path.join(inputs_dir, "sends.jsonl"))
    ledger = load_json(os.path.join(state_dir, "send-verify-ledger.json"), {})
    path = os.path.join(inputs_dir, "item_pages.json")
    pages = load_json(path, {})
    todo = []
    for s in sends:
        if not s.get("accepted") or s["kind"] != "price":
            continue
        key = f"{s['ref']}|{s['sent_at']}"
        if ledger.get(key, {}).get("status") == "verified":
            continue
        sent = parse_time(s["sent_at"])
        if not sent or now < sent + timedelta(seconds=threshold):
            continue
        pid = s["product_id"]
        got = pages.get(pid)
        if got and parse_time(got.get("fetched_at")) and \
                parse_time(got["fetched_at"]) >= sent:
            continue
        todo.append(pid)
    fetched = 0
    for pid in sorted(set(todo)):
        try:
            r = fetch_item_price(pid)
        except Exception as e:
            print(f"item page fetch stopped: {e}", file=sys.stderr)
            break
        r["fetched_at"] = iso(now)
        pages[pid] = r
        fetched += 1
        time.sleep(1.1)
    if fetched:
        save_json(path, pages)
    return fetched


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["fetch", "check", "run"])
    ap.add_argument("--inputs-dir", default=os.path.join(HERE, "inputs"))
    ap.add_argument("--state-dir", default=os.path.join(HERE, "state"))
    ap.add_argument("--shared-urgent", default=SHARED_URGENT_F)
    ap.add_argument("--no-shared-alert", action="store_true")
    ap.add_argument("--threshold-sec", type=int, default=DEFAULT_THRESHOLD_SEC)
    ap.add_argument("--now", default=None, help="判定時刻（ISO）。テスト用")
    args = ap.parse_args()

    now = parse_time(args.now) if args.now else datetime.now(JST)

    if args.mode in ("fetch", "run"):
        try:
            info = do_fetch(args.inputs_dir)
        except Exception as e:
            print(json.dumps({"status": "fetch_failed", "error": str(e)[:300]},
                             ensure_ascii=False))
            return 3
        print(json.dumps({"fetched": info}, ensure_ascii=False))
        if args.mode == "fetch":
            return 0

    if args.mode == "run":
        n = fill_item_pages(args.inputs_dir, args.state_dir, now, args.threshold_sec)
        print(json.dumps({"item_pages_fetched": n}, ensure_ascii=False))

    summary, alerts = do_check(
        args.inputs_dir, args.state_dir,
        None if args.no_shared_alert else args.shared_urgent,
        now, args.threshold_sec, shared_alert=not args.no_shared_alert)
    print(json.dumps(summary, ensure_ascii=False))
    for a in alerts:
        print(f"ALERT: send_not_effective {a['ref']} 商品{a['product_id']} "
              f"種別{a['send_kind']} 送信{a['sent_at']} {a['detail']}")
    return 2 if summary["counts"]["mismatch"] else 0


if __name__ == "__main__":
    sys.exit(main())
