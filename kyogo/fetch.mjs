// kyogo/fetch.mjs — BUYMA競合調査（品番検索ページの読み取り）新規プログラム
// 旧来の第1層・ichihon・pricecheckとは無関係に新規作成したもの。
//
// 使い方:
//   node fetch.mjs --input skus.csv --output results.csv \
//     --shard-index 0 --shard-count 5 --route gh-0 \
//     --interval-ms 1000 --jitter-ms 500 \
//     --stop-file ./run/STOP --evidence-dir ./run/evidence
//
// 動作:
// - 入力CSV（1列目=品番、ヘッダー行あり/なし両対応）を読み、
//   行番号 % shard-count == shard-index の行だけを処理する（ラウンドロビン分割）。
// - 品番検索ページ（公開ページ・ログインなし）を取得し、最安値と他店数を抽出する。
// - 結果は1件ごとに即座にCSVへ追記する（途中で止まっても処理済み分は残る）。
// - 403 / 429 / ボット確認ページを検知したら、そのシャードは即停止し、
//   応答のステータス・ヘッダー・本文先頭を証跡ファイルに残し、停止マーカーを置く。
// - 各リクエスト前に停止マーカー（--stop-file）と、任意の停止URL（--stop-url）を
//   確認し、立っていれば自シャードも停止する。
// 終了コード: 0=正常終了 / 2=停止シグナルで終了 / 3=入力・設定エラー

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else { out[a.slice(2)] = argv[i + 1]; i++; }
    }
  }
  return out;
}

const args = parseArgs(process.argv);
const cfg = {
  input: args.input,
  output: args.output || 'results.csv',
  shardIndex: Number(args['shard-index'] ?? 0),
  shardCount: Number(args['shard-count'] ?? 1),
  route: args.route || `shard-${args['shard-index'] ?? 0}`,
  intervalMs: Number(args['interval-ms'] ?? 1000),
  jitterMs: Number(args['jitter-ms'] ?? 500),
  timeoutMs: Number(args['timeout-ms'] ?? 20000),
  urlTemplate: args['url-template'] || process.env.KYOGO_URL_TEMPLATE || 'https://www.buyma.com/r/{sku}',
  stopFile: args['stop-file'] || '',
  stopUrl: args['stop-url'] || process.env.KYOGO_STOP_URL || '',
  evidenceDir: args['evidence-dir'] || '',
  userAgent: args['user-agent'] || 'Mozilla/5.0 (compatible; KyogoFetcher/1.0)',
};

if (!cfg.input) { console.error('ERROR: --input is required'); process.exit(3); }
if (!(cfg.shardCount >= 1) || !(cfg.shardIndex >= 0 && cfg.shardIndex < cfg.shardCount)) {
  console.error('ERROR: invalid shard settings'); process.exit(3);
}

// --- 簡易CSVパーサ（クォート対応） ---
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 0 && r.join('').trim() !== '');
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ボット確認ページの目印
const BOT_MARKERS = [
  /captcha/i, /recaptcha/i, /hcaptcha/i, /just a moment/i,
  /cf-challenge/i, /are you a robot/i, /ロボット/, /ボット確認/, /本人確認のため/,
  /アクセスが集中/,
];

function extract(html) {
  // 他店数: /item/<数字>/ へのリンクの distinct 件数
  const items = new Set();
  for (const m of html.matchAll(/\/item\/(\d{5,})\//g)) items.add(m[1]);
  // 価格: ¥12,345 / 12,345円 形式を全部拾い、妥当な範囲の最小値を最安とする
  const prices = [];
  for (const m of html.matchAll(/[¥￥]\s*([\d,]{3,})/g)) prices.push(Number(m[1].replace(/,/g, '')));
  for (const m of html.matchAll(/([\d,]{3,})\s*円/g)) prices.push(Number(m[1].replace(/,/g, '')));
  const valid = prices.filter(p => Number.isFinite(p) && p >= 100 && p <= 100_000_000);
  return {
    minPrice: valid.length ? Math.min(...valid) : '',
    shopCount: items.size,
  };
}

function stopFileActive() {
  return cfg.stopFile && existsSync(cfg.stopFile);
}

async function stopUrlActive() {
  if (!cfg.stopUrl) return false;
  try {
    const res = await fetch(cfg.stopUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    const body = await res.text();
    return body.includes('STOP');
  } catch { return false; }
}

function writeEvidence(kind, info) {
  if (!cfg.evidenceDir) return '';
  mkdirSync(cfg.evidenceDir, { recursive: true });
  const name = `evidence-${kind}-${cfg.route}-${Date.now()}.json`;
  const path = join(cfg.evidenceDir, name);
  writeFileSync(path, JSON.stringify(info, null, 2));
  return path;
}

function raiseStopMarker(reason, detail) {
  if (!cfg.stopFile) return;
  mkdirSync(dirname(cfg.stopFile), { recursive: true });
  writeFileSync(cfg.stopFile, JSON.stringify({ reason, route: cfg.route, at: new Date().toISOString(), ...detail }) + '\n');
}

async function main() {
  const text = readFileSync(cfg.input, 'utf8');
  const rows = parseCsv(text);
  // ヘッダー行（1列目が sku / 品番 など英字・日本語ラベル）の検出
  let start = 0;
  if (rows.length && /^(sku|品番|item)/i.test(rows[0][0].trim())) start = 1;
  const allSkus = rows.slice(start).map(r => r[0].trim()).filter(Boolean);
  const mine = allSkus.filter((_, i) => i % cfg.shardCount === cfg.shardIndex);

  mkdirSync(dirname(cfg.output) || '.', { recursive: true });
  if (!existsSync(cfg.output)) {
    writeFileSync(cfg.output, 'sku,min_price,shop_count,checked_at,route,status,note\n');
  }

  console.log(`[kyogo] route=${cfg.route} shard=${cfg.shardIndex}/${cfg.shardCount} assigned=${mine.length} total=${allSkus.length}`);
  let done = 0, stopped = null;

  for (const sku of mine) {
    // 停止マーカー確認（他シャード発の停止もここで拾う）
    if (stopFileActive()) { stopped = 'stop-file'; break; }
    if (await stopUrlActive()) { stopped = 'stop-url'; break; }

    const url = cfg.urlTemplate.replace('{sku}', encodeURIComponent(sku));
    const checkedAt = new Date().toISOString();
    let status = '', note = '', minPrice = '', shopCount = '';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
      const res = await fetch(url, {
        headers: { 'User-Agent': cfg.userAgent, 'Accept': 'text/html,application/xhtml+xml' },
        redirect: 'follow',
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const body = await res.text();
      status = String(res.status);

      const botHit = BOT_MARKERS.find(re => re.test(body));
      if (res.status === 403 || res.status === 429 || botHit) {
        const kind = res.status === 403 || res.status === 429 ? `http-${res.status}` : 'bot-check';
        const headers = {};
        res.headers.forEach((v, k) => { headers[k] = v; });
        const evPath = writeEvidence(kind, {
          kind, sku, url, route: cfg.route, status: res.status,
          headers, bodyHead: body.slice(0, 2000), at: checkedAt,
          marker: botHit ? String(botHit) : '',
        });
        raiseStopMarker(kind, { sku, status: res.status, evidence: evPath });
        note = `STOP:${kind}`;
        appendFileSync(cfg.output, [sku, '', '', checkedAt, cfg.route, status, note].map(csvCell).join(',') + '\n');
        stopped = kind;
        console.log(`[kyogo] STOP ${kind} sku=${sku} status=${res.status} evidence=${evPath}`);
        break;
      }

      const ex = extract(body);
      minPrice = ex.minPrice; shopCount = ex.shopCount;
      note = 'ok';
    } catch (e) {
      status = 'ERR';
      note = `error:${e.name || 'fetch'}`;
    }
    appendFileSync(cfg.output, [sku, minPrice, shopCount, checkedAt, cfg.route, status, note].map(csvCell).join(',') + '\n');
    done++;

    if (done < mine.length) {
      const wait = cfg.intervalMs + Math.floor(Math.random() * Math.max(0, cfg.jitterMs));
      if (wait > 0) await sleep(wait);
    }
  }

  console.log(`[kyogo] route=${cfg.route} done=${done} stopped=${stopped || 'no'}`);
  process.exit(stopped ? 2 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(3); });
