// THEBS / LN-CC の一覧・商品ページ抽出器（2026-12-10）。
// 取得はしない。HTML文字列を受け取り、台帳の共通形の商品オブジェクトを返すだけ。
// 実物標本（fixtures/ の4枚。一覧1枚＋商品1枚×2店、2026-12-10取得・全部200）で確認済みの構造だけを使う。
//
// 共通形: { id, url, brand, name, codeFull, searchKey, sku, color, category, gender,
//           images:[URL], sizes:[{s,ok,sku,p}], price, listPrice, currency, avail, aux, memo }
//   id        = 店内コード（LN-CC productId。末尾 _F まで保持 / THEBS node_id）
//   avail     = 'InStock' | 'OutOfStock' | ''（分からない時は空。推測で埋めない）
//   sizes.ok  = 1 買える / 0 買えない
import { lnccCode } from './lncc-code.mjs';

const unesc = s => String(s ?? '')
  .replace(/&nbsp;?/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim();
const num = x => { const n = Number(String(x ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : ''; };
const uniq = xs => [...new Set(xs.filter(Boolean))];

// JSON-LD を全部読む（壊れた塊は捨てる）。@graph は平らにする
export function ldAll(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let d; try { d = JSON.parse(m[1]); } catch { continue; }
    for (const x of Array.isArray(d) ? d : [d]) {
      if (x && Array.isArray(x['@graph'])) out.push(...x['@graph']); else if (x) out.push(x);
    }
  }
  return out;
}

// ================= LN-CC =================
// 一覧も商品も <script id="mobify-data" type="application/json"> の中に全部ある（実物確認）。
// 一覧の hits は __packed 形で、共通値は defaults に寄せてある。ブランドまで defaults に
// 入る回がある（標本: defaults.c_brand='Balenciaga' で、行に c_brand が無い商品がそれ）ので、
// defaults を当てずに読むとブランド・注文可否・通貨が静かに欠ける。必ず { ...defaults, ...row }。
function mobify(html) {
  const m = String(html).match(/<script id="mobify-data" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
function walkFind(node, pred, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return null;
  if (!Array.isArray(node) && pred(node)) return node;
  for (const v of Array.isArray(node) ? node : Object.values(node)) {
    const r = walkFind(v, pred, depth + 1); if (r) return r;
  }
  return null;
}
const lnccImages = groups => uniq((groups || []).flatMap(g => (g.images || [])
  .map(i => (typeof i === 'string' ? i : i.disBaseLink || i.link || i.url || '')))).slice(0, 16);
// priceRanges: 09GB = 定価、09SalesGB = セール価格（無い品はセールでない）
function lnccPrices(x) {
  const pb = Object.fromEntries((x.priceRanges || []).map(r => [r.pricebook, r.minPrice]));
  const price = num(x.price) || num(pb['09SalesGB']) || num(pb['09GB']);
  return { price, listPrice: num(pb['09GB']) || price, sale: pb['09SalesGB'] != null };
}
const lnccUrl = u => String(u || '').replace('https://www.ln-cc.com/en/', 'https://www.ln-cc.com/en-gb/');

// 一覧1枚（24件）。戻り { total, offset, limit, items }。読めなければ items=[]（呼び側が止める）
export function lnccListing(html) {
  const d = mobify(html); if (!d) return { total: 0, offset: 0, limit: 24, items: [] };
  const page = walkFind(d, n => n.hits && (Array.isArray(n.hits.rows) || Array.isArray(n.hits)) && n.total != null);
  if (!page) return { total: 0, offset: 0, limit: 24, items: [] };
  const rows = Array.isArray(page.hits) ? page.hits : page.hits.rows || [];
  const defs = (page.hits && page.hits.defaults) || {};
  // タイルの href（en-gb）が正。JSONの c_url は /en/ 版なので、href が無い時だけ書き換えて使う
  const href = {};
  for (const m of String(html).matchAll(/href="(\/en-gb\/[^"]*?-([A-Za-z]{3}\d{7}[A-Za-z]{3}(?:_[A-Za-z])?)\.html)"/g))
    if (!href[m[2]]) href[m[2]] = 'https://www.ln-cc.com' + m[1];
  const items = [];
  for (const raw of rows) {
    const r = { ...defs, ...raw };
    if (!r.productId) continue;
    const rp = r.representedProduct || {}; const p = lnccPrices(r);
    items.push({
      id: String(r.productId), url: href[r.productId] || lnccUrl(r.c_url),
      brand: r.c_brand || '', name: r.productName || '', codeFull: '', searchKey: '', sku: '',
      color: rp.c_colorDescription || '', category: r.c_primaryCategory || rp.c_categoryId || '',
      gender: '', images: lnccImages(r.imageGroups), sizes: [],
      price: p.price, listPrice: p.listPrice, currency: r.currency || 'GBP',
      // 一覧の orderable が正（JSON-LD の InStock は売り切れでも付くので使わない）
      avail: r.orderable === true ? 'InStock' : r.orderable === false ? 'OutOfStock' : '',
      aux: rp.id || '', memo: p.sale ? 'セール' : '',
    });
  }
  return { total: Number(page.total) || 0, offset: Number(page.offset) || 0, limit: Number(page.limit) || 24, items };
}

// 商品ページ1回で全部。品番は既存の lnccCode()（本文Code。100件標本で確認済み）を正とし、
// 拾えなかった時だけ隠しJSONの c_extendedMfvc を使う（標本では本文Codeと同値）。
export function lnccProduct(html, url = '') {
  const d = mobify(html);
  const p = d && walkFind(d, n => (n.c_extendedMfvc != null || Array.isArray(n.variants)) && n.id && n.name && n.primaryCategoryId);
  if (!p) return null;
  const c = lnccCode(html, url); const pr = lnccPrices(p);
  const codeFull = c.codeFull || String(p.c_extendedMfvc || '').trim();
  const inv = p.inventory || {};
  return {
    id: String(p.id), url: url || lnccUrl(p.slugUrl),
    brand: p.brand || p.c_brand || '', name: p.name || '',
    codeFull, searchKey: c.searchKey || (codeFull.split(' ')[0] || ''), sku: '',
    color: p.c_colorDescription || '', category: p.primaryCategoryId || p.c_categoryId || '',
    gender: p.c_gender || '', images: lnccImages(p.imageGroups),
    sizes: (p.variants || []).map(v => ({
      s: (v.variationValues && v.variationValues.size) || '', ok: v.orderable ? 1 : 0,
      sku: String(v.productId || ''), p: num(v.price),
    })).filter(x => x.s),
    price: pr.price, listPrice: pr.listPrice, currency: p.currency || 'GBP',
    avail: inv.orderable === true ? 'InStock' : inv.orderable === false ? 'OutOfStock' : '',
    aux: (p.master && p.master.masterId) || '',
    // 配送グループ（NOT_JP は日本へ送れない）と全体在庫数はメモに残す。候補判定が読む
    memo: [p.c_availableForCustomerGroupA ? '配送=' + p.c_availableForCustomerGroupA : '',
      inv.ats != null ? 'ats=' + inv.ats : '', pr.sale ? 'セール' : '',
      p.c_season ? 'season=' + String(p.c_season).replace(/\s+/g, '_') : ''].filter(Boolean).join(' '),
  };
}

// ================= THEBS =================
// 一覧は dataLayer の productImpression（72件全部・値段と定価つき）が正。
// タイルから URL と画像2枚、JSON-LD ItemList から総件数と先頭10件の品番を足す。
// 在庫の項目は一覧に無い。「一覧に居る」は呼び側で InStock として扱い、商品ページで正す。
export function thebsListing(html) {
  const h = String(html);
  const total = Number((h.match(/"numberOfItems"\s*:\s*"?(\d+)/) || [])[1] || 0);
  const gender = (h.match(/'eventName':\s*'productImpression',\s*'gender':\s*'([^']+)'/) || [])[1] || '';
  // タイル: <div id="node-clothing-839254"> … 次のタイルまで
  const tiles = {};
  const parts = h.split(/<div id="node-[a-z-]*?(\d{4,})"/);
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const id = parts[i], seg = parts[i + 1].slice(0, 2500);
    tiles[id] = {
      url: (seg.match(/href="(https:\/\/www\.thebs\.com\/it\/[^"]+)"/) || [])[1] || '',
      images: uniq([(seg.match(/data-src="([^"]+)"/) || [])[1], (seg.match(/data-second-src="([^"]+)"/) || [])[1]]),
    };
  }
  // JSON-LD ItemList の先頭10件だけ品番がある（URL末尾の node_id で対応付ける。並び順では当てない）
  const skus = {};
  for (const x of ldAll(h)) {
    const list = x.mainEntity && x.mainEntity.itemListElement;
    for (const it of Array.isArray(list) ? list : []) {
      const id = (String(it.url || '').match(/-(\d{4,})$/) || [])[1];
      if (id && it.sku) skus[id] = String(it.sku);
    }
  }
  const items = [];
  // impressions は1件ずつ同じ並びの単引用符オブジェクト。名前に ' が入る品で名前だけ
  // 途切れても、id 以降は次の '{' から読み直せるよう、id を軸に1件ずつ切る
  const seg = (h.match(/'impressions':\s*\[([\s\S]*?)\]\s*\}/) || [])[1] || '';
  for (const chunk of seg.split(/\},\s*\{/)) {
    const f = k => (chunk.match(new RegExp(`'${k}':\\s*'([^']*)'`)) || [])[1] ?? '';
    const id = f('id'); if (!/^\d{4,}$/.test(id)) continue;
    const t = tiles[id] || {};
    items.push({
      id, url: t.url || '', brand: unesc(f('brand')),
      name: unesc(f('name').replace(/^"|"$/g, '')),
      codeFull: '', searchKey: '', sku: skus[id] || '', color: '',
      category: unesc(f('category')), gender, images: t.images || [], sizes: [],
      price: num(f('price')), listPrice: num(f('full_price')) || num(f('price')),
      currency: 'EUR', avail: '', aux: f('article_id'), memo: '',
    });
  }
  return { total, offset: 0, limit: 72, items };
}

// 商品ページ1回で全部。サイズは選択肢（label.size-element）＝買えるサイズだけが並ぶ作り
// （売り切れサイズが消えるか無効表示で残るかは標本1件では未実証。選択肢にある物だけを
//  買えると読むので、どちらでも安全側。disabled 付きは買えないとして残す）。
export function thebsProduct(html, url = '') {
  const h = String(html); const lds = ldAll(h);
  const p = lds.find(x => x['@type'] === 'Product');
  if (!p) return null;
  const id = (h.match(/name="node_id" value="(\d+)"/) || [])[1]
    || (String(url || p.url || '').match(/-(\d{4,})$/) || [])[1] || '';
  if (!id) return null;
  const of = Array.isArray(p.offers) ? p.offers[0] || {} : p.offers || {};
  const crumbs = (lds.find(x => x['@type'] === 'BreadcrumbList') || {}).itemListElement || [];
  const names = crumbs.map(c => c.name).filter(Boolean);
  const sizes = [];
  for (const m of h.matchAll(/<label class="size-element([^"]*)"([^>]*)>([\s\S]*?)<\/label>/g)) {
    const attrs = m[2], inner = m[3];
    const sug = (attrs.match(/data-size-suggested="([^"]*)"/) || [])[1] || '';
    const orig = ((attrs.match(/data-size-original="([^"]*)"/) || [])[1] || '').replace(/^-\s*/, '');
    if (!sug && !orig) continue;
    sizes.push({
      s: unesc(orig ? `${sug} / ${orig}` : sug),
      ok: /disabled|esaurit|out-of-stock/i.test(m[1] + attrs + inner.slice(0, 200)) ? 0 : 1,
      sku: (inner.match(/name="article_sku" value="([^"]*)"/) || [])[1] || '',
      p: num(of.price),
      ...(/Ultimo rimasto/i.test(inner) ? { last: 1 } : {}),
    });
  }
  const internal = (h.match(/Internal ID:\s*<\/div>\s*<span[^>]*>(\d+)</) || [])[1] || '';
  const designer = (h.match(/Designer ID:\s*<\/div>\s*<span[^>]*>([^<]+)</) || [])[1] || '';
  const full = num((h.match(/class="original-price[^"]*">\s*([\d.,]+)\s*€/) || [])[1]?.replace(/,/g, ''));
  return {
    id, url: url || p.url || '',
    brand: (p.brand && p.brand.name) || '', name: unesc(p.name),
    codeFull: '', searchKey: '', sku: String(p.sku || p.mpn || designer || '').trim(),
    color: p.color || '', category: names.slice(2).join(' > ') || names[names.length - 1] || '',
    gender: names[0] || '', images: uniq(Array.isArray(p.image) ? p.image : [p.image]).slice(0, 16),
    sizes, price: num(of.price), listPrice: full || num(of.price),
    currency: of.priceCurrency || 'EUR',
    avail: /InStock/.test(of.availability || '') ? 'InStock' : /OutOfStock|SoldOut/.test(of.availability || '') ? 'OutOfStock' : '',
    aux: internal, memo: '',
  };
}
