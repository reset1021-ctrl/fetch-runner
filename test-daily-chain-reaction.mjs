// 日次チェーンの reaction 例外（2026-12-20 Claude の条件付き賛成）のテスト。
// 段のコマンドは CMD_* 環境変数で差し替えるため、ネットワーク・シート・鍵は使わない。
// 確かめる事：
//   1. send-verify をわざと失敗させても、6段目（reaction）だけは実行される。
//   2. その時もチェーン全体の結果は「失敗」のまま（終了コード1・日報の失敗行が残る）。
//   3. 1〜4段目が失敗した日は、reaction へ「一覧が古い」印（REACTION_STALE_LIST=1）が渡る。
//   4. 試し運転（CHAIN_APPLY でない）の日は、写しを残さない指定（REACTION_SAVE_SNAPSHOT=0）が渡る。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && !!cond; };

const CHAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'daily-chain', 'daily-chain.mjs');

// reaction の差し替え：渡された環境変数を記録し、サマリJSONを標準出力へ出す
const STUB = `
import { writeFileSync } from 'node:fs';
writeFileSync(process.argv[2], JSON.stringify({
  stale: process.env.REACTION_STALE_LIST ?? null,
  save: process.env.REACTION_SAVE_SNAPSHOT ?? null,
}));
console.log(JSON.stringify({ ok: true, report: '写しstub', snapshotSaved: process.env.REACTION_SAVE_SNAPSHOT !== '0', staleList: process.env.REACTION_STALE_LIST === '1' }));
`;

function runChain({ failStage = null, apply = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'chain-reaction-test-'));
  const stubPath = path.join(dir, 'reaction-stub.mjs');
  const recPath = path.join(dir, 'reaction-env.json');
  writeFileSync(stubPath, STUB);
  const env = {
    PATH: process.env.PATH,
    REPORT_DRY_RUN: '1',
    CMD_COMPARE: 'true',
    CMD_REBUILD: 'true',
    CMD_REALIGN: 'true',
    CMD_PRUNE: 'true',
    CMD_SENDVERIFY: 'true',
    CMD_REACTION: `node ${stubPath} ${recPath}`,
  };
  if (failStage) env['CMD_' + failStage.toUpperCase()] = 'exit 3';   // わざと失敗させる
  if (apply) env.CHAIN_APPLY = '1';
  const r = spawnSync('node', [CHAIN], { cwd: dir, env, encoding: 'utf8', timeout: 120e3 });
  const rowsFile = path.join(dir, 'chain-report-rows.jsonl');
  const rows = existsSync(rowsFile) ? readFileSync(rowsFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const rec = existsSync(recPath) ? JSON.parse(readFileSync(recPath, 'utf8')) : null;
  const rowOf = prefix => rows.find(row => String(row[1]).startsWith(prefix));
  return { status: r.status, rows, rec, rowOf, stderr: r.stderr || '' };
}

// --- 1. send-verify をわざと失敗させる：reaction は動き、全体は失敗のまま ---
{
  const { status, rec, rowOf } = runChain({ failStage: 'sendverify', apply: true });
  check('send-verify失敗：チェーン全体は失敗（終了コード1）', status === 1);
  check('send-verify失敗：日報で send-verify 行が「失敗」', rowOf('send-verify')?.[2] === '失敗');
  check('send-verify失敗：reaction 行は「未実行」でなく「成功」', rowOf('reaction')?.[2] === '成功');
  check('send-verify失敗：reaction 行の備考に例外実行と出る', /例外で実行/.test(rowOf('reaction')?.[4] || ''));
  check('send-verify失敗：1〜4段目は成功なので印は付かない', rec?.stale === '0');
  check('send-verify失敗：本番なので写しは残す指定', rec?.save === '1');
}

// --- 2. compare（1段目）をわざと失敗させる：後段は未実行、reaction は印つきで動く ---
{
  const { status, rec, rowOf } = runChain({ failStage: 'compare', apply: true });
  check('compare失敗：チェーン全体は失敗（終了コード1）', status === 1);
  check('compare失敗：2〜5段目は「未実行」', ['rebuild-listed', 'realign（', 'realign-prune', 'send-verify'].every(p => rowOf(p)?.[2] === '未実行'));
  check('compare失敗：reaction は「成功」で動く', rowOf('reaction')?.[2] === '成功');
  check('compare失敗：reaction へ「一覧が古い」印が渡る', rec?.stale === '1');
}

// --- 3. 全段成功・試し運転（apply=no）：写しを残さない指定が渡る ---
{
  const { status, rec, rowOf } = runChain({ apply: false });
  check('試し運転：チェーン全体は成功（終了コード0）', status === 0);
  check('試し運転：reaction へ写しを残さない指定が渡る', rec?.save === '0');
  check('試し運転：全段成功なので印は付かない', rec?.stale === '0');
  check('試し運転：日報の reaction 行に「写しは残していない」と出る', /写しは残していない/.test(rowOf('reaction')?.[3] || ''));
}

// --- 4. 全段成功・本番：通常どおり（印なし・写しを残す） ---
{
  const { status, rec, rows } = runChain({ apply: true });
  check('本番・全段成功：チェーン全体は成功（終了コード0）', status === 0);
  check('本番・全段成功：日報は6段とも「成功」', rows.length === 6 && rows.every(row => row[2] === '成功'));
  check('本番・全段成功：reaction へ印なし・写しを残す指定', rec?.stale === '0' && rec?.save === '1');
}

console.log(ok ? 'ALL PASS' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
