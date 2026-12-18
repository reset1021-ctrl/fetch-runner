// BUYMAの毎日の数字（12/16 陽貴さん「毎日の数字を1枚の表に自動で出す形」）。AIは使わない。BUYMAへは何も送らない。
// 「注文一覧」の表に「毎日の数字」（1日1行・新しい日が上）と「回の数字」（1回1行・新しい回が上）を書く。お客様の情報は扱わない。
// 送信の数は2つの経路の記録を合わせて数える（12/19 直し）：一本プログラム経路は材料表の「送信記録」、Apps Script（autoQueueSend）経路は送信済みブック。
// 12/17 05:21に一本側の送信が止まってからは、実際の送信はApps Script経路だけなので、材料表だけだと12/18以降が0になっていた。
// 画面操作（送信済みブックの「画面操作」タブ）の分はプログラム送信に混ぜず、毎日の数字の後ろの列に別枠で出す（12/19 追記）。混ぜるとプログラムがどれだけ回っているか読めなくなるため。
// 「受け付けられた＝成功」ではない（12/19 直し）：BUYMAは受け付けた後に実処理で失敗することがあり、その知らせがAPIログブックの webhook タブに届く。送信の受付番号（request_uid）と失敗知らせを突き合わせ、失敗した送信は成功（新規・停止・変更）ではなく「通らなかった」に数える。受付番号が記録に残っていない送信は突き合わせできないので従来どおり数える。
import { google } from 'googleapis';
import { replaceAll } from './sheets.mjs';
import fs from 'node:fs';
const ORD = '1et6MQyCe41WwstAKl7kPaHuiarUKOMEYNUGxii701VQ', SENT = '1VWgJyYhFYTujk2V-TWvGyOFD574UjualJUHBFs2V3nI', ENTRY = '1gSiisZcnMgYoj0CJ-3Z7NJt70hfFq1kvnXDxGwRtO4s', HOOK = '1AvFIWQPXvjT1zzwNu1dSSPO9bJuaf6m8e4Zj8mTgDJM', jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
export const DH = ['日付', '更新', '今の出品', '新規', '停止', '値段の変更', '通らなかった', '注文', '異常', '動いた回', '止まった回', '画面 停止', '画面 再開', '画面 値段の変更', '合計 停止', '合計 値段の変更'];
export const KH = ['終わった時刻', '番号', '結果', '今の出品', '送った 新規', '送った 停止', '送った 値段の変更', '通らなかった', 'サイズ在庫の直し', '赤字か利益1,000円以下の値段', '14日で反応0の減点', '3日より前の情報で除外', '30時間より古い店', '画像の確かめ待ちで止めた新規の候補', '注文の確認'];
// 記録の文から数字を取り出す。文に無い物は空にする（0と書かない）
export function parseRun(lines) {
  const t = lines.join('\n'), g = re => { const m = t.match(re); return m ? Number(m[1]) : ''; }, j = re => { const m = t.match(re); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
  const s = j(/送信の結果 (\{.*?\})/), why = j(/候補から外した理由 (\{.*\})/), sum = k => s ? Object.entries(s).filter(([a]) => a.startsWith(k) && /20[01]$/.test(a)).reduce((a, x) => a + x[1], 0) : '';
  const old = t.match(/30時間より古い：(.*)/), viewed = /仕入れ先 \d+店/.test(t);
  return { end: /止まりました：/.test(t) ? '止まった' : s || /計画 /.test(t) ? '終わった' : '途中で切れた', cur: g(/今の出品 (\d+)件/), add: sum('新規'), stop: sum('停止'), chg: sum('変更'), ng: s ? Object.entries(s).filter(([a]) => !/20[01]$/.test(a)).reduce((a, x) => a + x[1], 0) : '',
    size: g(/サイズごとの在庫の直し (\d+)件/), red: g(/赤字か利益1,000円以下 (\d+)件/), cold: g(/14日で反応0の減点 (\d+)件/), d3: why ? why['店で見たのが3日より前'] || 0 : '', h30: old ? old[1].split('・').length : viewed ? 0 : '', hold: g(/新規を止めている店 \d+店・候補 (\d+)件/) };
}
// 送信済みブックの行の種別を、材料表の送信記録の区分（新規・停止・変更…）に直す。まず管理番号の接頭辞で決め、無ければ入口シートの種別を引く
export const KINDMAP = { '新規出品': '新規', '既存の停止': '停止', '既存の停止テスト': '停止', '既存の値下げ': '変更', '既存の価格変更': '変更', '既存の再開': '再開', '既存のサイズ直し': 'サイズ直し', '既存の期限延長': '延長' };
export function sentKind(ref, lookup) {
  if (/^SIZE/.test(ref)) return 'サイズ直し';
  if (/^RESTART/.test(ref)) return '再開';
  if (/^STOP/.test(ref)) return '停止';
  if (/^FIXEXP/.test(ref)) return '延長';
  if (/^(FIXPRICE|PRICE|TEST-PRICE)-/.test(ref)) return '変更';
  return KINDMAP[lookup.get(ref)] || '不明';
}
// 送信済みブック（管理番号・商品ID・送信日時・送信結果・送信価格・確認日時・状態）を、送信記録と同じ形（時刻・区分・商品ID・管理番号・品番・値段・応答・受付番号）に直す。通った物は応答を201にする。受付番号は送信結果の「accepted 2026…」の後ろの数字か、状態にJSONで書かれた request_uid（どちらも書いていない行は空）
export function sentRows(sent, lookup) {
  return sent.map(r => {
    const ref = String(r[0] || '').trim(), res = String(r[3] || ''), ok = /^(accepted|受付)/.test(res), uid = (res.match(/(\d{20,})/) || [])[1] || (String(r[6] || '').match(/"request_uid"\s*:\s*"(\d+)"/) || [])[1] || '';
    return [String(r[2] || ''), sentKind(ref, lookup), String(r[1] || ''), ref, '', r[4] ?? '', ok ? '201' : res, uid];
  });
}
// webhook タブ（received_at・event・request_uid・reference_number・product_id・status）の行から、失敗知らせの受付番号の集合を作る。失敗知らせは status が空で request_uid がある行。同じ失敗の再送達（同じ番号の複数行）は集合なので1件になる
export function failedUids(hook) {
  const s = new Set();
  for (const r of hook || []) { const uid = String((r || [])[2] || '').trim(), st = String((r || [])[5] || '').trim(); if (uid && !st) s.add(uid); }
  return s;
}
// 受け付けられた（応答20x）送信のうち、受付番号が webhook の失敗知らせにある物を「通らなかった」に回す（応答を 20x でない印に付け替える。day() の数え方がそのまま効く）。失敗知らせが無い物・受付番号が無い物は従来どおり。行は消えないので、成功から減った分がそのまま「通らなかった」に増える
export function applyHookFails(log, fails) {
  if (!fails || !fails.size) return log;
  return log.map(r => { const uid = String((r || [])[7] || '').trim(); return /^20[01]$/.test(String(r[6])) && uid && fails.has(uid) ? [...r.slice(0, 6), 'webhook失敗', r[7] ?? ''] : r; });
}
// 画面操作（停止・再開・値段変更）の記録（送信済みブックの「画面操作」タブ：商品ID・種別・時刻・誰が・値段・備考）を、送信記録と同じ形に直す。画面の操作は送信ではないが実物で効いているので、応答は201として数える。数える時は dayRow でプログラム送信と分ける（mergeLogs には混ぜない）
export const SCREENKIND = { '画面停止': '停止', '画面再開': '再開', '画面値段': '変更' };
export function screenRows(rows) {
  return (rows || []).filter(r => SCREENKIND[String(r[1] || '').trim()]).map(r => [String(r[2] || ''), SCREENKIND[String(r[1]).trim()], String(r[0] || ''), '画面操作-' + String(r[0] || ''), '', r[4] ?? '', '201']);
}
// 同じ送信が両方の記録に載っていたら1回だけ数える（材料表側を残す）。「同じ」の判定は日・区分・値段が全部同じで、商品IDか管理番号のどちらかが一致する時だけ
export function mergeLogs(log, extra) {
  const kd = (r, id) => [String(r[0]).slice(0, 10), String(r[1]), String(r[5] ?? ''), String(id)].join('|'), byPid = new Set(), byRef = new Set();
  for (const r of log) { if (r[2]) byPid.add(kd(r, r[2])); if (r[3]) byRef.add(kd(r, r[3])); }
  return [...log, ...extra.filter(r => !(r[2] && byPid.has(kd(r, r[2]))) && !(r[3] && byRef.has(kd(r, r[3]))))];
}
// 送信記録（時刻・種類・…・応答）と注文の表から、1日分を数える
export function day(d, log, ord, runs, cur, now) {
  const L = log.filter(r => String(r[0]).startsWith(d)), ok = k => L.filter(r => r[1] === k && /^20[01]$/.test(String(r[6]))).length, O = ord.filter(r => String(r[0]).startsWith(d)), R = runs.filter(r => String(r[0]).startsWith(d));
  return [d, now, cur, ok('新規'), ok('停止'), ok('変更'), L.filter(r => !/^20[01]$/.test(String(r[6]))).length, new Set(O.filter(r => r[2] === '受注' || r[2] === '仮受注').map(r => r[1])).size, O.filter(r => r[2] === '異常').length, R.length, R.filter(r => r[2] !== '終わった').length];
}
// 1日分を数える。プログラム送信の列（新規・停止・値段の変更）は day のまま（従来の数え方を変えない）。画面操作の分は後ろの列に別枠で出し、停止と値段の変更は合計も出す（再開はプログラム側に数える列が無いので、画面分がそのまま合計になる）。画面操作が無い日は後ろの列を空にして、従来の行と見た目を変えない
export function dayRow(d, log, scr, ord, runs, cur, now) {
  const row = day(d, log, ord, runs, cur, now), S = (scr || []).filter(r => String(r[0]).startsWith(d)), sc = k => S.filter(r => r[1] === k && /^20[01]$/.test(String(r[6]))).length;
  const ss = sc('停止'), sr = sc('再開'), scg = sc('変更');
  if (!ss && !sr && !scg) return [...row, '', '', '', '', ''];
  return [...row, ss, sr, scg, row[4] + ss, row[5] + scg];
}
async function main() {
  const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
  const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw e; } };
  const now = jst(), d = now.slice(0, 10), y = jst(Date.now() - 864e5).slice(0, 10); let runs = await read(ORD, "'回の数字'!A2:O");
  const beat = (await read(ORD, "'最後に動いた時刻'!A2:C"))[0] || [], old = await read(ORD, "'毎日の数字'!A2:P");
  if (fs.existsSync('kai.txt')) { const x = parseRun(fs.readFileSync('kai.txt', 'utf8').split('\n')), id = String(process.env.GITHUB_RUN_ID || '');
    runs = [[now, id, x.end, x.cur, x.add, x.stop, x.chg, x.ng, x.size, x.red, x.cold, x.d3, x.h30, x.hold, `${beat[0] || '記録なし'}・BUYMAにある注文 ${beat[1] ?? '不明'}件`], ...runs.filter(r => r[1] !== id)].slice(0, 300); await replaceAll(ORD, '回の数字', KH, runs); }
  const log0 = await read(process.env.OUT, "'送信記録'!A2:H"), ord = await read(ORD, "'注文'!A2:C"), cur = (runs.find(r => r[3] !== '' && r[3] !== undefined) || (await read(process.env.OUT, "'要約'!A2:D")).filter(r => r[0] === '今の出品').map(r => [0, 0, 0, r[1]])[0] || [])[3] ?? '';   // 回の記録がまだ無い間は、前の回の計画の数を使う
  // Apps Script経路の送信も合わせる。種別の引き当ては入口シート（A列=管理番号・T列=種別）から作る
  const eIds = await read(ENTRY, 'A2:A'), eKinds = await read(ENTRY, 'T2:T'), lookup = new Map();
  eIds.forEach((r, i) => { const id = String(r[0] || '').trim(), k = String((eKinds[i] || [])[0] || ''); if (id && k && !lookup.has(id)) lookup.set(id, k); });
  // webhook の失敗知らせ（APIログブックの webhook タブ）を読み、受け付けられたのに実処理で失敗した送信を「通らなかった」に回す。タブは9万行を超えるので2万行ずつ読む（raw列は読まない）
  const hook = []; { const n0 = ((await api.spreadsheets.values.get({ spreadsheetId: HOOK, range: "'webhook'!A:A" })).data.values || []).length; for (let i = 2; i <= n0; i += 20000) hook.push(...await read(HOOK, `'webhook'!A${i}:F${Math.min(i + 19999, n0)}`)); }
  const log = applyHookFails(mergeLogs(log0, sentRows(await read(SENT, 'A2:G'), lookup)), failedUids(hook));
  // 画面操作の分はプログラム送信と混ぜず、別枠で数える（「画面操作」タブ。タブが無ければ read が空を返すのでそのまま進む）
  const scr = screenRows(await read(SENT, "'画面操作'!A2:F"));
  // 前の日は、日をまたいだ回の分があるので一緒に数え直す（画面操作だけ前日にあっても数え直す）。出品数はその日の最後の値を残す
  const keep = (old.find(r => r[0] === y) || [])[2] ?? '', rows = [dayRow(d, log, scr, ord, runs, cur, now), ...((log.some(r => String(r[0]).startsWith(y)) || scr.some(r => String(r[0]).startsWith(y))) ? [dayRow(y, log, scr, ord, runs, keep, now)] : old.filter(r => r[0] === y)), ...old.filter(r => r[0] !== d && r[0] !== y)].slice(0, 400);
  await replaceAll(ORD, '毎日の数字', DH, rows); console.log('毎日の数字 ' + DH.map((h, i) => `${h}＝${rows[0][i]}`).join('・'));
}
if (process.argv[1] && process.argv[1].endsWith('hibi.mjs')) main().catch(e => { console.log('毎日の数字でエラー：' + String(e && e.message || e).slice(0, 150)); process.exit(1); });
