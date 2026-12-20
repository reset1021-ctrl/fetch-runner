// 反応の優先候補ロジック（2026-12-20 論点7）のテスト。
// `node test-reaction-priority.mjs` で実行する。ネットワーク・シート・鍵は使わない。
import { computePriority, parseMaterial, latestReactionAt, buildSnapshot, reportLine, COUPON_IDS } from './reaction-priority.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };
const DAY = 864e5;
const NOW = Date.parse('2026-12-20T00:00:00+09:00');
// 写しの行：[商品ID, 閲覧, ほしいもの, 反応の時刻(ms), 仕入れ先, 公開日]
const row = (id, view, wish, atMs, shop = 'BIFFI', pub = '2026/11/01 10:00') => [id, view, wish, atMs, shop, pub];
const fresh = NOW - 1 * DAY;   // 反応の時刻が新しい
const stale = NOW - 20 * DAY;  // 14日より古い

// --- 写しが1日分だけ：増えた分は計算できず、その事が明記される。候補はほしいもの累計のみ ---
{
  const snaps = [{ date: '2026-12-20', takenAt: NOW, items: [row('1', 5, 2, fresh), row('2', 9, 0, fresh), row('3', 0, 0, fresh)] }];
  const r = computePriority(snaps, NOW);
  check('1日分：増分は計算不可', r.incrementAvailable === false);
  check('1日分：注記に「計算できない」と書かれる', /計算できない/.test(r.note));
  check('1日分：ほしいもの累計がある物だけが候補（区分2）', r.candidates.length === 1 && r.candidates[0].id === '1' && r.candidates[0].tier === 2);
  check('1日分：閲覧だけの物は候補に入らない', !r.candidates.some(c => c.id === '2'));
}

// --- 写しが8日分：直近7日の増えた分で区分が付く ---
{
  const old = { date: '2026-12-13', takenAt: NOW - 7 * DAY, items: [row('1', 10, 1, NOW - 7 * DAY), row('2', 10, 3, NOW - 7 * DAY), row('3', 10, 0, NOW - 7 * DAY), row('4', 0, 0, NOW - 7 * DAY)] };
  const latest = { date: '2026-12-20', takenAt: NOW, items: [row('1', 12, 4, fresh), row('2', 30, 3, fresh), row('3', 25, 0, fresh), row('4', 0, 0, fresh)] };
  const r = computePriority([old, latest], NOW);
  check('8日分：増分が計算できる', r.incrementAvailable === true && r.baselineDate === '2026-12-13');
  check('8日分：ほしいものが増えた物が区分1', r.candidates.find(c => c.id === '1')?.tier === 1);
  check('8日分：ほしいもの累計あり（増えていない）は区分2', r.candidates.find(c => c.id === '2')?.tier === 2);
  check('8日分：閲覧だけ増えた物は区分3', r.candidates.find(c => c.id === '3')?.tier === 3);
  check('8日分：区分1が先頭', r.candidates[0].id === '1');
  check('8日分：反応がほぼ無い物は候補外', !r.candidates.some(c => c.id === '4'));
}

// --- 除外：クーポン（期限内）・ANTONIOLI・数字が古い物 ---
{
  const couponId = COUPON_IDS[0];
  const snaps = [{ date: '2026-12-20', takenAt: NOW, items: [
    row(couponId, 5, 9, fresh),
    row('A1', 5, 9, fresh, 'ANTONIOLI'),
    row('S1', 5, 9, stale),
    row('N1', 5, 9, null),
    row('OK', 5, 9, fresh),
  ] }];
  const r = computePriority(snaps, NOW);
  check('除外：クーポン対象は候補に入らない', !r.candidates.some(c => c.id === couponId) && r.counts.excludedCoupon === 1);
  check('除外：ANTONIOLIは候補に入らない', !r.candidates.some(c => c.id === 'A1') && r.counts.excludedAntonioli === 1);
  check('除外：数字が14日より古い物と時刻が無い物は「不明」', r.counts.unknown === 2 && !r.candidates.some(c => c.id === 'S1' || c.id === 'N1'));
  check('除外：通常の物は候補に入る', r.candidates.some(c => c.id === 'OK'));
}
// クーポンは期限（12/25）を過ぎたら候補に戻る
{
  const couponId = COUPON_IDS[0];
  const later = Date.parse('2026-12-27T00:00:00+09:00');
  const snaps = [{ date: '2026-12-27', takenAt: later, items: [row(couponId, 5, 9, later - DAY)] }];
  const r = computePriority(snaps, later);
  check('除外：クーポンは12/25を過ぎたら候補に戻る', r.candidates.some(c => c.id === couponId) && r.counts.excludedCoupon === 0);
}

// クーポンの境界日：期限当日（12/25）までは除外、翌日（12/26）から候補に戻る（日付をずらした確認）
{
  const couponId = COUPON_IDS[0];
  const onLimit = Date.parse('2026-12-25T00:00:00+09:00');
  const rOn = computePriority([{ date: '2026-12-25', takenAt: onLimit, items: [row(couponId, 5, 9, onLimit - DAY)] }], onLimit);
  check('境界日：12/25当日はクーポン対象はまだ除外', !rOn.candidates.some(c => c.id === couponId) && rOn.counts.excludedCoupon === 1);
  const after = Date.parse('2026-12-26T00:00:00+09:00');
  const rAfter = computePriority([{ date: '2026-12-26', takenAt: after, items: [row(couponId, 5, 9, after - DAY)] }], after);
  check('境界日：12/26はクーポン対象が候補に戻る', rAfter.candidates.some(c => c.id === couponId) && rAfter.counts.excludedCoupon === 0);
}

// --- 出品14日未満：反応なし扱いしない（候補の集計から分けて数える） ---
{
  const snaps = [{ date: '2026-12-20', takenAt: NOW, items: [
    row('NEW0', 0, 0, fresh, 'BIFFI', '2026/12/15 10:00'),   // 出品5日・反応なし
    row('OLD0', 0, 0, fresh, 'BIFFI', '2026/11/01 10:00'),   // 出品49日・反応なし
    row('NEWW', 0, 2, fresh, 'BIFFI', '2026/12/15 10:00'),   // 出品5日・ほしいものあり
  ] }];
  const r = computePriority(snaps, NOW);
  check('14日未満：反応なしは「反応なし」に数えない', r.counts.noReaction === 1 && r.counts.newNoReaction === 1);
  check('14日未満：反応があれば候補に入り、新規の印が付く', r.candidates.some(c => c.id === 'NEWW' && c.isNew));
}

// --- 材料表と反応タブの読み取り ---
{
  const values = [['商品ID', '仕入れ先', '閲覧', 'ほしいもの', '公開日'], ['111', 'BIFFI', '3', '1', '2026/11/01 10:00'], ['222', 'ANTONIOLI', '', '', '']];
  const m = parseMaterial(values);
  check('材料表：見出し名で列を引き、空は0', m.get('111').view === 3 && m.get('222').wish === 0);
  const at = latestReactionAt([['111', 1, 1, 0, 100], ['111', 2, 2, 0, 300], ['111', 3, 3, 0, 200], ['222', 0, 0, 0, '']]);
  check('反応タブ：商品ごとの最新の時刻を取る', at.get('111') === 300 && !at.has('222'));
  const snap = buildSnapshot(m, at, NOW);
  check('写し：行に時刻と店と公開日が入る', snap.items.find(r => r[0] === '111')[3] === 300 && snap.items.find(r => r[0] === '111')[4] === 'BIFFI');
}

// --- 「一覧が古い」印（チェーン1〜4段目の失敗日の写しは増えた分の計算から外す） ---
{
  const m = parseMaterial([['商品ID', '仕入れ先', '閲覧', 'ほしいもの', '公開日'], ['111', 'BIFFI', '3', '1', '2026/11/01 10:00']]);
  const at = new Map([['111', 300]]);
  check('印：buildSnapshot の指定で staleList が付く', buildSnapshot(m, at, NOW, { staleList: true }).staleList === true);
  check('印：指定が無ければ印は付かない', !buildSnapshot(m, at, NOW).staleList);
}
{
  // 基準候補が印つきだけの日：増えた分は計算できない
  const oldStale = { date: '2026-12-13', takenAt: NOW - 7 * DAY, staleList: true, items: [row('1', 10, 1, NOW - 7 * DAY)] };
  const latest = { date: '2026-12-20', takenAt: NOW, items: [row('1', 12, 4, fresh)] };
  const r = computePriority([oldStale, latest], NOW);
  check('印：印つきの写しは基準に使わない（増分は計算不可）', r.incrementAvailable === false && r.baselineDate === null);
  check('印：基準から外した事が注記と件数に出る', /一覧が古い/.test(r.note) && r.counts.staleSnapshots === 1 && r.counts.latestStaleList === false);
  check('印：増分が無い間はほしいもの累計のみが候補（区分2）', r.candidates.length === 1 && r.candidates[0].tier === 2);
}
{
  // 印つきより古い正常な写しがあれば、そちらを基準に使う
  const older = { date: '2026-12-06', takenAt: NOW - 14 * DAY, items: [row('1', 10, 1, NOW - 14 * DAY)] };
  const midStale = { date: '2026-12-13', takenAt: NOW - 7 * DAY, staleList: true, items: [row('1', 99, 99, NOW - 7 * DAY)] };
  const latest = { date: '2026-12-20', takenAt: NOW, items: [row('1', 12, 4, fresh)] };
  const r = computePriority([older, midStale, latest], NOW);
  check('印：印つきを飛ばして古い正常な写しを基準にする', r.incrementAvailable === true && r.baselineDate === '2026-12-06');
  check('印：基準が正常ならほしいもの増で区分1になる', r.candidates.find(c => c.id === '1')?.tier === 1);
}
{
  // 最新の写し自体が印つき：増えた分は計算しない
  const old = { date: '2026-12-13', takenAt: NOW - 7 * DAY, items: [row('1', 10, 1, NOW - 7 * DAY), row('2', 10, 0, NOW - 7 * DAY)] };
  const latestStale = { date: '2026-12-20', takenAt: NOW, staleList: true, items: [row('1', 12, 4, fresh), row('2', 30, 0, fresh)] };
  const r = computePriority([old, latestStale], NOW);
  check('印：最新の写しが印つきなら増分は計算しない', r.incrementAvailable === false && r.baselineDate === null && r.counts.latestStaleList === true);
  check('印：最新の印つきは注記に出る', /一覧が古い/.test(r.note));
  check('印：最新の印つきでも候補は累計のみ（閲覧だけ増えた物は入らない）', r.candidates.length === 1 && r.candidates[0].id === '1' && r.candidates[0].tier === 2);
  check('印：日報行にも最新の印つきが出る', /最新の写しは一覧が古い印つき/.test(reportLine(r)));
}

// --- 日報の1行 ---
{
  const snaps = [{ date: '2026-12-20', takenAt: NOW, items: [row('1', 5, 2, fresh)] }];
  const line = reportLine(computePriority(snaps, NOW));
  check('日報行：増分が計算できない時はその旨が出る', /計算不可/.test(line) && /写し1件/.test(line));
  check('日報行：候補の振り順（区分1＞区分2＞区分3）が出る', /振り順は区分1＞区分2＞区分3/.test(line));
}

console.log(ok ? 'TEST: ALL PASS' : 'TEST: FAIL');
process.exit(ok ? 0 : 1);
