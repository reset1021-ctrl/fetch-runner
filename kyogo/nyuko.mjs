// kyogo/nyuko.mjs — 出品候補の一覧から、入口_新規に入れる24列（W列の送信用JSONまで）を作る。通信はしない。2026-12-23
// 使い方: node kyogo/nyuko.mjs --in 埋めた一覧.csv --out 入口用.csv
// 出品候補の列に加えて、Museが埋める列：
//   ブランド（正しい書き方）・商品名・仕入URL・仕入価格・通貨・送料・関税見込み・為替・原価（今の仕入れ値で計算した物）
//   店の色（店の商品ページの色。日本語か英語）・サイズ（在庫のある物だけ。「|」区切り）・写真（https の住所。「|」区切り）・仕入在庫の最終確認日時
//   種類番号（空なら kyogo/bangou.csv の番号を使う。店のページの種類と違う時だけ書く）
// 1つでも決まりに合わない行は作らず、理由を「作らなかった」の一覧に出す
import { readFileSync, writeFileSync } from 'node:fs';
import { N, CAT, COLOR, buildProduct, profitOf, fee, num } from '../ichihon-logic.mjs';
import { FORBIDDEN_SHOPS, farfetchImage } from '../send-queue.mjs';
const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const HERE = new URL('.', import.meta.url).pathname;
export function readCsv(t) { const R = []; let r = [], c = '', q = false; t = t.replace(/^\ufeff/, ''); for (let i = 0; i < t.length; i++) { const x = t[i]; if (q) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; } else if (x === '"') q = true; else if (x === ',') { r.push(c); c = ''; } else if (x === '\n') { r.push(c.replace(/\r$/, '')); R.push(r); r = []; c = ''; } else c += x; } if (c || r.length) { r.push(c.replace(/\r$/, '')); R.push(r); } return R.filter(z => z.some(v => v !== '')); }
const cell = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const AREA = { SVRN: '2001001', Feuille_Shop: '2001003' };   // ほかの店は 2003004。これまでの出品の実績と同じ番号
const ids = new Map(readCsv(readFileSync(HERE + 'bangou.csv', 'utf8')).slice(1).map(r => [r[0] + '|' + N(r[1]), r]));
const HEAD = ['管理番号', '店', '品番', 'ブランド', '商品名', '仕入URL', '仕入価格', '通貨', '送料', '関税見込み', '為替', '原価', 'BUYMA最安', '予定価格', '利益', '判定', '判定理由', '追加日時', '送信状態（待ち・送信中・済み・注意）', '種別（新規出品・既存の値下げ）', '最安確認の日時', '仕入在庫の最終確認日時', '送信用JSON', '見送り理由'];
const [h, ...rows] = readCsv(readFileSync(a.in, 'utf8')), ok = [], ng = [], seen = new Set(), now = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
// 同じ番号に呼び名がいくつもある（3022＝スウェットパンツ・カーゴパンツ・パンツ など）。商品名に合う呼び名を選び、無ければ広い呼び名にする
const WIDE = { 3022: 'パンツ', 3061: 'ジャケット' };
const kindOf = (cat, t) => { const k = CAT.filter(x => cat && (x[1] === cat || x[2] === cat)); if (!k.length) return null; const m = k.find(x => x[0].test(t)), b = [...(m || k[0])]; if (!m && WIDE[cat]) b[3] = WIDE[cat]; if (cat === 3322 && /derby|oxford|stringat|lace.?up/i.test(t)) b[3] = 'レザーシューズ'; return b; };
// 商品名がはっきり別の種類を指すのに番号が違う行は、作らずに知らせる
const CLASH = [[/t-shirt/i, [3001, 3260]], [/card ?holder/i, [3113, 3411]]];
const split = s => String(s || '').split('|').map(x => x.trim()).filter(Boolean);
for (const r of rows) {
  const g = k => String(r[h.indexOf(k)] ?? '').trim(), shop = g('店'), sku = g('品番'), id = ids.get(shop + '|' + N(sku)), why = [];
  const cost = num(g('原価')), price = num(g('予定価格')), min = num(g('BUYMA最安')), cat = num(g('種類番号')) || (id && Number(id[3])), brandId = id && Number(id[2]);
  const ce = g('店の色'), col = COLOR.find(x => x[1] === ce) || COLOR.find(x => x[0].test(ce)), kind = kindOf(cat, g('商品名')), sizes = split(g('サイズ')), images = split(g('写真')).map(u => /^https:\/\/cdn\.shopify\.com\//.test(u) ? u.replace(/\.webp(?=\?|$)/i, '.webp.jpg') : u);   // BUYMAはwebpの写真を断る。末尾に.jpgを足すと同じ写真がjpgで返る
  const profit = cost !== null && price !== null ? profitOf(price, cost) : null, ref = `${shop}-${N(sku)}`;
  if (FORBIDDEN_SHOPS.has(shop)) why.push('出してはいけない店');
  if (!brandId) why.push('ブランド番号が無い'); if (!kind) why.push('種類番号が決まらない'); { const x = CLASH.find(z => z[0].test(g('商品名'))); if (x && cat && !x[1].includes(cat)) why.push(`商品名と種類番号が合わない（${cat}。候補 ${x[1].slice(0, 2).join('か')}）`); }
  if (!col) why.push('店の色が読めない：' + (ce || '空'));
  if (!g('ブランド') || !g('商品名')) why.push('ブランドか商品名が空'); if (!/^https:\/\//.test(g('仕入URL'))) why.push('仕入URLが無い');
  if (!images.length) why.push('写真が無い'); if (images.some(u => !/^https:\/\//.test(u))) why.push('写真の住所がhttpsでない'); if (images.some(u => /\.webp(\?|$)/i.test(u))) why.push('写真がwebp'); if (images.some(farfetchImage)) why.push('FARFETCHの写真');
  if (!sizes.length && kind && !kind[5]) why.push('サイズが空'); if (!g('仕入在庫の最終確認日時')) why.push('在庫の確認日時が空');
  if (!g('判定理由').includes('形①確認済')) why.push('形①確認済の印が無い'); const nashi = g('判定理由').includes('競合0件（両形取得成功・両方0件）') && min === null;   // 他店が1つもいない物：元の形と色番号を外した形の両方で0件の時だけ。値段は原価の1.2倍（正本の決まり）
  if (nashi ? Math.abs(price - cost * 1.2) > 10 : !(min > 0) || !(price < min)) why.push('最安になっていない');
  if (profit === null || !(profit > 1000)) why.push('今の原価で利益が1,000円以下：' + profit); if (seen.has(ref)) why.push('同じ管理番号が2つ');
  if (why.length) { ng.push([ref, why.join('／')]); continue; } seen.add(ref);
  const p = buildProduct({ shop, sku, brandName: g('ブランド'), brandId, label: kind[3], cat, col: [col[1], col[2]], sizes, images, price, url: g('仕入URL'), area: AREA[shop] });
  ok.push([ref, shop, sku, g('ブランド'), g('商品名'), g('仕入URL'), g('仕入価格'), g('通貨'), g('送料'), g('関税見込み'), g('為替'), cost, min, price, profit, 'OK', g('判定理由'), now, '待ち', '新規出品', g('最安確認の日時'), g('仕入在庫の最終確認日時'), JSON.stringify(p), '']);
}
writeFileSync(a.out, '\ufeff' + [HEAD, ...ok].map(r => r.map(cell).join(',')).join('\n') + '\n'); writeFileSync(a.out.replace(/\.csv$/, '') + '_作らなかった.csv', '\ufeff管理番号,理由\n' + ng.map(r => r.map(cell).join(',')).join('\n') + '\n');
console.log(`作った ${ok.length}件／作らなかった ${ng.length}件`); for (const r of ng) console.log('  ' + r.join('：'));
