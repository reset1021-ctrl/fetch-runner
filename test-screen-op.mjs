// 画面操作タブ（送信済みブック「画面操作」）の読み取り対応のテスト（2026-12-19・分離表示に合わせて改訂）
// hibi.mjs の screenRows と ichihon-logic.mjs の screenOpRow が、画面停止→停止・画面再開→再開・画面値段→変更 として
// 既存の集計・関門に乗ること、および既存の読み取り（sentKind / sentRow）が壊れていないことを確かめる。
// hibi の毎日の数字では、画面分はプログラム送信に混ぜず dayRow で別枠（画面 停止・画面 再開・画面 値段の変更）と
// 合計（合計 停止・合計 値段の変更）を出し、画面分が無い日は後ろの列が空で従来と同値になることを確かめる。
import { sentKind, sentRows, mergeLogs, day, dayRow, DH, screenRows, SCREENKIND } from './hibi.mjs';
import { sentRow, screenOpRow, screenOpLatest, baseStaleByScreenOp, jstMs } from './ichihon-logic.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

// 「画面操作」タブへ実際に書き足した23行（2026-12-19 バックフィルと同内容）
const TAB = [
  ['143081738', '画面再開', '2026-12-16 10:08', 'Muse（画面操作）', '', '誤停止からの公開への復帰'],
  ['140891741', '画面値段', '2026-12-18 20:53', 'Muse（画面操作）', '494190', '513,990円→494,190円'],
  ['142924355', '画面停止', '2026-12-18 20:59', 'Muse（画面操作）', '', 'SLAMJAMで全サイズ売り切れのため停止'],
  ...['140882545', '140882787', '140891579', '140891675', '140891794', '141351662', '141511054', '141733167', '141735078', '141736030', '141737288', '141742867', '142103874', '142104033', '142104042', '142105218', '143066212', '143077696', '143077812', '143078908']
    .map(id => [id, '画面停止', '2026-12-19 05:47', 'Muse（画面操作）', '', 'ANTONIOLI 70件検証の停止実行（05:44〜05:48）']),
];

// --- hibi 側 ---
const conv = screenRows(TAB);
check('hibi screenRows: 23行すべて変換される', conv.length === 23);
check('hibi screenRows: 区分は 停止21・再開1・変更1', conv.filter(r => r[1] === '停止').length === 21 && conv.filter(r => r[1] === '再開').length === 1 && conv.filter(r => r[1] === '変更').length === 1);
check('hibi screenRows: 応答は全件201（通らなかったに数えない）', conv.every(r => r[6] === '201'));
check('hibi screenRows: 値段変更の値段が残る', conv.find(r => r[2] === '140891741')[5] === '494190');
check('hibi screenRows: 対象外の種別は外れる', screenRows([['1', '画面削除', '2026-12-19 00:00', '', '', '']]).length === 0);
check('hibi mergeLogs: 既存ログと合わせても画面操作は落ちない', mergeLogs([], conv).length === 23);

// --- hibi の分離表示（dayRow）：プログラム分は従来どおり、画面分は別枠、合計も出す ---
// プログラム送信の記録（hibi のログの形：時刻・区分・商品ID・管理番号・品番・値段・応答）。12/19 に停止3・変更2（通った分）・新規1・通らなかった変更1
const PROG = [
  ['2026-12-19 01:00', '停止', '111', 'STOP-111', '', '10000', '201'],
  ['2026-12-19 02:00', '停止', '112', 'STOP-112', '', '10000', '201'],
  ['2026-12-19 03:00', '停止', '113', 'STOP-113', '', '10000', '201'],
  ['2026-12-19 04:00', '変更', '114', 'PRICE-114', '', '9000', '201'],
  ['2026-12-19 05:00', '変更', '115', 'PRICE-115', '', '9000', '201'],
  ['2026-12-19 06:00', '新規', '116', 'shop-116', '', '8000', '201'],
  ['2026-12-19 07:00', '変更', '117', 'PRICE-117', '', '9000', '422'],
];
const r19 = dayRow('2026-12-19', PROG, conv, [], [], 4968, 'x');
check('hibi dayRow: 見出しは16列（画面・合計の列が後ろに付く）', DH.length === 16 && DH[11] === '画面 停止' && DH[12] === '画面 再開' && DH[13] === '画面 値段の変更' && DH[14] === '合計 停止' && DH[15] === '合計 値段の変更');
check('hibi dayRow: 12/19 のプログラム分は従来どおり（新規1・停止3・変更2）', r19[3] === 1 && r19[4] === 3 && r19[5] === 2);
check('hibi dayRow: 12/19 の画面分は別枠（停止20・再開0・変更0）', r19[11] === 20 && r19[12] === 0 && r19[13] === 0);
check('hibi dayRow: 12/19 の合計が合う（停止3+20＝23・変更2+0＝2）', r19[14] === 23 && r19[15] === 2);
check('hibi dayRow: 先頭11列は day（プログラム分だけ）と一致する', JSON.stringify(r19.slice(0, 11)) === JSON.stringify(day('2026-12-19', PROG, [], [], 4968, 'x')));
check('hibi dayRow: 通らなかったはプログラム分だけ（画面分は入らない）', dayRow('2026-12-19', [], conv, [], [], 0, 'x')[6] === 0 && r19[6] === 1);
const r18 = dayRow('2026-12-18', [], conv, [], [], 0, 'x');
check('hibi dayRow: 12/18 は画面 停止1・画面 値段の変更1、合計も1・1', r18[11] === 1 && r18[13] === 1 && r18[14] === 1 && r18[15] === 1 && r18[4] === 0 && r18[5] === 0);
const r16 = dayRow('2026-12-16', [], conv, [], [], 0, 'x');
check('hibi dayRow: 12/16 は画面 再開1（合計列は無く画面分がそのまま合計）', r16[12] === 1 && r16[11] === 0 && r16.length === 16);
const rZ = dayRow('2026-12-19', PROG, [], [], [], 4968, 'x'), rN = dayRow('2026-12-15', PROG, conv, [], [], 0, 'x');
check('hibi dayRow: 画面分0の日は後ろの列が空で従来と同値', rZ.slice(11).every(v => v === '') && JSON.stringify(rZ.slice(0, 11)) === JSON.stringify(day('2026-12-19', PROG, [], [], 4968, 'x')) && rN.slice(11).every(v => v === ''));

// --- ichihon 側 ---
const ops = TAB.map(screenOpRow).filter(Boolean);
check('ichihon screenOpRow: 23行すべて変換される', ops.length === 23);
check('ichihon screenOpRow: 全件 ok・tried', ops.every(o => o.ok && o.tried));
check('ichihon screenOpRow: 対象外の種別・空行は null', screenOpRow(['1', '画面削除', '2026-12-19 00:00']) === null && screenOpRow([]) === null);
check('ichihon screenOpRow: 値段は数値で取れる', screenOpRow(TAB[1]).price === 494190 && screenOpRow(TAB[0]).price === null);

// 取り合い（143081738）の再現：送信記録では 12/16 09:06 の停止が最後でも、10:08 の画面再開が新しいので lastSend は再開になる
const stopSent = sentRow(['STOP-143081738', '143081738', '2026-12-16 9:06', 'accepted 20261216958000000000000000000', '650740', '', ''], '', []);
const resumeOp = screenOpRow(TAB[0]);
const timed = [[stopSent.at, stopSent.id, stopSent.kind], [resumeOp.at, resumeOp.id, resumeOp.kind]].sort((a, b) => a[0] - b[0]);
const lastSend = new Map(), lastStopAt = new Map();
for (const [at, id, kind] of timed) { lastSend.set(id, kind); if (kind === '停止') lastStopAt.set(id, at); }
check('ichihon 関門入力: 画面再開が最後の送信として残る（取り合い解消）', lastSend.get('143081738') === '再開' && resumeOp.at > stopSent.at);
const stopOp = screenOpRow(TAB[2]);
check('ichihon 関門入力: 画面停止は停止として扱われる', stopOp.kind === '停止' && stopOp.id === '142924355');

// --- 土台より後の画面操作の判定（2026-12-21。色の判定で土台を使わないための部品） ---
{
  const mixed = [...ops, stopSent];   // 画面操作分（screenOpRow）と送信記録分（sentRow）が混ざった readSent の戻りの形
  const latest = screenOpLatest(mixed);
  check('screenOpLatest: 画面操作分だけが入る（送信記録分は混ざらない）', latest.size === 23 && latest.get('143081738') === resumeOp.at);
  check('screenOpLatest: 同じ商品は一番新しい画面操作の時刻', screenOpLatest([screenOpRow(['999', '画面停止', '2026-12-19 01:00', '', '', '']), screenOpRow(['999', '画面値段', '2026-12-19 03:00', '', '', ''])]).get('999') === jstMs('2026-12-19 03:00'));
  check('screenOpLatest: 空・null でも壊れない', screenOpLatest([]).size === 0 && screenOpLatest(null).size === 0);
  const baseAt = jstMs('2026-12-19 02:00');
  check('baseStaleByScreenOp: 画面操作が土台より後なら true', baseStaleByScreenOp(baseAt, jstMs('2026-12-19 03:00')) === true);
  check('baseStaleByScreenOp: 画面操作が土台より前なら false', baseStaleByScreenOp(baseAt, jstMs('2026-12-19 01:00')) === false);
  check('baseStaleByScreenOp: 同じ時刻は「後」ではない', baseStaleByScreenOp(baseAt, baseAt) === false);
  check('baseStaleByScreenOp: 時刻が取れていない時は false（土台を従来どおり使う）', baseStaleByScreenOp(0, jstMs('2026-12-19 03:00')) === false && baseStaleByScreenOp(baseAt, 0) === false && baseStaleByScreenOp(undefined, undefined) === false);
}

// --- 既存の読み取りの回帰 ---
const lookup = new Map([['italist-ABC', '新規出品']]);
check('回帰 hibi sentKind: STOP→停止・PRICE→変更・店名は入口引き当て', sentKind('STOP200-1', lookup) === '停止' && sentKind('PRICE-1', lookup) === '変更' && sentKind('italist-ABC', lookup) === '新規');
check('回帰 ichihon sentRow: accepted 行は ok・tried・uid', (() => { const r = sentRow(['italist-ABC', '142000001', '2026-12-19 1:00', 'accepted 20261219958000000000000000001', '10000', '', ''], '', ['italist']); return r.kind === '新規' && r.ok && r.tried && r.uid.endsWith('1'); })());
check('回帰 ichihon sentRow: 未送信の行は tried=false', sentRow(['italist-ABC', '142000001', '2026-12-19 1:00', '未送信（通信の上限）', '10000', '', ''], '', ['italist']).tried === false);

console.log(ok ? 'TEST: ALL PASS' : 'TEST: FAILED');
process.exit(ok ? 0 : 1);
