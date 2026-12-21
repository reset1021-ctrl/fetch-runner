// 一時的な調査用 v2（2026-12-22）：tomeru 一覧方式と全く同じ読み方を再現し、行ごとに何が起きたか出す
import { google } from 'googleapis';
import { isOrder, updAt } from './ichihon-send.mjs';
const { API_LOG, IDS } = process.env;
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw new Error('表を読めない'); } };
const want = new Set(String(IDS || '').split(',').map(s => s.trim()).filter(Boolean));
const lastL = new Map();
for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); let j = 0; for (const r of x) { j++; if (isOrder(r)) continue; const pid = String(r[4] || '').replace(/\.0$/, ''); if (!want.has(pid)) continue; const o = lastL.get(pid) || {}; const skip = o.at > updAt(r); console.log(`${pid} シート行=${i + j - 1} at=${updAt(r)} 前のat=${o.at || ''} skip=${skip} variants=${/"variants"/.test(r[6] || '')} raw長=${String(r[6] || '').length}`); if (skip) continue; lastL.set(pid, { at: updAt(r), ref: r[3] || o.ref || '', st: r[5] || '', raw: /"variants"/.test(r[6] || '') ? r[6] : o.raw }); } if (x.length < 3900) break; }
for (const pid of want) { const o = lastL.get(pid) || {}; console.log(`結果 ${pid} raw=${o.raw ? o.raw.length + '字' : '無し'} ref=${o.ref || ''} st=${o.st || ''}`); }
