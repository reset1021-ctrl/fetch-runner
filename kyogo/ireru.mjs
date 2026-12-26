// 入口_新規の最後の行の下へ、24列の行を足す。中身は起動の入力（gzip+base64）で受け取り、記録にも公開の場所にも残さない（2026-12-26 Claude・陽貴さんの指示）
import { google } from 'googleapis'; import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
const ID = '1gSiisZcnMgYoj0CJ-3Z7NJt70hfFq1kvnXDxGwRtO4s', T = '入口_新規', i = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).inputs, api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const rows = JSON.parse(gunzipSync(Buffer.from(i.data, 'base64'))), yomu = async r => (await api.spreadsheets.values.get({ spreadsheetId: ID, range: `'${T}'!${r}` })).data.values || [];
const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
if (rows.length !== Number(i.kensu) || rows.some(r => r.length !== 24)) throw new Error('件数か列の数が合わない');
const before = await yomu('A1:X'), last = before.length, have = new Set(before.map(r => N(r[0]))), dup = rows.filter(r => have.has(N(r[0]))); if (dup.length) throw new Error(`同じ管理番号が ${dup.length}件もうある`);
if (before[0].length < 23 || before[0][0] !== '管理番号') throw new Error('見出しが違う');
console.log(`今の最後の行 ${last}・足す ${rows.length}件・行 ${last + 1}〜${last + rows.length}`);
if (i.mode === 'yes') {
  const m = (await api.spreadsheets.get({ spreadsheetId: ID, fields: 'sheets.properties' })).data.sheets.find(s => s.properties.title === T).properties, need = last + rows.length;
  if (m.gridProperties.rowCount < need) await api.spreadsheets.batchUpdate({ spreadsheetId: ID, requestBody: { requests: [{ appendDimension: { sheetId: m.sheetId, dimension: 'ROWS', length: need - m.gridProperties.rowCount } }] } });
  await api.spreadsheets.values.update({ spreadsheetId: ID, range: `'${T}'!A${last + 1}:X${need}`, valueInputOption: 'RAW', requestBody: { values: rows } });
  const a = await yomu(`A${last + 1}:X${need}`); let ok = 0; rows.forEach((r, k) => { if (N(a[k]?.[0]) === N(r[0]) && a[k]?.[22] === r[22] && String(a[k]?.[13]) === String(r[13])) ok++; }); console.log(`読み戻して合った ${ok}件／${rows.length}件`); if (ok !== rows.length) process.exitCode = 1;
}
