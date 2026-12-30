// 懸賞の紹介ページを1回ずつ読み、賞品・締切・応募方法の行だけを出す（手で動かす時だけ）。1件2秒。403・429・確認の画面が出た所は、その後は読まない
const U = `https://www.mechatoku.com/ckensho/shousai/cid/503347
https://www.mechatoku.com/ckensho/shousai/cid/503301
https://www.mechatoku.com/ckensho/shousai/cid/503249
https://www.mechatoku.com/ckensho/shousai/cid/503248
https://www.mechatoku.com/ckensho/shousai/cid/503246
https://www.mechatoku.com/ckensho/shousai/cid/502599
https://kensho-news.com/genre/111747/
https://kensho-news.com/genre/86501/
https://kensho-news.com/genre/111970/
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149849
https://kensho-everyday.com/archives/296947
https://www.kurasushi.co.jp/topic/009331.html
https://www.ken-kaku.com/cgi-bin/present/present.cgi?id=12149704
https://fujimaki-select.com/apply.html?id=APPLY6&bno=fb`.split('\n'), stop = new Set(), w = ms => new Promise(r => setTimeout(r, ms));
for (const u of U) {
  const h = new URL(u).host; if (stop.has(h)) { console.log('##', u, '読まない（この所は断られた）'); continue; }
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
    const b = Buffer.from(await r.arrayBuffer()), cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
    let t = new TextDecoder(cs).decode(b); if (r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery/i.test(t)) stop.add(h);
    const title = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim();
    t = t.replace(/<(script|style|nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
    const L = t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean), K = /応募|締切|締め切り|期間|賞品|景品|当選|名様|フォロー|リポスト|いいね|購入|レシート|LINE|アプリ|会員|クイズ|アンケート|対象|フォーム|ハッシュタグ|投稿|コメント/;
    const S = [...new Set(L.filter(x => K.test(x)).map(x => x.slice(0, 170)))].slice(0, 26);
    console.log(`## ${u}\n状態 ${r.status}・${title}\n` + S.map(x => ' - ' + x).join('\n'));
  } catch (e) { console.log('##', u, '読めない', e.name, e.message); }
  await w(2000);
}
