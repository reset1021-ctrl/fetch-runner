// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://atari-ba.com/campaign/38a8843f-557a-49f4-8cf1-08f6a5b5158f
https://atari-ba.com/campaign/89d86ba1-67ff-4cd3-a429-b146befcdbee
https://atari-ba.com/campaign/ea404c99-d941-4d3a-8669-409224a49809
https://www.mechatoku.com/ckensho/shousai/cid/502334
https://kenshou.club/archives/987170
https://www.mechatoku.com/ckensho/shousai/cid/502472
https://www.mechatoku.com/ckensho/shousai/cid/502489
https://www.mechatoku.com/ckensho/shousai/cid/502628
https://www.mechatoku.com/ckensho/shousai/cid/502621
https://www.city.marugame.lg.jp/page/45952.html
https://ke-ma.net/118350/
https://www.chance.com/present/detail/724150/
https://www.chance.com/present/detail/720783/
https://www.chance.com/present/detail/723807/
https://www.mechatoku.com/ckensho/shousai/cid/502763
https://www.mechatoku.com/ckensho/shousai/cid/502947
https://kensho-news.com/genre/111351/
https://www.mechatoku.com/ckensho/shousai/cid/503062
https://www.mechatoku.com/ckensho/shousai/cid/503025
https://www.mechatoku.com/ckensho/shousai/cid/503111
https://kenshou.club/archives/993860
https://atari-ba.com/campaign/0bf92b00-8de5-47c7-859e-9b7294cb44e5
https://ameblo.jp/potterystudio-lilys/entry-12988597716.html
https://ameblo.jp/potterystudio-lilys/entry-12987705661.html
https://www.mechatoku.com/ckensho/shousai/cid/503245
https://kensho-everyday.com/archives/299360
https://kensho-everyday.com/archives/299336
https://www.ccnw.co.jp/campaign/043871.html
https://kensho-news.com/genre/111876/
https://kensho-news.com/genre/111816/
https://kensho-everyday.com/archives/299387
https://www.shinobin.com/post/3121
https://www.mechatoku.com/ckensho/shousai/cid/503312
https://www.mechatoku.com/ckensho/shousai/cid/503304
https://www.mechatoku.com/ckensho/shousai/cid/503303
https://www.mechatoku.com/ckensho/shousai/cid/503359
https://www.mechatoku.com/ckensho/shousai/cid/503353
https://www.mechatoku.com/ckensho/shousai/cid/503352
https://kensho-news.com/genre/111968/
https://kenshou.club/archives/995726
https://kenshou.club/archives/996690
https://kensho-news.com/genre/112026/
https://knata.jp/main/detail/64874
https://knata.jp/main/detail/64747
https://superprofitnews.main.jp/archives/73347`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
for (const u of U) {
  const h = new URL(u).host; if (stop.has(h)) { console.log('##', u, '読まない（この所は断られた）'); continue; }
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
    const b = Buffer.from(await r.arrayBuffer()), cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
    let t = new TextDecoder(cs).decode(b); if (r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery/i.test(t)) stop.add(h);
    const title = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim();
    const og = (t.match(/og:description["'][^>]*content=["']([^"']*)/i) || [])[1] || '';
    t = t.replace(/<(script|style|nav)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<a\b[^>]*href=["'](https?:[^"'#]+)["'][^>]*>/gi, (m, h2) => new URL(u).host === (h2.split('/')[2] || '') ? ' ' : ` [${h2.slice(0, 110)}] `).replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&emsp;/g, ' ').replace(/&amp;/g, '&');
    const L = t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x && !/doubleclick|amazon-adsystem|valuecommerce|a8\.net|facebook\.com|line\.me\/R/.test(x)), mk = { 'runnet.jp': /応募|期間/, 'ex-maniacs.tv-asahi.co.jp': /応募/, 'online-store.jvckenwood.com': /キーワード|応募/, 'www.daytona-park.com': /応募|期間/, 'www.fct.co.jp': /応募|クイズ/, 'www.volvocars.com': /応募/, 'www.volkswagen.co.jp': /応募/, 'www.kurasushi.co.jp': /キャンペーン期間|応募方法/, 'www.nara-np.co.jp': /会員|応募/, 'www.crank-in.net': /応募/, 'www.abn-tv.co.jp': /ウォリアーズ|応募/, 'www.myufm.jp': /もみの木/, 'social.ja-kyosai.or.jp': /応募/, 'fujimaki-select.com': /応募する|応募規約|応募期間|応募条件|当選/, 'www.sun-tv.co.jp': /佐賀|応募/, 'www.yayoiken.com': /応募/, 'www.mechatoku.com': /^【賞品等】/, 'kensho-everyday.com': /^当選賞品|応募条件/, 'choyakudatu.com': /応募方法|応募期間|締切|締め切り/, 'www.chance.com': /応募|賞品/, 'knata.jp': /応募|締切/, 'kenshou.club': /応募方法|締切|賞品/, 'freebietrail.com': /応募|締切/, 'ke-ma.net': /応募/, 'www.ken-kaku.com': /応募方法|応募締切|締切|〆切/, 'kensho-news.com': /応募方法|締切/, 'www.shinobin.com': /応募|締切/ }[h];
    const i0 = Math.max(0, L.findIndex(x => (h === 'www.mechatoku.com' ? /^【賞品等】/ : /応募方法|応募条件|応募資格|応募期間|当選賞品|賞品内容|応募締切|締切日/).test(x)) - (h === 'www.mechatoku.com' ? 0 : 4));
    console.log(`## ${u}\n状態 ${r.status}・${title}\n説明 ${og.slice(0, 250)}\n` + L.slice(i0, i0 + 34).map(x => ' - ' + x.slice(0, 190)).join('\n'));
  } catch (e) { console.log('##', u, '読めない', e.name, e.message); }
  await w(2000);
}
