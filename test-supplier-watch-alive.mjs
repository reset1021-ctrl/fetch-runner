// 変動検知の「生きている印」読み手（supplier-watch-alive.mjs）のテスト。
// ネットワーク・Drive・シートは使わない（純粋関数だけを試す）。
// 閾値30分・再通知6時間（2026-12-20 移行第1段の決定）。
import { parseStamp, watchVerdict, watchAliveRows, pickStampFile, watchConfigRows, fetchWatchStampStatus, WATCH_CONFIG_MARKER } from './supplier-watch-alive.mjs';

const T = s => Date.parse(s);
let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

const NOW = T('2026-12-20T12:00:00+09:00');
const fresh = { source: 'local-vm', stamp_at: '2026-12-20T11:58:00+09:00', last_ok_at: '2026-12-20T11:45:00+09:00' };
const stale = { source: 'local-vm', stamp_at: '2026-12-20T11:58:00+09:00', last_ok_at: '2026-12-20T11:20:00+09:00' };

// parseStamp
check('印 JSON を解釈できる', parseStamp(JSON.stringify(fresh))?.last_ok_at === fresh.last_ok_at);
check('壊れた JSON は null', parseStamp('{not json') === null);
check('空文字は null', parseStamp('') === null);

// watchVerdict
check('15分前なら正常', watchVerdict(fresh, NOW).stale === false);
check('40分前なら異常（閾値30分）', watchVerdict(stale, NOW).stale === true);
check('ちょうど30分は異常にしない', watchVerdict({ ...fresh, last_ok_at: '2026-12-20T11:30:00+09:00' }, NOW).stale === false);
check('31分で異常', watchVerdict({ ...fresh, last_ok_at: '2026-12-20T11:29:00+09:00' }, NOW).stale === true);
check('last_ok_at が空なら異常（成功時刻が無い）', watchVerdict({ ...fresh, last_ok_at: '' }, NOW).stale === true);
check('印が null なら行を出さない側（stale=false）', watchVerdict(null, NOW).stale === false);
check('理由に経過分が入る', watchVerdict(stale, NOW).why.includes('40分'));

// watchAliveRows
const rows = watchAliveRows([], stale, NOW);
check('異常行が1行出る', rows.length === 1 && rows[0][1] === '変動検知' && rows[0][2] === '異常');
check('異常行は7列', rows.length === 1 && rows[0].length === 7);
check('新鮮な印では行が出ない', watchAliveRows([], fresh, NOW).length === 0);
check('印が読めない（null）では行が出ない', watchAliveRows([], null, NOW).length === 0);

// 再通知は6時間あける：3時間前に同じ異常行があれば出さない、7時間前なら出す
const recent = [['2026-12-20 09:00', '変動検知', '異常', '', '', '', '変動検知が…']];
check('3時間前の異常行があれば再通知しない', watchAliveRows(recent, stale, NOW).length === 0);
const old = [['2026-12-20 05:00', '変動検知', '異常', '', '', '', '変動検知が…']];
check('7時間前の異常行なら再通知する', watchAliveRows(old, stale, NOW).length === 1);
// 他の識別子の異常行は再通知判定に影響しない
const other = [['2026-12-20 11:50', '店の表', '異常', '', '', '', '…']];
check('他の異常行は影響しない', watchAliveRows(other, stale, NOW).length === 1);

// pickStampFile：同名の重複からは更新時刻が最新の1件を選ぶ（古い方を掴まない）
check('重複からは最新の物を選ぶ', pickStampFile([
  { id: 'old', modifiedTime: '2026-12-20T01:39:59.148Z' },
  { id: 'new', modifiedTime: '2026-12-20T22:09:18.827Z' },
])?.id === 'new');
check('並び順に依存しない', pickStampFile([
  { id: 'new', modifiedTime: '2026-12-20T22:09:18.827Z' },
  { id: 'old', modifiedTime: '2026-12-20T01:39:59.148Z' },
])?.id === 'new');
check('空なら null', pickStampFile([]) === null && pickStampFile(null) === null);
check('id の無い要素は除く', pickStampFile([{ modifiedTime: '2026-12-20T22:09:18.827Z' }]) === null);

// watchConfigRows：設定不足は黙らず異常行を出す（2026-12-21 穴17の根の直し）
const cfgRows = watchConfigRows([], 'no-folder', NOW);
check('設定不足（フォルダ未設定）で異常行が1行出る', cfgRows.length === 1 && cfgRows[0][1] === '変動検知' && cfgRows[0][2] === '異常');
check('設定行は7列で理由に設定印を含む', cfgRows.length === 1 && cfgRows[0].length === 7 && cfgRows[0][6].includes(WATCH_CONFIG_MARKER));
check('not-found でも異常行が出る', watchConfigRows([], 'not-found', NOW).length === 1);
check('bad-stamp でも異常行が出る', watchConfigRows([], 'bad-stamp', NOW).length === 1);
check('read-error では行を出さない（一時エラーの従来扱い）', watchConfigRows([], 'read-error', NOW).length === 0);
check('problem が null では行を出さない', watchConfigRows([], null, NOW).length === 0);
// 再通知の間隔は設定行同士だけで判定する
const recentCfg = [['2026-12-20 09:00', '変動検知', '異常', '', '', '', '…' + WATCH_CONFIG_MARKER + '…']];
check('3時間前の設定行があれば再通知しない', watchConfigRows(recentCfg, 'no-folder', NOW).length === 0);
const oldCfg = [['2026-12-20 05:00', '変動検知', '異常', '', '', '', '…' + WATCH_CONFIG_MARKER + '…']];
check('7時間前の設定行なら再通知する', watchConfigRows(oldCfg, 'no-folder', NOW).length === 1);
// 古さの異常行と設定行は互いに再通知を抑えない
check('直近の設定行は古さの異常行を抑えない', watchAliveRows(recentCfg, stale, NOW).length === 1);
check('直近の古さの異常行は設定行を抑えない', watchConfigRows(recent, 'no-folder', NOW).length === 1);

// fetchWatchStampStatus：フォルダ未設定はネットワークへ行かず 'no-folder'
const savedFolder = process.env.SUPPLIER_WATCH_STATE_FOLDER_ID;
const savedFolder2 = process.env.SUPPLIER_FULL_STATE_FOLDER_ID;
delete process.env.SUPPLIER_WATCH_STATE_FOLDER_ID;
delete process.env.SUPPLIER_FULL_STATE_FOLDER_ID;
const stNoFolder = await fetchWatchStampStatus('local-vm');
check('フォルダ未設定なら problem=no-folder で stamp は null', stNoFolder.problem === 'no-folder' && stNoFolder.stamp === null);
if (savedFolder) process.env.SUPPLIER_WATCH_STATE_FOLDER_ID = savedFolder;
if (savedFolder2) process.env.SUPPLIER_FULL_STATE_FOLDER_ID = savedFolder2;

console.log(ok ? 'ALL PASS' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
