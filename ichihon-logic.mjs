// BUYMA 一本プログラムの計算だけの部分（2026-12-15 陽貴さん「一本のプログラムにする」）。通信はしない。
// 原価・利益・点数の式は、これまで使ってきた Step 3 の式をそのまま移した物。
import { FORBIDDEN_SHOPS } from './send-queue.mjs';
export const N = s => String(s ?? '').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const num = v => { const n = Number(String(v ?? '').replace(/[,¥\s]/g, '')); return String(v ?? '').trim() === '' || !Number.isFinite(n) ? null : n; };
export const fee = p => p < 10000 ? 55 : p < 20000 ? 110 : p < 100000 ? 165 : 220;
export const HANDLING = 1990;
export const profitOf = (p, cost) => Math.round(p * 0.923) - fee(p) - cost;
// [言葉, 女性カテゴリ, 男性カテゴリ, 日本語名, 関税の区分, サイズ無しでよいか]。番号はBUYMAの正式なカテゴリ表と1つずつ照合済み（12/15）
const W = '服・その他', S = '靴', B = 'バッグ', L = '財布・革小物';
export const CAT = [
  [/portafoglio|wallet/i, 3111, 3419, '財布', L, 1], [/card ?holder|portacarte|card case/i, 3113, 3411, 'カードケース', L, 1],
  [/backpack|zaino|rucksack/i, 3107, 3344, 'バックパック', B, 1],
  [/sunglass|occhiali da sole|eyewear/i, 3140, 3414, 'サングラス', W, 1],
  [/earring|orecchin/i, 3121, 4202, 'ピアス', W, 1], [/necklace|collana/i, 3120, 3360, 'ネックレス', W, 1], [/bracelet|bracciale/i, 3129, 3362, 'ブレスレット', W, 1],
  [/belt bag|marsupio|crossbody|shoulder bag|tracolla/i, 3105, 3341, 'ショルダーバッグ', B, 1], [/\btote\b|shopper|shopping bag/i, 3100, 3342, 'トートバッグ', B, 1], [/clutch|pochette/i, 3104, 3347, 'クラッチバッグ', B, 1],
  [/\bbelts?\b|cintur/i, 3164, 3404, 'ベルト', W, 0], [/scarf|foulard|sciarp/i, 3162, 3401, 'マフラー・ストール', W, 1],
  [/beanie|cuffia|knit hat/i, 4119, 4210, 'ニットキャップ', W, 1], [/baseball|cappellino|\bcap\b/i, 4117, 4208, 'キャップ', W, 1], [/bucket hat|pescatore|fedora/i, 4116, 4207, 'ハット', W, 1], [/cappello|berretto|\bhat\b/i, 4122, 4214, '帽子', W, 1],
  [/sneaker|trainers/i, 3081, 3321, 'スニーカー', S, 0], [/\bboots?\b|bootie|stival/i, 3087, 3323, 'ブーツ', S, 0], [/sandal|\bslides?\b|\bmules?\b/i, 3080, 3320, 'サンダル', S, 0],
  [/pumps?\b|decollet|sling ?back|scarpe con tacco/i, 3082, 0, 'パンプス', S, 0], [/loafer|mocassin|oxford|derby|stringat/i, 4109, 3322, 'ローファー', S, 0], [/ballet|ballerin/i, 4110, 0, 'バレエシューズ', S, 0],
  [/sweatpant|jogger|track ?pant|pantaloni tuta/i, 3022, 9808, 'スウェットパンツ', W, 0], [/denim jacket|giacca di jeans|giacca in denim/i, 3061, 9821, 'デニムジャケット', W, 0],
  [/\bjeans?\b/i, 3024, 3281, 'デニム', W, 0], [/\bshorts\b|bermuda/i, 3023, 3282, 'ショートパンツ', W, 0], [/cargo/i, 3022, 9807, 'カーゴパンツ', W, 0], [/trousers?|\bpants?\b|pantalon|chino/i, 3022, 3285, 'パンツ', W, 0],
  [/sweatshirt|felpa/i, 3006, 3265, 'スウェット', W, 0], [/hoodie|hooded sweat/i, 3005, 3264, 'パーカー', W, 0], [/cardigan/i, 3065, 3309, 'カーディガン', W, 0],
  [/piumino|down jacket|puffer/i, 3062, 3302, 'ダウンジャケット', W, 0], [/trench/i, 4105, 3308, 'トレンチコート', W, 0], [/\bcoat\b|cappott|parka/i, 3060, 3300, 'コート', W, 0],
  [/bomber|blouson/i, 3063, 3303, 'ブルゾン', W, 0], [/blazer/i, 3061, 3312, 'テーラードジャケット', W, 0], [/giacc|jacket|giubbott|giubbin/i, 3061, 3301, 'ジャケット', W, 0],
  [/\bskirt|gonna/i, 3020, 0, 'スカート', W, 0], [/\bdress\b|abito|vestito/i, 3040, 0, 'ワンピース', W, 0],
  [/t[- ]?shirt|\btee\b/i, 3001, 3260, 'Tシャツ', W, 0], [/\bpolo\b/i, 3008, 3261, 'ポロシャツ', W, 0], [/sweater|pullover|jumper|maglion|\bmaglia\b|dolcevita|\bknit/i, 3004, 3266, 'ニット', W, 0],
  [/overshirt/i, 3007, 3263, 'シャツ', W, 0], [/\bshirt\b|camicia|blouse|blusa/i, 3007, 3263, 'シャツ', W, 0], [/\bvest\b|gilet/i, 3009, 4201, 'ベスト', W, 0], [/tank top|canotta/i, 3011, 3269, 'タンクトップ', W, 0], [/\btop\b/i, 3010, 0, 'トップス', W, 0],
  [/\bbag\b|borsa/i, 3101, 3346, 'バッグ', B, 1],
];
export const COLOR = [[/navy|blu notte/i, 'ネイビー', 16], [/multi|stampa|fantasia/i, 'マルチカラー', 99], [/black|nero|\bnera\b|noir/i, 'ブラック', 2], [/white|bianc|ivory|avorio|cream|panna/i, 'ホワイト', 1], [/gr[ea]y|grigi|charcoal|antracite/i, 'グレー', 3], [/brown|marrone|chocolate|cioccolato|\btan\b|camel|cammello|cognac|moro/i, 'ブラウン', 4], [/beige|\bsand\b|sabbia|taupe|ecru|naturale/i, 'ベージュ', 5], [/green|verde|olive|oliva|khaki|kaki|militare|\bsage\b|salvia/i, 'グリーン', 6], [/\bblue\b|\bblu\b|azzurr|celeste|indigo/i, 'ブルー', 7], [/purple|viola|lilac|lilla|lavender|lavanda|violet|plum|prugna/i, 'パープル', 8], [/yellow|giall|mustard|senape/i, 'イエロー', 9], [/pink|\brosa\b|fuchsia|fucsia|magenta|cipria/i, 'ピンク', 10], [/\bred\b|ross[oa]\b|bordeaux|burgundy|ciliegia/i, 'レッド', 11], [/orange|arancio|rust\b|ruggine|coral/i, 'オレンジ', 12], [/silver|argent/i, 'シルバー', 13], [/\bgold\b|\boro\b|dorat/i, 'ゴールド', 14]];
export const gender = t => /\b(women|woman|donna|femme|ladies|womenswear|wmns|women's)\b/i.test(t) ? 'W' : /\b(men|man|uomo|homme|menswear|men's)\b/i.test(t) ? 'M' : '';
const spaced = s => String(s || '').replace(/[-_/]+/g, ' ');
export function classify(name, url, extra, shop) {
  const prim = spaced(String(url || '').split('/').pop()) + ' ' + spaced(name), all = prim + ' ' + spaced(url) + ' ' + spaced(extra);
  if (/bikini|swimsuit|swimwear|costume (intero|da bagno)|one piece swim|beachwear/i.test(prim)) return { no: '水着（種類表に無い）' };
  if (/bambin|\bkids?\b|junior|\bbaby\b|neonat|\bgirls?\b|\bboys?\b/i.test(all)) return { no: '子ども物' };
  const c = CAT.find(x => x[0].test(prim)) || CAT.find(x => x[0].test(all));
  if (!c) return { no: 'カテゴリが決まらない' };
  let g = gender(all) || (shop === 'SLAMJAM' ? 'M' : ''); if (!g && !c[2]) g = 'W';
  if (!g) return { no: '性別が決まらない' };
  const id = g === 'W' ? c[1] : c[2]; if (!id) return { no: 'カテゴリが決まらない' };
  const col = COLOR.find(x => x[0].test(prim)) || COLOR.find(x => x[0].test(all));
  return { id, label: c[3], duty: c[4], free: !!c[5], g, col: col ? [col[1], col[2]] : null };
}
export function shipJpy(shop, jpy) {
  if (typeof shop.ship === 'number') return shop.ship; const n = num(shop.ship); if (n !== null) return n;
  const m = String(shop.ship || '').match(/^n=>n<(\d+)\?(\d+):(\d+)$/); return m ? (jpy < +m[1] ? +m[2] : +m[3]) : null;
}
export function costOf(shopName, shop, price, cur, dutyKind, fx, rates) {
  const r = cur === 'JPY' ? 1 : (shopName === 'ANTONIOLI' && fx.ANTONIOLI) ? fx.ANTONIOLI : fx[cur]; if (!r || !shop) return null;
  const jpy = price * r, ship = shipJpy(shop, jpy); if (ship === null) return null;
  let duty = 0; if (Number(shop.duty) === 1) { if (rates[dutyKind] === undefined) return null; duty = Math.round(jpy * rates[dutyKind]); }
  return Math.round(jpy) + ship + duty + HANDLING;
}
// 値段：他店があれば最安の10円下、無ければ原価×1.2
// 他店がいない商品の倍率の試し（12/17〜12/31）：品番から決まる無作為の3組。同じ品番はいつも同じ組になる。プログラムが出した出品だけに使い、前からある出品は1.2倍のまま
export const multOf = (sku, now = Date.now()) => { if (now < Date.parse('2026-12-17T00:00:00+09:00')) return 1.2; let h = 2166136261; for (const c of 'b' + N(sku)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13; return [1.15, 1.2, 1.3][(h >>> 0) % 3]; };
export const priceOf = (cost, m, k = 1.2) => m && m.cnt > 0 ? Math.floor((m.min - 10) / 10) * 10 : Math.ceil(cost * k / 10) * 10;
// 点数：お客さんの反応（今の出品だけ）＞利益の大きさ＞他店の数（需要の目安）＞利益率
// カートは公開ページに数字が無く取得できないため、2026-12-20（論点7の決定）から「未取得」として点数に入れない
export function score(profit, price, cnt, re = {}) {
  let s = 0; if (re.wish > 0) s += 5 + Math.min(3, re.wish - 1); if (re.view >= 3) s += 1;
  s += profit >= 50000 ? 3 : profit >= 20000 ? 2 : profit >= 5000 ? 1 : 0; s += cnt >= 3 ? 2 : cnt >= 1 ? 1 : 0; if (profit / price >= 0.1) s += 1;
  return s;
}
export function judge(cost, m, set, k) {
  const price = priceOf(cost, m, k), profit = profitOf(price, cost);
  if (!(profit > set.min)) return { price, profit, no: '利益が1,000円以下' };
  if (profit > price * set.maxRate) return { price, profit, no: '利益が大きすぎ（品違いの疑い）' };
  return { price, profit };
}
// 今の出品と、出せる候補を1つの列に並べて上から上限まで。今の出品と比べて3つに分ける
export function plan(current, candidates, cap) {
  const rows = [], why = {}; const bump = k => why[k] = (why[k] || 0) + 1; const stop = [], hold = [];
  for (const c of current) {
    if (c.state === 'ok') rows.push({ ...c, live: 1 }); else if (c.state === 'stop') { stop.push({ ...c }); bump('停止：' + c.why); } else { hold.push(c); bump('そのまま：' + c.why); }
  }
  const have = new Set(); rows.sort((a, b) => b.score - a.score || b.profit - a.profit);
  const keep = []; for (const r of rows) { const k = N(r.sku); if (k && have.has(k)) { stop.push({ ...r, why: '同じ品番の重なり' }); bump('停止：同じ品番の重なり'); } else { if (k) have.add(k); keep.push(r); } }
  for (const h of hold) if (h.sku) have.add(N(h.sku));
  const cands = []; for (const c of candidates.sort((a, b) => b.score - a.score || b.profit - a.profit)) { const k = N(c.sku); if (have.has(k)) continue; have.add(k); cands.push(c); }
  // 同じ点なら今の出品を残す（意味のない入れ替えをしない）
  const all = keep.concat(cands).sort((a, b) => b.score - a.score || (b.live || 0) - (a.live || 0) || b.profit - a.profit);
  const room = Math.max(0, cap - hold.length), top = all.slice(0, room), rest = all.slice(room);
  for (const r of rest) if (r.live) { if (r.wish > 0) { top.push(r); } else { stop.push({ ...r, why: '上位に入らない' }); bump('停止：上位に入らない'); } }
  while (top.length > room) { let i = top.length - 1; while (i >= 0 && top[i].live) i--; if (i < 0) break; top.splice(i, 1); }
  const change = top.filter(r => r.live && r.price !== r.now), same = top.filter(r => r.live && r.price === r.now), add = top.filter(r => !r.live);
  return { top, change, same, add, stop, hold, why };
}
const plain = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFC').replace(/[−–—]/g, '-').replace(/[’‘]/g, "'").replace(/[^\x20-\x7e　-ヿ一-鿿！-～・／★\n]/g, '').trim();
export function buildProduct(c) {
  const brand = plain(c.brandName), name = plain(`${brand} ${c.label} ${c.col[0]}`).slice(0, 60), sizes = c.sizes.length ? [...new Set(c.sizes.map(plain).filter(Boolean))].slice(0, 20) : ['ONE SIZE'];
  const comments = `${name}\n★関税・送料込み／追加料金なし★\nご購入前の在庫確認・サイズのご相談を歓迎しています。\nBUYMAでのお支払い以外に、関税や送料はかかりません。\n\n在庫のあるサイズ：${sizes.join('／')}\nサイズ表記は買付先の表記です。サイズ感はお気軽にご相談ください。\n\n到着時の初期不良は到着後すぐにご連絡ください。買付先の在庫切れの場合はキャンセルとなり、全額返金となります。\n\n・正規取扱店から買付しています。\n・在庫は日々変動します。ご注文前に在庫確認のお問い合わせをいただけるとスムーズです。\n・お届けは、買付先から国内拠点まで7〜10日程度、発送後2〜3日程度が目安です（状況により前後します）。\n・モニター環境により実物と色味が異なる場合があります。\n・海外製品のため、新品でも小さな傷やシワがある場合があります。\nStyle No: ${plain(c.sku)}`.replace(/〜/g, '～');
  const opts = [{ type: 'color', value: c.col[0], master_id: c.col[1], position: 1 }], vars = [];
  sizes.forEach((s, j) => { opts.push({ type: 'size', value: s, master_id: 0, position: j + 1 }); vars.push({ options: [{ type: 'color', value: c.col[0] }, { type: 'size', value: s }], stock_type: 'purchase_for_order', order_quantity: 1 }); });
  return { product: { control: 'publish', reference_number: `${c.shop}-${N(c.sku)}`, name, comments, brand_id: c.brandId, brand_name: brand, category_id: c.cat, price: c.price, order_quantity: 1,
    available_until: new Date(Date.now() + 90 * 864e5 + 9 * 36e5).toISOString().slice(0, 10), buying_area_id: Number(String(c.area || '2003004') + '000'), buying_shop_name: c.shop, shipping_area_id: 1000022000,
    style_numbers: [{ number: String(c.sku).slice(0, 40) }], shop_urls: [{ label: c.shop, url: c.url }], images: c.images.slice(0, 4).map((u, j) => ({ path: u, position: j + 1 })),
    shipping_methods: [1049905, 1049906, 1049907, 1049908].map(x => ({ shipping_method_id: x })), options: opts, variants: vars } };
}

// 人気順のページの商品名から、品番らしい文字（数字を含む6文字以上。隣り合う2語をつないだ物も）を拾う
export function hotWords(html) {
  const out = new Set(); for (const m of String(html).matchAll(/class="product_img[^"]*"[^>]*?syo_name="([^"]*)"/g)) {
    const w = m[1].normalize('NFKC').replace(/&[a-z]+;/g, ' ').split(/[^A-Za-z0-9-]+/).map(N).filter(Boolean);
    for (let i = 0; i < w.length; i++) for (const t of [w[i], w[i + 1] ? w[i] + w[i + 1] : '']) if (t.length >= 6 && t.length <= 24 && (t.match(/\d/g) || []).length >= 3) out.add(t);
  } return [...out];
}
// 品番がぴったり同じか、8文字以上で頭が同じ（うちの品番は後ろに色の番号が付くことがある）物
export function hotMatch(words, keys) {
  const ks = [...new Set(keys)].filter(k => k.length >= 6).sort(), set = new Set(ks), hit = new Set();
  for (const w of words) { if (set.has(w)) hit.add(w); if (w.length < 8) continue; let a = 0, b = ks.length; while (a < b) { const m = (a + b) >> 1; if (ks[m] < w) a = m + 1; else b = m; } for (; a < ks.length && ks[a].startsWith(w); a++) hit.add(ks[a]); }
  return hit;
}
// 公開の商品ページから、閲覧とお気に入り（ほしいもの）の数を読む。両方読めた時だけ返す
export function reaction(html) {
  const t = String(html).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), a = t.match(/アクセス\s*[:：]\s*([\d,]+)/), b = t.match(/お気に入りアイテム登録\s*[:：]\s*([\d,]+)\s*人/);
  return a && b ? { view: num(a[1]), wish: num(b[1]) } : null;
}
// 1円＝○外貨 の表から、使うレート（円）を出す。おかしな値なら使わない
export function fxNext(q) {
  const range = { USD: [90, 260], EUR: [100, 300], GBP: [120, 350], CAD: [60, 200] }, o = {};
  for (const k of Object.keys(range)) { const v = 1 / Number(q[k]); if (!(v >= range[k][0] && v <= range[k][1])) return null; o[k] = Math.round(v * 1.0363 * 10) / 10; }
  o.ANTONIOLI = Math.round(o.EUR * 1.1 * 10) / 10; return o;
}

// サイズごとの在庫：店で今買えるサイズが、うちの出品のサイズと同じ書き方の時だけ、店に無いサイズを「在庫なし」、戻ったサイズを「買付可」にする。書き方が違う時は触らない（null）
const SZ = s => String(s || '').normalize('NFKC').toUpperCase().replace(/\s+/g, '');
// 対象になるか：対象／書き方が違う／1サイズだけ／控えなし
export function sizeKind(raw, inStock) {
  let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { } if (!o || !Array.isArray(o.variants)) return '控えなし'; const mine = new Set(o.variants.map(v => SZ(((v.options || []).find(x => x.type === 'size') || {}).value)).filter(Boolean));
  if (mine.size < 2) return '1サイズだけ'; const have = (inStock || []).map(SZ).filter(Boolean); return !have.length ? '店のサイズが読めない' : have.every(h => mine.has(h)) ? '対象' : '書き方が違う';
}
export function sizeFix(raw, inStock) {
  let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; } if (!o || !Array.isArray(o.variants) || !o.variants.length) return null;
  const have = new Set((inStock || []).map(SZ).filter(Boolean)); if (!have.size) return null;
  const val = v => SZ(((v.options || []).find(x => x.type === 'size') || {}).value), mine = new Set(o.variants.map(val).filter(Boolean)); if (mine.size < 2) return null;
  for (const h of have) if (!mine.has(h)) return null;
  let off = 0, on = 0; const vs = o.variants.map(v => { const want = have.has(val(v)) ? 'purchase_for_order' : 'out_of_stock'; if (v.stock_type === want || v.stock_type === 'stock_in_hand') return v; want === 'out_of_stock' ? off++ : on++; return { ...v, stock_type: want }; });
  return off || on ? { variants: vs, off, on } : null;
}
// サイズの欄に色の名前が入ったまま出た出品（JULIAN。店の1番目の選択肢が色だった）を、店の今のサイズで入れ直す。全部のサイズが色の名前の時だけ。1つでも違えば触らない（null）
const COLW = /^(nero|bianco|blu|azzurro|celeste|marrone|grigio|verde|rosso|rosa|beige|giallo|arancione|viola|lilla|oro|argento|bordeaux|fucsia|fuxia|panna|avorio|multicolou?r|multicolore|fantasia|trasparente|black|white|blue|light blue|brown|gr[ea]y|green|red|pink|yellow|orange|purple|gold|silver|burgundy|fuchsia|transparent)$/i;
// 表に無い色の名前（Cuoio など）も拾う：数字が無く4文字以上の言葉で、サイズの書き方ではない物
const NOTSZ = w => /^[A-Za-zÀ-ÿ\/ .'-]{4,}$/.test(w) && !/^(x{0,4}[sl]|one ?size|uni(ca|co|que)?|taglia unica|small|medium|large|x+-?(small|large)|free( size)?|regular|short|long)$/i.test(w);
export const isColorWord = s => { const w = String(s || '').normalize('NFKC').trim(); return COLW.test(w) || NOTSZ(w) || w.split(/[\/ ]+/).filter(Boolean).every(x => COLW.test(x)) && !!w; };
export function sizeRebuild(raw, inStock) {
  let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; } if (!o || !Array.isArray(o.variants) || !o.variants.length || !Array.isArray(o.options)) return null;
  const old = [...new Set(o.variants.map(v => ((v.options || []).find(x => x.type === 'size') || {}).value).filter(Boolean))], cols = o.options.filter(x => x.type === 'color');
  const sizes = [...new Set((inStock || []).map(plain).filter(Boolean))].slice(0, 20); if (!old.length || !old.every(isColorWord) || !sizes.length || sizes.some(isColorWord) || cols.length !== 1) return null;
  const line = /在庫のあるサイズ：[^\n]*/; if (!line.test(o.comments || '')) return null;   // 一本プログラムが出した形の物だけ
  const c = { type: 'color', value: cols[0].value, master_id: cols[0].master_id, position: 1 };
  return { off: sizes.length, on: 0, rebuild: 1, comments: String(o.comments).replace(line, () => `在庫のあるサイズ：${sizes.join('／')}`), options: [c, ...sizes.map((s, j) => ({ type: 'size', value: s, master_id: 0, position: j + 1 }))],
    variants: sizes.map(s => ({ options: [{ type: 'color', value: c.value }, { type: 'size', value: s }], stock_type: 'purchase_for_order', order_quantity: 1 })) };
}
// 一本プログラムが出した出品で、サイズが色の名前ではない物
export const sizeRebuilt = (raw, inStock) => { let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return false; } const z = o && Array.isArray(o.variants) ? o.variants.map(v => ((v.options || []).find(x => x.type === 'size') || {}).value).filter(Boolean) : []; const have = new Set((inStock || []).map(SZ)); return z.length > 0 && !z.some(isColorWord) && z.some(x => have.has(SZ(x))) && /在庫のあるサイズ：/.test(o.comments || ''); };
// 日本時間の「2026-12-16 05:30」が今から何時間前か。読めなければ null
export const hoursAgo = (s, now = Date.now()) => { const t = Date.parse(String(s || '').trim().replace(' ', 'T').slice(0, 16) + ':00+09:00'); return Number.isFinite(t) ? (now - t) / 36e5 : null; };
// 出してから14日たっても閲覧もほしいものも0の出品は点を下げ、候補と入れ替わりやすくする
export const coldPenalty = (pub, rx, now = Date.now()) => { const h = hoursAgo(String(pub || '').replace(/\//g, '-'), now); return h !== null && h > 14 * 24 && rx && !Number(rx[1]) && !Number(rx[2]) ? -3 : 0; };
// BUYMAで非承認になった18件のうち、品番が分からない12件の代わりの除外（12/16）。同じブランド・種類・色の物は新しく出さない。色が空の物は色を問わない
const NGX = [['RICKOWENS', /帽子|キャップ|ハット/, 'グレー'], ['RICKOWENS', /トートバッグ/, 'グレー'], ['RICKOWENS', /スニーカー/, 'グリーン'], ['COLMAR', /ジャケット|ブルゾン/, 'ベージュ'], ['FABIANAFILIPPI', /ジャケット|ブルゾン/, ''], ['PARAJUMPERS', /ジャケット|ブルゾン/, ''], ['MOORER', /ジャケット|ブルゾン/, 'グリーン'], ['PAULSHARK', /ジャケット|ブルゾン/, ''], ['SEALUP', /ジャケット|ブルゾン/, 'グリーン']];
export const ngLike = (brand, label, col) => NGX.some(x => N(brand).includes(x[0]) && x[1].test(label) && (!x[2] || x[2] === col));
// 送信済みブック（Apps Script の autoQueueSend 経路の送信記録）の行を、ichihon の送信記録と同じ物差しで読める形に直す（2026-12-19。送る道の一本化に合わせ、計画の関門が両方の記録を見るため）
// ブックの列は［管理番号, 商品ID, 送信日時, 送信結果, 送信価格, 確認日時, 状態］で、ichihon の送信記録（9列）とは形が違う。区分の列は無いが、管理番号の頭で分かる：
// STOP…＝停止／PRICE・FIX…・SIZE…＝変更／RESTART…＝再開／それ以外（店名-品番）＝新規。応答コードとms時刻は無いので、応答は「受け付けられたか」だけ、時刻は送信日時（日本時間の文字列）から作る近似値になる
export const jstMs = s => { const m = String(s || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]) : 0; };
export const sentKind = ref => { const r = String(ref || ''); return /^STOP/.test(r) ? '停止' : /^RESTART/.test(r) ? '再開' : /^(PRICE|FIX|SIZE|TEST)/.test(r) ? '変更' : '新規'; };
// 新規の管理番号「店名-品番」から品番を取り出す。店名が候補に無い時は空（品番が分からない物は関門にかけない）
export const sentSku = (ref, shops) => { const r = String(ref || ''), s = [...(shops || [])].sort((a, b) => b.length - a.length).find(x => x && r.startsWith(x + '-')); return s ? r.slice(s.length + 1) : ''; };
// matSku は渡す材料から引いた品番（商品IDで引く。引けない時は空）。品番は新規の行だけに要る
// 画面操作（停止・再開・値段変更）の記録（送信済みブックの「画面操作」タブ：商品ID・種別・時刻・誰が・値段・備考）を sentRow と同じ形に直す。対象外の種別は null（読み手で外す）。画面の操作は実物で効いているので ok・tried は true
export function screenOpRow(r) {
  const kind = ({ '画面停止': '停止', '画面再開': '再開', '画面値段': '変更' })[String((r || [])[1] || '').trim()];
  if (!kind) return null;
  const id = String((r || [])[0] || '');
  return { kind, ref: '画面操作-' + id, id, at: jstMs((r || [])[2]), ok: true, tried: true, uid: '', price: num((r || [])[4]), sku: '' };
}
// 画面操作の最新時刻を商品IDごとに集める（readSent の戻り＝sentRow と screenOpRow を混ぜた配列から、画面操作分だけを抜く。ref が「画面操作-」で始まる物が画面操作分）
// 画面で直した内容は webhook の土台に残らないため、「土台より後の画面操作があるか」が土台の鮮度の判定に要る（2026-12-21）
export function screenOpLatest(sent) {
  const m = new Map();
  for (const s of sent || []) { if (!s || !s.id || !String(s.ref || '').startsWith('画面操作-')) continue; const at = num(s.at) || 0; if (at > (m.get(String(s.id)) || 0)) m.set(String(s.id), at); }
  return m;
}
// 土台（webhook の最新レコード）より後の画面操作があるか。どちらかの時刻が取れていない時は「無い」側（土台を従来どおり使う）。同じ時刻は「後」ではない
export const baseStaleByScreenOp = (baseAt, screenAt) => !!(num(baseAt) && num(screenAt) && num(screenAt) > num(baseAt));
export function sentRow(r, matSku, shops) {
  const ref = String((r || [])[0] || ''), kind = sentKind(ref), res = String((r || [])[3] || '').trim();
  return { kind, ref, id: String((r || [])[1] || ''), at: jstMs((r || [])[2]), ok: /^(accepted|受付)/.test(res), tried: !/^未送信/.test(res), uid: (res.match(/accepted\s+(\S+)/) || [])[1] || '', price: num((r || [])[4]), sku: kind === '新規' ? (matSku || sentSku(ref, shops)) : '' };
}
// 候補の需要の点（2026-12-21）：まだ確かめていない候補をどの順に確かめるか。売れ筋に当たった物＞カタログ一致＞そのブランドの今の出品の反応（閲覧＋ほしいもの×10・上限10万）。点が高い順に見る
export const candScore = (hotHit, catHit, brandLikes) => (hotHit ? 1e6 : 0) + (catHit ? 5e5 : 0) + Math.min(1e5, brandLikes || 0);
// 次の回へつなぐか（2026-12-21）：確認の残り（leftWant＝この回に並べて見きれなかった分）があれば、時間切れ・正常終了の回はつなぐ。BUYMAに止められた回（403・429）と送る枠の都合で止めた回、接続の失敗が続いた回はつながない（同じ失敗を繰り返さない）。以前は数え直し待ち（waitCur・waitCand）と送信の残り（rest）しか見ておらず、数え直しが終わった後は「残り0」と判断して止まり、定時の拾い直しだけになっていた（2026-12-21未明〜朝の止まりの原因）
export const chainMore = ({ live, halt, waitCand = 0, waitCur = 0, rest = 0, stopWhy = '', leftWant = 0 }) => !['test', 'probe'].includes(live) && !halt && (waitCand + waitCur > 0 || rest > 20 || (leftWant > 0 && (stopWhy === '' || stopWhy === 'この回の時間切れ'))) && !/BUYMAが/.test(stopWhy || '');
// 候補の並びと再確認の上限（2026-12-21 夕・Claudeと合意）：点が高い順、同点では新規（まだ確かめていない物 g:0）を再確認（g:1）より先にする。以前は同点で再確認が先で、再確認プールが溜まった回（2026-12-21 13:07の回：プール約1,058件）では候補枠の約8割を再確認が使い、初めての確認が約100件しか進まなかった。
// あわせて再確認は1回150件までに制限する。根拠：再確認の1日の想定量はプール全件で約1,058件（利益あり候補を1日1回見直す設計）。定時実行は最低8回/日（3時間おき）あるため 150×8＝1,200件/日となり、連鎖実行が無い日でも1日分の再確認をさばける。1回の候補確認は実測約460件なので、上限でも再確認は約3割に収まる。上限を超えた再確認は everMin が変わらないため、次の回にそのまま残る（消えない）
export const RECHECK_CAP = 150;
export const orderCand = (items, cap = RECHECK_CAP) => { const sorted = [...items].sort((a, b) => b.p - a.p || a.g - b.g); let re = 0; return sorted.filter(w => w.g !== 1 || ++re <= cap); };
// 画像が使えない店（候補の関門・2026-12-21）：2026-12-17 陽貴さん「新しい出品の写真は店の写真でも出す。外すのは画像が使えない5店だけ」を受けて、
// それまでの関門（画像OKと確かめた店だけ通す IMAGE_OK_SHOPS＝0店＋保留の店 NEW_HOLD_SHOPS を落とす。結果として全店の候補が落ちていた）を置き換えた物。
// 中身は禁止の仕入れ先（send-queue.mjs の FORBIDDEN_SHOPS＝World_Class_Fashion・THE_WEBSTER・The_Double_F・MICHELE_FRANZESE）に FARFETCH・CETTIRE を加えた集合。
// 店名は N と同じ正規化（大文字化＋英数字以外を除く）で比べるので、空白・アンダースコア・大文字小文字の表記ゆれは同一視する
const IMAGE_NG_KEYS = new Set([...FORBIDDEN_SHOPS, 'FARFETCH', 'CETTIRE'].map(s => N(s)));
export const imageNgShop = shop => IMAGE_NG_KEYS.has(N(shop));
