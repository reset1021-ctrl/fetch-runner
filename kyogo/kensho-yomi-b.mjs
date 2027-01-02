// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://yomipo.yomiuri.co.jp/present/detail/11277
https://www.kikkoman.com/jp/kiifc/information/fs20270116.html
https://league-one.jp/lp/2026-27season_op_feat/invitation.html
https://www.theory.co.jp/styling/theory_and_uniqlo/
https://www.radionikkei.jp/news/present/present-6305ir-20261207.html
https://www.bs-asahi.co.jp/fish_eat/present/20261216sp/
https://club.tv-osaka.co.jp/present/
https://www.abn-tv.co.jp/present/ebisukou_2026/
https://www.abn-tv.co.jp/present/toranitsubasa_202612/
https://mdpr.jp/news/detail/4894869
https://thetv.jp/present/quarterly/
https://campaign.gindaco.com/gindaco_2026_12/
https://lucky.jp/rdou.php?oid=39753
https://www.ebarafoods.com/`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
