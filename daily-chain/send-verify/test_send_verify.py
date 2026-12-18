#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""send_verify.py の段5改修（2026-12-19）のテスト。

- superseded 分岐（画面上書きを急ぎから外す。日付だけの画面操作は同じ日なら
  送信より後と見なす）
- webhook失敗知らせの入力（request_uid 第一、商品ID＋failed_at でも対応づけ）
- 既知リスト（キーは request_uid または送信日時＋商品ID。商品IDだけでは
  照合しない＝同じ商品への次の送信を黙らせない）
- 既存の判定（verified / mismatch / pending 等）の回帰

実行: python3 test_send_verify.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import send_verify as sv

NOW = sv.parse_time("2026-12-19T12:00:00+09:00")
TH = 2 * 3600
RESULTS = []


def check(label, cond):
    RESULTS.append((label, bool(cond)))
    print(("PASS " if cond else "FAIL ") + label)


def send(ref, pid, sent_at, price, kind, result="accepted"):
    return {"ref": ref, "product_id": pid, "sent_at": sent_at,
            "result": result, "uid": None, "price": price,
            "kind": kind, "accepted": True}


def page(price, exists=True):
    return {"exists": exists, "price": price,
            "fetched_at": "2026-12-19T10:00:00+09:00"}


def op(pid, kind, at=None, date=None, date_only=False, price=None):
    return {"product_id": pid, "kind": kind, "at": at, "date": date,
            "date_only": date_only, "price": price}


# ---------- 単体: 画面操作の前後判定 ----------
sent = sv.parse_time("2026-12-18T05:47:00+09:00")
check("screen_op_after: 日付だけ・同じ日は後",
      sv.screen_op_after(op("1", "price", date="2026-12-18", date_only=True), sent))
check("screen_op_after: 日付だけ・前日は後ではない",
      not sv.screen_op_after(op("1", "price", date="2026-12-17", date_only=True), sent))
check("screen_op_after: 日付だけ・翌日は後",
      sv.screen_op_after(op("1", "price", date="2026-12-19", date_only=True), sent))
check("screen_op_after: 日時あり・同時刻は後",
      sv.screen_op_after(op("1", "price", at="2026-12-18T05:47:00+09:00"), sent))
check("screen_op_after: 日時あり・前は後ではない",
      not sv.screen_op_after(op("1", "price", at="2026-12-18T05:46:00+09:00"), sent))
check("parse_screen_time: 日付だけは date_only",
      sv.parse_screen_time("2026-12-18")["date_only"] is True)
check("parse_screen_time: 日時ありは date_only でない",
      sv.parse_screen_time("2026-12-18 20:53")["date_only"] is False)

# ---------- 単体: 失敗の対応づけ ----------
s_old = send("STOP-2001", "2001", "2026-12-18T05:00:00+09:00", None, "stop")
s_new = send("STOP-2001", "2001", "2026-12-18T06:00:00+09:00", None, "stop")
f2001 = {"request_uid": "u-x", "product_id": "2001", "reference_number": "",
         "errors": "base: アカウント制限のため処理できない。",
         "failed_at": "2026-12-18T06:05:00+09:00", "received_at": None}
att = sv.attribute_failures([s_old, s_new], [f2001])
check("attribute: 失敗は failed_at 以前の最新の送信に付く",
      att.get("STOP-2001|2026-12-18T06:00:00+09:00") is f2001
      and "STOP-2001|2026-12-18T05:00:00+09:00" not in att)
s_uid = send("PRICE-2002", "2002", "2026-12-18T05:00:00+09:00", 100, "price",
             result="accepted 20261218958000000000000000001")
f_uid = {"request_uid": "20261218958000000000000000001", "product_id": "2002",
         "reference_number": "", "errors": "base: x",
         "failed_at": "2026-12-18T05:01:00+09:00", "received_at": None}
att2 = sv.attribute_failures([s_uid], [f_uid])
check("attribute: request_uid の一致が第一",
      att2.get("PRICE-2002|2026-12-18T05:00:00+09:00") is f_uid)

# ---------- 単体: 既知リストの照合 ----------
entries = [
    {"request_uid": "20261218958000000000000000999", "reason": "r1"},
    {"product_id": "3002", "sent_at": "2026-12-18T05:00:00+09:00", "reason": "r2"},
    {"product_id": "3003", "reason": "商品IDだけ（照合されないはず）"},
]
check("known: request_uid で一致",
      sv.match_known(send("P", "3001", "2026-12-18T05:00:00+09:00", 1, "price",
                          result="accepted 20261218958000000000000000999"),
                     entries) is not None)
check("known: 送信日時＋商品ID で一致",
      sv.match_known(send("P", "3002", "2026-12-18T05:00:00+09:00", 1, "price"),
                     entries) is not None)
check("known: 同じ商品でも別の送信は一致しない",
      sv.match_known(send("P", "3002", "2026-12-19T05:00:00+09:00", 1, "price"),
                     entries) is None)
check("known: 商品IDだけのエントリでは一致しない",
      sv.match_known(send("P", "3003", "2026-12-18T05:00:00+09:00", 1, "price"),
                     entries) is None)

# ---------- 統合: do_check ----------
sends = [
    send("PRICE-1001", "1001", "2026-12-18T05:00:00+09:00", 10000, "price"),
    send("PRICE-1002", "1002", "2026-12-18T05:00:00+09:00", 10000, "price"),
    send("PRICE-1003", "1003", "2026-12-18T05:00:00+09:00", 10000, "price"),
    send("PRICE-1004", "1004", "2026-12-18T05:47:00+09:00", 10000, "price"),
    send("PRICE-1005", "1005", "2026-12-18T05:47:00+09:00", 10000, "price"),
    send("PRICE-1006", "1006", "2026-12-18T05:00:00+09:00", 10000, "price"),
    send("PRICE-1007", "1007", "2026-12-18T05:48:00+09:00", 96390, "price"),
    send("PRICE-1008", "1008", "2026-12-18T05:46:00+09:00", 10000, "price",
         result="accepted 20261218958000000000000000008"),
    send("PRICE-1009", "1009", "2026-12-18T05:46:00+09:00", 50000, "price"),
    send("STOP-1010a", "1010", "2026-12-18T05:00:00+09:00", None, "stop"),
    send("STOP-1010b", "1010", "2026-12-18T06:00:00+09:00", None, "stop"),
    send("PRICE-1011", "1011", "2026-12-18T05:46:00+09:00", 10000, "price",
         result="accepted 20261218958000000000000000011"),
    send("PRICE-1012", "1012", "2026-12-18T05:00:00+09:00", 10000, "price"),
    send("STOP-1013a", "1013", "2026-12-17T05:00:00+09:00", None, "stop"),
    send("STOP-1013b", "1013", "2026-12-18T05:00:00+09:00", None, "stop"),
    send("STOP-1014", "1014", "2026-12-18T05:00:00+09:00", None, "stop"),
    send("SHOP-1015", "1015", "2026-12-18T05:00:00+09:00", 7000, "new"),
    send("PRICE-1016", "1016", "2026-12-18T05:46:00+09:00", 10000, "price"),
    send("PRICE-1017", "1017", "2026-12-18T05:46:00+09:00", 10000, "price"),
    send("PRICE-1018old", "1018", "2026-12-17T05:00:00+09:00", 11000, "price"),
    send("PRICE-1018", "1018", "2026-12-18T05:00:00+09:00", 10000, "price"),
]
item_pages = {
    "1001": page(10000), "1002": page(9000), "1003": page(9000),
    "1004": page(8000), "1005": page(8000), "1006": page(8000),
    "1007": page(None, exists=False),
    "1008": page(9000), "1009": page(48000),
    "1011": page(9000), "1012": page(9000),
    "1016": page(10000), "1017": page(8000), "1018": page(10000),
}
screen_ops = [
    op("1003", "price", at="2026-12-18T20:00:00+09:00", date="2026-12-18", price=9000),
    op("1004", "price", date="2026-12-18", date_only=True, price=8000),
    op("1005", "price", date="2026-12-17", date_only=True, price=8000),
    op("1006", "price", at="2026-12-18T20:00:00+09:00", date="2026-12-18", price=7000),
    op("1007", "stop", at="2026-12-19T05:47:00+09:00", date="2026-12-19"),
    op("1017", "price", at="2026-12-18T21:00:00+09:00", date="2026-12-18", price=8000),
]
failures = [
    {"request_uid": "20261218958000000000000000008", "product_id": "1008",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T05:47:13+09:00", "received_at": "2026-12-18T05:47:56+09:00"},
    {"request_uid": "20261218959999999999999999999", "product_id": "1009",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T05:47:00+09:00", "received_at": "2026-12-18T05:47:40+09:00"},
    {"request_uid": "20261218958888888888888888888", "product_id": "1010",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T06:05:00+09:00", "received_at": "2026-12-18T06:05:40+09:00"},
    {"request_uid": "20261218958000000000000000011", "product_id": "1011",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T05:47:13+09:00", "received_at": "2026-12-18T05:47:56+09:00"},
    {"request_uid": "20261218957777777777777777777", "product_id": "1016",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T05:47:00+09:00", "received_at": "2026-12-18T05:47:40+09:00"},
    {"request_uid": "20261218956666666666666666666", "product_id": "1017",
     "reference_number": "", "errors": "base: アカウント制限のため処理できない。",
     "failed_at": "2026-12-18T05:47:00+09:00", "received_at": "2026-12-18T05:47:40+09:00"},
]
webhook = [
    {"received_at": "2026-12-18T06:00:00+09:00", "product_id": "1014",
     "status": "buyer_suspended"},
]
listing = {"fetched_at": "2026-12-19T11:00:00+09:00",
           "ids": ["1010", "1013", "1015"], "complete": True}
known = {"version": 1, "entries": [
    {"request_uid": "20261218958000000000000000011", "product_id": "1011",
     "sent_at": "2026-12-18T05:46:00+09:00", "reason": "送り直さないと決定",
     "checked_on": "2026-12-19"},
    {"product_id": "1012", "sent_at": "2026-12-18T05:00:00+09:00",
     "reason": "調査で説明済み", "checked_on": "2026-12-19"},
    {"product_id": "1013", "sent_at": "2026-12-17T05:00:00+09:00",
     "reason": "調査で説明済み", "checked_on": "2026-12-19"},
    {"product_id": "1002", "reason": "商品IDだけ（照合されないはず）",
     "checked_on": "2026-12-19"},
]}

tmp = tempfile.mkdtemp()
inputs = os.path.join(tmp, "inputs")
state = os.path.join(tmp, "state")
os.makedirs(inputs)
def wj(name, rows):
    with open(os.path.join(inputs, name), "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
wj("sends.jsonl", sends)
wj("webhook.jsonl", webhook)
wj("webhook_failures.jsonl", failures)
wj("screen_ops.jsonl", screen_ops)
with open(os.path.join(inputs, "listing.json"), "w", encoding="utf-8") as f:
    json.dump(listing, f, ensure_ascii=False)
with open(os.path.join(inputs, "item_pages.json"), "w", encoding="utf-8") as f:
    json.dump(item_pages, f, ensure_ascii=False)
known_path = os.path.join(tmp, "known.json")
with open(known_path, "w", encoding="utf-8") as f:
    json.dump(known, f, ensure_ascii=False)

summary, alerts = sv.do_check(inputs, state, None, NOW, TH,
                              shared_alert=False, known_path=known_path)
ledger = sv.load_json(os.path.join(state, "send-verify-ledger.json"), {})

def st(ref, sent_at):
    return ledger.get(f"{ref}|{sent_at}", {}).get("status")

check("統合 verified: 価格一致", st("PRICE-1001", "2026-12-18T05:00:00+09:00") == "verified")
check("統合 mismatch: 説明の無い価格の食い違い",
      st("PRICE-1002", "2026-12-18T05:00:00+09:00") == "mismatch")
check("統合 superseded: 画面値段（日時あり）",
      st("PRICE-1003", "2026-12-18T05:00:00+09:00") == "superseded")
check("統合 superseded: 画面値段（日付だけ・同じ日）",
      st("PRICE-1004", "2026-12-18T05:47:00+09:00") == "superseded")
check("統合 mismatch: 画面値段（日付だけ・前日）は上書き扱いにしない",
      st("PRICE-1005", "2026-12-18T05:47:00+09:00") == "mismatch")
check("統合 mismatch: 画面値段が実物と合わない",
      st("PRICE-1006", "2026-12-18T05:00:00+09:00") == "mismatch")
check("統合 superseded: ページ無し＋画面停止",
      st("PRICE-1007", "2026-12-18T05:48:00+09:00") == "superseded")
check("統合 api_failed: uid 一致",
      st("PRICE-1008", "2026-12-18T05:46:00+09:00") == "api_failed")
check("統合 api_failed: 商品ID＋failed_at の対応づけ",
      st("PRICE-1009", "2026-12-18T05:46:00+09:00") == "api_failed")
check("統合 対応づけ: 古い停止送信には失敗を付けない",
      st("STOP-1010a", "2026-12-18T05:00:00+09:00") == "mismatch")
check("統合 api_failed: 新しい停止送信に付く",
      st("STOP-1010b", "2026-12-18T06:00:00+09:00") == "api_failed")
check("統合 known: api_failed でも既知（uid）なら急ぎから外す",
      st("PRICE-1011", "2026-12-18T05:46:00+09:00") == "known")
check("統合 known: 既知（送信日時＋商品ID）",
      st("PRICE-1012", "2026-12-18T05:00:00+09:00") == "known")
check("統合 known: 既知の送信は急ぎから外す",
      st("STOP-1013a", "2026-12-17T05:00:00+09:00") == "known")
check("統合 mismatch: 同じ商品の次の送信は既知で黙らせない",
      st("STOP-1013b", "2026-12-18T05:00:00+09:00") == "mismatch")
check("統合 verified: 停止（webhook）", st("STOP-1014", "2026-12-18T05:00:00+09:00") == "verified")
check("統合 verified: 新規（一覧）", st("SHOP-1015", "2026-12-18T05:00:00+09:00") == "verified")
check("統合 verified: 失敗知らせがあっても価格が一致すれば verified",
      st("PRICE-1016", "2026-12-18T05:46:00+09:00") == "verified")
check("統合 superseded: 画面上書きは api_failed より優先",
      st("PRICE-1017", "2026-12-18T05:46:00+09:00") == "superseded")
check("統合 superseded: 古い値下げは新しい送信で代表",
      st("PRICE-1018old", "2026-12-17T05:00:00+09:00") == "superseded")
check("統合 verified: 新しい値下げは価格一致",
      st("PRICE-1018", "2026-12-18T05:00:00+09:00") == "verified")

alert_kinds = {a["ref"]: a["kind"] for a in alerts}
check("知らせ: mismatch は send_not_effective",
      alert_kinds.get("PRICE-1002") == "send_not_effective")
check("知らせ: api_failed は send_api_failed",
      alert_kinds.get("PRICE-1008") == "send_api_failed")
check("知らせ: superseded / known には知らせを出さない",
      "PRICE-1003" not in alert_kinds and "PRICE-1011" not in alert_kinds
      and "PRICE-1012" not in alert_kinds)
c = summary["counts"]
check("件数の検算: 合計が対象数と一致",
      sum(c.values()) == summary["targets"] == len(sends))
check("件数の内訳: verified5 mismatch5 superseded5 api_failed3 known3",
      c["verified"] == 5 and c["mismatch"] == 5 and c["superseded"] == 5
      and c["api_failed"] == 3 and c["known"] == 3)

failed = [label for label, ok in RESULTS if not ok]
print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} PASS")
sys.exit(1 if failed else 0)
