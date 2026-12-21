// 言われた2店と禁止3店の品に、BUYMAのカタログ画像で出せる物があるかを数える（12/16 16:18 陽貴さんの依頼）。AIなし。出品はしない。店の画像は取らない・残さない。
// MODE=yomu：店の商品リストを読み、品番・ブランド番号・色番号だけのファイルを作る → ブラウザのカタログの控えと照らす（gomise-terasu.js）
// MODE=nedan：照らして合った行（gomise-hit.txt）の他店の値段を確かめ、利益1,000円超の件数を表「5店の照合」に書く
// FARFETCH と CETTIRE は店が読み取りを断る（403）ので読まない。迂回しない
import fs from 'node:fs';
import { google } from 'googleapis';
import { replaceAll, append } from './sheets.mjs';
import { buymaSearch } from './kakunin.mjs';
import { NO_FETCH } from './no-fetch.mjs';   // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）
import { N, num, classify, costOf, judge, fxNext, COLOR, CAT } from './ichihon-logic.mjs';
const { OUT, MASTER_ID: MASTER, MODE } = process.env, t0 = Date.now(), left = () => 50 * 60000 - (Date.now() - t0);
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const read = async (id, range) => (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || [], say = s => console.log(s);
const sleep = ms => new Promise(r => setTimeout(r, ms)), jst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const SHOPS = { THE_WEBSTER: 'https://thewebster.com', MICHELE_FRANZESE: 'https://www.michelefranzesemoda.com', The_Double_F: 'https://www.thedoublef.com' }, RE5 = /webster|franzese|farfetch|cettire|double_?\s?f\b/i;
const H = ['番号', '店', '品番', 'ブランド', 'ブランド番号', '色番号', '種類', '関税の区分', '値段', '通貨', '原価', '商品名', 'URL', '照らす品番'];
const keysOf = { THE_WEBSTER: x => { const t = (x.tags || []).find(z => /^brand_style_:/i.test(z)), b = String(x.body_html || '').replace(/<[^>]+>/g, ' ').match(/Brand Style:\s*([A-Z0-9][A-Z0-9 ._/-]{3,40}?)\s+(?:Designer|Material|Vendor|$)/i); return [t ? t.split(':').slice(1).join(':') : b ? b[1] : '']; },
  MICHELE_FRANZESE: x => { const s = String((x.variants[0] || {}).sku || ''), full = s.includes('-') ? s.slice(0, s.lastIndexOf('-')) : s, c = N(String(x.handle).split('-').pop()), f = N(full); return [full, c.length >= 2 && f.endsWith(c) && f.length - c.length >= 6 ? f.slice(0, -c.length) : '']; },
  The_Double_F: x => { const s = String((x.variants[0] || {}).sku || ''), b = s.split('/')[0], c = (s.match(/_[A-Z0-9]+-([A-Z0-9]+)_/i) || [])[1] || ''; return [c ? b + c : '', b]; } };
async function get(u) { if (NO_FETCH) return { st: 'nofetch', t: '' }; for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, signal: AbortSignal.timeout(40000) }); if (r.status !== 200) return { st: r.status, t: '' }; return { st: 200, t: await r.text() }; } catch { await sleep(5000); } } return { st: 0, t: '' }; }
async function conf() {
  const shops = {}, fx = {}, rates = {}, banned = ['CONVERSE'];
  for (const [k, v] of await read(MASTER, "'設定'!A2:B")) { let m; if ((m = String(k || '').match(/^仕入れ先\s+(.+)$/))) { try { shops[m[1].trim()] = JSON.parse(v); } catch { } } else if ((m = String(k || '').match(/^為替\s+(.+)$/))) { if (num(v) !== null) fx[m[1].trim()] = num(v); } else if (k === '関税率（カテゴリ別）') for (const x of String(v).matchAll(/"r":\s*([\d.]+),\s*"k":\s*"([^"]+)"/g)) rates[x[2]] = Math.max(rates[x[2]] || 0, +x[1]); else if (k === '禁止ブランド') for (const b of String(v || '').split(/[、,\n]/)) if (b.trim()) banned.push(b.trim().toUpperCase()); }
  try { const q = fxNext(JSON.parse((await get('https://open.er-api.com/v6/latest/JPY')).t).rates); if (q) Object.assign(fx, q); } catch { }
  return { shops, fx, rates, banned };
}
async function yomu() {
  if (NO_FETCH) return say('試し（取得なし）：店の商品リストは取りに行かない（PRESENCE_NO_FETCH=1）');
  const { shops, fx, rates, banned } = await conf(), brandId = new Map((await read(OUT, "'ブランド'!A2:B")).map(r => [r[0], Number(r[1])]));
  say('設定にある5店の名前：' + (Object.keys(shops).filter(k => RE5.test(k)).join('・') || 'なし') + '／設定の全店 ' + Object.keys(shops).length);
  { const o = {}; for (const r of await read(MASTER, "'正本'!C2:H")) { const s = RE5.test(r[4] || '') ? String(r[4]) : RE5.test(r[5] || '') ? (String(r[5]).match(/https?:\/\/([^/]+)/) || [])[1] : ''; if (s) { o[s] = o[s] || [0, 0]; o[s][0]++; if (N(r[0])) o[s][1]++; } } say('前の出品の控えにある5店の品［件数, 品番あり］ ' + JSON.stringify(o)); }
  const rows = [], old = new Set(); let n = 0;
  for (const s of ['FARFETCH', 'CETTIRE']) say(`${s}：店が読み取りを断るので読まない`);
  // 前の出品の控え（5店の分で品番がある物）も、合うかだけは照らす
  for (const r of await read(MASTER, "'正本'!C2:H")) { const u = String(r[5] || ''), w = String(r[4] || '') + ' ' + u; if (!RE5.test(w) || N(r[0]).length < 6) continue; const s = '控え:' + (/webster/i.test(w) ? 'THE_WEBSTER' : /franzese/i.test(w) ? 'MICHELE_FRANZESE' : /farfetch/i.test(w) ? 'FARFETCH' : /cettire/i.test(w) ? 'CETTIRE' : 'The_Double_F'); const k = s + N(r[0]); if (old.has(k)) continue; old.add(k); rows.push([n++, s, r[0], r[1] || '', brandId.get(N(r[1])) || 0, 0, '', '', '', '', '', String(r[3] || '').slice(0, 80), u, N(r[0])]); }
  const only = String(process.env.MISE || '').split(/[,\s]+/).filter(Boolean); for (const [s, root] of Object.entries(SHOPS).filter(([k]) => !only.length || only.includes(k))) {
    const c = await get(root + '/cart.js'); let cur = ''; try { cur = JSON.parse(c.t).currency || ''; } catch { } const seen = new Set(), why = {}, bump = k => { why[k] = (why[k] || 0) + 1; }; let pages = 0, st = 0, end = false;
    for (let p = 1; p <= 100 && left() > 6 * 60000; p++) { await sleep(1500); const g = await get(`${root}/products.json?limit=250&page=${p}`); st = g.st; if (st !== 200) break; let P = []; try { P = JSON.parse(g.t).products || []; } catch { break; } pages++; if (!P.length) { end = true; break; }
      for (const x of P) { if (seen.has(x.handle)) continue; seen.add(x.handle); const av = (x.variants || []).filter(v => v.available); if (!av.length) { bump('在庫なし'); continue; }
        const brand = String(x.vendor || '').trim(), ks = [...new Set(keysOf[s](x).map(N).filter(k => k.length >= 6 && /\d/.test(k)))]; if (!ks.length) { bump('品番が取れない'); continue; } if (banned.some(b => brand.toUpperCase().includes(b))) { bump('禁止ブランド'); continue; }
        const bid = brandId.get(N(brand)); if (!bid) { bump('BUYMAにブランド番号が無い'); continue; }
        const tx = [x.title, x.handle.replace(/-/g, ' '), x.product_type, (x.tags || []).filter(t => !/^(IMPORT|netsuite|season|subseason|flow)/i.test(t)).join(' '), String(x.body_html || '').replace(/<[^>]+>/g, ' ').slice(0, 1500)], k1 = classify(x.title, x.handle, tx[2] + ' ' + tx[3], s), kd = k1.duty || (CAT.find(z => z[0].test(tx[0] + ' ' + tx[1] + ' ' + tx[2])) || [])[4] || '服・その他';
        const ct = (tx[4].match(/(?:Vendor Color Code|Color|Colore)\s*:\s*([^•:]{2,30})/i) || [])[1] || (x.tags.find(t => /^COLORE_/i.test(t)) || '').slice(7), col = COLOR.find(z => z[0].test(tx[0])) || COLOR.find(z => z[0].test(ct)), price = Math.max(...av.map(v => +v.price)), sh = shops[s] || shops[s.replace(/_/g, ' ')], cost = sh ? costOf(s, sh, price, cur, kd, fx, rates) : null; bump('照らす');
        rows.push([n++, s, ks[0], brand, bid, col ? col[2] : 0, k1.label || '', kd, price, cur, cost ?? '', String(x.title).slice(0, 80), `${root}/products/${x.handle}`, ks.join(',')]); } }
    say(`${s}：通貨 ${cur}・${pages}ページ・商品 ${seen.size}件・最後まで読めた ${end ? 'はい' : `いいえ（応答 ${st}）`}・送料の設定 ${shops[s] || shops[s.replace(/_/g, ' ')] ? 'あり' : 'なし'} ${JSON.stringify(why)}`);
  }
  await replaceAll(OUT, '5店の品', H, rows); // 5店の照合はMuseの担当（12/16）。足りない材料だけを渡す。原価は入れない
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, col = new Map(COLOR.map(z => [z[2], z[1]])); fs.writeFileSync('gomise.csv', '\ufeff' + ['店,ブランド,品番,照らす品番,色,色番号,価格,通貨,ブランド番号,種類,商品名,URL', ...rows.map(r => [r[1], r[3], r[2], r[13], col.get(r[5]) || '', r[5] || '', r[8], r[9], r[4] || '', r[6], r[11], r[12]].map(q).join(','))].join('\n')); say(`書いた ${rows.length}行`);
}
async function nedan() {
  if (NO_FETCH) return say('試し（取得なし）：他店の値段は取りに行かない（PRESENCE_NO_FETCH=1）');
  const rows = new Map((await read(OUT, "'5店の品'!A2:N")).map(r => [String(r[0]), r])), hit = fs.readFileSync('gomise-hit.txt', 'utf8').trim().split('\n').map(l => l.split('\t')).filter(h => rows.has(h[0])), HM = ['番号', '店', '品番', 'ブランド', '色まで合う', 'カタログ番号', '他店の数', '他店最安', '値段', '原価', '利益', '判定', 'URL', '時刻'];
  const { shops, fx, rates } = await conf(), done = new Set((await read(OUT, "'5店の照合'!A2:A").catch(() => [])).map(r => String(r[0]))), set = { min: 1000, maxRate: 0.4 }; let buf = [], n = 0, why = '回り切った';
  for (const [i, color, cid] of hit) { if (done.has(i)) continue; const r = rows.get(i); if (String(r[1]).startsWith('控え')) continue; if (left() < 2 * 60000) { why = '時間切れ（もう一度動かすと続きから）'; break; }
    let s = 0, b = ''; try { const q = await fetch(`https://www.buyma.com/r/${encodeURIComponent(r[2])}/`, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); s = q.status; b = s === 200 ? await q.text() : ''; } catch { } if (s === 403 || s === 429) { why = `BUYMAが${s}を返したので止めた`; break; } await sleep(2500); if (s !== 200 && s !== 404) continue;
    const m = s === 200 ? buymaSearch(b, r[2], r[3]) : { min: 0, cnt: 0 }, cost = num(r[10]), j = cost === null ? { no: '送料の設定が無く原価が出せない' } : judge(cost, { min: num(m.min) || 0, cnt: m.cnt }, set, 1.2);
    buf.push([i, r[1], r[2], r[3], color === '1' ? 'はい' : 'いいえ', cid, m.cnt, m.min || '', j.price || '', cost ?? '', j.profit ?? '', j.no || (m.cnt ? '最安で利益1,000円超' : '他店なしで利益1,000円超'), r[12], jst()]); n++; if (buf.length >= 40) { await append(OUT, '5店の照合', HM, buf); buf = []; } }
  if (buf.length) await append(OUT, '5店の照合', HM, buf); const A = await read(OUT, "'5店の照合'!A2:N"), c = {}; for (const r of A) { const k = r[1] + '｜色' + (r[4] === 'はい' ? '一致' : '不明か違う') + '｜' + r[11]; c[k] = (c[k] || 0) + 1; } say(`この回 ${n}件・${why}・合計 ${A.length}件／対象 ${hit.filter(h => !String(rows.get(h[0])[1]).startsWith('控え')).length}件`); for (const k of Object.keys(c).sort()) say(`${k}：${c[k]}件`);
}
(MODE === 'nedan' ? nedan() : yomu()).catch(e => { say('止まりました：' + String(e && e.stack || e).slice(0, 400)); process.exit(1); });
