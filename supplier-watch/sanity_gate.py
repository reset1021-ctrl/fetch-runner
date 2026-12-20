#!/usr/bin/env python3
"""おかしさの関門（sanity gate）— 変動検知 GitHub 版用。

仕様の正本は supplier-full-2026-12-18/sanity-gate-spec-2026-12-19.md。
あちらは全件スナップショット（supplier_full）向けの設計で、本モジュールは
変動検知（supplier-watch）の「店ごとの巡回結果（state の前後）」に同じ
しきい値を適用する形に置き換えたもの。しきい値の数と根拠は仕様書と同一:

  G1 件数の大きな減少:        前回 accepted より商品数が >=30% 減で当たる
                              （>=10% は記録のみの注意）
  G2 値段の大きな動きの集中:  共通商品のうち >=30% 値動きした商品の割合
                              >=20% で当たる
  G3a 値段が空・0 の行の割合: >=1% で当たる
                              （watch 層の解釈: 在庫なしの行は「買える値段が
                              無い」のが正常なため、母数・分子とも在庫ありの
                              行だけ数える。2026-12-21 実測で確定: 現行 state
                              では値段が空の行は全て在庫なし行だった）
  G3b 在庫が欠落した行の割合: >=1% で当たる
  G3c 品番が空の行の割合:     >=5% で当たる（店別上書き可）
  G4 データの古さ:            accepted の年齢が層別の線を超えたら使わない
                              （full 6時間 / sale 2時間 / watch 2時間）

当たった時の動作（仕様書 §3-3 と同じ）:
- その店の今回の結果は使わない。accepted は前回のまま。
- 異常の行を出す（呼び出し側が緊急タブ／alerts へ書く）。
- 次の巡回で関門を通れば自動で昇格する。手動昇格は人が確認した時だけ。

入力の形（店ごと）:
  items: {キー: {"price": 数値 or None, "sku": 文字列, "in_stock": True/False/None}}
  before = 最後に accepted された巡回の items、after = 今回の巡回の items。
"""
from datetime import datetime, timezone

# しきい値（正本はここ1か所。仕様書 §3-2）
G1_DROP_HIT = 0.30
G1_DROP_NOTE = 0.10
G2_MOVE_RATIO = 0.30      # 「大きな値動き」とみなす変化率
G2_HIT = 0.20
G3A_PRICE_EMPTY_HIT = 0.01
G3B_STOCK_MISSING_HIT = 0.01
G3C_SKU_EMPTY_HIT = 0.05
# G4 の線（秒）。仕様書 §5: 層ごと「周期×2＋余裕」
STALE_LIMIT_SEC = {"full": 6 * 3600, "sale": 2 * 3600, "watch": 2 * 3600}
# 店別上書き（仕様書 §3-4。理由つきで足す）
SHOP_OVERRIDES = {
    # SVRN は構造的に品番が空のバリアントがある（実測 2.76%）。
    # 既定 5% のままだと余裕が薄いため、運用初週の実績を見て判断する
    # 申し送り（仕様書 §8-2）。ここでは既定のままにし、上書きは入れない。
}


def _ratio(num, den):
    return (num / den) if den else 0.0


def evaluate_shop(before, after, shop=""):
    """1店の巡回結果を判定する（純粋関数）。

    戻り: {"accepted": bool, "hits": [{"gate","value","threshold"}],
           "notes": [str], "metrics": {...}}
    accepted=False の時は今回の結果を使ってはいけない（前回を使う）。
    """
    before = before or {}
    after = after or {}
    ov = SHOP_OVERRIDES.get(shop, {})
    hits, notes = [], []

    n_before, n_after = len(before), len(after)
    # --- G1: 件数の減少 ---
    drop = _ratio(n_before - n_after, n_before) if n_before else 0.0
    if n_before and drop >= G1_DROP_HIT:
        hits.append({"gate": "G1", "value": round(drop, 4),
                     "threshold": G1_DROP_HIT})
    elif n_before and drop >= G1_DROP_NOTE:
        notes.append(f"G1注意: 件数が {drop:.1%} 減少（記録のみ）")

    # --- G2: 値段の大きな動きの集中（共通商品・前後とも値段がある物） ---
    common = [k for k in after if k in before
              and before[k].get("price") and after[k].get("price")]
    moved = sum(1 for k in common
                if abs(after[k]["price"] - before[k]["price"])
                / before[k]["price"] >= G2_MOVE_RATIO)
    move_share = _ratio(moved, len(common))
    if common and move_share >= G2_HIT:
        hits.append({"gate": "G2", "value": round(move_share, 4),
                     "threshold": G2_HIT})

    # --- G3: 必須欄の空 ---
    n = n_after
    # G3a は在庫ありの行だけで見る（在庫なし行の値段が空なのは正常）。
    in_stock_items = [v for v in after.values()
                      if v.get("in_stock") is not False]
    price_empty = sum(1 for v in in_stock_items if not v.get("price"))
    price_base = len(in_stock_items)
    stock_missing = sum(1 for v in after.values() if v.get("in_stock") is None)
    sku_empty = sum(1 for v in after.values() if not (v.get("sku") or "").strip())
    g3c_limit = ov.get("sku_empty_ratio", G3C_SKU_EMPTY_HIT)
    if price_base and _ratio(price_empty, price_base) >= G3A_PRICE_EMPTY_HIT:
        hits.append({"gate": "G3a", "value": round(_ratio(price_empty, price_base), 4),
                     "threshold": G3A_PRICE_EMPTY_HIT})
    if n and _ratio(stock_missing, n) >= G3B_STOCK_MISSING_HIT:
        hits.append({"gate": "G3b", "value": round(_ratio(stock_missing, n), 4),
                     "threshold": G3B_STOCK_MISSING_HIT})
    if n and _ratio(sku_empty, n) >= g3c_limit:
        hits.append({"gate": "G3c", "value": round(_ratio(sku_empty, n), 4),
                     "threshold": g3c_limit})
    if n == 0 and n_before:
        # 0件は G1 の 100% 減少として扱う（仕様書 §3-2）
        if not any(h["gate"] == "G1" for h in hits):
            hits.append({"gate": "G1", "value": 1.0, "threshold": G1_DROP_HIT})

    return {
        "accepted": not hits,
        "hits": hits,
        "notes": notes,
        "metrics": {
            "n_before": n_before, "n_after": n_after,
            "drop_ratio": round(drop, 4),
            "common": len(common), "moved_ge30": moved,
            "move_share": round(move_share, 4),
            "price_empty": price_empty, "stock_missing": stock_missing,
            "sku_empty": sku_empty,
        },
    }


def parse_iso(s):
    if not s:
        return None
    try:
        t = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        if t.tzinfo is None:
            t = t.replace(tzinfo=timezone.utc)
        return t
    except Exception:
        return None


def staleness_verdict(accepted_at, now, layer="watch"):
    """G4: accepted の年齢が層別の線を超えていないか（純粋関数）。

    戻り: {"usable": bool, "age_sec": float or None, "limit_sec": int}
    accepted_at が解釈できない時は usable=False（古い値段を黙って使わない）。
    """
    limit = STALE_LIMIT_SEC.get(layer, STALE_LIMIT_SEC["watch"])
    t = parse_iso(accepted_at)
    if t is None:
        return {"usable": False, "age_sec": None, "limit_sec": limit}
    if isinstance(now, str):
        now = parse_iso(now)
    age = (now - t).total_seconds()
    return {"usable": age <= limit, "age_sec": age, "limit_sec": limit}
