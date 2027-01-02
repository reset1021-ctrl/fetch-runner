// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://atari-ba.com/campaign/92c7c2fc-a3dc-4c7b-a1e5-fabf73496dbf
https://www.mechatoku.com/ckensho/shousai/cid/502397
https://www.knshow.com/list/
https://www.mechatoku.com/ckensho/shousai/cid/502432
https://www.mechatoku.com/ckensho/shousai/cid/502430
https://www.mechatoku.com/ckensho/shousai/cid/502336
https://atari-ba.com/campaign/5b4cf1bf-71f5-4088-a8b7-d71f64c696b4
https://atari-ba.com/campaign/dcacecc2-fe6a-4d77-abd7-327124e5a84b
https://www.mechatoku.com/ckensho/shousai/cid/502485
https://kenshou.club/archives/986738
https://atari-ba.com/campaign/09469ee5-8aee-4bd6-b758-709d72099d44
https://www.mechatoku.com/ckensho/shousai/cid/502530
https://www.mechatoku.com/ckensho/shousai/cid/502529
https://kenshou.club/archives/988112
https://www.mechatoku.com/ckensho/shousai/cid/502522
https://www.appare.com/search-category.cgi?links=341400
https://atari-ba.com/campaign/f08605fe-fef7-4cca-bc20-0bde1ba11cb0
https://atari-ba.com/campaign/b2d3fe1a-326a-4190-b788-6e345a3fbcad
https://sikyohin-magazine.com/archives/5165
https://atari-ba.com/campaign/a4e81a00-6bda-4f29-ae7d-4d96f47878f0
https://www.mechatoku.com/ckensho/shousai/cid/502679
https://kenshou.club/archives/990418
https://freebietrail.com/ja/opportunities/hisamitsu-feitas-quiz-2026-12/
https://atari-ba.com/campaign/2e3b28c0-f9ff-4a38-b6a7-65c6fb5bd518
https://www.appare.com/search-category.cgi?links=341428
https://koubo.jp/contest/402535
https://www.mechatoku.com/ckensho/shousai/cid/502747
https://www.mechatoku.com/ckensho/shousai/cid/502283
https://www.mechatoku.com/ckensho/shousai/cid/495515
https://kensho-techo.hibibako.com/c/markis-fukuoka-momochi-refa-ig-202612
https://kensho-techo.hibibako.com/c/morinaga-angel-okashi-set-20270112
https://koubo.jp/contest/422071
https://koubo.jp/contest/397323
https://kensho-techo.hibibako.com/c/firstbank-isquare-coffee-20261221
https://kensho-techo.hibibako.com/c/ehonnavi-kanshasai-2nd-202612
https://kensho-techo.hibibako.com/c/suntv-izumo-soba-202612
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149663
https://kensho-everyday.com/archives/295196
https://kensho-techo.hibibako.com/c/calbee-jagabee-hokkori-x-20270131
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149603
https://superprofitnews.main.jp/archives/45242
https://kensho-techo.hibibako.com/c/ikenotaira-pocky-countrym-202612
https://kensho-techo.hibibako.com/c/kobitodukan-panno-kandume-202612
https://www.mechatoku.com/ckensho/shousai/cid/502802
https://kenshou.club/archives/991564
https://kenshou.club/archives/991298
https://kensho-news.com/genre/111211/
https://kensho-everyday.com/archives/297120
https://www.present-daio.com/sp/food-drink/agf-fuu/
https://www.mechatoku.com/ckensho/shousai/cid/502954
https://www.mechatoku.com/ckensho/shousai/cid/502949
https://www.value-press.com/pressrelease/387384
https://www.mechatoku.com/ckensho/shousai/cid/503122
https://kenshou.club/archives/993854
https://kensho-news.com/genre/111469/
https://kensho-everyday.com/archives/298983
https://www.atpress.ne.jp/news/6813025
https://superprofitnews.main.jp/archives/73284
https://kenshou.club/archives/993926
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149886
https://kensho-news.com/genre/111725/
https://kensho-news.com/genre/111731/
https://kensho-everyday.com/archives/297533
https://kensho-everyday.com/archives/295789
https://www.mechatoku.com/ckensho/shousai/cid/503215
https://kenshou.club/archives/994775
https://kensho-everyday.com/archives/299273
https://sikyohin-magazine.com/archives/3073
https://kensho-news.com/genre/111878/
https://kensho-everyday.com/archives/294534
https://kensho-everyday.com/archives/297114
https://www.mechatoku.com/ckensho/shousai/cid/503328
https://www.mechatoku.com/ckensho/shousai/cid/503327
https://www.mechatoku.com/ckensho/shousai/cid/503325
https://www.mechatoku.com/ckensho/shousai/cid/503311
https://www.mechatoku.com/ckensho/shousai/cid/503305
https://www.mechatoku.com/ckensho/shousai/cid/503363
https://www.mechatoku.com/ckensho/shousai/cid/503342
https://kenshou.club/archives/996123
https://choyakudatu.com/tvkensyou/kensakuchan-present/
https://prtimes.com/main/html/rd/p/000000689.000013584.html
https://www.shinobin.com/post/2943
https://campfire.co.jp/press/2021/01/08/campfire-commission/`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
