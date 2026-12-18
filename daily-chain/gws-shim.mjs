#!/usr/bin/env node
// hatch_gws_cli 互換シム（GitHub Actions 用）。
// 日次チェーンの5段（compare / rebuild-listed / realign / realign-prune / send_verify）は
// 元々シート読み書きを /opt/hatch/bin/hatch_gws_cli（VM専用・利用者OAuth）で呼んでいた。
// Actions にはその CLI が無いので、同じ引数・同じ標準出力の形を受けるこのシムを
// 5段が相対パスで直接呼び、裏側を googleapis＋サービスアカウント
// （Workload Identity 連携の既定認証）に差し替える。
//
// 対応する呼び出しは、5段の実物から列挙した次の4操作だけ：
//   sheets spreadsheets values get    --params {spreadsheetId, range}
//   sheets spreadsheets values update --params {spreadsheetId, range, valueInputOption} --json {values}
//   sheets spreadsheets values append --params {spreadsheetId, range, valueInputOption, insertDataOption} --json {values}
//   sheets spreadsheets values clear  --params {spreadsheetId, range}
// get の標準出力は {"values": [...]}（呼び側は .values だけを読む）。
// それ以外は成功時に {} を出し、失敗時は標準エラーへ理由を書いて終了コード 1。
import { google } from 'googleapis';

function fail(msg) { console.error('gws-shim: ' + msg); process.exit(1); }

const args = process.argv.slice(2);
if (args[0] !== 'sheets' || args[1] !== 'spreadsheets' || args[2] !== 'values')
  fail(`未対応の呼び出しです: ${args.slice(0, 3).join(' ')}`);
const op = args[3];
if (!['get', 'update', 'append', 'clear'].includes(op)) fail(`未対応の操作です: ${op}`);

let params = null, body = null;
for (let i = 4; i < args.length; i++) {
  if (args[i] === '--params') { try { params = JSON.parse(args[++i]); } catch { fail('--params のJSONが読めません'); } }
  else if (args[i] === '--json') { try { body = JSON.parse(args[++i]); } catch { fail('--json のJSONが読めません'); } }
  else fail(`未対応の引数です: ${args[i]}`);
}
if (!params || !params.spreadsheetId || !params.range) fail('--params に spreadsheetId と range が要ります');
if ((op === 'update' || op === 'append') && (!body || !Array.isArray(body.values))) fail(`${op} には --json {values} が要ります`);

const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const api = google.sheets({ version: 'v4', auth });
const id = params.spreadsheetId, range = params.range;

try {
  if (op === 'get') {
    const r = await api.spreadsheets.values.get({ spreadsheetId: id, range });
    console.log(JSON.stringify({ values: r.data.values || [] }));
  } else if (op === 'update') {
    await api.spreadsheets.values.update({ spreadsheetId: id, range, valueInputOption: params.valueInputOption || 'RAW', requestBody: { values: body.values } });
    console.log('{}');
  } else if (op === 'append') {
    await api.spreadsheets.values.append({ spreadsheetId: id, range, valueInputOption: params.valueInputOption || 'RAW', insertDataOption: params.insertDataOption || 'INSERT_ROWS', requestBody: { values: body.values } });
    console.log('{}');
  } else if (op === 'clear') {
    await api.spreadsheets.values.clear({ spreadsheetId: id, range });
    console.log('{}');
  }
} catch (e) {
  fail(String(e && e.message || e).slice(0, 300));
}
