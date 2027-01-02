// 条件をまだ読めていない懸賞の公式ページを1回ずつ読み、応募の条件の行を長めに出す（手で動かす時だけ）。3秒に1件。403・429・確認の画面が出た所は、その後は読まない
import { execSync } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const U = `3361 https://www.kingjim.co.jp/news/detail/campaign/261222cp.pdf
3343 https://www.hbc.co.jp/tv/eventcp/article.html?id=27083
4323 https://www.jaaf.or.jp/news/article/24474/
4101 https://www.tabirai.net/hotel/okinawa/info/hotel147000386/special-renaissance-okinawa-monitor/
2537 https://www.lawson.co.jp/lab/campaign/mrsgreenapple/
3570 https://www.lawson.co.jp/lab/campaign/vspo/xpost.html
4564 https://www.poplar.co.jp/topics/69334.html
4577 https://www.crank-in.net/present/196153
4702 https://www.gu-global.com/jp/ja/sampling-campaign
4439 https://www.asahi-gf.co.jp/
3735 https://kensho-everyday.com/archives/230064
4473 https://kensho-everyday.com/archives/296230
648 https://www.appare.com/search-category.cgi?links=341366
4689 https://knata.jp/main/detail/64775
4687 https://knata.jp/main/detail/64803
4686 https://knata.jp/main/detail/64881
3342 https://www.mechatoku.com/ckensho/shousai/cid/502967
2974 https://www.help-note.com/hc/ja/articles/65383552013849
1873 https://campaign.meiji.co.jp/
1871 https://www.theory.co.jp/styling/theory_and_uniqlo/
4757 https://superprofitnews.main.jp/archives/73308`.split('\n').map(l => l.split(' ')), stop = new Set();
for (const [n, u] of U) { const h = new URL(u).host; if (stop.has(h)) { console.log('##', n, '読まない'); continue; }
  try { const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }), b = Buffer.from(await r.arrayBuffer());
    const cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8'; let t;
    if (/pdf/.test(r.headers.get('content-type') || '')) { writeFileSync('a.pdf', b); execSync('which pdftotext || sudo apt-get install -y -qq poppler-utils >/dev/null 2>&1'); t = execSync('pdftotext -layout a.pdf -').toString(); } else t = new TextDecoder(cs).decode(b);
    const bad = r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery/i.test(t); if (bad) stop.add(h);
    t = t.replace(/<(script|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi, (m, x) => /form|entry|apply|oubo|present|campaign|monitor|survey|enq/i.test(x) ? ` [${x.slice(0, 120)}] ` : ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&emsp;/g, ' ').replace(/&amp;/g, '&');
    const L = [...new Set(t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length > 3))];
    console.log(`## ${n} ${u} 状態 ${r.status} ${bad ? '断られた' : ''}\n` + L.filter(x => /応募|締切|〆切|会員|ログイン|購入|買|レシート|キーワード|アプリ|LINE|フォロー|ポスト|期間|まで|終了|対象|在住|フォーム|アンケート|無料|抽選|Ponta|\[/.test(x)).slice(0, 34).map(x => ' - ' + x.slice(0, 230)).join('\n'));
  } catch (e) { console.log('##', n, u, '読めない', e.name); } await new Promise(r => setTimeout(r, 3000)); }
