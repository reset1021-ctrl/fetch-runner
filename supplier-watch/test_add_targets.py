#!/usr/bin/env python3
"""見張り表へ足す所・同じ商品ページの見分け・THEBSの読み取りのテスト（外へは取りに行かない）"""
import os, sys
H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, os.path.join(H, "vendor")]
from supplier_watch_gh import merge_rows
import supplier_watch as w
R = [{"buyma_id": "1", "shop": "THEBS", "sku": "A-1", "source": "出品中"}, {"buyma_id": "", "shop": "THEBS", "sku": "B2", "source": "次の候補"}]
U = "https://x.com/products/a"; A = lambda i, k, s="THEBS", u=U: {"buyma_id": i, "shop": s, "sku": k, "source": "出品中", "supplier_url": u}
new, sk = merge_rows(R, [A("1", "Z"), A("2", "a1"), A("3", "B2"), A("3", "C"), A("4", ""), A("5", "D", "NO"), A("6", "E", u="")])
assert [x["buyma_id"] for x in new] == ["3"] and sk == {"id": 2, "key": 1, "bad": 3, "swap": 0}, (new, sk)
assert merge_rows(R + new, new)[0] == []
Q = [dict(r) for r in R]; n2, s2 = merge_rows(Q, [dict(A("9", "A1"), replace_id="1", name="n")])
assert n2 == [] and s2["swap"] == 1 and Q[0]["buyma_id"] == "9" and merge_rows(Q, [dict(A("9", "A1"), replace_id="1", name="n")])[1]["id"] == 1
assert merge_rows([dict(r) for r in R], [dict(A("9", "A1"), replace_id="7", name="n")])[1]["key"] == 1
S = w.same_product_page
assert S("https://jp.slamjam.com/products/a-1", "https://slamjam.com/en-jp/products/a-1")
assert S("https://www.g.com/products/a", "https://g.com/products/a")
assert not S("https://g.com/products/a", "https://g.com/products/b") and not S("https://g.com/products/a", "https://h.com/products/a") and not S("https://g.com/x", "https://g.com/y")
P = '<script type="application/ld+json">{"@type":"Product","sku":"AB1","offers":{"price":"100","availability":"https://schema.org/%s"}}</script><label class="size-element" data-size-suggested="48 (IT)">x</label><label class="size-element disabled" data-size-suggested="50 (IT)">x</label>'
w.THEBS_GAP = 0; row = {"shop": "THEBS", "sku": "AB-1", "supplier_url": "https://www.thebs.com/it/a-12345"}
def go(st, body="", h={}): w.sc.fetch = lambda u, method="GET", timeout=25, extra=(): (st, h, body.encode()); return w.check_price(dict(row), 0)
o = go(200, P % "InStock"); assert (o["verdict"], o["price_avail_min"], o["sizes_in_stock"]) == ("in_stock", 100.0, "48 (IT)"), o
assert go(200, P % "OutOfStock")["verdict"] == "sold_out" and go(200, "<html>")["verdict"] == "unknown"
assert go(302, h={"location": "/it/donna/portafogli"})["verdict"] == "gone" and go(429)["blocked"]
row["sku"] = "ZZ"; assert go(200, P % "InStock")["sku_gate"] == "mismatch"
print("PASS")
