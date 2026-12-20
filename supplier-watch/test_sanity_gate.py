#!/usr/bin/env python3
"""sanity_gate のテスト。障害テスト3種（仕様書 §7）を含む。

T1: 200 だが中身がエラーページ（値段・品番が空だらけ）→ G3 が当たり、
    その店は accepted にならない（前回のまま）。
T2: 1店だけ失敗（件数が激減）、ほかは成功 → 失敗した店だけ G1 で止まり、
    他の店は通常どおり accepted になる。
T3: 古いデータのまま（accepted の年齢が線を超える）→ その店の値段は
    下流で使えない（usable=False）。
"""
import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sanity_gate import evaluate_shop, staleness_verdict  # noqa: E402

JST = timezone(timedelta(hours=9))
ok = True


def check(label, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + label)
    ok = ok and cond


def items(n, price=10000, sku_prefix="SKU"):
    return {f"k{i}": {"price": price, "sku": f"{sku_prefix}{i}",
                      "in_stock": True} for i in range(n)}


# ---------- 通常形: ほぼ変化なし → accepted ----------
r = evaluate_shop(items(100), items(100), "BIFFI")
check("通常形（変化なし）は accepted", r["accepted"] and not r["hits"])

# 少しの減少（5%）は注意にもならない
r = evaluate_shop(items(100), items(95), "BIFFI")
check("5%減少は accepted（注意もなし）", r["accepted"] and not r["notes"])

# 15%減少は記録のみの注意で accepted
r = evaluate_shop(items(100), items(85), "BIFFI")
check("15%減少は注意つきで accepted", r["accepted"] and len(r["notes"]) == 1)

# 小幅な値動き（5%）が全体に起きても G2 には当たらない
after = items(100)
for v in after.values():
    v["price"] = 10500
r = evaluate_shop(items(100), after, "BIFFI")
check("全件5%の値動きは G2 に当たらない", r["accepted"])

# ---------- T1: エラーページ（値段・品番が空だらけ） ----------
after = {f"k{i}": {"price": None, "sku": "", "in_stock": None}
         for i in range(100)}
r = evaluate_shop(items(100), after, "BIFFI")
gates = {h["gate"] for h in r["hits"]}
check("T1: エラーページは accepted にならない", not r["accepted"])
check("T1: G3a（値段の空）が当たる", "G3a" in gates)
check("T1: G3c（品番の空）が当たる", "G3c" in gates)

# 値段の空が 0.5%（1%未満）なら G3a には当たらない
after = items(1000)
for i in range(5):
    after[f"k{i}"]["price"] = None
r = evaluate_shop(items(1000), after, "BIFFI")
check("値段の空 0.5% は G3a に当たらない", r["accepted"])

# ---------- T2: 1店だけ激減、他店は正常 ----------
r_bad = evaluate_shop(items(100), items(55), "SNS")
r_good = evaluate_shop(items(100), items(101), "BIFFI")
check("T2: 45%減少の店は G1 で止まる",
      not r_bad["accepted"] and any(h["gate"] == "G1" for h in r_bad["hits"]))
check("T2: 正常な店は accepted のまま", r_good["accepted"])

# 0件は G1（100%減少）として止まる
r = evaluate_shop(items(100), {}, "SNS")
check("0件は G1 で止まる", not r["accepted"]
      and any(h["gate"] == "G1" for h in r["hits"]))

# G2: 共通商品の 25% が >=30% 動いたら当たる
before = items(100)
after = items(100)
for i in range(25):
    after[f"k{i}"]["price"] = 14000  # +40%
r = evaluate_shop(before, after, "italist")
check("G2: 25%の商品が40%動くと当たる",
      not r["accepted"] and any(h["gate"] == "G2" for h in r["hits"]))

# ---------- T3: 古さ（G4） ----------
base = datetime(2026, 12, 20, 0, 0, tzinfo=JST)
acc = (base).isoformat()
v = staleness_verdict(acc, base + timedelta(hours=5), "full")
check("T3: full 層 5時間は使える（線6時間）", v["usable"])
v = staleness_verdict(acc, base + timedelta(hours=7), "full")
check("T3: full 層 7時間は使えない（線6時間）", not v["usable"])
v = staleness_verdict(acc, base + timedelta(hours=1, minutes=30), "watch")
check("T3: watch 層 1.5時間は使える（線2時間）", v["usable"])
v = staleness_verdict(acc, base + timedelta(hours=2, minutes=30), "watch")
check("T3: watch 層 2.5時間は使えない（線2時間）", not v["usable"])
v = staleness_verdict("", base, "watch")
check("T3: 時刻が読めない時は使えない側に倒す", not v["usable"])

# ---------- G3a の watch 層の解釈（2026-12-21 実測で追加） ----------
# 在庫なし行は値段が空なのが正常 → G3a に当たらない
after = items(100)
for i in range(90, 100):  # 10% が在庫なし＋値段なし
    after[f"k{i}"] = {"price": None, "sku": f"SKU{i}", "in_stock": False}
r = evaluate_shop(items(100), after, "BIFFI")
check("G3a: 在庫なし行の値段なしは当たらない",
      r["accepted"] and not any(h["gate"] == "G3a" for h in r["hits"]))
# 在庫あり行の値段なしは parse 失敗として当たる
after2 = items(100)
for i in range(90, 100):
    after2[f"k{i}"] = {"price": None, "sku": f"SKU{i}", "in_stock": True}
r = evaluate_shop(items(100), after2, "BIFFI")
check("G3a: 在庫あり行の値段なしは当たる",
      not r["accepted"] and any(h["gate"] == "G3a" for h in r["hits"]))

print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
