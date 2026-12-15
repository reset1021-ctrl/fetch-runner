// 店ごとの出品数と、画像がFARFETCHの形かを数える（12/16 陽貴さん「AIが表を読む形ではなく、プログラムで数える形に」）。読むだけで、BUYMAへは何も送らない。
// 公開の記録には件数だけ。画像の見本は「店ごと」の表にだけ書く。
import { google } from 'googleapis';
import { replaceAll } from './sheets.mjs';
import fs from 'node:fs';
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const { OUT, RAW_SHEET_ID: RAW } = process.env, t0 = Date.now();
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw e; } };
const AL = { 'G&B': 'G_and_B', 'BRUNA ROSSO': 'BRUNA_ROSSO', 'le Noir': 'le_Noir', 'Le Noir': 'le_Noir' };
export const file = u => decodeURIComponent(String(u).split('?')[0].split('/').pop() || '');
// FARFETCHの形：①住所にfarfetch ②8桁_8桁_大きさ ③最後が _999（12月に指摘されたTHE WEBSTERの画像の番号の付け方）
export const ff = u => { const f = file(u); return /farfetch/i.test(u) ? 1 : /\d{8}_\d{7,8}_\d{3,4}\./.test(f) ? 2 : /[_-]999(_[0-9a-f-]{36})?\.\w+$/i.test(f) ? 3 : 0; };
async function main() {
  const shops = JSON.parse(fs.readFileSync('shops.json', 'utf8')).shopify, n = {}; let all = 0;
  for (const r of await read(OUT, "'今の出品'!A2:F")) if (r[0]) { const s = AL[r[5]] || r[5] || '不明'; n[s] = (n[s] || 0) + 1; all++; }
  const rows = [];
  for (const s of new Set([...Object.keys(n), ...Object.keys(shops)])) {
    let items = 0, img = 0, hit = [0, 0, 0, 0], bad = 0, ex = '', exF = '';
    if (shops[s]) for (const [c] of await read(RAW, `'S_${s}'!P2:P`)) { const L = String(c || '').split(' ').filter(Boolean); if (!L.length) continue; items++; ex ||= L[0]; let b = 0; for (const u of L) { img++; const k = ff(u); hit[k]++; if (k) { b = 1; exF ||= u; } } bad += b; }
    rows.push([s, n[s] || 0, items, img, hit[1], hit[2], hit[3], bad, ex, exF]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  await replaceAll(OUT, '店ごと', ['仕入れ先', '今の出品', '店の商品（画像あり）', '画像の枚数', '住所がFARFETCH', '番号がFARFETCHの形', '最後が999', 'FARFETCHの形がある商品', '画像の見本', 'FARFETCHの形の見本'], rows);
  console.log(`店ごとの件数：今の出品 ${all}件・${rows.length}店・かかった時間 ${Math.round((Date.now() - t0) / 1000)}秒`);
  for (const r of rows) console.log(`店 ${r[0]}：出品 ${r[1]}・商品 ${r[2]}・画像 ${r[3]}・FARFETCHの形がある商品 ${r[7]}（${r[4]}/${r[5]}/${r[6]}）`);
}
if (process.argv[1] && process.argv[1].endsWith('misekazu.mjs')) main().catch(e => { console.log('店ごとの件数でエラー：' + String(e && e.message || e).slice(0, 150)); process.exit(1); });
