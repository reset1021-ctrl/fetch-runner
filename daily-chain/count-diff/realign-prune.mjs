// BUYMA 材料表 非公開行の検知: 材料表「渡す材料」にあるのに BUYMA公開一覧に無い行を検知して知らせる。
// 目的: realign.mjs は「公開一覧にあるのに材料表に無い行を戻す」一方向で、逆向き
// (材料表にあるのに公開一覧に無い = 停止の未反映・消し忘れ) には何もしない。
// 2026-12-19 時点で25件の非公開行が材料表に残り、下流の選定に混入し続けた。
// このプログラムの役目は「検知して知らせる」まで。行を消すのは人・AIの判断で、
// 手順は material-guard-2026-12-19/deletion-procedure.md に従う。自動削除はしない
// (審査中・一時的な非公開など、公開一覧に出ない正当な理由があり得るため)。
// compare.mjs → rebuild-listed.mjs → realign.mjs の後に走る前提 (実行順の最後)。
// 決まり:
// - 書き込みは一切しない (材料表・今の一覧とも読み取りだけ)。
// - 歯止め1: 取得が途中で失敗したスナップショット (compare の status=error / 集合なし /
// 件数とID数が不一致) では検知を出さない。理由を記録して終わる。
// - 歯止め2: 公開件数が前回の成功回から大きく減った回 (既定: 5%超の減少) は中止する。
// 理由を記録して終わる (取得漏れを「消えた」と誤読しないため)。
// - 歯止め3: 検知数が異常に多い回 (既定: 100件超 かつ 材料表の5%超) は「消し忘れの束」
// として扱わず、材料表側の読み取り事故か公開一覧の取得漏れを疑う文面で知らせる。
// - 連続検知回数: 自分の前回結果 (prune-results/latest.json) と比べて数える。
// 初回検知は「様子見」、2回以上連続で「格上げ」する (出品直後の審査中や一時的な
// 非公開を、初回から消し忘れ扱いしないため)。中止した回は latest.json を上書きしない
// (連続の数えを壊さないため)。
// - 元データが読めない場合は必ず止まる (fail-closed)。無言で素通りしない。
// 出力:
// prune-results/prune-<YYYYMMDD-HHMMSS>.json 1回分の全結果 (歯止め判定・検知リスト・付帯情報)
// prune-results/latest.json 最新の成功回の写し
// prune-results/history.jsonl 1回1行 (件数・新規・継続・解消の件数。中止回は status=aborted)
// 標準出力: サマリJSON。検知がある回・歯止めで止めた時は ALERT: で始まる1行も出す。
// 終了コード: 0=検知なし / 2=検知あり / 3=歯止めで中止・読み取り失敗
// 使い方:
// node realign-prune.mjs [--snapshot results/run-....json] (既定: results/latest.json)
// node realign-prune.mjs --results-dir <dir> (テスト用に結果の置き場を変える)
import { execFileSync} from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync} from 'node:fs';
import { join, dirname} from 'node:path';
import { fileURLToPath} from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
// シート読み書きの道具：既定はリポジトリ内の互換シム（daily-chain/gws-shim.mjs）。
// ローカル確認用に HATCH_GWS_CLI（実行ファイルのパス）で差し替え可能。
const GWS_CMD = process.env.HATCH_GWS_CLI ? [process.env.HATCH_GWS_CLI] : [process.execPath, join(dir, '..', 'gws-shim.mjs')];
const SHEET_ID = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU'; // 材料表ブック
const DROP_THRESHOLD = 0.05; // 歯止め2: 前回比でこの割合を超えて減っていたら中止
const FLOOD_ABS = 100; // 歯止め3: 検知数がこの件数を超え、かつ
const FLOOD_RATIO = 0.05; // 材料表のこの割合を超えたら「消し忘れの束」として扱わない

const args = process.argv.slice(2);
const snapIdx = args.indexOf('--snapshot');
const SNAPSHOT_PATH = snapIdx >= 0? args[snapIdx + 1]: join(dir, 'results', 'latest.json');
const resIdx = args.indexOf('--results-dir');
const RESULTS_DIR = resIdx >= 0? args[resIdx + 1]: join(dir, 'prune-results');

const stamp = d => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const jst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';

function fetchSheet(range) {
const out = execFileSync('timeout', ['120', ...GWS_CMD,
'sheets', 'spreadsheets', 'values', 'get', '--params',
JSON.stringify({ spreadsheetId: SHEET_ID, range})],
{ maxBuffer: 256 * 1024 * 1024}).toString();
return JSON.parse(out).values?? [];
}
function rowsToMaps(values) {
// 見出しへの注記 (例: 「時刻」) で列名が読めなくならないよう、
// の注記を取り除いてから対応付ける (realign と同じ)。
// 行番号 (シート上の実行番号) も _row に残す。
const header = (values[0]?? []).map(h => String(h?? '').replace(/【[^】]*】/g, '').trim());
return values.slice(1).map((r, i) => {
const o = { _row: i + 2};
header.forEach((h, j) => { o[h] = r[j]?? '';});
return o;
});
}

async function main() {
const now = new Date();
const result = {
at: jst(now), snapshot: SNAPSHOT_PATH, guards: [], detections: [], notes: [],
};
const savePartial = () => {
mkdirSync(RESULTS_DIR, { recursive: true});
const file = `prune-${stamp(new Date())}.json`;
writeFileSync(join(RESULTS_DIR, file), JSON.stringify(result, null, 1));
appendFileSync(join(RESULTS_DIR, 'history.jsonl'), JSON.stringify({
at: result.at, status: result.status,
detected: result.detectedCount?? null, new: result.newCount?? null,
continuing: result.continuingCount?? null, resolved: result.resolvedCount?? null,
escalated: result.escalatedCount?? null,
abortReason: result.abortReason?? null, file,
}) + '\n');
return file;
};
const abort = reason => {
result.status = 'aborted';
result.abortReason = reason;
savePartial(); // latest.json は上書きしない (連続検知の数えを壊さないため)
console.log(`ALERT: 材料表の非公開行の検知を中止しました: ${reason}。詳細は count-diff/prune-results/ の最新結果ファイル`);
console.log(JSON.stringify({ status: 'aborted', reason}));
process.exit(3);
};

// スナップショット読み込みと歯止め1 (取得の完全性)
let snap;
try { snap = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));}
catch (e) { abort(`スナップショットが読めない: ${e.message}`);}
if (snap.status === 'error' ||!snap.sets?.buymaIds ||!snap.sets?.materialIds) {
abort(`公開一覧の取得が完了していないスナップショット (status=${snap.status?? 'なし'})`);
}
if (snap.buymaPublic?.count!== snap.sets.buymaIds.length) {
abort(`公開一覧の件数とID集合が一致しない (件数=${snap.buymaPublic?.count}, ID=${snap.sets.buymaIds.length})`);
}
if (snap.material?.count!== snap.sets.materialIds.length) {
abort(`材料表の件数とID集合が一致しない (件数=${snap.material?.count}, ID=${snap.sets.materialIds.length})`);
}
result.guards.push({ name: '取得の完全性', ok: true, detail: `公開一覧 ${snap.buymaPublic.count}件・材料表 ${snap.material.count}件・全IDあり (取得時刻 ${snap.at})`});
result.snapshotAt = snap.at;
result.publicCount = snap.buymaPublic.count;
result.materialCount = snap.material.count;

// 歯止め2 (前回からの大きな減少。compare の history.jsonl の前回成功回と比べる)
let prevCount = null;
try {
const lines = readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const prev = lines.filter(h => h.buymaPublic!= null && h.status!== 'error' && h.at < snap.at).pop();
if (prev) prevCount = prev.buymaPublic;
} catch { /* 履歴が無ければ初回扱い */}
if (prevCount === null) {
result.guards.push({ name: '公開件数の大きな減少', ok: true, detail: '前回の成功回が無いため判定対象外 (初回)'});
} else {
const drop = (prevCount - snap.buymaPublic.count) / prevCount;
const ok = drop <= DROP_THRESHOLD;
result.guards.push({
name: '公開件数の大きな減少', ok,
detail: `前回 ${prevCount}件 → 今回 ${snap.buymaPublic.count}件 (減少率 ${(drop * 100).toFixed(2)}%、しきい値 ${DROP_THRESHOLD * 100}%)`,
});
if (!ok) abort(`公開件数が前回 ${prevCount}件 から ${snap.buymaPublic.count}件 へ大きく減っている (減少率 ${(drop * 100).toFixed(1)}%)`);
}

// 検知対象: 材料表にあるのに公開一覧に無い (compare の onlyInMaterial と同じ集合)
const buymaSet = new Set(snap.sets.buymaIds);
const detectedIds = snap.sets.materialIds.filter(id =>!buymaSet.has(id)).sort();
result.detectedCount = detectedIds.length;

// 歯止め3 (検知数の異常な多さ)
const flood = detectedIds.length > FLOOD_ABS && detectedIds.length > snap.material.count * FLOOD_RATIO;
result.guards.push({
name: '検知数の異常な多さ', ok:!flood,
detail: `検知 ${detectedIds.length}件 (しきい値: ${FLOOD_ABS}件超 かつ 材料表の${FLOOD_RATIO * 100}%超)`,
});
if (flood) {
abort(`検知数が異常に多い (${detectedIds.length}件)。消し忘れの束とは考えにくく、材料表側の読み取り事故か公開一覧の取得漏れを疑う。検知リストは出さない`);
}

// 付帯情報の読み取り (全て読み取りだけ。失敗したら fail-closed で中止)
let materialRows, currentIds, sendById;
try {
materialRows = rowsToMaps(fetchSheet('渡す材料!A1:AD6000'));
currentIds = new Set(rowsToMaps(fetchSheet('今の出品!A1:M6000')).map(r => String(r['id']).trim()).filter(Boolean));
const sendRows = rowsToMaps(fetchSheet('送信記録!A1:I20000'));
sendById = new Map();
for (const r of sendRows) {
const id = String(r['商品ID']?? '').trim();
if (!id) continue;
const ms = Number(r['時刻(ms)']) || 0;
const prev = sendById.get(id);
if (!prev || ms >= prev._ms) sendById.set(id, {...r, _ms: ms});
}
} catch (e) {
abort(`付帯情報の読み取りに失敗した: ${e.message}`);
}
const materialById = new Map(materialRows.map(r => [String(r['商品ID']).trim(), r]));

// 連続検知回数: 前回の成功回 (prune-results/latest.json) と比べる
let prevStreak = new Map();
let prevIds = new Set();
const prevLatestPath = join(RESULTS_DIR, 'latest.json');
if (existsSync(prevLatestPath)) {
try {
const prev = JSON.parse(readFileSync(prevLatestPath, 'utf8'));
if (prev.status === 'ok' && Array.isArray(prev.detections)) {
prevIds = new Set(prev.detections.map(d => d.id));
prevStreak = new Map(prev.detections.map(d => [d.id, d.streak || 1]));
result.notes.push(`前回の成功回: ${prev.at} (検知 ${prev.detections.length}件)`);
}
} catch { result.notes.push('前回結果が壊れていたため、連続検知回数は初回扱いで数える');}
} else {
result.notes.push('前回結果が無いため初回実行 (全件が様子見)');
}

for (const id of detectedIds) {
const row = materialById.get(id);
const send = sendById.get(id);
const streak = (prevStreak.get(id)?? 0) + 1;
result.detections.push({
id,
row: row? row._row: null,
liveRowExists:!!row,
ref: row? String(row['管理番号']?? ''): '',
shop: row? String(row['仕入れ先']?? ''): '',
sku: row? String(row['品番']?? ''): '',
name: row? String(row['商品名']?? ''): '',
price: row? String(row['今の値段']?? ''): '',
lastSendKind: send? String(send['区分']?? ''): '記録なし',
lastSendAt: send? String(send['時刻']?? ''): '',
inCurrentList: currentIds.has(id),
streak,
level: streak >= 2? '格上げ': '様子見',
});
}
const detectedSet = new Set(detectedIds);
result.resolved = [...prevIds].filter(id =>!detectedSet.has(id)).sort();
result.newCount = detectedIds.filter(id =>!prevIds.has(id)).length;
result.continuingCount = detectedIds.filter(id => prevIds.has(id)).length;
result.resolvedCount = result.resolved.length;
result.escalatedCount = result.detections.filter(d => d.streak >= 2).length;
result.status = 'ok';

const file = savePartial();
writeFileSync(join(RESULTS_DIR, 'latest.json'), JSON.stringify(result, null, 1));
result.file = file;

if (result.detectedCount) {
console.log(`ALERT: 材料表に残っている非公開 ${result.detectedCount}件 (新規 ${result.newCount}件・2回以上連続 ${result.escalatedCount}件)。IDの全一覧は count-diff/prune-results/latest.json`);
}
console.log(JSON.stringify({
status: result.status,
detected: result.detectedCount, new: result.newCount,
continuing: result.continuingCount, resolved: result.resolvedCount,
escalated: result.escalatedCount,
guards: result.guards.map(g => `${g.name}:${g.ok? 'ok': 'NG'}`),
}, null, 1));
process.exit(result.detectedCount? 2: 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(3);});
