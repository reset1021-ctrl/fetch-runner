// BUYMAの毎日の数字（12/16 陽貴さん「毎日の数字を1枚の表に自動で出す形」）。AIは使わない。BUYMAへは何も送らない。
// 「注文一覧」の表に「毎日の数字」（1日1行・新しい日が上）と「回の数字」（1回1行・新しい回が上）を書く。お客様の情報は扱わない。
import { google } from 'googleapis';
import { replaceAll } from './sheets.mjs';
import fs from 'node:fs';
const ORD = '1et6MQyCe41WwstAKl7kPaHuiarUKOMEYNUGxii701VQ', jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
export const DH = ['日付', '更新', '今の出品', '新規', '停止', '値段の変更', '通らなかった', '注文', '異常', '動いた回', '止まった回'];
export const KH = ['終わった時刻', '番号', '結果', '今の出品', '送った 新規', '送った 停止', '送った 値段の変更', '通らなかった', 'サイズ在庫の直し', '赤字か利益1,000円以下の値段', '14日で反応0の減点', '3日より前の情報で除外', '30時間より古い店', '画像の確かめ待ちで止めた新規の候補', '注文の確認'];
// 記録の文から数字を取り出す。文に無い物は空にする（0と書かない）
export function parseRun(lines) {
  const t = lines.join('\n'), g = re => { const m = t.match(re); return m ? Number(m[1]) : ''; }, j = re => { const m = t.match(re); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
  const s = j(/送信の結果 (\{.*?\})/), why = j(/候補から外した理由 (\{.*\})/), sum = k => s ? Object.entries(s).filter(([a]) => a.startsWith(k) && /20[01]$/.test(a)).reduce((a, x) => a + x[1], 0) : '';
  const old = t.match(/30時間より古い：(.*)/), viewed = /仕入れ先 \d+店/.test(t);
  return { end: /止まりました：/.test(t) ? '止まった' : s || /計画 /.test(t) ? '終わった' : '途中で切れた', cur: g(/今の出品 (\d+)件/), add: sum('新規'), stop: sum('停止'), chg: sum('変更'), ng: s ? Object.entries(s).filter(([a]) => !/20[01]$/.test(a)).reduce((a, x) => a + x[1], 0) : '',
    size: g(/サイズごとの在庫の直し (\d+)件/), red: g(/赤字か利益1,000円以下 (\d+)件/), cold: g(/14日で反応0の減点 (\d+)件/), d3: why ? why['店で見たのが3日より前'] || 0 : '', h30: old ? old[1].split('・').length : viewed ? 0 : '', hold: g(/新規を止めている店 \d+店・候補 (\d+)件/) };
}
// 送信記録（時刻・種類・…・応答）と注文の表から、1日分を数える
export function day(d, log, ord, runs, cur, now) {
  const L = log.filter(r => String(r[0]).startsWith(d)), ok = k => L.filter(r => r[1] === k && /^20[01]$/.test(String(r[6]))).length, O = ord.filter(r => String(r[0]).startsWith(d)), R = runs.filter(r => String(r[0]).startsWith(d));
  return [d, now, cur, ok('新規'), ok('停止'), ok('変更'), L.filter(r => !/^20[01]$/.test(String(r[6]))).length, new Set(O.filter(r => r[2] === '受注' || r[2] === '仮受注').map(r => r[1])).size, O.filter(r => r[2] === '異常').length, R.length, R.filter(r => r[2] !== '終わった').length];
}
async function main() {
  const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
  const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw e; } };
  const now = jst(), d = now.slice(0, 10), y = jst(Date.now() - 864e5).slice(0, 10); let runs = await read(ORD, "'回の数字'!A2:O");
  const beat = (await read(ORD, "'最後に動いた時刻'!A2:C"))[0] || [], old = await read(ORD, "'毎日の数字'!A2:K");
  if (fs.existsSync('kai.txt')) { const x = parseRun(fs.readFileSync('kai.txt', 'utf8').split('\n')), id = String(process.env.GITHUB_RUN_ID || '');
    runs = [[now, id, x.end, x.cur, x.add, x.stop, x.chg, x.ng, x.size, x.red, x.cold, x.d3, x.h30, x.hold, `${beat[0] || '記録なし'}・BUYMAにある注文 ${beat[1] ?? '不明'}件`], ...runs.filter(r => r[1] !== id)].slice(0, 300); await replaceAll(ORD, '回の数字', KH, runs); }
  const log = await read(process.env.OUT, "'送信記録'!A2:G"), ord = await read(ORD, "'注文'!A2:C"), cur = (runs.find(r => r[3] !== '' && r[3] !== undefined) || (await read(process.env.OUT, "'要約'!A2:D")).filter(r => r[0] === '今の出品').map(r => [0, 0, 0, r[1]])[0] || [])[3] ?? '';   // 回の記録がまだ無い間は、前の回の計画の数を使う
  // 前の日は、日をまたいだ回の分があるので一緒に数え直す。出品数はその日の最後の値を残す
  const keep = (old.find(r => r[0] === y) || [])[2] ?? '', rows = [day(d, log, ord, runs, cur, now), ...(log.some(r => String(r[0]).startsWith(y)) ? [day(y, log, ord, runs, keep, now)] : old.filter(r => r[0] === y)), ...old.filter(r => r[0] !== d && r[0] !== y)].slice(0, 400);
  await replaceAll(ORD, '毎日の数字', DH, rows); console.log('毎日の数字 ' + DH.map((h, i) => `${h}＝${rows[0][i]}`).join('・'));
}
if (process.argv[1] && process.argv[1].endsWith('hibi.mjs')) main().catch(e => { console.log('毎日の数字でエラー：' + String(e && e.message || e).slice(0, 150)); process.exit(1); });
