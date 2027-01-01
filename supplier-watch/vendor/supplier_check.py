#!/usr/bin/env python3
"""仕入れ先（Shopify各店）の在庫確認。

判定:
  in_stock  : .js の variants に available=true がある -> sizes_in_stock に一覧
  sold_out  : 商品ページはあるが全 variant available=false -> 停止
  gone      : 404、または /collections/ 等へリダイレクト（商品消滅）-> 停止
  unknown   : 403/429/通信失敗/同一商品と確認できない -> 別にして再確認
              403/429 が出た店はその時点で打ち切り、残りは unknown(blocked_shop)

手順（全店共通・実測 2026-12-17）:
  1. supplier_url に HEAD（リダイレクト追従なし）
     - 404 -> gone
     - 301/302 で Location が /products/<handle> -> その handle が現行
       （ANTONIOLI は旧handleから新handleへ301。旧handleの .js は404になる）
       Location が /collections/... 等 -> gone（nugnes1920 実測）
     - 200 -> 元の handle が現行
  2. 現行URL + ".js" を GET（Shopify 商品JSON。products.json は店全体一覧で不要）
     variants[].available / title、options（Size/Taglia/taglia）からサイズを取る
  3. リダイレクトした場合は同一商品か照合:
     tags の supplier-code_<SKU> があれば CSV の sku と正規化比較。
     不一致なら unknown（別商品へ飛んだ可能性。停止にも継続にもしない）

注意: ANTONIOLI は売り切れ variant が一覧から消えていることがある
（実測: 在庫38のみ表示）。available=true の一覧は正として使うが、
「載っていないサイズ=売り切れ」とは断定しない。全variant false / available=false
のときだけ sold_out とする。

使い方:
  python3 supplier_check.py gone-check-remaining-247.csv -o result.csv
  python3 supplier_check.py gone-check-remaining-247.csv --limit-per-shop 2 -o sample.csv
間隔: 既定2秒/リクエスト、逐次実行。403/429 の店は即停止（迂回・再試行しない）。
"""
import argparse, csv, json, re, sys, time, urllib.parse

# 実測: Python urllib は全店429（ボット判定）、curl は取得可。
# そのため取得は curl 経由。curl で 403/429 が出たら店ごと停止し迂回しない。
import subprocess, tempfile, os

SIZE_NAMES = {"size", "taglia", "taille", "größe", "talla"}


def fetch(url, method="GET", timeout=25, extra=()):
    """(status, headers_dict_lower, body_bytes) を返す。リダイレクトは追わない。"""
    # 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）
    if os.environ.get("PRESENCE_NO_FETCH") == "1":
        raise RuntimeError("取得なし（試し）: PRESENCE_NO_FETCH=1")
    with tempfile.NamedTemporaryFile(delete=False) as tf:
        body_path = tf.name
    try:
        cmd = ["curl", "-sS", "--max-time", str(timeout),
               "-o", body_path, "-D", "-", "-w", "\n__STATUS__%{http_code}"]
        if method == "HEAD":
            cmd.append("-I")
        cmd += list(extra)
        cmd.append(url)
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0 and "__STATUS__" not in r.stdout:
            raise RuntimeError(f"curl rc={r.returncode} {r.stderr.strip()[:200]}")
        head, _, tail = r.stdout.rpartition("__STATUS__")
        status = int(tail.strip() or 0)
        headers = {}
        for line in head.splitlines():
            if ":" in line and not line.startswith("HTTP/"):
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        body = open(body_path, "rb").read() if method == "GET" else b""
        return status, headers, body
    finally:
        os.unlink(body_path)


def norm(s):
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def parse_product(data):
    """Shopify .js JSON -> (available_sizes, all_sizes, supplier_code)"""
    size_pos = None
    for opt in data.get("options", []):
        if (opt.get("name") or "").strip().lower() in SIZE_NAMES:
            size_pos = opt.get("position")  # 1-based
    avail, allv = [], []
    for v in data.get("variants", []):
        if size_pos:
            size = v.get(f"option{size_pos}") or v.get("title")
        else:
            size = v.get("title")
        allv.append(size)
        if v.get("available"):
            avail.append(size)
    code = None
    for t in data.get("tags", []) or []:
        if t.startswith("supplier-code_"):
            code = t[len("supplier-code_"):]
    return avail, allv, code


def check_row(row, delay):
    """1件判定。戻り値 dict。blocked=True なら店ごと打ち切り。"""
    url = (row.get("supplier_url") or "").strip().rstrip("/")
    out = {"id": row.get("id"), "shop": row.get("shop"), "sku": row.get("sku"),
           "supplier_url": url, "http_head": "", "http_js": "",
           "final_url": "", "verdict": "unknown", "sizes_in_stock": "",
           "sizes_all": "", "note": "", "blocked": False}
    if not url:
        out["note"] = "supplier_urlなし"
        return out

    # 1) HEAD で現行handleを確認
    try:
        status, headers, _ = fetch(url, method="HEAD")
    except Exception as e:
        out["note"] = f"HEAD失敗 {e!r}"
        return out
    out["http_head"] = status
    if status in (403, 429):
        out.update(note=f"HEAD {status} 店ごと停止", blocked=True)
        return out
    if status == 404:
        out.update(verdict="gone", note="HEAD 404")
        return out
    current = url
    redirected = False
    if status in (301, 302, 303, 307, 308):
        loc = urllib.parse.urljoin(url, headers.get("location") or "")
        if "/products/" in urllib.parse.urlparse(loc).path:
            current = loc.rstrip("/")
            redirected = current != url
        else:
            out.update(verdict="gone", final_url=loc,
                       note=f"商品以外へリダイレクト {loc}")
            return out
    elif status != 200:
        out["note"] = f"HEAD {status}"
        return out
    out["final_url"] = current

    # 2) 現行URLの .js
    time.sleep(delay)
    try:
        status, headers, body = fetch(current + ".js")
    except Exception as e:
        out["note"] = f".js失敗 {e!r}"
        return out
    out["http_js"] = status
    if status in (403, 429):
        out.update(note=f".js {status} 店ごと停止", blocked=True)
        return out
    if status == 404:
        # HEAD 200/商品リダイレクトなのに .js 404 = 判定材料なし。停止にしない
        out["note"] = ".js 404（HEADは商品あり）要再確認"
        return out
    if status != 200:
        out["note"] = f".js {status}"
        return out
    try:
        data = json.loads(body)
    except Exception as e:
        out["note"] = f".js JSON解析失敗 {e!r}"
        return out

    avail, allv, code = parse_product(data)
    out["sizes_all"] = "/".join(str(s) for s in allv)
    out["sizes_in_stock"] = "/".join(str(s) for s in avail)

    # 3) リダイレクト時は同一商品か照合（supplier-code がある店のみ）
    if redirected and code and row.get("sku") and norm(code) != norm(row["sku"]):
        out["note"] = f"リダイレクト先のsupplier-code不一致 {code} != {row['sku']}"
        return out  # unknown のまま

    if avail:
        out["verdict"] = "in_stock"
    elif allv or data.get("available") is False:
        out["verdict"] = "sold_out"
    else:
        out["note"] = "variantなし"
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv_in")
    ap.add_argument("-o", "--out", default="supplier-check-result.csv")
    ap.add_argument("--delay", type=float, default=2.0, help="リクエスト間隔秒")
    ap.add_argument("--limit-per-shop", type=int, default=0, help="検証用: 店ごと上限")
    ap.add_argument("--shop", default="", help="この店だけ")
    args = ap.parse_args()

    with open(args.csv_in, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if args.shop:
        rows = [r for r in rows if r.get("shop") == args.shop]
    if args.limit_per_shop:
        seen, kept = {}, []
        for r in rows:
            n = seen.get(r["shop"], 0)
            if n < args.limit_per_shop:
                kept.append(r)
                seen[r["shop"]] = n + 1
        rows = kept

    blocked_shops, results = set(), []
    for i, row in enumerate(rows, 1):
        if row["shop"] in blocked_shops:
            results.append({"id": row.get("id"), "shop": row["shop"],
                            "sku": row.get("sku"),
                            "supplier_url": row.get("supplier_url"),
                            "http_head": "", "http_js": "", "final_url": "",
                            "verdict": "unknown", "sizes_in_stock": "",
                            "sizes_all": "", "note": "blocked_shop（403/429で打ち切り）"})
            continue
        r = check_row(row, args.delay)
        if r.pop("blocked"):
            blocked_shops.add(row["shop"])
        results.append(r)
        print(f"[{i}/{len(rows)}] {r['shop']} {r['id']} {r['verdict']} "
              f"in_stock={r['sizes_in_stock']} all={r['sizes_all']} {r['note']}",
              flush=True)
        time.sleep(args.delay)

    fields = ["id", "shop", "sku", "supplier_url", "http_head", "http_js",
              "final_url", "verdict", "sizes_in_stock", "sizes_all", "note"]
    with open(args.out, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(results)
    from collections import Counter
    print("集計:", dict(Counter(r["verdict"] for r in results)),
          "blocked:", blocked_shops or "なし", "->", args.out)


if __name__ == "__main__":
    main()
