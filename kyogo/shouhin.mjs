// kyogo/shouhin.mjs — 自分の出品の商品ページが開けて、値段が出ているかを見る（手動だけ）2027-01-02 陽貴さんの指示
// 1か所から1件ずつ、6秒に1件。403・429・確認画面が1件でも出たらそこで終わり（やり直さない・名乗りも場所も変えない）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const UA = 'KyogoFetcher/1.0 (price check program)', sleep = ms => new Promise(r => setTimeout(r, ms)), out = [], jst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const ids = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).slice(1).map(s => s.trim()).filter(s => /^\d{9}$/.test(s)).slice(0, 30);
mkdirSync('out', { recursive: true }); let stop = '';
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(40000) }), t = await r.text(); if (r.status === 403 || r.status === 429 || /just a moment|captcha-delivery|cf-challenge/i.test(t.slice(0, 5000))) stop = '断られた ' + r.status; return { s: r.status, u: r.url, t }; };
const rb = await get('https://www.buyma.com/robots.txt'); let me = false, kin = false; if (!stop && rb.s === 200) for (const l of rb.t.split(/\r?\n/)) { const m = l.match(/^\s*(user-agent|disallow)\s*:\s*(\S*)/i); if (!m) continue; if (/user/i.test(m[1])) me = m[2] === '*'; else if (me && m[2] && '/item/1/'.startsWith(m[2].replace(/\*.*$/, '')) && !m[2].includes('*')) kin = true; }
if (kin) stop = '店の決まりで商品ページが禁止'; await sleep(6000);
for (const id of ids) { if (stop) break; const o = { id, at: jst() };
  try { const r = await get(`https://www.buyma.com/item/${id}/`); o.status = r.s; o.same = r.u.includes(id); o.title = (r.t.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]?.trim().slice(0, 120);
    o.ld = [...r.t.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(x => x[1].trim().slice(0, 1500)); o.yen = [...new Set([...r.t.matchAll(/[¥￥]\s*([\d,]{4,})/g)].map(x => +x[1].replace(/,/g, '')))].slice(0, 15); o.img = [...new Set([...r.t.matchAll(/https:\/\/cdn-images\.buyma\.com\/imgdata\/item\/[^"'\s\\]+/g)].map(x => x[0]))].filter(u => u.includes('/0' + id + '/')).slice(0, 6); o.cart = /カートに入れる|購入手続き|今すぐ購入/.test(r.t); o.end = /販売(を)?終了|出品を停止|現在購入できません|SOLD ?OUT/i.test(r.t); } catch (e) { o.memo = e.name; }
  out.push(o); writeFileSync('out/shouhin.json', JSON.stringify(out)); console.log(id, o.status, o.same ? '同じ商品' : '別のページ', o.cart ? '買うボタンあり' : 'ボタン見えず', o.end ? '終了の文字あり' : ''); await sleep(6000); }
writeFileSync('out/shouhin.json', JSON.stringify(out)); console.log('見た', out.length, '/', ids.length, stop || '断りなし');
