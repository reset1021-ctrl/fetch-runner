// kyogo/zaiko.mjs — 出品候補の在庫・今の値段・写真・サイズを、店の商品データで確かめる（Shopifyの店だけ）2026-12-23
// 店ごとに1本、2秒に1件。403・429・確認画面が1回でも出たら、その店はそこで終わり（形を替えて続けない）
// 使い方: node kyogo/zaiko.mjs --in 候補.csv(店,品番,店の番号) --out out
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const base = JSON.parse(readFileSync(new URL('../shops.json', import.meta.url))), url = {}; (function f(o) { for (const k in o) if (typeof o[k] === 'string' && /^https/.test(o[k])) url[k] ??= o[k].replace(/\/$/, ''); else if (o[k] && typeof o[k] === 'object') f(o[k]); })(base);
const N = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), UA = 'KyogoFetcher/1.0 (price check program)', sleep = ms => new Promise(r => setTimeout(r, ms));
const rows = readFileSync(a.in, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/).slice(1).filter(Boolean).map(l => l.split(',')), by = {}; for (const r of rows) (by[r[0]] ??= []).push(r);
mkdirSync(a.out, { recursive: true }); const out = [], stop = {};
async function get(shop, u) { const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); const t = await r.text(); if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery/i.test(t.slice(0, 3000))) { stop[shop] = r.status; throw new Error('断られた ' + r.status); } if (!r.ok) throw new Error('応答 ' + r.status); return JSON.parse(t); }
await Promise.all(Object.entries(by).map(async ([shop, L]) => { for (const [, sku, code] of L) {
  if (stop[shop]) { out.push({ shop, sku, memo: '店に断られたため読んでいない' }); continue; }
  const o = { shop, sku, at: new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ') };
  try { if (!url[shop]) throw new Error('店の住所が無い');
    let hit = null; if (/^https:/.test(code || '')) { hit = await get(shop, code + '.js'); await sleep(2000); }   // 3列目が商品ページの住所なら、探さず直接読む
    for (const q of hit ? [] : [code && code.split('-')[0], sku, sku.split(' ')[0]].filter((x, i, z) => x && z.indexOf(x) === i)) {
      const S0 = `${url[shop]}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product`, s = await get(shop, S0 + '&resources[limit]=6&resources[options][fields]=title,variants.sku,tag,product_type,vendor,body').catch(async x => { if (!/応答 422/.test(x.message)) throw x; await sleep(2000); return get(shop, S0); }); await sleep(2000);   // 422＝指定が店に合わない。指定を減らして1回だけ
      const P = s.resources?.results?.products || []; o.n = P.length; for (const p of P) { const j = await get(shop, `${url[shop]}/products/${p.handle}.js`); await sleep(2000); const all = N([j.handle, j.title, j.description, ...(j.tags || []), ...j.variants.flatMap(v => [v.sku, v.barcode])].join('|')); if (all.includes(N(sku)) || (code && all.includes(N(code.split('-')[0])))) { hit = j; break; } }
      if (hit) break; }
    if (!hit) o.memo = '見つからない'; else Object.assign(o, { url: `${url[shop]}/products/${hit.handle}`, title: hit.title, vendor: hit.vendor, type: hit.type, price: hit.price / 100, was: (hit.compare_at_price || 0) / 100, options: hit.options.map(z => z.name || z), sizes: hit.variants.filter(v => v.available).map(v => v.title), zen: hit.variants.map(v => v.title), desc: String(hit.description || '').slice(0, 3000), images: hit.images.slice(0, 6).map(u => (u.startsWith('//') ? 'https:' : '') + u), tags: (hit.tags || []).filter(t => /store|online|final|exclu|colou?r|gender|season/i.test(t)).slice(0, 12), memo: 'ok' });
  } catch (e) { o.memo = String(e.message).slice(0, 80); if (!stop[shop]) await sleep(2000); }
  out.push(o); writeFileSync(a.out + '/zaiko.json', JSON.stringify(out)); } }));
const c = {}; for (const o of out) { const k = o.shop + ' ' + (o.memo === 'ok' ? (o.sizes.length ? '買える' : '売り切れ') : o.memo); c[k] = (c[k] || 0) + 1; } console.log(JSON.stringify({ c, stop }, null, 1));
