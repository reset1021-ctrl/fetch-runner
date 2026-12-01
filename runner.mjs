// 取得の土台（GitHub Actions の定期実行 → サービスアカウントで Googleシートへ書く、標準の形）
//  node runner.mjs shopify : shops.json の店の全商品リストを取り、シート「取得_Shopify」をまるごと書き換える（1日1回）
//  node runner.mjs buyma   : シート「取得_BUYMA対象」A列の品番を BUYMA で調べ、「BUYMA最安（取り直し）」へ足す（1時間ごと）
// 店ごとに間をあける（BUYMA 2.5秒・ほか 1.5秒）。403・429 の店はその回は止める（回避しない）。
// 公開される記録には件数と応答の番号だけを出す。
import fs from 'node:fs';
import { replaceAll, append, readCol } from './sheets.mjs';

const SHEET = process.env.SHEET_ID;          // BUYMAの結果を書く表（候補プール）
const RAW = process.env.RAW_SHEET_ID;         // Shopify全商品を書く表（大きいので別の表）
const MAX_MIN = Number(process.env.MAX_MIN || 50);
const MY_BUYER = '12885206';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const t0 = Date.now();
const left = () => MAX_MIN * 60000 - (Date.now() - t0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const log = [];
const say = s => { console.log(s); log.push(s); };

async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    return { st: r.status, body: r.status === 200 ? await r.text() : '' };
  } catch (e) { return { st: e.name === 'TimeoutError' ? 'timeout' : 'err', body: '' }; }
}

// ===== Shopify：店ごとに products.json を最後のページまで =====
async function shopify() {
  const { shopify: shops } = JSON.parse(fs.readFileSync('shops.json', 'utf8'));
  const rows = []; const per = {};
  await Promise.all(Object.entries(shops).map(async ([shop, root]) => {
    per[shop] = { pages: 0, n: 0, st: null };
    for (let p = 1; left() > 3 * 60000; p++) {
      if (p > 1) await sleep(1500);
      const g = await get(`${root}/products.json?limit=250&page=${p}`);
      per[shop].st = g.st; if (g.st !== 200) break;
      let ps = []; try { ps = JSON.parse(g.body).products || []; } catch { per[shop].st = 'json'; break; }
      per[shop].pages++; per[shop].n += ps.length;
      const at = jst();
      for (const x of ps) {
        const vs = x.variants || []; const av = vs.filter(v => v.available);
        rows.push([shop, x.handle, x.vendor || '', String(x.title || '').slice(0, 120), x.product_type || '', (x.tags || []).slice(0, 15).join(','),
          vs.map(v => v.sku).filter(Boolean).slice(0, 10).join(','), av.length ? Math.min(...av.map(v => +v.price)) : '',
          av.length ? Math.max(...av.map(v => +v.price)) : '', Math.max(0, ...vs.map(v => +(v.compare_at_price || v.price))),
          av.map(v => v.option1).slice(0, 30).join('/'), av.length ? 'あり' : 'なし', `${root}/products/${x.handle}`, at]);
      }
      if (ps.length < 250) break;
    }
  }));
  const H = ['店', 'handle', 'ブランド', '商品名', '種類', 'タグ', 'SKU', '最安', '最高', '定価', '在庫サイズ', '在庫', 'URL', '取得時刻(JST)'];
  if (RAW) await replaceAll(RAW, '取得_Shopify', H, rows);
  for (const [s, v] of Object.entries(per)) say(`${s}：応答 ${v.st}・${v.pages}ページ・商品 ${v.n}件`);
  say(`合計 ${rows.length}件 → ${RAW ? 'シート「取得_Shopify」へ書いた' : 'シート未設定のため書いていない'}`);
}

// ===== BUYMA：品番ごとの他店最安 =====
function buymaSearch(html, code) {
  const key = N(code); const xs = [];
  for (let b of html.split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1)) {
    b = b.split(/<\/li>\s*<li[^>]*class="[^"]*\bproduct\b/)[0];
    if (b.includes('/buyer/' + MY_BUYER)) continue;
    const txt = b.replace(/<[^>]+>/g, ' ').replace(/&yen;/g, '¥').replace(/\s+/g, ' ');
    const m = txt.match(/¥\s?([\d,]+)\s*送料込/); if (!m || !N(txt).includes(key)) continue;
    const sm = b.match(/product_Buyer[\s\S]*?<a[^>]*>([^<]+)</);
    xs.push({ p: +m[1].replace(/,/g, ''), shop: sm ? sm[1].trim() : '' });
  }
  xs.sort((a, b) => a.p - b.p);
  return xs.length ? { min: xs[0].p, cnt: xs.length, shop: xs[0].shop } : { min: '', cnt: 0, shop: '' };
}
async function buyma() {
  const codes = SHEET ? await readCol(SHEET, '取得_BUYMA対象', ['品番（Apps Script のふるいが入れる）']) : ['877933'];
  const H = ['品番(正規化)', '品番', '他店最安', '件数', '最安の店', '時刻(ms)', '時刻(JST)'];
  const st = {}; let buf = [], done = 0;
  for (const c of codes) {
    if (left() < 2 * 60000) break;
    const g = await get(`https://www.buyma.com/r/${encodeURIComponent(c)}/`);
    st[g.st] = (st[g.st] || 0) + 1;
    if (g.st === 403 || g.st === 429) { say(`BUYMA が ${g.st} → この回は止める`); break; }
    if (g.st === 200) { const r = buymaSearch(g.body, c); buf.push([N(c), c, r.min, r.cnt, r.shop, Date.now(), jst()]); done++; }
    if (buf.length >= 100 && SHEET) { await append(SHEET, 'BUYMA最安（取り直し）', H, buf); buf = []; }
    await sleep(2500);
  }
  if (SHEET) await append(SHEET, 'BUYMA最安（取り直し）', H, buf);
  say(`BUYMA：対象 ${codes.length}件のうち ${done}件を調べた（応答の番号別 ${JSON.stringify(st)}）${SHEET ? '' : '・シート未設定のため書いていない'}`);
}

const mode = process.argv[2] || 'buyma';
(mode === 'shopify' ? shopify() : buyma())
  .then(() => process.env.GITHUB_STEP_SUMMARY && fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, log.map(l => '- ' + l).join('\n') + '\n'))
  .catch(e => { console.log('止まりました：' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
