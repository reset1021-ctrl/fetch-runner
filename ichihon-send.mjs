// BUYMA 一本プログラムの「送る」部分（2026-12-15）。LIVE が yes か test の時だけ呼ばれる。
// 送る道は Apps Script の autoQueueSend に一本化した（2026-12-19）ので、ここは通常呼ばれない。LIVE を yes・test・probe に変えるのは陽貴さんの明示の「はい」が要る変更（はいが無いまま変えると二重送信の事故になる）。
// 順番（陽貴さんに説明済み 12/15 19:21）：①危ない出品・仕入れ先を読めない出品の停止 → ②値段の変更 → ③空いた枠に新規 → ④枠がいっぱいなら1件止めて1件出す
// 停止は control:'suspend' だけを使う。'delete'（戻せない）は使わない。停止が通らなければ停止は送らずに終わる。
import fs from 'node:fs';
import { N, buildProduct } from './ichihon-logic.mjs';
const API = 'https://personal-shopper-api.buyma.com/api/v1/products.json', sleep = ms => new Promise(r => setTimeout(r, ms));
export const RH = ['時刻', '区分', '商品ID', '管理番号', '品番', '値段', '応答', '受付番号・理由', '時刻(ms)'];
// 今の出品を送り直すには中身の全部が要る（12/15 19:40 の試しで分かった。番号だけだと422）。webhookに残っている中身から組み立てる
const KEYS = ['name', 'comments', 'brand_id', 'category_id', 'order_quantity', 'buying_area_id', 'buying_city_id', 'shipping_area_id', 'shipping_city_id', 'buying_shop_name', 'style_numbers', 'shop_urls', 'options', 'variants', 'shipping_methods', 'tags', 'duty', 'season_id', 'theme_id', 'model_id', 'colorsize_comments', 'size_unit', 'regular_price', 'reference_price', 'buyer_notes'];
// 買付先の住所が空の出品は、停止もBUYMAに断られる（12/16 4:58から同じ2件が毎回422）。停止を送る時だけ、店名が shops.json と一致すれば店のトップの住所で埋める。商品ページの住所は作らない。一致しなければ触らない
const ROOTS = (() => { const j = JSON.parse(fs.readFileSync(new URL('./shops.json', import.meta.url), 'utf8')), m = new Map(); for (const [k, v] of Object.entries(j.shopify || {})) if (/^https:/.test(v)) m.set(N(k), v); for (const [k, v] of Object.entries(j.sitemap || {})) if (v && /^https:/.test(v.root || '')) m.set(N(k), v.root); return m; })();
export const fillUrls = (urls, shop) => (Array.isArray(urls) ? urls : []).map(u => u && u.url ? u : { ...u, url: ROOTS.get(N((u && u.label) || shop)) || (u && u.url) || '' });
export function full(raw, id, control, price, fix) {
  let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; } if (!o || !o.name || !o.images || !o.images.length || !o.variants) return null;
  const p = { id: Number(id), control, price: price || o.price, available_until: String(o.available_until || '').replace(/\//g, '-').slice(0, 10) }; if (o.reference_number) p.reference_number = o.reference_number;
  if (o.variants && fix) o = { ...o, variants: fix.variants, ...(fix.rebuild ? { options: fix.options, comments: fix.comments } : {}) };
  for (const k of KEYS) if (o[k] !== null && o[k] !== undefined && !(Array.isArray(o[k]) && !o[k].length)) p[k] = o[k];
  if (control === 'suspend' && p.shop_urls) p.shop_urls = fillUrls(p.shop_urls, o.buying_shop_name);
  p.images = o.images.map(x => ({ path: x.path, position: x.position })).sort((a, b) => a.position - b.position); return p;
}
// 注文の知らせ（order/create・order/update）も同じ窓口に届く。商品の行と混ぜると「出品が消えた」と読みちがえるので分ける
export const isOrder = r => { const x = String(r[6] || ''); return /"ordered_at"|"customer_id"|"pre_ordered_at"/.test(x) && /"product"\s*:\s*\{/.test(x); };
// 注文ごとに、いちばん新しい1件だけ。お客様の名前・住所・電話は取り出さない
export function ordersOf(rows) {
  const m = new Map();
  for (const r of rows) { if (!isOrder(r)) continue; let o; try { o = JSON.parse(r[6]); } catch { continue; } o = o.order || o; if (!o.id) continue; const p = o.product || {};
    m.set(String(o.id), { at: r[0], id: String(o.id), status: String(o.status || ''), pid: String(p.id || ''), ref: p.reference_number || '', name: p.name || '', price: Number(o.unit_price) || 0, n: Number(o.amount) || 1, coupon: Number(o.coupon && o.coupon.price) || 0, opt: o.color_size_text || '', ordered: o.ordered_at || o.pre_ordered_at || '', due: o.shipping_deadline || '' }); }
  return [...m.values()];
}
// BUYMAは古い知らせを後から送り直してくる（12/16 7:53 に確認）。届いた順ではなく、中身の更新時刻で新しい方を使う。時刻が無ければ届いた時刻
export const updAt = r => Date.parse((String(r[6] || '').match(/"updated_at":"([^"]+)"/) || [])[1] || '') || Date.parse(r[0]) || 0;
// BUYMAからの結果（webhookの記録）を今の出品に反映する。rows=[時刻,種類,受付番号,管理番号,商品ID,状態,生データ]
export function reconcile(cur, rows) {
  const last = new Map(), bad = new Map(), byId = new Map(cur.map(c => [String(c.id), c])); let add = 0, del = 0, upd = 0;
  for (const r of rows) { if (isOrder(r)) continue; if (r[4] && r[5]) { const id = String(r[4]).replace(/\.0$/, ''); if (last.has(id) && updAt(last.get(id)) > updAt(r)) continue; last.set(id, r); if (r[3]) bad.delete(r[3]); } else if (r[3] && /"errors"/.test(r[6] || '')) bad.set(r[3], { at: Date.parse(r[0]) || 0, why: (String(r[6]).match(/\["([^"]{1,80})"/) || [])[1] || 'エラー' }); }
  for (const [id, r] of last) {
    const c = byId.get(id); if (r[5] === 'in_review') continue;
    if (r[5] !== 'public') { if (c) { byId.delete(id); del++; } continue; }
    const g = re => (String(r[6] || '').match(re) || [])[1] || '', price = Number(g(/"price":(\d+)/)) || null;
    if (c) { if (price && price !== c.now) { c.now = price; upd++; } if (r[3]) c.ref = r[3]; c.raw = r[6]; c.baseAt = updAt(r); }   // baseAt は土台（このレコード）の更新時刻。土台より後の画面操作がある出品は土台が古いので、色の判定で土台を使わない（2026-12-21）
    else { byId.set(id, { id, ref: r[3] || '', sku: g(/"style_numbers":\[\{"number":"([^"]+)"/), brand: '', name: g(/"name":"([^"]*)"/), shop: g(/"buying_shop_name":"([^"]*)"/), url: g(/"shop_urls":\[\{[^}]*"url":"([^"]+)"/), now: price, old: null, view: 0, wish: 0, cart: null, raw: r[6], baseAt: updAt(r) }); add++; }
  }
  const live = new Map(); for (const [id, r] of last) live.set(id, { state: r[5], at: updAt(r) });   // 商品ごとに「いちばん新しい知らせ」の状態と時刻。停止の関門（stopGate）が「停止を送った後に公開へ戻ったか」を見るために使う（2026-12-19）
  return { cur: [...byId.values()], bad, add, del, upd, live };
}
// 「最後に停止を送った出品は、この回では触らない」関門の判定（2026-12-19 取り合いの直し）。通信はしない。
// 従来は送信記録だけを見ていたため、画面で公開へ戻した出品（復帰は画面操作なので送信記録には残らず、停止のまま）が毎回この関門で計画から外れ、材料表「渡す材料」の行が消えていた（143081738 が実例）。
// 次のどちらかなら「もう停止ではない」とみて残す：
//   1. 今の一覧（BUYMAの実物から作り直した表）で「出品中」
//   2. BUYMAからの知らせで、最後の停止送信より後に「public（公開）」へ戻っている
// どちらでもない物は従来どおり外す（停止の結果がまだ届いていない出品を、値段の変更で公開へ戻さないため。関門本来の目的は変えない）。
// listedNow が空（今の一覧が読めなかった）の時は 2 だけで守るので、復帰済みの物が元データの読み取り事故で消えることはない。
export function stopGate(cur, lastSend, lastStopAt, bad, listedNow, live) {
  const keep = [], drop = [], savedListed = [], savedRestored = [];
  for (const c of cur) {
    const id = String(c.id);
    if (lastSend.get(id) !== '停止' || bad.has(c.ref)) { keep.push(c); continue; }
    if (listedNow && listedNow.has(id)) { keep.push(c); savedListed.push(id); continue; }
    const lv = live && live.get(id), st = lastStopAt && lastStopAt.get(id);
    if (lv && lv.state === 'public' && st !== undefined && lv.at > st) { keep.push(c); savedRestored.push(id); continue; }
    drop.push(c);
  }
  return { keep, drop, savedListed, savedRestored };
}
export function waitUntil(log) {
  const x = log.filter(r => Number(r[6]) === 429).slice(-1)[0]; if (!x) return { last: 0, until: 0 }; const last = Number(x[8]);
  let u = Number((String(x[7]).match(/reset=(\d+)/) || [])[1]) || 0; if (u && u < 1e12) u *= 1000;
  return { last, until: u > last && u < last + 26 * 36e5 ? u + 60000 : last + 60 * 60000 };
}
// 確認を続けるか、先に送るか。送れない間に始まった回は、枠が空いた瞬間に送る。枠が空いてから60分以内に始まった回は、確認をとばして送る
export const checkMode = (w, blocked, now) => w.last && now >= w.until && (blocked || now - w.until < 60 * 60000) ? 'send' : 'check';
// 送らない小さな差：うちが最安のまま（他店なしも含む）で、今の値段の利益が1,000円を超え、差が1%未満なら送らない（12/17 陽貴さん）。赤字と在庫の直しは別に必ず送る
export const tinyDiff = (c, m, np, min) => !!(c.now && m && !c.fix && np > min && (!m.cnt || c.now < m.min) && Math.abs(c.price - c.now) / c.now < 0.01);
// 候補を1日に何件確かめるか：足りない数を合格率（12/16は169件で63件＝37%）で割る。足りていれば0件
export const needCheck = (cap, live, done, rate = 0.37) => Math.max(0, Math.ceil(Math.max(0, cap - live) / rate) - done);
// 中身の誤り（422）で断られた出品は、断られても1回と数えられる。7日の間、後で通った物を除いて送り直さない
export function refused(log, now = Date.now()) { const m = new Map(); for (const x of log) { if (!x[2] || now - Number(x[8]) > 7 * 864e5) continue; const k = x[1] + '|' + String(x[2]); if (Number(x[6]) === 422) m.set(k, String(x[7] || '').slice(0, 120)); else if (Number(x[6]) === 201) m.delete(k); } return m; }
export function changeRoom(log, adds, l429, now = Date.now()) {
  const L = log.filter(x => Number(x[6]) === 201 && Number(x[8]) > Math.max(l429, now - 864e5)), room = 2350 - L.length;
  return Math.max(0, adds ? Math.min(1200 - L.filter(x => x[1] === '変更').length, room) : room);
}
export async function sendPlan({ fresh = async () => true, P, cap, mode, read, append, replaceAll = async () => { }, OUT, RAW, say, left, jst }) {
  const kv = await read(RAW, "'送信の合言葉'!A1:A2"), key = (kv[0] || [])[0], gate = (kv[1] || [])[0]; if (!key || !gate) return say('送信：合言葉が無い');
  // BUYMAの商品APIは24時間2,500回まで（公式の説明）。最初の1回から数え、戻る時刻は429の返事の X-Rate-Limit-Reset にある。書いてあればその時刻まで、無ければ60分あけてから試す。確認（最安など）は止めずに続ける
  const LOG = (await read(OUT, "'送信記録'!A2:I", false)).filter(x => Number(x[8])), w429 = waitUntil(LOG), l429 = w429.last; if (mode === 'yes' && Date.now() < w429.until) { say(`送信：BUYMAの1日の上限に当たっているので、この回は送らない（次に送れる見込み ${Math.round((w429.until - Date.now()) / 60000)}分後）`); return { halt: '' }; }
  // 値段の変更だけで1日分を使い切ると新規と停止が出せなくなるので、変更は24時間で1,200件まで（前に429で断られた時より後だけを数える。12/16 1:05に断られ、4:58には送れた）
  // 新規が無い回は取っておく理由が無いので、BUYMAの上限2,500件から停止の分150件を残した残り全部を変更に使う（12/16 12:55。在庫の無いサイズの直しが翌朝まで止まっていた）
  const CHG = changeRoom(LOG, P.add.length, l429);
  const token = async () => { let why = ''; for (let i = 0; i < 4; i++) { if (i) await sleep(30000); let j; try { const r = await fetch(`${gate}?op=ghjobs&n=0&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(90000) }); j = JSON.parse(await r.text()); } catch (e) { why = '窓口の返事が読めない'; continue; } if (j.halt) throw new Error('停止中の札が立っている'); if (j.token) return j.token; why = '鍵をもらえない'; } throw new Error(why + '（30秒おきに4回）'); };   // 12/16 17:58に1回の失敗で回ごと止まった
  // 止める札：Museの画面の側が断られた時や、人が止めたい時に、表「止める札」のA2に理由を書くと、こちらも送らない
  { const f = String(((await read(OUT, "'止める札'!A2:A2", false))[0] || [])[0] || '').trim(); if (f) { say(`送信：止める札が出ているので送らない（${f.slice(0, 60)}）`); return { halt: '' }; } }
  const REF = refused(LOG), skip = { n: 0 }, rows422 = []; { const ok = (k, c) => { if (!REF.has(k + '|' + String(c.id))) return true; skip.n++; rows422.push([jst(), k, c.id, c.shop, c.sku, k === '変更' ? c.price : '', REF.get(k + '|' + String(c.id))]); return false; }; P = { ...P, stop: P.stop.filter(c => ok('停止', c)), change: P.change.filter(c => ok('変更', c)) }; }
  const P0 = P.stop.length, C0 = P.change.length; let lim = '', last = 0, tk = await token(), halt = '', rows = []; const st = {}, t = mode === 'test';
  const flush = async () => { if (rows.length) { await append(OUT, '送信記録', RH, rows); rows = []; } };
  async function post(kind, c, product) {
    let code = 0, msg = ''; for (let i = 0; i < 2; i++) { try { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Buyma-Personal-Shopper-Api-Access-Token': tk }, body: JSON.stringify({ product }), signal: AbortSignal.timeout(60000) }); code = r.status; { const h = k => r.headers.get('x-rate-limit-' + k); if (h('limit')) lim = `${h('name') || ''} 上限${h('limit')}・残り${h('remaining')}・戻る時刻${h('reset') ? jst(Number(h('reset')) * 1000) : ''}`; } const x = await r.text(); msg = x.slice(0, 300); if (code === 429) { const u = Number(r.headers.get('x-rate-limit-reset')); msg = `reset=${u || 0} ` + msg; } if (code === 201) try { msg = JSON.parse(x).request_uid || ''; } catch { } } catch { code = 0; msg = '届かなかった'; } if (code === 401 && !i) { tk = await token(); continue; } break; }
    st[kind + code] = (st[kind + code] || 0) + 1; rows.push([jst(), kind, c.id || '', product.reference_number || c.ref || '', c.sku || '', product.price || '', code, msg, Date.now()]);
    if ([401, 403, 429].includes(code)) halt = `BUYMAが${code}を返したので止めた`; if (rows.length >= 20) await flush(); await sleep(1000); last = code; return code === 201 || code === 200;
  }
  const stop = c => { const p = full(c.raw, c.id, 'suspend'); return p ? post('停止', c, p) : false; }, go = () => !halt && left() > 3 * 60000;
  if (mode === 'probe') {   // 読むだけ：今の出品の中身をAPIで取れるか
    const id = (P.stop.find(c => !c.raw) || {}).id; for (const u of [API, `${API}?id=${id}`, API.replace('.json', `/${id}.json`), API.replace('.json', `/${id}`)]) { try { const r = await fetch(u, { headers: { 'X-Buyma-Personal-Shopper-Api-Access-Token': tk }, signal: AbortSignal.timeout(30000) }); const x = await r.text(); let k = ''; try { const j = JSON.parse(x); k = JSON.stringify(Object.fromEntries(Object.entries(j).map(([a, b]) => [a, Array.isArray(b) ? b.length + '件' : typeof b === 'object' && b ? Object.keys(b).slice(0, 12) : typeof b]))); } catch { } say(`読む試し ${u.replace(API.split('/api')[0], '').replace(String(id), '番号')}：${r.status} ${k.slice(0, 300)}`); } catch (e) { say('読む試し：届かない'); } await sleep(1000); }
    return { halt: '' };
  }
  const noData = [...P.stop, ...P.change].filter(c => !full(c.raw, c.id, 'publish')).length; if (noData) say(`送信：中身が手元に無くて送れない今の出品 ${noData}件`);
  const danger = P.stop.filter(c => c.why !== '上位に入らない' && full(c.raw, c.id, 'suspend')), weak = P.stop.filter(c => c.why === '上位に入らない' && full(c.raw, c.id, 'suspend')); P = { ...P, change: P.change.filter(c => full(c.raw, c.id, 'publish')) };
  let n = C0 + P.same.length + P.hold.length + P0, ng = 0, stopOk = true;
  for (const c of t ? danger.slice(0, 1) : danger) { if (!go()) break; if (await stop(c)) { n--; ng = 0; } else if ((last !== 422 && ++ng >= 3) || t) { stopOk = false; break; } }
  if (!stopOk) say('送信：「停止」が通らない。削除は使わず、停止だけ取りやめた');
  // 新規を先に全部、そのあと値段の変更（反応がある出品→値段の差が大きい順）
  const AD = t ? P.add.slice(0, 1) : P.add, heat = c => (c.wish || 0) * 10 + (c.view || 0), gap = c => c.now ? Math.abs(c.now - c.price) / c.now : 0, off = c => c.fix && c.fix.off ? 1 : 0;   // 在庫の無いサイズを買える状態にしている物を、いちばん先に直す
  const CH = (t ? P.change.slice(0, 1) : [...P.change].sort((a, b) => off(b) - off(a) || heat(b) - heat(a) || gap(b) - gap(a))).slice(0, CHG); let w = 0;
  const isRed = c => !!c.red, change = async list => { ng = 0; for (const c of list) { if (!go()) break; if (!t && !(await fresh(c, '変更'))) continue; if (await post('変更', c, full(c.raw, c.id, 'publish', c.price, c.fix))) ng = 0; else if (last !== 422 && ++ng >= 10) { say('送信：値段の変更が続けて通らないので取りやめた'); break; } } };   // 中身の誤り（422）はその1件だけの事なので、残りは続ける
  // 今の値段だと赤字になる出品は、新規より先に直す（1日の枠の外）。5,000件に届くまでは新規→値段、届いた後は値段→入れ替えの順（入れ替えが枠を使い切って値段が古くなるのを防ぐ）
  if (!t) await change(P.change.filter(isRed));
  const addAll = async () => { ng = 0; for (const c of AD) { if (!go() || c.sent) { if (c.sent) continue; break; }
    if (!t && !(await fresh(c, '新規'))) { c.sent = 1; continue; }
    if (n >= cap) { if (!stopOk || w >= weak.length || !swap) break; if (!(await stop(weak[w++]))) { stopOk = false; break; } n--; if (!go()) break; }
    c.sent = 1; if (await post('新規', c, buildProduct(c).product)) { n++; ng = 0; } else if (++ng >= 10) { say('送信：新規が続けて通らないので取りやめた'); break; } } };
  let swap = false; await addAll(); await change(t ? CH : CH.filter(c => !isRed(c))); swap = true; if (!t) await addAll();
  if (P.change.length > CH.length && !t) say(`送信：値段の変更 ${P.change.length}件のうち、今日の残りの枠は ${CHG}件`);
  await flush(); say(`BUYMAが返した上限の表示：${lim || '表示なし'}`); if (skip.n) say(`前に中身の誤りで断られたので送らない ${skip.n}件（表「画面で直す物」に書いた）`); await replaceAll(OUT, '画面で直す物', ['時刻', '区分', '商品ID', '仕入れ先', '品番', '新しい値段', '断られた理由'], rows422).catch(() => { });
  say(`送信の結果 ${JSON.stringify(st)} ${halt}`); const sentOk = Object.entries(st).reduce((a, [k, v]) => a + (/20[01]$/.test(k) ? v : 0), 0); return { halt: halt.includes('429') ? '' : halt, rest: halt ? 0 : Math.min(CHG, P.change.length) - sentOk };
}
