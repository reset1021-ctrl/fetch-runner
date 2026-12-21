// 仕入れ先の取得テスト：店ごとに代表URL最大3件（入口・商品リスト・商品ページ）。
// 1つの店に集中させないよう、全店の1件目→全店の2件目→全店の3件目の順に、1件ずつ間をあけて回る。
// 403・429 でも回避はしない（その店は不可として記録）。記録には店名・応答の番号・件数だけを出す。
const SHOPS = [
  ["REVOLVE", "https://jp.revolve.com"],
  ["THE_WEBSTER", "https://thewebster.com"],
  ["FORWARD", "https://www.fwrd.com"],
  ["NORDSTROM", "https://shop.nordstrom.com"],
  ["italist", "https://www.italist.com"],
  ["shopbop", "https://www.shopbop.com"],
  ["LN-CC", "https://www.ln-cc.com"],
  ["MR_PORTER", "https://www.mrporter.com"],
  ["SELFRIDGES", "https://www.selfridges.com"],
  ["YOOX", "https://www.yoox.com"],
  ["ANTONIOLI", "https://antonioli.eu"],
  ["LUISAVIAROMA", "https://www.luisaviaroma.com"],
  ["La_Volpe_Rossa", "https://www.lavolperossa.it"],
  ["TESSABIT", "https://www.tessabit.com"],
  ["THEBS", "https://www.thebs.com"],
  ["SSENSE", "https://www.ssense.com"],
  ["MYTHERESA", "https://www.mytheresa.com"],
  ["24S", "https://www.24s.com"],
  ["VITKAC", "https://www.vitkac.com"],
  ["NET-A-PORTER", "https://www.net-a-porter.com"],
  ["SAVANNAHS", "https://savannahs.com"],
  ["G_and_B", "https://gebnegozionline.com"],
  ["BIFFI", "https://www.biffi.com"],
  ["Feuille_Shop", "https://www.feuilleshop.com"],
  ["GIGLIO", "https://www.giglio.com"],
  ["ANTHROPOLOGIE", "https://www.anthropologie.com"],
  ["MODA_OPERANDI", "https://www.modaoperandi.com"],
  ["HOUSE_OF_FRASER", "https://www.houseoffraser.co.uk"],
  ["ASOS", "https://www.asos.com"],
  ["END", "https://www.endclothing.com"],
  ["FLANNELS", "https://www.flannels.com"],
  ["JULIAN", "https://www.julian-fashion.com"],
  ["Le_Lunetier_Milano", "https://lelunetiermilano.com"],
  ["Maltempi", "https://www.maltempisrl.com"],
  ["PozziLei", "https://www.pozzilei.it"],
  ["SLAMJAM", "https://jp.slamjam.com"],
  ["SUGAR", "https://www.sugar.it"],
  ["WISE_BOUTIQUE", "https://www.wiseboutique.com"],
  ["le_Noir", "https://www.lenoirboutique.com"],
  ["nugnes1920", "https://nugnes1920.com"],
  ["AI_Duca_d_Aosta", "https://www.alducadaosta.com"],
  ["CHIRULLI", "https://chirullishop.com"],
  ["MICHELE_FRANZESE", "https://www.michelefranzesemoda.com"],
  ["Palazzo_Belli", "https://palazzobelli.it"],
  ["SNS", "https://www.sneakersnstuff.com"],
  ["LE_LABO_STORE", "https://lelabostore.com"],
  ["BRUNA_ROSSO", "https://www.brunarosso.com"],
  ["IRINA_KHA", "https://irina-kha.com"],
  ["FARFETCH", "https://www.farfetch.com"],
  ["CETTIRE", "https://www.cettire.com"],
  ["colognese", "https://www.colognese.com"],
  ["Esquire_Clothing", "https://esquireclothing.com"],
  ["World_Class_Fashion", "https://worldclassfashion.com"],
  ["Ask_Me_Wear", "https://askmewear.com"],
  ["Runway_Catalog", "https://www.runwaycatalog.com"],
  ["MONTI", "https://www.montiboutique.com"],
  ["Inzerillo", "https://www.inzerillo.it"],
  ["SIEBENTASCHEN", "https://siebentaschen.com"],
  ["The_Double_F", "https://www.thedoublef.com"],
  ["SVRN", "https://www.svrn.com"],
  ["SneakerDistrict", "https://www.sneakerdistrict.com"]
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const GAP = 1200;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url) {
  // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・no-fetch.mjs と同じ決まり）
  if (process.env.PRESENCE_NO_FETCH === '1') return { st: 'nofetch', body: '', fin: url };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    return { st: r.status, body: r.status === 200 ? (await r.text()).slice(0, 3e6) : '', fin: r.url };
  } catch (e) { return { st: e.name === 'TimeoutError' ? 'timeout' : 'err', body: '' }; }
}
const hasPrice = h => /application\/ld\+json[\s\S]{0,20000}?"price"\s*:/.test(h) || /itemprop=["']price["']/.test(h) || /(product|og):price:amount/.test(h);
const R = {};
for (const [s] of SHOPS) R[s] = { u: [] };
// 1件目：入口
for (const [s, root] of SHOPS) {
  const g = await get(root + '/');
  const links = [...new Set([...g.body.matchAll(/href=["']([^"'#?]+)["']/g)].map(m => m[1])
    .filter(h => /\/(products?|p|item|dp|prd|shop)\/[^\/]+|-\d{5,}\.html|\/\d{6,}/.test(h) && !/\.(css|js|png|jpg|svg)$/.test(h)))];
  R[s].u.push({ what: '入口', st: g.st, links: links.length });
  R[s].links = links.map(h => h.startsWith('http') ? h : new URL(h, root).href);
  await sleep(GAP);
}
// 2件目：商品リスト（Shopify の products.json）
for (const [s, root] of SHOPS) {
  const g = await get(root + '/products.json?limit=250');
  let n = null, first = null;
  try { const j = JSON.parse(g.body); n = (j.products || []).length; first = j.products && j.products[0] && j.products[0].handle; } catch {}
  R[s].u.push({ what: '商品リスト', st: g.st, n });
  if (first) R[s].prod = root + '/products/' + first;
  await sleep(GAP);
}
// 3件目：商品ページ（Shopifyなら1件目の商品、ちがえば入口で見つけた商品らしいリンク）
for (const [s] of SHOPS) {
  const url = R[s].prod || R[s].links[0];
  if (!url) { R[s].u.push({ what: '商品ページ', st: '候補なし' }); continue; }
  const g = await get(url);
  R[s].u.push({ what: '商品ページ', st: g.st, price: g.st === 200 ? hasPrice(g.body) : false });
  await sleep(GAP);
}
const out = SHOPS.map(([s]) => {
  const [a, b, c] = R[s].u;
  const ok = (b.n > 0) || c.price;
  return [s, a.st, a.links, b.st, b.n == null ? '-' : b.n, c.st, c.price ? '読めた' : '読めない', ok ? '可' : '不可'].join('\t');
});
console.log('店\t入口の番号\t商品らしいリンク数\t商品リストの番号\t商品数\t商品ページの番号\t値段\t判定');
console.log('RESULT_START\n' + out.join('\n') + '\nRESULT_END');
