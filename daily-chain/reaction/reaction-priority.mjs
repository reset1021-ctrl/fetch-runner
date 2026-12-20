// 反応（閲覧・ほしいもの）の優先候補を作る純粋ロジック（2026-12-20 論点7・第1段）。
// 決まり：
//   - カートは取得できないので使わない（未取得。ichihon 側も記録しない形に直し済み）。
//   - 優先は「直近7日の増えた分」で決める。順は
//       1: 7日にほしいものが増えた
//       2: ほしいもの累計あり（7日では増えていない）
//       3: 7日に閲覧が増えた（ほしいものは無い）
//   - 数字の時刻（反応を読み直した時刻）が14日より古い物、または時刻が無い物は「不明」として候補に入れない。
//   - 出品から14日未満の物は「反応なし」扱いしない（反応があれば候補には入る。新規の印を付ける）。
//   - クーポン対象（COUPON_IDS）は COUPON_UNTIL まで、ANTONIOLI は UEC の返事待ちのため、優先キューから外す。
//   - 写しの期間が足りず増えた分が計算できない時は、その事を結果に明記し、
//     候補は「ほしいもの累計あり」だけの暫定順位にする（増えた分の区分は作らない）。
//   - チェーンの1〜4段目が失敗した日の写しには「一覧が古い」印（staleList）が付く。
//     印つきの写しは増えた分の計算から外す：基準の写しに使わず、最新の写しが
//     印つきの時は増えた分を計算しない（候補はほしいもの累計のみの暫定順位）。
// この段はレポートと候補リストを作るだけ。値下げ・入れ替えの送信には直結させない。
export const COUPON_IDS = ['141091657', '141093933', '141743184', '142115486', '142115223', '141745882', '142115454', '141093987', '142924368', '142707132'];
export const COUPON_UNTIL = '2026-12-25';   // この日まではクーポン対象を優先から外す（過ぎたら自動で戻る）
export const STALE_MS = 14 * 864e5;          // 反応の数字が古いとみなす線
export const NEW_MS = 14 * 864e5;            // 出品からこの期間は「反応なし」扱いしない

const DAY = 864e5;
export const dateOf = ms => new Date(ms + 9 * 36e5).toISOString().slice(0, 10);   // ms → 日本時間の日付
export const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00+09:00') - Date.parse(b + 'T00:00:00+09:00')) / DAY);
// 公開日「2026/11/02 05:42」や ISO を ms にする。読めなければ null
export const parsePub = s => { const t = Date.parse(String(s || '').trim().replace(/\//g, '-').replace(' ', 'T').slice(0, 16) + ':00+09:00'); return Number.isFinite(t) ? t : null; };
const num = v => { const n = Number(String(v ?? '').replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : 0; };

// 材料表「渡す材料」の値（見出し行つき）→ 商品ごとの行。列は見出し名で引く
export function parseMaterial(values) {
  const h = values[0] || [];
  const ix = name => h.indexOf(name);
  const iId = ix('商品ID'), iShop = ix('仕入れ先'), iView = ix('閲覧'), iWish = ix('ほしいもの'), iPub = ix('公開日');
  if (iId < 0 || iView < 0 || iWish < 0) throw new Error('材料表に商品ID・閲覧・ほしいものの列が無い');
  const items = new Map();
  for (const r of values.slice(1)) {
    const id = String(r[iId] ?? '').trim(); if (!id) continue;
    items.set(id, { id, shop: iShop >= 0 ? String(r[iShop] || '') : '', view: num(r[iView]), wish: num(r[iWish]), pub: iPub >= 0 ? String(r[iPub] || '') : '' });
  }
  return items;
}

// 「反応」タブの値（商品ID・閲覧・ほしいもの・カート・時刻(ms)）→ 商品ごとの最新の時刻。
// カート列は使わない（未取得）。時刻だけを、数字の古さの判定に使う
export function latestReactionAt(values) {
  const at = new Map();
  for (const r of values) {
    const id = String((r || [])[0] ?? '').trim(), t = num((r || [])[4]);
    if (!id || !t) continue;
    if (!at.has(id) || at.get(id) < t) at.set(id, t);
  }
  return at;
}

// 1日分の写しを作る。行は [商品ID, 閲覧, ほしいもの, 反応の時刻(ms)（無ければ null）, 仕入れ先, 公開日]
// opts.staleList：チェーンの1〜4段目が失敗した日の写しに付ける「一覧が古い」印。
// 印つきの写しは computePriority が増えた分の計算から外す。
export function buildSnapshot(material, rxAt, takenAt, opts = {}) {
  const items = [];
  for (const m of material.values()) items.push([m.id, m.view, m.wish, rxAt.get(m.id) ?? null, m.shop, m.pub]);
  items.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const snap = { date: dateOf(takenAt), takenAt, items };
  if (opts.staleList) snap.staleList = true;
  return snap;
}

// 写しの列（古い順）から優先候補を作る
export function computePriority(snapshots, now = Date.now()) {
  const snaps = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : 1));
  const latest = snaps[snaps.length - 1];
  if (!latest) return { date: null, counts: { total: 0 }, candidates: [], note: '写しが無い' };
  // 「一覧が古い」印つきの写しは増えた分の計算から外す（基準に使わない。
  // 最新の写し自体が印つきの時は、増えた分の終点が信用できないため計算しない）。
  const staleCount = snaps.filter(s => s.staleList).length;
  const latestStale = !!latest.staleList;
  // 基準の写し：最新より6日以上前の写しのうち、いちばん新しい物（直近7日の増えた分の相手）
  const base = latestStale ? null
    : [...snaps].reverse().find(s => s.date !== latest.date && !s.staleList && dayDiff(latest.date, s.date) >= 6) || null;
  const incrementAvailable = !!base;
  const baseMap = base ? new Map(base.items.map(r => [r[0], r])) : null;
  const coupon = new Set(COUPON_IDS), couponActive = latest.date <= COUPON_UNTIL;
  const counts = { total: latest.items.length, candidates: 0, tier1: 0, tier2: 0, tier3: 0, excludedCoupon: 0, excludedAntonioli: 0, unknown: 0, noReaction: 0, newNoReaction: 0, newCandidates: 0, snapshotDays: snaps.length, staleSnapshots: staleCount, latestStaleList: latestStale };
  const candidates = [];
  for (const [id, view, wish, rxAt, shop, pub] of latest.items) {
    if (couponActive && coupon.has(id)) { counts.excludedCoupon++; continue; }
    if (shop === 'ANTONIOLI') { counts.excludedAntonioli++; continue; }
    if (!rxAt || now - rxAt > STALE_MS) { counts.unknown++; continue; }
    const pubMs = parsePub(pub), ageDays = pubMs === null ? null : Math.floor((now - pubMs) / DAY);
    const isNew = ageDays !== null && ageDays * DAY < NEW_MS;
    const b = baseMap ? baseMap.get(id) : null;
    const wishDelta = baseMap ? wish - (b ? b[2] : 0) : null;
    const viewDelta = baseMap ? view - (b ? b[1] : 0) : null;
    let tier = 0;
    if (incrementAvailable) {
      if (wishDelta > 0) tier = 1;
      else if (wish > 0) tier = 2;
      else if (viewDelta > 0) tier = 3;
    } else if (wish > 0) tier = 2;   // 増えた分が計算できない間は、ほしいもの累計だけの暫定順位
    if (!tier) { if (isNew) counts.newNoReaction++; else counts.noReaction++; continue; }
    if (tier === 1) counts.tier1++; else if (tier === 2) counts.tier2++; else counts.tier3++;
    if (isNew) counts.newCandidates++;
    candidates.push({ id, shop, tier, wish, view, wishDelta, viewDelta, rxAt, ageDays, isNew });
  }
  candidates.sort((a, b) => a.tier - b.tier || (b.wishDelta ?? 0) - (a.wishDelta ?? 0) || b.wish - a.wish || (b.viewDelta ?? 0) - (a.viewDelta ?? 0) || b.view - a.view);
  counts.candidates = candidates.length;
  let note;
  if (latestStale) {
    note = `最新の写し（${latest.date}）はチェーン前段の失敗で「一覧が古い」印つきのため、直近7日の増えた分は計算しない。候補はほしいもの累計のみの暫定順位（増えた分の区分は作っていない）`;
  } else if (incrementAvailable) {
    note = `直近7日の増えた分は ${base.date} の写しと比べて計算した` + (staleCount ? `（一覧が古い印の写し${staleCount}日分は基準に使っていない）` : '');
  } else {
    note = `写しが${snaps.length}日分しかないため、直近7日の増えた分は計算できない。候補はほしいもの累計のみの暫定順位（増えた分の区分は作っていない）`
      + (staleCount ? `（一覧が古い印の写し${staleCount}日分は増えた分の基準から外している）` : '');
  }
  return { date: latest.date, takenAt: latest.takenAt, incrementAvailable, baselineDate: base ? base.date : null, counts, candidates, note };
}

// 日報（注文一覧ブック「日次チェーン」タブ）の件数欄に出す1行
export function reportLine(result) {
  const c = result.counts || {};
  if (!result.date) return '写しが無い';
  const tiers = result.incrementAvailable
    ? `候補${c.candidates}件（7日でほしいもの増${c.tier1}・ほしいもの累計${c.tier2}・7日で閲覧増${c.tier3}）`
    : `候補${c.candidates}件（ほしいもの累計のみ・増えた分は計算不可：写し${c.snapshotDays}日分）`;
  const stale = c.latestStaleList
    ? '・最新の写しは一覧が古い印つき（増えた分は計算しない）'
    : (c.staleSnapshots ? `・一覧が古い写し${c.staleSnapshots}日分は増えた分の基準から外した` : '');
  return `写し${c.total}件・${tiers}・除外 クーポン${c.excludedCoupon}／ANTONIOLI ${c.excludedAntonioli}・不明${c.unknown}件・反応なし${c.noReaction}件（14日未満${c.newNoReaction}件は対象外）${stale}・候補の振り順は区分1＞区分2＞区分3`;
}
