// 新しい店の候補を1回だけ試す（手で動かす時だけ）。robots.txt と 商品リスト1ページだけ。断られたらその店は終わり
const S = `CHIRULLI https://www.chirulli.com
Palazzo_Belli https://www.palazzobelli.com
PozziLei https://www.pozzilei.it
SAVANNAHS https://www.savannahs.com
Al_Duca_d_Aosta https://www.alducadaosta.com
TESSABIT https://www.tessabit.com
SUGAR https://www.sugar.it`.split('\n').map(x => x.split(' ')), w = ms => new Promise(r => setTimeout(r, ms));
const H = { 'User-Agent': 'KyogoFetcher/1.0 (page check program)' };
for (const [n, u] of S) {
  try {
    const rb = await fetch(u + '/robots.txt', { headers: H, signal: AbortSignal.timeout(20000) }), rt = await rb.text();
    const star = (rt.split(/user-agent:/i).find(x => x.trim().startsWith('*')) || '').split('\n').filter(x => /^\s*disallow:/i.test(x)).map(x => x.trim());
    console.log('##', n, u, '→', rb.url, 'robots', rb.status, '全部禁止', star.some(x => /^disallow:\s*\/\s*$/i.test(x)), '商品リスト禁止', star.some(x => /products\.json/i.test(x)));
    if (rb.status === 403 || rb.status === 429 || star.some(x => /^disallow:\s*\/\s*$/i.test(x) || /products\.json/i.test(x))) { console.log('  読まない'); continue; }
    await w(2500);
    const r = await fetch(new URL('/products.json?limit=250', rb.url), { headers: H, signal: AbortSignal.timeout(30000) }), t = await r.text();
    let j; try { j = JSON.parse(t); } catch { console.log('  商品リスト', r.status, '読める形ではない', t.slice(0, 80).replace(/\s+/g, ' ')); continue; }
    const P = j.products || [], c = {}; P.forEach(p => c[p.vendor] = (c[p.vendor] || 0) + 1);
    console.log('  商品リスト', r.status, '件数', P.length, '在庫あり', P.filter(p => p.variants.some(v => v.available)).length, 'ブランド', Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x.join(':')).join(' '));
    P.slice(0, 3).forEach(p => console.log('   ', p.title, '|', p.variants[0]?.sku, '|', p.variants[0]?.price, '|', p.variants[0]?.compare_at_price, '|', p.published_at?.slice(0, 10)));
  } catch (e) { console.log('##', n, u, '読めない', e.cause?.code || e.name); }
  await w(2500);
}
