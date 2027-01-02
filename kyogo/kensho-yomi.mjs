// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://mainichi.jp/premier/tokutoku/articles/20261125/tk2/00m/100/002000d
https://yomipo.yomiuri.co.jp/present/detail/11216
https://dcam.disney.co.jp/tv/dragonball/index.html
https://www.ktv.jp/unmet2027/campaign/
https://www.kobitos.com/post/cocca202612
https://plus.chunichi.co.jp/present/article/73/25991/
https://www.sut-tv.com/campaign/single/index.php?id=76
https://club.tv-osaka.co.jp/present/?presentID=0000001214&presentKey=h5728567984r5948
https://www.kiss-fm.co.jp/present/apply/1887/
https://www.kiss-fm.co.jp/present/apply/1885/
https://www.umk.co.jp/present/ea56277ab46d22a342279b33b23f05700a7c9dbe.html
https://www.umk.co.jp/mone/news/26982/
https://crea.bunshun.jp/articles/-/60957
https://www.tbs.co.jp/tbsdata/omikuji2027/index.html
https://genki-mama.com/articles/4OBnV
https://kenshou.club/archives/987170
https://kenshou.club/archives/993860
https://kenshou.club/archives/995726
https://kenshou.club/archives/996690
https://kensho-news.com/genre/111351/
https://kensho-news.com/genre/111876/
https://kensho-news.com/genre/111816/
https://kensho-news.com/genre/111968/
https://kensho-everyday.com/archives/299336
https://kensho-everyday.com/archives/299387`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
    const M = /^(kenshou\.club|kensho-news\.com|kensho-everyday\.com)$/.test(h); const i0 = 0, Q = M ? L.filter(x => x.length < 260 && /応募方法[:：]|応募条件|締切[:：]|締め切り|主催|当選人数|フォロー|購入|会員|LINE|\[https?:/.test(x) && !/（\d+）|選択 01|twitter\.com\/(intent|share)|pinterest|hatena|feedly|getpocket/.test(x)) : L.filter(x => /応募|締切|〆切|会員|ログイン|購入|レシート|キーワード|シリアル|アプリ|LINE|フォロー|期間|終了|\[https?:/.test(x) && !/twitter\.com\/(intent|share)/.test(x));
    console.log(`## ${u}\n状態 ${r.status}・${title}\n説明 ${og.slice(0, 250)}\n` + Q.slice(0, 26).map(x => ' - ' + x.slice(0, 190)).join('\n'));
  } catch (e) { console.log('##', u, '読めない', e.name, e.message); }
  await w(2000);
}
