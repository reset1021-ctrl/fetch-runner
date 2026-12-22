// 取得の土台（GitHub Actions の定期実行 → サービスアカウントで Googleシートへ書く、標準の形）
//  node runner.mjs shopify : shops.json の店の全商品リストを取り、シート「取得_Shopify」をまるごと書き換える（1日1回）
//  buyma・step2 モードは手では選べない（2026-12-23に分岐から外した。モードが空・対象外の時は止まる）
// 店ごとに間をあける（BUYMA 2.5秒・ほか 1.5秒）。403・429 の店はその回は止める（回避しない）。
// 公開される記録には件数と応答の番号だけを出す。
import fs from 'node:fs';
import { replaceAll, append, readCol, readRange, writeInPlace } from './sheets.mjs';
import { INCREMENTAL_SHOPS, runIncremental } from './incremental.mjs';
import { lnccCode } from './lncc-code.mjs';
import { STOCK_CHANGE_HEADER, pruneStockChanges, stockChangesSafe, recordStockChangesSafe } from './stock-change.mjs';
import { kakunin } from './kakunin.mjs';
import { takai } from './takai.mjs';
import { NO_FETCH, guardGet, guardedFetch } from './no-fetch.mjs';   // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）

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
let wq = Promise.resolve();                     // シートへの書き込みは1つずつ（書き込み回数の上限よけ）
const inOrder = f => (wq = wq.then(f, f));
const say = s => { console.log(s); log.push(s); };

async function getRaw(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    return { st: r.status, body: r.status === 200 ? await r.text() : '' };
  } catch (e) { return { st: e.name === 'TimeoutError' ? 'timeout' : 'err', body: '' }; }
}
// 試し実行（PRESENCE_NO_FETCH=1）では外へ出ずに「取得なし（試し）」の印を返す（no-fetch.mjs）。
// 差分収集（incremental.mjs）へ渡す ctx.get もこの get なので、そちらも一緒に止まる
const get = guardGet(getRaw);

// ===== Shopify：店ごとに products.json を最後のページまで。店ごとに別の表「S_<店>」へ書く =====
// Shopify は1つの一覧で100ページ（25,000件）までしか出さない。そこで止まった店は、商品の棚（コレクション）ごとに
// 取り直して重複を除く（Shopify が用意している普通の入口。回避ではない）。
// サイズは、選択肢の名前が「Size」の欄から読む。1番目と決め打ちすると、JULIAN（Color、Size の順）で色がサイズに入る（12/16 16時に見つけた）
// 名前で分からない店は今までどおり1番目。ただし1番目が色だけの店はサイズ無しにする
export const sizesOf = (x, av) => { const on = (x.options || []).map(o => String((o && o.name) || o || '')); let i = on.findIndex(n => /size|サイズ|taglia|taille|größe|talla/i.test(n)); if (i < 0) { if (/colou?r|colore|couleur|farbe|カラー|色/i.test(on[0] || '')) return []; i = 0; } return [...new Set(av.map(v => v['option' + (i + 1)]).filter(Boolean))]; };
const rowOf = (shop, root, x, cur) => {
  const vs = x.variants || []; const av = vs.filter(v => v.available);
  return [shop, x.handle, x.vendor || '', String(x.title || '').slice(0, 120), x.product_type || '', (x.tags || []).slice(0, 15).join(','),
    vs.map(v => v.sku).filter(Boolean).slice(0, 10).join(','), av.length ? Math.min(...av.map(v => +v.price)) : '',
    av.length ? Math.max(...av.map(v => +v.price)) : '', Math.max(0, ...vs.map(v => +(v.compare_at_price || v.price))),
    sizesOf(x, av).slice(0, 30).join('/'), av.length ? 'あり' : 'なし', `${root}/products/${x.handle}`, jst(), cur,
    (x.images || []).map(i => i && i.src).filter(Boolean).slice(0, 4).join(' ')];   // 2026-12-11 送信用JSONの自動作成用に画像URL（最大4枚・空白区切り）を足した
};
async function pageAll(base, onPage, startPage = 1) {   // 1つの一覧を startPage から最後まで（または100ページまで）
  let pages = 0, st = null;
  for (let p = startPage; left() > 3 * 60000; p++) {
    await sleep(1500);
    const g = await get(`${base}${base.includes('?') ? '&' : '?'}limit=250&page=${p}`);
    st = g.st; if (g.st !== 200) break;
    let ps = []; try { ps = JSON.parse(g.body).products || []; } catch { st = 'json'; break; }
    pages++; onPage(ps);
    // 終わりは「0件のページ」で決める。隠した商品がある店は途中のページでも250件より少なく返すため（12/16 SNSが1ページ目の234件で止まっていた）
    if (!ps.length) return { st: 200, pages, end: true };
  }
  return { st, pages, end: false };
}
async function shopify() {
  const { shopify: shops } = JSON.parse(fs.readFileSync('shops.json', 'utf8'));
  const H = ['店', 'handle', 'ブランド', '商品名', '種類', 'タグ', 'SKU', '最安', '最高', '定価', '在庫サイズ', '在庫', 'URL', '取得時刻(JST)', '通貨', '画像URL(最大4・空白区切り)'];
  const sum = []; const state = [];
  // 続きの回（PART=cont、11:13・19:13）：前の回で全部取れなかった店だけ、前の結果に足しながら残りの棚を取る
  const cont = process.env.PART === 'cont';
  const prev = Object.fromEntries((RAW ? await readRange(RAW, "'状態'!A2:I") : []).map(r => [r[0], r]));
  // 同じ日に二度回さない（鎖の回が同じ時間帯に2回来ても重ならないように）
  const today = jst().slice(0, 10); const times = Object.values(prev).map(r => String(r[6] || ''));
  const again = process.env.PART === 'again';   // 取り直し：「商品リスト」で取る店だけを、今日もう一度取る（棚ごとの大きい店は触らない）
  // 1時間ごとの読み直し（12/16 在庫切れ・セール・新商品を早く拾うため）：「商品リスト」で取る店の全部が55分以内に取れていれば、とばす（鎖の回が同じ1時間に何度も来るため）
  const light = Object.keys(shops).filter(x => prev[x] && !String(prev[x][4] || '').startsWith('棚ごと'));
  if (again && light.length && light.every(x => Date.now() - Date.parse(String(prev[x][6] || '').replace(' ', 'T') + ':00+09:00') < 55 * 60000)) return say('Shopify：1時間以内に読み直した（とばす）');
  if (!cont && !again && times.length && times.every(t => t.slice(0, 10) === today)) return say('Shopify：今日の全店の取得は済んでいる（とばす）');
  if (cont && times.some(t => t.slice(0, 10) === today && Date.now() - Date.parse(t.replace(' ', 'T') + ':00+09:00') < 0)) return say('Shopify：2時間以内に取った（続きはとばす）');
  const todo = Object.entries(shops).filter(([shop]) => again ? !(prev[shop] && String(prev[shop][4] || '').startsWith('棚ごと')) : !cont || (prev[shop] && prev[shop][1] === 'いいえ'));
  if (cont) say(`続きの回：全部取れていない店 ${todo.map(x => x[0]).join('・') || 'なし'}`);
  for (const [shop] of Object.entries(shops)) if (!todo.find(x => x[0] === shop) && prev[shop]) state.push(prev[shop].slice(0, 9));
  if (NO_FETCH) return say(`Shopify：試し（取得なし）・対象 ${todo.length}店は取りに行かず未処理（PRESENCE_NO_FETCH=1）`);
  await Promise.all(todo.map(async ([shop, root]) => {
    const byH = new Map();
    // 続きから取る店：続きの回（cont）はもちろん、前回「棚ごと」で全部取れなかった店は通常の回でも前回の結果を引き継ぐ
    // （italist のように1回で回り切れない店が、毎朝の回のたびに最初から取り直して永遠に終わらないのを防ぐ）
    const resume = cont || (prev[shop] && prev[shop][1] === 'いいえ' && String(prev[shop][4] || '').startsWith('棚ごと'));
    let prevTabRows = null;   // resume の時に読んだ前の店タブ。在庫の変化の比較にも使い回す（2026-12-21 直し3：読みを1回減らす）
    if (resume) { prevTabRows = await readRange(RAW, `'S_${shop}'!A2:P`); for (const r of prevTabRows) byH.set(r[1], r); }
    let from = resume ? Number(prev[shop][7] || 0) : 0;
    let fromPage = resume ? Number(prev[shop][8] || 1) : 1;
    // 棚の並び順の方式が変わった初回は、記録済みの棚位置が別の棚を指すため位置だけ最初から（集めた商品は引き継ぐ）
    if (resume && !String(prev[shop][4] || '').includes('名前順')) { from = 0; fromPage = 1; }
    if (resume && !byH.size && from > 0) { from = 0; fromPage = 1; }   // 前の結果が読めなかったら位置も最初から
    const c = await get(`${root}/cart.js`); let cur = '';       // 店の通貨（かご情報。見る場所で変わることがある）
    try { cur = JSON.parse(c.body).currency || ''; } catch {}
    const add = ps => { for (const x of ps) if (!byH.has(x.handle)) byH.set(x.handle, rowOf(shop, root, x, cur)); };
    let r = resume ? { st: 400, pages: 100, end: false } : await pageAll(`${root}/products.json`, add);
    let how = '商品リスト', complete = r.end, target = byH.size, next = 0, nextPage = 0;
    if (!r.end && r.st === 400 && r.pages >= 100) {             // 25,000件の上限に当たった
      const cols = [];
      for (let p = 1; p <= 20 && left() > 5 * 60000; p++) {
        await sleep(1500);
        const g = await get(`${root}/collections.json?limit=250&page=${p}`);
        let cs = []; try { cs = JSON.parse(g.body).collections || []; } catch {}
        cols.push(...cs); if (cs.length < 250) break;
      }
      target = Math.max(0, ...cols.map(x => x.products_count || 0));   // いちばん大きい棚の件数（全体はこれ以上）
      // 25,000件以下の棚を全部まわる（件数の目安で途中で止めない。止まるのは持ち時間だけ）
      // 並びは棚の名前順（毎回同じ並びにするため。件数順だと件数が変わるたびに並びが入れ替わり、続きの位置が別の棚を指してしまう）
      const use = cols.filter(x => x.products_count > 0 && x.products_count <= 25000)
        .sort((a, b) => a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0);
      let k = from, pg = fromPage;
      for (; k < use.length; k++, pg = 1) {
        if (left() < 4 * 60000) break;
        let seen = pg - 1;   // この棚で読み終わった最後のページ
        const rr = await pageAll(`${root}/collections/${use[k].handle}/products.json`, ps => { seen++; add(ps); }, pg);
        // 棚の途中で止まったら、その棚の途中から再開する（終わったことにしない）。
        // ただし Shopify の上限（応答400）の棚と、最初のページ自体が読めなかった棚は、この回は飛ばして次へ進む
        // （1つの棚の異常で後ろの棚全部が止まるのを防ぐ。飛ばした棚は、次の1周で取り直す）
        if (!rr.end && rr.st !== 400 && !(seen < pg && rr.st !== null)) { pg = seen + 1; break; }
      }
      how = `棚ごと（25,000件以下の棚 ${use.length}棚のうち${k}棚目まで・名前順）`;
      complete = k >= use.length; next = complete ? 0 : k; nextPage = complete ? 0 : pg;
    }
    const rows = [...byH.values()];
    if (RAW && rows.length) {
      // 差し替えの直前に前の値と比べて、在庫があり⇔なしで変わった行だけを「在庫の変化」へ残す（2026-12-21 Claude決定。stock-change.mjs）
      // 対象は S_ の店タブだけ（S2_ は台帳から作る派生ビューで在庫の判定には使われていない。直し2で実読み確認）。
      // 記録のための読み・書きが失敗しても、差し替え（本業）は必ず進める（直し1：stock-change.mjs の包みを使う）。
      // resume の回は前に読んだ店タブ（prevTabRows）を使い回し、店ごとの読みを増やさない（直し3）
      const changes = await stockChangesSafe(shop, () => prevTabRows ?? readRange(RAW, `'S_${shop}'!A2:P`), rows, say);
      await inOrder(async () => {
        await replaceAll(RAW, 'S_' + shop, H, rows);
        const recorded = await recordStockChangesSafe(shop, changes, recordStockChanges, say);
        if (recorded && changes.length) say(`${shop}：在庫の変化 ${changes.length}件を記録`);
      });
    }
    sum.push([shop, r.st, rows.length, target, cur, how, complete]);
    state.push([shop, complete ? 'はい' : 'いいえ', rows.length, target, how, cur, jst(), next, nextPage]);
  }));
  if (RAW) await inOrder(() => replaceAll(RAW, '状態', ['店', '全部取れた', '取れた件数', '全体の目安', '取り方', '通貨', '時刻(JST)', '次の棚', '次の棚のページ'], state));
  for (const [s, st, n, target, cur, how, complete] of sum)
    say(`${s}：応答 ${st}・商品 ${n}件（目安 ${target}件・${complete ? '全部' : '一部'}）・${how}・通貨 ${cur || '不明'}`);
  say(`合計 ${sum.reduce((a, x) => a + x[2], 0)}件`);
}

// 「在庫の変化」タブへ追記する（無ければ作る）。30日より古い行は、このついでに捨てる。
// 古い行を捨てた回だけタブを書き直し、それ以外は末尾へ足すだけ（書き込み回数を増やさない）。
// 記録だけで、知らせは付けない。
async function recordStockChanges(changes) {
  const old = await readRange(RAW, `'在庫の変化'!A2:G`);
  const kept = pruneStockChanges(old, Date.now());
  if (kept.length < old.length) await replaceAll(RAW, '在庫の変化', STOCK_CHANGE_HEADER, [...kept, ...changes]);
  else await append(RAW, '在庫の変化', STOCK_CHANGE_HEADER, changes);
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
  // Step 2（出品中の見直し）が終わっていない間は BUYMA を Step 2 に譲る（同じ店に重ねて取りに行かない・Step 2 優先）
  if (process.env.MASTER_ID) { const pg = Object.fromEntries(await readRange(process.env.MASTER_ID, "'Step2 進み具合'!A1:B20"));
    if (pg['終わったか'] != null && String(pg['終わったか']).toUpperCase() !== 'TRUE') return say('BUYMA：Step 2 が途中なので、この回は Step 3 の確かめを休む'); }
  let codes = SHEET ? await readCol(SHEET, '取得_BUYMA対象', ['品番（Apps Script のふるいが入れる）']) : ['877933'];
  // 24時間以内に確かめた品番はとばす（ふるいが次に回るまでの重なりよけ）
  const recent = new Set((SHEET ? await readRange(SHEET, "'BUYMA最安（取り直し）'!A2:F") : [])
    .filter(r => Date.now() - Number(r[5] || 0) < 24 * 3600e3).map(r => String(r[0])));
  const before = codes.length; codes = codes.filter(c => !recent.has(N(c)));
  say(`BUYMA：対象 ${before}件のうち、24時間以内に確かめ済み ${before - codes.length}件をとばす`);
  // 1日の上限：約3,500件（陽貴さん・Muse 12/02 07:53「はい」）。今日（JST）すでに確かめた件数を数えて残りだけ回す
  const today = jst().slice(0, 10);
  const doneToday = (SHEET ? await readRange(SHEET, "'BUYMA最安（取り直し）'!G2:G") : []).filter(r => String(r[0] || '').startsWith(today)).length;
  const DAY_CAP = 3500; const room = Math.max(0, DAY_CAP - doneToday);
  if (!room) { say(`BUYMA：今日はすでに ${doneToday}件 確かめた（1日の上限 ${DAY_CAP}件）→ この回は休む`); await runLog(0, {}, 0, '1日の上限に届いた', doneToday); return; }
  const H = ['品番(正規化)', '品番', '他店最安', '件数', '最安の店', '時刻(ms)', '時刻(JST)'];
  if (NO_FETCH) { say(`BUYMA：試し（取得なし）・取得が必要な対象 ${codes.length}件は取りに行かず未処理（PRESENCE_NO_FETCH=1）`); await runLog(0, { nofetch: codes.length }, 0, '試し（取得なし）', doneToday); return; }
  const st = {}; let buf = [], done = 0, n429 = 0, cons429 = 0, why = '時間切れ・対象を回り切った';
  for (const c of codes) {
    if (done >= room) { why = '1日の上限に届いた'; break; }
    if (left() < 2 * 60000) { why = 'この回の時間切れ'; break; }
    const g = await get(`https://www.buyma.com/r/${encodeURIComponent(c)}/`);
    st[g.st] = (st[g.st] || 0) + 1;
    if (g.st === 403) { why = 'BUYMA が 403 → この回は止める'; say(why); break; }
    if (g.st === 429) {
      n429++; cons429++;
      if (cons429 >= 3) { why = '429 が3回続いた → 自動で止めた'; say(why); break; }
      say(`BUYMA が 429（${cons429}回目）→ 2分止めてから続ける`); await sleep(120000); continue;
    }
    cons429 = 0;
    if (g.st === 200) { const r = buymaSearch(g.body, c); buf.push([N(c), c, r.min, r.cnt, r.shop, Date.now(), jst()]); done++; }
    if (buf.length >= 100 && SHEET) { await append(SHEET, 'BUYMA最安（取り直し）', H, buf); buf = []; }
    await sleep(2500); // 1件ごとに1.5秒以上あける決まり（2.5秒）
  }
  if (SHEET) await append(SHEET, 'BUYMA最安（取り直し）', H, buf);
  await runLog(done, st, n429, why, doneToday + done);
  say(`BUYMA：対象 ${codes.length}件のうち ${done}件を調べた（応答の番号別 ${JSON.stringify(st)}・429 ${n429}回・止まった理由：${why}・今日の合計 ${doneToday + done}件）${SHEET ? '' : '・シート未設定のため書いていない'}`);
}
// 1回ごとの実績（1時間あたり何件確かめたか）を「BUYMA確認の記録」に1行足す
async function runLog(done, st, n429, why, total) {
  if (!SHEET) return;
  await append(SHEET, 'BUYMA確認の記録', ['時刻(JST)', 'この回で確かめた件数', '応答の番号別', '429の回数', '止まった理由', '今日の合計', '1日の上限'],
    [[jst(), done, JSON.stringify(st), n429, why, total, 3500]]);
}

// ===== サイトマップの店：商品ページを順番に読む（1時間ごとに続きから。1周したら最初から） =====
const locs = x => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
const isProd = u => /product|produc|prodotto|\/p\/|\/prd\/|\/item|-p\d|\d{6,}|\.html$/i.test(u) && !/sitemap/i.test(u);
async function gz(url) {
  if (!/\.gz($|\?)/.test(url)) return (await get(url)).body;
  try { const r = await guardedFetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) }); const { gunzipSync } = await import('node:zlib'); return gunzipSync(Buffer.from(await r.arrayBuffer())).toString(); } catch { return ''; }
}
async function productUrls(cfg) {
  // 店ごとの指定：maps＝読む商品サイトマップを直接、index＋only＝目次から名前で絞る（言語・国違いの重複を除くため）
  if (typeof cfg === 'object') {
    let maps = cfg.maps || [];
    if (!maps.length && cfg.index) { const x = await gz(cfg.index); await sleep(1500); maps = locs(x).filter(u => !cfg.only || u.includes(cfg.only)); }
    const urls = new Set();
    for (const m of maps) { const x = await gz(m); await sleep(1500); for (const l of locs(x)) urls.add(l); }
    return [...urls].sort();
  }
  const root = cfg;
  const rb = await get(root + '/robots.txt'); await sleep(1500);
  let maps = [...rb.body.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]); if (!maps.length) maps = [root + '/sitemap.xml'];
  const urls = new Set(); const seen = new Set();
  const walk = async (u, depth) => {
    if (seen.has(u) || depth > 2 || seen.size > 300) return; seen.add(u);
    const x = await gz(u); await sleep(1500);
    if (/<sitemapindex/i.test(x)) { const kids = locs(x); const pk = kids.filter(isProd); for (const k of (pk.length ? pk : kids)) await walk(k, depth + 1); }
    else for (const l of locs(x)) if (isProd(l)) urls.add(l);
  };
  for (const m of maps) await walk(m, 0);
  return [...urls].sort();
}
function ldPick(html) {
  const ld = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  // 値は短い文字だけ受け取る（ページの台本が丸ごと入って表が壊れたことがあるため。12/02 shopbop）
  const clean = (x, n) => { x = String(x || ''); return x.length > n || /[\n\r{};]/.test(x) ? '' : x.trim(); };
  const g0 = re => (ld.match(re) || [])[1] || '';
  const g = re => clean(g0(re), 160);
  const meta = n => (html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${n}["'][^>]*content=["']([^"']+)`, 'i')) || [])[1] || '';
  return { name: g(/"name"\s*:\s*"([^"]{1,150})"/), brand: g(/"brand"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"]+)"/) || g(/"brand"\s*:\s*"([^"]+)"/),
    sku: clean(g0(/"(?:mpn|sku)"\s*:\s*"([^"]+)"/), 40), price: g(/"price"\s*:\s*"?([\d.]+)/) || meta('product:price:amount') || meta('price'),
    cur: g(/"priceCurrency"\s*:\s*"([A-Z]{3})"/) || meta('product:price:currency'), avail: g(/availability"\s*:\s*"[^"]*\/(\w+)/) };
}
async function pages() {
  if (NO_FETCH) return say('サイトマップの店：試し（取得なし）のため取りに行かない（PRESENCE_NO_FETCH=1）');
  const { sitemap } = JSON.parse(fs.readFileSync('shops.json', 'utf8'));
  const H = ['店', 'URL', 'ブランド', '商品名', '品番(sku/mpn)', '値段', '通貨', '在庫', '取得時刻(JST)', '品番全文(Code)', '検索キー', '店内コード'];
  const cur = Object.fromEntries((RAW ? await readRange(RAW, "'サイトマップの進み'!A2:B") : []).map(r => [r[0], Number(r[1] || 0)]));
  const out = [];
  // THEBS / LN-CC は差分収集（一覧で値段・新着・消滅、商品ページは新着と埋め直しだけ、台帳は別シート）。
  // 台帳シートが未設定の間は今までどおり全店を旧巡回する（コードだけ先に入れても挙動が変わらない）
  const LEDGER = process.env.LEDGER_SHEET_ID;
  const inc = LEDGER && RAW ? INCREMENTAL_SHOPS.filter(s => s in sitemap) : [];
  if (!inc.length) say('差分収集：LEDGER_SHEET_ID 未設定のため THEBS / LN-CC も旧巡回のまま');
  const incJobs = inc.map(shop => runIncremental(shop,
    { get, sleep, left, jst, say, inOrder, RAW, LEDGER, readRange, replaceAll, writeInPlace, S2_H: H })
    .then(r => out.push(r))
    .catch(e => { say(`${shop}：★差分収集が止まった（${String(e && e.message || e).slice(0, 160)}）。台帳は消していない。次の回で続きから`); out.push([shop, 0, 0, 0, 0, '{}', jst(), 0, 0]); }));
  await Promise.all(Object.entries(sitemap).filter(([k]) => !k.startsWith('_') && !inc.includes(k)).map(async ([shop, cfg]) => {
    const urls = await productUrls(cfg); let i = cur[shop] || 0; if (i >= urls.length) i = 0;
    const start = i; const rows = []; const st = {}; let skip403 = 0, c403 = 0; // 403で飛ばした件数・403の連続回数
    const isLncc = /ln-?cc/i.test(shop) || /ln-cc\.com/i.test(typeof cfg === 'string' ? cfg : (cfg.root || cfg.index || ''));
    let codeHit = 0; // 本文Code取得件数（反映確認用）
    while (i < urls.length && left() > 3 * 60000) {
      const g = await get(urls[i]); st[g.st] = (st[g.st] || 0) + 1;
      if (g.st === 403) { if (++c403 > 20) break; skip403++; i++; await sleep(1500); continue; } else c403 = 0; if (g.st === 429) break; // 403はそのURLだけ飛ばす（連続20回超で中断）
      if (g.st === 200) {
        const x = ldPick(g.body);
        // LN-CCだけ本文Codeを足す（JSON-LDのskuは店内コードなので品番に使わない）。他店は空のまま
        const c = isLncc ? lnccCode(g.body, urls[i]) : { codeFull: '', searchKey: '', internalId: '' };
        if (c.searchKey) codeHit++;
        rows.push([shop, urls[i], x.brand, x.name, isLncc ? c.searchKey : x.sku, x.price, x.cur, x.avail, jst(), c.codeFull, c.searchKey, c.internalId]);
      }
      i++; await sleep(1500);
    }
    const lap = i >= urls.length;
    if (RAW && rows.length) await inOrder(() => (start === 0 ? replaceAll : append)(RAW, 'S2_' + shop, H, rows));
    out.push([shop, lap ? 0 : i, urls.length, rows.length, rows.filter(r => r[5]).length, JSON.stringify(st), jst(), skip403, codeHit]);
  }));
  await Promise.all(incJobs);
  if (RAW) await inOrder(() => replaceAll(RAW, 'サイトマップの進み', ['店', '次に読む位置', '商品ページの数', 'この回に読んだ', '値段が取れた', '応答の番号別', '時刻(JST)', '403で飛ばした', '本文Code取得'], out));
  try { await cand(); } catch (e) { say('候補の補足：止まった（' + String(e && e.message || e).slice(0, 120) + '）'); }
  for (const [s, i, n, r, p, st, , sk, ch] of out) say(`${s}：商品ページ ${n}件のうち この回 ${r}件（値段あり ${p}件・応答 ${st}・403で飛ばした ${sk}件・本文Code取得 ${ch || 0}件）・次は ${i}件目から`);
}

// ===== Step 2（出品中の毎晩の見直し）の取得：正本シート「Step2 対象」の続きを BUYMA で取り、「Step2 取得（GitHub）」へ書く =====
// 読み方は Step 2 の Apps Script（parseSearch_ / parseItem_）と同じ。判定（値下げ・値上げ・停止）は Apps Script 側がこれを使って行う。
const MASTER = process.env.MASTER_ID;
const MY = '12885206';
const nc = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function s2Search(html, code, myId) {
  const key = nc(code); let ownP = null; const xs = [];
  const parts = html.split('<li item-id="');
  for (let i = 1; i < parts.length; i++) {
    const b = parts[i]; const id = b.slice(0, b.indexOf('"'));
    if (String(id) === String(myId)) { const op = (b.match(/\sprice="(\d+)"/) || [])[1]; if (op) ownP = Number(op); continue; }
    if (b.indexOf('buyer-' + MY) >= 0) continue;
    const nm = (b.match(/syo_name="([^"]*)"/) || [])[1] || '';
    const pr = (b.match(/\sprice="(\d+)"/) || [])[1];
    const shop = (b.match(/class="product_Buyer"[^>]*>\s*(?:<a[^>]*>)?\s*([^<]+)/) || [])[1] || '';
    const text = b.replace(/<[^>]+>/g, ' ');
    if (!pr) continue;
    if (key && nc(nm + ' ' + text).indexOf(key) < 0) continue;
    xs.push({ id, p: Number(pr), shop: shop.trim() });
  }
  if (!xs.length) return { min: null, cnt: 0, shop: '', ownP };
  const min = Math.min(...xs.map(x => x.p)); const w = xs.filter(x => x.p === min)[0];
  return { min, cnt: xs.length, shop: w ? w.shop : '', ownP };
}
function s2Item(html) {
  const o = { pub: false, price: null, stock: [], allOut: false };
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g; let m;
  while ((m = re.exec(html))) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    if (j && j['@type'] === 'ProductGroup') {
      o.pub = true; const vs = j.hasVariant || []; let inN = 0;
      vs.forEach(x => { const of = x.offers || {}; const av = String(of.availability || '').replace('https://schema.org/', '');
        if (of.price != null && o.price == null) o.price = Number(of.price); if (av === 'InStock') inN++;
        o.stock.push((x.color ? x.color + '/' : '') + (x.size || '-') + ':' + (av === 'InStock' ? '在庫あり' : av === 'OutOfStock' ? '在庫なし' : av)); });
      o.allOut = vs.length > 0 && inN === 0;
    }
  }
  if (o.price == null) { const pm = html.match(/"price"\s*:\s*"?(\d+)/); if (pm) o.price = Number(pm[1]); }
  return o;
}
async function step2() {
  if (!MASTER) return say('Step 2：正本シートの設定が無い');
  const prog = Object.fromEntries(await readRange(MASTER, "'Step2 進み具合'!A1:B20"));
  const cursor = Number(prog['処理済み（今回取りに行った件数）'] || 0);
  if (String(prog['終わったか']).toUpperCase() === 'TRUE') return say('Step 2：もう終わっている（取得なし）');
  const q = await readRange(MASTER, "'Step2 対象'!A2:B");
  const H = ['BUYMA出品ID', '品番', '検索の応答', '他店の最安', '他店の数', '最安の店', '自分の価格（検索）', '商品ページの応答', '商品ページの価格', '在庫', '全サイズ在庫なし', '公開', '取得時刻(JST)'];
  const have = new Set((await readRange(MASTER, "'Step2 取得（GitHub）'!A2:A")).map(r => String(r[0])));
  const todo = q.slice(cursor).filter(r => r[0] && !have.has(String(r[0])));
  say(`Step 2：対象 ${q.length}件・処理済み ${cursor}件・GitHubで取る残り ${todo.length}件`);
  if (NO_FETCH) return say(`Step 2：試し（取得なし）・残り ${todo.length}件は取りに行かず未処理（PRESENCE_NO_FETCH=1）`);
  let buf = [], n = 0; const st = {};
  for (const [id, code0] of todo) {
    if (left() < 2 * 60000) break;
    const code = String(code0 || '').trim(); let s = null, sSt = '', iSt = '', it = null;
    if (code) { const g = await get(`https://www.buyma.com/r/${encodeURIComponent(code)}/`); sSt = g.st; st['検索' + g.st] = (st['検索' + g.st] || 0) + 1;
      if (g.st === 403 || g.st === 429) { say(`BUYMA が ${g.st} → この回は止める`); break; }
      if (g.st === 200) s = s2Search(g.body, code, id); await sleep(1500); }
    if (!s || !s.ownP) { const g = await get(`https://www.buyma.com/item/${id}/`); iSt = g.st; st['商品' + g.st] = (st['商品' + g.st] || 0) + 1;
      if (g.st === 403 || g.st === 429) { say(`BUYMA が ${g.st} → この回は止める`); break; }
      if (g.st === 200) it = s2Item(g.body); await sleep(1500); }
    buf.push([String(id), code, sSt, s && s.min || '', s ? s.cnt : '', s ? s.shop : '', s && s.ownP || '', iSt,
      it ? (it.price || '') : '', it ? it.stock.join(' / ') : '', it ? (it.allOut ? 'はい' : '') : '', it ? (it.pub ? '公開' : '非公開/不明') : '', jst()]);
    n++;
    if (buf.length >= 50) { await append(MASTER, 'Step2 取得（GitHub）', H, buf); buf = []; }
  }
  await append(MASTER, 'Step2 取得（GitHub）', H, buf);
  say(`Step 2：この回 ${n}件を取って書いた（応答の番号別 ${JSON.stringify(st)}）`);
}


// ===== 出品候補の補足（2026-12-11 Claude）：正本「新規出品候補」の Shopify 店の分だけ、商品の .js を開いて
// 画像・在庫サイズ・色を取り、RAW の「候補の補足」に書く（全商品取得で画像列が空の古い行を補うため。
// 送信用JSONの自動作成 claudeBuildJson が読む）。1件ごとに1.5秒あける ---
async function cand() {
  const MID = process.env.MASTER_ID; if (!MID || !RAW) return say('候補の補足：設定が無い');
  if (NO_FETCH) return say('候補の補足：試し（取得なし）のため取りに行かない（PRESENCE_NO_FETCH=1）');
  const rows = await readRange(MID, "'新規出品候補'!F2:Z");
  // 12/12 Apps Script が書く「補足が要るURL」（入口の行の分も入る）も対象にする
  let more = []; try { more = (await readRange(RAW, "'補足が要るURL'!A2:B")).map(r => { const x = []; x[0] = r[0]; x[20] = r[1]; return x; }); } catch { }
  const urls = [...new Set(rows.concat(more).filter(r => r[0] && !['THEBS', 'LN-CC'].includes(r[0]) && /\/products\//.test(r[20] || '')).map(r => r[0] + '\t' + String(r[20]).split('?')[0]))];
  const H = ['URL', '店', '画像URL(最大4・空白区切り)', '在庫サイズ', '色', '取得時刻(JST)', '応答', '種類・タグ'];
  const out = []; const st = {};
  for (const k of urls) {
    if (left() < 2 * 60000) break;
    const [shop, u] = k.split('\t');
    const g = await get(u + '.js'); st[g.st] = (st[g.st] || 0) + 1;
    if (g.st === 403 || g.st === 429) { out.push([u, shop, '', '', '', jst(), g.st, '']); break; }
    let imgs = '', sizes = '', color = '', tags = '';
    if (g.st === 200) try {
      const j = JSON.parse(g.body);
      imgs = (j.images || []).map(x => String(x).startsWith('//') ? 'https:' + x : x).slice(0, 4).join(' ');
      const on = (j.options || []).map(o => String(o.name || o).toLowerCase());
      const si = on.findIndex(n => /size|taglia|größe|groesse|taille/.test(n)), ci = on.findIndex(n => /colou?r|colore|farbe|couleur/.test(n));
      sizes = [...new Set((j.variants || []).filter(v => v.available).map(v => si >= 0 ? v.options[si] : '').filter(Boolean))].join('/');
      if (ci >= 0) color = (j.variants || [])[0]?.options?.[ci] || '';
      tags = [j.type || '', ...(j.tags || [])].join(' ').slice(0, 400);
    } catch { }
    out.push([u, shop, imgs, sizes, color, jst(), g.st, tags]);
    await sleep(1500);
  }
  await inOrder(() => replaceAll(RAW, '候補の補足', H, out));
  say(`候補の補足：対象 ${urls.length}件のうち ${out.length}件を開いた（応答 ${JSON.stringify(st)}・画像あり ${out.filter(r => r[2]).length}件）`);
}


// ===== BUYMA出品APIにGitHubから届くかの確認（2026-12-11 Claude）。鍵は付けない（中身の無い要求で、応答の種類だけ見る）
async function apitest() {
  for (const [m, u] of [['GET', 'https://personal-shopper-api.buyma.com/api/v1/products.json'], ['POST', 'https://personal-shopper-api.buyma.com/api/v1/products.json']]) {
    try {
      const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: m === 'POST' ? '{}' : undefined, signal: AbortSignal.timeout(20000) });
      const t = (await r.text()).slice(0, 200).replace(/\s+/g, ' ');
      say(`出品API ${m}：応答 ${r.status}／server=${r.headers.get('server') || ''}／${t}`);
    } catch (e) { say(`出品API ${m}：通信エラー ${String(e).slice(0, 120)}`); }
  }
}


// ===== 出品の送信（2026-12-11 陽貴さん承認）。合言葉は RAW の隠しタブ（持ち主とサービスアカウントだけが開ける）から読む。
// 合言葉・鍵・受け口のアドレスは絶対に記録へ出さない（公開リポジトリ）
async function send() {
  const kv = await readRange(RAW, "'送信の合言葉'!A1:A2");
  const key = (kv[0] || [])[0], url = (kv[1] || [])[0];
  if (!key || !url) return say('送信：合言葉がまだ置かれていない（Apps Script の次の回で置かれる）');
  let job;
  try { const r = await fetch(`${url}?op=ghjobs&n=20&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(90000) }); job = JSON.parse(await r.text()); }
  catch (e) { return say('送信：受け口から仕事をもらえなかった（' + String(e && e.name || 'error') + '）'); }
  if (job.halt) return say('送信：停止中の札が立っているので送らない');
  if (job.reset !== undefined) say('送信：止まった行の戻し ' + String(job.reset).slice(0, 120));
  const jobs = job.jobs || []; if (!jobs.length) return say('送信：送る分なし');
  const results = []; const st = {};
  for (const j of jobs) {
    let code = 0, uid = '', err = '';
    for (let t = 0; t < 3; t++) {
      try {
        const r = await fetch('https://personal-shopper-api.buyma.com/api/v1/products.json', { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Buyma-Personal-Shopper-Api-Access-Token': job.token },
          body: JSON.stringify(j.payload), signal: AbortSignal.timeout(60000) });
        code = r.status; const tx = await r.text();
        if (code === 201) { try { uid = JSON.parse(tx).request_uid || ''; } catch { } }
        else err = tx.slice(0, 400);
      } catch (e) { code = 0; err = String(e && e.name || 'error'); }
      if (code >= 500 || (code === 0 && t < 2)) { await sleep(10000); continue; }
      break;
    }
    st[code] = (st[code] || 0) + 1; results.push({ id: j.id, code, uid, err });
    if (code === 401 || code === 403 || code === 429) break;
    await sleep(1000);
  }
  try { await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'ghres', key, results }), signal: AbortSignal.timeout(90000) }); }
  catch (e) { say('送信：結果を返せなかった（次の回で送信中の行が送り直しに戻る）'); }
  say(`送信：${results.length}件を送った（応答の番号別 ${JSON.stringify(st)}）`);
}

const mode = process.argv[2] || '';
(mode === 'patch' ? (await import('./patch.mjs')).patch(process.env.PATCH_FILE, say) : mode === 'kakunin' ? kakunin(RAW, say, left) : mode === 'takai' ? takai(process.env.TAKAI_ID, process.env.LEDGER_SHEET_ID, say, left) : mode === 'send' ? send() : mode === 'apitest' ? apitest() : mode === 'cand' ? cand() : mode === 'shopify' ? shopify() : mode === 'pages' ? pages() : Promise.reject(new Error(`モード「${mode || '（空）'}」は選べない。buyma・step2 は手では選べない（2026-12-23に外した）`)))
  .then(() => process.env.GITHUB_STEP_SUMMARY && fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, log.map(l => '- ' + l).join('\n') + '\n'))
  .catch(e => { console.log('止まりました：' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
