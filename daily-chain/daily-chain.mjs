#!/usr/bin/env node
// BUYMA 日次チェーン：compare → rebuild-listed → realign → realign-prune → send-verify → reaction を
// 1本の流れとして順に実行する（AIは使わない）。
// 決まり（Claudeとの合意）：
//   - どこかの段が止まったら（終了コード3・想定外のコード・起動失敗・時間切れ）、
//     次の段へ進まず、知らせる形で終わる（このスクリプトの終了コード1＋日報の行）。
//   - 終了コード2は全段とも「検知あり」の正常完了。次段へ進む。
//   - 最後に、各段の件数と成功・失敗を1行ずつ日報へ書く（未実行の段も「未実行」で書く）。
//   - 二重実行の防止：本番の全段実行では、最初に日報を見て「今日すでに本番が
//     成功している」行があれば、本番をせずに終わる（2026-12-20 朝に、手動本番の
//     後へ遅れた定時が走り、本番が2回走った実績への対策。判断は guard-logic.mjs）。
//     日報が読めない時は成功の有無が確認できないため本番をしない（fail-closed）。
//     意図的な再実行は環境変数 CHAIN_FORCE=1（ワークフローの force 入力）で外せる。
//   - 例外は最後の reaction（反応の写し）だけ（2026-12-20 Claudeのダブルチェックで条件付き賛成）：
//     前段が失敗しても reaction は実行する。ただしチェーン全体の結果は「失敗」のまま
//     （終了コード1・日報の失敗行は消えない）。あわせて次の2つを reaction へ渡す：
//       * 1〜4段目のどれかが成功していない日は、その日の写しに「一覧が古い」印を付け、
//         増えた分の計算から外す（REACTION_STALE_LIST=1）。
//       * 試し運転（CHAIN_APPLY でない）の日は写しを残さない（REACTION_SAVE_SNAPSHOT=0）。
// 実行モード：
//   - 既定はドライラン寄り（rebuild/realign は --apply を付けない＝シートへ書かない）。
//     本番は環境変数 CHAIN_APPLY=1（--apply と各段の ALLOW 環境変数を付ける）。
//   - REPORT_DRY_RUN=1 の間は日報をシートへ書かず、./chain-report-rows.jsonl と標準出力へ出す。
// 置き場所の前提（リポジトリ内配置）：
//   daily-chain/count-diff/{compare,rebuild-listed,realign,realign-prune}.mjs
//   daily-chain/send-verify/send_verify.py
//   ローカル確認用に CHAIN_COUNT_DIFF_DIR / CHAIN_SEND_VERIFY_DIR で差し替え可能。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTodayCompletedSuccess } from './guard-logic.mjs';
import { todayJst } from './recover-logic.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CD = process.env.CHAIN_COUNT_DIFF_DIR || path.join(HERE, 'count-diff');
const SV = process.env.CHAIN_SEND_VERIFY_DIR || path.join(HERE, 'send-verify');
const APPLY = process.env.CHAIN_APPLY === '1';
const REPORT_DRY_RUN = process.env.REPORT_DRY_RUN === '1';
const REPORT_SHEET_ID = process.env.REPORT_SHEET_ID || '1et6MQyCe41WwstAKl7kPaHuiarUKOMEYNUGxii701VQ'; // 注文一覧ブック（hibi の日報と同じ本）
const REPORT_TAB = process.env.REPORT_TAB || '日次チェーン';
const jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };

// reaction へ渡す実行時情報（main のループが段の結果を見て埋める）。
// staleList：1〜4段目のどれかが成功していない（失敗・未実行・範囲外）時に true。
const chainCtx = { staleList: false };
const EARLY_IDS = ['compare', 'rebuild', 'realign', 'prune'];

function lastJson(text) {
  const lines = String(text || '').split('\n').map(s => s.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]); } catch { /* 次の行へ */ } }
  return null;
}
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

const stages = [
  {
    id: 'compare', label: 'compare（件数・ID突合）', timeoutMs: 20 * 60e3,
    cmd: () => ({ file: 'node', args: [path.join(CD, 'compare.mjs')] }),
    ok: [0, 2],
    // compare の標準出力サマリは複数行JSONのため、結果ファイルから件数を取る
    counts: () => { const r = readJson(path.join(CD, 'results', 'latest.json')); return r?.material ? `材料表${r.material.count}件・公開一覧${r.buymaPublic.count}件・材料表に無い出品中${r.diff?.onlyInBuymaCount ?? 0}件・公開一覧に無い材料表${r.diff?.onlyInMaterialCount ?? 0}件` : ''; },
  },
  {
    id: 'rebuild', label: 'rebuild-listed（今の一覧の作り直し）', timeoutMs: 30 * 60e3,
    cmd: () => ({ file: 'node', args: [path.join(CD, 'rebuild-listed.mjs'), ...(APPLY ? ['--apply'] : [])], env: APPLY ? { REBUILD_LISTED_ALLOW_APPLY: '1' } : {} }),
    ok: [0],
    counts: () => { const r = readJson(path.join(CD, 'listed-rebuild-results', 'latest.json')); const c = r?.counts; return c ? `合計${c.total}件（出品中${c.listed}件・停止中${c.stopped}件）${APPLY ? '' : '・ドライラン'}` : ''; },
  },
  {
    id: 'realign', label: 'realign（材料表の実物揃え直し）', timeoutMs: 30 * 60e3,
    cmd: () => ({ file: 'node', args: [path.join(CD, 'realign.mjs'), ...(APPLY ? ['--apply'] : [])], env: APPLY ? { REALIGN_ALLOW_APPLY: '1' } : {} }),
    ok: [0, 2],
    counts: () => { const r = readJson(path.join(CD, 'realign-results', 'latest.json')); return r ? `候補${r.candidateCount ?? 0}件・戻す対象${(r.restoreTargets || []).length}件${APPLY ? '' : '・ドライラン'}` : ''; },
  },
  {
    id: 'prune', label: 'realign-prune（非公開行の検知）', timeoutMs: 10 * 60e3,
    cmd: () => ({ file: 'node', args: [path.join(CD, 'realign-prune.mjs')] }),
    ok: [0, 2],
    counts: () => { const r = readJson(path.join(CD, 'prune-results', 'latest.json')); return r ? `検知${r.detectedCount ?? 0}件（新規${r.newCount ?? 0}件・2回以上連続${r.escalatedCount ?? 0}件）` : ''; },
  },
  {
    id: 'sendverify', label: 'send-verify（受付だけで効いていない検知）', timeoutMs: 30 * 60e3,
    // send_verify は compare の latest.json を自分の相対位置（../count-diff/results/latest.json）
    // から読むため、写しの受け渡しは不要（リポジトリ配置に合わせて直し済み）。
    cmd: () => ({
      file: 'python3',
      args: [path.join(SV, 'send_verify.py'), 'run', '--no-shared-alert',
        '--inputs-dir', process.env.SV_INPUTS_DIR || path.join(SV, 'inputs'),
        '--state-dir', process.env.SV_STATE_DIR || path.join(SV, 'state')],
    }),
    ok: [0, 2],
    counts: ({ out }) => { const s = lastJson(out); const c = s?.counts; if (!c) return ''; const extra = (c.superseded || c.api_failed || c.known) ? `（画面上書き${c.superseded ?? 0}・API失敗${c.api_failed ?? 0}・既知${c.known ?? 0}）` : ''; return `確認できた${c.verified ?? 0}件・判定待ち${c.pending ?? 0}件・効いていない${c.mismatch ?? 0}件${extra}・証拠なし${c.unverifiable ?? 0}件`; },
  },
  {
    // 反応の写し・優先候補（2026-12-20 論点7・第1段）。材料表の反応を日付つきで蓄積し、
    // 直近7日の増えた分で優先候補リストを作る。レポートのみで、送信には直結させない。
    // 置き場所は daily-chain/reaction/（写しと結果は state-sync で Drive と同期する）。
    id: 'reaction', label: 'reaction（反応の写し・優先候補）', timeoutMs: 15 * 60e3,
    // 例外の段：前段が失敗しても実行する（alwaysRun）。チェーン全体の結果は失敗のまま。
    alwaysRun: true,
    cmd: () => ({
      file: 'node', args: [path.join(HERE, 'reaction', 'reaction-snapshot.mjs')],
      env: {
        REACTION_STALE_LIST: chainCtx.staleList ? '1' : '0',
        REACTION_SAVE_SNAPSHOT: APPLY ? '1' : '0',
      },
    }),
    ok: [0],
    counts: ({ out }) => {
      // 本番・試し運転のどちらでも、その回の実物は標準出力の最終JSON（report 欄）。
      // 試し運転の日は結果ファイルへ残さないため、ファイル読みは予備に回す。
      const s = lastJson(out);
      if (s?.ok && s.report) return s.report + (s.snapshotSaved === false ? '・試し運転のため写しは残していない' : '');
      const r = readJson(path.join(HERE, 'reaction', 'results', 'latest.json')); if (!r?.counts) return ''; const c = r.counts; const tiers = r.incrementAvailable ? `候補${c.candidates}件（7日でほしいもの増${c.tier1}・ほしいもの累計${c.tier2}・7日で閲覧増${c.tier3}）` : `候補${c.candidates}件（ほしいもの累計のみ・増えた分は計算不可：写し${c.snapshotDays}日分）`; return `写し${c.total}件・${tiers}・除外 クーポン${c.excludedCoupon}／ANTONIOLI ${c.excludedAntonioli}・不明${c.unknown}件・反応なし${c.noReaction}件（14日未満${c.newNoReaction}件は対象外）・候補の振り順は区分1＞区分2＞区分3`;
    },
  },
];

async function writeReport(rows) {
  if (REPORT_DRY_RUN) {
    const f = path.join(process.cwd(), 'chain-report-rows.jsonl');
    for (const r of rows) fs.appendFileSync(f, JSON.stringify(r) + '\n');
    console.log(`日報（ドライラン・シートへは書いていません）: ${f}`);
    for (const r of rows) console.log('日報行: ' + r.join(' ｜ '));
    return;
  }
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const api = google.sheets({ version: 'v4', auth });
  const meta = await api.spreadsheets.get({ spreadsheetId: REPORT_SHEET_ID, fields: 'sheets.properties.title' });
  if (!meta.data.sheets.some(s => s.properties.title === REPORT_TAB)) {
    await api.spreadsheets.batchUpdate({ spreadsheetId: REPORT_SHEET_ID, requestBody: { requests: [{ addSheet: { properties: { title: REPORT_TAB } } }] } });
    await api.spreadsheets.values.update({ spreadsheetId: REPORT_SHEET_ID, range: `'${REPORT_TAB}'!A1`, valueInputOption: 'RAW', requestBody: { values: [['日時', '段', '結果', '件数', '備考']] } });
  }
  await api.spreadsheets.values.append({ spreadsheetId: REPORT_SHEET_ID, range: `'${REPORT_TAB}'!A1`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: rows } });
  console.log(`日報へ ${rows.length} 行書きました（${REPORT_TAB}）`);
}

async function readReportRows() {
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const api = google.sheets({ version: 'v4', auth });
  const meta = await api.spreadsheets.get({ spreadsheetId: REPORT_SHEET_ID, fields: 'sheets.properties.title' });
  if (!meta.data.sheets.some(s => s.properties.title === REPORT_TAB)) return [];
  const res = await api.spreadsheets.values.get({ spreadsheetId: REPORT_SHEET_ID, range: `'${REPORT_TAB}'!A1:E100000` });
  return res.data.values || [];
}

async function main() {
  const from = opt('--from'), to = opt('--to');
  const ids = stages.map(s => s.id);
  const i0 = from ? ids.indexOf(from) : 0, i1 = to ? ids.indexOf(to) : ids.length - 1;
  if (i0 < 0 || i1 < i0) { console.error('段の指定が不正です'); process.exit(2); }
  const rows = [], started = jst();
  // 二重実行の防止（本番・全段・通常実行の時だけ）：日報に今日の本番の成功が
  // すでにある場合は、本番をせずに終わる。日報が読めない時は、成功の有無が
  // 確認できないため本番をしない（fail-closed。回復段が後で起こし直す）。
  const FORCE = process.env.CHAIN_FORCE === '1';
  if (APPLY && !REPORT_DRY_RUN && !FORCE && i0 === 0 && i1 === stages.length - 1) {
    let existing = null;
    try { existing = await readReportRows(); }
    catch (e) {
      console.error(`二重実行の防止: 日報（${REPORT_TAB}）が読めないため、この回は本番をしません: ${String(e && e.message || e).slice(0, 200)}`);
      process.exit(1);
    }
    const hit = findTodayCompletedSuccess(existing, todayJst(Date.now()), stages[stages.length - 1].label);
    if (hit) {
      await writeReport([[jst(), 'チェーン全体（二重実行の防止）', '未実行', '', `今日すでに本番が成功しているため、この回は本番をしません（成功した本番の最終段の行: ${hit[0]}）／チェーン開始 ${started}`]]);
      console.log(`チェーン完了: 今日すでに本番が成功しているため本番をしませんでした（開始 ${started}）`);
      process.exit(0);
    }
  }
  let failedAt = null;
  const failures = [];
  const stageStatus = {};   // 段ID → 'ok' | 'failed' | 'skipped'（範囲外） | 'notrun'（前段の失敗で未実行）
  for (let i = 0; i < stages.length; i++) {
    const st = stages[i];
    if (i < i0 || i > i1) { stageStatus[st.id] = 'skipped'; continue; }
    if (failedAt && !st.alwaysRun) { stageStatus[st.id] = 'notrun'; rows.push([jst(), st.label, '未実行', '', `前段（${failedAt}）が止まったため`]); continue; }
    // 例外の段（reaction）は前段が失敗しても実行する。その前に、1〜4段目の結果から
    // 「一覧が古い」印の要否を決めて cmd() が読む chainCtx へ入れる。
    const extraNote = failedAt ? `前段（${failedAt}）が失敗したが、この段だけは例外で実行` : '';
    if (st.id === 'reaction') chainCtx.staleList = EARLY_IDS.some(id => stageStatus[id] !== 'ok');
    console.log(`=== 段 ${i + 1}/${stages.length}: ${st.label} 開始 ${jst()} ===`);
    let code = null, out = '', note = '';
    try {
      if (st.prepare) st.prepare();
      const override = process.env['CMD_' + st.id.toUpperCase()];
      const spec = st.cmd();
      const r = override
        ? spawnSync('/bin/sh', ['-c', override], { encoding: 'utf8', timeout: st.timeoutMs, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...(spec.env || {}) } })
        : spawnSync(spec.file, spec.args, { encoding: 'utf8', timeout: st.timeoutMs, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...(spec.env || {}) } });
      out = (r.stdout || '') + (r.stderr || '');
      process.stdout.write(out.split('\n').filter(l => l.startsWith('ALERT:')).map(l => l + '\n').join(''));
      // 失敗した段は、原因の実物（標準エラー・終了直前の出力）をログへ残す。
      // ALERT 行だけでは「何が起きたか」が分からず、修理が手探りになるため。
      if (r.error || (r.status !== null && !st.ok.includes(r.status))) {
        const tail = out.split('\n').slice(-40).join('\n');
        process.stdout.write(`--- 段の出力（末尾40行）ここから ---\n${tail}\n--- 段の出力 ここまで ---\n`);
      }
      if (r.error) { code = -1; note = `起動失敗または時間切れ: ${String(r.error.message || r.error).slice(0, 120)}`; }
      else code = r.status;
    } catch (e) { code = -1; note = String(e && e.message || e).slice(0, 120); }
    const ok = st.ok.includes(code);
    const detected = ok && code === 2;
    let counts = '';
    if (ok) { try { counts = st.counts({ out }) || ''; } catch { counts = ''; } }
    const rowNote = ok ? [extraNote, note].filter(Boolean).join('／') : [note || `終了コード ${code}`, extraNote].filter(Boolean).join('／');
    rows.push([jst(), st.label, ok ? (detected ? '成功（検知あり）' : '成功') : '失敗', counts, rowNote]);
    console.log(`=== ${st.label}: ${ok ? '成功' : '失敗'}（コード ${code}）===`);
    stageStatus[st.id] = ok ? 'ok' : 'failed';
    if (!ok) { failures.push(st.label); if (!failedAt) failedAt = st.label; }
  }
  // 日報の行に、チェーンの実際の開始・終了時刻を含める（GitHub の定時は遅れる事があるため、
  // 予定時刻でなく実績で読めるようにする）。開始は先頭行の備考へ、終了は末尾行の備考へ。
  const ended = jst();
  if (rows.length) {
    rows[0][4] = `チェーン開始 ${started}` + (rows[0][4] ? `／${rows[0][4]}` : '');
    const last = rows[rows.length - 1];
    last[4] = (last[4] ? `${last[4]}／` : '') + `チェーン終了 ${ended}`;
  }
  await writeReport(rows);
  console.log(`チェーン完了: 開始 ${started}・終了 ${ended}・${failures.length ? `失敗した段: ${failures.join('・')}` : '全段成功'}`);
  process.exit(failures.length ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
