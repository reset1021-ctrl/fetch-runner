// kyogo/merge.mjs — シャード別結果CSVを1つに統合する
// 使い方: node merge.mjs --dir ./results --out merged.csv
// - dir 内の results*.csv / *-results.csv を全部読む
// - 同じ品番が複数あれば checked_at が最新の行を残す
// - 品番順にソートして書き出す。あわせて件数サマリを標準出力へ出す。

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
    else if (c !== '\r') field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 0 && r.join('').trim() !== '');
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const args = parseArgs(process.argv);
const dir = args.dir || '.';
const out = args.out || 'merged.csv';

const files = readdirSync(dir).filter(f => /results.*\.csv$/i.test(f) && f !== out.split('/').pop());
if (files.length === 0) { console.error(`no result csv files in ${dir}`); process.exit(3); }

const bySku = new Map();
let totalRows = 0, stopRows = 0;
for (const f of files) {
  const rows = parseCsv(readFileSync(join(dir, f), 'utf8'));
  for (const r of rows.slice(1)) {
    if (r.length < 7) continue;
    totalRows++;
    const [sku, minPrice, shopCount, checkedAt, route, status, note] = r;
    if (String(note).startsWith('STOP:')) stopRows++;
    const prev = bySku.get(sku);
    if (!prev || String(checkedAt) > String(prev[3])) bySku.set(sku, r);
  }
}

const merged = [...bySku.values()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
const lines = ['sku,min_price,shop_count,checked_at,route,status,note'];
for (const r of merged) lines.push(r.map(csvCell).join(','));
writeFileSync(out, lines.join('\n') + '\n');

console.log(JSON.stringify({
  files: files.length, inputRows: totalRows, uniqueSkus: merged.length,
  stopRows, out,
}, null, 2));
