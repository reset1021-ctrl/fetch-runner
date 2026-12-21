// 追加テスト：全店テストで「商品を確認できず」だった15店を、サイトマップ（サイトが出している商品ページの一覧）から試す。
// 店ごとに最大4件：①robots.txt ②サイトマップ ③（目次だったら）商品のサイトマップ ④商品ページ。
// 全店の①→全店の②…の順に1.5秒ずつ間をあけて回る。403でも回避しない。記録は店名・応答の番号・件数だけ。
const SHOPS = [
  ['NORDSTROM', 'https://shop.nordstrom.com'], ['shopbop', 'https://www.shopbop.com'], ['LN-CC', 'https://www.ln-cc.com'],
  ['La_Volpe_Rossa', 'https://www.lavolperossa.it'], ['THEBS', 'https://www.thebs.com'], ['MYTHERESA', 'https://www.mytheresa.com'],
  ['GIGLIO', 'https://www.giglio.com'], ['MODA_OPERANDI', 'https://www.modaoperandi.com'], ['ASOS', 'https://www.asos.com'],
  ['PozziLei', 'https://www.pozzilei.it'], ['CHIRULLI', 'https://chirullishop.com'], ['Palazzo_Belli', 'https://palazzobelli.it'],
  ['IRINA_KHA', 'https://irina-kha.com'], ['Inzerillo', 'https://www.inzerillo.it'], ['SneakerDistrict', 'https://www.sneakerdistrict.com'],
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const GAP = 1500;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url) {
  // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・no-fetch.mjs と同じ決まり）
  if (process.env.PRESENCE_NO_FETCH === '1') return { st: 'nofetch', body: '' };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    let body = '';
    if (r.status === 200) {
      if (/\.gz($|\?)/.test(url)) { const { gunzipSync } = await import('node:zlib'); try { body = gunzipSync(Buffer.from(await r.arrayBuffer())).toString(); } catch { body = ''; } }
      else body = (await r.text()).slice(0, 8e6);
    }
    return { st: r.status, body };
  } catch (e) { return { st: e.name === 'TimeoutError' ? '無応答' : '接続失敗', body: '' }; }
}
const locs = x => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
const isProd = u => /product|produc|prodotto|\/p\/|\/prd\/|\/item|-p\d|\d{6,}|\.html$/i.test(u);
const hasPrice = h => /application\/ld\+json[\s\S]{0,40000}?"price"\s*:/.test(h) || /itemprop=["']price["']/.test(h) || /(product|og):price:amount/.test(h) || /"price"\s*:\s*"?\d/.test(h);
const R = {}; for (const [s] of SHOPS) R[s] = {};
for (const [s, root] of SHOPS) {
  const g = await get(root + '/robots.txt');
  R[s].robots = g.st;
  R[s].sm = [...g.body.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]);
  if (!R[s].sm.length) R[s].sm = [root + '/sitemap.xml'];
  await sleep(GAP);
}
for (const [s] of SHOPS) {
  const g = await get(R[s].sm.find(isProd) || R[s].sm[0]);
  R[s].smSt = g.st; const ls = locs(g.body);
  R[s].isIndex = /<sitemapindex/i.test(g.body);
  R[s].children = R[s].isIndex ? ls : [];
  R[s].urls = R[s].isIndex ? [] : ls;
  await sleep(GAP);
}
for (const [s] of SHOPS) {
  if (!R[s].isIndex) continue;
  const c = R[s].children.find(isProd) || R[s].children[0];
  if (!c) continue;
  const g = await get(c); R[s].childSt = g.st; R[s].urls = locs(g.body);
  await sleep(GAP);
}
for (const [s] of SHOPS) {
  const ps = R[s].urls.filter(isProd);
  R[s].nProd = ps.length;
  const u = ps[Math.floor(ps.length / 2)];
  if (!u) { R[s].pageSt = '試せず'; continue; }
  const g = await get(u); R[s].pageSt = g.st; R[s].price = g.st === 200 && hasPrice(g.body);
  await sleep(GAP);
}
console.log('RESULT_START');
for (const [s] of SHOPS) {
  const x = R[s];
  const ok = x.nProd > 0 && x.price;
  console.log([s, x.robots, x.smSt, x.isIndex ? `目次${x.children.length}件→${x.childSt ?? '試せず'}` : '直接', x.nProd, x.pageSt, x.price ? '読めた' : '読めない', ok ? '可' : '不可'].join('\t'));
}
console.log('RESULT_END');
