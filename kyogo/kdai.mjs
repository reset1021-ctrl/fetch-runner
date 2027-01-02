// 懸賞台帳の「状態」と「メモ」だけを書く（陽貴さん 2027-01-02 17:18「はい」）。一覧はドライブの非公開の表（行,住所,状態,メモ）から読む。記録には行番号と結果だけ出す
// 行の住所が一覧と違えば、その回は1行も書かない（並べ替えで別の行に書くのを防ぐ）。メモは今ある文の後ろに足す。消さない。MODE=tameshi は調べるだけ
import { google } from 'googleapis';
import { readCsv } from './csv.mjs';
const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets'] });
const V = google.sheets({ version: 'v4', auth }).spreadsheets.values, D = google.drive({ version: 'v3', auth }), ID = process.env.DAICHO, TAB = '候補', ire = process.env.MODE === 'ire';
const end = (m, c = 1) => { console.log(m); process.exit(c); }, OK = { 候補: ['応募済み', '見送り', '不明', '候補'], 不明: ['応募済み', '不明'], 応募済み: ['応募済み'] };
const [h, ...R] = readCsv(String((await D.files.get({ fileId: process.env.FILE, alt: 'media' }, { responseType: 'text' })).data));
if (h.join() !== '行,住所,状態,メモ' || !R.length || R.length > 200) end('止めた：一覧の形が違う');
const head = (await V.get({ spreadsheetId: ID, range: `'${TAB}'!A1:I1` })).data.values?.[0] || []; if (head[6] !== '状態' || head[7] !== 'URL' || head[8] !== 'メモ') end('止めた：台帳の見出しが違う');
const g = (await V.batchGet({ spreadsheetId: ID, ranges: R.map(r => `'${TAB}'!A${r[0]}:I${r[0]}`) })).data.valueRanges.map(x => x.values?.[0] || []), data = []; let ng = 0;
if (new Set(R.map(r => r[0])).size !== R.length) end('止めた：同じ行が2つ');
R.forEach((r, i) => { const c = g[i], w = []; if (String(c[7] || '').trim() !== r[1].trim()) w.push('住所が違う'); if (!(OK[c[6]] || []).includes(r[2])) w.push(`状態が変えられない（今：${c[6]}）`); const memo = String(c[8] || ''), sumi = memo.includes(r[3]);
  if (w.length) { ng++; console.log('止めた行', r[0], w.join('／')); return; } console.log('行', r[0], c[6], '→', r[2], sumi ? 'メモは記入済み' : 'メモを足す');
  if (c[6] !== r[2]) data.push({ range: `'${TAB}'!G${r[0]}`, values: [[r[2]]] }); if (!sumi) data.push({ range: `'${TAB}'!I${r[0]}`, values: [[memo + (memo ? '／' : '') + r[3]]] }); });
if (ng) end('1行も書いていない'); if (!ire) end('試し：全部合格。書いていない', 0); if (!data.length) end('書く物が無い', 0);
await V.batchUpdate({ spreadsheetId: ID, requestBody: { valueInputOption: 'RAW', data } });
const b = (await V.batchGet({ spreadsheetId: ID, ranges: R.map(r => `'${TAB}'!A${r[0]}:I${r[0]}`) })).data.valueRanges.map(x => x.values?.[0] || []), bad = R.filter((r, i) => b[i][6] !== r[2] || !String(b[i][8]).includes(r[3]) || !String(b[i][8]).startsWith(String(g[i][8] || ''))).length;
end(`書いた ${R.length}行 読み直して違う ${bad}`, bad ? 1 : 0);
