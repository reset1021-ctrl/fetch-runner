// 出した商品の在庫とサイズの見直し（Shopifyの店）。一覧はドライブの非公開の表から読み、記録には通し番号と結果だけ出す（品番・住所・値段は出さない）。店ごとに1本・2秒に1件。403・429・確認画面が出た店はそこで終わり
import { google } from 'googleapis';
const d = google.drive({ version: 'v3', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] }) });
const t = (await d.files.get({ fileId: process.env.FILE, alt: 'media' }, { responseType: 'text' })).data, by = {}, c = {};
for (const l of String(t).replace(/^\ufeff/, '').split(/\r?\n/).slice(1).filter(Boolean)) { const [n, u, s, p] = l.split(','); (by[new URL(u).host] ||= []).push({ n, u, s: s.split('|'), p: +p }); }
const Z = s => String(s).split(' / ').map(x => x.replace('½', '.5').trim());
await Promise.all(Object.values(by).map(async L => { let stop = ''; for (const x of L) { let m = '';
  if (stop) m = stop; else try { const r = await fetch(x.u + '.js', { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }), b = await r.text();
    if (r.status === 403 || r.status === 429 || /just a moment|captcha/i.test(b.slice(0, 3000))) { stop = '断られた店'; m = '断られた ' + r.status; } else if (r.status === 404) m = 'ページ無し'; else if (r.status !== 200) m = '読めない ' + r.status; else {
      const j = JSON.parse(b), a = new Set(j.variants.filter(v => v.available).flatMap(v => [v.title, v.option1, v.option2, v.option3].filter(Boolean).flatMap(Z))), lost = x.s.filter(s => !a.has(s) && !a.has(s.split(' / ').pop())), k = Math.round(j.price / 100 / x.p * 100);
      m = !a.size ? '売り切れ' : lost.length === x.s.length ? 'サイズが全部無い' : lost.length ? `サイズが減った ${lost.length}/${x.s.length}` : '変わりなし'; if (Math.abs(k - 100) > 0) m += `・値段 ${k}%`; } } catch (e) { m = '読めない ' + e.name; }
  c[m.split(' ')[0]] = (c[m.split(' ')[0]] || 0) + 1; if (m !== '変わりなし') console.log('結果', x.n, m); await new Promise(r => setTimeout(r, 2000)); } }));
console.log('まとめ', JSON.stringify(c));
