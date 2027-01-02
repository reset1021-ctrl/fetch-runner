// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://atari-ba.com/campaign/b8dd796d-77b1-4900-8883-db77acd15a7c
https://atari-ba.com/campaign/9c01bddd-e671-4c7c-83ae-61521cf0e236
https://atari-ba.com/campaign/76005254-3d99-43db-8f03-e53078bcdb26
https://atari-ba.com/campaign/44b2c90a-19df-40b6-9f94-a6bc6b527ce8
https://atari-ba.com/campaign/d59c1c94-0168-4949-bb2c-3fe0b7a7905e
https://atari-ba.com/campaign/5fc006d1-e837-4b01-9055-937cbfc91f1e
https://atari-ba.com/campaign/40c901fd-3e53-41e0-9e89-33bdfe8befd2
https://atari-ba.com/campaign/f725842b-a779-4282-a5a6-b4e5605d105d
https://atari-ba.com/campaign/4e2d413d-4b47-47f2-8c55-67a69cc6110d
https://atari-ba.com/campaign/a37fdccd-dc56-4a6f-93c4-5af770a02bfe
https://atari-ba.com/campaign/3b77510e-3fb4-4227-a1a6-6103e45cfa4d
https://atari-ba.com/campaign/7e586b2a-b7f7-49f2-a4ff-a15f2967bdc6
https://ken-kaku.com/cgi-bin/present/present.cgi?id=42149744
https://atari-ba.com/campaign/63a909c7-2740-4c24-8568-7210c9748f6f
https://atari-ba.com/campaign/754937c8-34a3-42c5-9845-06ee84954cd3
https://kenshou.club/archives/987164
https://www.mechatoku.com/ckensho/shousai/cid/502473
https://kenshou.club/archives/988103
https://atari-ba.com/campaign/544d0619-6451-4303-b7b1-f5620edca62d
https://www.mechatoku.com/ckensho/shousai/cid/502727
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149831
https://www.mechatoku.com/ckensho/shousai/cid/502213
https://www.mechatoku.com/ckensho/shousai/cid/499507
https://www.mechatoku.com/ckensho/shousai/cid/501708
https://www.mechatoku.com/ckensho/shousai/cid/499765
https://www.mechatoku.com/ckensho/shousai/cid/501943
https://www.mechatoku.com/ckensho/shousai/cid/499528
https://kensho-techo.hibibako.com/c/amone-amazon100k-202701
https://www.mechatoku.com/ckensho/shousai/cid/502276
https://www.mechatoku.com/ckensho/shousai/cid/502580
https://www.mechatoku.com/ckensho/shousai/cid/502234
https://lucky.jp/rdou.php?oid=39753
https://kensho-techo.hibibako.com/c/ebara-petitto-nabe-dekapo-cushion-300names-20261117
https://atari-ba.com/campaign/5ec74073-2f86-4b29-8bd1-75759b179016
https://www.mechatoku.com/ckensho/shousai/cid/502751
https://www.mechatoku.com/ckensho/shousai/cid/502823
https://www.mechatoku.com/ckensho/shousai/cid/502801
https://www.mechatoku.com/ckensho/shousai/cid/502800
https://kenshou.club/archives/991721
https://www.mechatoku.com/ckensho/shousai/cid/502883
https://www.mechatoku.com/ckensho/shousai/cid/502882
https://www.mechatoku.com/ckensho/shousai/cid/502869
https://atari-ba.com/campaign/c03f046e-5ac4-4317-bce1-568e45845380
https://kensho-news.com/genre/111207/
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149404
https://kensho-news.com/genre/111363/
https://www.mechatoku.com/ckensho/shousai/cid/503024
https://www.mechatoku.com/ckensho/shousai/cid/503021
https://kenshou.club/archives/993473
https://www.shinobin.com/post/48
https://kensho-everyday.com/archives/290752
https://www.mechatoku.com/ckensho/shousai/cid/503225
https://www.mechatoku.com/ckensho/shousai/cid/503224
https://www.mechatoku.com/ckensho/shousai/cid/503223
https://www.atpress.ne.jp/news/1911253
https://www.mechatoku.com/ckensho/shousai/cid/503317
https://www.mechatoku.com/ckensho/shousai/cid/503300
https://www.mechatoku.com/ckensho/shousai/cid/503299
https://www.mechatoku.com/ckensho/shousai/cid/503341
https://www.shinobin.com/post/1509
https://knata.jp/main/detail/64648
https://kenshou.club/archives/996483
https://www.shinobin.com/post/781
https://kensho-everyday.com/archives/299540
https://knata.jp/main/detail/64844
https://knata.jp/main/detail/64748
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149922
https://knata.jp/main/detail/64205
https://superprofitnews.main.jp/archives/73308
https://knata.jp/main/detail/64880
https://knata.jp/main/detail/64776
https://id.san-ei-corp.co.jp/survey/entry/545`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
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
