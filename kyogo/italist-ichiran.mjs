// italistのブランド別の商品リストから、一覧の品番の住所・在庫・写真を出す（手で動かす時だけ）。2秒に1件。403・429で終わり
import { readFileSync } from 'node:fs';
const N = s => String(s ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''), w = ms => new Promise(r => setTimeout(r, ms));
const M = new Map(readFileSync('kyogo/ichiran-sagasu.csv', 'utf8').split('\n').slice(1).filter(l => l.startsWith('italist,')).map(l => l.split(',')[1]).map(q => [N(q), q])), seen = new Set();
out: for (const c of ['saint-laurent', 'jil-sander', 'emporio-armani']) { let tot = 0, pg = 1, end = '最後まで';
  for (; pg <= 60; pg++) { const r = await fetch(`https://italist.com/collections/${c}/products.json?limit=250&page=${pg}`, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)' }, signal: AbortSignal.timeout(60000) }).catch(e => ({ status: e.name }));
    if (r.status === 403 || r.status === 429) { console.log('##断られた', r.status, c, pg); break out; } if (r.status !== 200) { end = '応答 ' + r.status; break; }
    const P = (await r.json()).products || []; if (!P.length) break; tot += P.length;
    for (const p of P) { const all = N([p.handle, p.title, ...(p.tags || []), p.body_html].join(' ')) + '|' + p.variants.map(v => N(v.sku)).join('|'); for (const [k, q] of M) if (!seen.has(k) && all.includes(k)) { seen.add(k); console.log('##' + JSON.stringify({ q, h: p.handle, t: p.title, v: p.vendor, p: p.variants[0].price, ok: p.variants.filter(x => x.available).map(x => x.title) })); } }
    await w(2000); } console.log('##END', c, '頁', pg, '商品', tot, end); }
console.log('##見つけた', seen.size, '/', M.size);
