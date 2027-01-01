#!/usr/bin/env python3
"""仕入れ先の価格・在庫の変動検知（読み取りのみ）。

既存の supplier_check.py（mechanism-2026-12-17/plan-final-2026-12-17）を土台に再利用:
  - 取得は supplier_check.fetch（curl経由。urllibは全店429になる実測に基づく）
  - サイズ・supplier-code の解析は supplier_check.parse_product / norm
  - HEAD→リダイレクト解決→.js の手順と「403/429の店は即停止・迂回しない」は同仕様
本プログラムの追加分:
  - .js の variants から価格（在庫あり最安／全体最安）とセール中フラグも取る
  - 前回値（state.json、初回は targets.csv の前回値=材料表/在庫スナップショット）と比べて
    price_down / price_up / restock / stockout / gone / sale_started / sale_ended を
    diffs.jsonl に追記する
  - 店ごとに巡回開始の最低間隔30分（runs.json）。403/429 の店は当日停止（stops.json）
  - unknown（判定不能）は state の前回値を壊さない
  - リダイレクト先は品番関門を通った時だけ使う: 照合元はその商品自身の情報だけ
    （商品JSONの supplier-code_<品番> タグ → 無ければ自商品の画像ファイル名）。
    バリアントSKUはEAN体系で別物のため使わない。本文・タイトル・関連商品欄も使わない。
    例外: italist だけはバリアントSKUに品番が入っている（supplier-code タグが無く、
    取得できた全4,584件でバリアントSKU（空白除去）が品番と完全一致または
    「品番＋サイズ」の形だった実測、2026-12-19）ため、italist に限って
    バリアントSKUも照合元に使う。
    一致しない／品番情報が無い場合は unknown（確かめられない）として判定に使わず、
    last-run-summary.json の sku_gate に件数と商品IDを残す
  - 「確かめられない」の最新結果は sku-gate-state.json に商品ごとに保持し、巡回の要約
    （sku_gate.by_shop）で店ごとに「出品中総数／確かめられない件数／割合」を出す。
    店の出品中の1割を超えたら急ぎの知らせ（~/hooks/state/supplier-watch-urgent.json と
    urgent-alerts.jsonl）へ1日1回出す
  - alive.json の鮮度判定用の時刻（at / last_ok_at）は取得が成功した時にだけ進める
    （プロセスが生きているだけでは進めない）。巡回の全件が unknown だった場合は
    急ぎの知らせへ1日1回出す（2026-12-19 指摘5の直し）

使い方:
  python3 supplier_watch.py [--shop ANTONIOLI] [--source 出品中] [--limit 20]
                            [--delay 2] [--force] [--targets targets.csv]
"""
import argparse, csv, json, os, re, sys, threading, time, urllib.parse
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
# GitHub 版（2026-12-20 移行第1段）: supplier_check.py は同梱（vendor）を優先する。
# ローカル版の置き場（plan-final）があればそちらも予備として足す。
PLAN_FINAL = os.path.expanduser(
    "~/workspace/buyma-listing-5000/mechanism-2026-12-17/plan-final-2026-12-17")
sys.path.insert(0, HERE)
sys.path.insert(1, PLAN_FINAL)
import supplier_check as sc  # noqa: E402  （既存プログラムを再利用）

# 店ごとの共有ロック: 他の仕事（全件方式・個別取得など）が同じ店を
# 取得中なら、その店は今回の巡回を飛ばす。店から見た合計の速さで
# 429 になるのを防ぐ（2026-12-18 夜の ANTONIOLI 429 を受けて追加）。
# 基盤が読めない環境では従来動作（ロックなし）になる。
sys.path.insert(0, os.path.expanduser("~/workspace/buyma-listing-5000/shared"))
try:
    from shop_lock import ShopLock  # noqa: E402
except Exception:
    ShopLock = None

JST = timezone(timedelta(hours=9))
STATE_F = os.path.join(HERE, "state.json")
DIFFS_F = os.path.join(HERE, "diffs.jsonl")
RUNS_F = os.path.join(HERE, "runs.json")
STOPS_F = os.path.join(HERE, "stops.json")
SUMMARY_F = os.path.join(HERE, "last-run-summary.json")
GATE_STATE_F = os.path.join(HERE, "sku-gate-state.json")
ALIVE_F = os.path.join(HERE, "alive.json")
URGENT_F = os.path.expanduser("~/hooks/state/supplier-watch-urgent.json")
URGENT_LOG_F = os.path.join(HERE, "urgent-alerts.jsonl")
GATE_ALERT_RATIO = 0.10  # 「確かめられない」が店の出品中のこの割合を超えたら急ぎ知らせ
MIN_INTERVAL_MIN = 30
PRICE_NOISE_PCT = 1.0  # これ未満の価格変動は記録しない（前回値がサイズ別価格等のノイズ対策）


def now_iso():
    return datetime.now(JST).isoformat(timespec="seconds")


def today_jst():
    return datetime.now(JST).strftime("%Y-%m-%d")


def load_json(path, default):
    if os.path.exists(path):
        try:
            return json.load(open(path))
        except Exception:
            return default
    return default


def save_json(path, obj):
    tmp = path + ".tmp"
    json.dump(obj, open(tmp, "w"), ensure_ascii=False, indent=1)
    os.replace(tmp, path)


# ---------- 品番関門（リダイレクト先が同一商品かの照合） ----------
def _filename_tokens(name):
    """ファイル名を区切りで割り、正規化したトークン列にする。"""
    base = (name or "").split("?")[0].rstrip("/").rsplit("/", 1)[-1]
    return [sc.norm(p) for p in re.split(r"[^A-Za-z0-9]+", base) if sc.norm(p)]


def _filename_has_sku(url, target_norm):
    """画像ファイル名のトークン列に品番が含まれるか。
    品番が複数トークンに割れている場合（例: JRC012 BLACK -> jrc012-black-...）
    は連続トークンの連結でも照らす。部分一致（似た品番の接頭辞など）は一致にしない。"""
    toks = _filename_tokens(url)
    if not toks or not target_norm:
        return False
    if target_norm in toks:
        return True
    for i in range(len(toks)):
        acc = ""
        for j in range(i, min(i + 4, len(toks))):
            acc += toks[j]
            if acc == target_norm:
                return True
            if len(acc) > len(target_norm):
                break
    return False


def _variant_size_values(data):
    """その商品自身のバリアントが持つサイズ値（正規化済み）の集合。
    バリアントの option1〜3 とタイトル（「32」「32 / Black」等を区切りで割る）から集める。
    末尾サイズ表記の切り分けの根拠は、この集合への所属だけに限定する。"""
    vals = set()
    for v in data.get("variants", []) or []:
        if not isinstance(v, dict):
            continue
        for k in ("option1", "option2", "option3"):
            val = v.get(k)
            if isinstance(val, str) and sc.norm(val):
                vals.add(sc.norm(val))
        title = v.get("title")
        if isinstance(title, str):
            for part in re.split(r"[/|]", title):
                if sc.norm(part):
                    vals.add(sc.norm(part))
    return vals


def sku_gate(data, row_sku, shop=None):
    """飛んだ先のページが材料表の品番と同一商品かを、その商品自身の情報だけで照合する。
    照合元は (1) 商品JSONの supplier-code_<品番> タグ、(2) 無ければ自商品の画像ファイル名。
    バリアントSKUはEAN体系（2000012751xxx等）でブランド品番とは別物のため使わない。
    本文・タイトル・説明・関連商品（おすすめ）欄も、似た品番が載り得るため使わない。
    照らし方（2026-12-19 改訂）: ハイフン・空白は sc.norm で除いて比べる。加えて、
    supplier-code 側の表記が「品番＋末尾のサイズ表記」の形（例: 出品側 BTM008-MDWI に
    対し仕入れ先タグ「BTM008MDWI 32」）の場合は、末尾トークンを外してから比べる。
    ただし外してよいのは、その末尾トークンが当該商品自身のバリアントのサイズ値の
    いずれかと一致する場合だけ（根拠のない切り分けはしない）。サイズ違いではなく
    品番自体が違う物（末尾が数字でも単一トークンで続く別品番など）は一致にしない。
    例外（italistのみ）: italist のページには supplier-code タグが無く、代わりに
    バリアントSKUへ品番が入っている（取得できた全4,584件で、いずれかのバリアントSKU
    （空白除去）が品番と完全一致 3,541件／「品番＋サイズ」の形 1,043件、無関係な物0件
    の実測、2026-12-19）。そのため italist に限って (3) バリアントSKU も照合元に使う:
    いずれかのバリアントSKU（空白除去＝norm後）が品番と完全一致、または品番で
    始まれば（品番＋サイズ）match。一致も前方一致もしない場合は従来どおり unreadable。
    戻り値: (status, detail) status は match / mismatch / unreadable。"""
    target = sc.norm(row_sku or "")
    if not target:
        return "unreadable", "材料表の品番なし"
    tag_code = None
    for t in data.get("tags", []) or []:
        if isinstance(t, str) and t.startswith("supplier-code_"):
            tag_code = t[len("supplier-code_"):]
    if tag_code:
        if sc.norm(tag_code) == target:
            return "match", f"supplier-code一致 {tag_code}"
        # 末尾のサイズ表記を外しての再照合（例: タグ「BTM008MDWI 32」 vs 出品側
        # 「BTM008-MDWI」）。外す末尾トークンは空白で区切られた最後の1つだけで、
        # その商品自身のバリアントのサイズ値に含まれている場合に限る。
        toks = tag_code.split()
        if len(toks) >= 2:
            last = sc.norm(toks[-1])
            rest = sc.norm(" ".join(toks[:-1]))
            if last and rest == target and last in _variant_size_values(data):
                return "match", (f"supplier-code一致（末尾のサイズ表記 {toks[-1]}"
                                 f" を除去） {tag_code}")
        return "mismatch", f"supplier-code不一致 {tag_code} != {row_sku}"
    images = []
    if data.get("featured_image"):
        images.append(data["featured_image"])
    images.extend(data.get("images", []) or [])
    for img in images:
        if isinstance(img, str) and _filename_has_sku(img, target):
            return "match", "画像ファイル名に品番 " + img.split("?")[0].rsplit("/", 1)[-1]
    if shop == "italist":
        for v in data.get("variants", []) or []:
            vsku_raw = v.get("sku") if isinstance(v, dict) else None
            if not vsku_raw:
                continue
            vsku = sc.norm(str(vsku_raw))
            if not vsku:
                continue
            if vsku == target:
                return "match", f"バリアントSKU一致（italist） {vsku_raw}"
            if vsku.startswith(target):
                return "match", f"バリアントSKU一致・品番＋サイズ（italist） {vsku_raw}"
        return "unreadable", ("supplier-codeタグなし・画像ファイル名にも品番なし"
                              "・バリアントSKUも品番と一致せず（italist）")
    return "unreadable", "supplier-codeタグなし・画像ファイル名にも品番なし"


# ---------- 「確かめられない」の店別集計と急ぎ知らせ ----------
def gate_shop_stats(gate_items, totals, valid_keys):
    """店ごとに「出品中総数／確かめられない最新件数／割合／1割超えか」を出す。
    gate_items: sku-gate-state.json の items（key -> {shop, kind, ...}）。
    valid_keys: 今回の対象（targets）の key 集合。対象から外れた商品は数えない。"""
    unknown_by_shop = {}
    for key, it in gate_items.items():
        if key not in valid_keys:
            continue
        if it.get("kind") in ("mismatch", "unreadable"):
            unknown_by_shop[it["shop"]] = unknown_by_shop.get(it["shop"], 0) + 1
    by_shop = {}
    for shop, total in totals.items():
        u = unknown_by_shop.get(shop, 0)
        by_shop[shop] = {
            "total": total,
            "unknown_latest": u,
            "unknown_latest_pct": round(u / total * 100, 1) if total else 0.0,
            "threshold_exceeded": bool(total and u > total * GATE_ALERT_RATIO),
        }
    return by_shop


def write_urgent_alerts(alerts):
    """急ぎの知らせを、記録（urgent-alerts.jsonl）と共有フラグ
    （~/hooks/state/supplier-watch-urgent.json）へ書く。フラグは同じ id を置き換える。"""
    if not alerts:
        return
    with open(URGENT_LOG_F, "a", encoding="utf-8") as f:
        for a in alerts:
            f.write(json.dumps(a, ensure_ascii=False) + "\n")
    cur = load_json(URGENT_F, {"alerts": []})
    ids = {a["id"] for a in alerts}
    lst = [a for a in cur.get("alerts", []) if a.get("id") not in ids]
    lst.extend(alerts)
    save_json(URGENT_F, {"updated_at": now_iso(), "alerts": lst})


def all_fetch_failed(summary):
    """この巡回で1件も取得できなかったか（checked>0 かつ全件 unknown）。
    checked=0（全店スキップ等）は取得を試みていないので対象外。
    2026-12-19 指摘5の直し: 全件失敗が自動の知らせにならない穴への対策。"""
    checked = summary.get("checked", 0)
    return checked > 0 and summary.get("unknown", 0) >= checked


# ---------- 1件チェック（supplier_check.check_row の流れ + 価格） ----------
def same_product_page(a, b):
    """自動で移った先が「同じ店の、同じ名前の商品ページ」か（言語別・www の有無だけの違い）。
    2027-01-02：JULIAN(/it-it)・SLAMJAM(slamjam.com/en-jp)・G_and_B(www無し)が全部
    「確かめられない」になっていた直し。店の名前（末尾2区切り）と商品名が両方同じ時だけ。"""
    x, y = urllib.parse.urlparse(a), urllib.parse.urlparse(b)
    dom = lambda u: ".".join(u.netloc.lower().split(":")[0].split(".")[-2:])
    h = lambda u: u.path.rstrip("/").split("/products/")[-1] if "/products/" in u.path else ""
    return bool(h(x)) and h(x) == h(y) and dom(x) == dom(y)


# 言葉の設定（Accept-Language）が無いと、売っている商品でも一覧ページへ飛ばされる（2027-01-02 実測：
# 無し＝301で一覧へ／有り＝200で InStock、ブラウザでも買える）。売っている物を「消えた」と誤らないため必ず付ける
THEBS_HEAD = ("-A", "KyogoFetcher/1.0 (price check program)", "-H", "Accept: */*",
              "-H", "Accept-Language: *", "--compressed")
THEBS_GAP = 9   # 店の決まりは10秒に1件。巡回側の2秒と合わせて11秒


def parse_thebs(html):
    """THEBS の商品ページから (品番, 値段, 在庫の言葉, 買えるサイズ, 定価) を取る。商品でなければ None。"""
    prod = None
    for m in re.finditer(r'<script[^>]*ld\+json[^>]*>([\s\S]*?)</script>', html, re.I):
        try:
            d = json.loads(m.group(1).strip())
        except Exception:
            continue
        for x in (d if isinstance(d, list) else d.get("@graph") or [d]):
            if isinstance(x, dict) and x.get("@type") == "Product":
                prod = prod or x
    if not prod:
        return None
    of = prod.get("offers") or {}
    of = (of[0] if of else {}) if isinstance(of, list) else of
    av = str(of.get("availability") or "")
    sizes = []
    for m in re.finditer(r'<label class="size-element([^"]*)"([^>]*)>([\s\S]*?)</label>', html):
        if re.search(r"disabled|esaurit|out-of-stock", m.group(1) + m.group(2) + m.group(3)[:200], re.I):
            continue
        z = re.search(r'data-size-suggested="([^"]+)"', m.group(2))
        if z:
            sizes.append(z.group(1))
    try:
        price = float(of.get("price"))
    except (TypeError, ValueError):
        price = None
    full = re.search(r'class="original-price[^"]*">\s*([\d.,]+)\s*€', html)
    try:
        full = float(full.group(1).replace(",", "")) if full else None
    except ValueError:
        full = None
    return (str(prod.get("sku") or prod.get("mpn") or "").strip(), price,
            "in" if "InStock" in av else "out" if re.search("OutOfStock|SoldOut", av) else "",
            sizes, full)


def check_thebs(row, url, out):
    """THEBS は Shopify ではないので .js が無い。HEAD は一覧へ移る偽の答えを返すことが
    あるため使わず、商品ページを1回だけ読む（2027-01-02）。"""
    time.sleep(THEBS_GAP)
    try:
        status, headers, body = sc.fetch(url, extra=THEBS_HEAD)
    except Exception as e:
        out["note"] = f"取得失敗 {e!r}"
        return out
    if status in (403, 429):
        out.update(note=f"{status} 店ごと停止", blocked=True, http=status)
        return out
    if status in (404, 410):
        out.update(verdict="gone", in_stock=False, note=str(status))
        return out
    if status in (301, 302, 303, 307, 308):
        loc = urllib.parse.urljoin(url, headers.get("location") or "")
        if re.search(r"-\d{4,}/?$", urllib.parse.urlparse(loc).path):
            out["note"] = f"別の商品ページへ移った {loc}"
        else:
            out.update(verdict="gone", in_stock=False, final_url=loc,
                       note=f"商品以外へリダイレクト {loc}")
        return out
    if status != 200:
        out["note"] = f"応答 {status}"
        return out
    d = parse_thebs(body.decode("utf-8", "replace"))
    if not d:
        out["note"] = "商品として読めない"
        return out
    sku, price, av, sizes, full = d
    if sc.norm(sku) != sc.norm(row.get("sku")):
        out.update(note=f"品番が違う {sku}", sku_gate="mismatch")
        return out
    out.update(final_url=url, price_all_min=price)
    if av == "in" and price:
        out.update(verdict="in_stock", in_stock=True, price_avail_min=price,
                   on_sale=bool(full and full > price), sizes_in_stock="/".join(sizes))
    elif av == "out":
        out.update(verdict="sold_out", in_stock=False, on_sale=False)
    else:
        out["note"] = "在庫の言葉が読めない"
    return out


def check_price(row, delay):
    """戻り値: dict(verdict, in_stock, price_avail_min, price_all_min, on_sale,
    sizes_in_stock, final_url, note, blocked, sku_gate)"""
    url = (row.get("supplier_url") or "").strip().rstrip("/")
    out = {"verdict": "unknown", "in_stock": None, "price_avail_min": None,
           "price_all_min": None, "on_sale": None, "sizes_in_stock": "",
           "final_url": "", "note": "", "blocked": False, "sku_gate": "",
           "redirected": False}
    if not url:
        out["note"] = "supplier_urlなし"
        return out
    if row.get("shop") == "THEBS":
        return check_thebs(row, url, out)
    try:
        status, headers, _ = sc.fetch(url, method="HEAD")
    except Exception as e:
        out["note"] = f"HEAD失敗 {e!r}"
        return out
    if status in (403, 429):
        out.update(note=f"HEAD {status} 店ごと停止", blocked=True, http=status)
        return out
    if status == 404:
        out.update(verdict="gone", in_stock=False, note="HEAD 404")
        return out
    current, redirected = url, False
    if status in (301, 302, 303, 307, 308):
        loc = urllib.parse.urljoin(url, headers.get("location") or "")
        if "/products/" in urllib.parse.urlparse(loc).path:
            current = loc.rstrip("/")
            redirected = current != url
        else:
            out.update(verdict="gone", in_stock=False, final_url=loc,
                       note=f"商品以外へリダイレクト {loc}")
            return out
    elif status != 200:
        out["note"] = f"HEAD {status}"
        return out
    out["final_url"] = current
    out["redirected"] = redirected

    time.sleep(delay)
    try:
        status, headers, body = sc.fetch(current + ".js")
    except Exception as e:
        out["note"] = f".js失敗 {e!r}"
        return out
    if status in (403, 429):
        out.update(note=f".js {status} 店ごと停止", blocked=True, http=status)
        return out
    if status == 404:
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

    avail_sizes, all_sizes, code = sc.parse_product(data)
    if redirected:
        gstatus, gdetail = sku_gate(data, row.get("sku"), row.get("shop"))
        if gstatus == "unreadable" and same_product_page(url, current):
            gstatus = "match"
        if gstatus != "match":
            out["note"] = f"リダイレクト先の品番を確認できず（{gstatus}）: {gdetail}"
            out["sku_gate"] = gstatus
            return out

    prices_all, prices_avail, on_sale = [], [], False
    for v in data.get("variants", []):
        try:
            p = float(v.get("price") or 0) / 100.0
        except (TypeError, ValueError):
            continue
        if p <= 0:
            continue
        prices_all.append(p)
        if v.get("available"):
            prices_avail.append(p)
            ca = v.get("compare_at_price")
            if ca and float(ca) / 100.0 > p:
                on_sale = True
    out["price_all_min"] = min(prices_all) if prices_all else None
    out["price_avail_min"] = min(prices_avail) if prices_avail else None
    out["sizes_in_stock"] = "/".join(str(s) for s in avail_sizes)
    if avail_sizes:
        out.update(verdict="in_stock", in_stock=True, on_sale=on_sale)
    elif all_sizes or data.get("available") is False:
        out.update(verdict="sold_out", in_stock=False, on_sale=False)
    else:
        out["note"] = "variantなし"
    return out


# ---------- 差分 ----------
def price_for_compare(e):
    """価格比較に使う値: 在庫ありなら在庫あり最安、無しなら全体最安。"""
    if not e:
        return None
    if e.get("in_stock"):
        return e.get("price_avail_min") or e.get("price_all_min")
    return e.get("price_all_min")


def diff_events(old, new, meta):
    """old/new は state 形式の dict（old は None 可）。
    戻り値: (差分 dict のリスト, unit_suspect: 価格が約100倍/1/100で単位ずれ疑いの時 True)"""
    evs = []
    unit_suspect = False
    if old is None or new.get("verdict") in (None, "unknown"):
        return evs, unit_suspect
    base = {"at": now_iso(), "shop": meta.get("shop"), "sku": meta.get("sku"),
            "buyma_id": meta.get("buyma_id", ""), "source": meta.get("source", ""),
            "url": new.get("final_url") or meta.get("supplier_url", "")}
    old_stock, new_stock = old.get("in_stock"), new.get("in_stock")
    if new.get("verdict") == "gone":
        if old_stock:
            evs.append({**base, "type": "gone", "old_stock": True, "new_stock": False,
                        "old_price": price_for_compare(old), "new_price": None,
                        "pct": None, "note": "商品ページ消滅（在庫あり→gone）"})
        return evs, unit_suspect
    if old_stock is True and new_stock is False:
        evs.append({**base, "type": "stockout", "old_stock": True, "new_stock": False,
                    "old_price": price_for_compare(old),
                    "new_price": price_for_compare(new), "pct": None, "note": ""})
    elif old_stock is False and new_stock is True:
        evs.append({**base, "type": "restock", "old_stock": False, "new_stock": True,
                    "old_price": price_for_compare(old),
                    "new_price": price_for_compare(new), "pct": None, "note": ""})
    po, pn = price_for_compare(old), price_for_compare(new)
    if po and pn and po > 0 and pn > 0:
        ratio = pn / po
        if 90 < ratio < 110 or 0.009 < ratio < 0.011:
            unit_suspect = True  # 単位ずれ疑い。差分にはせず呼び出し側で数えるだけ
        else:
            pct = (pn - po) / po * 100.0
            if pct <= -PRICE_NOISE_PCT:
                evs.append({**base, "type": "price_down", "old_price": po,
                            "new_price": pn, "pct": round(pct, 2),
                            "old_stock": old_stock, "new_stock": new_stock, "note": ""})
            elif pct >= PRICE_NOISE_PCT:
                evs.append({**base, "type": "price_up", "old_price": po,
                            "new_price": pn, "pct": round(pct, 2),
                            "old_stock": old_stock, "new_stock": new_stock, "note": ""})
    if old.get("on_sale") is not None and new.get("on_sale") is not None \
            and old["on_sale"] != new["on_sale"]:
        evs.append({**base, "type": "sale_started" if new["on_sale"] else "sale_ended",
                    "old_price": po, "new_price": pn, "pct": None,
                    "old_stock": old_stock, "new_stock": new_stock, "note": ""})
    return evs, unit_suspect


def baseline_from_target(r):
    """targets.csv の前回値（材料表/スナップショット）から state 形式を作る。無ければ None。"""
    if not r.get("base_source"):
        return None
    price = None
    try:
        price = float(r["base_price"]) if r.get("base_price") not in ("", None) else None
    except ValueError:
        price = None
    stock = None
    if r.get("base_stock") == "1":
        stock = True
    elif r.get("base_stock") == "0":
        stock = False
    if price is None and stock is None:
        return None
    return {"in_stock": stock, "price_avail_min": price, "price_all_min": price,
            "on_sale": None, "verdict": "baseline",
            "checked_at": r.get("base_at", ""), "baseline_source": r["base_source"]}


# ---------- heartbeat（巡回中の生存ファイル。2026-12-19 無言停止対策） ----------
# 巡回中も60秒ごとに alive.json へ「処理件数＋現在の店」を書く。
# ログ行が止まった時に「何件目・何秒で死んだか」を見張りが特定できるようにする。
# 書き込みに失敗しても巡回本体は止めない。
# 鮮度判定に使う主たる時刻（at / last_ok_at）は、取得が1件以上成功した時に
# だけ進める（2026-12-19 指摘5の直し）。プロセスが生きているだけで時刻が
# 進むと「取得が全滅しても正常に見える」ため、heartbeat の書き込み時刻は
# heartbeat_at として分けて載せる（鮮度判定には使わない）。
def _write_alive(hb):
    try:
        ok_at = hb.get("last_ok_at", "")
        obj = {"at": ok_at, "last_ok_at": ok_at,
               "heartbeat_at": now_iso(), "pid": os.getpid(),
               "started_at": hb.get("started_at", ""),
               "shop": hb.get("shop", ""),
               "processed": hb.get("processed", 0),
               "unknown": hb.get("unknown", 0),
               "ok": hb.get("ok", 0),
               "finished": bool(hb.get("finished", False))}
        tmp = ALIVE_F + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False)
        os.replace(tmp, ALIVE_F)
    except Exception:
        pass


def _heartbeat_loop(hb, stop_event):
    _write_alive(hb)
    while not stop_event.wait(60):
        _write_alive(hb)


# ---------- 本体 ----------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--targets", default=os.path.join(HERE, "targets.csv"))
    ap.add_argument("--shop", default="", help="この店だけ")
    ap.add_argument("--source", default="出品中", help="出品中 / 次の候補 / all")
    ap.add_argument("--limit", type=int, default=0, help="店を問わない総件数上限（テスト用）")
    ap.add_argument("--delay", type=float, default=2.0)
    ap.add_argument("--skip-fresh-hours", type=float, default=0,
                    help="state の checked_at がこの時間内なら飛ばす（本番ループ用）")
    ap.add_argument("--force", action="store_true", help="30分間隔ガードを無視")
    args = ap.parse_args()

    rows = list(csv.DictReader(open(args.targets, encoding="utf-8-sig", newline="")))
    if args.source != "all":
        rows = [r for r in rows if r.get("source") == args.source]
    if args.shop:
        rows = [r for r in rows if r.get("shop") == args.shop]
    rows = [r for r in rows if (r.get("supplier_url") or "").strip()]
    if args.limit:
        rows = rows[:args.limit]

    state = load_json(STATE_F, {})
    runs = load_json(RUNS_F, {})
    stops = load_json(STOPS_F, {})
    gate_state = load_json(GATE_STATE_F, {"items": {}, "alerts": {}})
    gate_state.setdefault("items", {})
    gate_state.setdefault("alerts", {})
    shop_checked = {}
    shop_unknown_run = {}
    today = today_jst()
    summary = {"at": now_iso(), "checked": 0, "seeded": 0, "unknown": 0,
               "skipped_fresh": 0,
               "no_url": 0, "diffs": {}, "blocked_shops": [], "skipped_shops": {},
               "unit_suspect": 0,
               "sku_gate": {"mismatch": 0, "unreadable": 0, "items": [],
                            "by_shop": {}}}
    diffs_out = []

    # 鮮度判定用の時刻（last_ok_at）は前回の alive.json から引き継ぐ。
    # 起動しただけで時刻が進んだことにしないため、開始時点では前回値を保ち、
    # この巡回で取得が成功した時にだけ新しい時刻へ進める。
    prev_alive = load_json(ALIVE_F, {})
    hb = {"started_at": now_iso(), "shop": "", "processed": 0,
          "unknown": 0, "ok": 0,
          "last_ok_at": prev_alive.get("last_ok_at") or prev_alive.get("at") or "",
          "finished": False}
    hb_stop = threading.Event()
    threading.Thread(target=_heartbeat_loop, args=(hb, hb_stop),
                     daemon=True).start()

    print(f"[lock] 店ごとの共有ロック: {'有効' if ShopLock is not None else '無効（モジュール読込失敗・従来動作）'}",
          flush=True)
    shops = []
    for r in rows:
        if r["shop"] not in shops:
            shops.append(r["shop"])
    for shop in shops:
        hb["shop"] = shop
        shop_lock = None
        srows = [r for r in rows if r["shop"] == shop]
        st = stops.get(shop)
        if st and st.get("date") == today:
            summary["skipped_shops"][shop] = f"当日停止中（{st.get('status')} {st.get('at')}）"
            continue
        last = runs.get(shop, {}).get("started_at")
        if last and not args.force:
            last_dt = datetime.fromisoformat(last)
            if datetime.now(JST) - last_dt < timedelta(minutes=MIN_INTERVAL_MIN):
                summary["skipped_shops"][shop] = f"前回開始から30分未満（{last}）"
                continue
        if ShopLock is not None:
            shop_lock = ShopLock(shop, job="supplier_watch")
            if not shop_lock.acquire(blocking=False):
                holder = shop_lock.holder_info() or {}
                summary["skipped_shops"][shop] = (
                    f"他ジョブが取得中（共有ロック: {holder.get('job')} "
                    f"pid={holder.get('pid')} {holder.get('acquired_at')}）")
                print(f"[lock] {shop} は他ジョブ（{holder.get('job')}）が取得中のため飛ばす",
                      flush=True)
                continue
        runs[shop] = {"started_at": now_iso()}
        save_json(RUNS_F, runs)
        blocked = False
        for r in srows:
            if blocked:
                continue
            key = f"{shop}|{sc.norm(r['sku'])}"
            if args.skip_fresh_hours > 0:
                prev = state.get(key)
                if prev and prev.get("checked_at"):
                    age_h = (datetime.now(JST) - datetime.fromisoformat(
                        prev["checked_at"])).total_seconds() / 3600
                    if age_h < args.skip_fresh_hours:
                        summary["skipped_fresh"] += 1
                        continue
            res = check_price(r, args.delay)
            if res.pop("blocked", False):
                stops[shop] = {"date": today, "status": res.get("http"),
                               "at": now_iso(), "url": r["supplier_url"]}
                save_json(STOPS_F, stops)
                summary["blocked_shops"].append(shop)
                blocked = True
                print(f"[STOP] {shop} は {res.get('http')} のため当日停止", flush=True)
                continue
            summary["checked"] += 1
            hb["processed"] = summary["checked"]
            hb["unknown"] = summary["unknown"]
            shop_checked[shop] = shop_checked.get(shop, 0) + 1
            old = state.get(key) or baseline_from_target(r)
            if res["verdict"] == "unknown":
                summary["unknown"] += 1
                hb["unknown"] = summary["unknown"]
                if res.get("sku_gate") in ("mismatch", "unreadable"):
                    g = summary["sku_gate"]
                    g[res["sku_gate"]] += 1
                    g["items"].append({"shop": shop, "sku": r["sku"],
                                       "buyma_id": r.get("buyma_id", ""),
                                       "kind": res["sku_gate"],
                                       "note": res["note"],
                                       "final_url": res.get("final_url", "")})
                    shop_unknown_run[shop] = shop_unknown_run.get(shop, 0) + 1
                    gate_state["items"][key] = {
                        "shop": shop, "sku": r["sku"],
                        "buyma_id": r.get("buyma_id", ""),
                        "kind": res["sku_gate"], "at": now_iso()}
                print(f"[-] {shop} {r['sku']} unknown {res['note']}", flush=True)
            else:
                # 取得成功（判定が付いた）: 鮮度判定用の時刻をここでだけ進める
                hb["ok"] += 1
                hb["last_ok_at"] = now_iso()
                # 判定できた物は「確かめられない」の最新結果から外す
                gate_state["items"].pop(key, None)
                evs, unit_suspect = diff_events(old, res, r)
                if unit_suspect:
                    summary["unit_suspect"] += 1
                for e in evs:
                    diffs_out.append(e)
                    summary["diffs"][e["type"]] = summary["diffs"].get(e["type"], 0) + 1
                if old is None:
                    summary["seeded"] += 1
                state[key] = {"shop": shop, "sku": r["sku"],
                              "buyma_id": r.get("buyma_id", ""),
                              "source": r.get("source", ""),
                              "url": res.get("final_url") or r["supplier_url"],
                              "verdict": res["verdict"],
                              "in_stock": res["in_stock"],
                              "price_avail_min": res["price_avail_min"],
                              "price_all_min": res["price_all_min"],
                              "on_sale": res["on_sale"],
                              "sizes_in_stock": res["sizes_in_stock"],
                              "currency": r.get("base_currency", ""),
                              "checked_at": now_iso()}
                print(f"[+] {shop} {r['sku']} {res['verdict']} "
                      f"price={res['price_avail_min']} sale={res['on_sale']} "
                      f"diffs={[e['type'] for e in evs]}", flush=True)
            time.sleep(args.delay)
        save_json(STATE_F, state)
        if shop_lock is not None:
            shop_lock.release()

    if diffs_out:
        with open(DIFFS_F, "a", encoding="utf-8") as f:
            for e in diffs_out:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
    summary["diff_total"] = len(diffs_out)

    # 「確かめられない」の店別集計（最新結果ベース）と、1割超えの急ぎ知らせ
    totals = {}
    valid_keys = set()
    for r in rows:
        totals[r["shop"]] = totals.get(r["shop"], 0) + 1
        valid_keys.add(f"{r['shop']}|{sc.norm(r['sku'])}")
    by_shop = gate_shop_stats(gate_state["items"], totals, valid_keys)
    for shop, st in by_shop.items():
        st["checked_this_run"] = shop_checked.get(shop, 0)
        st["unknown_this_run"] = shop_unknown_run.get(shop, 0)
    summary["sku_gate"]["by_shop"] = by_shop
    if not args.limit and not args.shop:
        new_alerts = []
        for shop, st in by_shop.items():
            if st["threshold_exceeded"]:
                aid = f"sku-gate-ratio:{shop}:{today}"
                if aid not in gate_state["alerts"]:
                    gate_state["alerts"][aid] = now_iso()
                    new_alerts.append({
                        "id": aid, "at": now_iso(), "kind": "sku_gate_ratio",
                        "shop": shop, "unknown_latest": st["unknown_latest"],
                        "total": st["total"],
                        "unknown_latest_pct": st["unknown_latest_pct"],
                        "note": "品番関門で「確かめられない」物が店の出品中の1割を超えた"
                                "（見張りが効いていない分がある）"})
        if new_alerts:
            write_urgent_alerts(new_alerts)
        # 全件取得失敗（checked>0 かつ unknown が全件）の急ぎ知らせ。
        # 接続失敗系の unknown は品番関門の集計対象外だったため、巡回が
        # 回り続けても誰にも知らされなかった（2026-12-19 指摘5の直し）。
        if all_fetch_failed(summary):
            aid = f"fetch-all-failed:{today}"
            if aid not in gate_state["alerts"]:
                gate_state["alerts"][aid] = now_iso()
                write_urgent_alerts([{
                    "id": aid, "at": now_iso(), "kind": "fetch_all_failed",
                    "shop": "", "checked": summary["checked"],
                    "unknown": summary["unknown"],
                    "note": "この巡回で取得できた物が0件だった（全件 unknown）。"
                            "接続・プロキシ・仕入れ先側の状態を確認すること"}])
    save_json(GATE_STATE_F, gate_state)
    save_json(SUMMARY_F, summary)
    print("集計:", json.dumps(summary, ensure_ascii=False))
    hb["processed"] = summary["checked"]
    hb["unknown"] = summary["unknown"]
    hb["finished"] = True
    hb_stop.set()
    _write_alive(hb)


if __name__ == "__main__":
    main()
