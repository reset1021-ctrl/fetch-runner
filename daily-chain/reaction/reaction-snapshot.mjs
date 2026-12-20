#!/usr/bin/env node
// BUYMA 反応の写しと優先候補（2026-12-20 論点7・第1段）：
// 材料表「渡す材料」の反応（閲覧・ほしいもの）を日付つきで蓄積し、
// 「直近7日の増えた分」で優先候補リストを作る（レポートのみ。送信には直結させない）。
// 決まり：
//   - 材料表・反応タブは読み取りのみ。材料表への書き込みはしない。
//   - カートは取得できないので扱わない（未取得）。
//   - 反応の数字の時刻は材料表ブックの「反応」タブ（商品IDごとの読み直し時刻）から取る。
//     材料表の閲覧・ほしいものは、その反応タブを ichihon が写した物なので、値と時刻の出どころは同じ。
//   - 同じ日付の写しが既にあれば、その日の分は差し替える（同じ日に2回走っても二重に数えない）。
// 出力（このフォルダが正本。Drive へは daily-chain/state-sync.mjs が写す）：
//   snapshots.jsonl   1日1行の写し（行の中身は reaction-priority.mjs の buildSnapshot）
//   results/latest.json  最新回の優先候補リストと件数
//   history.jsonl     1回1行の件数サマリ
//   標準出力: サマリJSON。取得に失敗した時は ALERT: で始まる1行も出す。
// 終了コード: 0=成功 / 3=取得失敗
// ローカル確認用: REACTION_STATE_DIR で出力先を差し替え可能。HATCH_GWS_CLI で読み取り道具を差し替え可能。
// チェーンから渡される環境変数:
//   REACTION_STALE_LIST=1     この日の写しに「一覧が古い」印を付ける（チェーンの1〜4段目が失敗した日。
//                             印つきの写しは増えた分の計算から外れる）
//   REACTION_SAVE_SNAPSHOT=0  試し運転（apply=no）の日。写し・結果・履歴をファイルへ残さない
//                             （計算と標準出力への報告だけ行う）
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMaterial, latestReactionAt, buildSnapshot, computePriority, reportLine } from './reaction-priority.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
const STATE = process.env.REACTION_STATE_DIR || dir;
const STALE_LIST = process.env.REACTION_STALE_LIST === '1';
const SAVE_SNAPSHOT = process.env.REACTION_SAVE_SNAPSHOT !== '0';
const GWS_CMD = process.env.HATCH_GWS_CLI ? [process.env.HATCH_GWS_CLI] : [process.execPath, join(dir, '..', 'gws-shim.mjs')];
const SHEET_ID = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU';   // 材料表ブック（compare と同じ）
const jst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';

function fetchSheet(range) {
  const out = execFileSync('timeout', ['180', ...GWS_CMD,
    'sheets', 'spreadsheets', 'values', 'get', '--params',
    JSON.stringify({ spreadsheetId: SHEET_ID, range })],
    { maxBuffer: 256 * 1024 * 1024 }).toString();
  return JSON.parse(out).values ?? [];
}

function readSnapshots(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

async function main() {
  const now = Date.now();
  let materialValues, reactionValues;
  try {
    materialValues = fetchSheet('渡す材料!A1:AD6000');
    reactionValues = fetchSheet('反応!A2:E');
  } catch (e) {
    console.log('ALERT: reaction-snapshot 表を読めない: ' + String(e && e.message || e).slice(0, 160));
    console.log(JSON.stringify({ ok: false, error: String(e && e.message || e).slice(0, 200) }));
    process.exit(3);
  }
  const material = parseMaterial(materialValues);
  if (material.size < 1000) {   // 空の表で写しを作ると、候補が全部消えたように見える。ichihon と同じ歯止め
    console.log(`ALERT: reaction-snapshot 材料表が ${material.size} 件しかないため写しを作らない`);
    console.log(JSON.stringify({ ok: false, error: '材料表が少なすぎる', count: material.size }));
    process.exit(3);
  }
  const rxAt = latestReactionAt(reactionValues);
  const snap = buildSnapshot(material, rxAt, now, { staleList: STALE_LIST });

  // 優先候補の計算には今日の写しも含めるが、ファイルへ残すかは SAVE_SNAPSHOT で決まる
  // （試し運転の日は写しを残さない。残さない日の写しが後日の増えた分の基準になる事もない）。
  const snapFile = join(STATE, 'snapshots.jsonl');
  const snaps = readSnapshots(snapFile).filter(s => s.date !== snap.date);
  snaps.push(snap);
  snaps.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (SAVE_SNAPSHOT) {
    mkdirSync(join(STATE, 'results'), { recursive: true });
    writeFileSync(snapFile, snaps.map(s => JSON.stringify(s)).join('\n') + '\n');
  }

  const result = computePriority(snaps, now);
  if (SAVE_SNAPSHOT) {
    const out = { ...result, generatedAt: jst(new Date(now)), source: { materialRows: material.size, reactionRows: reactionValues.length, reactionItems: rxAt.size } };
    writeFileSync(join(STATE, 'results', 'latest.json'), JSON.stringify(out, null, 1) + '\n');
    appendFileSync(join(STATE, 'history.jsonl'), JSON.stringify({ at: jst(new Date(now)), date: result.date, counts: result.counts, incrementAvailable: result.incrementAvailable, baselineDate: result.baselineDate }) + '\n');
  }

  console.log(JSON.stringify({ ok: true, date: result.date, counts: result.counts, incrementAvailable: result.incrementAvailable, baselineDate: result.baselineDate, note: result.note, report: reportLine(result), snapshotSaved: SAVE_SNAPSHOT, staleList: STALE_LIST }));
}
main().catch(e => { console.error('FATAL', e); process.exit(3); });
