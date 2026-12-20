// 日次チェーン自動取り戻し（GitHub内蔵方式）の判断ロジックのテスト。
// ネットワーク・GitHub API は使わない（純粋関数だけを試す）。
// 観点は Apps Script 版の test-missed-run-watch-recover.js（58件）のうち
// 判断に関わる物を移植したもの：
//   mrwRecoverDecision_ の分岐／mrwPickActiveRun_（待ち状態の全網羅）／
//   mrwPickTodaySuccessRun_（今日すでに本番が成功しているか）／mrwFindNewRun_。
import { readFileSync } from 'node:fs';
import {
  GH_ACTIVE_STATUSES, pickActiveRun, runDateJst, todayJst,
  pickTodaySuccessRun, pickTodayDispatchedRun, findNewRun, recoverDecision
} from './daily-chain/recover-logic.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && !!cond; };

const TODAY = '2026-12-20';
const AT_SCHEDULE = '2026-12-19T21:07:00Z'; // 2026-12-20 06:07 JST（定時の開始時刻）

// runDateJst / todayJst
check('日付変換: 定時開始時刻は今日（JST）', runDateJst({ created_at: AT_SCHEDULE }) === TODAY);
check('日付変換: JST 0時ちょうど（前日15:00Z）は今日', runDateJst({ created_at: '2026-12-19T15:00:00Z' }) === TODAY);
check('日付変換: JST 0時の1秒前は昨日', runDateJst({ created_at: '2026-12-19T14:59:59Z' }) === '2026-12-19');
check('日付変換: 解釈できない時刻は空', runDateJst({ created_at: 'not-a-date' }) === '' && runDateJst({}) === '' && runDateJst(null) === '');
check('今日の算出: 2026-12-19T22:35Z は 2026-12-20（JST 07:35）', todayJst(Date.UTC(2026, 11, 19, 22, 35, 0)) === TODAY);

// pickActiveRun（mrwPickActiveRun_ の移植）
check('実行中抽出: in_progress を拾う', pickActiveRun([{ id: 1, status: 'completed' }, { id: 2, status: 'in_progress' }])?.id === 2);
check('実行中抽出: queued を拾う', pickActiveRun([{ id: 3, status: 'queued' }])?.id === 3);
check('実行中抽出: 完了だけなら null', pickActiveRun([{ id: 1, status: 'completed' }, { id: 2, status: 'failure' }]) === null);
check('実行中抽出: 空・null でも null', pickActiveRun([]) === null && pickActiveRun(null) === null);
check('実行中抽出: waiting / requested / pending も拾う（待ち状態の漏れなし）',
  ['waiting', 'requested', 'pending'].every(st =>
    pickActiveRun([{ id: 7, status: 'completed' }, { id: 8, status: st }])?.id === 8));
check('待ち状態の正本に5状態が全部ある',
  ['queued', 'in_progress', 'waiting', 'requested', 'pending'].every(st => GH_ACTIVE_STATUSES[st] === true));

// pickTodaySuccessRun（mrwPickTodaySuccessRun_ の移植）
check('本番成功抽出: 今日（JST）の成功ランを拾う',
  pickTodaySuccessRun([{ id: 11, status: 'completed', conclusion: 'success', created_at: AT_SCHEDULE }], TODAY)?.id === 11);
check('本番成功抽出: 昨日の成功ランは拾わない',
  pickTodaySuccessRun([{ id: 12, status: 'completed', conclusion: 'success', created_at: '2026-12-18T21:07:00Z' }], TODAY) === null);
check('本番成功抽出: 失敗・実行中のランは拾わない',
  pickTodaySuccessRun([{ id: 13, status: 'completed', conclusion: 'failure', created_at: AT_SCHEDULE }], TODAY) === null &&
  pickTodaySuccessRun([{ id: 14, status: 'in_progress', conclusion: null, created_at: AT_SCHEDULE }], TODAY) === null &&
  pickTodaySuccessRun([], TODAY) === null && pickTodaySuccessRun(null, TODAY) === null);

// pickTodayDispatchedRun（1日1回の近似）
check('試行抽出: 今日の workflow_dispatch ランを拾う',
  pickTodayDispatchedRun([{ id: 21, event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', created_at: AT_SCHEDULE }], TODAY)?.id === 21);
check('試行抽出: schedule のランは試行に数えない',
  pickTodayDispatchedRun([{ id: 22, event: 'schedule', status: 'completed', conclusion: 'success', created_at: AT_SCHEDULE }], TODAY) === null);
check('試行抽出: 昨日の dispatch は拾わない',
  pickTodayDispatchedRun([{ id: 23, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', created_at: '2026-12-18T21:07:00Z' }], TODAY) === null);

// findNewRun（mrwFindNewRun_ の移植）
check('新規ラン抽出: dispatch前には無かったランを拾い、全部既知なら null',
  findNewRun([{ id: 31, status: 'queued' }, { id: 30, status: 'completed' }], [30])?.id === 31 &&
  findNewRun([{ id: 30, status: 'completed' }], [30]) === null &&
  findNewRun([], [30]) === null && findNewRun(null, [30]) === null);

// recoverDecision（mrwRecoverDecision_ の移植。トークンの有無は GitHub 内蔵方式には無い）
check('判定: 試し済みの日は呼ばない（none）',
  recoverDecision({ attemptedToday: true, runsKnown: true, activeRun: false, doneToday: false }).action === 'none');
check('判定: 実行一覧が確認できなければ呼ばない（unconfirmed）',
  recoverDecision({ attemptedToday: false, runsKnown: false, activeRun: false, doneToday: false }).action === 'unconfirmed');
check('判定: 実行中・キュー済みがあれば呼ばない（skip-running）',
  recoverDecision({ attemptedToday: false, runsKnown: true, activeRun: true, doneToday: false }).action === 'skip-running');
check('判定: 今日すでに本番が成功していれば呼ばない（skip-done）',
  recoverDecision({ attemptedToday: false, runsKnown: true, activeRun: false, doneToday: true }).action === 'skip-done');
check('判定: どれにも当たらなければ呼ぶ（dispatch）',
  recoverDecision({ attemptedToday: false, runsKnown: true, activeRun: false, doneToday: false }).action === 'dispatch');
check('判定: 成功ランがある日は、試し済みでも理由は skip-done（止める結論は同じ）',
  recoverDecision({ attemptedToday: true, runsKnown: true, activeRun: false, doneToday: true }).action === 'skip-done');
check('判定: 一覧が読めなければ、成功の有無より先に unconfirmed',
  recoverDecision({ attemptedToday: true, runsKnown: false, activeRun: true, doneToday: true }).action === 'unconfirmed');

// 静的チェック：ワークフローと本体に、方式の要が入っていること・秘密値が無いこと
const yml = readFileSync(new URL('./.github/workflows/daily-chain-recover.yml', import.meta.url), 'utf8');
check('静的: ワークフローに actions: write がある', /permissions:\s*\n\s*#.*\n\s*actions: write/.test(yml) || yml.includes('actions: write'));
check('静的: 定時が2回ある（06:37 / 07:37 JST）', yml.includes("cron: '37 21 * * *'") && yml.includes("cron: '37 22 * * *'"));
check('静的: workflow_dispatch でも実行できる', yml.includes('workflow_dispatch'));
check('静的: GITHUB_TOKEN の workflow_dispatch 例外がコメントに明記されている',
  yml.includes('workflow_dispatch') && yml.includes('例外'));
const srcAll = readFileSync(new URL('./daily-chain/recover.mjs', import.meta.url), 'utf8') +
  readFileSync(new URL('./daily-chain/recover-logic.mjs', import.meta.url), 'utf8');
check('静的: 秘密値の実物がコードに無い', !/ghp_[A-Za-z0-9]/.test(srcAll) && !/github_pat_[A-Za-z0-9]/.test(srcAll));
check('静的: 本番指定（apply=yes）で呼ぶこと', srcAll.includes("inputs: { apply: 'yes' }"));
check('静的: 旧方式のプロパティ名 MRW_GH_TOKEN をコードとして使っていない',
  !/getProperty\(['"]MRW_GH_TOKEN/.test(srcAll) && !srcAll.includes("setProperty('MRW_GH_TOKEN'"));

console.log(ok ? 'ALL PASS' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
