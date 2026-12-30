// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://www.appare.com/search-category.cgi?links=341374
https://ke-ma.net/120603/
https://www.shinobin.com/post/269
https://kensho-everyday.com/archives/238573
https://www.appare.com/search-category.cgi?links=341372
https://www.dreamnews.jp/press/0000362547
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149571
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149664
https://www.mechatoku.com/ckensho/shousai/cid/502257
https://www.mechatoku.com/ckensho/shousai/cid/483078
https://www.mechatoku.com/ckensho/shousai/cid/494500
https://www.mechatoku.com/ckensho/shousai/cid/497808
https://kensho-everyday.com/archives/290392`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
for (const u of U) {
  const h = new URL(u).host; if (stop.has(h)) { console.log('##', u, '読まない（この所は断られた）'); continue; }
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
    const b = Buffer.from(await r.arrayBuffer()), cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
    let t = new TextDecoder(cs).decode(b); if (r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery/i.test(t)) stop.add(h);
    const title = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim();
    const og = (t.match(/og:description["'][^>]*content=["']([^"']*)/i) || [])[1] || '';
    t = t.replace(/<(script|style|nav)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<a\b[^>]*href=["'](https?:[^"'#]+)["'][^>]*>/gi, (m, h2) => new URL(u).host === (h2.split('/')[2] || '') ? ' ' : ` [${h2.slice(0, 110)}] `).replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&emsp;/g, ' ').replace(/&amp;/g, '&');
    const L = t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x && !/doubleclick|amazon-adsystem|valuecommerce|a8\.net|facebook\.com|line\.me\/R/.test(x)), mk = { 'www.mechatoku.com': /^【賞品等】/, 'www.ken-kaku.com': /プレゼント！|^賞品$/, 'kensho-everyday.com': /^当選賞品|応募条件/, 'www.appare.com': /応募|賞品/, 'ke-ma.net': /応募方法|応募条件|概要/, 'www.shinobin.com': /応募方法|キャンペーン概要/, 'www.dreamnews.jp': /応募|プレゼント/ }[h];
    const i0 = Math.max(0, L.findIndex(x => mk?.test(x)) - (h === 'kensho-news.com' ? 8 : 0));
    console.log(`## ${u}\n状態 ${r.status}・${title}\n説明 ${og.slice(0, 250)}\n` + L.slice(i0, i0 + 30).map(x => ' - ' + x.slice(0, 190)).join('\n'));
  } catch (e) { console.log('##', u, '読めない', e.name, e.message); }
  await w(2000);
}
