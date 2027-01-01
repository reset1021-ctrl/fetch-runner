// THEBSのブランド別の一覧ページから、商品の住所を出す（手で動かす時だけ）。11秒に1件（店の決まりは10秒）。403・429・確認画面が出たらそこで終わり。検索ページは使わない
import { thebsListing } from '../incremental-parsers.mjs';
const B = { donna: ['barbour', 'stella-mccartney', 'love-moschino', 'mexicana', 'marc-jacobs', 'pinko', 'zanellato', 'adidas-by-stella-mccartney', 'vivienne-westwood', 'anine-bing', 'rick-owens'], uomo: ['palm-angels', 'colmar', 'sunflower', 'kenzo', 'incotex', 'casablanca'] }, w = ms => new Promise(r => setTimeout(r, ms));
out: for (const [g, L] of Object.entries(B)) for (const b of L) for (let p = 1, tot = 1; p <= 5 && (p - 1) * 72 < tot; p++) {
  const u = `https://www.thebs.com/it/${g}/${b}${p > 1 ? `/page/${p}` : ''}`;
  const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)' }, signal: AbortSignal.timeout(40000) }).catch(e => ({ status: e.name })), t = r.text ? await r.text() : '';
  if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery|cf-challenge/i.test(t.slice(0, 5000))) { console.log('##断られた', r.status, u); break out; }
  const x = r.status === 200 ? thebsListing(t) : { total: 0, items: [] }; tot = x.total || x.items.length; console.log('##P', g, b, p, r.status, '全部', x.total, 'この頁', x.items.length);
  for (const i of x.items) console.log('##' + JSON.stringify([g, b, i.url, i.brand, i.name, i.price, i.sku]));
  await w(11000);
}
