// 第2層 (最安の値段) の GitHub Actions 形ランナー。
// 置き場所: fetch-runner リポジトリの直下 (sheets.mjs と同じ場所)。手順は README-actions.md。
//
// 形 (既存 fetch-runner の作りに合わせる):
// - 対象・結果・状態・通知は全部シートに置く (候補プールのブック、SHEET_ID は workflow の env)。
//   第2層対象 / 第2層結果 / 第2層状態 / 第2層通知 の4タブ。
// - 進捗は結果タブの checkedAt (時刻ms) が正本。24時間以内の品番は飛ばすので、
//   1回で終わらなくても次の回が続きから始める (再開可能)。
// - 公開される記録 (Actions のログ) には件数と応答の番号と理由だけを出す。
//   値段・店名・品番などの結果はシートにだけ書く (このファイルの say() に結果を渡さない)。
// - 鍵は持たない。認証は workflow 側の Workload Identity 連携 (sheets.mjs が既定の認証を使う)。
//
// 403/429 の再開ルール (第2層状態タブに持つ):
// - 当たった日はその回で止め、状態に最終停止日を残す。その日の後の回は調べない。
// - 翌日は自動で再開するが速度は半分 (間隔2倍)。
// - 2日続けて当たったら「停止＝はい」にして通知タブへ1行残し、以後は調べない
//   (人が状態タブの「停止」を「いいえ」に戻すまで)。
// - 止まらずに対象を回り切った回があれば、連続停止日数は 0 に戻る。
import fs from 'node:fs';
import { recheckForm1, colorWordsOf, colorKept, unionRivals, colorFieldKept, ownColors } from './form1.mjs';
import { NO_FETCH, guardGet } from './no-fetch.mjs';   // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1）

const SHEET = process.env.SHEET_ID;
const MAX_MIN = Number(process.env.MAX_MIN || 50);
const BASE_PACE_MS = Number(process.env.PACE_MS || 2000);
const MY_BUYER = '12885206';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MOCK = process.env.SHEET_BACKEND === 'mock';
const STUB = process.env.FETCH_STUB_FILE ? JSON.parse(fs.readFileSync(process.env.FETCH_STUB_FILE, 'utf8')) : null;
const t0 = Date.now();
const left = () => MAX_MIN * 60000 - (Date.now() - t0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const jst = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const jstDate = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
const say = s => console.log(s);   // ログには件数・応答番号・理由だけ (結果は出さない)

// ===== シートへの読み書き (本番はリポジトリの sheets.mjs、自己テスト時はモック) =====
let store;
if (MOCK) {
  const f = process.env.MOCK_FILE;
  store = JSON.parse(fs.readFileSync(f, 'utf8'));
  store.save = () => fs.writeFileSync(f, JSON.stringify(store, null, 1));
  store.readTargets = async () => store.targets;
  store.readFresh = async () => new Map(store.results.map(r => [r[0], Number(r[9] || 0)]));
  store.appendResults = async rows => { store.results.push(...rows); store.save(); };
  store.readState = async () => Object.fromEntries(store.stateRows.map(r => [r[0], r[1]]));
  store.writeState = async dict => { store.stateRows = Object.entries(dict); store.save(); };
  store.notify = async msg => { store.notices.push([jst(), msg]); store.save(); };
} else {
  const { readRange, append, writeInPlace } = await import('./sheets.mjs');
  store = {
    readTargets: async () => (await readRange(SHEET, "'第2層対象'!A2:F")).filter(r => r[0]),
    readFresh: async () => {
      const a = await readRange(SHEET, "'第2層結果'!A2:A");
      const j = await readRange(SHEET, "'第2層結果'!J2:J");
      const m = new Map();
      a.forEach((r, i) => { if (r[0]) m.set(String(r[0]), Number((j[i] || [])[0] || 0)); });
      return m;
    },
    appendResults: async rows => append(SHEET, '第2層結果',
      ['品番(正規化)', '品番', '店', 'ブランド', '区分', '他店最安', '他店の数', '最安の店', '応答', '時刻(ms)', '時刻(JST)'], rows),
    readState: async () => Object.fromEntries((await readRange(SHEET, "'第2層状態'!A2:B")).filter(r => r[0]).map(r => [r[0], r[1]])),
    writeState: async dict => writeInPlace(SHEET, '第2層状態', ['項目', '値'], Object.entries(dict)),
    notify: async msg => append(SHEET, '第2層通知', ['時刻(JST)', '内容'], [[jst(), msg]]),
  };
}

// ===== BUYMA 検索ページの取得と解析 (ローカル版 price-check.mjs と同じ読み方) =====
async function getRaw(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    return { st: r.status, body: r.status === 200 ? await r.text() : '' };
  } catch { return { st: 'err', body: '' }; }
}
// 試し実行（PRESENCE_NO_FETCH=1）では外へ出ずに「取得なし（試し）」の印を返す（no-fetch.mjs）。
// 呼び出し側は st が 200/404 以外の物を結果に書かないため、印の件は記録されず集計 (tally) にだけ出る
const get = guardGet(getRaw);
function parse(html, code, brand, origColors) {
  const key = N(code), br = N(brand); const prices = [];
  for (let b of html.split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1)) {
    b = b.split(/<\/li>\s*<li[^>]*class="[^"]*\bproduct\b/)[0];
    if (b.includes('/buyer/' + MY_BUYER)) continue;
    const txt = b.replace(/<[^>]+>/g, ' ').replace(/&yen;/g, '¥').replace(/\s+/g, ' ');
    const m = txt.match(/¥\s?([\d,]+)\s*送料込/); if (!m) continue;
    const t = N(txt); if (br && !t.includes(br)) continue;
    if (key && t.includes(key)) {
      const sm = b.match(/<a href="\/buyer\/\d+\.html">([^<]*)<\/a>/);
      const idm = b.match(/item-id="(\d+)"/) || b.match(/\/item\/(\d+)\//);
      prices.push({ p: +m[1].replace(/,/g, ''), shop: sm ? sm[1].replace(/&amp;/g, '&').trim() : '', txt, id: idm ? idm[1] : '' });
    }
  }
  // 形①の時だけ（origColors が渡された時）: 色が元の商品と合う物だけを数える。
  // 競合が出たのに色が合う物が無ければ null（呼び出し側は「確かめられなかった」にする）
  if (origColors && prices.length) {
    const kept = colorKept(prices, origColors, x => x.txt);
    if (!kept.length) return null;
    prices.length = 0; prices.push(...kept);
  }
  prices.sort((a, b) => a.p - b.p);
  return prices.length ? { min: prices[0].p, cnt: prices.length, shop: prices[0].shop, list: prices } : { min: '', cnt: 0, shop: '', list: [] };
}
// 元の形の結果と、形①で色が合った競合の結果を合わせる（同じ出品は重ねて数えず、
// 両方の中で一番安い物を最安とする。2026-12-21 Claude検証の規則変更）
function mergeParse(r0, f1r) {
  const u = unionRivals(r0.list || [], f1r.list || [], x => (x.shop || '') + '|' + x.p + '|' + (x.txt || ''), x => x.p);
  if (!u.cheapest) return r0;
  return { min: u.min, cnt: u.cnt, shop: u.cheapest.shop, list: u.list };
}
async function fetchOne(target) {
  if (STUB) {
    const s = STUB[N(target[1])] || STUB[N(target[0])] || { status: 200, min: '', cnt: 0, shop: '' };
    return { st: s.status, r: { min: s.min ?? '', cnt: s.cnt ?? 0, shop: s.shop ?? '' } };
  }
  const g = await get(`https://www.buyma.com/r/${encodeURIComponent(target[1])}/`);
  const r0 = g.st === 200 ? parse(g.body, target[1], target[3]) : { min: '', cnt: 0, shop: '', list: [] };
  // 形①（色番号などを外した形）でも確かめる。元の形で競合なし（404、または200で0件）なら
  // 形①の結果で「競合なし」を確定する。元の形で競合がいた物は、形①で色が合う競合が
  // 見つかれば両方の中で一番安い物を最安にし、形①が作れない・取れなくても元の形の
  // 結果をそのまま残す（見えた競合を捨てない）。2026-12-21 検証で半数に競合がいた／同日 Claude検証の規則変更
  if (!(g.st === 404 || g.st === 200)) return { st: g.st, r: r0 };
  const rc = await recheckForm1({ sku: target[1], pace: () => sleep(BASE_PACE_MS),
    check: f => get(`https://www.buyma.com/r/${encodeURIComponent(f)}/`),
    parse: async (b, f) => {
      const oc = ownColors({ sku: target[1] }).colors;   // 自分の色は ownColors 経由（第2層対象の行は商品ID・土台を持たないためタイトル経路）
      const r1 = parse(b, f, target[3], oc);
      if (r1) return r1;
      // タイトルの色で全落ち → 競合の商品ページの色の欄で照らす（2026-12-21）
      const all = parse(b, f, target[3]);
      if (!all.cnt) return null;
      const cf = await colorFieldKept(all.list, oc, {
        urlOf: x => x.id ? `https://www.buyma.com/item/${x.id}/` : '',
        fetchPage: get, pace: () => sleep(BASE_PACE_MS) });
      if (cf.stop) return { stop: cf.stop };
      if (!cf.kept.length) return null;
      const kept = cf.kept.slice().sort((a, b2) => a.p - b2.p);
      // 色の欄の段は安い順・早止めのため、ここの cnt は「1以上」の下限（form1.mjs の colorFieldKept 参照）
      return { min: kept[0].p, cnt: kept.length, shop: kept[0].shop, list: kept, ...(cf.early ? { cntEarly: true } : {}) };
    } });
  if (rc.kind === 'stop') return { st: rc.st, r: r0 };
  if (r0.cnt > 0) {
    if (rc.kind === 'found') return { st: g.st, r: mergeParse(r0, rc.result) };
    return { st: g.st, r: r0 };
  }
  if (rc.kind === 'found') return { st: g.st, r: rc.result };
  if (rc.kind === 'unknown') return { st: 'f1unknown', r: r0 };   // 本体は 200/404 以外を結果に書かないので、記録されず次回に確かめ直す
  return { st: g.st, r: r0 };
}

// ===== 本体 =====
const state = await store.readState();
if (String(state['停止'] || '') === 'はい') { say('第2層：停止のまま (2日連続の 403/429)。状態タブの「停止」を「いいえ」に戻すまで調べない'); process.exit(0); }
const today = jstDate(), yesterday = jstDate(Date.now() - 24 * 3600e3);
if (state['最終停止日'] === today) { say('第2層：今日はすでに 403/429 で止まっているので調べない (明日、半分の速度で自動再開)'); process.exit(0); }
const half = state['最終停止日'] === yesterday;
const pace = half ? BASE_PACE_MS * 2 : BASE_PACE_MS;
say(`第2層：速度は${half ? '半分' : '通常'} (間隔 ${pace}ms)`);

const targets = await store.readTargets();
const fresh = await store.readFresh();
const now = Date.now();
const due = targets.filter(t => { const ts = fresh.get(String(t[0])); return !ts || now - ts > 24 * 3600e3; });
say(`第2層：対象 ${targets.length}件のうち、24時間超/未確認 ${due.length}件`);

const H_DONE = 'この回の済み件数';
let buf = [], done = 0, stoppedAt = null; const tally = {};
for (const t of due) {
  if (left() < 2 * 60000) break;
  const { st, r } = await fetchOne(t);
  tally[st] = (tally[st] || 0) + 1;
  if (st === 403 || st === 429) { stoppedAt = st; break; }
  if (st === 200 || st === 404) {
    buf.push([String(t[0]), String(t[1]), String(t[2] || ''), String(t[3] || ''), String(t[5] || ''),
      r.min, r.cnt, r.shop, st, Date.now(), jst()]);
    done++;
  }
  if (buf.length >= 50) { await store.appendResults(buf); buf = []; }
  if (!NO_FETCH) await sleep(pace);   // 試し（取得なし）では外へ出ないので間隔も空けない
}
if (buf.length) await store.appendResults(buf);

state['最終実行(JST)'] = jst(); state[H_DONE] = String(done);
if (stoppedAt) {
  state['連続停止日数'] = String((state['最終停止日'] === yesterday ? Number(state['連続停止日数'] || 0) : 0) + 1);
  state['最終停止日'] = today;
  if (Number(state['連続停止日数']) >= 2) {
    state['停止'] = 'はい';
    await store.notify(`第2層：403/429 が2日続いた (最終 ${today}) ため止めたままにした。様子を見て、再開する時は状態タブの「停止」を「いいえ」に戻すこと`);
    say('第2層：2日続けて 403/429 → 止めたままにした (通知タブに残した)');
  } else say(`第2層：${stoppedAt} が出たのでこの回は止める (明日は半分の速度で自動再開)`);
} else if (done >= due.length) {
  state['連続停止日数'] = '0';   // 止まらずに回り切った → 連続カウントを戻す
}
state['速度モード'] = half ? '半速' : '通常';   // この回に使った速度の記録 (判定は最終停止日から行う)
if (NO_FETCH) say('第2層：試し（取得なし）のため状態タブは書かない（PRESENCE_NO_FETCH=1）');
else await store.writeState(state);
say(`第2層：この回 ${done}件を調べてシートに書いた (応答の番号別 ${JSON.stringify(tally)}・対象の残り ${due.length - done}件は次の回)`);
