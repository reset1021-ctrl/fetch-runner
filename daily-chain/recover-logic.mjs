// 日次チェーンの自動取り戻し（GitHub内蔵方式）の判断ロジック（純粋関数）。
//
// 由来：Apps Script 版 missed-run-watch.gs の「自動で取り戻す」段の判断を移植したもの。
// 元の意味はそちらが正本：
//   - mrwPickTodaySuccessRun_ … 今日（JST）すでに本番が成功しているランがあれば呼ばない
//     （同じ日に本番を2回走らせない）。
//   - mrwPickActiveRun_ … 実行中・キュー済みのランがあれば呼ばない（二重起動の防止）。
//   - mrwFindNewRun_ … dispatch の後に実行一覧へ新しいランが載ったかで確認する
//     （mrwConfirmDispatchedRun_ の確認の芯）。
//   - mrwRecoverDecision_ … 上を束ねた判定。実行中の有無が確認できない時は呼ばない。
//
// 方式の違い（2026-12-20）：Apps Script 版は個人の PAT（MRW_GH_TOKEN）を
// スクリプトプロパティに入れて GitHub API を叩いていたが、ブラウザで値を
// 貼り付けられず設定が詰まったため廃止した。この版は GitHub Actions の中から
// GITHUB_TOKEN（自動発行・期限管理不要）で同じ判断をする。
// 「1日1回まで」の印（Apps Script 版はプロパティ MRW_CHAIN_RECOVER_ATTEMPTED_DATE）は、
// ここでは「今日すでに workflow_dispatch で作られたランがあるか」で近似する
// （回復ワークフロー自身の dispatch も、手動の dispatch も、どちらも数える）。

/**
 * 「実行中・キュー済み」とみなす GitHub のラン状態の一覧（正本はここ1か所だけ）。
 * 待ち状態の判定が要る箇所は、必ずこの一覧を使う（箇所ごとに書き分けて漏れを作らない）。
 */
export const GH_ACTIVE_STATUSES = { queued: true, in_progress: true, waiting: true, requested: true, pending: true };

/** GitHub の実行一覧から、実行中・キュー済みのランを1つ取り出す。無ければ null。 */
export function pickActiveRun(runs) {
  for (const r of runs || []) {
    if (r && GH_ACTIVE_STATUSES[r.status]) return r;
  }
  return null;
}

/** ランの created_at（UTCのISO文字列）を JST の 'yyyy-MM-dd' にする。解釈できなければ ''。 */
export function runDateJst(run) {
  if (!run || !run.created_at) return '';
  const t = Date.parse(run.created_at);
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 9 * 60 * 60 * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

/** 時刻（ms）を JST の 'yyyy-MM-dd' にする。 */
export function todayJst(nowMs) {
  return runDateJst({ created_at: new Date(nowMs).toISOString() });
}

/**
 * 今日（JST）すでに本番が成功しているランを1つ取り出す。無ければ null。
 * 「本番が成功した」＝ そのワークフローのランが今日作られ、完了して conclusion が success。
 */
export function pickTodaySuccessRun(runs, today) {
  for (const r of runs || []) {
    if (r && r.status === 'completed' && r.conclusion === 'success' && runDateJst(r) === today) return r;
  }
  return null;
}

/**
 * 今日（JST）すでに workflow_dispatch で作られたランを1つ取り出す。無ければ null。
 * 回復の試行が今日すでにあったことの近似（Apps Script 版の「1日1回まで」の印に相当）。
 * 成功したランは pickTodaySuccessRun 側でも拾うが、失敗・実行中の dispatch を
 * ここで拾うことで、同じ日に二重に起こさない。
 */
export function pickTodayDispatchedRun(runs, today) {
  for (const r of runs || []) {
    if (r && r.event === 'workflow_dispatch' && runDateJst(r) === today) return r;
  }
  return null;
}

/** dispatch 前には無かった新しいランを1つ取り出す。無ければ null。 */
export function findNewRun(runs, beforeIds) {
  const known = new Set(beforeIds || []);
  for (const r of runs || []) {
    if (r && !known.has(r.id)) return r;
  }
  return null;
}

/**
 * 自動で取り戻すかの判定（純粋関数）。mrwRecoverDecision_ の移植。
 * attemptedToday: 今日すでに dispatch の試行があったか。
 * runsKnown: GitHub に実行一覧を聞けたか。activeRun: 実行中・キュー済みのランがあるか。
 * doneToday: 今日（JST）すでに本番が成功しているランがあるか。
 * 戻り: {action: 'dispatch' | 'skip-running' | 'skip-done' | 'unconfirmed' | 'none'}
 * 実行中の有無が確認できない時は呼ばない（二重起動の防止を優先する）。
 * 今日すでに本番が成功している日も呼ばない（同じ日に本番を2回走らせない）。
 * 優先順位は .gs 版と少し違う：.gs 版の attemptedToday は見張り自身の試行印だったが、
 * ここでは「今日の dispatch ランの有無」で近似するため、成功ランの有無を先に判定し、
 * 理由の表示が「成功があるので呼ばない」になるようにしている（止める結論は同じ）。
 */
export function recoverDecision({ attemptedToday, runsKnown, activeRun, doneToday }) {
  if (!runsKnown) return { action: 'unconfirmed' };
  if (doneToday) return { action: 'skip-done' };
  if (activeRun) return { action: 'skip-running' };
  if (attemptedToday) return { action: 'none' };
  return { action: 'dispatch' };
}
