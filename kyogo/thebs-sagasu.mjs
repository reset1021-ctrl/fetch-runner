// THEBSのブランド別の一覧から、候補と値段が同じ商品だけ開き、品番が合う物の住所と在庫を出す（2027-01-02）。一覧はドライブから読む。11秒に1件。403・429・確認画面が出たら終わり。検索ページは使わない。値段は記録に出さない
import { google } from 'googleapis';
import { thebsListing, thebsProduct } from '../incremental-parsers.mjs';
const d = google.drive({ version: 'v3', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] }) });
const t = (await d.files.get({ fileId: process.env.FILE, alt: 'media' }, { responseType: 'text' })).data, N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const T = String(t).replace(/^\ufeff/, '').split(/\r?\n/).slice(1).filter(Boolean).map(l => { const [s, b, g, p] = l.split(','); return { s, b: b.split('|'), g: g.split('|'), p: +p }; }), c = {}; let n = 0;
const get = async u => { await new Promise(r => setTimeout(r, 11000)); n++; const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', Accept: '*/*', 'Accept-Language': '*' }, signal: AbortSignal.timeout(40000) }).catch(e => ({ status: e.name })), h = r.text ? await r.text() : '';
  if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery|cf-challenge/i.test(h.slice(0, 5000))) { console.log('店に断られた', r.status); matome(); process.exit(0); } return { st: r.status, h, url: r.url }; };
const matome = () => { for (const x of T) { const m = x.r || '見つからない'; c[m] = (c[m] || 0) + 1; if (!x.r) console.log('結果', x.s, m); } console.log('まとめ', JSON.stringify(c), '読んだ', n); };
const G = {}; for (const x of T) for (const g of x.g) for (const b of x.b) (G[g + '/' + b] ||= []).push(x);
// 値引きが変わった物も拾う：元の値段に決まった割引（5%きざみ）を掛けて前の値段になる物だけ開く（2027-01-02 19:40）
const au = (p, i) => Math.abs(p - i.price) < 1 || Math.abs(p - i.listPrice) < 1 || (i.listPrice > p && [...Array(15)].some((_, k) => Math.abs(i.listPrice * (95 - k * 5) / 100 - p) < 0.7));
const seen = new Set();
for (const [k, L] of Object.entries(G)) for (let p = 1, tot = 1, pre = ''; (p - 1) * 72 < tot && L.some(x => !x.r); p++) {
  const r = await get(`https://www.thebs.com/it/${k}${p > 1 ? `/page/${p}` : ''}`), x = r.st === 200 ? thebsListing(r.h) : { total: 0, items: [] }; tot = x.total || x.items.length;
  const key = x.items.map(i => i.id).join(); if (x.total > 5000) { console.log('ブランドの頁が無い（全商品の一覧に移された）', k, x.total); break; } // 2027-01-02 22:40 存在しないブランド名だと全5万件の一覧が返り、3時間むだに回ったため
  console.log('一覧', k, p, r.st, '全部', x.total, 'この頁', x.items.length, (x.items[0] || {}).brand || ''); if (!x.items.length || key === pre) break; pre = key;
  for (const i of x.items) { const w = L.filter(y => !y.r && au(y.p, i)); if (!w.length || !i.url || seen.has(i.url)) continue; seen.add(i.url);
    const q = await get(i.url), o = q.st === 200 && thebsProduct(q.h, i.url); if (!o) continue;
    const y = T.find(z => !z.r && N(z.s) === N(o.sku)); if (!y) continue;
    y.r = o.avail === 'InStock' ? '買える' : '売り切れ'; console.log('結果', y.s, y.r, Math.abs(o.price - y.p) < 1 ? '値段は同じ' : `値段が変わった ${Math.round(o.price / y.p * 100)}%`, `${o.name}｜${o.color}｜${o.sizes.filter(s => s.ok).map(s => s.s).join('/')}`, i.url); } }
matome();
