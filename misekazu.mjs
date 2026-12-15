// 店ごとの出品数と、画像がFARFETCHの形かを数える（12/16 陽貴さん「AIが表を読む形ではなく、プログラムで数える形に」）。読むだけで、BUYMAへは何も送らない。
// 公開の記録には件数だけ。画像の見本は「店ごと」の表にだけ書く。
import { google } from 'googleapis';
import { replaceAll } from './sheets.mjs';
import { reconcile } from './ichihon-send.mjs';
import fs from 'node:fs';
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const { OUT, RAW_SHEET_ID: RAW, API_LOG } = process.env, t0 = Date.now();
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw e; } };
const AL = { 'G&B': 'G_and_B', 'BRUNA ROSSO': 'BRUNA_ROSSO', 'le Noir': 'le_Noir', 'Le Noir': 'le_Noir' };
export const file = u => decodeURIComponent(String(u).split('?')[0].split('/').pop() || '');
// FARFETCHの形：①住所にfarfetch ②8桁_8桁_大きさ ③最後が _999（12月に指摘されたTHE WEBSTERの画像の番号の付け方）
export const ff = u => { const f = file(u); return /farfetch/i.test(u) ? 1 : /\d{8}_\d{7,8}_\d{3,4}\./.test(f) ? 2 : /[_-]999(_[0-9a-f-]{36})?\.\w+$/i.test(f) ? 3 : 0; };
async function main() {
  const shops = JSON.parse(fs.readFileSync('shops.json', 'utf8')).shopify, n = {}; let all = 0;
  // 「今の出品」の表に、その後のBUYMAからの結果（公開・停止）を重ねて、本当の今の出品にする。一本プログラムと同じ数え方
  const cur0 = (await read(OUT, "'今の出品'!A2:H")).filter(r => r[0]).map(r => ({ id: String(r[0]), ref: r[1], sku: r[2] || '', brand: r[3] || '', name: r[4] || '', shop: r[5] || '', url: r[6] || '', now: Number(r[7]) || 0 })), hook = [];
  for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); hook.push(...x); if (x.length < 3900) break; } if (!cur0.length || !hook.length) throw new Error('今の出品か結果の表が読めない');
  const cur = reconcile(cur0, hook).cur, mine = new Map(), handle = u => (String(u || '').match(/\/products\/([^?#/]+)/) || [])[1]; for (const c of cur) { c.shop = AL[c.shop] || c.shop || '不明'; n[c.shop] = (n[c.shop] || 0) + 1; all++; if (handle(c.url)) mine.set(c.shop + '|' + handle(c.url), c); }
  const hits = [];
  const rows = [];
  for (const s of new Set([...Object.keys(n), ...Object.keys(shops)])) {
    let items = 0, img = 0, hit = [0, 0, 0, 0], bad = 0, ex = '', exF = '';
    if (shops[s]) for (const row of await read(RAW, `'S_${s}'!B2:P`)) { const c = row[14], L = String(c || '').split(' ').filter(Boolean); if (!L.length) continue; items++; ex ||= L[0]; let b = 0; for (const u of L) { img++; const k = ff(u); hit[k]++; if (k) { b = 1; exF ||= u; } } bad += b; if (b) { const m = mine.get(s + '|' + row[0]); hits.push([s, m ? '出品中' : '出していない', m ? m.id : '', m ? m.brand : row[1] || '', m ? m.name : row[2] || '', L.filter(ff).length + '/' + L.length, row[11] || '', L.find(ff)]); } }
    rows.push([s, n[s] || 0, items, img, hit[1], hit[2], hit[3], bad, ex, exF]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  await replaceAll(OUT, '店ごと', ['仕入れ先', '今の出品', '店の商品（画像あり）', '画像の枚数', '住所がFARFETCH', '番号がFARFETCHの形', '最後が999', 'FARFETCHの形がある商品', '画像の見本', 'FARFETCHの形の見本'], rows);
  // 出品に今付いている画像（控え）にFARFETCHの形があるか。店の表の画像と出品の画像が違うことがあるため両方見る
  let seen = 0, own = 0; for (const c of cur) { let o; try { o = JSON.parse(c.raw); } catch { } const I = o && (o.images || (o.product || {}).images) || []; if (!I.length) continue; seen++; const f = I.map(x => x.path || '').filter(ff); if (f.length) { own++; hits.push([c.shop, '出品中（付いている画像）', c.id, c.brand, c.name, f.length + '/' + I.length, c.url, f[0]]); } }
  await replaceAll(OUT, '画像の形', ['仕入れ先', '状態', '商品ID', 'ブランド', '商品名', 'その形の枚数/全部', '仕入れ先URL', '画像'], hits);
  await replaceAll(OUT, '今の一覧', ['商品ID', '仕入れ先', '品番', 'ブランド', '商品名', '値段', '仕入れ先URL'], cur.map(c => [c.id, c.shop, c.sku, c.brand, c.name, c.now || '', c.url]));
  console.log(`FARFETCHの形の商品 ${hits.filter(h => !/画像/.test(h[1])).length}件・うち出品中 ${hits.filter(h => h[1] === '出品中').length}件。出品に付いている画像を見られた出品 ${seen}件・うちFARFETCHの形 ${own}件`);
  console.log(`店ごとの件数：今の出品 ${all}件・${rows.length}店・かかった時間 ${Math.round((Date.now() - t0) / 1000)}秒`);
  for (const r of rows) console.log(`店 ${r[0]}：出品 ${r[1]}・商品 ${r[2]}・画像 ${r[3]}・FARFETCHの形がある商品 ${r[7]}（${r[4]}/${r[5]}/${r[6]}）`);
}
if (process.argv[1] && process.argv[1].endsWith('misekazu.mjs')) main().catch(e => { console.log('店ごとの件数でエラー：' + String(e && e.message || e).slice(0, 150)); process.exit(1); });
