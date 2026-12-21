// BUYMA 材料表 実物揃え直し: 公開一覧に載っているのに材料表「渡す材料」に行が無い物の行を戻す。
// 目的: 材料表はシート側のプログラムで「送信記録の上で停止のままの商品は行を持たない」形に
// 揃え直されており、画面操作で公開に戻した物の行が消える (2026-12-18夜に 143081738 で実証)。
// シート側のプログラムは止めず (中身が読めないため)、このプログラムが実物 (公開一覧) を
// 元に、消えた行を後から戻す役目を持つ。compare.mjs の後に走る前提。
// 決まり:
// - 既定はドライラン (書き込まない)。書き込みは --apply かつ 環境変数 REALIGN_ALLOW_APPLY=1 の
// 両方がそろった時だけ (二重ゲート)。書き込んだら必ず読み戻して確認する。
// - 歯止め1: 取得が途中で失敗したスナップショット (compare の status=error / 集合なし) では
// 揃え直しをしない。理由を記録して終わる。
// - 歯止め2: 公開件数が前回の成功回から大きく減った回 (既定: 5%超の減少) は揃え直しをしない。
// 理由を記録して終わる。
// - 歯止め3: 候補が異常に多い回 (既定: 50件超 かつ 公開件数の10%超) は書き込み計画を作らず、
// 分析だけ出して終わる (材料表側の読み取り事故などを疑うため)。
// - BUYMAへはログインしない。商品ページ /item/<id>/ を読むだけ。間隔1.1秒。
// 403/429 が出たら商品ページからの補完はその回は諦め、他の記録だけで組み立てる。
// - 行の材料は「入手できる最良の記録」から優先順に組み、根拠 (出どころ) を必ず残す。
// 復元できない欄は推測で埋めず、空欄のままにし、空欄として結果に明記する。
// 別出品 (同一品番でも別ID) の価格依存の欄 (原価・利益・他店最安など) は借りない。
// 借りてよいのは種類番号のような安定した欄だけ。
// 出力:
// realign-results/realign-<YYYYMMDD-HHMMSS>.json 1回分の全結果 (歯止め判定・候補・組み立てた行・根拠・空欄)
// realign-results/latest.json 最新回の写し
// 標準出力: サマリJSON。戻すべき物がある時・歯止めで止めた時は ALERT: で始まる1行も出す。
// 終了コード: 0=戻すべき物なし / 2=戻すべき物あり / 3=歯止めで中止・取得失敗
// 使い方:
// node realign.mjs [--snapshot results/run-....json] (既定: results/latest.json、ドライラン)
// node realign.mjs --apply (書き込み。二重ゲートあり)
import { execFileSync} from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync} from 'node:fs';
import { join, dirname} from 'node:path';
import { fileURLToPath} from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
// シート読み書きの道具：既定はリポジトリ内の互換シム（daily-chain/gws-shim.mjs）。
// ローカル確認用に HATCH_GWS_CLI（実行ファイルのパス）で差し替え可能。
const GWS_CMD = process.env.HATCH_GWS_CLI ? [process.env.HATCH_GWS_CLI] : [process.execPath, join(dir, '..', 'gws-shim.mjs')];
const SHEET_ID = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU'; // 材料表ブック
const INTERVAL_MS = 1100;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';
const DROP_THRESHOLD = 0.05; // 歯止め2: 前回比でこの割合を超えて減っていたら中止
const FLOOD_ABS = 50; // 歯止め3: 候補がこの件数を超え、かつ
const FLOOD_RATIO = 0.10; // 公開件数のこの割合を超えたら書き込み計画を作らない

const MATERIAL_HEADER = ['商品ID', '管理番号', '仕入れ先', '品番', 'ブランド', '商品名', '種類番号',
'今の値段', '計算した値段', '判定', '理由', '今の値段だと赤字か利益1,000円以下', 'サイズの直し',
'原価', '今の値段の利益', '計算した値段の利益', '他店最安', '他店の数', '他店を確かめた時刻',
'仕入れ先の値段', '通貨', '仕入れ先の在庫', '仕入れ先の今のサイズ', '仕入れ先を見た時刻',
'閲覧', 'ほしいもの', 'カート', '公開日', '出品の期限', '仕入れ先URL'];

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const snapIdx = args.indexOf('--snapshot');
const SNAPSHOT_PATH = snapIdx >= 0? args[snapIdx + 1]: join(dir, 'results', 'latest.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = d => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const jst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';
const num = v => { const n = Number(String(v?? '').replace(/[,\s¥]/g, '')); return Number.isFinite(n)? n: null;};

function fetchSheet(range) {
const out = execFileSync('timeout', ['120', ...GWS_CMD,
'sheets', 'spreadsheets', 'values', 'get', '--params',
JSON.stringify({ spreadsheetId: SHEET_ID, range})],
{ maxBuffer: 256 * 1024 * 1024}).toString();
return JSON.parse(out).values?? [];
}
function rowsToMaps(values) {
// 見出しへの注記 (例: 「時刻【…】」) で列名が読めなくならないよう、
// 【…】の注記を取り除いてから対応付ける (2026-12-19 有効化時に追加)。
const header = (values[0]?? []).map(h => String(h?? '').replace(/【[^】]*】/g, '').trim());
return values.slice(1).map(r => {
const o = {};
header.forEach((h, i) => { o[h] = r[i]?? '';});
return o;
});
}

// ---- 記録の読み込み -------------------------------------------------------
function loadLocalSources() {
const src = { pastMaterialRows: [], entryRows: [], poolsBySku: new Map(), notes: []};
// 過去の材料表スナップショット (行そのものが残っていれば最良の材料)
const snapPath = join(dir, 'resurrect-work', 'material.json');
if (existsSync(snapPath)) {
const vals = JSON.parse(readFileSync(snapPath, 'utf8'));
src.pastMaterialRows = rowsToMaps(vals);
src.notes.push(`過去の材料表スナップショット: resurrect-work/material.json (${src.pastMaterialRows.length}行)`);
}
// 入口シートの写し (管理番号キー)
const entryPath = join(dir, 'resurrect-work', 'entry.json');
if (existsSync(entryPath)) {
const vals = JSON.parse(readFileSync(entryPath, 'utf8'));
src.entryRows = rowsToMaps(vals);
src.notes.push(`入口の写し: resurrect-work/entry.json (${src.entryRows.length}行)`);
}
// 仕入れ先プール (品番キー)
const poolDir = join(dir, '..', '..', 'extension-run', 'pool-direct');
if (existsSync(poolDir)) {
for (const f of readdirSync(poolDir)) {
if (!/^P_.+\.json$/.test(f)) continue;
try {
const rows = JSON.parse(readFileSync(join(poolDir, f), 'utf8'));
for (const r of rows.slice(1)) {
const sku = String(r[3]?? '').trim();
if (!sku) continue;
const prev = src.poolsBySku.get(sku);
if (!prev || String(r[15]?? '') > String(prev['最後に見た']?? '')) {
src.poolsBySku.set(sku, {
'URL': r[1], '店': r[2], '品番': r[3], 'ブランド': r[4], '商品名': r[5],
'最低価格(現地)': r[8], '最高価格(在庫あり・現地)': r[9], '通貨': r[11],
'在庫のサイズ': r[12], '在庫': r[13], '最後に見た': r[15],
});
}
}
} catch { /* 壊れたプールファイルは飛ばす */}
}
src.notes.push(`仕入れ先プール: ${src.poolsBySku.size}品番`);
}
return src;
}

// ---- BUYMA商品ページ (実物) ----------------------------------------------
let itemPageBlocked = false;
// 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）
if (process.env.PRESENCE_NO_FETCH === '1') console.log('取得なし（試し）: PRESENCE_NO_FETCH=1 のため商品ページを取りに行かない（全件 取れなかった扱い）');
async function fetchItemPage(id) {
if (process.env.PRESENCE_NO_FETCH === '1') return null;
if (itemPageBlocked) return null;
const res = await fetch(`https://www.buyma.com/item/${id}/`, { headers: { 'User-Agent': UA}});
if (res.status === 403 || res.status === 429) { itemPageBlocked = true; return null;}
if (res.status!== 200) return null;
const html = await res.text();
const title = (html.match(/<title>([^<]*)<\/title>/)?? [])[1]?? '';
const m = title.match(/^(.*?)\s*\(([^/]+)\/[^)]*\)\s*(\S*)/);
const price = (html.match(/"price"\s*:\s*"?([\d,]+)/)?? [])[1]?? '';
const styleNo = (html.match(/Style No:\s*([A-Za-z0-9-]+)/)?? [])[1]?? '';
return {
'商品名': m? m[1].trim(): '',
'ブランド': m? m[2].trim(): '',
'品番': styleNo,
'今の値段': price.replace(/,/g, ''),
};
}

// ---- 行の組み立て ----------------------------------------------------------
function buildRow(id, ctx) {
const row = {}; const prov = {};
const set = (col, val, source) => {
if (val === undefined || val === null || String(val).trim() === '') return;
if (row[col]!== undefined) return; // 先勝ち
row[col] = String(val).trim(); prov[col] = source;
};

// 0) 過去の材料表スナップショットに、この商品IDの行そのものがあれば丸ごと使う
const past = ctx.pastById.get(id);
if (past) {
for (const col of MATERIAL_HEADER) {
if (col === 'カート') continue; // カートは未取得（空）。丸ごと復元でも過去の写しを戻さない（2026-12-20 論点7・Claudeダブルチェック）
set(col, past[col], '過去の材料表スナップショット');
}
return finishRow(id, row, prov, ['過去スナップショットに完全な行があったため丸ごと復元']);
}

const sends = ctx.sendById.get(id)?? []; // 送信記録 (時刻昇順)
const latestSend = sends[sends.length - 1];
const cur = ctx.currentById.get(id); // 今の出品
const lst = ctx.listById.get(id); // 今の一覧
const warnings = [];

set('商品ID', id, '公開一覧（実物）');
if (latestSend) {
set('管理番号', latestSend['管理番号'], '送信記録');
set('品番', latestSend['品番'], '送信記録');
}
if (cur) {
set('管理番号', cur['ref'], '今の出品');
set('品番', cur['sku'], '今の出品');
}
if (lst) {
set('品番', lst['品番'], '今の一覧');
set('仕入れ先', lst['仕入れ先'], '今の一覧');
set('ブランド', lst['ブランド'], '今の一覧');
set('商品名', lst['商品名'], '今の一覧');
}
if (cur) {
set('仕入れ先', cur['shop'], '今の出品');
set('ブランド', cur['brand'], '今の出品');
set('商品名', cur['name'], '今の出品');
set('閲覧', cur['view'], '今の出品');
set('ほしいもの', cur['wish'], '今の出品');
// カートは取得できないため未取得（空）のままにする。「今の出品」のカート列は古い写しなので材料へ写さない（2026-12-20 論点7）
if (cur['pub']) set('公開日', String(cur['pub']).replace('T', ' ').replace(/-/g, '/'), '今の出品');
}
// 仕入れ先は管理番号の前半からも導ける (例: BIFFI-... → BIFFI)
if (row['管理番号']) set('仕入れ先', row['管理番号'].split('-')[0], '管理番号からの導出');

// 実物 (商品ページ): 商品名・ブランド・品番・今の値段の裏取り
const page = ctx.pages.get(id);
if (page) {
set('商品名', page['商品名'], 'BUYMA商品ページ（実物）');
set('ブランド', page['ブランド'], 'BUYMA商品ページ（実物）');
set('品番', page['品番'], 'BUYMA商品ページ（実物）');
}

// 品番が決まったら、同一品番の旧出品の行から安定した欄 (種類番号) だけ借りる
const sku = row['品番'];
if (sku) {
const sib = ctx.materialBySku.get(sku);
if (sib && String(sib['商品ID'])!== id) set('種類番号', sib['種類番号'], '同一品番の旧出品の材料表行');
}

// 今の値段: 実物 → 送信記録 → 今の一覧 → 今の出品 (「古い・使わない」印つきなので最後)
if (page && page['今の値段']) set('今の値段', page['今の値段'], 'BUYMA商品ページ（実物）');
if (latestSend) set('今の値段', latestSend['値段'], '送信記録');
if (lst) set('今の値段', lst['値段'], '今の一覧');
if (cur) {
set('今の値段', cur['price（古い・使わない）'], '今の出品（価格欄は古い印つき・最終手段）');
if (prov['今の値段']?.includes('今の出品')) warnings.push('今の値段の出どころが「今の出品」の古い価格欄しかない');
}
// 公開日: 送信記録に新規系の送信があればその最古の時刻
const firstNew = sends.find(s => /新規|出品/.test(String(s['区分']?? '')));
if (firstNew) set('公開日', String(firstNew['時刻']).replace(/-/g, '/'), '送信記録');

// 入口: この出品のための行だと確かめられる時だけ、価格依存の欄まで使う。
// 確かめ方: 入口の予定価格が、この商品の今の値段と一致すること。
const entry = row['管理番号']? ctx.entryByRef.get(row['管理番号']): null;
if (entry) {
// ブランドは商品そのものに紐づく安定した欄なので、管理番号が一致すれば借りる
set('ブランド', entry['ブランド'], '入口');
const planned = num(entry['予定価格']);
const current = num(row['今の値段']);
if (planned!== null && current!== null && planned === current) {
set('仕入れ先の値段', entry['仕入価格'], '入口（予定価格が今の値段と一致）');
set('通貨', entry['通貨'], '入口（予定価格が今の値段と一致）');
set('計算した値段', entry['予定価格'], '入口（予定価格が今の値段と一致）');
set('判定', entry['判定'] === 'OK'? 'そのまま': entry['判定'], '入口（予定価格が今の値段と一致）');
set('原価', entry['原価'], '入口（予定価格が今の値段と一致）');
set('今の値段の利益', entry['利益'], '入口（予定価格が今の値段と一致）');
set('計算した値段の利益', entry['利益'], '入口（予定価格が今の値段と一致）');
set('他店最安', entry['BUYMA最安'], '入口（予定価格が今の値段と一致）');
set('他店を確かめた時刻', entry['最安確認の日時'], '入口（予定価格が今の値段と一致）');
} else {
warnings.push('入口に同じ管理番号の行があるが、予定価格が今の値段と一致しないため価格依存の欄は借りなかった');
}
}

// 仕入れ先プール (品番キー): 仕入れ側の事実
const pool = sku? ctx.poolsBySku.get(sku): null;
if (pool) {
const inStock = String(pool['在庫']?? '') === 'あり';
set('仕入れ先の値段', inStock? pool['最高価格(在庫あり・現地)']: pool['最低価格(現地)'], '仕入れ先プール');
set('通貨', pool['通貨'], '仕入れ先プール');
set('仕入れ先の在庫', pool['在庫'], '仕入れ先プール');
set('仕入れ先の今のサイズ', pool['在庫のサイズ'], '仕入れ先プール');
set('仕入れ先を見た時刻', pool['最後に見た'], '仕入れ先プール');
set('仕入れ先URL', pool['URL'], '仕入れ先プール');
}
// 仕入れ先URLの残りの受け皿
if (lst) set('仕入れ先URL', lst['仕入れ先URL'], '今の一覧');
if (cur) set('仕入れ先URL', cur['url'], '今の出品');
if (entry) set('仕入れ先URL', entry['仕入URL'], '入口');

// 警告: 送信記録の上で「停止のまま」なら、シート側の揃え直しで再び消える恐れがある
const hasStop = sends.some(s => String(s['区分']?? '') === '停止');
const hasReopen = sends.some((s, i) => i > sends.findIndex(x => String(x['区分']?? '') === '停止')
&& /再開|新規|出品/.test(String(s['区分']?? '')));
if (hasStop &&!hasReopen) {
warnings.push('送信記録の上では「停止」送信の後に再開・新規の送信が無い。シート側の揃え直しで再び行が消える可能性がある');
}
return finishRow(id, row, prov, warnings);
}

function finishRow(id, row, prov, warnings) {
const values = MATERIAL_HEADER.map(c => row[c]?? '');
const blankFields = MATERIAL_HEADER.filter(c => (row[c]?? '') === '');
return { id, row: values, provenance: prov, blankFields, warnings};
}

// ---- 本体 ------------------------------------------------------------------
async function main() {
const now = new Date();
const result = {
at: jst(now), mode: APPLY? 'apply': 'dry-run',
snapshot: SNAPSHOT_PATH, guards: [], candidates: [], notes: [],
};
const abort = reason => {
result.status = 'aborted';
result.abortReason = reason;
save(result);
console.log(`ALERT: 材料表の実物揃え直しを中止しました: ${reason}。詳細は count-diff/realign-results/latest.json`);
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
result.guards.push({ name: '取得の完全性', ok: true, detail: `公開一覧 ${snap.buymaPublic.count}件・全IDあり (取得時刻 ${snap.at})`});
result.snapshotAt = snap.at;
result.publicCount = snap.buymaPublic.count;

// 歯止め2 (前回からの大きな減少)
let prevCount = null;
try {
const lines = readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const prev = lines.filter(h => h.buymaPublic!= null && h.at < snap.at).pop();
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

// 候補: 公開一覧にあるのに、スナップショット時点の材料表に無い
const matSet = new Set(snap.sets.materialIds);
const candidateIds = snap.sets.buymaIds.filter(id =>!matSet.has(id)).sort();
result.candidateCount = candidateIds.length;

// 歯止め3 (候補の異常な多さ)
const flood = candidateIds.length > FLOOD_ABS && candidateIds.length > snap.buymaPublic.count * FLOOD_RATIO;
result.guards.push({
name: '候補の異常な多さ', ok:!flood,
detail: `候補 ${candidateIds.length}件 (しきい値: ${FLOOD_ABS}件超 かつ 公開件数の${FLOOD_RATIO * 100}%超)`,
});
if (flood) abort(`候補が異常に多い (${candidateIds.length}件)。材料表側の読み取り事故を疑い、書き込み計画を作らない`);

// 現在の材料表 (実読): 既に手作業などで戻っていないかの確認＋同一品番の旧行の材料
const liveMaterial = rowsToMaps(fetchSheet('渡す材料!A1:AD6000'));
const liveIds = new Set(liveMaterial.map(r => String(r['商品ID']).trim()).filter(Boolean));
const materialBySku = new Map();
for (const r of [...liveMaterial]) {
const sku = String(r['品番']?? '').trim();
if (sku &&!materialBySku.has(sku)) materialBySku.set(sku, r);
}

// 記録の読み込み
const local = loadLocalSources();
result.notes.push(...local.notes);
for (const r of local.pastMaterialRows) {
const sku = String(r['品番']?? '').trim();
if (sku &&!materialBySku.has(sku)) materialBySku.set(sku, r);
}
const pastById = new Map(local.pastMaterialRows.map(r => [String(r['商品ID']).trim(), r]));
const sendRows = rowsToMaps(fetchSheet('送信記録!A1:I7500'));
const sendById = new Map();
for (const r of sendRows) {
const id = String(r['商品ID']?? '').trim();
if (!id) continue;
if (!sendById.has(id)) sendById.set(id, []);
sendById.get(id).push(r);
}
const currentById = new Map(rowsToMaps(fetchSheet('今の出品!A1:M4500')).map(r => [String(r['id']).trim(), r]));
const listById = new Map(rowsToMaps(fetchSheet('今の一覧!A1:G6000')).map(r => [String(r['商品ID']).trim(), r]));
const entryByRef = new Map(local.entryRows.map(r => [String(r['管理番号']).trim(), r]));

// 実物 (商品ページ) の取得: 候補だけ、間隔1.1秒
const pages = new Map();
for (const id of candidateIds) {
const p = await fetchItemPage(id);
if (p) pages.set(id, p);
if (itemPageBlocked) { result.notes.push('商品ページの取得が 403/429 で止まったため、以降の候補は記録だけで組み立てる'); break;}
await sleep(INTERVAL_MS);
}

const ctx = { pastById, sendById, currentById, listById, entryByRef, poolsBySku: local.poolsBySku, materialBySku, pages};
for (const id of candidateIds) {
const built = buildRow(id, ctx);
built.liveHasRow = liveIds.has(id);
result.candidates.push(built);
}
result.restoreTargets = result.candidates.filter(c =>!c.liveHasRow).map(c => c.id);
result.status = 'ok';

// 書き込み (二重ゲート。通過しない限り絶対に書き込まない)
if (APPLY) {
if (process.env.REALIGN_ALLOW_APPLY!== '1') {
result.applyResult = '拒否: --apply があっても環境変数 REALIGN_ALLOW_APPLY=1 が無いため書き込まない';
} else {
const targets = result.candidates.filter(c =>!c.liveHasRow);
if (targets.length) {
execFileSync('timeout', ['120', ...GWS_CMD,
'sheets', 'spreadsheets', 'values', 'append', '--params',
JSON.stringify({
spreadsheetId: SHEET_ID, range: '渡す材料!A1:AD1',
valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS',
}), '--json', JSON.stringify({ values: targets.map(t => t.row)})],
{ maxBuffer: 64 * 1024 * 1024});
// 読み戻し確認
const after = new Set(rowsToMaps(fetchSheet('渡す材料!A1:AD6000')).map(r => String(r['商品ID']).trim()));
result.applyResult = targets.map(t => ({ id: t.id, confirmed: after.has(t.id)}));
} else {
result.applyResult = '書き込む対象なし (全候補が既に現在の材料表にある)';
}
}
}

save(result);
if (result.restoreTargets.length) {
console.log(`ALERT: BUYMA公開一覧に載っているのに材料表に行が無い物が ${result.restoreTargets.length}件あります (候補${result.candidateCount}件のうち、現在の材料表に既にある物を除く)。組み立てた行と根拠は count-diff/realign-results/latest.json`);
}
console.log(JSON.stringify({
status: result.status, mode: result.mode,
candidates: result.candidateCount, restoreTargets: result.restoreTargets,
guards: result.guards.map(g => `${g.name}:${g.ok? 'ok': 'NG'}`),
}, null, 1));
process.exit(result.candidateCount? 2: 0);
}

function save(result) {
const outDir = join(dir, 'realign-results');
mkdirSync(outDir, { recursive: true});
const file = `realign-${stamp(new Date())}.json`;
writeFileSync(join(outDir, file), JSON.stringify(result, null, 1));
writeFileSync(join(outDir, 'latest.json'), JSON.stringify(result, null, 1));
}

main().catch(e => { console.error('FATAL', e); process.exit(3);});
