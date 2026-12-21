// BUYMA「今の一覧」作り直し: 材料表ブックのタブ「今の一覧」を、BUYMAの実物
// (公開出品一覧) と自社の記録 (旧・今の一覧と材料表「渡す材料」) から作り直す。
// 背景: 旧「今の一覧」は 2026-12-15 の一度きりの取り込みのままで、状態の列が無く、
// 止まった商品が「出品中」のまま残り続けた (2026-12-19 の調査
// supplier-full-2026-12-18/listed-stale-investigation-2026-12-19.md)。
// 決まり:
// - 入力は compare.mjs の実行結果 (公開一覧の全ID)。公開一覧の取得そのものは
//   compare が担い、本プログラムは再取得しない (compare の後に走る前提)。
// - 状態の決め方: 公開一覧にある物 = 出品中。自社の記録 (旧・今の一覧 / 材料表) に
//   あるのに公開一覧に無い物 = 停止中。審査中・削除済みも公開一覧には出ないため
//   「停止中」側に入る (内訳は結果JSONに注記する)。
// - 列は従来の7列 (商品ID・仕入れ先・品番・ブランド・商品名・値段・仕入れ先URL) を
//   そのまま保ち、状態・確認時刻の2列を後ろに足す (realign.mjs 等の読み取り側は
//   先頭7列を名前で読むため互換)。
// - 歯止め (realign.mjs と同じ考え方):
//   1. 取得の完全性: スナップショットが error / 集合なし / 件数とID数が不一致なら中止。
//   2. 公開件数の大きな減少: 前回の成功回から5%超減っていたら中止。
//   3. 材料の読み取り事故: 旧・今の一覧または材料表が極端に少ない行数で返ったら中止。
//   4. 書き込みの二重ゲート: --apply と環境変数 REBUILD_LISTED_ALLOW_APPLY=1 の
//      両方が無い限り書き込まない (既定はドライラン)。
// - 書き込みは範囲を区切って update し、旧タブの余り行は clear する。
//   書き込んだら必ず全行を読み戻して、件数・状態の内訳・既知の停止品の状態を確認する。
// - BUYMAへはログインしない。商品ページ /item/<id>/ を読むだけ (材料が記録に無い
//   出品中だけ)。間隔1.1秒。403/429 が出たら商品ページからの補完はその回は諦める。
// 出力:
//   listed-rebuild-results/rebuild-<YYYYMMDD-HHMMSS>.json / latest.json
//   listed-rebuild-results/history.jsonl (1回1行)
// 標準出力: サマリJSON。中止・書き込み時は ALERT: で始まる1行も出す。
// 終了コード: 0=ドライラン完了または書き込み完了 / 3=歯止めで中止・取得失敗
// 使い方:
//   node rebuild-listed.mjs [--snapshot results/run-....json] (既定: results/latest.json)
//   node rebuild-listed.mjs --apply (書き込み。二重ゲートあり)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
// シート読み書きの道具：既定はリポジトリ内の互換シム（daily-chain/gws-shim.mjs）。
// ローカル確認用に HATCH_GWS_CLI（実行ファイルのパス）で差し替え可能。
const GWS_CMD = process.env.HATCH_GWS_CLI ? [process.env.HATCH_GWS_CLI] : [process.execPath, join(dir, '..', 'gws-shim.mjs')];
const SHEET_ID = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU'; // 材料表ブック
const TAB = '今の一覧';
const INTERVAL_MS = 1100;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';
const DROP_THRESHOLD = 0.05; // 歯止め2
const MIN_SOURCE_ROWS = 1000; // 歯止め3
const CHUNK = 100; // 書き込みの分割行数 (CLI引数の上限 128KB に収まるよう小さく区切る)

const HEADER = ['商品ID', '仕入れ先', '品番', 'ブランド', '商品名', '値段', '仕入れ先URL', '状態', '確認時刻'];

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const snapIdx = args.indexOf('--snapshot');
const SNAPSHOT_PATH = snapIdx >= 0 ? args[snapIdx + 1] : join(dir, 'results', 'latest.json');
const oldListIdx = args.indexOf('--old-list-file');
const OLD_LIST_FILE = oldListIdx >= 0 ? args[oldListIdx + 1] : null;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = d => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const jst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';

function gws(cmdArgs, bodyObj) {
  const a = ['60', ...GWS_CMD, 'sheets', 'spreadsheets', 'values', ...cmdArgs];
  const out = execFileSync('timeout', a, { maxBuffer: 256 * 1024 * 1024 }).toString();
  return JSON.parse(out);
}
function fetchSheet(range) {
  const out = execFileSync('timeout', ['120', ...GWS_CMD,
    'sheets', 'spreadsheets', 'values', 'get', '--params',
    JSON.stringify({ spreadsheetId: SHEET_ID, range })],
    { maxBuffer: 256 * 1024 * 1024 }).toString();
  return JSON.parse(out).values ?? [];
}
function rowsToMaps(values) {
  // 見出しへの注記 (例: 「商品ID【12/15の写し・状態なし・使わない】」) で
  // 列名が読めなくならないよう、【…】の注記を取り除いてから対応付ける。
  const header = (values[0] ?? []).map(h => String(h ?? '').replace(/【[^】]*】/g, '').trim());
  return values.slice(1).map(r => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
}
function updateRange(range, values) {
  execFileSync('timeout', ['120', ...GWS_CMD,
    'sheets', 'spreadsheets', 'values', 'update', '--params',
    JSON.stringify({ spreadsheetId: SHEET_ID, range, valueInputOption: 'RAW' }),
    '--json', JSON.stringify({ values })],
    { maxBuffer: 64 * 1024 * 1024 });
}
function clearRange(range) {
  execFileSync('timeout', ['120', ...GWS_CMD,
    'sheets', 'spreadsheets', 'values', 'clear', '--params',
    JSON.stringify({ spreadsheetId: SHEET_ID, range })],
    { maxBuffer: 64 * 1024 * 1024 });
}

// ---- BUYMA商品ページ (実物): realign.mjs と同じ読み方 -----------------------
let itemPageBlocked = false;
// 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）
if (process.env.PRESENCE_NO_FETCH === '1') console.log('取得なし（試し）: PRESENCE_NO_FETCH=1 のため商品ページを取りに行かない（全件 取れなかった扱い）');
async function fetchItemPage(id) {
  if (process.env.PRESENCE_NO_FETCH === '1') return null;
  if (itemPageBlocked) return null;
  const res = await fetch(`https://www.buyma.com/item/${id}/`, { headers: { 'User-Agent': UA } });
  if (res.status === 403 || res.status === 429) { itemPageBlocked = true; return null; }
  if (res.status !== 200) return null;
  const html = await res.text();
  const title = (html.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? '';
  const m = title.match(/^(.*?)\s*\(([^/]+)\/[^)]*\)\s*(\S*)/);
  const price = (html.match(/"price"\s*:\s*"?([\d,]+)/) ?? [])[1] ?? '';
  const styleNo = (html.match(/Style No:\s*([A-Za-z0-9-]+)/) ?? [])[1] ?? '';
  return {
    '商品名': m ? m[1].trim() : '',
    'ブランド': m ? m[2].trim() : '',
    '品番': styleNo,
    '値段': price.replace(/,/g, ''),
  };
}

async function main() {
  const now = new Date();
  const checkedAt = jst(now);
  const result = {
    at: checkedAt, mode: APPLY ? 'apply' : 'dry-run',
    snapshot: SNAPSHOT_PATH, guards: [], notes: [],
  };
  const outDir = join(dir, 'listed-rebuild-results');
  const save = () => {
    mkdirSync(outDir, { recursive: true });
    const file = `rebuild-${stamp(new Date())}.json`;
    writeFileSync(join(outDir, file), JSON.stringify(result, null, 1));
    writeFileSync(join(outDir, 'latest.json'), JSON.stringify(result, null, 1));
    appendFileSync(join(outDir, 'history.jsonl'), JSON.stringify({
      at: result.at, mode: result.mode, status: result.status ?? null,
      public: result.counts?.public ?? null,
      listed: result.counts?.listed ?? null,
      stopped: result.counts?.stopped ?? null,
      total: result.counts?.total ?? null,
      abortReason: result.abortReason ?? null, file,
    }) + '\n');
  };
  const abort = reason => {
    result.status = 'aborted';
    result.abortReason = reason;
    save();
    console.log(`ALERT: 今の一覧の作り直しを中止しました: ${reason}。詳細は count-diff/listed-rebuild-results/latest.json`);
    console.log(JSON.stringify({ status: 'aborted', reason }));
    process.exit(3);
  };

  // スナップショット読み込みと歯止め1 (取得の完全性)
  let snap;
  try { snap = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')); }
  catch (e) { abort(`スナップショットが読めない: ${e.message}`); }
  if (snap.status === 'error' || !snap.sets?.buymaIds || !snap.sets?.materialIds) {
    abort(`公開一覧の取得が完了していないスナップショット (status=${snap.status ?? 'なし'})`);
  }
  if (snap.buymaPublic?.count !== snap.sets.buymaIds.length) {
    abort(`公開一覧の件数とID集合が一致しない (件数=${snap.buymaPublic?.count}, ID=${snap.sets.buymaIds.length})`);
  }
  result.guards.push({ name: '取得の完全性', ok: true, detail: `公開一覧 ${snap.buymaPublic.count}件・全IDあり (取得時刻 ${snap.at})` });
  result.snapshotAt = snap.at;
  const publicSet = new Set(snap.sets.buymaIds.map(String));

  // 歯止め2 (前回からの大きな減少): compare の履歴で、スナップショットより前の成功回と比べる
  let prevCount = null;
  try {
    const lines = readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const prev = lines.filter(h => h.buymaPublic != null && h.at < snap.at).pop();
    if (prev) prevCount = prev.buymaPublic;
  } catch { /* 履歴が無ければ初回扱い */ }
  if (prevCount === null) {
    result.guards.push({ name: '公開件数の大きな減少', ok: true, detail: '前回の成功回が無いため判定対象外 (初回)' });
  } else {
    const drop = (prevCount - snap.buymaPublic.count) / prevCount;
    const ok = drop <= DROP_THRESHOLD;
    result.guards.push({
      name: '公開件数の大きな減少', ok,
      detail: `前回 ${prevCount}件 → 今回 ${snap.buymaPublic.count}件 (減少率 ${(drop * 100).toFixed(2)}%、しきい値 ${DROP_THRESHOLD * 100}%)`,
    });
    if (!ok) abort(`公開件数が前回 ${prevCount}件 から ${snap.buymaPublic.count}件 へ大きく減っている (減少率 ${(drop * 100).toFixed(1)}%)`);
  }

  // 材料の実読: 旧・今の一覧と材料表
  // --old-list-file があれば旧・今の一覧はそのファイル (values形式のJSON) から読む。
  // 書き込み途中でタブが混ざった状態の時に、元の旧一覧で作り直すための逃げ道。
  let oldValues;
  if (OLD_LIST_FILE) {
    const raw = JSON.parse(readFileSync(OLD_LIST_FILE, 'utf8'));
    oldValues = Array.isArray(raw) ? raw : raw.values;
    if (!Array.isArray(oldValues)) abort(`--old-list-file の形式が values 配列ではない: ${OLD_LIST_FILE}`);
    result.notes.push(`旧・今の一覧はファイルから読んだ: ${OLD_LIST_FILE}`);
  } else {
    oldValues = fetchSheet(`${TAB}!A1:I20000`);
  }
  const oldRows = rowsToMaps(oldValues);
  const matRows = rowsToMaps(fetchSheet('渡す材料!A1:AD6000'));
  result.sources = {
    oldListRows: oldRows.length,
    materialRows: matRows.length,
    publicCount: publicSet.size,
  };
  // 歯止め3 (読み取り事故)
  if (oldRows.length < MIN_SOURCE_ROWS || matRows.length < MIN_SOURCE_ROWS) {
    abort(`材料の行数が極端に少ない (旧・今の一覧 ${oldRows.length}行 / 材料表 ${matRows.length}行)。読み取り事故を疑い中止`);
  }
  result.guards.push({ name: '材料の読み取り事故', ok: true, detail: `旧・今の一覧 ${oldRows.length}行 / 材料表 ${matRows.length}行` });

  const oldById = new Map();
  let oldDup = 0;
  for (const r of oldRows) {
    const id = String(r['商品ID'] ?? '').trim();
    if (!id) continue;
    if (oldById.has(id)) { oldDup++; continue; }
    oldById.set(id, r);
  }
  const matById = new Map();
  for (const r of matRows) {
    const id = String(r['商品ID'] ?? '').trim();
    if (id && !matById.has(id)) matById.set(id, r);
  }
  // 歯止め3の続き: 行が読めていても商品IDが引けていない (見出しの変更など) 場合は中止
  if (oldById.size < MIN_SOURCE_ROWS || matById.size < MIN_SOURCE_ROWS) {
    abort(`商品IDが引けた行数が極端に少ない (旧・今の一覧 ${oldById.size}件 / 材料表 ${matById.size}件)。見出しや列の変更を疑い中止`);
  }
  result.sources.oldListDistinct = oldById.size;
  result.sources.oldListDuplicates = oldDup;
  result.sources.materialDistinct = matById.size;

  // 母集団: 公開一覧 ∪ 旧・今の一覧 ∪ 材料表
  const universe = new Set([...publicSet, ...oldById.keys(), ...matById.keys()]);

  // 材料表に無い出品中は、実物 (商品ページ) で商品名・ブランド・品番・値段を取る
  const needPage = [...publicSet].filter(id => !matById.has(id)).sort();
  const pages = new Map();
  for (const id of needPage) {
    const p = await fetchItemPage(id);
    if (p) pages.set(id, p);
    if (itemPageBlocked) { result.notes.push('商品ページの取得が 403/429 で止まったため、以降の出品中は記録だけで組み立てる'); break; }
    await sleep(INTERVAL_MS);
  }
  result.sources.itemPagesFetched = pages.size;
  result.sources.itemPagesNeeded = needPage.length;

  // 行の組み立て: 詳細は 材料表 > 旧・今の一覧 > 商品ページ の順で先勝ち
  const rows = [];
  const detailSource = { material: 0, oldList: 0, itemPage: 0, none: 0 };
  for (const id of universe) {
    const listed = publicSet.has(id);
    const mat = matById.get(id);
    const old = oldById.get(id);
    const page = pages.get(id);
    let detail = null, src = 'none';
    if (mat) {
      detail = {
        '仕入れ先': mat['仕入れ先'] ?? '', '品番': mat['品番'] ?? '', 'ブランド': mat['ブランド'] ?? '',
        '商品名': mat['商品名'] ?? '', '値段': mat['今の値段'] ?? '', '仕入れ先URL': mat['仕入れ先URL'] ?? '',
      };
      src = 'material';
    } else if (old) {
      detail = {
        '仕入れ先': old['仕入れ先'] ?? '', '品番': old['品番'] ?? '', 'ブランド': old['ブランド'] ?? '',
        '商品名': old['商品名'] ?? '', '値段': old['値段'] ?? '', '仕入れ先URL': old['仕入れ先URL'] ?? '',
      };
      src = 'oldList';
    }
    if (page) {
      // 実物が取れた欄は実物を優先する (材料表に無い出品中だけが対象)
      detail = detail ?? { '仕入れ先': '', '品番': '', 'ブランド': '', '商品名': '', '値段': '', '仕入れ先URL': '' };
      for (const k of ['商品名', 'ブランド', '品番', '値段']) {
        if (page[k]) detail[k] = page[k];
      }
      if (src === 'none') src = 'itemPage';
    }
    detail = detail ?? { '仕入れ先': '', '品番': '', 'ブランド': '', '商品名': '', '値段': '', '仕入れ先URL': '' };
    detailSource[src]++;
    rows.push({
      id,
      values: [id, detail['仕入れ先'], detail['品番'], detail['ブランド'], detail['商品名'],
        detail['値段'], detail['仕入れ先URL'], listed ? '出品中' : '停止中', checkedAt],
      listed,
    });
  }
  rows.sort((a, b) => (a.listed === b.listed ? Number(a.id) - Number(b.id) : a.listed ? -1 : 1));
  const listedCount = rows.filter(r => r.listed).length;
  result.counts = {
    public: publicSet.size,
    total: rows.length,
    listed: listedCount,
    stopped: rows.length - listedCount,
  };
  result.detailSource = detailSource;
  result.notes.push('「停止中」には、審査中・削除済みなど公開一覧に出ない物も含まれる (公開一覧に無い物のまとめ)');
  result.notes.push(`停止中 ${result.counts.stopped}件は「自社の記録にあるが公開一覧に無い物」で、BUYMA上の全停止品を網羅するものではない`);

  // 書き込み (二重ゲート)
  if (APPLY) {
    if (process.env.REBUILD_LISTED_ALLOW_APPLY !== '1') {
      result.applyResult = '拒否: --apply があっても環境変数 REBUILD_LISTED_ALLOW_APPLY=1 が無いため書き込まない';
    } else {
      const allValues = [HEADER, ...rows.map(r => r.values)];
      for (let s = 0; s < allValues.length; s += CHUNK) {
        const chunk = allValues.slice(s, s + CHUNK);
        updateRange(`${TAB}!A${s + 1}:I${s + chunk.length}`, chunk);
      }
      let cleared = 0;
      if (oldValues.length > allValues.length) {
        clearRange(`${TAB}!A${allValues.length + 1}:I${oldValues.length}`);
        cleared = oldValues.length - allValues.length;
      }
      // 読み戻し確認
      const after = fetchSheet(`${TAB}!A1:I20000`);
      const afterRows = rowsToMaps(after);
      const afterListed = afterRows.filter(r => r['状態'] === '出品中');
      const afterStopped = afterRows.filter(r => r['状態'] === '停止中');
      const afterIds = new Set(afterRows.map(r => String(r['商品ID']).trim()).filter(Boolean));
      const missingPublic = [...publicSet].filter(id => !afterIds.has(id));
      result.applyResult = {
        writtenRows: allValues.length - 1,
        clearedTailRows: cleared,
        readBack: {
          header: after[0] ?? [],
          rows: afterRows.length,
          listed: afterListed.length,
          stopped: afterStopped.length,
          otherStatus: afterRows.length - afterListed.length - afterStopped.length,
          missingPublicCount: missingPublic.length,
        },
      };
      const rb = result.applyResult.readBack;
      const okReadBack = rb.rows === result.counts.total && rb.listed === result.counts.listed &&
        rb.stopped === result.counts.stopped && rb.otherStatus === 0 && rb.missingPublicCount === 0;
      result.status = okReadBack ? 'applied' : 'applied_readback_mismatch';
      if (!okReadBack) {
        save();
        console.log(`ALERT: 今の一覧へ書き込みましたが、読み戻しの内訳が作り直しの結果と一致しません: ${JSON.stringify(rb)}`);
        console.log(JSON.stringify({ status: result.status, counts: result.counts, readBack: rb }, null, 1));
        process.exit(3);
      }
    }
  }
  if (!result.status) result.status = APPLY ? 'apply_blocked' : 'dry_ok';
  save();
  if (result.status === 'applied') {
    console.log(`ALERT: 今の一覧を作り直して書き込みました: 合計${result.counts.total}件 (出品中${result.counts.listed}件・停止中${result.counts.stopped}件)。取得時刻 ${result.snapshotAt} の公開一覧が元です`);
  }
  console.log(JSON.stringify({
    status: result.status, mode: result.mode, counts: result.counts,
    detailSource: result.detailSource,
    guards: result.guards.map(g => `${g.name}:${g.ok ? 'ok' : 'NG'}`),
    applyResult: result.applyResult ?? null,
  }, null, 1));
  process.exit(0);
}

main().catch(e => { console.error('FATAL', e); process.exit(3); });
