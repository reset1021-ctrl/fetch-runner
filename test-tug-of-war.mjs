// 取り合い直し（2026-12-19）のテスト。同じフォルダの ichihon-send.mjs（直し版）から import して `node test-tug-of-war.mjs` で実行する。
// ネットワーク・シート・鍵は使わない（reconcile / stopGate は純粋関数）。
// 対象：①reconcile が返す live（商品ごとの最新の知らせ）②stopGate（最後に停止を送った物を外す関門に、今の一覧と「停止より後の公開の知らせ」の守りを足した物）
import { reconcile, stopGate } from './ichihon-send.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };
const T = s => Date.parse(s);

// 143081738（Max Mara）の実物の時刻：停止送信 2026-12-16 09:06（送信記録の時刻ms）、知らせは public（08:09）→ buyer_suspended（09:06:50）→ public（10:08:36）
const STOP_AT = 1797379608488;   // 送信記録の行4622の時刻(ms)。2026-12-16 09:06:48 JST
const PUB1 = '2026-12-16T08:09:19+09:00', SUSP = '2026-12-16T09:06:50+09:00', PUB2 = '2026-12-16T10:08:36+09:00';
const row = (id, state, upd, ref = 'REF1') => ['2026-12-16T00:00:00.000Z', '', '', ref, id, state, `{"updated_at":"${upd}","price":67040,"style_numbers":[{"number":"2611131283600001"}],"name":"Max Mara","buying_shop_name":"BIFFI","shop_urls":[{"url":"https://example.invalid/p"}]}`];

// --- reconcile の live ---
{
  const rec = reconcile([], [row('143081738', 'public', PUB1, 'BIFFI-2611131283600001'), row('143081738', 'buyer_suspended', SUSP, 'BIFFI-2611131283600001'), row('143081738', 'public', PUB2, 'BIFFI-2611131283600001')]);
  check('reconcile：届いた順でなく更新時刻で最新の知らせを選ぶ（live.state=public）', rec.live.get('143081738').state === 'public');
  check('reconcile：live.at は最後の公開の更新時刻', rec.live.get('143081738').at === T(PUB2));
  check('reconcile：今の出品に無い物も、最新の知らせが public なら cur に足される', rec.cur.some(c => String(c.id) === '143081738') && rec.add === 1);
}
{
  // 古い知らせが後から届き直しても（BUYMAは古い知らせを送り直す）、新しい方を使う
  const rec = reconcile([], [row('143081738', 'public', PUB2), row('143081738', 'buyer_suspended', SUSP), row('143081738', 'public', PUB1)]);
  check('reconcile：古い知らせの送り直しに負けない', rec.live.get('143081738').state === 'public' && rec.live.get('143081738').at === T(PUB2));
}
{
  const rec = reconcile([{ id: '111', ref: 'R', sku: 'S', now: 100 }], [row('111', 'buyer_suspended', SUSP, 'R')]);
  check('reconcile：従来の動き（最新の知らせが停止なら cur から減る）', rec.cur.length === 0 && rec.del === 1);
  check('reconcile：live は停止の物も返す', rec.live.get('111').state === 'buyer_suspended');
}
{
  // 土台の更新時刻（baseAt）：色の判定で「土台より後の画面操作があるか」を見るために、土台に採用したレコードの updated_at を cur に残す（2026-12-21）
  const rec = reconcile([], [row('143081738', 'public', PUB1), row('143081738', 'public', PUB2)]);
  const c = rec.cur.find(x => String(x.id) === '143081738');
  check('reconcile：baseAt は土台に採用した最新の知らせの更新時刻', c && c.baseAt === T(PUB2) && c.raw.includes(PUB2));
  const rec2 = reconcile([{ id: '222', ref: 'R', sku: 'S', now: 100 }], [row('222', 'public', PUB1, 'R')]);
  check('reconcile：既存の出品にも baseAt が付く', rec2.cur[0].baseAt === T(PUB1));
}

// --- stopGate ---
const C = id => ({ id, ref: 'REF-' + id });
const gate = (cur, lastSend, lastStopAt, bad = new Set(), listedNow = new Set(), live = new Map()) => stopGate(cur, lastSend, lastStopAt, bad, listedNow, live);
{
  const g = gate([C('1')], new Map([['1', '停止']]), new Map([['1', STOP_AT]]));
  check('関門：停止が最後で守りが無ければ外す（従来どおり）', g.drop.length === 1 && g.keep.length === 0);
}
{
  const g = gate([C('1')], new Map([['1', '停止']]), new Map([['1', STOP_AT]]), new Set(), new Set(['1']));
  check('関門：今の一覧で出品中なら残す', g.keep.length === 1 && g.savedListed.join() === '1' && g.drop.length === 0);
}
{
  const live = new Map([['143081738', { state: 'public', at: T(PUB2) }]]);
  const g = gate([C('143081738')], new Map([['143081738', '停止']]), new Map([['143081738', STOP_AT]]), new Set(), new Set(), live);
  check('関門：今の一覧が読めなくても、停止より後の公開の知らせで残す（143081738の実パターン）', g.keep.length === 1 && g.savedRestored.join() === '143081738');
}
{
  const live = new Map([['1', { state: 'public', at: T(PUB1) }]]);   // 公開の知らせは停止送信より前＝結果がまだ届いていない
  const g = gate([C('1')], new Map([['1', '停止']]), new Map([['1', STOP_AT]]), new Set(), new Set(), live);
  check('関門：公開の知らせが停止より前なら外す（関門本来の目的を維持）', g.drop.length === 1);
}
{
  const live = new Map([['1', { state: 'buyer_suspended', at: T(SUSP) }]]);   // 停止の結果が届いて止まっている
  const g = gate([C('1')], new Map([['1', '停止']]), new Map([['1', STOP_AT]]), new Set(), new Set(), live);
  check('関門：最新の知らせが停止なら外す', g.drop.length === 1);
}
{
  const g = gate([C('1'), C('2'), C('3')], new Map([['1', '変更'], ['2', '再開'], ['3', '停止']]), new Map([['3', STOP_AT]]), new Set(['REF-3']));
  check('関門：最後が変更・再開の物と、送信が失敗した物（bad）は従来どおり残す', g.keep.length === 3 && g.drop.length === 0);
}
{
  // 一覧にも知らせにも守りが無い物と、守られる物が混ざった時
  const live = new Map([['2', { state: 'public', at: T(PUB2) }]]);
  const g = gate([C('1'), C('2'), C('3')], new Map([['1', '停止'], ['2', '停止'], ['3', '停止']]), new Map([['1', STOP_AT], ['2', STOP_AT], ['3', STOP_AT]]), new Set(), new Set(['3']), live);
  check('関門：混在（外す1・知らせで残す1・一覧で残す1）', g.drop.map(c => c.id).join() === '1' && g.savedRestored.join() === '2' && g.savedListed.join() === '3' && g.keep.length === 2);
}

// --- 実パターンの通し（reconcile → stopGate、今の一覧なしでも残る） ---
{
  const rec = reconcile([], [row('143081738', 'public', PUB1, 'BIFFI-2611131283600001'), row('143081738', 'buyer_suspended', SUSP, 'BIFFI-2611131283600001'), row('143081738', 'public', PUB2, 'BIFFI-2611131283600001')]);
  const g = stopGate(rec.cur, new Map([['143081738', '停止']]), new Map([['143081738', STOP_AT]]), rec.bad, new Set(), rec.live);
  check('通し：143081738 が今の一覧なしでも残る', g.keep.some(c => String(c.id) === '143081738') && g.savedRestored.join() === '143081738');
}
console.log(ok ? 'TEST: ALL PASS' : 'TEST: FAILURES PRESENT');
process.exit(ok ? 0 : 1);
