// hibi の webhook 失敗突き合わせ（2026-12-19 直し）のテスト
// 受け付けられた（応答20x）送信でも、webhook に失敗知らせがある物は「通らなかった」に数えることを確かめる。
// あわせて、失敗知らせが無い物・受付番号が無い物は従来どおり数えること、再送達の重複で二重に数えないこと、
// 既存の読み取り（sentRows の種別・応答）が壊れていないことを確かめる。
import { sentRows, mergeLogs, day, failedUids, applyHookFails, screenRows } from './hibi.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

const UIDFAIL1 = '20261217958000000000000000001', UIDFAIL2 = '20261217958000000000000000002', UIDOK = '20261217958000000000000000003', UIDFAIL9 = '20261217958000000000000000009';

// --- failedUids：失敗知らせ（status空・request_uidあり）だけを拾い、重複は1件 ---
const hookRows = [
  ['2026-12-17T05:00:00.000Z', '', UIDFAIL1, 'REF-A', '', ''],            // 失敗知らせ
  ['2026-12-17T05:01:00.000Z', '', UIDFAIL1, 'REF-A', '', ''],            // 同じ失敗の再送達
  ['2026-12-17T05:02:00.000Z', '', UIDFAIL1, 'REF-A', '', ''],            // 同じ失敗の再送達
  ['2026-12-17T05:03:00.000Z', 'product/update', UIDOK, '', '12345', 'public'], // 商品イベント（失敗ではない）
  ['2026-12-17T05:04:00.000Z', '', '', 'REF-X', '', ''],                   // 受付番号が無い行
  ['2026-12-17T05:05:00.000Z', '', UIDFAIL2, '', '222', ' '],              // status が空白だけの失敗知らせ
];
const fails = failedUids(hookRows);
check('failedUids: 失敗知らせの番号だけが入る', fails.has(UIDFAIL1) && fails.has(UIDFAIL2) && !fails.has(UIDOK) && fails.size === 2);
check('failedUids: 空の入力でも壊れない', failedUids([]).size === 0 && failedUids(null).size === 0);

// --- sentRows：送信結果から受付番号を取り出す。種別・応答の従来動作はそのまま ---
const lookup = new Map([['REF-NEW', '新規出品']]);
const sr = sentRows([
  ['REF-NEW', '', '2026-12-17 10:00', 'accepted ' + UIDFAIL9, '5000', '', ''],   // 受付番号つき
  ['STOP-999', '999', '2026-12-17 11:00', 'accepted', '6000', '', ''],            // 受付番号なし
  ['PRICE-888', '888', '2026-12-17 12:00', '未送信（通信の上限）', '7000', '', ''], // 送れていない物
], lookup);
check('sentRows: 受付番号つきは応答201で番号が残る', sr[0][6] === '201' && sr[0][7] === UIDFAIL9 && sr[0][1] === '新規');
check('sentRows: 受付番号なしは応答201で番号は空', sr[1][6] === '201' && sr[1][7] === '' && sr[1][1] === '停止');
check('sentRows: 未送信は応答がそのまま（201にしない）', sr[2][6] === '未送信（通信の上限）' && sr[2][1] === '変更');
// 状態にJSONで受付番号が書かれた行（再開の送信で実在する形）からも番号を取る
const sr2 = sentRows([['RESTART2-555', '555', '2026-12-17 22:49', '受付', '', '', '{"request_uid":"' + UIDFAIL2 + '","request_received_at":"2026-12-17T22:49:34+09:00"}']], new Map());
check('sentRows: 状態のJSONからも受付番号を取る', sr2[0][6] === '201' && sr2[0][7] === UIDFAIL2 && sr2[0][1] === '再開');

// --- applyHookFails + day：失敗した送信が成功から「通らなかった」へ移り、合計は変わらない ---
// 送信記録の形（時刻・区分・商品ID・管理番号・品番・値段・応答・受付番号）
const log = [
  ['2026-12-17 10:00', '新規', '', 'REF-A', '', '10000', '201', UIDFAIL1],  // 失敗した新規
  ['2026-12-17 10:01', '新規', '', 'REF-B', '', '20000', '201', UIDOK],     // 通った新規
  ['2026-12-17 10:02', '停止', '111', '', '', '', '201', UIDFAIL2],          // 失敗した停止
  ['2026-12-17 10:03', '変更', '222', '', '', '30000', '201', ''],           // 受付番号なし（従来どおり）
  ['2026-12-17 10:04', '新規', '', 'REF-E', '', '40000', '422', '{"errors":{}}'], // もともと通らなかった物
];
const before = day('2026-12-17', log, [], [], '', 'now');
check('直す前: 新規2・停止1・変更1・通らなかった1', before[3] === 2 && before[4] === 1 && before[5] === 1 && before[6] === 1);
const after = day('2026-12-17', applyHookFails(log, fails), [], [], '', 'now');
check('直した後: 新規1・停止0・変更1・通らなかった3', after[3] === 1 && after[4] === 0 && after[5] === 1 && after[6] === 3);
check('直した後: 4列の合計は直す前と同じ（行は消えない）', after[3] + after[4] + after[5] + after[6] === before[3] + before[4] + before[5] + before[6]);
check('applyHookFails: 失敗集合が空なら何も変えない', JSON.stringify(applyHookFails(log, new Set())) === JSON.stringify(log));

// --- mergeLogs との組み合わせ：同じ送信が両方の記録にあっても1回だけ、失敗なら「通らなかった」に1回だけ ---
const log0 = [['2026-12-17 10:00', '新規', '', 'REF-A', '', '10000', '201', UIDFAIL1]];
const fromBook = sentRows([['REF-A', '', '2026-12-17 10:00', 'accepted ' + UIDFAIL1, '10000', '', '']], new Map([['REF-A', '新規出品']]));
const merged = mergeLogs(log0, fromBook);
check('mergeLogs: 同じ送信は1行にまとまる', merged.length === 1);
const mAfter = day('2026-12-17', applyHookFails(merged, fails), [], [], '', 'now');
check('mergeLogs+直し: 新規0・通らなかった1（二重に数えない）', mAfter[3] === 0 && mAfter[6] === 1);

// --- 送信済みブック経由の失敗した停止も移る ---
const bookStop = sentRows([['STOP-999', '999', '2026-12-17 11:00', 'accepted ' + UIDFAIL9, '6000', '', '']], new Map());
const bAfter = day('2026-12-17', applyHookFails(bookStop, new Set([UIDFAIL9])), [], [], '', 'now');
check('送信済み経由: 失敗した停止は停止0・通らなかった1', bAfter[4] === 0 && bAfter[6] === 1);

// --- 画面操作の行は突き合わせの対象外（受付番号が無く、実物で効いている） ---
const scr = screenRows([['140891741', '画面値段', '2026-12-18 20:53', 'Muse（画面操作）', '494190', '']]);
check('画面操作: applyHookFails を通しても応答201のまま', applyHookFails(scr, fails)[0][6] === '201');

console.log(ok ? 'ALL PASS' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
