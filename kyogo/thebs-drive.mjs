// THEBSの候補の在庫と今の値段。一覧はドライブから読む（2027-01-02）。11秒に1件。403・429・確認画面が出たら終わり。住所は記録に出さない
import { google } from 'googleapis';
import { thebsProduct } from '../incremental-parsers.mjs';
const d = google.drive({ version: 'v3', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] }) });
const t = (await d.files.get({ fileId: process.env.FILE, alt: 'media' }, { responseType: 'text' })).data, N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const rows = String(t).replace(/^\ufeff/, '').split(/\r?\n/).slice(1).filter(Boolean).map(l => l.split(',')); console.log('一覧', rows.length); const c = {};
for (const [, sku, url] of rows) { let m = '', x = ''; try { const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', Accept: '*/*', 'Accept-Language': '*' }, signal: AbortSignal.timeout(40000) }), h = await r.text();
    if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery|cf-challenge/i.test(h.slice(0, 5000))) { console.log('結果', sku, '店に断られた', r.status); break; }
    if (r.status !== 200) m = 'ページ無し'; else { const p = thebsProduct(h, url); m = !p ? '読めない' : N(p.sku) !== N(sku) ? '品番が違う' : /InStock/.test(h) ? '買える' : '売り切れ'; if (m === '買える') x = `${p.price} ${p.currency}｜${p.name}｜${p.color || ''}｜${p.sizes.filter(s => s.ok).map(s => s.s).join('/')}`; } } catch (e) { m = '取れない ' + e.name; }
  c[m] = (c[m] || 0) + 1; console.log('結果', sku, m, x); await new Promise(r => setTimeout(r, 11000)); }
console.log('まとめ', JSON.stringify(c));
