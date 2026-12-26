// BUYMA 一本プログラム（2026-12-15 陽貴さん「一本のプログラムにする」「仕入れ先が全部出て、点数をつけて、上から5000件。今の出品と照らして 変更・新規・停止 の3つに分ける」）
// 流れ：仕入れ先の全商品 → 原価 → BUYMAの他店最安 → 点数 → 上から5,000件 → 今の出品と比べて3つに分ける
// 送る道は Apps Script の autoQueueSend だけ（2026-12-19に一本化）。ichihon は計画を作るだけ：LIVE が空か no の間は計画を出すだけで、BUYMAへは何も送らない。
// LIVE を yes・test・probe に変えるのは、陽貴さんの明示の「はい」が要る変更。はいが無いまま変えると、Apps Script 経路と二重に送る事故になる。計画の関門は送信済みブック（Apps Script 経路の記録）も読む形にしたが、送信そのものの一本化が前提。
// 決まり：BUYMAは1件2.5秒あける／403・429はすぐ止める（迂回しない）。公開される記録には件数だけを出す。
import fs from 'node:fs';
import { google } from 'googleapis';
import { replaceAll, append } from './sheets.mjs';
import { buymaSearch, mergeSearchResults, V2, colorFieldFallback, fetchBuymaPage } from './kakunin.mjs';
import { NO_FETCH, guardedFetch } from './no-fetch.mjs';   // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）
import { recheckForm1, colorWordsOf, ownColors } from './form1.mjs';
import { FORBIDDEN_SHOPS, farfetchImage, blockReason } from './send-queue.mjs';
import { reconcile, stopGate, sendPlan, ordersOf, waitUntil, checkMode, tinyDiff, needCheck } from './ichihon-send.mjs';
import { N, num, classify, costOf, judge, priceOf, score, plan, profitOf, CAT, hotWords, hotMatch, reaction, fxNext, sizeFix, sizeRebuild, sizeRebuilt, sizeKind, multOf, hoursAgo, coldPenalty, ngLike, buildProduct, sentRow, screenOpRow, screenOpLatest, baseStaleByScreenOp, jstMs, candScore, chainMore, imageNgShop, orderCand, RECHECK_CAP } from './ichihon-logic.mjs';
const { OUT, MASTER_ID: MASTER, POOL_ID: POOL, RAW_SHEET_ID: RAW, LEDGER_SHEET_ID: LEDGER, API_LOG } = process.env, LIVE = ['yes', 'test', 'probe'].includes(process.env.LIVE) ? process.env.LIVE : '';
const MAX_MIN = Number(process.env.MAX_MIN || 45), t0 = Date.now(), left = () => MAX_MIN * 60000 - (Date.now() - t0);
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const sleep = ms => new Promise(r => setTimeout(r, ms)), jst = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const log = []; const say = s => { console.log(s); log.push(s); };
process.on('exit', () => { try { fs.writeFileSync('kai.txt', log.join('\n')); } catch { } });   // 「毎日の数字」(hibi.mjs)が読む、この回の記録
// 読めない時は黙って空にせず止める（空の表で「全部停止」になるのを防ぐ）
async function read(id, range, must = true) {
  for (let t = 0; ; t++) try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; }
  catch (e) { const c = e && (e.code || e.status); if (t < 4 && (c === 429 || c >= 500)) { await sleep(15000 * (t + 1)); continue; } if (!must && c === 400) return []; throw new Error(`表を読めない（${range.split('!')[0]}・${c || ''}）`); }
}
// 結果の記録は増え続けるので、4,000行ずつ読む。同じ回の中では1度だけ読む
let hookMemo = null;
const ORD = '1et6MQyCe41WwstAKl7kPaHuiarUKOMEYNUGxii701VQ';   // 見回り係が読む小さい注文一覧
async function readHook(must) { if (hookMemo) return hookMemo; const all = []; for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`, i > 2 ? false : must); all.push(...x); if (x.length < 3900) break; } return hookMemo = all; }
// 送信済みブック（Apps Script の autoQueueSend 経路の送信記録）も読む。材料表の「送信記録」は ichihon 経路の記録で、別の表。列の形が違うので sentRow で同じ形に直して使う（2026-12-19）
// 品番は渡す材料（商品ID→品番）で補い、引けない新規だけ管理番号「店名-品番」から取り出す。区分・応答コード・ms時刻はブックに無いので、区分は管理番号の頭から、時刻は送信日時から作る（sentRow の注記を見よ）
const SENT_ID = '1VWgJyYhFYTujk2V-TWvGyOFD574UjualJUHBFs2V3nI';
let sentMemo = null, shopNames = null;
async function readSent(must = false) {
  if (sentMemo) return sentMemo;
  if (!shopNames) { try { const j = JSON.parse(fs.readFileSync('shops.json', 'utf8')); shopNames = [...Object.keys(j.shopify || {}), ...Object.keys(j.sitemap || {})]; } catch { shopNames = []; } }
  const mat = new Map(); for (const r of await read(OUT, "'渡す材料'!A2:D", false)) if (r[0] && r[3]) mat.set(String(r[0]), String(r[3]));
  const rows = await read(SENT_ID, "'Untitled'!A2:G", must);   // タブ名は Apps Script 側の作りのまま「Untitled」
  const scr = (await read(SENT_ID, "'画面操作'!A2:F", false)).map(screenOpRow).filter(Boolean);   // 画面操作（停止・再開・値段変更）の記録も同じ形で足す（タブが無ければ空）。送信記録に残らない画面の操作を、関門と集計が API 送信と同じに扱えるようにする
  return sentMemo = [...rows.filter(r => r[0]).map(r => sentRow(r, mat.get(String(r[1] || '')), shopNames)), ...scr];
}
const base = u => String(u || '').split(/[?#]/)[0].replace(/\/$/, '').toLowerCase(), handle = u => (String(u || '').match(/\/products\/([^?#/]+)/) || [])[1];
const ALIAS = { 'G&B': 'G_and_B', 'BRUNA ROSSO': 'BRUNA_ROSSO', 'le Noir': 'le_Noir', 'Le Noir': 'le_Noir' };

// 送った物がBUYMAで本当に反映されたかを、件数だけ出す（受け付け＝反映ではないため）
async function check() {
  const hook = await readHook(true), sent = [...(await read(OUT, "'送信記録'!A2:I")).filter(r => /^20/.test(String(r[6]))), ...(await readSent(false)).filter(s => s.ok).map(s => ['', s.kind, s.id, s.ref, s.sku, s.price, '201', s.uid, s.at])], n = {}, bump = k => { n[k] = (n[k] || 0) + 1; };   // 送信済み集計は Apps Script 経路の分も数える（応答コードが無いので、受け付けられた物を 201 扱いで足す）
  for (const r of sent) { const at = num(r[8]) - 60000, hit = hook.filter(h => Date.parse(h[0]) > at && ((r[2] && String(h[4] || '').replace(/\.0$/, '') === String(r[2])) || (r[3] && h[3] === r[3]) || (r[7] && h[2] === r[7]))).pop();
    const price = hit && Number((String(hit[6]).match(/"price":(\d+)/) || [])[1]); bump(r[1] + '：' + (!hit ? '結果待ち' : /"errors"/.test(hit[6] || '') && !hit[5] ? '失敗 ' + ((String(hit[6]).match(/\["([^"]{1,60})"/) || [])[1] || '') : hit[5] + (r[1] === '変更' ? (price === num(r[5]) ? '・値段も一致' : '・値段が違う') : ''))); }
  say('送った物の結果 ' + JSON.stringify(n));
}
// カタログ画像の試し：決めた1件だけを出す（12/16 7:59 陽貴さん「はい、1件だけ本番のBUYMAに出品して試してよいです」）。2回目は送らない。中身と値段は表にだけ書く
async function tameshi(x, set) {
  if (NO_FETCH) return say('試し：取得なし（試し）のため取りにも送りにも行かない（PRESENCE_NO_FETCH=1）');
  const imgs = String(process.env.IMGS || '').split(/[\s,]+/).filter(Boolean), put = (a, b) => append(OUT, '試し出品', ['時刻', '項目', '中身'], [[jst(), a, b]]);
  if (!x) return say('試し：候補に無い（在庫切れか対象外）ので出さない');
  if (!imgs.length || imgs.some(u => !u.startsWith('https://cdn-catalog-images.buyma.com/item/'))) return say('試し：カタログ以外の画像が混ざっているので出さない');
  if ((await read(OUT, "'試し出品'!A2:C", false)).some(r => r[1] === '送信')) return say('試し：もう1件送っているので出さない');
  if ((await read(OUT, "'送信記録'!A2:I", false)).some(r => r[1] === '新規' && N(r[4]) === N(x.sku))) return say('試し：同じ品番を前に送っているので出さない');
  if ((await readSent(false)).some(s => s.kind === '新規' && s.tried && N(s.sku) === N(x.sku))) return say('試し：同じ品番を前に送っているので出さない（送信済みブック）');   // Apps Script 経路で送った物も二重送信の関門にかける（「未送信」の行は送っていないので除く）
  const r = await fetch(`https://www.buyma.com/r/${encodeURIComponent(x.sku)}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
  if (r.status !== 200) return say(`試し：最安が読めない（${r.status}）ので出さない`);
  const m = buymaSearch(await r.text(), x.sku, x.brand); if (!m.min) return say('試し：他店の値段が取れないので出さない');
  const j = judge(x.cost, m, set, multOf(x.sku)); if (j.no) return say('試し：' + j.no + 'ので出さない');
  const product = buildProduct({ ...x, ...j, images: imgs }).product; await put('計画', JSON.stringify({ 品番: x.sku, 店: x.shop, URL: x.url, 他店最安: m.min, 他店の数: m.cnt, 値段: j.price, 原価: x.cost, 利益: j.profit, サイズ: x.sizes, 商品名: product.name, 画像: product.images.length }));
  if (process.env.MODE !== 'yes') return say('試し：計画だけ書いた（送っていない）');
  const kv = await read(RAW, "'送信の合言葉'!A1:A2"), q = JSON.parse(await (await fetch(`${kv[1][0]}?op=ghjobs&n=0&key=${encodeURIComponent(kv[0][0])}`, { signal: AbortSignal.timeout(90000) })).text()); if (q.halt || !q.token) return say('試し：鍵をもらえない');
  await put('送信', product.reference_number); const p = await fetch('https://personal-shopper-api.buyma.com/api/v1/products.json', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Buyma-Personal-Shopper-Api-Access-Token': q.token }, body: JSON.stringify({ product }), signal: AbortSignal.timeout(60000) }), t = await p.text();
  await append(OUT, '送信記録', ['時刻', '区分', '商品ID', '管理番号', '品番', '値段', '応答', '受付番号・理由', '時刻(ms)'], [[jst(), '新規', '', product.reference_number, x.sku, j.price, p.status, t.slice(0, 300), Date.now()]]); await put('応答', p.status + ' ' + t.slice(0, 300)); say(`試し：1件送った・応答 ${p.status}`);
  for (let i = 0; i < 12; i++) { await sleep(15000); hookMemo = null; const h = (await readHook(false)).filter(z => z[3] === product.reference_number && Date.parse(z[0]) > Date.now() - 36e5).pop(); if (h) { await put('BUYMAの結果', `${h[4] || ''} ${h[5] || ''} ${/"errors"/.test(h[6] || '') ? String(h[6]).slice(0, 300) : ''}`); say(`試し：BUYMAの結果 ${h[5] || '失敗'}`); if (h[5] !== 'in_review') return; } }
}
async function main() {
  if (process.env.LIVE === 'check') return check();
  if (LIVE === 'yes') await check().catch(() => {});
  const conf = Object.fromEntries((await read(OUT, "'設定'!A2:B")).map(r => [r[0], r[1]]));
  const cap = num(conf['出品の上限']) || 5000, set = { min: num(conf['最低利益']) ?? 1000, maxRate: num(conf['利益の上限割合']) || 0.4 };
  const shops = {}, fx = {}; let rates = {}; const banned = ['CONVERSE'];
  for (const [k, v] of await read(MASTER, "'設定'!A2:B")) {
    let m; if ((m = String(k || '').match(/^仕入れ先\s+(.+)$/))) { try { shops[m[1].trim()] = JSON.parse(v); } catch { } }
    else if ((m = String(k || '').match(/^為替\s+(.+)$/))) { if (num(v) !== null) fx[m[1].trim()] = num(v); }
    else if (k === '関税率（カテゴリ別）') for (const x of String(v).matchAll(/"r":\s*([\d.]+),\s*"k":\s*"([^"]+)"/g)) rates[x[2]] = Math.max(rates[x[2]] || 0, +x[1]);
    else if (k === '禁止ブランド') for (const b of String(v || '').split(/[、,\n]/)) if (b.trim()) banned.push(b.trim().toUpperCase());
  }
  // 為替：毎日の実際のレート×1.0363（UECの計算と同じ。ANTONIOLI はユーロの1.10倍）。今使っている値から2%以上ずれた時だけ入れ替える（11/18 陽貴さん「はい」の決まり。係が12/02に止まってから手つかずだった）
  try {
    const FH = ['時刻', 'USD', 'EUR', 'GBP', 'CAD', 'ANTONIOLI', '時刻(ms)'], K = ['USD', 'EUR', 'GBP', 'CAD', 'ANTONIOLI'], old = (await read(OUT, "'為替'!A2:G", false)).filter(x => num(x[6])).sort((a, b) => num(b[6]) - num(a[6]))[0]; if (old) K.forEach((k, i) => { if (num(old[i + 1])) fx[k] = num(old[i + 1]); });
    const q = (JSON.parse(await (await guardedFetch('https://open.er-api.com/v6/latest/JPY', { signal: AbortSignal.timeout(30000) })).text()) || {}).rates || {}, now = fxNext(q); if (!now) throw new Error('レートが取れない');
    const off = K.filter(k => !fx[k] || Math.abs(now[k] / fx[k] - 1) >= 0.02); if (off.length) { off.forEach(k => { fx[k] = now[k]; }); if (off.includes('EUR')) fx.ANTONIOLI = now.ANTONIOLI; await append(OUT, '為替', FH, [[jst(), ...K.map(k => fx[k]), Date.now()]]); }
    say(`為替 ドル${fx.USD}・ユーロ${fx.EUR}・ポンド${fx.GBP}・カナダドル${fx.CAD}（今日の値 ${K.slice(0, 4).map(k => now[k]).join('・')}）${off.length ? '入れ替えた：' + off.join('・') : 'ずれは2%未満'}`);
  } catch (e) { say('為替は前の値のまま：' + String(e && e.message || e).slice(0, 80)); }
  const cfg = JSON.parse(fs.readFileSync('shops.json', 'utf8')), names = [...Object.keys(cfg.shopify), 'THEBS', 'LN-CC'].filter(s => shops[s] && !FORBIDDEN_SHOPS.has(s));
  const brandId = new Map((await read(OUT, "'ブランド'!A2:B")).map(r => [r[0], Number(r[1])]));
  const tabs = new Set((await api.spreadsheets.get({ spreadsheetId: POOL, fields: 'sheets.properties.title' })).data.sheets.map(s => s.properties.title));
  const rawState = Object.fromEntries((await read(RAW, "'状態'!A2:I")).map(r => [r[0], r]));
  const gap = {}, why = {}, bump = k => { why[k] = (why[k] || 0) + 1; };
  const byUrl = new Map(), byShopSku = new Map(), best = new Map(), shopInfo = {}; let seen = 0;
  // italist の出品中の読み直し（.js）を使う。12/17 4:18に値段が表と同じ 468件／483件（97%）を確かめた。表より新しく、値段の違いが半分未満の時だけ。2割を超えて「在庫なし」なら読み違いの疑いなので使わない
  const yomiOld = true ? (await read(OUT, "'出品中の読み直し'!A2:H", false)).filter(x => x[0] && num(x[4]) && Date.now() - num(x[4]) < 24 * 36e5) : [], yomiOk = yomiOld.length > 50 && yomiOld.filter(x => x[2] === 'なし' && x[7] === 'あり').length <= yomiOld.length * 0.2; let yomiUse = 0;
  for (const s of names) {
    const detail = new Map();
    if (cfg.shopify[s]) for (const r of await read(RAW, `'S_${s}'!A2:P`)) detail.set(r[1], { name: r[3], type: r[4] + ' ' + r[5], sizes: String(r[10] || '').split('/').filter(Boolean), stock: r[11], url: r[12], price: num(r[8]) ?? num(r[7]), cur: r[14], images: String(r[15] || '').split(' ').filter(Boolean), at: r[13] });
    else for (const r of await read(LEDGER, `'L_${s}'!A2:M`, false)) { let z = []; try { z = JSON.parse(r[12] || '[]'); } catch { } const sizes = (Array.isArray(z) ? z : Object.keys(z)).filter(x => !(x && typeof x === 'object' && x.ok === 0)).map(x => x && typeof x === 'object' ? String(x.size || x.s || '') : String(x)).filter(Boolean); detail.set(base(r[2]), { name: r[4], type: [r[8], r[9], r[10]].join(' '), sizes, images: String(r[11] || '').split(' ').filter(Boolean) }); }
    if (s === 'italist' && yomiOk) for (const x of yomiOld) { const d = detail.get(x[0]); if (!d || (hoursAgo(d.at) ?? 0) * 36e5 < Date.now() - num(x[4])) continue; const y = num(x[1]); if (x[2] === 'なし') d.stock = 'なし'; else if (y && d.price && Math.abs(y / d.price - 1) < 0.5) { d.price = y; d.stock = 'あり'; if (x[3]) d.sizes = String(x[3]).split('/').filter(Boolean); } else continue; d.at = jst(num(x[4])); yomiUse++; }
    shopInfo[s] = { n: detail.size, complete: !!cfg.shopify[s] && rawState[s] && rawState[s][1] === 'はい' && detail.size > 100 && detail.size >= (num(rawState[s][2]) || 0) * 0.95, detail };
    if (!tabs.has('P_' + s)) { bump('候補の表が無い店'); continue; }
    for (const r of await read(POOL, `'P_${s}'!A2:R`)) {
      seen++; const sku = String(r[3] || '').trim(), url = r[1]; if (!url) continue;
      const d = detail.get(cfg.shopify[s] ? handle(url) : base(url)) || {};
      const it = { shop: s, sku, url, brand: r[4] || '', name: r[5] || '', price: num(r[9]) ?? num(r[8]), cur: String(r[11] || d.cur || '').trim(), stock: String(d.stock || r[13] || '').trim(), sizes: d.sizes && d.sizes.length ? d.sizes : String(r[12] || '').split('/').filter(Boolean), images: d.images || [], type: d.type || '', dname: d.name || '', isNew: !!r[17] };
      // 値段と通貨は、店の商品リストを直接読んだ表（S_）の組をそのまま使う。前は値段と通貨を別の表から取り、Feuille_Shop のドルをカナダドルとして計算して原価が約3割低かった（12/16 19時）
      if (d.price && d.cur && (hoursAgo(d.at) ?? 999) < 72) { const g = gap[s] = gap[s] || [0, 0, 0, '']; g[0]++; if (it.cur && it.cur !== d.cur) { g[1]++; g[3] = it.cur + '→' + d.cur; } else if (it.price && Math.abs(it.price / d.price - 1) > 0.02) g[2]++; it.price = d.price; it.cur = d.cur; }
      byUrl.set(s + '|' + base(url), it); if (N(sku)) byShopSku.set(s + '|' + N(sku), it);
      if (!N(sku)) { bump('品番が取れない'); continue; } if (N(sku).length < 6) { bump('品番が短い'); continue; }
      if (it.stock !== 'あり' || it.price === null) { bump('在庫なし・値段なし'); continue; }
      if (banned.some(b => it.brand.toUpperCase().includes(b))) { bump('禁止ブランド'); continue; }
      const br = blockReason(s, sku, it.brand, it.name + ' ' + it.dname); if (br) { bump(br); continue; }
      const age = hoursAgo(d.at); if (cfg.shopify[s] && (age === null || age > 72)) { bump(age === null ? '店で見た時刻が分からない' : '店で見たのが3日より前'); continue; }
      const bid = brandId.get(N(it.brand)); if (!bid) { bump('BUYMAにブランド番号が無い'); continue; }
      const c = classify(it.dname && !/^(donna|uomo)$/i.test(it.name) ? it.name + ' ' + it.dname : it.dname || it.name, url, it.type + ' ' + it.name, s);
      if (c.no) { bump(c.no); continue; } if (!c.col) { bump('色が決まらない'); continue; } if (ngLike(it.brand, c.label, c.col[0])) { bump('非承認と同じブランド・種類・色'); continue; }
      if (!it.images.length) { bump('画像が無い'); continue; } if (it.images.some(farfetchImage)) { bump('画像がFARFETCHの形'); continue; } if (!it.sizes.length && !c.free) { bump('サイズが無い（服・靴）'); continue; }
      const cost = costOf(s, shops[s], it.price, it.cur, c.duty, fx, rates); if (cost === null) { bump('原価が出せない'); continue; }
      const x = { ...it, brandId: bid, brandName: it.brand, cat: c.id, label: c.label, col: c.col, cost, area: shops[s].area }, k = N(sku), b = best.get(k); if (!b || cost < b.cost) best.set(k, x);
    }
  }
  say(`仕入れ先 ${names.length}店・見た商品 ${seen}件 → 出せる形の候補 ${best.size}件（品番の重なりなし）`);
  if (yomiUse) say(`italist の出品中の読み直しを使った ${yomiUse}件`); say('候補から外した理由 ' + JSON.stringify(why)); say('値段の出どころの直し［見た・通貨が違った・値段が2%超違った・通貨］ ' + JSON.stringify(gap));
  { const old = names.filter(s => cfg.shopify[s]).map(s => [s, hoursAgo((rawState[s] || [])[6])]).filter(x => x[1] === null || x[1] > 30); if (old.length) say('【注意】店の表が30時間より古い：' + old.map(x => `${x[0]} ${x[1] === null ? '不明' : Math.round(x[1]) + '時間'}`).join('・')); }
  if (best.size < 500) throw new Error('候補が少なすぎる。仕入れ先の表が壊れている疑いのため、計画を書かずに止める');
  // 候補の一覧だけを表に書いて終わる（kouho.yml から手で起動した時だけ。BUYMAへは何も送らない。12/16 カタログとの照合用）
  if (process.env.KOUHO) { await replaceAll(OUT, '候補品番', ['品番(正規化)', '品番', '仕入れ先', 'ブランド番号', '色番号', '種類番号', '原価'], [...best].map(([k, x]) => [k, x.sku, x.shop, x.brandId, x.col[1], x.cat, x.cost])); return say(`候補の一覧を書いた ${best.size}件`); }
  // カタログにある候補（品番・ブランド・色が一致した物）。ここでは他店の値段を確かめて件数を出すだけで、新規には入れない（12/16）
  const catKey = new Set((await read(OUT, "'カタログ一致'!A2:A", false)).map(r => r[0])), catBest = new Map([...best].filter(([k]) => catKey.has(k)));
  if (process.env.TOROKU) { const Z = (await import('node:zlib')).inflateRawSync(Buffer.from(fs.readFileSync('catalog-match.txt', 'utf8').trim(), 'base64')), L = await read(OUT, "'候補品番'!A2:A"), hit = L.filter((r, i) => (Z[i >> 3] >> (i & 7)) & 1).map(r => [r[0]]); if (L.length !== num(process.env.TOROKU)) return say(`候補の一覧の行数が違う（${L.length}）ので書かない`); await replaceAll(OUT, 'カタログ一致', ['品番(正規化)'], hit); return say(`カタログ一致を書いた ${hit.length}件`); }
  // 出品を止めている店の分も含めた候補の全部（12/16 15:39 陽貴さん「候補の値段の確認は全てプログラムに」）。値段を確かめて件数を出すだけで、ここから出品はしない
  const allBest = new Map(best);
  if (process.env.TAMESHI) return tameshi(best.get(N(process.env.TAMESHI)), set);
  { let z = 0; for (const [k, v] of best) if (imageNgShop(v.shop)) { best.delete(k); z++; } if (z) say(`画像が使えない店で新規を止めている店 ${names.filter(s => imageNgShop(s)).length}店・候補 ${z}件（出品中の物はそのまま続ける）`); }

  // 今の出品：仕入れ先の今の値段・在庫を当てる
  let cur = (await read(OUT, "'今の出品'!A2:M")).filter(r => r[0]).map(r => ({ id: r[0], ref: r[1], sku: r[2] || '', brand: r[3], name: r[4], shop: ALIAS[r[5]] || r[5] || '', url: r[6], now: num(r[7]), old: num(r[8]), view: num(r[9]) || 0, wish: num(r[10]) || 0, cart: null, pub: r[12] || '' }));   // カートは取得できないので未取得（null）。「今の出品」のカート列は古い写しのため読まない（2026-12-20 論点7）
  if (cur.length < 1000) throw new Error('今の出品が読めていない疑いのため止める');
  // 結果の表が読めない間は、計画は控えの一覧で出す。本番（yes）は結果を確かめられないので始めない
  const hook = API_LOG ? await readHook(LIVE === 'yes') : []; if (!hook.length) { say('BUYMAからの結果の表が読めない（計画だけ続ける）'); if (LIVE === 'yes') throw new Error('結果の表が読めないので本番を始めない'); }
  const ngNew = hook.filter(h => h[4] && h[5] && !/^(public|buyer_suspended|in_review|draft|deleted|expired|sold_out)$/.test(h[5]) && Date.now() - Date.parse(h[0]) < 864e5).map(h => h[5]);
  const rec = reconcile(cur, hook); cur = rec.cur; for (const c of cur) c.shop = ALIAS[c.shop] || c.shop;
  // 画面操作（送信済みブック「画面操作」タブ）が土台より後にある出品は、土台が古い（画面で直した内容は土台に残らない）。色の判定では土台を使わずタイトルに倒す（2026-12-21 20:02 Claude決定。値段で土台を使わない決まりと同じ考え方）
  const scrAt = screenOpLatest(await readSent(false)), staleBase = c => baseStaleByScreenOp(c.baseAt, scrAt.get(String(c.id)));
  { const n = cur.filter(c => c.raw && staleBase(c)).length; if (n) say(`土台より後の画面操作がある出品 ${n}件（色の判定では土台を使わずタイトルで読む）`); }
  // 停止を送って受け付けられたのに、BUYMAからの結果がまだ届いていない出品は、この回では触らない（値段の変更で公開に戻すのを防ぐ。12/16 7:45）
  { const lastSend = new Map(), lastStopAt = new Map(), timed = []; for (const r of await read(OUT, "'送信記録'!A2:I", false)) if (r[2] && /^20[01]$/.test(String(r[6]))) timed.push([num(r[8]) || jstMs(r[0]), String(r[2]), r[1]]); for (const s of await readSent(false)) if (s.ok && s.id) timed.push([s.at, s.id, s.kind]); timed.sort((a, b) => a[0] - b[0]); for (const [at, id, kind] of timed) { lastSend.set(id, kind); if (kind === '停止') lastStopAt.set(id, at); }
    // 今の一覧（実物）で出品中の物は、送信記録が停止でも外さない（2026-12-19。画面で公開へ戻した物が、送信記録だけを見て材料表から消える取り合いの直し。判定の本体は stopGate）。一覧が読めない・極端に少ない時はこの関門には使わず、知らせの時刻による守り（stopGate の2つ目）に任せる
    const listedNow = new Set(); try { const lr = await read(OUT, "'今の一覧'!A2:I", false); if (lr.length >= 1000) for (const r of lr) if (r[0] && r[7] === '出品中') listedNow.add(String(r[0]).replace(/\.0$/, '')); else if (lr.length) say(`今の一覧が ${lr.length}行しかないので、実物で守る関門は使わない`); } catch { say('今の一覧が読めないので、実物で守る関門は使わない'); }
    const g = stopGate(cur, lastSend, lastStopAt, rec.bad, listedNow, rec.live); cur = g.keep; if (g.drop.length) say(`最後に停止を送ったので触らない出品 ${g.drop.length}件`); if (g.savedListed.length || g.savedRestored.length) say(`停止を送ったが実物は出品中なので残した出品 ${g.savedListed.length + g.savedRestored.length}件（今の一覧 ${g.savedListed.length}件・停止より後の公開の知らせ ${g.savedRestored.length}件）`); }   // 「最後に送った物」は両経路の記録を時刻順に並べて決める。Apps Script 経路で停止した物も触らないし、再開した物は触ってよい
  say(`BUYMAからの結果を反映：増えた ${rec.add}・減った ${rec.del}・値段が変わった ${rec.upd} → 今の出品 ${cur.length}件`);
  // 反応（閲覧・ほしいもの）：公開の商品ページから読み直した新しい数字を使う（12/15 22:18 陽貴さん「進めて」）
  const RXH = ['商品ID', '閲覧', 'ほしいもの', 'カート', '時刻(ms)'], rx = new Map(), putRx = x => { const o = rx.get(String(x[0])); if (x[0] && num(x[4]) && (!o || num(o[4]) <= num(x[4]))) rx.set(String(x[0]), x); };
  (await read(OUT, "'反応'!A2:E", false)).forEach(putRx); const useRx = () => { for (const c of cur) { const x = rx.get(String(c.id)); if (x) { c.view = num(x[1]) || 0; c.wish = num(x[2]) || 0; c.cart = null; } } }; useRx();   // カートは未取得（null）で固定。反応タブのカート列は過去の写しが残っていても使わない
  // 注文：新しい注文と、状態が変わった注文だけを「注文」タブへ（原価は計画を出した後に足す。お客様の情報は書かない）
  const orders = ordersOf(hook);
  // 送って失敗した品と、結果待ちの品は、すぐには送り直さない
  for (const [ref, b] of rec.bad) if (Date.now() - b.at < 7 * 864e5 && !/ブランド/.test(b.why)) for (const [k, x] of best) if (`${x.shop}-${k}` === ref) { best.delete(k); bump('前に送って失敗'); }
  // Apps Script 経路で送った新規も結果待ちに数え、候補から外す（両経路の行を時刻順に並べ、同じ品番は新しい方を残す）
  const sent = new Map([...(await read(OUT, "'送信記録'!A2:I", false)), ...(await readSent(false)).filter(s => s.kind === '新規' && s.tried).map(s => ['', '新規', s.id, s.ref, s.sku, s.price, s.ok ? '201' : '422', s.uid, s.at])].filter(r => r[1] === '新規' && Date.now() - num(r[8]) < 2 * 864e5).sort((a, b) => num(a[8]) - num(b[8])).map(r => [N(r[4]), r])); let wait = 0; const haveK = new Set(cur.map(c => N(c.sku))); for (const [k, r] of sent) { if (!haveK.has(k) && /^20/.test(String(r[6])) && Date.now() - num(r[8]) < 6 * 36e5) wait++; /* 止めたTHEBSの111件を「結果待ち」と数え、枠が埋まったと見て55件を止める候補にしていた（12/17 4:20）。結果は数分で届くので6時間より前は数えない */ best.delete(k); }
  const catName = new Map(CAT.flatMap(x => [[x[1], x[3]], [x[2], x[3]]]).filter(x => x[0])), catNg = {}; let catSeen = 0;   // 種類の間違いを数えるだけ（直しは送らない。12/16 22:35）
  const sk = {}, noCost = {}, bump2 = k => { noCost[k] = (noCost[k] || 0) + 1; };
  for (const c of cur) {
    if (!c.shop) { const p = String(c.ref || '').split('-')[0], q = ALIAS[p] || p; if (shopInfo[q]) c.shop = q; }   // 画面から出した物は、知らせに店の名前が入らない。管理番号の頭から店を決める（12/16 9:06 に試し出品を止めた原因）
    const info = shopInfo[c.shop]; if (!info) { c.state = 'stop'; c.why = '仕入れ先をプログラムで読めない'; continue; }   /* 12/15 19:22 陽貴さん「はい」：本番を始める時に停止（削除ではない） */
    const it = byUrl.get(c.shop + '|' + base(c.url)) || byShopSku.get(c.shop + '|' + N(c.sku)), d = cfg.shopify[c.shop] ? info.detail.get(handle(c.url)) : null;
    const stock = (d && d.stock) || (it && it.stock) || ''; c.m_stock = stock; c.m_sizes = d && d.sizes ? d.sizes.join('/') : ''; c.m_price = it && it.price !== null && it.price !== undefined ? it.price : d && d.price; c.m_cur = (it && it.cur) || (d && d.cur) || ''; c.m_at = d && d.at || '';
    if (stock === 'なし') { c.state = 'stop'; c.why = '仕入れ先で在庫なし'; continue; }
    if (!it && !d) { if (info.complete && handle(c.url)) { c.state = 'stop'; c.why = '仕入れ先から消えた'; } else { c.state = 'hold'; c.why = '仕入れ先の今の値段が取れない'; } continue; }
    const k = classify((it && it.name || '') + ' ' + (d && d.name || c.name || ''), c.url, d && d.type || it && it.type || '', c.shop);
    if (c.raw && k.id) { const was = Number((String(c.raw).match(/"category_id":(\d+)/) || [])[1]); if (was) { catSeen++; if (was !== k.id) { const w = `${catName.get(was) || was}→${k.label}`; catNg[w] = (catNg[w] || 0) + 1; } } }
    const price = it && it.price !== null ? it.price : d && d.price; c.cost = price ? costOf(c.shop, shops[c.shop], price, (it && it.cur) || (d && d.cur), k.duty, fx, rates) : null;
    if (c.cost === null) c.cost = c.old; if (!c.cost) { const cu = (it && it.cur) || (d && d.cur) || ''; c.state = 'hold'; c.why = '原価が分からない'; bump2(`${c.shop}：${!price ? '値段なし' : !cu ? '通貨なし' : cu !== 'JPY' && !fx[cu] ? cu + 'の為替なし' : '関税か送料'}`); continue; }
    if (d && d.stock === 'あり' && d.sizes && d.sizes.length && (hoursAgo(d.at) ?? 999) < 72) c.fix = sizeFix(c.raw, d.sizes) || sizeRebuild(c.raw, d.sizes); if (c.shop === 'JULIAN' && d) c.szok = sizeRebuilt(c.raw, d.sizes);
    { const z = !d ? '店の表に無い' : d.stock !== 'あり' ? '在庫なし' : sizeKind(c.raw, d.sizes); sk[z] = (sk[z] || 0) + 1; }
    if (!N(c.sku) && it) c.sku = it.sku; if (!N(c.sku)) { c.state = 'hold'; c.why = '品番が分からない'; }
  }

  // つなぎ（2026-12-25 Claude）：仕入れ先の今の在庫と値段だけで、止める物・値段が合わなくなった物を出す。BUYMAのページは読まない（tsunagi.yml は PRESENCE_NO_FETCH=1 で動かす）。ここでは表に書くだけで、何も送らない
  if (process.env.TSUNAGI) {
    for (const sh of names) { const xs = cur.filter(c => c.shop === sh), g = xs.filter(c => c.why === '仕入れ先から消えた'); if (g.length >= 5 && g.length > xs.length * 0.3) for (const c of g) { c.state = 'hold'; c.why = '店の表とまとめて合わない（確かめが要る）'; } }
    const kubun = c => {
      const h = c.m_at ? hoursAgo(c.m_at) : null, old = h !== null && h > 30;
      if (c.state === 'stop' && c.why === '仕入れ先で在庫なし') return old ? '確かめる：在庫なしだが見たのが古い' : '止める：仕入れ先で売り切れ';
      if (c.state === 'stop') return '確かめる：' + c.why;
      if (c.state === 'hold') return '確かめる：' + c.why;
      if (!c.now) return '確かめる：今の売り値が分からない';
      const g = profitOf(c.now, c.cost); c.g = g;
      if (old) return '確かめる：見たのが30時間より前';
      return g < 0 ? '値上がり：今の売り値だと赤字' : g <= 1000 ? '値上がり：利益が1,000円以下' : 'そのまま';
    };
    const n = {}, m = {}, rows = []; for (const c of cur) { const k = kubun(c); n[k] = (n[k] || 0) + 1; (m[c.shop || '不明'] ??= {})[k.split('：')[0]] = ((m[c.shop || '不明'] || {})[k.split('：')[0]] || 0) + 1; if (k !== 'そのまま') rows.push([k, c.id, c.shop || '', c.sku || '', c.name || '', c.now ?? '', c.old ?? '', c.cost ? Math.round(c.cost) : '', c.g ?? '', c.m_stock || '', c.m_price ?? '', c.m_cur || '', c.m_at || '', c.view || 0, c.wish || 0, c.url || '']); }
    rows.sort((a, b) => a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0);
    const tot = Object.values(n).reduce((a, x) => a + x, 0); if (tot !== cur.length) throw new Error('内訳の合計が合わない');
    await replaceAll(OUT, 'つなぎ', ['区分', '商品ID', '仕入れ先', '品番', '商品名', '今の売り値', '前の原価', '今の原価', '今の利益', '在庫', '仕入れ値', '通貨', '仕入れ先を見た時刻', '見られた回数', 'ほしい', '仕入れ先のページ', '書いた時刻 ' + jst()], rows);
    if (process.env.TEISHI_FILE) {   // 自動の停止へ渡す一覧（2026-12-26 陽貴さんの指示）。売り切れだけ。出品の5％を超えたら店の読み取りの故障を疑い、渡さない
      const t = rows.filter(r => r[0] === '止める：仕入れ先で売り切れ'), many = t.length > cur.length * 0.05;
      (await import('node:fs')).writeFileSync(process.env.TEISHI_FILE, many ? '' : t.map(r => [r[1], r[2], r[3]].join(',') + '\n').join('')); if (many) { say(`売り切れが ${t.length}件で多すぎるため、停止へ渡さない`); process.exitCode = 1; } }
    say(`つなぎ：今の出品 ${cur.length}件の内訳 ${JSON.stringify(n)}`); say('つなぎ：店ごと ' + JSON.stringify(m)); return;
  }

  // 注文の一覧は orders.mjs が公式の受注APIから書く。ここでは注文の確認が止まっていないかだけを見張る
  { const b = (await read(OUT, "'動作'!A2:C", false))[0] || [], h = num(b[1]) ? (Date.now() - num(b[1])) / 36e5 : null; say(`窓口の記録にある注文 ${orders.length}件・注文の確認は ${h === null ? '記録なし' : Math.round(h * 60) + '分前'}`); if (h === null || h > 2) await append(ORD, '注文', ['知らせの時刻', '取引ID', '状態', '商品ID', '仕入れ先', '品番', '商品名'], [[jst(), '注文の確認', '異常', '', '', '', '注文の確認が2時間以上動いていない']]).catch(() => { }); }
  say('サイズごとの在庫の対象 ' + JSON.stringify(sk));
  { const e = Object.entries(catNg).sort((a, b) => b[1] - a[1]); say(`種類の違い：見た ${catSeen}件・今の決め方と違う ${e.reduce((a, x) => a + x[1], 0)}件 ${JSON.stringify(Object.fromEntries(e.slice(0, 25)))}`); }
  { const z = {}; for (const c of cur) z[c.shop || '不明'] = (z[c.shop || '不明'] || 0) + 1; say('店ごとの今の出品 ' + JSON.stringify(Object.fromEntries(Object.entries(z).sort((a, b) => b[1] - a[1])))); }
  if (Object.keys(noCost).length) say('原価が分からない理由 ' + JSON.stringify(noCost));
  // 1つの店の出品がまとめて「消えた」になる時は、店の表の形が変わった疑い。止めずにそのまま残す（12/15 SNSの53件が全部これになった）
  for (const sh of names) { const xs = cur.filter(c => c.shop === sh), g = xs.filter(c => c.why === '仕入れ先から消えた'); if (g.length >= 5 && g.length > xs.length * 0.3) for (const c of g) { c.state = 'hold'; c.why = '店の表とまとめて合わない（確かめが要る）'; } }

  // 他店の最安：新しい順に1つ。今の出品→良さそうな候補の順に、持ち時間いっぱい確かめる
  const H = ['品番(正規化)', '品番', '他店最安', '件数', '最安の店', '時刻(ms)', '時刻(JST)', '色番号を省いた出品の最安'], minOf = new Map(), everMin = new Map();   // everMin：何日前でも、1回でも確かめた結果。全候補の一巡は1回で済ませ、5日ごとに最初からやり直さない
  // 12/16 21:50：他店の数え方を直した（kakunin.mjs）。古い数え方の結果は、安い他店を見落としている。今の出品は全部数え直し、終わるまで値段を動かさない。候補は利益が出ると見た物だけ数え直す（直すと他店の最安は下がるだけなので、利益が無い物は無いまま）
  const v2 = m => !!m && m.near === V2;
  const put = r => { const at = num(r[5]); if (!r[0] || !at || /応答(?!404)/.test(r[4] || '')) return; { const e = everMin.get(r[0]); if (!e || (e.at < at && !(v2(e) && num(r[7]) !== V2)) || (num(r[7]) === V2 && !v2(e))) everMin.set(r[0], { min: num(r[2]) || 0, cnt: num(r[3]) || 0, at, near: num(r[7]) }); } if (Date.now() - at > 5 * 864e5) return; const o = minOf.get(r[0]); if (!o || (o.at < at && !(v2(o) && num(r[7]) !== V2)) || (num(r[7]) === V2 && !v2(o))) minOf.set(r[0], { min: num(r[2]) || 0, cnt: num(r[3]) || 0, at, near: num(r[7]) }); };
  (await read(LEDGER, "'最安_結果'!A2:F", false)).forEach(put); { let z = await read(OUT, "'最安'!A2:H", false); if (!z.length) z = await read(OUT, "'最安'!A2:F", false); z.forEach(put); }   // 列がまだ足りない時は前の形で読む
  // 売れ筋からの逆引き（12/15 21:59 陽貴さん「BUYMA売れ筋から逆引きは？」。11/19に決めた「人気順の上位240位に同じ品番があるか」の物差し）
  // カテゴリごとの人気順の上位3ページを1日1回読み、商品名に入っている品番をうちの品番と突き合わせる。当たった物は先に最安を確かめ、点数に3点足す。ここで失敗しても本体は止めない
  let hot = new Set(), hotStop = '';
  if (NO_FETCH) say('売れ筋の逆引き：試し（取得なし）のため取りに行かない（PRESENCE_NO_FETCH=1）');
  else try {
    const ids = [...new Set(CAT.flatMap(c => [c[1], c[2]]).filter(Boolean))], got = new Map(); for (const x of await read(OUT, "'人気'!A2:D", false)) { const k = x[0] + '_' + x[1]; if (!got.has(k) || num(got.get(k)[2]) < num(x[2])) got.set(k, x); }
    const todo = [1, 2, 3].flatMap(g => ids.map(i => [i, g])).filter(([i, g]) => { const o = got.get(i + '_' + g); return !o || Date.now() - num(o[2]) > 864e5; }).slice(0, 110), add = []; let bad = 0;
    for (const [i, g] of todo) { if (left() < 30 * 60000 || bad >= 5) break; let st = 0, b = ''; try { const x = await guardedFetch(`https://www.buyma.com/r/-C${i}${g > 1 ? '_' + g : ''}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); st = x.status; b = st === 200 ? await x.text() : ''; } catch { }
      if (st === 403 || st === 429) { hotStop = `BUYMAが${st}を返したので止めた`; break; } if (st !== 200) bad++; else { bad = 0; const row = [i, g, Date.now(), hotWords(b).join(' ').slice(0, 45000)]; add.push(row); got.set(i + '_' + g, row); } await sleep(2500); }
    if (add.length) await append(OUT, '人気', ['カテゴリ', 'ページ', '時刻(ms)', '品番らしい文字'], add);
    const words = new Set([...got.values()].filter(x => Date.now() - num(x[2]) < 3 * 864e5).flatMap(x => String(x[3] || '').split(' ').filter(Boolean))); hot = hotMatch(words, [...best.keys(), ...cur.map(c => N(c.sku))]);
    say(`売れ筋の逆引き：今回読んだ ${add.length}ページ・品番らしい文字 ${words.size}個 → うちの候補に当たり ${[...best.keys()].filter(k => hot.has(k)).length}件・今の出品に当たり ${cur.filter(c => hot.has(N(c.sku))).length}件 ${hotStop}`);
  } catch (e) { say('売れ筋の逆引きは読めなかった（本体は続ける）：' + String(e && e.message || e).slice(0, 80)); }
  const likes = {}; for (const c of cur) { const b = N(c.brand).slice(0, 6); likes[b] = (likes[b] || 0) + c.view + c.wish * 10; }
  const want = []; const day = 864e5, stale = (k, d) => { const m = minOf.get(k); return !m || Date.now() - m.at > d * day; };
  for (const c of cur) if (!c.state && (stale(N(c.sku), 1) || !v2(minOf.get(N(c.sku))))) want.push({ sku: c.sku, brand: c.brand, raw: c.raw, baseStale: staleBase(c), p: (v2(minOf.get(N(c.sku))) ? 1e9 : 2e9) + (c.now && c.cost && profitOf(c.now, c.cost) <= set.min ? 5e8 : 0) + c.wish * 10 + c.view });   // raw は自分の色を土台（webhook）から読むため（ownColors。候補由来の want には無いのでタイトルに落ちる）。baseStale は土台より後の画面操作がある印（ある時は土台の色を使わない）
  for (const [k, x] of best) if (stale(k, 5)) want.push({ sku: x.sku, brand: x.brand, p: (hot.has(k) ? 1e6 : 0) + (likes[N(x.brand).slice(0, 6)] || 0) + (x.isNew ? 5 : 0) });
  let catWait = 0;   // カタログの候補も下の上位だけの確かめに入れ、先に見る
  // 候補の枠（2026-12-21に変更）：以前は「足りない数÷合格率」だけを点数の高い順に見ていた（12/17）。出品中の1日1周が先に枠を取り、残りの枠は候補を需要の点の高い順に全部見る。1回で終わらなければ次の回へつなぐ（chainMore）。利益が出ないと分かった物は、仕入れ値が下がって利益が出る形になった時だけ見直す
  const seen24 = [...everMin].filter(([k, m]) => Date.now() - m.at < day && !haveK.has(k) && allBest.has(k)).length, NEED = needCheck(cap, cur.length, seen24), P2 = [];
  for (const [k, x] of allBest) { if (haveK.has(k) || best.has(k)) continue; const m = everMin.get(k), hp = candScore(hot.has(k), catKey.has(k), likes[N(x.brand).slice(0, 6)] || 0); if (!m) P2.push({ sku: x.sku, brand: x.brand, p: hp, g: 0 }); else if (Date.now() - m.at >= day && !judge(x.cost, m, set, 1.2).no) P2.push({ sku: x.sku, brand: x.brand, p: hp, g: 1 }); }
  const P2o = orderCand(P2), reAll = P2.filter(w => w.g === 1).length, reIn = P2o.filter(w => w.g === 1).length;
  want.push(...P2o); say(`候補の確かめ：対象 ${P2o.length}件を需要の高い順に全部見る（新規 ${P2o.length - reIn}件＋再確認 ${reIn}件。再確認は1回${RECHECK_CAP}件までで、対象だった ${reAll}件の残りは次の回へ。今日すでに見た候補 ${seen24}件・従来の不足分計算では ${NEED}件までで打ち切りだった）`);
  // 利益が出る候補のうち、色番号を省いた出品をまだ見ていない物を、今の出品の次に見直す（12/16）。1回見れば終わり
  let re = 0; for (const [k, x] of allBest) { const m = minOf.get(k) || everMin.get(k); if (haveK.has(k) || !m || v2(m) || judge(x.cost, m, set, 1.2).no) continue; re++; want.push({ sku: x.sku, brand: x.brand, p: 9e8 }); } const recount = cur.filter(c => !c.state && !v2(minOf.get(N(c.sku)))).length; say(`他店の数え直し待ち 今の出品 ${recount}件・利益が出ると見た候補 ${re}件`);
  want.sort((a, b) => b.p - a.p);
  // 並びは優先順のまま：出品中の1日1周（p 1e9以上）→数え直し（9e8）→候補は需要の点の高い順。以前の「候補3件につき出品1件」の混ぜ方（12/15）は外した（2026-12-21）。混ぜ方が要った理由（出品中だけ先に見ると候補が0件になる）は、回のつなぎが数え直し待ちしか見ずに止まっていたためで、つなぎを直したので、出品中を先に全部見ても候補の枠は後続の回で必ず回る
  // 反応の読み直し：7日たった出品を古い順に、最安の確認8件につき1件の割合で混ぜる
  if (!recount) { const R = cur.map(c => ({ id: String(c.id), at: num((rx.get(String(c.id)) || [])[4]) || 0 })).filter(x => Date.now() - x.at > 7 * 864e5).sort((a, b) => a.at - b.at), W = want.splice(0); for (let i = 0, j = 0; i < W.length || j < R.length;) { for (let k = 0; k < 8 && i < W.length; k++) want.push(W[i++]); if (j < R.length) want.push(R[j++]); } }
  let rbuf = [], rn = 0, rng = 0;
  const asked = new Set(), st = {}; let buf = [], n = 0, stopWhy = hotStop, err = 0;
  const flush = async () => { if (buf.length) { await append(OUT, '最安', H, buf); buf = []; } if (rbuf.length) { await append(OUT, '反応', RXH, rbuf); rbuf = []; } };
  // BUYMAへ送れない間は、送る用に空けている21分も確認に使う。送れる時刻になったら確認をやめて、すぐ送る（12/16 21:45。赤字の値段の直しを、枠が空いてすぐ始めるため）
  const W = LIVE === 'yes' ? waitUntil((await read(OUT, "'送信記録'!A2:I", false)).filter(x => num(x[8]))) : { last: 0, until: 0 }, blocked = Date.now() < W.until; if (checkMode(W, blocked, Date.now()) === 'send') say('送る枠が空いて1時間以内なので、確認をとばして先に送る');
  // italist は全部を読むのに1日かかる。出品中の物だけを、BUYMAの確認と並べて商品ページの控え（.js）で読む。今は表に書いて、前の値段と合うかを比べるだけ。値段の計算にはまだ使わない（通貨が見る場所で変わる恐れがあるため。12/16 22:35）
  let yomiEnd = false; const yomi = (async () => { const root = cfg.shopify.italist, info = shopInfo.italist; if (NO_FETCH) return say('italist の出品中の読み直し：試し（取得なし）のため取りに行かない（PRESENCE_NO_FETCH=1）'); if (LIVE === 'test' || process.env.KARA || !root || !info) return;
    const YH = ['handle', '値段', '在庫', 'サイズ', '時刻(ms)', '応答', '表の値段', '表の在庫'], old = new Map((await read(OUT, "'出品中の読み直し'!A2:H", false)).map(x => [x[0], x])), L = cur.filter(c => c.shop === 'italist').map(c => handle(c.url)).filter(Boolean).map(h => [h, num((old.get(h) || [])[4]) || 0]).filter(x => Date.now() - x[1] > 4 * 36e5).sort((a, b) => a[1] - b[1]); let y = 0, ng = 0;
    for (const [h] of L) { if (yomiEnd || ng >= 5 || left() < 8 * 60000) break; let s = 0, j = null; try { const q = await guardedFetch(`${root}/products/${h}.js`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' }, signal: AbortSignal.timeout(20000) }); s = q.status; if (s === 200) j = JSON.parse(await q.text()); } catch { s = s || 'err'; } if (s === 403 || s === 429) break; if (s !== 200 && s !== 404) ng++; else ng = 0;
      const d = info.detail.get(h) || {}, av = j ? (j.variants || []).filter(v => v.available) : [], i = j ? (j.options || []).findIndex(o => /size/i.test(String((o && o.name) || o))) : -1;
      if (j || s === 404) { old.set(h, [h, av.length ? Math.max(...av.map(v => v.price)) / 100 : '', av.length ? 'あり' : 'なし', i < 0 ? '' : [...new Set(av.map(v => v['option' + (i + 1)]).filter(Boolean))].join('/'), Date.now(), s, d.price ?? '', d.stock || '']); y++; } await sleep(1500); }
    if (y) await replaceAll(OUT, '出品中の読み直し', YH, [...old.values()]); const V = [...old.values()].filter(x => num(x[1]) && num(x[6])), eq = V.filter(x => Math.abs(num(x[1]) / num(x[6]) - 1) < 0.01).length;
    say(`italist の出品中の読み直し（比べるだけ）：対象 ${L.length}件・この回に読んだ ${y}件・値段が表と同じ ${eq}件／${V.length}件・表では在庫ありで今は在庫なし ${[...old.values()].filter(x => x[7] === 'あり' && x[2] === 'なし').length}件`); })().catch(e => say('italist の読み直しは止まった（本体は続ける）：' + String(e && e.message || e).slice(0, 80)));
  if (NO_FETCH) { for (const w of want) asked.add(w.id ? '#' + w.id : N(w.sku)); stopWhy = `試し（取得なし）・取得が必要な ${want.length}件は取りに行かず未処理`; say(`最安の確認：試し（取得なし）・対象 ${want.length}件は取りに行かない（PRESENCE_NO_FETCH=1）`); }
  for (const w of want) {
    if (checkMode(W, blocked, Date.now()) === 'send') { stopWhy = '送る枠が空いたので、確認をやめて送る'; break; }
    if (hotStop) break; const k = w.id ? '#' + w.id : N(w.sku); if (asked.has(k)) continue; if (left() < (blocked ? 6 : LIVE === 'yes' ? 21 : LIVE ? 25 : 6) * 60000) { stopWhy = 'この回の時間切れ'; break; } asked.add(k);
    if (w.id) {   // 反応の読み直し。読めない時は前の数字のまま
      if (rng >= 10) continue; let s2 = 0, b2 = ''; try { const x = await guardedFetch(`https://www.buyma.com/item/${w.id}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); s2 = x.status; b2 = s2 === 200 ? await x.text() : ''; } catch { }
      if (s2 === 403 || s2 === 429) { stopWhy = `BUYMAが${s2}を返したので止めた`; break; } const z = reaction(b2); if (z) { const row = [w.id, z.view, z.wish, '', Date.now()]; rbuf.push(row); putRx(row); rn++; rng = 0; } else rng++;   // カートは公開ページに数字が無いので取得しない。空（未取得）で記録し、前の値を写さない（2026-12-20 論点7） await sleep(2500); continue;
    }
    let r, body = ''; try { const x = await guardedFetch(`https://www.buyma.com/r/${encodeURIComponent(w.sku)}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); r = x.status; body = r === 200 ? await x.text() : ''; } catch { r = 'err'; }
    st[r] = (st[r] || 0) + 1; if (r === 403 || r === 429) { stopWhy = `BUYMAが${r}を返したので止めた`; break; }
    if (r === 200 || r === 404) { err = 0; let m = r === 200 ? buymaSearch(body, w.sku, w.brand) : { min: '', cnt: 0, shop: '応答404', near: V2 };
      // 形①（色番号などを外した形）でも確かめる。元の形で競合なしなら形①の結果で記録し、
      // 元の形で競合がいた物は、形①で色が合う競合が見つかれば両方の中で一番安い物を最安にする。
      // 元の形で競合がいた物は、形①が作れない・取れなくても元の結果を残す（見えた競合を捨てない）。
      // （2026-12-21。抜き出し検証で半数に競合がいた／同日 Claude検証の規則変更）
      {
        const hadRivals = m.cnt > 0;
        const rc = await recheckForm1({ sku: w.sku, pace: () => sleep(2500),
          check: async f => { try { const x = await guardedFetch(`https://www.buyma.com/r/${encodeURIComponent(f)}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); return { st: x.status, body: x.status === 200 ? await x.text() : '' }; } catch { return { st: 'err', body: '' }; } },
          parse: async (b, f) => {
            const oc = ownColors({ baseRaw: w.raw, baseStale: w.baseStale, sku: w.sku, name: w.name }).colors;   // 自分の色は土台（webhook の options の色）を正とし、無い時だけタイトル（2026-12-21）。土台より後の画面操作がある物は土台を使わない
            const r1 = buymaSearch(b, f, w.brand, oc);
            if (r1) return r1;
            // タイトルの色で全落ち → 競合の商品ページの色の欄で照らす（2026-12-21）
            return await colorFieldFallback(b, f, w.brand, oc, { fetchPage: fetchBuymaPage, pace: () => sleep(2500) });
          } });
        if (rc.kind === 'stop') { stopWhy = `BUYMAが${rc.st}を返したので止めた`; break; }
        if (hadRivals) {
          if (rc.kind === 'found') { m = mergeSearchResults(m, rc.result); st['形①で安い競合'] = (st['形①で安い競合'] || 0) + 1; }
        }
        else if (rc.kind === 'found') { m = rc.result; st['形①で発見'] = (st['形①で発見'] || 0) + 1; }
        else if (rc.kind === 'unknown') { st['形①で確かめられず'] = (st['形①で確かめられず'] || 0) + 1; m = null;
          // 形①を作れなかっただけ（nofetch）の時は接続の失敗と数えない（止めず、記録せず次回に回す）
          if (!rc.nofetch) { if (++err >= 8) { stopWhy = '接続の失敗が続いたので止めた'; break; } await sleep(Math.min(90000, err * 15000)); } }
      }
      if (m) { const row = [k, w.sku, m.min, m.cnt, m.shop, Date.now(), jst(), m.near]; buf.push(row); put(row); n++; } }
    else if (++err >= 8) { stopWhy = '接続の失敗が続いたので止めた'; break; } else await sleep(Math.min(90000, err * 15000));   // 混んでいる（503）時は、待つ時間を延ばしながら続ける。すぐ止めると次の回の読み込みに4分かかる
    if (buf.length >= 50) await flush(); await sleep(2500);
  }
  if (LIVE === 'yes') yomiEnd = true; await yomi;
  await flush(); useRx(); say(`反応の読み直し ${rn}件・反応がある出品（ほしいもの ${cur.filter(c => c.wish > 0).length}件・閲覧3以上 ${cur.filter(c => c.view >= 3).length}件）${rng >= 10 ? ' 続けて読めなかったので、この回は途中でやめた' : ''}`);

  // 点数 → 上から上限まで → 今の出品と比べる
  let waitCur = 0, waitCand = 0, late = 0; const cands = [], drop = {}, HID = '色番号を省いた同じ品番らしい出品の方が安い', hid = (m, p) => m.near > 0 && p >= m.near;
  for (const c of cur) if (!c.state) {
    const m = minOf.get(N(c.sku)); if (!v2(m)) { c.state = 'hold'; c.why = '他店の数え直し待ち'; waitCur++; continue; }
    const j = judge(c.cost, m, set, c.pub ? 1.2 : multOf(c.sku)); if (j.no && j.no.startsWith('利益が大きすぎ')) { c.state = 'hold'; c.why = j.no; continue; }
    Object.assign(c, j, { cnt: m.cnt }); if (j.no) {   // 最安は取れない。今の値段で利益が出ているなら危なくはないので、枠がいっぱいになるまでは今の値段で残す（並びは一番下）。今の値段でも利益が無ければ停止
      const np = c.now ? profitOf(c.now, c.cost) : 0; if (np > set.min) { c.state = 'ok'; c.price = c.now; c.profit = np; c.score = -5 + (c.wish ? 1 : 0); c.why = '最安が取れない（枠がいっぱいになったら入れ替え）'; late++; } else if (c.shop === 'Feuille_Shop' && c.cost) { c.state = 'ok'; c.price = priceOf(c.cost, null, 1.2); c.profit = profitOf(c.price, c.cost); c.score = -5; c.why = '通貨の間違いで安すぎた値段を、利益の出る値段に直す（最安ではない）'; late++; } else { c.state = 'stop'; c.why = '今の値段で赤字か利益1,000円以下'; } } else { c.state = 'ok'; c.score = score(j.profit, j.price, m.cnt, c) + (hot.has(N(c.sku)) ? 3 : 0) + coldPenalty(c.pub, rx.get(String(c.id))); }
  }
  for (const [k, x] of best) { const m = minOf.get(k); if (!v2(m)) { waitCand++; continue; } const j = judge(x.cost, m, set, multOf(x.sku)); if (j.no) { drop[j.no] = (drop[j.no] || 0) + 1; continue; } if (hid(m, j.price)) { drop[HID] = (drop[HID] || 0) + 1; continue; } cands.push({ ...x, ...j, cnt: m.cnt, min: m.min, score: score(j.profit, j.price, m.cnt) + (hot.has(k) ? 3 : 0) }); }
  if (catBest.size) {   // カタログ候補の結果（出品はしない）
    const R = [], cn = {}; for (const [k, x] of catBest) { if (haveK.has(k)) { cn['もう出品中'] = (cn['もう出品中'] || 0) + 1; continue; } const m = minOf.get(k); if (!m) { cn['確認待ち'] = (cn['確認待ち'] || 0) + 1; continue; } const j = judge(x.cost, m, set, 1.2), w = j.no || (!v2(m) && '他店の数え直し待ち') || (hid(m, j.price) && HID) || (m.min ? '最安で利益あり' : '他店なし'); cn[w] = (cn[w] || 0) + 1; if (!j.no && w !== HID && v2(m)) R.push([k, x.sku, x.shop, x.brand, x.label, x.col[0], j.price, x.cost, j.profit, m.cnt, m.min || '', w, x.sizes.join('/'), x.url, jst(m.at)]); }
    catWait = cn['確認待ち'] || 0; await replaceAll(OUT, 'カタログ候補', ['品番(正規化)', '品番', '仕入れ先', 'ブランド', '種類', '色', '値段', '原価', '利益', '他店の数', '他店最安', '区分', 'サイズ', '仕入れ先URL', '確かめた時刻'], R); say('カタログ候補 ' + JSON.stringify(cn));
  }
  // 全候補の値段の結果（出品はしない。ここで失敗しても本体は止めない）。店ごとの件数と、利益が1,000円を超える物の一覧
  let allWait = 0; try {
    const R = [], by = new Map(), g = s => { if (!by.has(s)) by.set(s, [s, 0, 0, 0, 0, 0, 0, 0, 0]); return by.get(s); };
    for (const [k, x] of allBest) { if (haveK.has(k)) continue; const b = g(x.shop), m = everMin.get(k); b[1]++; if (!m) { b[3]++; allWait++; continue; } b[2]++; const j = judge(x.cost, m, set, 1.2); if (j.no) { b[j.no.startsWith('利益が大きすぎ') ? 7 : 6]++; continue; } if (!v2(m)) { b[8]++; continue; } b[m.cnt > 0 ? 4 : 5]++; R.push([k, x.sku, x.shop, x.brand, x.label, x.col[0], j.price, x.cost, j.profit, m.cnt, m.min || '', m.cnt > 0 ? '最安で利益あり' : '他店なし', catKey.has(k) ? 'あり' : 'なし', x.url, jst(m.at)]); }
    const T = [...by.values()].sort((a, b) => b[1] - a[1]), sum = T.reduce((a, r) => a.map((v, i) => i ? v + r[i] : v), ['全部', 0, 0, 0, 0, 0, 0, 0, 0]);
    await replaceAll(OUT, '全候補の件数', ['仕入れ先', '候補（出品中を除く）', '確かめた', 'まだ', '最安で利益1,000円超', '他店なしで利益1,000円超', '利益1,000円以下', '利益が大きすぎ', '他店の数え直し待ち', '時刻'], [sum, ...T].map((r, i) => [...r, i ? '' : jst()]));
    await replaceAll(OUT, '全候補の値段', ['品番(正規化)', '品番', '仕入れ先', 'ブランド', '種類', '色', '値段', '原価', '利益', '他店の数', '他店最安', '区分', 'カタログ画像', '仕入れ先URL', '確かめた時刻'], R);
    say(`全候補の値段：候補 ${sum[1]}件・確かめた ${sum[2]}件・まだ ${sum[3]}件・最安で利益1,000円超 ${sum[4]}件・他店なしで利益1,000円超 ${sum[5]}件・他店の数え直し待ち ${sum[8]}件`);
  } catch (e) { say('全候補の件数は書けなかった（本体は続ける）：' + String(e && e.message || e).slice(0, 80)); }
  const P = plan(cur, cands, cap - wait); { const o = {}; for (const c of cur) if (c.now && c.cost && profitOf(c.now, c.cost) <= 0) { const z = o[c.shop] = o[c.shop] || [0, 0]; z[0]++; z[1] += -profitOf(c.now, c.cost); } say('今の値段で売れると赤字の出品［件数・赤字の合計円］ ' + JSON.stringify(o)); }
  { const M = cur.filter(c => c.now && v2(minOf.get(N(c.sku)))).map(c => [c.now, minOf.get(N(c.sku))]); say(`今の出品を正しく数えた結果：確かめた ${M.length}件・うちが最安 ${M.filter(([p, m]) => m.cnt > 0 && p < m.min).length}件・他店の方が安いか同じ ${M.filter(([p, m]) => m.cnt > 0 && p >= m.min).length}件・他店なし ${M.filter(([, m]) => !m.cnt).length}件`); }
  { const z = {}; for (const x of ngNew) z[x] = (z[x] || 0) + 1; say(`この24時間の指摘・非承認の知らせ ${ngNew.length}件 ${JSON.stringify(z)}${ngNew.length ? '：新規を止めた' : ''}`); if (ngNew.length) P.add = []; }
  if (process.env.KARA) { const t = {}; for (const [k, L] of [['停止', P.stop], ['変更', P.change], ['そのまま', P.same], ['判断できず', P.hold]]) for (const c of L) { const z = t[c.shop] = t[c.shop] || {}; const w = k === '変更' ? (c.price > c.now ? '値上げ' : '値下げ') : k; z[w] = (z[w] || 0) + 1; } say('計算だけ（送らない・計画の表も書かない） ' + JSON.stringify(t)); return; }
  { const z = P.change.filter(c => tinyDiff(c, minOf.get(N(c.sku)), c.cost ? profitOf(c.now, c.cost) : 0, set.min)); if (z.length) { const t = new Set(z); P.change = P.change.filter(c => !t.has(c)); P.same.push(...z.map(c => ({ ...c, price: c.now }))); } say(`値段の差が1%未満で、最安のまま利益もあるので送らない ${z.length}件`); }
  { const un = P.stop.filter(c => c.why === '上位に入らない' && !rx.has(String(c.id))); if (un.length) { P.stop = P.stop.filter(c => !un.includes(c)); P.same.push(...un.map(c => ({ ...c, price: c.now }))); } say(`反応をまだ読んでいないので入れ替えで止めない出品 ${un.length}件・反応を読んだ出品 ${cur.filter(c => rx.has(String(c.id))).length}件`); }
  // サイズの入れ直しは、最初は3件だけ送る。BUYMAで正しいサイズに変わった物が1件でも見えたら、残りも全部送る
  { const B = [...P.same, ...P.change].filter(c => c.fix && c.fix.rebuild), okIds = cur.filter(c => c.szok).map(c => String(c.id)); let tgt = (await read(OUT, "'サイズ直しの対象'!A2:A", false)).map(r => String(r[0])); if (!tgt.length && B.length) { tgt = B.map(c => String(c.id)); await append(OUT, 'サイズ直しの対象', ['色の名前が入っていた商品ID'], tgt.map(i => [i])); } const ts = new Set(tgt), done = okIds.filter(i => ts.has(i)).length;   /* 壊れていた出品そのものが正しく変わった時だけを証拠にする。後から出した物や、前から正しい物は数えない */ if (!done) B.slice(3).forEach(c => { c.fix = null; }); say(`サイズに色の名前が入っている出品 ${B.length}件・正しく直った出品 ${done}件・この回に送る ${done ? B.length : Math.min(3, B.length)}件`); }
  { const z = P.same.filter(c => c.fix); P.change.push(...z); P.same = P.same.filter(c => !c.fix); for (const c of P.change) c.red = !!(c.cost && c.now && profitOf(c.now, c.cost) <= set.min); say(`サイズごとの在庫の直し ${P.change.filter(c => c.fix).length}件（在庫なしにするサイズ ${P.change.reduce((a, c) => a + (c.fix ? c.fix.off : 0), 0)}・買付可に戻すサイズ ${P.change.reduce((a, c) => a + (c.fix ? c.fix.on : 0), 0)}）・今の値段だと赤字か利益1,000円以下 ${P.change.filter(c => c.red).length}件・14日で反応0の減点 ${cur.filter(c => coldPenalty(c.pub, rx.get(String(c.id)))).length}件`); }
  const row = (kind, c, i) => [kind, i, c.id || '', c.shop, c.sku, c.brand, c.name, c.score ?? '', c.now ?? '', kind === '停止' || kind === 'そのまま' ? '' : c.price, c.cost ?? '', c.profit ?? '', c.cnt ?? '', c.view ?? '', c.wish ?? '', c.why || '', c.url || ''];
  const rows = [...P.change.map((c, i) => row('変更', c, i + 1)), ...P.add.map((c, i) => row('新規', c, i + 1)), ...P.stop.map((c, i) => row('停止', c, i + 1)), ...P.hold.map((c, i) => row('そのまま', c, i + 1))];
  await replaceAll(OUT, '計画', ['区分', '順', '商品ID', '仕入れ先', '品番', 'ブランド', '商品名', '点数', '今の値段', '新しい値段', '原価', '利益', '他店の数', '閲覧', 'ほしいもの', '理由', '仕入れ先URL'], rows);
  // 渡す材料（12/17 5:21 陽貴さん「今の出品の全項目と、他店価格・在庫・原価の新しい確認結果」）。BUYMAへの送信はMuseの側。ここは材料を書くだけ。お客様の情報は入らない
  if (!LIVE) {
    const g = (x, k) => (String(x || '').match(new RegExp('"' + k + '":"?([^",}]*)')) || [])[1] || '', say2 = new Map(); for (const [k, L] of [['変更', P.change], ['停止', P.stop], ['そのまま', P.same], ['判断できない', P.hold]]) for (const c of L) say2.set(String(c.id), [k, c.price ?? '', c.why || '', c.red ? 'はい' : '', c.fix ? (c.fix.rebuild ? 'サイズの入れ直し' : '在庫の無いサイズの直し') : '']);
    const MH = ['商品ID', '管理番号', '仕入れ先', '品番', 'ブランド', '商品名', '種類番号', '今の値段', '計算した値段', '判定', '理由', '今の値段だと赤字か利益1,000円以下', 'サイズの直し', '原価', '今の値段の利益', '計算した値段の利益', '他店最安', '他店の数', '他店を確かめた時刻', '仕入れ先の値段', '通貨', '仕入れ先の在庫', '仕入れ先の今のサイズ', '仕入れ先を見た時刻', '閲覧', 'ほしいもの', 'カート', '公開日', '出品の期限', '仕入れ先URL'];
    const M = cur.map(c => { const m = minOf.get(N(c.sku)), x = say2.get(String(c.id)) || ['', '', '', '', ''], np = c.now && c.cost ? profitOf(c.now, c.cost) : '', cp = x[1] && c.cost ? profitOf(x[1], c.cost) : ''; return [String(c.id), c.ref || '', c.shop || '', c.sku || '', c.brand || '', c.name || '', g(c.raw, 'category_id'), c.now ?? '', x[1], x[0], x[2], x[3], x[4], c.cost ?? '', np, cp, m ? m.min || '' : '', m ? m.cnt : '', m ? jst(m.at) : '', c.m_price ?? '', c.m_cur || '', c.m_stock || '', c.m_sizes || '', c.m_at || '', c.view ?? '', c.wish ?? '', '', c.pub || '', g(c.raw, 'available_until'), c.url || '']; });   // カート列（c.cart の位置）は未取得のため常に空で書き出す。0も過去の値も書かない（2026-12-20 論点7・Claudeダブルチェック）
    await replaceAll(OUT, '渡す材料', MH, M);
    const RW = cur.map(c => { const x = String(c.raw || ''); return [String(c.id), x.slice(0, 45000), x.slice(45000, 90000), jst()]; }), RH2 = ['商品ID', '出品の中身（全項目）', '続き', '書いた時刻']; await replaceAll(OUT, '渡す材料の中身', RH2, RW.slice(0, 400)); for (let i = 400; i < RW.length; i += 400) await append(OUT, '渡す材料の中身', RH2, RW.slice(i, i + 400));
    const H24 = M.filter(x => x[18] && (hoursAgo(x[18]) ?? 99) <= 24).length, S6 = M.filter(x => x[23] && (hoursAgo(x[23]) ?? 99) <= 6).length, S24 = M.filter(x => x[23] && (hoursAgo(x[23]) ?? 99) <= 24).length;
    say(`渡す材料を書いた ${M.length}件：他店の値段が24時間以内 ${H24}件・仕入れ先を6時間以内に見た ${S6}件・24時間以内 ${S24}件・原価あり ${M.filter(x => x[13] !== '').length}件・中身あり ${RW.filter(x => x[1]).length}件・いちばん古い他店の確認 ${M.map(x => x[18]).filter(Boolean).sort()[0] || ''}`);
    say('渡す材料の判定 ' + JSON.stringify(M.reduce((a, x) => (a[x[9] || 'なし'] = (a[x[9] || 'なし'] || 0) + 1, a), {})));
  }
  const sum = [['時刻', jst()], ['今の出品', cur.length], ['変更', P.change.length], ['　うち値下げ', P.change.filter(c => c.price < c.now).length], ['新規', P.add.length], ['停止', P.stop.length], ['値段そのまま', P.same.length], ['　うち最安が取れず入れ替え待ち', late], ['判断できず そのまま', P.hold.length], ['終わった後の出品数', P.top.length + P.hold.length], ['候補の最安確認待ち', waitCand], ['今の出品の最安確認待ち', waitCur], ['この回に確かめた件数', n]];
  await replaceAll(OUT, '要約', ['項目', '値'], [...sum, ...Object.entries(P.why), ...Object.entries(drop).map(([k, v]) => ['候補を見送り：' + k, v])]);
  say(`最安の確認 ${n}件（応答 ${JSON.stringify(st)}）${stopWhy}`); say('計画 ' + sum.map(x => x.join('＝')).join('・')); say('内訳 ' + JSON.stringify(P.why) + ' 見送り ' + JSON.stringify(drop));
  // 出す直前の見直し：他店の最安が1日より前の物だけ、送る直前にもう一度見る。もう利益が出ない物は送らない。BUYMAへ送る回数（2,500件）は増えない
  const rs = { seen: 0, same: 0, moved: 0, drop: 0, ng: 0 }; let rstop = false;
  const fresh = async (c, kind) => { const k = N(c.sku), m = minOf.get(k); if (!m || c.red || Date.now() - m.at < day || rstop) return rstop && m && Date.now() - m.at >= day ? false : true;
    let s = 0, b = ''; try { const x = await guardedFetch(`https://www.buyma.com/r/${encodeURIComponent(c.sku)}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); s = x.status; b = s === 200 ? await x.text() : ''; } catch { } await sleep(2500);
    if (s === 403 || s === 429) { rstop = true; return false; } if (s !== 200 && s !== 404) { rs.ng++; return false; } rs.seen++;
    let q = s === 200 ? buymaSearch(b, c.sku, c.brand) : { min: '', cnt: 0, shop: '応答404', near: V2 };
    // 形①でも確かめてから記録する（2026-12-21）。元の形で競合なしで形①でも確かめられなければ、記録せず送らない。
    // 元の形で競合がいた物は、形①で色が合う競合が見つかれば両方の中で一番安い物を最安にし、
    // 形①が作れない・取れなくても元の結果を残す（同日 Claude検証の規則変更）
    {
      const hadRivals = q.cnt > 0;
      const rc = await recheckForm1({ sku: c.sku, pace: () => sleep(2500),
        check: async f => { try { const x = await guardedFetch(`https://www.buyma.com/r/${encodeURIComponent(f)}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); return { st: x.status, body: x.status === 200 ? await x.text() : '' }; } catch { return { st: 'err', body: '' }; } },
        parse: async (b2, f) => {
          const oc = ownColors({ baseRaw: c.raw, baseStale: staleBase(c), sku: c.sku, name: c.name }).colors;   // 自分の色は土台（webhook の options の色）を正とし、無い時だけタイトル（2026-12-21）。土台より後の画面操作がある物は土台を使わない
          const r1 = buymaSearch(b2, f, c.brand, oc);
          if (r1) return r1;
          // タイトルの色で全落ち → 競合の商品ページの色の欄で照らす（2026-12-21）
          return await colorFieldFallback(b2, f, c.brand, oc, { fetchPage: fetchBuymaPage, pace: () => sleep(2500) });
        } });
      if (rc.kind === 'stop') { rstop = true; return false; }
      if (hadRivals) { if (rc.kind === 'found') q = mergeSearchResults(q, rc.result); }
      else {
        if (rc.kind === 'unknown') { rs.ng++; return false; }
        if (rc.kind === 'found') q = rc.result;
      }
    }
    const row = [k, c.sku, q.min, q.cnt, q.shop, Date.now(), jst(), q.near]; buf.push(row); put(row);
    const j = judge(c.cost, minOf.get(k), set, kind === '新規' || !c.pub ? multOf(c.sku) : 1.2); if (j.no) { rs.drop++; return false; } if (j.price === c.price) rs.same++; else { rs.moved++; c.price = j.price; c.profit = j.profit; } return kind === '新規' || c.price !== c.now || !!c.fix; };
  let halt = '', rest = 0; if (LIVE) { const z = await sendPlan({ fresh, P, cap: cap - wait, mode: LIVE, read, append, replaceAll, OUT, RAW, say, left, jst }); halt = z && z.halt || ''; rest = z && z.rest || 0; await flush(); say(`出す直前の見直し ${rs.seen}件（変わらず ${rs.same}・値段を直した ${rs.moved}・利益が出ないので送らない ${rs.drop}・読めず送らない ${rs.ng}）`); }
  const leftWant = want.reduce((a, w) => a + (asked.has(w.id ? '#' + w.id : N(w.sku)) ? 0 : 1), 0); const more = chainMore({ live: LIVE, halt, waitCand, waitCur, rest, stopWhy, leftWant }); say(`確認の残り ${leftWant}件・次の回へつなぐ ${more}`); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `more=${more}\n`);
}
main().then(() => process.env.GITHUB_STEP_SUMMARY && fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, log.map(l => '- ' + l).join('\n') + '\n')).catch(e => { say('止まりました：' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
