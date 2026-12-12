// 表のマスを書き換える（12/12）。中身はドライブのJSONファイルに置き、リポジトリやログには書かない。
// ファイルの形：{"sheet":"<表のID>","edits":[{"range":"'タブ名'!H34","values":[[33000]]}, ...]}
// 書く前の値を「書き換えの記録」タブに残す（元に戻せるように）。
import { google } from 'googleapis';
const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive.readonly'] });
export async function patch(fileId, say) {
  const drive = google.drive({ version: 'v3', auth });
  const sheets = google.sheets({ version: 'v4', auth });
  const r = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'text' });
  const spec = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  const id = spec.sheet, log = [];
  const t = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  for (const c of spec.checks || []) {  // 書く前に、場所が合っているかを確かめる。違えば何も書かずに止める
    const v = JSON.stringify((await sheets.spreadsheets.values.get({ spreadsheetId: id, range: c.range })).data.values || []);
    if (!v.includes(c.contains)) throw new Error('場所の確認が合わない: ' + c.range);
  }
  for (const e of spec.edits) {
    const before = (await sheets.spreadsheets.values.get({ spreadsheetId: id, range: e.range })).data.values || [];
    await sheets.spreadsheets.values.update({ spreadsheetId: id, range: e.range, valueInputOption: e.raw ? 'RAW' : 'USER_ENTERED', requestBody: { values: e.values } });
    log.push([t, e.range, JSON.stringify(before), JSON.stringify(e.values), e.why || '']);
  }
  for (const a of spec.appends || []) { await sheets.spreadsheets.values.append({ spreadsheetId: id, range: a.range, valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS', requestBody: { values: a.values } }); log.push([t, a.range + '（行を足した）', '', JSON.stringify(a.values), a.why || '']); }
  const meta = await sheets.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties.title' });
  if (!meta.data.sheets.some(s => s.properties.title === '書き換えの記録'))
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: id, requestBody: { requests: [{ addSheet: { properties: { title: '書き換えの記録' } } }] } });
  await sheets.spreadsheets.values.append({ spreadsheetId: id, range: "'書き換えの記録'!A1", valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [['時刻', '場所', '前の値', '新しい値', '理由'], ...log] } });
  say(`表の書き換え：${log.length}か所（前の値は「書き換えの記録」タブ）`);
}
