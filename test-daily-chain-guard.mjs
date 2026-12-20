// 日次チェーンの二重実行防止ガード（guard-logic.mjs）のテスト。
// ネットワーク・シート読み取りは使わない（純粋関数だけを試す）。
// 背景：2026-12-20 朝、手動の本番（07:32〜07:43 全段成功）の後に、遅れた定時
// （08:50〜09:01）がもう1回本番を走らせた。チェーンの最初で「今日すでに本番が
// 成功している」行が日報にあれば、本番をせずに終わるための判断を試す。
import { readFileSync } from 'node:fs';
import { findTodayCompletedSuccess } from './daily-chain/guard-logic.mjs';
import { todayJst } from './daily-chain/recover-logic.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && !!cond; };

const TODAY = '2026-12-20';
const LAST = 'reaction（反応の写し・優先候補）';
const SV = 'send-verify（受付だけで効いていない検知）';

// 2026-12-20 朝の1回目（手動本番）の日報行を模したもの（最終段まで成功）
const morningRows = [
  ['2026-12-20 07:39', 'compare（件数・ID突合）', '成功（検知あり）', '材料表4969件', 'チェーン開始 2026-12-20 07:32'],
  ['2026-12-20 07:41', 'rebuild-listed（今の一覧の作り直し）', '成功', '合計5450件', ''],
  ['2026-12-20 07:43', SV, '成功', '確認できた1608件', 'チェーン終了 2026-12-20 07:43'],
  ['2026-12-20 07:43', LAST, '成功', '写し4969件', 'チェーン終了 2026-12-20 07:43'],
];

check('判定: 今日の全段成功（最終段にチェーン終了の印）→ 拾う',
  findTodayCompletedSuccess(morningRows, TODAY, LAST)?.[0] === '2026-12-20 07:43');
check('判定: 最終段が「成功（検知あり）」でも拾う',
  findTodayCompletedSuccess([['2026-12-20 07:43', LAST, '成功（検知あり）', '', 'チェーン終了 2026-12-20 07:43']], TODAY, LAST) !== null);
check('判定: 昨日の成功は拾わない',
  findTodayCompletedSuccess([['2026-12-19 07:43', LAST, '成功', '', 'チェーン終了 2026-12-19 07:43']], TODAY, LAST) === null);
check('判定: 今日でも最終段が失敗なら拾わない（チェーン終了の印があっても）',
  findTodayCompletedSuccess([['2026-12-20 07:43', LAST, '失敗', '', '終了コード 3／チェーン終了 2026-12-20 07:43']], TODAY, LAST) === null);
check('判定: 最終段の成功でも「チェーン終了」の印が無ければ拾わない（部分実行・実行中）',
  findTodayCompletedSuccess([['2026-12-20 07:43', LAST, '成功', '', '']], TODAY, LAST) === null);
check('判定: 前段の成功だけでは拾わない（最終段の行が要る）',
  findTodayCompletedSuccess(morningRows.slice(0, 3), TODAY, LAST) === null);
check('判定: 最終段が未実行の行は拾わない',
  findTodayCompletedSuccess([['2026-12-20 07:43', LAST, '未実行', '', '前段が止まったため／チェーン終了 2026-12-20 07:43']], TODAY, LAST) === null);
check('判定: 空・null・列不足でも落ちず null',
  findTodayCompletedSuccess([], TODAY, LAST) === null &&
  findTodayCompletedSuccess(null, TODAY, LAST) === null &&
  findTodayCompletedSuccess(undefined, TODAY, LAST) === null &&
  findTodayCompletedSuccess([['2026-12-20 07:43'], [], null], TODAY, LAST) === null);
check('判定: 前日の行に混ざっていても今日の行を拾う',
  findTodayCompletedSuccess([
    ['2026-12-19 07:43', LAST, '成功', '', 'チェーン終了 2026-12-19 07:43'],
    ...morningRows,
  ], TODAY, LAST)?.[0] === '2026-12-20 07:43');

// 今日（JST）の算出は recover-logic の正本を使う
check('日付: 2026-12-19T21:07Z は 2026-12-20（JST 06:07）', todayJst(Date.parse('2026-12-19T21:07:00Z')) === TODAY);
check('日付: 2026-12-20T14:59Z は 2026-12-20（JST 23:59）', todayJst(Date.parse('2026-12-20T14:59:00Z')) === TODAY);
check('日付: 2026-12-20T15:00Z は 2026-12-21（JST 0:00）', todayJst(Date.parse('2026-12-20T15:00:00Z')) === '2026-12-21');

// 静的チェック：チェーン本体とワークフローに、ガードの要が入っていること
const chain = readFileSync(new URL('./daily-chain/daily-chain.mjs', import.meta.url), 'utf8');
check('静的: チェーン本体がガードの判断を呼んでいる', chain.includes('findTodayCompletedSuccess'));
check('静的: ガードは本番（APPLY）の時だけ効く', chain.includes('if (APPLY && !REPORT_DRY_RUN && !FORCE'));
check('静的: 日報が読めない時は本番をしない（fail-closed）', chain.includes('日報（${REPORT_TAB}）が読めないため、この回は本番をしません'));
check('静的: 強行の逃げ道 CHAIN_FORCE がある', chain.includes("process.env.CHAIN_FORCE === '1'"));
const yml = readFileSync(new URL('./.github/workflows/daily-chain.yml', import.meta.url), 'utf8');
check('静的: ワークフローに force 入力と CHAIN_FORCE がある', yml.includes('force:') && yml.includes('CHAIN_FORCE'));

console.log(ok ? 'ALL PASS' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
