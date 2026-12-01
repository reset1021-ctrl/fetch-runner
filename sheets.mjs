// Googleシートへの書き込み（公式の googleapis を使う標準の形）。
// 認証は google-github-actions/auth が用意する「既定の認証」を使う（鍵の中身はここに書かない）。
import { google } from 'googleapis';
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
  await api.spreadsheets.values.append({ spreadsheetId: id, range: `'${title}'!A1`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: rows } });
}
export async function readCol(id, title, header) {
  await ensureTab(id, title, header);   // 無ければ見出しだけの表を作る
  const r = await api.spreadsheets.values.get({ spreadsheetId: id, range: `'${title}'!A2:A` });
  return (r.data.values || []).flat().map(String).filter(Boolean);
}
export async function readRange(id, range) {
  try { const r = await api.spreadsheets.values.get({ spreadsheetId: id, range }); return r.data.values || []; } catch { return []; }
}
