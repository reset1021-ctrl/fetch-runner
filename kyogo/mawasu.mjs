// kyogo/mawasu.mjs — 他店の値段を1件ずつ読み続け、断られた時の様子を記録する（陽貴さん 2027-01-02 17:05「止まるパターン収集」「常に回し続けて」）
// 決まり：プログラムだと分かる名乗りのまま。場所も名乗りも変えない。速さは0.3秒に1件・同時に5本まで（12/23〜12/25に断られなかった速さ。陽貴さん 2027-01-02 17:11「もとの速さに戻して」）
//  429（要求が多い）＝相手の指定した秒数＋60秒待ち、間隔を2倍にして続きから。速さは自動では戻さない。待っても続けて3回断られたら終わり
//  403・確認画面・想定外のページ＝その場で終わり（次の回も呼ばない）
//  ページが無い品番（404）が10分に80件に近づいたら、減るまで自分で待つ。断りは「10分に404が約100件」で出ていたため（12/31〜1/2の7回のうち5回がちょうど100件。2027-01-02 18:20）
// わざと断られるまで速くする事はしない
import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { buymaSearch } from '../kakunin.mjs';
const e = process.env, base = e.BASE || 'https://www.buyma.com', from = +e.FROM || 0, size = +e.SIZE || 600, out = 'out', UA = 'KyogoFetcher/1.0 (price check program)', kizami = e.BASE ? 20 : 1000;
let gap = Math.max(300, +e.MS || 300), since = +e.SINCE || 0, next = 0, owari = '', ren = 0, warui = 0; mkdirSync(out, { recursive: true });
const all = readFileSync(e.IN, 'utf8').split(/\r?\n/).slice(1).map(s => s.trim()).filter(Boolean), rows = all.slice(from, from + size), sleep = ms => new Promise(r => setTimeout(r, ms));
const jst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 19).replace('T', ' '), norm = s => String(s).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''), cell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
writeFileSync(out + '/kekka.csv', '品番,他店最安,他店の数,最安の店,時刻,応答,メモ,掛かった時間ms,間隔ms\n'); const last = []; let at = 0, kotowari = 0, made = 0; const ato = []; 
const nai = []; let machi = 0; const ookii = () => { while (nai.length && nai[0] < Date.now() - 6e5) nai.shift(); return nai.length >= (+e.NAI || 80); };
async function lane() { while (!owari) {
  if (ookii()) { machi++; await sleep(Math.max(200, Math.min(5000, nai[0] + 6e5 - Date.now()))); continue; }
  if (made > Date.now()) { await sleep(Math.min(1000, made - Date.now())); continue; }
  const sku = ato.length ? ato.shift() : at < rows.length ? rows[at++] : null; if (!sku) return;
  const t1 = Math.max(Date.now(), next); next = t1 + gap * kizami / 1000; if (t1 > Date.now()) await sleep(t1 - Date.now()); if (owari) return; if (made > Date.now()) { ato.push(sku); continue; } const t0 = Date.now(), bangou = at;
  let st = 'ERR', body = '', h = {}, memo = 'ok', m = null;
  try { const r = await fetch(`${base}/r/${encodeURIComponent(sku)}/`, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); st = r.status; h = Object.fromEntries(r.headers); body = await r.text(); } catch (x) { memo = '通信エラー：' + x.name; }
  if (st === 404) nai.push(Date.now()); const ms = Date.now() - t0, title = (body.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
  last.push({ t: jst().slice(11), st, ms }); if (last.length > 40) last.shift();
  if (st === 429) { if (made > Date.now() || t0 < made) { ato.push(sku); continue; } kotowari++; ren++; ato.push(sku); const ra = Math.max(60, Math.min(3600, Number(h['retry-after']) || 300));
    const k = { 時刻: jst(), 何件目: from + bangou, 前に断られてから読めた件数: since, 間隔ms: gap, 待つ指定の秒: h['retry-after'] || '無し', 続けて何回目: ren, 直前40件の404: last.filter(x => x.st === 404).length, 直前10件の平均ms: Math.round(last.slice(-11, -1).reduce((a, x) => a + x.ms, 0) / Math.max(1, last.slice(-11, -1).length)), 混み: h['x-served-by'] || '', 直前: last.slice(-12) };
    appendFileSync(out + '/tomari.jsonl', JSON.stringify(k) + '\n'); console.log('断り', JSON.stringify({ ...k, 直前: undefined })); appendFileSync(out + '/kekka.csv', [sku, '', '', '', jst(), 429, '断られた（429）。後で読む', ms, gap].map(cell).join(',') + '\n');
    since = 0; if (ren >= 3) { owari = '待っても続けて3回断られた'; return; } gap = Math.min(12000, gap * 2); k.十分間の404 = nai.length; made = Date.now() + (ra + 60) * kizami; next = made; continue; }   // 断られた品番は後で読む。ほかの本も同じ時間だけ待つ
  if (st === 403 || /just a moment|captcha-delivery|cf-challenge/i.test(body.slice(0, 5000))) owari = '断られた（' + st + '）か確認画面';
  else if (st === 200 && body.trim() && !title.includes('ブランド通販のBUYMA')) owari = '品番の検索ページではない物が返った';
  else if (st === 200 && !norm(title).includes(norm(sku))) memo = body.trim() ? '別の語の検索になった' : '中身が空のページ';
  else if (st === 200) { m = buymaSearch(body, sku, ''); if (!m.cnt) memo = '合う他店なし'; } else if (st !== 'ERR') memo = '読めない（' + st + '）';
  warui = (st === 200 && body.trim()) || st === 404 ? 0 : warui + 1; if (!owari && warui >= 5) owari = '続けて5件読めない（最後 ' + st + '）';
  if (!owari && t0 >= made) { ren = 0; since++; } if (m) appendFileSync(out + '/ichiran.jsonl', JSON.stringify({ q: sku, x: m.list.map(x => [x.p, x.shop, x.id, x.nm]) }) + '\n');
  appendFileSync(out + '/kekka.csv', [sku, m ? m.min : '', m ? m.cnt : '', m ? m.shop : '', jst(), st, owari || memo, ms, gap].map(cell).join(',') + '\n');
} }
await Promise.all(Array.from({ length: 5 }, lane));
const tsugi = !owari && from + at < all.length; console.log(JSON.stringify({ 初め: from, 読んだ: at, 全部: all.length, 断り: kotowari, 間隔ms: gap, 断りなしで続いた件数: since, 十分間の404の今: nai.length, 終わった理由: owari || 'この回の分が終わった', 次へ: tsugi }));
if (e.GITHUB_OUTPUT) appendFileSync(e.GITHUB_OUTPUT, `tsugi=${tsugi ? 'yes' : 'no'}\nfrom=${from + at}\nms=${gap}\nsince=${since}\n`);
process.exitCode = owari ? 2 : 0;
