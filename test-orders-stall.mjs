// 発送待ち滞留検知（stalls / waitingLines / unseenRows / truncRows）のテスト。orders.mjs と同じフォルダに置いて `node test-orders-stall.mjs` で実行する。
// ネットワーク・シート・鍵は使わない（4つの関数は純粋関数）。main() は argv 判定で走らない。
//
// 急ぎの基準（2026-12-19確定・改訂版v2）：
//   1. UECから発送完了の連絡があった取引が、その連絡から2時間たっても発送済みになっていない
//   2. 発送の期限の2日前
// の早い方。当初の「受注から48時間」は廃止。
// あわせて、期限が読めない（空・欄名違い等）物は「発送待ち：期限が読めない」として1日1回知らせる。
// 改訂版v3：①シート1へ渡す値全体の形（全行が配列）の試し、②miss／lost の24時間ごとの書き直し（unseenRows）と
// 日報への「一覧に出ない注文」の表示、③10ページ打ち切りの異常行（truncRows）を追加。
// 改訂版v3.1：終わった取引が毎日鳴り続ける問題への直し。isDone の試しと、main の組み立ての鏡
// （miss の振り分け・SCREEN_IDS の既定値・lost の名指し判定）の試しを追加。
import { stalls, waitingLines, unseenRows, truncRows, isDone } from './orders.mjs';

const T = s => Date.parse(s);
let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

// 35468606（HUGO BOSS）の実履歴：受注 2026-11-28 09:32、発送期限 2026-12-16 09:32。
// UECは12/17に発送済みだったが、BUYMA上の状態は12/19 03:26まで new（受注）のままだった。
// ※この模擬は期限に「元の期限」を入れている。実データでは、この取引は統合一覧自体に入っていなかった（レポート参照）。
const hugo = { id: 35468606, status: 'new', ordered_at: '2026-11-28 09:32:00 +0900', shipping_deadline: '2026-12-16 09:32:00 +0900' };
const r1 = stalls([hugo], [], T('2026-12-18T12:00:00+09:00'));
check('過去状態（12/18時点）で1件検出（Chatwork連携なしでも拾える）', r1.length === 1 && r1[0][1] === '35468606' && r1[0][2] === '異常');
check('理由は期限超過', r1.length === 1 && r1[0][6].includes('過ぎても'));

const dueOrder = { id: 90000001, status: 'new', ordered_at: '2026-12-15 10:00:00 +0900', shipping_deadline: '2026-12-20 09:32:00 +0900' };
check('期限の2日前ちょうどまでは検出しない', stalls([dueOrder], [], T('2026-12-18T09:31:00+09:00')).length === 0);
check('期限まで2日を切ったら検出', stalls([dueOrder], [], T('2026-12-18T09:33:00+09:00')).length === 1);

// 基準1（改訂版v2：連絡から2時間）
const farOrder = { id: 90000002, status: 'new', ordered_at: '2026-11-28 09:32:00 +0900', shipping_deadline: '2027-01-12 09:32:00 +0900' };
const uecMap = { '90000002': '2026-12-17 17:12:00 +0900' };
check('発送連絡から2時間未満はまだ検出しない', stalls([farOrder], [], T('2026-12-17T19:11:00+09:00'), { uecShippedAt: uecMap }).length === 0);
const r3 = stalls([farOrder], [], T('2026-12-17T19:13:00+09:00'), { uecShippedAt: uecMap });
check('発送連絡から2時間を過ぎたら検出（基準1・改訂版）', r3.length === 1 && r3[0][6].includes('UECの発送連絡') && r3[0][6].includes('2時間'));
check('UEC連絡の対応表が無ければ基準1は発火しない', stalls([farOrder], [], T('2026-12-18T00:30:00+09:00')).length === 0);
check('基準1の時間は設定で変えられる（uecAlertHours=24）', stalls([farOrder], [], T('2026-12-17T19:13:00+09:00'), { uecShippedAt: uecMap, uecAlertHours: 24 }).length === 0);

// 期限が読めない時に黙らない（改訂版v2で追加）
const noDue = { id: 90000004, status: 'new', ordered_at: '2026-12-15 10:00:00 +0900', shipping_deadline: '' };
const r5 = stalls([noDue], [], T('2026-12-18T12:00:00+09:00'));
check('期限が空なら「期限が読めない」で知らせる', r5.length === 1 && r5[0][6].includes('期限が読めない'));
check('期限の欄自体が無くても知らせる', stalls([{ id: 90000005, status: 'new', ordered_at: '2026-12-15 10:00:00 +0900' }], [], T('2026-12-18T12:00:00+09:00')).length === 1);
const noDueRow = at => [at, '90000004', '異常', '', '', '', '発送待ち：期限が読めない（発送期限が取れていない）'];
check('期限が読めない、は1日1回（1時間前は抑える）', stalls([noDue], [noDueRow('2026-12-18 11:00')], T('2026-12-18T12:00:00+09:00')).length === 0);
check('期限が読めない、は25時間たったらもう一度出す', stalls([noDue], [noDueRow('2026-12-17 11:00')], T('2026-12-18T12:00:00+09:00')).length === 1);

const oldOrder = { id: 90000003, status: 'new', ordered_at: '2026-12-15 10:00:00 +0900', shipping_deadline: '2027-01-15 10:00:00 +0900' };
check('受注から74時間でも期限が遠くUEC連絡が無ければ検出しない（48時間ルール廃止）', stalls([oldOrder], [], T('2026-12-18T12:00:00+09:00')).length === 0);

check('発送済み（product_sent）は検出しない', stalls([{ ...hugo, status: 'product_sent' }], [], T('2026-12-18T12:00:00+09:00')).length === 0);
check('仮受注（waiting_on_payment）は対象外', stalls([{ ...hugo, status: 'waiting_on_payment' }], [], T('2026-12-18T12:00:00+09:00')).length === 0);
check('キャンセルは対象外', stalls([{ ...hugo, status: 'canceled' }], [], T('2026-12-18T12:00:00+09:00')).length === 0);
check('期限が読めなくても発送済みなら知らせない', stalls([{ ...noDue, status: 'product_sent' }], [], T('2026-12-18T12:00:00+09:00')).length === 0);

const alertRow = at => [at, '35468606', '異常', '', '', '', '発送待ち滞留：発送の期限（2026-12-16 09:32）を過ぎても発送待ちのまま'];
check('再通知の間隔内（1時間前）は抑える', stalls([hugo], [alertRow('2026-12-18 11:00')], T('2026-12-18T12:00:00+09:00')).length === 0);
check('再通知の間隔を過ぎたら（25時間前）もう一度出す', stalls([hugo], [alertRow('2026-12-17 11:00')], T('2026-12-18T12:00:00+09:00')).length === 1);

// 日報への橋渡し（waitingLines）
check('発送待ちが無ければ「発送待ち 0件」だけ', JSON.stringify(waitingLines([], T('2026-12-18T12:00:00+09:00'))) === JSON.stringify(['発送待ち 0件']));
const wl = waitingLines([hugo], T('2026-12-18T12:00:00+09:00'));
check('発送待ち1件：取引ID・注文日・日数・期限が出る', wl.length === 2 && wl[1].includes('取引ID 35468606') && wl[1].includes('2026-11-28') && wl[1].includes('20日目') && wl[1].includes('2026-12-16 09:32'));
const wl2 = waitingLines([dueOrder, hugo, { ...hugo, id: 90000009, status: 'product_sent' }], T('2026-12-18T12:00:00+09:00'));
check('発送待ちは古い順・発送済みは含まない', wl2.length === 3 && wl2[0].includes('2件') && wl2[1].includes('35468606') && wl2[2].includes('90000001'));
check('期限が読めない物は「期限 読めない」と出す', waitingLines([noDue], T('2026-12-18T12:00:00+09:00'))[1].includes('期限 読めない'));

// 一覧に出ない取引の再通知（v3・②）
const lostRow = at => [at, '35468606', '異常', '', '', '', '画面にはあるのに、プログラムからは見えない'];
check('lost：異常行が無ければ出す', unseenRows([], ['35468606'], [], T('2026-12-18T12:00:00+09:00')).length === 1);
check('lost：1時間前の異常行は抑える', unseenRows([], ['35468606'], [lostRow('2026-12-18 11:00')], T('2026-12-18T12:00:00+09:00')).length === 0);
check('lost：12/16 07:03の行は12/18には書き直す（漏れの実形）', unseenRows([], ['35468606'], [lostRow('2026-12-16 07:03')], T('2026-12-18T12:00:00+09:00')).length === 1);
const mr = unseenRows(['77777777'], [], [], T('2026-12-18T12:00:00+09:00'));
check('miss：窓口の理由で出す', mr.length === 1 && mr[0][6].includes('窓口の記録から拾った'));
check('解消した取引（miss/lostに挙がらない）は出ない', unseenRows([], [], [lostRow('2026-12-16 07:03')], T('2026-12-18T12:00:00+09:00')).length === 0);

// 日報に一覧に出ない注文を並べる（v3・②）
const wlu = waitingLines([hugo], T('2026-12-18T12:00:00+09:00'), [{ id: '35468606', kind: 'lost' }]);
check('日報：発送待ちと一覧に出ない注文の両方が並ぶ', wlu.length === 4 && wlu[2] === '一覧に出ない注文 1件' && wlu[3].includes('取引ID 35468606'));
check('日報：発送待ち0件でも一覧に出ない注文は出る', waitingLines([], T('2026-12-18T12:00:00+09:00'), [{ id: '77777777', kind: 'miss' }]).length === 3);

// 10ページ打ち切り（v3・③）
check('打ち切りでなければ出ない', truncRows(false, [], T('2026-12-18T12:00:00+09:00')).length === 0);
const trr = truncRows(true, [], T('2026-12-18T12:00:00+09:00'));
check('打ち切ったら「注文の一覧を途中で打ち切った」を出す', trr.length === 1 && trr[0][1] === '注文の確認' && trr[0][6].includes('打ち切った'));
check('打ち切りは1日1回（1時間前は抑える）', truncRows(true, [['2026-12-18 11:00', '注文の確認', '異常', '', '', '', '注文の一覧を途中で打ち切った（10ページで打ち切り。一覧が全部ではない）']], T('2026-12-18T12:00:00+09:00')).length === 0);

// シート1へ渡す値全体の形（v3・①）：main() の組み立てと同じ形で、全行が配列であること
const wlOut = waitingLines([hugo], T('2026-12-18T12:00:00+09:00'), [{ id: '35468606', kind: 'lost' }]);
const sheet1Vals = [[`更新 2026-12-18 12:00`], [`件数 一覧0・窓口0・画面で見た取引1・見えない1`], ...wlOut.map(s => [s]), [`異常 2026-12-18 11:00 35468606：画面にはあるのに、プログラムからは見えない`], [`注文 2026-12-18 10:00 取引ID 90000001：商品名（受注・）`]];
check('シート1の全行が配列（文字列のまま広げていない）', sheet1Vals.every(r => Array.isArray(r)));
check('シート1の日報行は1要素の文字列の配列', sheet1Vals.slice(2, 2 + wlOut.length).every(r => r.length === 1 && typeof r[0] === 'string'));

// 終わった取引が毎日鳴り続ける問題（v3.1）
check('isDone：発送済み・到着・キャンセル・強制キャンセルは終わった状態', ['product_sent', 'product_received', 'canceled', 'forcibly_canceled'].every(s => isDone({ status: s })));
check('isDone：受注・仮受注は終わっていない', !isDone({ status: 'new' }) && !isDone({ status: 'waiting_on_payment' }));
check('isDone：中身なし・状態なしは終わったことにしない', !isDone(null) && !isDone({}) && !isDone({ status: '' }));

// ①SCREEN_IDS の既定値（main の式の鏡）
const scrOf = v => String(v || '').split(',').filter(Boolean);
check('①SCREEN_IDS未設定では対象なし（既定値に35468606が残らない）', scrOf(undefined).length === 0 && scrOf('').length === 0);
check('①SCREEN_IDSを設定した時だけ対象になる', JSON.stringify(scrOf('35468606')) === JSON.stringify(['35468606']));

// ②miss の振り分け（main の組み立ての鏡）
const assembleMiss = (last, apiIds) => { const seenIds = new Set(apiIds), list = [], miss = []; let hookOnly = 0; for (const [id, o] of last) if (!seenIds.has(id)) { seenIds.add(id); list.push(o); hookOnly++; if (!isDone(o)) miss.push(id); } return { list, miss, hookOnly, seenIds }; };
const hookLast = new Map([
  ['A', { id: 'A', status: 'product_sent' }], ['B', { id: 'B', status: 'new' }], ['C', { id: 'C', status: 'product_received' }],
  ['D', { id: 'D', status: 'new' }], ['E', { id: 'E', status: 'canceled' }], ['F', { id: 'F', status: 'forcibly_canceled' }], ['G', { id: 'G', status: 'waiting_on_payment' }],
]);
const am = assembleMiss(hookLast, ['D']);
check('②窓口にしか無い6件は全て一覧へ足して記録する（hookOnly=6）', am.hookOnly === 6 && am.list.length === 6);
check('②miss は終わっていない物だけ（受注・仮受注）', JSON.stringify(am.miss) === JSON.stringify(['B', 'G']));
check('②一覧の件数の数え方は変わらない（一覧＝seenIds−hookOnly）', am.seenIds.size - am.hookOnly === 1);

// ③lost の名指し判定（main の判定部分の鏡）
const namedDone = (status, text) => { if (status !== 200) return false; let o = null; try { o = JSON.parse(text); o = o.order || o; } catch { } return isDone(o); };
check('③名指しで発送済み・到着・キャンセルと読めたら外す', namedDone(200, '{"status":"product_sent"}') && namedDone(200, '{"order":{"status":"product_received"}}') && namedDone(200, '{"status":"canceled"}'));
check('③名指しで受注のまま・読めない物は外さない', !namedDone(200, '{"status":"new"}') && !namedDone(404, '') && !namedDone(200, 'not json'));

console.log('TEST:', ok ? 'ALL PASS' : 'FAILED');
process.exit(ok ? 0 : 1);
