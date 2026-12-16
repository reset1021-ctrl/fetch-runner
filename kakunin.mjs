// 最安確認（クラウド版・12/12 ClaudeとMuseで合意）。Museの check.mjs と同じ判定。
// 入力：生データの表の「最安_キュー」「最安_対象」「最安_既存」（Apps Script が写す）
// 出力：「最安_結果」（確かめた記録）と「最安_送信待ち」（入口へは Apps Script が入れる）
// 決まり：1件ごとに2.5秒あける／403・429はすぐ止める（迂回しない）／24時間以内に確かめた品番はとばす／自分の出品は数えない
// 原価などの中身は記録（ログ）に出さない（公開リポジトリのため）。件数だけ出す。
import { append, readRange } from './sheets.mjs';
import { decide, sameProduct, N } from './send-queue.mjs';
const MY_BUYER = '12885206';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    return { st: r.status, body: r.status === 200 ? await r.text() : '' };
  } catch (e) { return { st: e.name === 'TimeoutError' ? 'timeout' : 'err', body: '' }; }
}
// 色番号などを省いて書いた、同じ品番らしい出品か（12/16 GUCCI 837280AAE38 5753 を最安と数えたが、837280AAE38 とだけ書いた安い出品があった）。
// 続きに別の色番号が書いてある物は、色違いなので数えない
export function shortCode(txt, code) {
  const key = N(code), w = String(txt || '').split(/[¥￥]/)[0].normalize('NFKC').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean), least = Math.max(6, Math.ceil(key.length * 0.6));
  for (let i = 0; i < w.length; i++) for (let j = i, t = ''; j < Math.min(w.length, i + 3); j++) { t += w[j]; if (t.length >= key.length || !key.startsWith(t)) break; if (t.length < least || !/\d/.test(t)) continue;
    const rest = key.slice(t.length), n = w[j + 1] || ''; if (n && rest.startsWith(n)) continue; if (n && n.length === rest.length && /\d/.test(n)) continue; return true; }
  return false;
}
export function buymaSearch(html, code, brand) {
  const key = N(code); const xs = []; let near = 0;
  for (let b of html.split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1)) {
    b = b.split(/<\/li>\s*<li[^>]*class="[^"]*\bproduct\b/)[0];
    if (b.includes('/buyer/' + MY_BUYER)) continue;
    const txt = b.replace(/<[^>]+>/g, ' ').replace(/&yen;/g, '¥').replace(/\s+/g, ' ');
    const m = txt.match(/¥\s?([\d,]+)\s*送料込/); if (!m) continue; if (!N(txt).includes(key)) { const p = +m[1].replace(/,/g, ''); if ((!near || p < near) && brand && N(txt).includes(N(brand)) && shortCode(txt.replace(/^.*?商品情報を編集/, ''), code)) near = p; continue; }
    const same = sameProduct(txt, code, brand);
    if (!same.ok || same.reason !== '品番・ブランド一致') continue;
    const sm = b.match(/class="product_Buyer">\s*<a[^>]*>([^<]+)</);  // 12/12 product_Buyerwrap（ブランド欄）に先に当たって空になっていたのを直した
    xs.push({ p: +m[1].replace(/,/g, ''), shop: sm ? sm[1].trim() : '', same });
  }
  xs.sort((a, b) => a.p - b.p);
  return xs.length ? { min: xs[0].p, cnt: xs.length, shop: xs[0].shop, same: xs[0].same, near } : { min: '', cnt: 0, shop: '', same: { ok: false, reason: '競合なし' }, near };
}
export async function kakunin(RAW, say, leftMs) {
  const q0 = await readRange(RAW, "'最安_キュー'!A2:J");
  // 新しい周期から順に回す（今の周期が終われば古い周期へ。12/12 14:26 Museと合意）
  const day = c => (String(c).match(/\d{8}/) || [''])[0];
  const q = q0.slice().sort((a, b) => day(b[0]).localeCompare(day(a[0])) || String(b[0]).localeCompare(String(a[0])) || (Number(b[6] || 0) - Number(a[6] || 0)) || (Number(b[7] || 0) - Number(a[7] || 0)));
  const cyc = q.length ? q[0][0] : '';
  if (!q.length) return say('最安確認：キューが空（Apps Script の読み込み待ち）');
  const targets = new Map();
  for (const r of await readRange(RAW, "'最安_対象'!A2:I"))
    targets.set(r[0], { store: r[1], sku: r[2], brand: r[3], name: r[4], url: r[5], src_price: r[6], cur: r[7], cost: r[8] });
  const existing = new Set((await readRange(RAW, "'最安_既存'!A2:A")).map(r => r[0]));
  const RH = ['品番(正規化)', '品番', '他店最安', '件数', '最安の店', '時刻(ms)', '時刻(JST)'];
  const recent = new Set((await readRange(RAW, "'最安_結果'!A2:F")).map(r => String(r[0])));  // 一度確かめた品番はとばす（check.mjs の進捗ファイルと同じ役目）
  const qrow = new Map(q.map(r => [N(r[1]), r]));
  const seen = new Set();
  const codes = q
    .map(r => String(r[1])).filter(c => { const k = N(c); if (!k || seen.has(k) || recent.has(k)) return false; seen.add(k); return true; });
  say(`最安確認：先頭の周期 ${cyc}・キュー ${q.length}行・対象一覧 ${targets.size}件・既存 ${existing.size}件 → この回の候補 ${codes.length}件`);
  const st = {}; let buf = [], sq = [], done = 0, added = 0, why = '対象を回り切った', consErr = 0; const queued = new Set();
  const flush = async () => {
    if (buf.length) { await append(RAW, '最安_結果', RH, buf); buf = []; }
    if (sq.length) { await append(RAW, '最安_送信待ち', null, sq); sq = []; }
  };
  for (const c of codes) {
    if (leftMs() < 40000) { why = 'この回の時間切れ'; break; }
    const g = await get(`https://www.buyma.com/r/${encodeURIComponent(c)}/`);
    st[g.st] = (st[g.st] || 0) + 1;
    if (g.st === 403 || g.st === 429) { why = `BUYMA が ${g.st} → 止めた（迂回しない）`; break; }
    if (g.st === 'err' || g.st === 'timeout') { if (++consErr >= 5) { why = '接続エラーが続いた → 止めた'; break; } await sleep(2500); continue; }
    consErr = 0;
    if (g.st === 200) {
      const qr = qrow.get(N(c));
      const t = targets.get(N(c)) || (qr ? { store: qr[2], sku: c, brand: qr[3], name: qr[4], url: qr[5] } : null);
      const r = buymaSearch(g.body, c, t && t.brand);
      buf.push([N(c), c, r.min, r.cnt, r.shop, Date.now(), jst()]); done++;
      const d = decide(t, r, existing, queued, jst());
      if (d) { queued.add(d.mgmt); sq.push(d.row); added++; }
    } else buf.push([N(c), c, '', 0, '応答' + g.st, Date.now(), jst()]);
    if (buf.length >= 25) await flush();
    await sleep(2500);
  }
  await flush();
  say(`最安確認：確かめた ${done}件・送信待ちへ ${added}件（応答の番号別 ${JSON.stringify(st)}）／${why}`);
}
