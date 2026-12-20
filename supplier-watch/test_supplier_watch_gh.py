#!/usr/bin/env python3
"""supplier_watch_gh の純粋部分（shop_items / build_stamp）のテスト。
Drive・ネットワーク・実際の取得は使わない。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from supplier_watch_gh import shop_items, build_stamp  # noqa: E402

ok = True


def check(label, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + label)
    ok = ok and cond


state = {
    "BIFFI|111": {"shop": "BIFFI", "sku": "111", "in_stock": True,
                  "price_avail_min": 120.0},
    "BIFFI|222": {"shop": "BIFFI", "sku": "222", "in_stock": False,
                  "price_avail_min": None},
    "SNS|999": {"shop": "SNS", "sku": "999", "in_stock": True,
                "price_avail_min": 50.0},
}
items = shop_items(state, "BIFFI")
check("対象店だけを取り出す", set(items) == {"BIFFI|111", "BIFFI|222"})
check("price は price_avail_min を使う", items["BIFFI|111"]["price"] == 120.0)
check("値段なしは None のまま（関門 G3a が拾える形）",
      items["BIFFI|222"]["price"] is None)
check("in_stock を写す", items["BIFFI|222"]["in_stock"] is False)
check("空の state は空を返す", shop_items({}, "BIFFI") == {})
check("None の state は空を返す", shop_items(None, "BIFFI") == {})

alive = {"last_ok_at": "2026-12-20T11:00:00+09:00",
         "heartbeat_at": "2026-12-20T11:05:00+09:00",
         "processed": 120, "ok": 118, "unknown": 2, "finished": True}
gate = {"accepted": False, "hits": [{"gate": "G1"}]}
s = build_stamp(alive, gate, "BIFFI", "2026-12-20T11:06:00+09:00")
check("印の source は github-actions", s["source"] == "github-actions")
check("印の last_ok_at は alive の値", s["last_ok_at"] == alive["last_ok_at"])
check("関門の結果を印に残す", s["gate_accepted"] is False
      and s["gate_hits"] == ["G1"])
s2 = build_stamp(None, None, "BIFFI", "2026-12-20T11:06:00+09:00")
check("alive が無くても印は作れる（last_ok_at は空）", s2["last_ok_at"] == "")

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
