// 日次チェーンの自動取り戻し（GitHub内蔵方式）の実行本体。
// .github/workflows/daily-chain-recover.yml から呼ばれる。
//
// 動き：daily-chain の実行一覧（今日・JST）を見て、
//   - 今日すでに成功したランがある → 何もしない
//   - 実行中・キュー済みのランがある → 何もしない（二重起動の防止）
//   - 今日すでに dispatch されたランがある → 何もしない（1日1回の近似）
//   - 実行一覧が読めない → 何もしない（確認できない時は呼ばない）
//   - どれでもない → workflow_dispatch で daily-chain を本番（apply=yes）で起こし、
//     実行一覧に新しいランが載ったかを最大3回まで見て確かめる
// 判断は recover-logic.mjs の純粋関数に寄せてある（テストは test-daily-chain-recover.mjs）。
// 結果は標準出力とステップサマリ（$GITHUB_STEP_SUMMARY）へ出す。
//
// 認証は GITHUB_TOKEN（ワークフローが permissions: actions: write で渡す）。
// 個人の PAT は使わない（Apps Script 版の MRW_GH_TOKEN 方式は 2026-12-20 に廃止）。
import { appendFileSync } from 'node:fs';
import {
  pickActiveRun, pickTodaySuccessRun, pickTodayDispatchedRun,
  findNewRun, recoverDecision, todayJst
} from './recover-logic.mjs';

const REPO = process.env.GITHUB_REPOSITORY; // owner/repo
const TOKEN = process.env.GITHUB_TOKEN;
const WORKFLOW_FILE = 'daily-chain.yml';
const API = 'https://api.github.com';

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n'); } catch { /* サマリに書けなくても処理は続ける */ }
  }
}

async function gh(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  return res;
}

/** 実行一覧を聞く。戻り {known, runs, httpCode}。HTTPエラー・例外は known=false。 */
async function fetchRuns() {
  try {
    const res = await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=20`);
    if (res.status !== 200) {
      console.log(`GitHub の実行一覧が読めませんでした: HTTP ${res.status}`);
      return { known: false, runs: [], httpCode: res.status };
    }
    const data = await res.json();
    return { known: true, runs: data.workflow_runs || [], httpCode: 200 };
  } catch (e) {
    console.log('GitHub の実行一覧の取得で例外: ' + e.message);
    return { known: false, runs: [], httpCode: 0 };
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * dispatch の後に、実行一覧へ新しいランが載ったかを確かめる。
 * 応答（204）の直後は一覧に載っていないことがあるため、少し待って最大3回まで見る
 * （mrwConfirmDispatchedRun_ の移植）。確認できたらそのラン、できなければ null。
 */
async function confirmDispatchedRun(beforeIds) {
  for (let i = 0; i < 3; i++) {
    if (i > 0) await sleep(10000);
    const after = await fetchRuns();
    if (after.known) {
      const found = findNewRun(after.runs, beforeIds);
      if (found) return found;
    }
  }
  return null;
}

async function main() {
  if (!REPO || !TOKEN) {
    summary('## 日次チェーン自動取り戻し: 中止（GITHUB_REPOSITORY / GITHUB_TOKEN が無い）');
    return;
  }
  const today = todayJst(Date.now());
  summary(`## 日次チェーン自動取り戻し（対象日 ${today} JST）`);

  const first = await fetchRuns();
  const decision = recoverDecision({
    attemptedToday: first.known && !!pickTodayDispatchedRun(first.runs, today),
    runsKnown: first.known,
    activeRun: first.known && !!pickActiveRun(first.runs),
    doneToday: first.known && !!pickTodaySuccessRun(first.runs, today)
  });

  if (decision.action === 'skip-done') {
    const r = pickTodaySuccessRun(first.runs, today);
    summary(`判定: 今日は成功ランがあるので dispatch しない（run ${r.id} ${r.html_url || ''}）`);
    return;
  }
  if (decision.action === 'skip-running') {
    const r = pickActiveRun(first.runs);
    summary(`判定: 実行中・キュー済みのランがあるので dispatch しない（run ${r.id} status=${r.status}）`);
    return;
  }
  if (decision.action === 'none') {
    const r = pickTodayDispatchedRun(first.runs, today);
    summary(`判定: 今日すでに dispatch されたランがあるので dispatch しない（run ${r.id} status=${r.status} conclusion=${r.conclusion || '-'}）`);
    return;
  }
  if (decision.action === 'unconfirmed') {
    summary(`判定: 実行一覧が確認できないので dispatch しない（HTTP ${first.httpCode}）。二重起動の防止を優先する`);
    return;
  }

  // dispatch：今朝の手動実行と同じ指定（ref=main・apply=yes）
  const beforeIds = first.runs.map(r => r.id);
  let code;
  try {
    const res = await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main', inputs: { apply: 'yes' } })
    });
    code = res.status;
  } catch (e) {
    summary(`結果: dispatch で例外（${e.message}）。この回は再試行しない`);
    return;
  }
  if (code !== 204) {
    summary(`結果: dispatch が失敗（HTTP ${code}）。この回は再試行しない`);
    return;
  }
  const confirmed = await confirmDispatchedRun(beforeIds);
  if (confirmed) {
    summary(`結果: dispatch 成功（起動）を確認。新しいラン run ${confirmed.id} status=${confirmed.status} ${confirmed.html_url || ''}`);
  } else {
    summary('結果: dispatch は応答したが、実行一覧に新しいランを確認できなかった（起動したが未確認）。二重起動を避けてこの回は再試行しない');
  }
}

await main();
