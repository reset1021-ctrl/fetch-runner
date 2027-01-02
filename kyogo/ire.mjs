// 入口_新規の末尾へ、確認済みの行を入れる（陽貴さん 2027-01-02 16:13「はい」）。一覧はドライブの非公開の表から読み、記録には件数・行番号・止めた理由だけ出す（品番・値段・住所は出さない）
// MODE=tameshi は調べるだけ、MODE=ire は書く。1件でもおかしければ、その回は1行も書かない。今ある行は書き換えない・消さない
import { google } from 'googleapis';
import { readCsv } from './csv.mjs';
import { FORBIDDEN_SHOPS } from '../send-queue.mjs';
const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets'] });
const S = google.sheets({ version: 'v4', auth }).spreadsheets, D = google.drive({ version: 'v3', auth });
const ID = process.env.ENTRY, TAB = '入口_新規', N = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), ire = process.env.MODE === 'ire', now = Date.now();
const HEAD = ['管理番号', '店', '品番', 'ブランド', '商品名', '仕入URL', '仕入価格', '通貨', '送料', '関税見込み', '為替', '原価', 'BUYMA最安', '予定価格', '利益', '判定', '判定理由', '追加日時'];
const NUM = new Set([6, 8, 9, 10, 11, 12, 13, 14]), DAY = [17, 20, 21];
const jst = s => { const m = String(s).match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 9, +m[5]) : NaN; };
const serial = ms => (ms + 9 * 36e5) / 864e5 + 25569;
const end = (m, c = 1) => { console.log(m); process.exit(c); };
const [h, ...R] = readCsv(String((await D.files.get({ fileId: process.env.FILE, alt: 'media' }, { responseType: 'text' })).data));
if (!R.length || R.length > 200) end('止めた：行の数がおかしい ' + R.length);
if (HEAD.some((x, i) => h[i] !== x) || h.length !== 24) end('止めた：一覧の見出しが違う');
const cur = (await S.values.get({ spreadsheetId: ID, range: `'${TAB}'!A1:X`, valueRenderOption: 'UNFORMATTED_VALUE' })).data.values || [];
if (HEAD.some((x, i) => cur[0]?.[i] !== x)) end('止めた：入口の見出しが違う');
const refs = new Set(cur.slice(1).map(r => N(r[0]))), skus = new Set(cur.slice(1).filter(r => !/見送り|失敗/.test(String(r[18]))).map(r => N(r[2]))), seen = new Set(), bad = {};
R.forEach((r, i) => { const w = []; let p = null; try { p = JSON.parse(r[22]).product; } catch { w.push('送る中身が読めない'); }
  if (refs.has(N(r[0]))) w.push('入口に同じ管理番号'); if (skus.has(N(r[2]))) w.push('入口に同じ品番'); if (seen.has(N(r[2]))) w.push('一覧の中で重なり'); seen.add(N(r[2]));
  if (FORBIDDEN_SHOPS.has(r[1]) || /farfetch|cettire|double.?f\b|franzese|webster/i.test(r[1] + r[5])) w.push('出してはいけない店'); if (r[18] !== '待ち' || r[19] !== '新規出品' || r[15] !== 'OK') w.push('状態が違う');
  if (p) { if (p.control !== 'publish' || p.id || p.reference_number !== r[0]) w.push('新規の形でない'); if (Number(p.price) !== Number(r[13])) w.push('値段が食い違う'); if (!p.images?.length || !p.brand_id || !p.category_id) w.push('写真・ブランド・種類が無い'); if (/moncler|ugg\b/i.test(p.brand_name || r[3])) w.push('選べないブランド'); }
  const s = +r[13], c = +r[11], g = Math.round(s * .923 - (s < 1e4 ? 55 : s < 2e4 ? 110 : s < 1e5 ? 165 : 220) - c); if (!(g > 1000) || Math.abs(g - r[14]) > 2) w.push('利益が合わない'); if (!(s < +r[12])) w.push('最安になっていない');
  for (const k of [20, 21]) { const a = now - jst(r[k]); if (!(a > -36e5 && a < 864e5)) w.push('確認が24時間より古い'); }
  if (w.length) { console.log('止めた行', i + 1, w.join('／')); for (const x of w) bad[x] = (bad[x] || 0) + 1; } });
console.log('一覧', R.length, '入口の今の行', cur.length, '止めた理由', JSON.stringify(bad));
if (Object.keys(bad).length) end('1行も書いていない');
if (!ire) end('試し：全部合格。書いていない', 0);
const at = cur.length + 1, last = at + R.length - 1, sh = (await S.get({ spreadsheetId: ID, fields: 'sheets.properties' })).data.sheets.find(x => x.properties.title === TAB).properties;
const V = R.map(r => r.map((v, i) => v === '' ? '' : NUM.has(i) ? Number(v) : DAY.includes(i) ? serial(jst(v)) : v));
const rq = []; if (sh.gridProperties.rowCount < last) rq.push({ appendDimension: { sheetId: sh.sheetId, dimension: 'ROWS', length: last - sh.gridProperties.rowCount } });
for (const c of DAY) rq.push({ repeatCell: { range: { sheetId: sh.sheetId, startRowIndex: at - 1, endRowIndex: last, startColumnIndex: c, endColumnIndex: c + 1 }, cell: { userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm:ss' } } }, fields: 'userEnteredFormat.numberFormat' } });
await S.batchUpdate({ spreadsheetId: ID, requestBody: { requests: rq } });
const again = (await S.values.get({ spreadsheetId: ID, range: `'${TAB}'!A${at}:X${last}` })).data.values || []; if (again.flat().some(x => x !== '')) end('止めた：書く場所に別の行が入った');
await S.values.update({ spreadsheetId: ID, range: `'${TAB}'!A${at}:X${last}`, valueInputOption: 'RAW', requestBody: { values: V } });
const back = (await S.values.get({ spreadsheetId: ID, range: `'${TAB}'!A${at}:X${last}`, valueRenderOption: 'UNFORMATTED_VALUE' })).data.values || [], ng = R.filter((r, i) => String(back[i]?.[0]) !== r[0] || String(back[i]?.[2]) !== r[2] || back[i]?.[22] !== r[22]).length;
end(`入れた ${R.length}件 行 ${at}〜${last} 読み直して違う ${ng}`, ng ? 1 : 0);
