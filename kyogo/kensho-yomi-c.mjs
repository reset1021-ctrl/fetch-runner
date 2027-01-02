// 条件をまだ読めていない懸賞の公式ページを1回ずつ読み、応募の条件の行を長めに出す（手で動かす時だけ）。3秒に1件。403・429・確認の画面が出た所は、その後は読まない
import { execSync } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const U = `120 https://atari-ba.com/campaign/6f3f8a20-058a-4c1f-beb8-30be19c90f9b
132 https://atari-ba.com/campaign/a889768e-cdc5-4acd-a5c9-d4db79c88d99
260 https://atari-ba.com/campaign/367cdfb3-799a-40d0-8766-f1cc7acd4a84
178 https://atari-ba.com/campaign/5f2e7e9d-8593-49f1-88a9-cab64c537911
223 https://atari-ba.com/campaign/45b6b63b-c9d2-4b93-8d69-08f21a638cbb
9 https://atari-ba.com/campaign/d2db6be4-13f4-4435-a69a-a013eaa6ec25
176 https://atari-ba.com/campaign/a775f22a-460c-4698-be27-d7305b79fe7d
26 https://atari-ba.com/campaign/d754d0dd-aa27-4613-b7d5-0cf13d83bef1
4120 https://www.mechatoku.com/ckensho/shousai/cid/503213
4523 https://www.mechatoku.com/ckensho/shousai/cid/503294
1094 https://www.mechatoku.com/ckensho/shousai/cid/502712
2585 https://www.mechatoku.com/ckensho/shousai/cid/502765
3357 https://www.mechatoku.com/ckensho/shousai/cid/502952
4565 https://www.mechatoku.com/ckensho/shousai/cid/503360`.split('\n').map(l => l.split(' ')), stop = new Set();
for (const [n, u] of U) { const h = new URL(u).host; if (stop.has(h)) { console.log('##', n, '読まない'); continue; }
  try { const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (page check program)', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }), b = Buffer.from(await r.arrayBuffer());
    const cs = ((r.headers.get('content-type') || '') + b.subarray(0, 3000).toString('latin1')).match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8'; let t;
    if (/pdf/.test(r.headers.get('content-type') || '')) { writeFileSync('a.pdf', b); execSync('which pdftotext || sudo apt-get install -y -qq poppler-utils >/dev/null 2>&1'); t = execSync('pdftotext -layout a.pdf -').toString(); } else t = new TextDecoder(cs).decode(b);
    const bad = r.status === 403 || r.status === 429 || /cf-chl|captcha-delivery/i.test(t); if (bad) stop.add(h);
    t = t.replace(/<(script|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi, (m, x) => /^http/.test(x) ? ` [${x.slice(0, 120)}] ` : ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|td|th|h\d|dt|dd)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&emsp;/g, ' ').replace(/&amp;/g, '&');
    const L = [...new Set(t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length > 3))];
    console.log(`## ${n} ${u} 状態 ${r.status} ${bad ? '断られた' : ''}\n` + L.filter(x => /応募|締切|〆切|会員|ログイン|購入|買|レシート|キーワード|アプリ|LINE|フォロー|ポスト|期間|まで|終了|対象|在住|フォーム|アンケート|無料|抽選|Ponta|\[|応募条件|ご応募/.test(x) && !/twitter|facebook|amazon|hatena/.test(x)).slice(0, 34).map(x => ' - ' + x.slice(0, 230)).join('\n'));
  } catch (e) { console.log('##', n, u, '読めない', e.name); } await new Promise(r => setTimeout(r, 3000)); }
