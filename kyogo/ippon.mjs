// kyogo/ippon.mjs — 競合の値段の読み取り（本数は --hon、受け持ちは --part 1/4 の形）2026-12-23
// 使い方: node kyogo/ippon.mjs --input 品番.csv --out 出力フォルダ [--interval-ms 1500] [--save-body yes]
// 入力は「品番,ブランド」。決まり: ブラウザのふりをせず、プログラムだと分かる名乗りにする／403・429・想定外のページがどれか1本で1回でも出たら、全部の本が終わり（やり直さない）／
// 値段の拾い方は kakunin.mjs の buymaSearch（自分の出品を除く・品番かブランドが合う物だけ）
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buymaSearch } from '../kakunin.mjs';
const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const base = a.base || 'https://www.buyma.com', gap = Math.max(1500, Number(a['interval-ms'] || 1500)), out = a.out || 'kyogo/ippon-out', hon = Math.max(1, Number(a.hon || 1));
export const UA = 'KyogoFetcher/1.0 (price check program)';
mkdirSync(out, { recursive: true });
const rows = readFileSync(a.input, 'utf8').split(/\r?\n/).map(l => l.split(',').map(s => s.trim())).filter(r => r[0] && !/^(sku|品番)$/i.test(r[0]));
if (a.part) { const [i, k] = a.part.split('/').map(Number), z = Math.ceil(rows.length / k); rows.splice(0, rows.length, ...rows.slice((i - 1) * z, i * z)); }
const csv = join(out, 'kekka.csv'), cell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
writeFileSync(csv, '品番,他店最安,他店の数,最安の店,時刻,応答,メモ\n');
const norm = s => String(s).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
let n = 0, stop = '', at = 0, warui = 0, kara = 0; const t0 = Date.now(), ac = new AbortController();
async function lane(no) {
 let next = Date.now() + Math.round(gap * no / hon);   // 出だしを少しずつずらす
 while (at < rows.length && !stop) {
  const [sku, brand] = rows[at++];
  const w = next - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w));
  if (stop) return;
  next = Date.now() + gap; const my = ++n;
  let st = 'ERR', body = '', head = {}, memo = 'ok', m = null;
  try {
    const r = await fetch(`${base}/r/${encodeURIComponent(sku)}/`, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, redirect: 'follow', signal: AbortSignal.any([ac.signal, AbortSignal.timeout(30000)]) });
    st = r.status; head = Object.fromEntries(r.headers); body = await r.text();
  } catch (e) { if (ac.signal.aborted) return; memo = '通信エラー：' + e.name; }
  if (stop) return;
  const title = (body.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
  if (st === 403 || st === 429) stop = '断られた（' + st + '）';
  else if (st === 200 && title.includes('ブランド通販のBUYMA') && !norm(title).includes(norm(sku))) memo = '別の語の検索になった（題名：' + title.trim().slice(0, 40) + '）';   // BUYMAの普通のページ。断りではないので止めない（12/23 08:47 品番の「/」で止まった直し）
  else if (st === 200 && !body.trim()) { kara++; memo = '中身が空のページ'; if (kara >= 3) stop = '中身が空のページが3回返った'; }   // 12/23 17:43 に1回あった。断りの文も無いので1回では止めず、続くなら止める
  else if (st === 200 && !title.includes('ブランド通販のBUYMA')) stop = '品番の検索ページではない物が返った（題名：' + title.trim().slice(0, 60) + '）';
  else if (st === 200) { m = buymaSearch(body, sku, brand); if (!m.cnt) memo = /class="[^"]*\bproduct\b/.test(body) ? '合う他店なし' : '出品の並びなし'; if (norm(sku).length < 10 && !brand) memo += '・短い品番でブランド不明のため要確認'; }
  else if (st !== 'ERR') memo = '読めない（' + st + '）';
  warui = (st === 200 && body.trim()) || st === 404 ? 0 : warui + 1; if (!stop && warui >= 5) stop = '続けて5件読めない（最後 ' + st + '）';   // 相手の調子が悪い時も続けない
  if (m) appendFileSync(join(out, 'ichiran.jsonl'), JSON.stringify({ q: sku, x: m.list.map(e => [e.p, e.shop, e.id, e.nm]) }) + '\n');   // 並んだ他店を全部残す（色の照らし合わせは後で手元でやる。読み直さないため）
  if (a['save-body'] === 'yes' || stop) writeFileSync(join(out, `${String(my).padStart(5, '0')}.html`), body);
  appendFileSync(csv, [sku, m ? m.min : '', m ? m.cnt : '', m ? m.shop : '', new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 19).replace('T', ' '), st, stop || memo].map(cell).join(',') + '\n');
  if (stop) { writeFileSync(join(out, 'TOMARI.json'), JSON.stringify({ stop, sku, st, head }, null, 1)); ac.abort(); return; }
 }
}
await Promise.all(Array.from({ length: hon }, (_, i) => lane(i)));
console.log(JSON.stringify({ 本数: hon, 予定: rows.length, 読んだ: n, 秒: Math.round((Date.now() - t0) / 1000), 止まった理由: stop || 'なし' }));
process.exit(stop ? 2 : 0);
