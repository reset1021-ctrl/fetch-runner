// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://atari-ba.com/campaign/d2db6be4-13f4-4435-a69a-a013eaa6ec25
https://atari-ba.com/campaign/d754d0dd-aa27-4613-b7d5-0cf13d83bef1
https://atari-ba.com/campaign/3fa608c7-b3f7-44f6-b855-b1dc5258c853
https://atari-ba.com/campaign/06b84e2b-410c-436e-8c0b-b7cd48b557e8
https://atari-ba.com/campaign/8df83d1b-4e8b-44f3-93aa-4ec99fb16ad4
https://atari-ba.com/campaign/a775f22a-460c-4698-be27-d7305b79fe7d
https://atari-ba.com/campaign/cfc2cbc1-82b1-4dec-a8f3-e72870f6d291
https://atari-ba.com/campaign/2e6ead8c-5dfd-408b-a854-80c496d56d6e
https://kenshou.club/archives/985451
https://www.appare.com/search-category.cgi?links=341366
https://www.mechatoku.com/ckensho/shousai/cid/502303
https://www.mechatoku.com/ckensho/shousai/cid/502302
https://www.mechatoku.com/ckensho/shousai/cid/502444
https://kenshou.club/archives/986236
https://sikyohin-magazine.com/archives/3305
https://www.appare.com/search-category.cgi?links=341376
https://www.mechatoku.com/ckensho/shousai/cid/502566
https://kenshou.club/archives/990364
https://www.mechatoku.com/ckensho/shousai/cid/502630
https://www.mechatoku.com/ckensho/shousai/cid/502629
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149851
https://freebietrail.com/ja/opportunities/asahi-gf-amano-miso-2026-12/
https://www.appare.com/search-category.cgi?links=341417
https://kensho-techo.hibibako.com/c/shindan-tosho-card-2026-12
https://kenshou.club/archives/288961
https://lucky.jp/rdou.php?oid=4780
https://kensho-techo.hibibako.com/c/plus-decorush-fukkokugara-vote-10names-20270105
https://kensho-techo.hibibako.com/c/jejuair-amazon-5000-2026-12
https://kensho-everyday.com/archives/297761
https://www.lawson.co.jp/lab/campaign/mrsgreenapple/
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12148646
https://kensho-everyday.com/archives/287222
https://www.mechatoku.com/ckensho/shousai/cid/502967
https://www.mechatoku.com/ckensho/shousai/cid/502966
https://www.mechatoku.com/ckensho/shousai/cid/502950
https://www.mechatoku.com/ckensho/shousai/cid/502948
https://www.mechatoku.com/ckensho/shousai/cid/502944
https://www.mechatoku.com/ckensho/shousai/cid/502943
https://www.mechatoku.com/ckensho/shousai/cid/502942
https://kensho-news.com/genre/111347/
https://www.moranbong.co.jp/knowenjoy/detail/12083.html
https://www.mechatoku.com/ckensho/shousai/cid/503047
https://www.mechatoku.com/ckensho/shousai/cid/503029
https://www.mechatoku.com/ckensho/shousai/cid/503028
https://www.mechatoku.com/ckensho/shousai/cid/503022
https://www.mechatoku.com/ckensho/shousai/cid/503019
https://www.mechatoku.com/ckensho/shousai/cid/503018
https://prtimes.com/main/html/rd/p/000003515.000047877.html
https://www.value-press.com/pressrelease/387467
https://www.mechatoku.com/ckensho/shousai/cid/503123
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149580
https://kensho-everyday.com/archives/230064
https://travel.watch.impress.co.jp/docs/news/2167751.html
https://www.mechatoku.com/ckensho/shousai/cid/503173
https://www.mechatoku.com/ckensho/shousai/cid/503156
https://www.shinobin.com/post/1262
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149156
https://kensho-everyday.com/archives/298646
https://kensho-everyday.com/archives/296855
https://atari-ba.com/campaign/d0778ee8-30b6-47dc-94a8-bb39f87141f2
https://www.mechatoku.com/ckensho/shousai/cid/503222
https://www.mechatoku.com/ckensho/shousai/cid/503212
https://www.mechatoku.com/ckensho/shousai/cid/503244
https://superprofitnews.main.jp/archives/73263
https://kensho-everyday.com/archives/299255
https://kensho-everyday.com/archives/299292
https://kensho-everyday.com/archives/297767
https://superprofitnews.main.jp/archives/16241
https://superprofitnews.main.jp/archives/34246
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149651
https://kensho-everyday.com/archives/296230
https://www.mechatoku.com/ckensho/shousai/cid/503364
https://www.mechatoku.com/ckensho/shousai/cid/503361
https://www.mechatoku.com/ckensho/shousai/cid/503354
https://www.mechatoku.com/ckensho/shousai/cid/503346
https://www.mechatoku.com/ckensho/shousai/cid/503340
https://www.shinobin.com/post/5468
https://kensho-everyday.com/archives/293047
https://www.shinobin.com/post/5486
https://knata.jp/main/detail/64816
https://lucky.jp/rdou.php?oid=35086
https://knata.jp/main/detail/64881
https://knata.jp/main/detail/64803
https://knata.jp/main/detail/64760
https://knata.jp/main/detail/64775
https://knata.jp/main/detail/64851
https://kensho-everyday.com/archives/299488
https://kensho-everyday.com/archives/287458
https://knata.jp/main/detail/64738
https://knata.jp/main/detail/64780
https://kensho-everyday.com/archives/291272
https://knata.jp/main/detail/64837
https://knata.jp/main/detail/64901
https://superprofitnews.main.jp/archives/73345
https://id.san-ei-corp.co.jp/survey/entry/543`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
