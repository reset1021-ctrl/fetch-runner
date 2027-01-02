// kyogo/thebs.mjs — THEBSの商品ページで在庫とサイズを見る。11秒に1件（店の決まりは10秒）。403・429・確認画面が出たらそこで終わり
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { thebsProduct } from '../incremental-parsers.mjs';
const rows = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map(l => l.split(',')), out = [];
mkdirSync('out', { recursive: true });
for (const [shop, sku, url] of rows) {
  const o = { shop, sku, url, at: new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ') }; let end = false;
  try { const r = await fetch(url, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', Accept: '*/*', 'Accept-Language': '*' }, signal: AbortSignal.timeout(40000) }), t = await r.text(); o.status = r.status; o.last = r.url;
    if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery|cf-challenge/i.test(t.slice(0, 5000))) { o.memo = '店に断られた'; end = true; }
    else if (r.status === 404 || r.status === 410) o.memo = 'ページが無い';
    else { const p = thebsProduct(t, url); if (!p) o.memo = '商品として読めない'; else Object.assign(o, { memo: 'ok', got: p.sku, price: p.price, currency: p.currency, avail: p.avail, name: p.name, color: p.color, category: p.category, images: p.images, sizes: p.sizes.map(s => ({ s: s.s, ok: s.ok })) }); }
  } catch (e) { o.memo = String(e.message).slice(0, 80); }
  out.push(o); writeFileSync('out/zaiko.json', JSON.stringify(out)); console.log(sku, o.memo, o.avail || ''); if (end) break; await new Promise(r => setTimeout(r, 11000));
}
