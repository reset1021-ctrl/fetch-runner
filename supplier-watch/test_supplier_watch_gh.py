#!/usr/bin/env python3
"""supplier_watch_gh の純粋部分（shop_items / build_stamp）のテスト。
Drive・ネットワーク・実際の取得は使わない。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from supplier_watch_gh import shop_items, build_stamp, rotation_order  # noqa: E402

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

# --- rotation_order（全店ローテーションの順番） ---
import tempfile  # noqa: E402

csv_text = (
    "buyma_id,shop,sku,source,supplier_url\n"
    "1,AAA,a1,出品中,https://example.com/1\n"
    "2,BBB,b1,出品中,https://example.com/2\n"
    "3,AAA,a2,出品中,https://example.com/3\n"
    "4,CCC,c1,次の候補,https://example.com/4\n"
    "5,DDD,d1,出品中,\n"
    "6,EEE,e1,出品中,https://example.com/6\n"
)
with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False,
                                 encoding="utf-8") as tf:
    tf.write(csv_text)
    tpath = tf.name
acc = {"AAA": {"at": "2026-12-21T03:00:00+09:00"},
       "EEE": {"at": "2026-12-20T03:00:00+09:00"}}
order = rotation_order(tpath, acc)
check("ローテーション: 次の候補と URL なしは対象外",
      set(order) == {"AAA", "BBB", "EEE"})
check("ローテーション: 未実施の店が先", order[0] == "BBB")
check("ローテーション: accepted が古い順", order[1:] == ["EEE", "AAA"])
check("ローテーション: accepted が空なら targets の初出順",
      rotation_order(tpath, {}) == ["AAA", "BBB", "EEE"])
check("ローテーション: ファイルが無ければ空",
      rotation_order("/nonexistent/targets.csv", acc) == [])

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
