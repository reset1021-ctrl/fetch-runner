// kyogo/dryrun.mjs — BUYMAには触らないドライラン
// ローカルのテスト用HTTPサーバーを立て、fetch.mjs を複数シャード並行で走らせて
// ①シャード分割（重複なし） ②価格・他店数の抽出 ③403での即停止と証跡
// ④停止マーカーによる他シャードの停止 ⑤merge.mjs による統合 を検証する。
//
// 使い方: node dryrun.mjs [--shards 5] [--count 25]
// 終了コード: 0=全検証合格 / 1=検証失敗

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SHARDS = Number(process.argv[process.argv.indexOf('--shards') + 1]) || 5;
const COUNT = Number(process.argv[process.argv.indexOf('--count') + 1]) || 25;
const work = join(here, 'dryrun-work');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'evidence'), { recursive: true });

// --- テスト用サーバー ---
const STOP_SKU = 'STOP403';
function priceFor(idx) { return 10000 + ((idx * 137) % 5000); }
const server = createServer((req, res) => {
  const m = decodeURIComponent(req.url).match(/^\/r\/(.+)$/);
  if (!m) { res.writeHead(404); res.end('not found'); return; }
  const sku = m[1];
  if (sku === STOP_SKU) {
    res.writeHead(403, { 'Content-Type': 'text/html', 'X-DryRun': 'stop-test' });
    res.end('<html><body>Forbidden (dry-run stop test)</body></html>');
    return;
  }
  const idx = Number(sku.replace(/\D/g, '')) || 1;
  const base = priceFor(idx);
  const html = `<html><body>
    <a href="/item/${70000000 + idx * 3}/">a</a>
    <a href="/item/${70000001 + idx * 3}/">b</a>
    <a href="/item/${70000002 + idx * 3}/">c</a>
    <div class="price">¥${(base + 500).toLocaleString('en-US')}</div>
    <div class="price">¥${base.toLocaleString('en-US')}</div>
    <div class="price">¥${(base + 250).toLocaleString('en-US')}</div>
  </body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

// --- 入力CSV: COUNT件、途中に403を返す品番を1件混ぜる ---
const skus = [];
for (let i = 1; i <= COUNT; i++) skus.push(`SKU-DRY-${String(i).padStart(3, '0')}`);
skus[Math.floor(COUNT / 2)] = STOP_SKU; // 中央の1件が403を返す
const inputCsv = join(work, 'skus.csv');
const { writeFileSync } = await import('node:fs');
writeFileSync(inputCsv, 'sku\n' + skus.join('\n') + '\n');

const stopFile = join(work, 'STOP');
const urlTemplate = `http://127.0.0.1:${port}/r/{sku}`;

// --- シャード並行実行 ---
function runShard(idx) {
  return new Promise(resolve => {
    const out = join(work, `results-${idx}.csv`);
    const child = spawn(process.execPath, [
      join(here, 'fetch.mjs'),
      '--input', inputCsv, '--output', out,
      '--shard-index', String(idx), '--shard-count', String(SHARDS),
      '--route', `local-${idx}`,
      '--interval-ms', '300', '--jitter-ms', '100',
      '--stop-file', stopFile, '--evidence-dir', join(work, 'evidence'),
      '--url-template', urlTemplate,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });
    child.on('close', code => resolve({ idx, code, log, out }));
  });
}

const shardResults = await Promise.all(
  Array.from({ length: SHARDS }, (_, i) => runShard(i)),
);
server.close();

// --- 統合 ---
const merge = spawn(process.execPath, [join(here, 'merge.mjs'), '--dir', work, '--out', join(work, 'merged.csv')], { stdio: ['ignore', 'pipe', 'pipe'] });
let mergeLog = '';
merge.stdout.on('data', d => { mergeLog += d; });
merge.stderr.on('data', d => { mergeLog += d; });
const mergeCode = await new Promise(r => merge.on('close', r));

// --- 検証 ---
const checks = [];
const allRows = [];
for (const s of shardResults) {
  if (!existsSync(s.out)) continue;
  const lines = readFileSync(s.out, 'utf8').trim().split('\n').slice(1).filter(Boolean);
  for (const line of lines) allRows.push(line.split(','));
}
const seenSkus = allRows.map(r => r[0]);
checks.push({ name: '重複なし（各品番は1シャードだけが処理）', ok: new Set(seenSkus).size === seenSkus.length, detail: `rows=${seenSkus.length} unique=${new Set(seenSkus).size}` });
checks.push({ name: '全件処理はされていない（停止が効いた）', ok: seenSkus.length < COUNT, detail: `processed=${seenSkus.length}/${COUNT}` });
checks.push({ name: '停止マーカーが置かれた', ok: existsSync(stopFile), detail: stopFile });
const evFiles = readdirSync(join(work, 'evidence')).filter(f => f.endsWith('.json'));
let evOk = false;
for (const f of evFiles) {
  const ev = JSON.parse(readFileSync(join(work, 'evidence', f), 'utf8'));
  if (ev.status === 403 && ev.bodyHead && ev.headers) evOk = true;
}
checks.push({ name: '403の証跡ファイル（status/headers/body先頭）あり', ok: evOk, detail: evFiles.join(';') });
checks.push({ name: '停止したシャードがある（終了コード2）', ok: shardResults.some(s => s.code === 2), detail: shardResults.map(s => `${s.idx}:${s.code}`).join(' ') });
const row001 = allRows.find(r => r[0] === 'SKU-DRY-001');
checks.push({
  name: '抽出の正確さ（SKU-DRY-001: 最安=10000+137, 他店数=3）',
  ok: !!row001 && Number(row001[1]) === priceFor(1) && Number(row001[2]) === 3,
  detail: row001 ? row001.join(',') : 'row not found (停止で未到達の場合は不可ではないが本条件では到達前提)',
});
const mergedExists = existsSync(join(work, 'merged.csv'));
let mergedCount = 0;
if (mergedExists) mergedCount = readFileSync(join(work, 'merged.csv'), 'utf8').trim().split('\n').length - 1;
checks.push({ name: '統合CSVができた（merge終了コード0）', ok: mergeCode === 0 && mergedExists && mergedCount === new Set(seenSkus).size, detail: `mergedRows=${mergedCount}` });

const allOk = checks.every(c => c.ok);
console.log(JSON.stringify({
  dryrun: allOk ? 'PASS' : 'FAIL',
  shards: SHARDS, inputSkus: COUNT, processedRows: seenSkus.length,
  shardExitCodes: shardResults.map(s => s.code),
  checks,
}, null, 2));
process.exit(allOk ? 0 : 1);
