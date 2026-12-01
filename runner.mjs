// 取得の土台（GitHub Actions）— 「取りに行く手順」だけを置く。データ・鍵はここに置かない。
//
// 流れ
//  1) 受け取り口（Apps Script の Web App）から「取りに行く仕事」をもらう（GET ?op=jobs）
//  2) 店ごとに間をあけて取りに行き、必要な所だけ抜き出す（店どうしは同時に進める）
//  3) 抜き出した結果を受け取り口へ返す（POST op=results）→ シートへの書き込みは Apps Script がする
//  4) 仕事が尽きるか、持ち時間（MAX_MIN 分）になるまで 1)〜3) を繰り返す
//
// 受け取り口は複数持てる（Step 3 と、あとから Step 2 を同じ土台に載せるため）。
//  シークレット RECEIVERS = [{"name":"step3","url":"https://script.google.com/...","token":"..."}, ...]
//  （1つだけなら GAS_URL と RUNNER_TOKEN でもよい）
// 403・429 が出た店は、その回はそれ以上取りに行かない（回避はしない）。
// 記録（ログ）は公開されるので、件数と応答の番号だけを出す。URL・値段・鍵は出さない。

const MAX_MIN = Number(process.env.MAX_MIN || 50);
const BATCH = Number(process.env.BATCH || 60);
const GAP = { 'www.buyma.com': 2500 };
const GAP_DEFAULT = 1500;
const MY_BUYER = '12885206';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const t0 = Date.now();
const left = () => MAX_MIN * 60000 - (Date.now() - t0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function receivers() {
  if (process.env.RECEIVERS) return JSON.parse(process.env.RECEIVERS);
  if (process.env.GAS_URL && process.env.RUNNER_TOKEN) return [{ name: 'step3', url: process.env.GAS_URL, token: process.env.RUNNER_TOKEN }];
  return [];
}

const blocked = {};           // この回で止めた店
const tally = {};             // 種類ごとの件数（ログ用）
const bump = (k, f) => { tally[k] = tally[k] || { ok: 0, ng: 0, st: {} }; tally[k][f.ok ? 'ok' : 'ng']++; tally[k].st[f.st] = (tally[k].st[f.st] || 0) + 1; };

async function get(url, json) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8', Accept: json ? 'application/json' : 'text/html' }, redirect: 'follow' });
  return { st: r.status, body: r.status === 200 ? await r.text() : '' };
}

async function doJob(j) {
  const host = new URL(j.url).host;
  if (blocked[host]) return { id: j.id, err: 'skip' + blocked[host] };
  const { st, body } = await get(j.url, j.kind === 'shopify_page');
  bump(j.kind, { ok: st === 200, st });
  if (st === 403 || st === 429) { blocked[host] = st; return { id: j.id, err: 'st' + st }; }
  if (st !== 200) return { id: j.id, st };
  try {
    if (j.kind === 'buyma_search') return { id: j.id, ...buymaSearch(body, j.code) };
    if (j.kind === 'buyma_item') return { id: j.id, ...buymaItem(body) };
    if (j.kind === 'shopify_page') return { id: j.id, ...shopifyPage(body) };
    if (j.kind === 'html_ld') return { id: j.id, ...htmlLd(body) };
    return { id: j.id, err: 'kind' };
  } catch (e) { return { id: j.id, err: String(e).slice(0, 80) }; }
}

// 店ごとに列を作り、店の中は間をあけて順番に、店どうしは同時に
async function runJobs(jobs) {
  const byHost = {};
  for (const j of jobs) (byHost[new URL(j.url).host] ||= []).push(j);
  const out = [];
  await Promise.all(Object.entries(byHost).map(async ([host, js]) => {
    for (let i = 0; i < js.length; i++) {
      if (i) await sleep(GAP[host] || GAP_DEFAULT);
      out.push(await doJob(js[i]));
    }
  }));
  return out;
}

async function main() {
  const rs = receivers();
  if (!rs.length) return dry();
  const live = new Set(rs.map(r => r.name));
  let rounds = 0, sent = 0;
  while (live.size && left() > 4 * 60000) {
    for (const rc of rs) {
      if (!live.has(rc.name)) continue;
      const jr = await fetch(`${rc.url}?op=jobs&n=${BATCH}&token=${encodeURIComponent(rc.token)}`, { redirect: 'follow' });
      const txt = await jr.text(); let jobs = [];
      try { jobs = JSON.parse(txt).jobs || []; } catch { console.log(`[${rc.name}] 仕事の受け取りに失敗（応答 ${jr.status}）`); live.delete(rc.name); continue; }
      if (!jobs.length) { console.log(`[${rc.name}] 仕事なし → 終了`); live.delete(rc.name); continue; }
      const res = await runJobs(jobs);
      const pr = await fetch(rc.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'results', token: rc.token, results: res }) });
      sent += res.length; rounds++;
      console.log(`[${rc.name}] ${rounds}回目：仕事 ${jobs.length}件 → 返した ${res.length}件（受け取り口の応答 ${pr.status}）`);
      if (jobs.every(j => blocked[new URL(j.url).host])) { console.log(`[${rc.name}] 全部の店が止まった → 終了`); live.delete(rc.name); }
    }
  }
  report(sent);
}

// 受け取り口がまだ無いとき：取りに行けるかだけ確かめる（BUYMA 1回・Shopify 1回）
async function dry() {
  console.log('受け取り口の設定（シークレット）がまだ無いので、取得の確認だけします');
  const a = await doJob({ id: 'x', kind: 'buyma_search', code: '877933', url: 'https://www.buyma.com/r/877933/' });
  const b = await doJob({ id: 'y', kind: 'shopify_page', url: 'https://www.italist.com/products.json?limit=250&page=1' });
  console.log(`BUYMA：拾えた他店の出品 ${a.cnt ?? 0}件`);
  console.log(`Shopify：取れた商品 ${b.n ?? 0}件`);
  report(0);
}

function report(sent) {
  const lines = [`経過 ${Math.round((Date.now() - t0) / 60000)}分、受け取り口へ返した ${sent}件`];
  for (const [k, v] of Object.entries(tally)) lines.push(`${k}：成功 ${v.ok}件・失敗 ${v.ng}件（応答の番号別 ${JSON.stringify(v.st)}）`);
  const bl = Object.entries(blocked).map(([h, s]) => `${h}=${s}`);
  if (bl.length) lines.push(`止めた店：${bl.join(', ')}`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) import('node:fs').then(fs => fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.map(l => '- ' + l).join('\n') + '\n'));
}

// ===== 抜き出し =====
// BUYMA 検索ページ：うちの出品を除いた、品番まるごと一致の他店最安・件数・最安の店
function buymaSearch(html, code) {
  const key = N(code); const xs = [];
  for (let b of html.split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1)) {
    b = b.split(/<\/li>\s*<li[^>]*class="[^"]*\bproduct\b/)[0];
    if (b.includes('/buyer/' + MY_BUYER)) continue;
    const txt = b.replace(/<[^>]+>/g, ' ').replace(/&yen;/g, '¥').replace(/\s+/g, ' ');
    const m = txt.match(/¥\s?([\d,]+)\s*送料込/); if (!m) continue;
    if (!N(txt).includes(key)) continue;
    const sm = b.match(/product_Buyer[\s\S]*?<a[^>]*>([^<]+)</);
    const im = b.match(/\/item\/(\d+)/);
    xs.push({ p: +m[1].replace(/,/g, ''), shop: sm ? sm[1].trim() : '', item: im ? im[1] : '' });
  }
  if (!xs.length) return { min: null, cnt: 0, shop: '' };
  xs.sort((a, b) => a.p - b.p);
  return { min: xs[0].p, cnt: xs.length, shop: xs[0].shop, item: xs[0].item };
}
const ldOf = html => [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
// BUYMA 商品ページ：値段と、色サイズごとの在庫（Step 2 用）
function buymaItem(html) {
  const ld = ldOf(html);
  const price = (ld.match(/"price"\s*:\s*"?(\d+)/) || [])[1];
  const stock = [...ld.matchAll(/"name"\s*:\s*"([^"]{1,60})"[^{}]*?"availability"\s*:\s*"[^"]*\/(\w+)"/g)].map(m => [m[1], m[2]]);
  return { price: price ? +price : null, stock: stock.slice(0, 60) };
}
// Shopify 商品リスト1ページ：品番の材料（タグ・SKU）と値段・在庫サイズだけに細くする
function shopifyPage(body) {
  const ps = (JSON.parse(body).products || []).map(p => {
    const vs = p.variants || []; const av = vs.filter(v => v.available);
    return { h: p.handle, v: p.vendor, n: String(p.title || '').slice(0, 100), ty: p.product_type, tg: (p.tags || []).slice(0, 12),
      sku: vs.map(v => v.sku).filter(Boolean).slice(0, 8), min: av.length ? Math.min(...av.map(v => +v.price)) : null,
      max: av.length ? Math.max(...av.map(v => +v.price)) : null, full: Math.max(0, ...vs.map(v => +(v.compare_at_price || v.price))),
      sz: av.map(v => v.option1).slice(0, 30) };
  });
  return { n: ps.length, products: ps };
}
// 商品ページの JSON-LD（値段・在庫・品番）
function htmlLd(html) {
  const ld = ldOf(html);
  return { price: (ld.match(/"price"\s*:\s*"?([\d.]+)/) || [])[1] || null, avail: (ld.match(/availability"\s*:\s*"[^"]*\/(\w+)/) || [])[1] || null,
    sku: (ld.match(/"(?:sku|mpn)"\s*:\s*"([^"]+)"/) || [])[1] || null };
}

main().catch(e => { console.log('止まりました：' + String(e).slice(0, 200)); process.exit(1); });
