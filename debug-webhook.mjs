// 一時的な調査用 v3（2026-12-22）：指定した商品IDの最新webhook記録から、店名・品番まわりの実際の値を見る
import { google } from 'googleapis';
import { isOrder, updAt } from './ichihon-send.mjs';
const { API_LOG, IDS } = process.env;
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw new Error('表を読めない'); } };
const want = new Set(String(IDS || '').split(',').map(s => s.trim()).filter(Boolean));
const lastL = new Map();
for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); for (const r of x) { if (isOrder(r)) continue; const pid = String(r[4] || '').replace(/\.0$/, ''); if (!want.has(pid)) continue; const o = lastL.get(pid) || {}; if (o.at > updAt(r)) continue; lastL.set(pid, { at: updAt(r), raw: /"variants"/.test(r[6] || '') ? r[6] : o.raw }); } if (x.length < 3900) break; }
const show = (raw, re) => { const m = String(raw || '').match(re); return m ? m[0] : '（無し）'; };
for (const pid of want) { const raw = (lastL.get(pid) || {}).raw || ''; console.log(`== ${pid} raw長=${raw.length}`); console.log('  店名: ' + show(raw, /"buying_shop_name":.{0,40}/)); console.log('  品番: ' + show(raw, /"style_numbers":.{0,100}/)); console.log('  管理番号: ' + show(raw, /"reference_number":.{0,40}/)); console.log('  店URL: ' + show(raw, /"shop_urls":.{0,140}/)); }
