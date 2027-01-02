// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149580
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149156
https://www.appare.com/search-category.cgi?links=341366
https://kenshou.club/archives/288961
https://www.lawson.co.jp/lab/campaign/mrsgreenapple/
https://www.tabirai.net/hotel/special/experience/
https://www.mechatoku.com/ckensho/shousai/cid/502967
https://www.hbc.co.jp/tv/eventcp/article.html?id=27083
https://www.abn-tv.co.jp/present/suumo/
https://www.kingjim.co.jp/news/detail/campaign/261222cp.pdf
https://www.kankou-kiso.com/2026/12/22/ontake-present-campaign/
https://go-seahorses.jp/news/detail/id=28216
https://www.lawson.co.jp/lab/campaign/vspo/xpost.html
https://www.chiba-tv.com/info/detail/666607
https://member.wacoal.jp/campaigns/19981
https://www.tabirai.net/hotel/okinawa/info/hotel147000386/special-renaissance-okinawa-monitor/
https://one-n-only.jp/contents/1140973
https://www.bs-tvtokyo.co.jp/datapresent2027/
https://t.co/465SF0p4u4
https://www.jaaf.or.jp/news/article/24474/
https://service.smt.docomo.ne.jp/keitai_payment/campaign/pb_ET26005CM1ST4208_2612/
https://www.shinobin.com/post/5486
https://lucky.jp/rdou.php?oid=35086
https://knata.jp/main/detail/64881
https://knata.jp/main/detail/64803
https://knata.jp/main/detail/64775
https://id.san-ei-corp.co.jp/survey/entry/543
https://www.moranbong.co.jp/knowenjoy/detail/12083.html
https://sikyohin-magazine.com/archives/3305
https://kensho-techo.hibibako.com/c/plus-decorush-fukkokugara-vote-10names-20270105
https://m-munashi.com/blogs/mm_news/20261223-x-campaign
https://www.sawanotsuru.co.jp/
https://superprofitnews.main.jp/archives/34246
https://www.poplar.co.jp/topics/69334.html
https://www.crank-in.net/present/196153
https://www.shinobin.com/post/5468
https://www.gu-global.com/jp/ja/sampling-campaign
https://knata.jp/main/detail/64901`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
