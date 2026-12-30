// 店の商品リストを頭から読み、一覧の品番の在庫・値段・住所を出す（店の検索で見つからない物用。手で動かす時だけ）。1店1本、2秒に1回。403・429で終わり
import { readFileSync } from 'node:fs';
const N = s => String(s ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''), w = ms => new Promise(r => setTimeout(r, ms));
const U = JSON.parse(readFileSync('shops.json')).shopify, by = {};
for (const l of readFileSync('kyogo/ichiran-sagasu.csv', 'utf8').split('\n').slice(1).filter(Boolean)) { const [s, q] = l.split(','); (by[s] ??= new Map()).set(N(q), q); }
await Promise.all(Object.entries(by).map(async ([s, M]) => {
  const seen = new Set(); let pg = 0, tot = 0, end = '';
  for (pg = 1; pg <= 200; pg++) {
    const r = await fetch(`${U[s]}/products.json?limit=250&page=${pg}`, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)' }, signal: AbortSignal.timeout(60000) }).catch(e => ({ status: e.name }));
    if (r.status !== 200) { end = '応答 ' + r.status; break; }
    const P = (await r.json()).products; if (!P.length) { end = '最後まで'; break; } tot += P.length;
    for (const p of P) {
      const T = new Set(); for (const v of p.variants) { const k = N(v.sku); T.add(k); }
      const all = N([p.handle, p.title, ...(p.tags || []), p.body_html].join(' ')) + '|' + [...T].join('|');
      for (const [k, q] of M) if (!seen.has(k) && all.includes(k)) { seen.add(k);
        console.log('##' + JSON.stringify({ s, q, h: p.handle, t: p.title, v: p.vendor, p: p.variants[0].price, c: p.variants[0].compare_at_price, ok: p.variants.filter(v => v.available).map(v => v.title), all: p.variants.length, img: p.images.length })); }
    }
    await w(2000);
  }
  console.log('##END', s, '頁', pg, '商品', tot, '見つけた', seen.size, '/', M.size, end);
}));
