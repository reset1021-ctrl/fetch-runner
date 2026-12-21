// 最安確認（クラウド版・12/12 ClaudeとMuseで合意）。Museの check.mjs と同じ判定。
// 入力：生データの表の「最安_キュー」「最安_対象」「最安_既存」（Apps Script が写す）
// 出力：「最安_結果」（確かめた記録）と「最安_送信待ち」（入口へは Apps Script が入れる）
// 決まり：1件ごとに2.5秒あける／403・429はすぐ止める（迂回しない）／24時間以内に確かめた品番はとばす／自分の出品は数えない
// 原価などの中身は記録（ログ）に出さない（公開リポジトリのため）。件数だけ出す。
import { append, readRange } from './sheets.mjs';
import { decide, N } from './send-queue.mjs';
import { NO_FETCH, guardGet } from './no-fetch.mjs';   // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）
import { recheckForm1, colorWordsOf, colorKept, unionRivals, colorFieldKept, ownColors } from './form1.mjs';
const MY_BUYER = '12885206';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
async function getRaw(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    return { st: r.status, body: r.status === 200 ? await r.text() : '' };
  } catch (e) { return { st: e.name === 'TimeoutError' ? 'timeout' : 'err', body: '' }; }
}
// 試し実行（PRESENCE_NO_FETCH=1）では外へ出ずに「取得なし（試し）」の印を返す（no-fetch.mjs）
const get = guardGet(getRaw);
// 商品ページ等の取得はこの部品を入口間で共有する（色の欄で照らす段の追加取得にも使う）
export { get as fetchBuymaPage };
// 色番号などを省いて書いた、同じ品番らしい出品か（12/16 GUCCI 837280AAE38 5753 を最安と数えたが、837280AAE38 とだけ書いた安い出品があった）。
// 続きに別の色番号が書いてある物は、色違いなので数えない
export function shortCode(txt, code) {
  const key = N(code), w = String(txt || '').split(/[¥￥]/)[0].normalize('NFKC').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean), least = Math.max(6, Math.ceil(key.length * 0.6));
  for (let i = 0; i < w.length; i++) for (let j = i, t = ''; j < Math.min(w.length, i + 3); j++) { t += w[j]; if (t.length >= key.length || !key.startsWith(t)) break; if (t.length < least || !/\d/.test(t)) continue;
    const rest = key.slice(t.length), n = w[j + 1] || ''; if (n && rest.startsWith(n)) continue; if (n && n.length === rest.length && /\d/.test(n)) continue; return true; }
  return false;
}
// 12/16 21:50 直し。品番のページ（/r/品番/）には、BUYMAが同じ品番で登録されていると見た出品だけが並ぶ。前の形には穴が3つあった
//  ①題名に品番が書いていない出品（大半）を数えていなかった ②ページの下に出る品番のせいで、一番後ろの1件だけを必ず数えていた ③「&」が &amp; のままで、DOLCE & GABBANA がいつも「他店なし」になった
// 今は、並んだ出品のうち、ブランドが同じ物か、題名に品番がある物を全部数える。品番が10文字以上なら別の商品とは重ならないので、ブランド名の書き方が違っても数える（MM6 と Maison Margiela など）。自分の出品は数えない
export const V2 = -2;   // 「色番号を省いた出品の最安」の欄に入れる印。新しい数え方で確かめた結果だけに付く
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export function sameBrand(a, b) { const x = N(dec(a).normalize('NFKC')), y = N(dec(b).normalize('NFKC')); return !!x && !!y && (x.includes(y) || y.includes(x) || (x.length >= 5 && x.slice(0, 5) === y.slice(0, 5))); }
export function buymaSearch(html, code, brand, origColors) {
  const key = N(code), xs = [];
  for (const b of String(html).split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1)) {
    const tag = (b.match(/<div[^>]*class="product_img[^"]*"[^>]*>/) || [])[0]; if (!tag) continue;
    const at = k => (tag.match(new RegExp('\\s' + k + '="([^"]*)"')) || [])[1] || '', p = Number(at('price')), bu = b.match(/class="product_Buyer">\s*<a[^>]*href="\/buyer\/(\d+)[^"]*"[^>]*>([^<]+)</) || []; if (!p || bu[1] === MY_BUYER) continue;
    const inName = N(dec(at('syo_name')).normalize('NFKC')).includes(key); if (!inName && brand && key.length < 10 && !sameBrand(at('brand_name'), brand)) continue;
    const idm = b.match(/item-id="(\d+)"/) || b.match(/\/item\/(\d+)\//);
    xs.push({ p, shop: bu[2] ? dec(bu[2]).trim() : '', same: { ok: true, reason: '品番・ブランド一致' }, nm: dec(at('syo_name')), id: idm ? idm[1] : '' });
  }
  // 形①の時だけ（origColors が渡された時）: 色が元の商品と合う物だけを数える。
  // 競合が出たのに色が合う物が1件も無ければ null を返す（呼び出し側は「確かめられなかった」にする）
  if (origColors) {
    if (xs.length) {
      const kept = colorKept(xs, origColors, x => x.nm);
      if (!kept.length) return null;
      xs.length = 0; xs.push(...kept);
    }
  }
  xs.sort((a, b) => a.p - b.p);
  return xs.length ? { min: xs[0].p, cnt: xs.length, shop: xs[0].shop, same: xs[0].same, near: V2, list: xs } : { min: '', cnt: 0, shop: '', same: { ok: false, reason: '競合なし' }, near: V2, list: [] };
}
// 色の欄で照らす段（buymaSearch がタイトルの色で全落ちして null を返した時だけ使う）。
// 色で絞らない全競合を取り直し、各競合の商品ページの色の欄で照らす。
// 戻り値： 色の欄で合う競合があれば buymaSearch と同じ形の結果／無ければ null（＝確かめられなかった）／
// 追加取得で 403・429 が出たら { stop: その値 }（recheckForm1 が当日停止に乗せる）。
export async function colorFieldFallback(html, code, brand, origColors, { fetchPage, pace } = {}) {
  const all = buymaSearch(html, code, brand);
  if (!all.cnt) return null;
  const cf = await colorFieldKept(all.list, origColors, {
    urlOf: x => x.id ? `https://www.buyma.com/item/${x.id}/` : '',
    fetchPage: fetchPage || get, pace });
  if (cf.stop) return { stop: cf.stop };
  if (!cf.kept.length) return null;
  const kept = cf.kept.slice().sort((a, b) => a.p - b.p);
  // 色の欄の段は安い順に開いて最初に合った物で止めるため、ここの cnt は全件数ではなく
  // 「1以上」の下限。未確認の競合が残ったまま止めた時は cntEarly を付けて分かるようにする
  return { min: kept[0].p, cnt: kept.length, shop: kept[0].shop, same: kept[0].same, near: V2, list: kept, ...(cf.early ? { cntEarly: true } : {}) };
}

// 元の形の結果と、形①で色が合った競合の結果を合わせる（同じ出品は重ねて数えず、
// 両方の中で一番安い物を最安とする。2026-12-21 Claude検証の規則変更）
export function mergeSearchResults(r, f1r) {
  const u = unionRivals(r.list || [], f1r.list || [], x => (x.nm || '') + '|' + (x.shop || '') + '|' + x.p, x => x.p);
  if (!u.cheapest) return r;
  return { min: u.min, cnt: u.cnt, shop: u.cheapest.shop, same: u.cheapest.same, near: V2, list: u.list };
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
  if (NO_FETCH) return say(`最安確認：試し（取得なし）・取得が必要な候補 ${codes.length}件は取りに行かず未処理（PRESENCE_NO_FETCH=1）`);
  const st = {}; let buf = [], sq = [], done = 0, added = 0, why = '対象を回り切った', consErr = 0; const queued = new Set();
  const f1 = { found: 0, none: 0, unknown: 0, merged: 0 };   // 形①での確かめ直しの内訳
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
    const qr = qrow.get(N(c));
    const t = targets.get(N(c)) || (qr ? { store: qr[2], sku: c, brand: qr[3], name: qr[4], url: qr[5] } : null);
    let r = g.st === 200 ? buymaSearch(g.body, c, t && t.brand) : null;
    // 形①（色番号などを外した形）でも確かめる。元の形で競合なし（200で0件、または404）なら
    // 形①の結果で「競合なし」を確定し、形①の取得が失敗したら記録しない（次周期に確かめ直す）。
    // 元の形で競合がいた物は、形①で色が合う競合が見つかれば両方の中で一番安い物を最安にし、
    // 形①が作れない・取れなくても元の形の結果をそのまま残す（見えた競合を捨てない）。
    // 2026-12-21 検証で半数に競合がいた／同日 Claude検証の規則変更
    if (g.st === 404 || r) {
      const hadRivals = !!(r && r.cnt);
      const rc = await recheckForm1({ sku: c, pace: () => sleep(2500),
        check: f => get(`https://www.buyma.com/r/${encodeURIComponent(f)}/`),
        parse: async (b, f) => {
          const oc = ownColors({ sku: c, name: t && t.name }).colors;   // 自分の色は ownColors 経由（土台が無い対象なのでタイトル経路。土台を持つ対象が来たら自動で土台が正になる）
          const r1 = buymaSearch(b, f, t && t.brand, oc);
          if (r1) return r1;
          // タイトルの色で全落ち → 競合の商品ページの色の欄で照らす（2026-12-21）
          return await colorFieldFallback(b, f, t && t.brand, oc, { fetchPage: get, pace: () => sleep(2500) });
        } });
      if (rc.kind === 'stop') { why = `BUYMA が ${rc.st} → 止めた（迂回しない）`; break; }
      if (hadRivals) {
        if (rc.kind === 'found') { f1.merged++; r = mergeSearchResults(r, rc.result); }
      } else {
        if (rc.kind === 'unknown') { f1.unknown++; await sleep(2500); continue; }
        if (rc.kind === 'found') { f1.found++; r = rc.result; }
        else if (rc.kind === 'none') f1.none++;
      }
    }
    if (r) {
      buf.push([N(c), c, r.min, r.cnt, r.shop, Date.now(), jst()]); done++;
      const d = decide(t, r, existing, queued, jst());
      if (d) { queued.add(d.mgmt); sq.push(d.row); added++; }
    } else buf.push([N(c), c, '', 0, '応答' + g.st, Date.now(), jst()]);
    if (buf.length >= 25) await flush();
    await sleep(2500);
  }
  await flush();
  say(`最安確認：確かめた ${done}件・送信待ちへ ${added}件（応答の番号別 ${JSON.stringify(st)}）／形①の確かめ直し：見つけた ${f1.found}件・なし ${f1.none}件・確かめられず記録しなかった ${f1.unknown}件・元の競合と合わせて最安を取り直した ${f1.merged}件／${why}`);
}
