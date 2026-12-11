// THEBS / LN-CC 差分収集（2026-12-10、陽貴「新しい商品だけ開いて値段とかは一覧で一気に拾う。
// 開いた時に一回で全部のデータ引っ張る」）。
//
// 形は3つだけ:
//   ① 商品台帳 L_<店>（台帳専用スプレッドシート）。主キーは店内コード。周回で消さない。
//      不変部（品番・ブランド・商品名・色・カテゴリ・画像・URL）は一度入ったら空値で上書きしない。
//      可変部（値段・定価・在庫・サイズ・時刻・生死）だけが動く。
//   ② 一覧巡回で値段・定価・新着・消滅を出す。LN-CC women+men 408枚 / THEBS 22カテゴリ約1,161枚。
//      実行の持ち時間（最大47分）を跨いでカーソルで続く。1周が終わるまで消滅は確定しないし、
//      失敗した入口のある周では消滅を一切数えない。消滅確定は「完全な周で2回続けて居ない」時だけ。
//   ③ 商品ページは新着と埋め直し対象だけを1商品1回開き、その1回で全項目を台帳へ入れる。
//      S2_<店> は台帳から作る派生ビュー（既存12列のまま）。下流は無改修で読める。
//
// 間隔: LN-CC は従来どおり応答の後に1.5秒。THEBS は robots の Crawl-delay: 10 に合わせ、
// リクエスト開始間隔10.5秒以上（現行の1.5秒はrobotsより速かった）。403/429 はその店を即停止して
// 8時間クールダウンを状態に残す（回避・再試行の詰め・並行増しはしない。同一店内は常に直列）。
import { lnccListing, lnccProduct, thebsListing, thebsProduct } from './incremental-parsers.mjs';

export const LEDGER_H = ['店内コード', '状態', 'URL', 'ブランド', '商品名', '品番全文', '検索キー', '品番(sku)',
  '色', 'カテゴリ', '性別', '画像URL(複数・空白区切り)', 'サイズ別在庫(JSON)', '値段', '定価', '通貨', '在庫',
  '一覧で最後に見た周', '見逃し周数', '商品ページ取得時刻(JST)', '値段取得時刻(JST)', '初出時刻(JST)', 'メモ', '店内補助コード'];
export const LIVE = '生存', SEED = '種', GONE = '一覧外', DEAD = '死亡404';

// 価格帯（売値3万〜15万円相当）の判定は既存の原価計算と同式の近似（順番付け専用。値段そのものは台帳の生値）
//   売値 ≒ (現地価格×為替 + 送料6,000 + 手間賃1,990) × 1.2     EUR 94〜644 / GBP 78〜538 が帯
const FX = { EUR: 181.7, GBP: 217.6, USD: 166.8, JPY: 1 };
export const inBand = r => { const j = (Number(r.price) * (FX[r.currency] || 0) + 7990) * 1.2; return j >= 30000 && j <= 150000; };

const THEBS_CATS = [
  ...['donna', 'uomo'].flatMap(g => ['abbigliamento', 'accessori', 'borse', 'scarpe', 'beauty', 'articoli-casa'].map(c => `${g}/${c}`)),
  ...['bambina', 'bambino'].flatMap(g => ['abbigliamento', 'accessori', 'borse', 'scarpe', 'articoli-casa'].map(c => `${g}/${c}`)),
];
export const SHOPS = {
  'LN-CC': {
    // women+men で現行カタログ全部（sale/new/brands は部分集合の焼き直し。2026-12-10実測）。
    // life/home/music-books は入口URL未実証のため第1版では回さない（種に居る分は台帳に残り、
    // 完全な周2回で「一覧外」になるだけで消えない。入口を実証したらここへ足すだけ）
    entries: ['women', 'men'], perPage: 24, lapEveryH: 12, minStartMs: 0, afterMs: 1500,
    listing: lnccListing, product: lnccProduct, seedMin: 10000, listingAvail: null,
    pageUrl: (e, p) => `https://www.ln-cc.com/en-gb/${e}/${p > 1 ? `?page=${p}` : ''}`,
    idOf: u => (String(u).match(/-([A-Za-z]{3}\d{7}[A-Za-z]{3}(?:_[A-Za-z])?)\.html/) || [])[1] || '',
  },
  'THEBS': {
    entries: THEBS_CATS, perPage: 72, lapEveryH: 20, minStartMs: 10500, afterMs: 0,   // 周の終わりから20時間（周自体が約4時間なので実質1日1周）
    listing: thebsListing, product: thebsProduct, seedMin: 50000,
    // 一覧に在庫項目は無い。居る＝売っている推定で InStock とし、商品ページを開いた時に正す
    listingAvail: 'InStock',
    pageUrl: (e, p) => `https://www.thebs.com/it/${e}${p > 1 ? `/page/${p}` : ''}`,
    idOf: u => (String(u).match(/-(\d{4,})$/) || [])[1] || '',
  },
};
export const INCREMENTAL_SHOPS = Object.keys(SHOPS);
const COOLDOWN_H = 8;          // 403/429 の後の休み（speedupパッチの shopify ガードと同値）
const RESERVE_MIN = 4;         // 台帳＋S2 の書き込みに残す時間（ジョブ上限58分−MAX_MIN50分の余白も後ろにある）
const MISS_TO_GONE = 2;        // 完全な周で何回続けて居なかったら一覧外か（境界ずれの取りこぼし1回では殺さない）

// ---- 台帳の行 ⇄ オブジェクト ----
const F = ['id', 'status', 'url', 'brand', 'name', 'codeFull', 'searchKey', 'sku', 'color', 'category', 'gender',
  'images', 'sizes', 'price', 'listPrice', 'currency', 'avail', 'seenLap', 'miss', 'productAt', 'priceAt', 'firstAt', 'memo', 'aux'];
export const rowToObj = r => Object.fromEntries(F.map((k, i) => [k,
  k === 'images' ? String(r[i] || '').split(' ').filter(Boolean)
  : k === 'sizes' ? (() => { try { return JSON.parse(r[i] || '[]'); } catch { return []; } })()
  : ['seenLap', 'miss'].includes(k) ? Number(r[i] || 0) : (r[i] ?? '')]));
export const objToRow = o => F.map(k => k === 'images' ? (o.images || []).join(' ')
  : k === 'sizes' ? ((o.sizes || []).length ? JSON.stringify(o.sizes) : '') : (o[k] ?? ''));
const blank = id => ({ ...Object.fromEntries(F.map(k => [k, ''])), id, images: [], sizes: [], seenLap: 0, miss: 0 });

// メモは空白区切りの札（種 / セール / 配送=NOT_JP / ats=3 / 失敗=2 …）。同じ頭の札は置き換える
export function setMemo(o, add) {
  const toks = new Map(String(o.memo || '').split(' ').filter(Boolean).map(t => [t.split('=')[0], t]));
  for (const t of String(add || '').split(' ').filter(Boolean)) toks.set(t.split('=')[0], t);
  o.memo = [...toks.values()].join(' ');
}
const hasMemo = (o, k) => String(o.memo || '').split(' ').some(t => t === k || t.startsWith(k + '='));
const memoNum = (o, k) => Number((String(o.memo || '').match(new RegExp(k + '=(\\d+)')) || [])[1] || 0);

// 不変部は「空でない新しい値」でだけ埋める（既にある値は、商品ページ由来の時だけ正す）。
// 一覧の色（LN-CCはコード色と食い違う例あり）・画像2枚（THEBS）で、商品ページで取った正を壊さないため
const IMMUTABLE = ['url', 'brand', 'name', 'codeFull', 'searchKey', 'sku', 'color', 'category', 'gender', 'aux'];
function fillImmutable(o, it, authoritative) {
  for (const k of IMMUTABLE) if (it[k] && (!o[k] || authoritative)) o[k] = it[k];
  if ((it.images || []).length && (authoritative || it.images.length > (o.images || []).length)) o.images = it.images;
}

// 一覧で1件見た。戻り 'new' | 'seen'
export function mergeListing(ledger, it, lap, now, listingAvail) {
  let o = ledger.get(it.id); const isNew = !o;
  if (isNew) { o = blank(it.id); o.firstAt = now; ledger.set(it.id, o); }
  fillImmutable(o, it, false);
  // THEBSの種は商品名が Donna/Uomo に潰れている。一覧の実名でだけは必ず正す
  if (it.name && /^(Donna|Uomo|Bambina|Bambino)$/.test(o.name || '')) { o.gender = o.gender || o.name; o.name = it.name; }
  if (it.price) { o.price = it.price; o.listPrice = it.listPrice || o.listPrice; o.currency = it.currency || o.currency; o.priceAt = now; }
  const av = it.avail || listingAvail; if (av) o.avail = av;
  if (it.memo) setMemo(o, it.memo);
  // 404確定は一覧に残っていても復活させない（毎周404を開き直す形にしない）
  if (o.status !== DEAD) o.status = LIVE;
  o.seenLap = lap; o.miss = 0;
  return isNew ? 'new' : 'seen';
}
// 商品ページ1回分を入れる（その1回で全部。サイズ・在庫・色・画像全部まで）
export function mergeProduct(ledger, it, now) {
  let o = ledger.get(it.id); if (!o) { o = blank(it.id); o.firstAt = now; ledger.set(it.id, o); }
  fillImmutable(o, it, true);
  if ((it.sizes || []).length || it.avail === 'OutOfStock') o.sizes = it.sizes || [];
  if (it.price) { o.price = it.price; o.listPrice = it.listPrice || o.listPrice; o.currency = it.currency || o.currency; o.priceAt = now; }
  if (it.avail) o.avail = it.avail;
  if (it.memo) setMemo(o, it.memo);
  o.memo = String(o.memo).split(' ').filter(t => !t.startsWith('失敗=')).join(' ');
  o.productAt = now; if (o.status === SEED || o.status === GONE) o.status = LIVE;
  return o;
}
// 周の終わり。完全な周（失敗入口ゼロ）の時だけ見逃しを数え、2回続けて居ない分を一覧外にする。
// 途中の周・失敗のある周では何も殺さない。行は消さない（再び現れたら mergeListing が生存へ戻す）
export function finishLap(ledger, lap, complete) {
  let gone = 0, seen = 0;
  for (const o of ledger.values()) {
    if (o.seenLap === lap) { seen++; continue; }
    if (!complete || o.status === DEAD || o.status === GONE) continue;
    o.miss = (o.miss || 0) + 1;
    if (o.miss >= MISS_TO_GONE) { o.status = GONE; gone++; }
  }
  return { seen, gone };
}

// 商品ページを開く順番。開くのは「一覧に居て、まだ商品ページを取っていない」分だけ。
// 種（旧S2から来た分）で一覧に居ない分・一覧外・404・注文不可は開かない
// （LN-CCの旧商品約2.4万件はここで自動的に外れる。サイトマップに残っていても開きに行かない）。
export function queueOf(ledger, shop) {
  const adult = o => !/bambin|kids|Bambin/i.test(`${o.gender} ${o.category} ${o.url}`);
  const hasCode = o => !!(o.codeFull || o.sku);
  const tier = o => !hasMemo(o, '種') ? 0                                   // 新着（台帳に無かった分）
    : inBand(o) && adult(o) && (hasCode(o) || shop === 'LN-CC') ? 1          // 候補になり得る本命
    : inBand(o) ? 2                                                          // 帯の残り（子供・品番なし）
    : !hasCode(o) ? 3 : 4;                                                   // 帯外は品番なしを先に
  return [...ledger.values()]
    .filter(o => o.status === LIVE && o.url && !o.productAt && o.avail !== 'OutOfStock' && memoNum(o, '失敗') < 3)
    .map(o => [tier(o), o])
    .sort((a, b) => a[0] - b[0] || String(b[1].firstAt).localeCompare(String(a[1].firstAt))
      || String(b[1].id).localeCompare(String(a[1].id), undefined, { numeric: true }))
    .map(x => x[1]);
}

// S2_<店> の1行（既存12列）。E列の意味は店ごとに現行のまま:
//   LN-CC E=検索キー（品番）・J=品番全文・K=検索キー・L=店内コード
//   THEBS E=品番(Designer ID)・J/K=空（現行のまま）・L=node_id（追加。既存列の意味は変えていない）
export const s2Row = (shop, o) => shop === 'LN-CC'
  ? [shop, o.url, o.brand, o.name, o.searchKey || '', o.price, o.currency, o.avail, o.priceAt || o.firstAt, o.codeFull, o.searchKey, o.id]
  : [shop, o.url, o.brand, o.name, o.sku, o.price, o.currency, o.avail, o.priceAt || o.firstAt, '', '', o.id];
export const s2Rows = (ledger, shop) => [...ledger.values()]
  .filter(o => o.status === LIVE || o.status === SEED).map(o => s2Row(shop, o));

// 旧S2（12列）から種を作る。店内コードは L列でなく URL から取る
// （LN-CCの L列は lnccCode 由来で末尾 _F が落ちており、一覧の productId と食い違うため）
export function seedFromS2(ledger, rows, shop) {
  const cfg = SHOPS[shop]; let n = 0;
  for (const r of rows) {
    if (!r || !r[1]) continue;
    const id = cfg.idOf(r[1]) || String(r[11] || ''); if (!id) continue;
    let o = ledger.get(id);
    if (!o) { o = blank(id); o.status = SEED; o.firstAt = r[8] || ''; setMemo(o, '種'); ledger.set(id, o); n++; }
    const it = { url: r[1], brand: r[2] || '', name: r[3] || '',
      sku: shop === 'THEBS' ? (r[4] || '') : '', codeFull: r[9] || '', searchKey: r[10] || '',
      color: '', category: '', gender: '', aux: '', images: [] };
    fillImmutable(o, it, false);
    if (r[5] && !o.price) { o.price = r[5]; o.currency = r[6] || ''; o.priceAt = r[8] || ''; }
    if (r[7] && !o.avail) o.avail = r[7];
    // 品番パッチ（12/10 16:37）以降に商品ページを読んだ LN-CC 行は品番が付いている。
    // ただし色・サイズ・画像は捨てられているので「取得済み」にはしない（埋め直しで1回だけ開く）
  }
  return n;
}

// ================= 実行（1店・1回） =================
// ctx = { get, sleep, left, jst, say, inOrder, RAW, LEDGER, readRange, replaceAll, writeInPlace, S2_H }
export async function runIncremental(shop, ctx) {
  const cfg = SHOPS[shop]; const st = {}; let fetched = 0, priced = 0, note = '', codeHit = 0;
  const progress = (pos, total) => [shop, pos, total, fetched, priced, JSON.stringify(st), ctx.jst(), 0, codeHit];

  // --- 状態と台帳を読む ---
  const stateRows = await ctx.readRange(ctx.LEDGER, "'台帳の進み'!A2:C");
  const stateAll = Object.fromEntries(stateRows.map(r => [r[0], r]));
  let S = {}; try { S = JSON.parse((stateAll[shop] || [])[1] || '{}'); } catch { S = {}; }
  S = { lap: 0, cur: null, lastLapEndMs: 0, cooldownUntilMs: 0, s2Due: false, lastS2Ms: 0, ...S };
  if (Date.now() < S.cooldownUntilMs) {
    ctx.say(`${shop}：403/429のクールダウン中（${new Date(S.cooldownUntilMs + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')} JSTまで取得なし）`);
    return progress(0, 0);
  }
  const ledger = new Map();
  for (const r of await ctx.readRange(ctx.LEDGER, `'L_${shop}'!A2:X`)) if (r[0]) ledger.set(String(r[0]), rowToObj(r));

  // --- 初回だけ種を作る（既存S2＋置いてあれば SEED_<店>）。台帳が空でも全件は開かない ---
  if (!ledger.size) {
    const seedTab = await ctx.readRange(ctx.LEDGER, `'SEED_${shop}'!A2:L`);
    const s2 = await ctx.readRange(ctx.RAW, `'S2_${shop}'!A2:L`);
    seedFromS2(ledger, seedTab, shop); seedFromS2(ledger, s2, shop);
    if (ledger.size < cfg.seedMin) {
      // 周の切り替わり直後（replaceAllでS2が数百行）等に種を作ると、既知の品番を全部失って
      // 全件開き直しになる。ここで止めて何も書かない（写しを SEED_<店> へ入れてから再実行）
      ctx.say(`${shop}：★台帳の種が ${ledger.size}件しかない（最低 ${cfg.seedMin}件）。S2が周の切り替わり直後の疑い。`
        + `何も書かずに止める。完走写しを台帳シートの SEED_${shop} タブへ入れてから再実行すること`);
      return progress(0, 0);
    }
    note = `種 ${ledger.size}件（SEED ${seedTab.length}行＋S2 ${s2.length}行）から台帳開始・`;
  }

  // --- 取得の間隔（同一店内は直列。THEBSは開始間隔10.5秒以上、LN-CCは応答の後1.5秒） ---
  let lastStart = 0, stopped = '';
  const fetchPage = async url => {
    const wait = lastStart + cfg.minStartMs - Date.now();
    if (wait > 0) await ctx.sleep(wait);
    lastStart = Date.now();
    const g = await ctx.get(url); st[g.st] = (st[g.st] || 0) + 1; fetched++;
    if (g.st === 403 || g.st === 429) {
      stopped = `${g.st} が返ったのでこの店は即停止（${COOLDOWN_H}時間クールダウン）`;
      S.cooldownUntilMs = Date.now() + COOLDOWN_H * 3600e3;
    }
    if (cfg.afterMs) await ctx.sleep(cfg.afterMs);
    return g;
  };
  const timeLeft = () => ctx.left() > RESERVE_MIN * 60000;

  // --- ⓪ 出品候補（正本「新規出品候補」に載った分）の商品ページを最優先で開く（2026-12-11 Claude）。
  //     送信用JSONの自動作成に色・サイズ・画像が要るため。一覧の周の途中でも先に開く ---
  let prioOpened = 0;
  try {
    const want = new Set((await ctx.readRange(process.env.MASTER_ID || '', "'新規出品候補'!F2:Z"))
      .filter(r => r[0] === shop && r[20]).map(r => String(r[20]).trim()));
    try { (await ctx.readRange(process.env.RAW_SHEET_ID || '', "'補足が要るURL'!A2:B")).forEach(r => { if (r[0] === shop && r[1]) want.add(String(r[1]).trim()); }); } catch { }
    const pq = [...ledger.values()].filter(o => want.has(String(o.url).trim()) && !o.productAt
      && o.status !== DEAD && memoNum(o, '失敗') < 3);
    for (const o of pq) {
      if (stopped || !timeLeft()) break;
      const g = await fetchPage(o.url);
      if (stopped) break;
      if (g.st === 404) { o.status = DEAD; setMemo(o, '404=' + ctx.jst().slice(0, 10)); continue; }
      const it = g.st === 200 ? cfg.product(g.body, o.url) : null;
      if (!it || it.id !== o.id) { setMemo(o, `失敗=${memoNum(o, '失敗') + 1}`); continue; }
      mergeProduct(ledger, it, ctx.jst()); prioOpened++; if (it.searchKey) codeHit++;
    }
    if (want.size) note += `出品候補の商品ページ ${prioOpened}/${pq.length}件・`;
  } catch (e) { note += `出品候補の読み込み失敗(${String(e.message || e).slice(0, 60)})・`; }

  // --- ① 一覧巡回（周の途中なら続きから。間隔が来ていれば新しい周） ---
  if (!S.cur && Date.now() - S.lastLapEndMs >= cfg.lapEveryH * 3600e3)
    S.cur = { lap: S.lap + 1, entry: 0, page: 1, pages: 0, failed: [], done: 0, total: 0, pageFail: 0, startedAt: ctx.jst() };
  let lapEnded = null;
  while (S.cur && !stopped && timeLeft()) {
    const C = S.cur;
    if (C.entry >= cfg.entries.length) {          // 1周終わり
      const complete = C.failed.length === 0;
      const r = finishLap(ledger, C.lap, complete);
      lapEnded = { ...r, complete, failed: C.failed, lap: C.lap, pages: C.done };
      S.lap = C.lap; S.cur = null; S.lastLapEndMs = Date.now(); S.s2Due = true;
      break;
    }
    const entry = cfg.entries[C.entry];
    const g = await fetchPage(cfg.pageUrl(entry, C.page));
    if (stopped) break;                            // カーソルは同じページに残す
    if (g.st !== 200) {
      // 404等は入口そのものの問題（スラッグ違い等）としてこの周は飛ばす。timeout/err は
      // 同じページを次の回で読み直し、3回続いたら入口を飛ばす（1枚の異常で周全体を止めない）
      if ((g.st === 'timeout' || g.st === 'err') && ++C.pageFail < 3) break;
      C.failed.push(`${entry}:${g.st}`); C.entry++; C.page = 1; C.pages = 0; C.pageFail = 0; continue;
    }
    const L = cfg.listing(g.body);
    const priceRate = L.items.length ? L.items.filter(x => x.price).length / L.items.length : 0;
    if (!L.items.length || priceRate < 0.8 || (shop === 'LN-CC' && C.page > 1 && L.offset === 0)
      || (C.pages && C.page < C.pages && L.items.length < cfg.perPage)) {   // 最終ページでないのに端数＝途中で切れている
      // 抽出が壊れた・深いページ送りが通らない・?page= が効いていない、のどれか。
      // 入口を失敗として周を不完全にし、消滅判定をしない（壊れた抽出で台帳を殺さない）
      C.failed.push(`${entry}:抽出${L.items.length}件/値段率${Math.round(priceRate * 100)}%/p${C.page}`);
      C.entry++; C.page = 1; C.pages = 0; C.pageFail = 0; continue;
    }
    C.pageFail = 0;
    if (C.page === 1) { C.pages = Math.max(1, Math.ceil((L.total || L.items.length) / cfg.perPage)); C.total += L.total || 0; }
    for (const it of L.items) { mergeListing(ledger, it, C.lap, ctx.jst(), cfg.listingAvail); if (it.price) priced++; }
    C.done++;
    if (C.page >= C.pages || L.items.length < cfg.perPage) { C.entry++; C.page = 1; C.pages = 0; } else C.page++;
  }

  // --- ② 商品ページ（新着＋埋め直しだけ。1商品1回で全項目） ---
  let opened = 0, queueLeft = 0;
  if (!stopped && !S.cur) {                        // 一覧の周の途中は一覧を優先（値段の鮮度が先）
    const q = queueOf(ledger, shop); queueLeft = q.length;
    for (const o of q) {
      if (stopped || !timeLeft()) break;
      const g = await fetchPage(o.url);
      if (stopped) break;
      queueLeft--;
      if (g.st === 404) { o.status = DEAD; setMemo(o, '404=' + ctx.jst().slice(0, 10)); continue; }
      const it = g.st === 200 ? cfg.product(g.body, o.url) : null;
      if (!it || it.id !== o.id) { setMemo(o, `失敗=${memoNum(o, '失敗') + 1}`); continue; }
      mergeProduct(ledger, it, ctx.jst()); opened++; if (it.searchKey) codeHit++; if (it.price) priced++;
    }
    if (opened && Date.now() - S.lastS2Ms > 6 * 3600e3 && S.lap > 0) S.s2Due = true;
  } else if (S.cur) queueLeft = queueOf(ledger, shop).length;

  // --- 書く（台帳は消さずに上書き → 状態 → 必要ならS2派生ビュー） ---
  const rows = [...ledger.values()].map(objToRow);
  await ctx.inOrder(() => ctx.writeInPlace(ctx.LEDGER, 'L_' + shop, LEDGER_H, rows));
  // 状態タブは2店で共有するので、書き込みの直列化（inOrder）の中で読み直してから自分の行だけ差し替える
  // （回の頭で読んだ写しのまま書くと、並行しているもう1店の状態を消す）
  const saveState = () => ctx.inOrder(async () => {
    const cur = Object.fromEntries((await ctx.readRange(ctx.LEDGER, "'台帳の進み'!A2:C")).map(r => [r[0], r]));
    cur[shop] = [shop, JSON.stringify(S), ctx.jst()];
    await ctx.writeInPlace(ctx.LEDGER, '台帳の進み', ['店', '状態(JSON)', '時刻(JST)'], Object.values(cur).filter(r => r[0]));
  });
  await saveState();
  let s2note = '';
  if (S.s2Due) {
    const view = s2Rows(ledger, shop);
    await ctx.inOrder(() => ctx.replaceAll(ctx.RAW, 'S2_' + shop, ctx.S2_H, view));
    S.s2Due = false; S.lastS2Ms = Date.now(); await saveState();
    s2note = `・S2を台帳から再生成 ${view.length}行`;
  }
  const cnt = s => [...ledger.values()].filter(o => o.status === s).length;
  ctx.say(`${shop}：${note}台帳 ${ledger.size}件（生存 ${cnt(LIVE)}・種 ${cnt(SEED)}・一覧外 ${cnt(GONE)}・404 ${cnt(DEAD)}）`
    + (lapEnded ? `・一覧${lapEnded.lap}周目完了 ${lapEnded.pages}枚/現存 ${lapEnded.seen}件/一覧外確定 ${lapEnded.gone}件`
      + (lapEnded.complete ? '' : `（★不完全な周。失敗入口 ${lapEnded.failed.join(',')} → 消滅は数えていない）`) : '')
    + (S.cur ? `・一覧${S.cur.lap}周目の途中（入口 ${S.cur.entry + 1}/${cfg.entries.length}・${S.cur.done}枚済み）` : '')
    + `・商品ページ ${opened}件（残りキュー ${queueLeft}件）・本文Code取得 ${codeHit}件・この回の取得 ${fetched}件 ${JSON.stringify(st)}${s2note}`
    + (stopped ? `・★${stopped}` : ''));
  return progress(S.cur ? S.cur.done : 0, S.cur ? S.cur.total : ledger.size);
}
