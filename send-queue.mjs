// 送信待ちキュー判定（30分版・2026-12-11）
// 最安確認で粗利1,000円超が出たら送信待ちシートへ書くための純粋ロジック。
// シート: BUYMA自動送信_入口 (1gSiisZcnMgYoj0CJ-3Z7NJt70hfFq1kvnXDxGwRtO4s) / Untitled
export const SEND_QUEUE_ID = '1gSiisZcnMgYoj0CJ-3Z7NJt70hfFq1kvnXDxGwRtO4s';
export const SEND_QUEUE_SHEET = 'Untitled';
export const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const fee = price => price < 10000 ? 55 : price < 20000 ? 110 : price < 100000 ? 165 : 220;
// 後ろの3つはBUYMAで非承認になった品番（12/16 画面で確かめた18件のうち品番がある物。コンバースはブランドごと除外）
export const EXCLUDE_SKUS = new Set(['DRW00814AW00781100-3', '11523018091809-3', '21MMOW201B110687G359', 'SGD08619AMF0036', 'KCL077YMW103TAVIT', 'OMAA038S23JER0070110'].map(N));
// 画像の住所か名前がFARFETCHの形（8桁_8桁_大きさ）の物は新しく出さない（12/16 商品142110549 を停止。FARFETCHは画像の引用禁止）
export const farfetchImage = u => /farfetch/i.test(u) || /\/\d{8}_\d{7,8}_\d{3,4}\.\w+/.test(String(u));
export const FORBIDDEN_SHOPS = new Set(['World_Class_Fashion', 'THE_WEBSTER', 'THE WEBSTER', 'The_Double_F', 'MICHELE_FRANZESE']);
// 画像の決まりを確かめ終わるまで「新規だけ」止める店。出品中の物は残し、値段・在庫の見直しは続ける（12/16 06:30 陽貴さん「はい、A」）。確かめて大丈夫だった店はここから外す
// 画像を使ってよい証拠を確かめた店だけをここに書く。ここに無い店は、止める一覧に書き忘れても新規を出さない（12/16 陽貴さん「分類が終わるまで、不明の店の商品は出さない」）。今は0店
export const IMAGE_OK_SHOPS = new Set([]);
export const NEW_HOLD_SHOPS = new Set(['italist', 'ANTONIOLI', 'G_and_B', 'BIFFI', 'Feuille_Shop', 'BRUNA_ROSSO', 'SIEBENTASCHEN', 'SVRN', 'colognese', 'END', 'JULIAN', 'Le_Lunetier_Milano', 'SLAMJAM', 'WISE_BOUTIQUE', 'le_Noir', 'nugnes1920', 'SNS', 'THEBS', 'LN-CC']);   // 12/16 7:20：THEBSとLN-CCが抜けていて新規が出ていたので足した

// 同一商品判定: 品番（空白・ハイフン除去・大文字）とブランド名の両方が
// BUYMA検索結果ブロック内に現れること。ブランド不明なら品番のみで判定し理由に明記。
export function sameProduct(blockText, sku, brand) {
  const t = N(blockText);
  if (!t.includes(N(sku))) return { ok: false, reason: '品番不一致' };
  const b = N(brand);
  if (!b) return { ok: true, reason: '品番一致（ブランド不明）' };
  if (!t.includes(b)) return { ok: false, reason: 'ブランド不一致' };
  return { ok: true, reason: '品番・ブランド一致' };
}

export function blockReason(store, sku, brand, name) {
  if (FORBIDDEN_SHOPS.has(store)) return '禁止の仕入れ先';
  if (EXCLUDE_SKUS.has(N(sku))) return '除外品番';
  const b = String(brand || '').toUpperCase(), n = String(name || '');
  if ((/HARRINGTON/i.test(n) || n.includes('ハリントン')) && !b.includes('BARACUTA')) return 'HARRINGTON名称(商標)';
  return null;
}

// target: {store,sku,brand,name,url,src_price,cur,cost}
// result: {min,cnt,shop,same:{ok,reason}}
// existingSkus: Set of N(sku) already listed (既存出品)
// queuedKeys: Set of 管理番号 already in send-queue sheet
// 戻り値: null（書かない） or {row:[22列], kind, profit, price}
export function decide(target, result, existingSkus, queuedKeys, nowJst) {
  if (!target || !result || !result.min || !result.cnt) return null;
  const cost = Number(target.cost);
  if (!cost) return null; // 原価不明は粗利が判定できないので書かない
  const price = Math.floor((result.min - 10) / 10) * 10;
  if (price <= 0) return null;
  const profit = Math.round(price * 0.923) - fee(price) - cost;
  if (profit <= 1000) return null;
  const mgmt = `${target.store}-${N(target.sku)}`;
  if (queuedKeys && queuedKeys.has(mgmt)) return null; // 二重投入防止
  const isExisting = existingSkus && existingSkus.has(N(target.sku));
  const kind = isExisting ? '既存の値下げ' : '新規出品';
  const blocked = blockReason(target.store, target.sku, target.brand, target.name);
  const same = result.same || { ok: true, reason: '品番一致' };
  let judge = 'OK', status = '待ち', reason = `粗利${profit}円・${same.reason}`;
  if (blocked) { judge = '除外'; status = '注意'; reason = blocked; }
  else if (!same.ok) { judge = '注意'; status = '注意'; reason = `同一商品でない可能性: ${same.reason}`; }
  const row = [mgmt, target.store, target.sku, target.brand || '', target.name || '', target.url || '',
    target.src_price ?? '', target.cur || '', '', '', '', cost, result.min, price, profit,
    judge, reason, nowJst, status, kind, nowJst, ''];
  return { row, kind, profit, price, status, mgmt };
}
