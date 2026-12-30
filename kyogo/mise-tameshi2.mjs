// 読めた店2つの、品番の入り場所・規約の自動取得の文・通貨を1回だけ見る
const w = ms => new Promise(r => setTimeout(r, ms)), H = { 'User-Agent': 'KyogoFetcher/1.0 (page check program)' };
const g = async u => { await w(2500); const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30000) }); return [r.status, await r.text(), r.url]; };
for (const u of ['https://www.alducadaosta.com', 'https://savannahs.com']) {
  console.log('##', u);
  try {
    const [s, t] = await g(u + '/products.json?limit=4&page=2'); const P = JSON.parse(t).products;
    for (const p of P) console.log(' -', JSON.stringify({ t: p.title, h: p.handle, v: p.vendor, ty: p.product_type, tags: p.tags, sku: p.variants.slice(0, 2).map(v => [v.sku, v.title, v.price, v.compare_at_price]), b: (p.body_html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 350), img: p.images.length }).slice(0, 1100));
    const [ms, m] = await g(u + '/meta.json'); console.log('meta', ms, m.slice(0, 600));
    for (const x of ['/policies/terms-of-service', '/pages/terms-and-conditions', '/policies/shipping-policy']) {
      const [ps, pt, pu] = await g(u + x); const tx = pt.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const hit = [...tx.matchAll(/(robot|spider|scrap|crawl|automated|resale|resell|rivend|automatic|commercial (use|purpose)|professional|Japan|Giappone|customs|VAT)/gi)].slice(0, 14).map(k => tx.slice(Math.max(0, k.index - 90), k.index + 130));
      console.log('頁', x, ps, pu); hit.forEach(h => console.log('    …', h));
    }
  } catch (e) { console.log('読めない', e.message); }
}
