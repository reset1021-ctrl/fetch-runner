// 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）のテスト（2026-12-21 再発防止）
// 同じフォルダで `node test-no-fetch.mjs` で実行する。
//
// 試し実行（テスト・集計の試し実行・動作確認）では必ず PRESENCE_NO_FETCH=1 を入れる。
// 背景：集計の試し実行でコピー側フォルダから実 BUYMA 取得が約2分走り、並行する確かめ直しと
// 合わせて毎秒1件の上限を超えた恐れがあった。このテスト自体も、外へ出る経路は
// 「fetch を数えるだけの差し替え」に置き換えてから各入口を試す形にしてある。
//
// 確かめること：
// A. 共通部品 no-fetch.mjs：スイッチONで取得が0回（印が返る／例外になる）、OFFでは元の取得がそのまま呼ばれる
// B. kakunin.mjs の公開取得（ichihon が使う fetchBuymaPage）がONで外へ出ない
// C. pricecheck-actions.mjs（モック保存）：ONで全件「取得なし」になり状態を書かない
// D. 第2層 presence-check／presence-check-shard／price-check のコピー：
// ONで取得0回・状態不変・集計に「取得なし（試し）」が出る／OFFでは差し替え取得が呼ばれ状態が増える
// E. Python 側：supplier_watch_gh.py がONで巡回前に終わる／supplier_full.http_get がONで取得なしエラー
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync} from 'node:child_process';

let ng = 0;
const check = (name, ok, extra = '') => { console.log((ok? 'ok ': 'NG ') + name + (extra? ' — ' + extra: '')); if (!ok) ng++;};
const FR = path.dirname(new URL(import.meta.url).pathname);
const L2 = '/home/hatch/workspace/buyma-listing-5000/mechanism-2026-12-17/competitor/two-layer-2026-12-18';

// ---------- A. 共通部品（このプロセスではスイッチONで読み込む） ----------
process.env.PRESENCE_NO_FETCH = '1';
let realFetchCalls = 0;
globalThis.fetch = async () => { realFetchCalls++; throw new Error('テスト中に実 fetch が呼ばれた');};
const nf = await import('./no-fetch.mjs');
check('A1 no-fetch: スイッチONを検出する', nf.NO_FETCH === true);
let innerCalls = 0;
const wrapped = nf.guardGet(async () => { innerCalls++; return { st: 200, body: 'x'};});
const wr = await wrapped('https://www.buyma.com/r/XXX/');
check('A2 guardGet: 印 (st=nofetch) が返る', wr.st === 'nofetch' && wr.nofetch === true);
check('A3 guardGet: 中の取得は呼ばれない', innerCalls === 0);
let threw = null;
try { await nf.guardedFetch('https://www.buyma.com/r/XXX/');} catch (e) { threw = e;}
check('A4 guardedFetch: 取得なしの例外になる',!!threw && threw.nofetch === true);
check('A5 実 fetch は0回', realFetchCalls === 0);
check('A6 止めた取得を数えている', nf.noFetchCount() === 2, `count=${nf.noFetchCount()}`);

// ---------- A'. スイッチOFFでは元の取得がそのまま呼ばれる（子プロセス） ----------
const offProbe = path.join(os.tmpdir(), 'nofetch-off-probe.mjs');
fs.writeFileSync(offProbe, `
import { NO_FETCH, guardGet, guardedFetch} from ${JSON.stringify(FR + '/no-fetch.mjs')};
let n = 0; globalThis.fetch = async () => { n++; return { ok: true};};
const g = guardGet(async () => { n++; return { st: 200, body: ''};});
const r = await g('x'); const f = await guardedFetch('y');
console.log(JSON.stringify({ NO_FETCH, st: r.st, calls: n}));
`);
const offOut = execFileSync('node', [offProbe], { env: {...process.env, PRESENCE_NO_FETCH: ''}, encoding: 'utf8'});
const off = JSON.parse(offOut.trim().split('\n').pop());
check('A7 スイッチOFF: NO_FETCH=false で取得がそのまま呼ばれる', off.NO_FETCH === false && off.st === 200 && off.calls === 2, offOut.trim());

// ---------- B. kakunin の公開取得 ----------
const kk = await import('./kakunin.mjs');
const kr = await kk.fetchBuymaPage('https://www.buyma.com/r/XXX/');
check('B1 kakunin.fetchBuymaPage: ONで印が返り実 fetch 0回', kr.st === 'nofetch' && realFetchCalls === 0);

// ---------- C. pricecheck-actions（モック保存） ----------
const mockFile = path.join(os.tmpdir(), 'nofetch-mock.json');
fs.writeFileSync(mockFile, JSON.stringify({ targets: [['SKU1', 'SKU1', '店', 'BRAND', '', ''], ['SKU2', 'SKU2', '店', 'BRAND', '', '']], results: [], stateRows: [], notices: []}));
const cOut = execFileSync('node', [FR + '/pricecheck-actions.mjs'], {
env: {...process.env, PRESENCE_NO_FETCH: '1', SHEET_BACKEND: 'mock', MOCK_FILE: mockFile, SHEET_ID: 'dummy'}, encoding: 'utf8', timeout: 120000});
const mockAfter = JSON.parse(fs.readFileSync(mockFile, 'utf8'));
check('C1 pricecheck-actions: 集計に nofetch が出る', /nofetch/.test(cOut), cOut.trim().split('\n').pop());
check('C2 pricecheck-actions: 結果を書かない', mockAfter.results.length === 0);
check('C3 pricecheck-actions: 状態を書かない', mockAfter.stateRows.length === 0);

// ---------- D. 第2層のコピーで試す（fetch は数えるだけの差し替え） ----------
const stubFile = path.join(os.tmpdir(), 'nofetch-stub.mjs');
fs.writeFileSync(stubFile, `
import fs from 'node:fs';
let n = 0;
globalThis.fetch = async () => { n++;
return new Response('該当する商品はありません', { status: 200, headers: { 'Content-Type': 'text/html'}});};
process.on('exit', () => { try { fs.writeFileSync(process.env.STUB_COUNT_FILE, String(n));} catch {}});
`);
function prepCopy(src, extra = {}) {
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nofetch-l2-'));
let code = fs.readFileSync(src, 'utf8');
code = code.replace(/const DIR = '[^']+';/, `const DIR = '${dir}';`);
const file = path.join(dir, path.basename(src));
fs.writeFileSync(file, code);
for (const [name, content] of Object.entries(extra)) fs.writeFileSync(path.join(dir, name), content);
return { dir, file};
}
function runCopy(file, dir, env) {
const countFile = path.join(dir, 'fetch-count.txt');
const out = execFileSync('node', ['--import', stubFile, file], {
cwd: dir, encoding: 'utf8', timeout: 300000,
env: {...process.env, STUB_COUNT_FILE: countFile,...env}});
const calls = fs.existsSync(countFile)? Number(fs.readFileSync(countFile, 'utf8')): -1;
return { out, calls};
}
const QUEUE_HEAD = 'rank,segment,shop,sku,brand,name,profit,price,cost,url,gen_score,kind2,brand_pop,discount\n';
const QUEUE_ROWS = '1,1,TESTSHOP,AAA111,BRANDX,テスト商品,100,10000,9000,,1,,,\n1,1,TESTSHOP,BBB222,BRANDX,テスト商品2,100,20000,18000,,1,,,\n1,1,TESTSHOP,CCC333,BRANDX,テスト商品3,100,30000,27000,,1,,,\n';
const STATE1 = JSON.stringify({ sku: 'AAA111', shop: 'TESTSHOP', brand: 'BRANDX', category: '他店なし', rivalCnt: 0, rivalMin: null, checkedAt: new Date().toISOString()}) + '\n';

for (const [label, src, stateName, summaryName, env0] of [
['presence-check', L2 + '/presence-check.mjs', 'presence-state.jsonl', 'summary-final.json', {}],
['presence-check-shard', L2 + '/presence-check-shard.mjs', 'presence-state.jsonl', 'summary-final_test.json', { PRESENCE_TAG: '_test'}],
]) {
const { dir, file} = prepCopy(src, { 'queue-all.csv': QUEUE_HEAD + QUEUE_ROWS, 'presence-state.jsonl': STATE1});
const on = runCopy(file, dir, {...env0, PRESENCE_NO_FETCH: '1'});
const stateAfterOn = fs.readFileSync(path.join(dir, stateName), 'utf8');
const summary = JSON.parse(fs.readFileSync(path.join(dir, summaryName), 'utf8'));
check(`D ${label}: ONで取得0回`, on.calls === 0, `calls=${on.calls}`);
check(`D ${label}: ONで状態が増えない`, stateAfterOn === STATE1);
check(`D ${label}: 集計に「取得なし（試し）」=2`, summary['取得なし（試し）'] === 2, JSON.stringify(summary));
const offRun = runCopy(file, dir, {...env0, PRESENCE_NO_FETCH: ''});
const stateAfterOff = fs.readFileSync(path.join(dir, stateName), 'utf8');
check(`D ${label}: OFFでは取得が呼ばれ状態が増える`, offRun.calls > 0 && stateAfterOff.length > STATE1.length, `calls=${offRun.calls}`);
}
// price-check
{
const { dir, file} = prepCopy(L2 + '/price-check.mjs', {
'price-queue.csv': 'sku,shop,brand,name,source\nAAA-111,TESTSHOP,BRANDX,テスト商品,出品中\nBBB-222,TESTSHOP,BRANDX,テスト商品2,出品中\n',
'price-pace.json': JSON.stringify({ lastStopDate: null, consecutiveStopDays: 1, halted: false})});
const paceBefore = fs.readFileSync(path.join(dir, 'price-pace.json'), 'utf8');
const on = runCopy(file, dir, { PRESENCE_NO_FETCH: '1', PRICE_PACE_MS: '10'});
check('D price-check: ONで取得0回', on.calls === 0, `calls=${on.calls}`);
check('D price-check: ONで状態ファイルができない',!fs.existsSync(path.join(dir, 'price-state.jsonl')));
check('D price-check: ONで速度の記録が変わらない', fs.readFileSync(path.join(dir, 'price-pace.json'), 'utf8') === paceBefore);
check('D price-check: 集計に「取得なし（試し）」=2', /"取得なし（試し）":\s*2/.test(on.out), on.out.trim().split('\n').pop());
const offRun = runCopy(file, dir, { PRESENCE_NO_FETCH: '', PRICE_PACE_MS: '10'});
const paceAfter = JSON.parse(fs.readFileSync(path.join(dir, 'price-pace.json'), 'utf8'));
check('D price-check: OFFでは取得が呼ばれ状態が増え、完走で連続停止が0に戻る',
offRun.calls > 0 && fs.existsSync(path.join(dir, 'price-state.jsonl')) && paceAfter.consecutiveStopDays === 0, `calls=${offRun.calls}`);
}

// ---------- E. Python 側 ----------
const e1 = execFileSync('python3', [FR + '/supplier-watch/supplier_watch_gh.py', '--shop', 'ALL'], {
env: {...process.env, PRESENCE_NO_FETCH: '1'}, encoding: 'utf8', timeout: 60000});
check('E1 supplier_watch_gh: ONで巡回前に終わる', /取得なし（試し）/.test(e1), e1.trim());
const probePy = path.join(os.tmpdir(), 'nofetch-probe.py');
fs.writeFileSync(probePy, [
  'import os, sys',
  `sys.path.insert(0, ${JSON.stringify(FR + '/supplier-full')})`,
  "os.environ['PRESENCE_NO_FETCH'] = '1'",
  'import supplier_full',
  'try:',
  "    supplier_full.http_get('https://example.com/')",
  "    print('NO-RAISE')",
  'except supplier_full.FetchError as e:',
  "    print('FetchError:', e)",
  ''].join('\n'));
let e2 = '';
try { e2 = execFileSync('python3', [probePy], { encoding: 'utf8', timeout: 60000 }); } catch (e) { e2 = String(e.stdout || '') + String(e.stderr || ''); }
check('E2 supplier_full.http_get: ONで取得なしエラー', /FetchError: 取得なし（試し）/.test(e2), e2.trim().split('\n').pop());

const probePy2 = path.join(os.tmpdir(), 'nofetch-probe2.py');
fs.writeFileSync(probePy2, [
  'import os, sys',
  `sys.path.insert(0, ${JSON.stringify(FR + '/supplier-watch/vendor')})`,
  "os.environ['PRESENCE_NO_FETCH'] = '1'",
  'import supplier_check',
  'try:',
  "    supplier_check.fetch('https://example.com/')",
  "    print('NO-RAISE')",
  'except RuntimeError as e:',
  "    print('RuntimeError:', e)",
  ''].join('\n'));
let e3 = '';
try { e3 = execFileSync('python3', [probePy2], { encoding: 'utf8', timeout: 60000 }); } catch (e) { e3 = String(e.stdout || '') + String(e.stderr || ''); }
check('E3 vendor supplier_check.fetch: ONで取得なしエラー', /RuntimeError: 取得なし（試し）/.test(e3), e3.trim().split('\n').pop());

console.log(ng? `\n${ng}件 NG`: '\n全部 ok');
process.exit(ng? 1: 0);
