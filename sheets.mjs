// Googleシートへの書き込み（公式の googleapis を使う標準の形）。
// 認証は google-github-actions/auth が用意する「既定の認証」を使う（鍵の中身はここに書かない）。
import { google } from 'googleapis';
// 表の読み書きが1分の上限（429）に当たったら、15秒以上あけて最大5回やり直す（12/16 8:15 に出品の回がこれで止まった）。429は受け付けられていないので、書き込みをやり直しても二重にならない。5xxと返事なしの書き込みは二重になりうるので、やり直さない
google.options({ retry: true, retryConfig: { retry: 5, retryDelay: 15000, httpMethodsToRetry: ['GET', 'PUT', 'POST'], statusCodesToRetry: [[429, 429]], noResponseRetries: 0 } });
const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const api = google.sheets({ version: 'v4', auth });

export async function ensureTab(id, title, header) {
  const meta = await api.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties.title' });
  if (!meta.data.sheets.some(s => s.properties.title === title)) {
    await api.spreadsheets.batchUpdate({ spreadsheetId: id, requestBody: { requests: [{ addSheet: { properties: { title } } }] } });
    if (header) await api.spreadsheets.values.update({ spreadsheetId: id, range: `'${title}'!A1`, valueInputOption: 'RAW', requestBody: { values: [header] } });
  }
}
// 表をまるごと書き換える（見出し＋行）。大きい表は分けて書く
export async function replaceAll(id, title, header, rows) {
  await ensureTab(id, title);
  await api.spreadsheets.values.clear({ spreadsheetId: id, range: `'${title}'` });
  const all = [header, ...rows];
  // 表の大きさを行数・列数に合わせる（足りないと書けない）
  const meta = await api.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties' });
  const sheetId = meta.data.sheets.find(s => s.properties.title === title).properties.sheetId;
  await api.spreadsheets.batchUpdate({ spreadsheetId: id, requestBody: { requests: [{ updateSheetProperties: {
    properties: { sheetId, gridProperties: { rowCount: all.length + 1, columnCount: header.length, frozenRowCount: 1 } },
    fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } }] } });
  for (let i = 0; i < all.length; i += 20000)
    await api.spreadsheets.values.update({ spreadsheetId: id, range: `'${title}'!A${i + 1}`, valueInputOption: 'RAW', requestBody: { values: all.slice(i, i + 20000) } });
}
export async function append(id, title, header, rows) {
  if (!rows.length) return;
  await ensureTab(id, title, header);
  const width = Math.max(header ? header.length : 0, ...rows.map(r => r.length));
  const meta = await api.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties' });
  const sh = meta.data.sheets.find(x => x.properties.title === title);
  if (sh && (sh.properties.gridProperties.columnCount || 0) < width) {
    await api.spreadsheets.batchUpdate({ spreadsheetId: id, requestBody: { requests: [{ updateSheetProperties: {
      properties: { sheetId: sh.properties.sheetId, gridProperties: { columnCount: width } },
      fields: 'gridProperties.columnCount' } }] } });
    if (header) await api.spreadsheets.values.update({ spreadsheetId: id, range: `'${title}'!A1`, valueInputOption: 'RAW', requestBody: { values: [header] } });
  }
  await api.spreadsheets.values.append({ spreadsheetId: id, range: `'${title}'!A1`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: rows } });
}
export async function readCol(id, title, header) {
  await ensureTab(id, title, header);   // 無ければ見出しだけの表を作る
  const r = await api.spreadsheets.values.get({ spreadsheetId: id, range: `'${title}'!A2:A` });
  return (r.data.values || []).flat().map(String).filter(Boolean);
}
// 台帳用：clear せずに、見出し＋行を同じ場所へ上書きする。replaceAll と違い、途中で落ちても
// 「消えたまま」の瞬間が無い（行の並びは呼び側が安定させ、増えた分は末尾に付く）。
// 行数が減る用途には使わないこと（古い末尾行が残る）。台帳は増えるだけなのでこれで足りる
export async function writeInPlace(id, title, header, rows) {
  await ensureTab(id, title);
  const all = [header, ...rows];
  const meta = await api.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties' });
  const p = meta.data.sheets.find(s => s.properties.title === title).properties;
  if ((p.gridProperties.rowCount || 0) < all.length + 1 || (p.gridProperties.columnCount || 0) < header.length)
    await api.spreadsheets.batchUpdate({ spreadsheetId: id, requestBody: { requests: [{ updateSheetProperties: {
      properties: { sheetId: p.sheetId, gridProperties: { rowCount: Math.max(all.length + 1, p.gridProperties.rowCount || 0), columnCount: Math.max(header.length, p.gridProperties.columnCount || 0), frozenRowCount: 1 } },
      fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } }] } });
  for (let i = 0; i < all.length; i += 10000)
    await api.spreadsheets.values.update({ spreadsheetId: id, range: `'${title}'!A${i + 1}`, valueInputOption: 'RAW', requestBody: { values: all.slice(i, i + 10000) } });
}
export async function readRange(id, range) {
  try { const r = await api.spreadsheets.values.get({ spreadsheetId: id, range }); return r.data.values || []; } catch { return []; }
}
