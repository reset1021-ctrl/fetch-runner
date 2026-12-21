// 一時的な調査用（2026-12-22）：webhook の記録で、指定した商品IDの行がどんな形かを出す。tomeru 一覧方式で中身（raw）が取れなかった物の原因調べ
import { google } from 'googleapis';
const { API_LOG, IDS } = process.env;
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw e; } };
const want = new Set(String(IDS || '').split(',').map(s => s.trim()).filter(Boolean));
const hits = new Map();
for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); for (const r of x) { const pid = String(r[4] || '').replace(/\.0$/, ''); if (!want.has(pid)) continue; const a = hits.get(pid) || []; a.push(r); hits.set(pid, a); } if (x.length < 3900) break; }
for (const pid of want) {
  const a = hits.get(pid) || [];
  console.log(`== ${pid} 該当 ${a.length}行`);
  const show = a.length > 6 ? [...a.slice(0, 3), null, ...a.slice(-3)] : a;
  for (const r of show) {
    if (!r) { console.log('  …'); continue; }
    const raw = String(r[6] || '');
    console.log(`  時刻=${r[0]} 種類=${r[1]} 受付=${r[2]} 管理番号=${r[3]} 状態=${r[5]} raw長=${raw.length} variants=${/"variants"/.test(raw)} name=${/"name"/.test(raw)} images=${/"images"/.test(raw)} shop=${/"buying_shop_name"/.test(raw)} 先頭=${raw.slice(0, 120)}`);
  }
}
