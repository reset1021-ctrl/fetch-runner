// BUYMA 件数・ID突合: 材料表「渡す材料」 vs BUYMA公開出品一覧 (ログインなし)
// 目的: 材料表に載っていない出品中 (関門・在庫見張り・価格直しから漏れる) と、
//       材料表にあるのに公開一覧に無い (停止済み・審査中・材料表の消し忘れ) を毎日検知する。
// 決まり:
//   - BUYMAへはログインしない。公開ページ /buyer/12885206/item_N.html を読むだけ。
//   - リクエスト間隔は1.1秒 (毎秒1件以下)。403/429 が1回出たらその日の取得は中止し、
//     「取得失敗」として記録する (途中までのIDで差分を出さない)。
//   - 材料表は hatch_gws_cli で読み取りのみ。材料表への書き込みはしない。
//   - 取得に失敗した側がある回は diff を出さず error として記録する (無言で止まらない)。
// 出力:
//   results/run-<YYYYMMDD-HHMMSS>.json  1回分の全結果 (両集合の全ID・差分ID・内訳)
//   results/latest.json                 最新回の写し
//   history.jsonl                       1回1行の件数サマリ
//   標準出力: サマリJSON。差分>0 または error の時は ALERT: で始まる1行も出す
//             (stall-watch 形式の見張りが拾うための行)。
// 終了コード: 0=差なし / 2=差分あり / 3=取得失敗
import { execFileSync } from 'node:child_process';
import { writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
// シート読み書きの道具：既定はリポジトリ内の互換シム（daily-chain/gws-shim.mjs）。
// ローカル確認用に HATCH_GWS_CLI（実行ファイルのパス）で差し替え可能。
const GWS_CMD = process.env.HATCH_GWS_CLI ? [process.env.HATCH_GWS_CLI] : [process.execPath, join(dir, '..', 'gws-shim.mjs')];
const SHEET_ID = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU';
const BUYER_ID = '12885206';
const INTERVAL_MS = 1100;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = d => d.toISOString().replace(/[-:T]/g, '').slice(0, 14); // UTC基準のファイル名用
const jst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';

function fetchMaterial() {
  const out = execFileSync('timeout', ['120', ...GWS_CMD,
    'sheets', 'spreadsheets', 'values', 'get', '--params',
    JSON.stringify({ spreadsheetId: SHEET_ID, range: '渡す材料!A1:AD6000' })],
    { maxBuffer: 256 * 1024 * 1024 }).toString();
  const values = JSON.parse(out).values;
  const header = values[0];
  const idIdx = header.indexOf('商品ID');
  if (idIdx < 0) throw new Error('材料表に商品ID列が無い');
  const ids = [];
  for (const r of values.slice(1)) {
    const v = String(r[idIdx] ?? '').trim();
    if (v) ids.push(v);
  }
  return { count: ids.length, distinct: new Set(ids).size, ids };
}

async function fetchPage(n) {
  // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）。
  // 取得なしのエラーとして記録に残す（main の catch で status='error'・この文言が入る）
  if (process.env.PRESENCE_NO_FETCH === '1') throw new Error('取得なし（試し）: PRESENCE_NO_FETCH=1 のため BUYMA へ取りに行かない');
  const res = await fetch(`https://www.buyma.com/buyer/${BUYER_ID}/item_${n}.html`,
    { headers: { 'User-Agent': UA } });
  if (res.status === 403 || res.status === 429) {
    const e = new Error(`BUYMA ${res.status} at page ${n}`);
    e.stop = true; e.status = res.status;
    throw e;
  }
  if (res.status === 404) return { end: true, ids: [] };
  if (res.status !== 200) throw new Error(`BUYMA HTTP ${res.status} at page ${n}`);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/\/item\/(\d{9})/g)].map(m => m[1]))];
  const pages = [...html.matchAll(/item_(\d+)\.html/g)].map(x => Number(x[1]));
  return { ids, maxPage: pages.length ? Math.max(...pages) : n };
}

async function fetchBuyma() {
  const started = Date.now();
  const first = await fetchPage(1);
  const totalPages = first.maxPage;
  const perPage = [{ page: 1, count: first.ids.length }];
  const seen = new Set(first.ids);
  let dupAcrossPages = 0;
  for (let n = 2; n <= totalPages; n++) {
    await sleep(INTERVAL_MS);
    const p = await fetchPage(n);
    if (p.end) { perPage.push({ page: n, count: 0, end: true }); break; }
    for (const id of p.ids) { if (seen.has(id)) dupAcrossPages++; else seen.add(id); }
    perPage.push({ page: n, count: p.ids.length });
  }
  return {
    count: seen.size, ids: [...seen], totalPages,
    perPageFirst: perPage[0].count,
    perPageLast: perPage[perPage.length - 1].count,
    dupAcrossPages,
    elapsedSec: Math.round((Date.now() - started) / 100) / 10,
  };
}

async function main() {
  const now = new Date();
  const result = {
    at: jst(now), buyerId: BUYER_ID, sheetId: SHEET_ID,
    method: {
      buyma: '公開出品一覧 /buyer/<id>/item_N.html (ログインなし、間隔1.1秒、403/429で当日中止)',
      material: 'Google Sheets「渡す材料」全行の商品ID (hatch_gws_cli、読み取りのみ)',
    },
  };
  let material = null, buyma = null, error = null;
  try { material = fetchMaterial(); } catch (e) { error = `材料表の取得失敗: ${e.message}`; }
  if (!error) {
    try { buyma = await fetchBuyma(); }
    catch (e) { error = `BUYMA公開一覧の取得失敗: ${e.message}`; }
  }
  result.material = material && { count: material.count, distinct: material.distinct };
  result.buymaPublic = buyma && {
    count: buyma.count, totalPages: buyma.totalPages,
    perPageFirst: buyma.perPageFirst, perPageLast: buyma.perPageLast,
    dupAcrossPages: buyma.dupAcrossPages, elapsedSec: buyma.elapsedSec,
  };
  if (error) {
    result.status = 'error';
    result.error = error;
  } else {
    const mSet = new Set(material.ids), bSet = new Set(buyma.ids);
    const onlyInBuyma = buyma.ids.filter(id => !mSet.has(id)).sort();
    const onlyInMaterial = material.ids.filter(id => !bSet.has(id)).sort();
    result.status = (onlyInBuyma.length || onlyInMaterial.length) ? 'diff' : 'ok';
    result.diff = {
      onlyInBuymaCount: onlyInBuyma.length, onlyInBuyma,
      onlyInMaterialCount: onlyInMaterial.length, onlyInMaterial,
    };
    result.sets = { materialIds: material.ids, buymaIds: buyma.ids };
  }
  mkdirSync(join(dir, 'results'), { recursive: true });
  const file = `run-${stamp(now)}.json`;
  writeFileSync(join(dir, 'results', file), JSON.stringify(result, null, 1));
  writeFileSync(join(dir, 'results', 'latest.json'), JSON.stringify(result, null, 1));
  appendFileSync(join(dir, 'history.jsonl'), JSON.stringify({
    at: result.at, status: result.status,
    material: result.material?.count ?? null,
    buymaPublic: result.buymaPublic?.count ?? null,
    onlyInBuyma: result.diff?.onlyInBuymaCount ?? null,
    onlyInMaterial: result.diff?.onlyInMaterialCount ?? null,
    error: result.error ?? null, file,
  }) + '\n');

  if (result.status === 'error') {
    console.log(`ALERT: BUYMA件数突合が取得失敗で完了しませんでした: ${result.error}。差分は出していません。詳細は count-diff/results/latest.json`);
    console.log(JSON.stringify({ status: 'error', error: result.error }));
    process.exit(3);
  }
  if (result.status === 'diff') {
    console.log(`ALERT: BUYMA件数ズレ: 材料表${result.material.count}件 vs BUYMA公開一覧${result.buymaPublic.count}件。材料表に無い出品中${result.diff.onlyInBuymaCount}件、材料表にあるが公開一覧に無い${result.diff.onlyInMaterialCount}件 (停止済み・審査中・材料表の消し忘れのいずれか)。差分の商品IDは count-diff/results/latest.json`);
  }
  console.log(JSON.stringify({
    status: result.status, material: result.material.count,
    buymaPublic: result.buymaPublic.count,
    onlyInBuyma: result.diff.onlyInBuymaCount,
    onlyInMaterial: result.diff.onlyInMaterialCount,
    pages: result.buymaPublic.totalPages, elapsedSec: result.buymaPublic.elapsedSec,
  }, null, 1));
  process.exit(result.status === 'diff' ? 2 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(3); });
