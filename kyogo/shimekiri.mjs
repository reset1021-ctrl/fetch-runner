// 締切の欄が空の懸賞の募集ページを1回ずつ読み、締切の日付と「終了」の文だけを出す（手で動かす時だけ）。2秒に1件。403・429・確認の画面が出た所は、その後は読まない
import { readFileSync } from 'node:fs';
const U = readFileSync(new URL('shimekiri.txt', import.meta.url), 'utf8').split('\n').filter(Boolean), stop = new Set(), c = {}; const t0 = Date.now();
for (const u of U) { const h = new URL(u).host; if (stop.has(h)) { console.log('結果\t' + u + '\t読まない'); continue; } if (Date.now() - t0 > 28 * 60e3) { console.log('結果\t' + u + '\t時間切れ'); continue; }
  let m = ''; try { const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(20000) }), b = Buffer.from(await r.arrayBuffer());
    const cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8'; let t = new TextDecoder(cs).decode(b);
    if (r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery|Just a moment/i.test(t)) { stop.add(h); m = '断られた ' + r.status; } else if (r.status !== 200) m = 'ページ無し ' + r.status; else {
      const ti = ((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 70);
      t = t.replace(/<(script|style|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').normalize('NFKC');
      const L = [...new Set(t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length < 200 && /(締切|締め切り|〆切|期間|まで|受付)/.test(x) && /\d{1,2}\s*[月\/.]\s*\d{1,2}/.test(x)))].slice(0, 3).map(x => x.slice(0, 110)), e = [...new Set(t.match(/[^\n。]{0,14}(終了しました|終了いたしました|受付は終了|応募受付は終了)/g) || [])].slice(0, 2).map(x => x.replace(/\s+/g, ' ').trim()); m = ti + '\t' + L.join(' ｜ ') + '\t' + e.join(' ｜ '); } } catch (e) { m = '読めない ' + e.name; }
  console.log('結果\t' + u + '\t' + m); await new Promise(r => setTimeout(r, 2000)); }
