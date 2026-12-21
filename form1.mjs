// 形①（品番の後ろの色番号・サイズなどを外した形）での確かめ直しのための共通部品。
//
// 背景（2026-12-21 抜き出し検証2回・どちらも10件中5件）:
// 元の形で「競合なし（/r/ の404、または200ページの解析で0件）」だった物の半数が、
// 形①で確かめ直すと競合がいた。形①で元の形より安い競合が出て、最安を取り違える例もあった。
// （buyma-listing-5000/notfound404-sample-2026-12-21.md / searchzero-sample-2026-12-21.md）
//
// 決め:
// - 元の形で競合なしなら、形①でも確かめてから「競合なし」と記録する。
// - 形①で競合が見つかれば、その結果（最安・件数）を採用する。
// - 形①が作れない品番（外せる後ろ部分が無い）は、元の形の結果をそのまま使う。
// - 形①の取得が失敗したら「競合なし」と確定させず「確かめられなかった」に倒す
//   （呼び出し側は記録を書かない／確かめられない区分にする）。

const N = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const COLORS = ['MULTICOLOR', 'CHARCOAL', 'BURGUNDY', 'PURPLE', 'ORANGE', 'YELLOW',
  'SILVER', 'BEIGE', 'BLACK', 'WHITE', 'BROWN', 'GREEN', 'IVORY', 'CAMEL', 'KHAKI',
  'CREAM', 'GREY', 'GRAY', 'PINK', 'BLUE', 'NAVY', 'GOLD', 'RED'];

// 形①を作る。規則 a/b/c は検証スクリプト（searchzero-work/build-sample.mjs）の正本と同一。
// 戻り値: { f, rule }。作れない場合は f = null。
export function form1Of(sku) {
  sku = String(sku || '');
  // 規則a: 区切り（-・空白・_）があれば最後の区間だけ除く
  if (/[-_ ]/.test(sku)) {
    const cut = Math.max(sku.lastIndexOf('-'), sku.lastIndexOf('_'), sku.lastIndexOf(' '));
    const head = sku.slice(0, cut);
    if (head && N(head).length >= 4) return { f: head, rule: `a: 最後の区切り区間(${sku.slice(cut + 1)})を除去` };
  }
  // 規則b: 末尾の英語の色語（複合含む）を除く
  {
    let rest = sku.toUpperCase(), removed = [];
    for (;;) {
      const hit = COLORS.find(c => rest.endsWith(c) && rest.length - c.length >= 4);
      if (!hit) break;
      removed.unshift(hit); rest = rest.slice(0, rest.length - hit.length);
    }
    if (removed.length && rest !== sku.toUpperCase())
      return { f: sku.slice(0, sku.length - removed.join('').length), rule: `b: 末尾の色語 ${removed.join('+')} を除去` };
  }
  // 規則c: 最後の数字の後に付いた文字列を除く
  {
    const m = sku.match(/^(.*\d)([^\d]+)$/);
    if (m && N(m[1]).length >= 4) return { f: m[1], rule: `c: 最後の数字の後の文字列 ${m[2]} を除去` };
  }
  return { f: null, rule: '形①を作れない' };
}

// 形①で確かめ直す。
//   check(f1)      -> { st, body }  形①のページ取得（呼び出し側の取得関数をそのまま使う）
//   parse(body,f1) -> { cnt, ... } | null   呼び出し側の解析。null は「ページを解釈できない」
//   pace           -> 任意。形①の取得の前に1回呼ぶ（取得間隔の確保は呼び出し側の流儀に合わせる）
// 戻り値:
//   { kind: 'found',    st, f1, rule, result }  形①で競合が見つかった（result は parse の戻り値）
//   { kind: 'none',     st, f1, rule }          形①でも競合なし（404、または解析で0件）
//   { kind: 'unmakable', rule }                 形①が作れない（check は呼ばない）
//   { kind: 'unknown',  st, f1, rule }          形①の取得が失敗・解釈不能 → 競合なしと確定させない
//   { kind: 'stop',     st, f1, rule }          403/429 → 呼び出し側の当日停止の決めに従う
export async function recheckForm1({ sku, check, parse, pace }) {
  const { f, rule } = form1Of(sku);
  if (!f || N(f) === N(sku)) return { kind: 'unmakable', rule };
  if (pace) await pace();
  const g = await check(f);
  if (g.st === 403 || g.st === 429) return { kind: 'stop', st: g.st, f1: f, rule };
  if (g.st === 404) return { kind: 'none', st: g.st, f1: f, rule };
  if (g.st !== 200) return { kind: 'unknown', st: g.st, f1: f, rule };
  const p = parse(g.body, f);
  if (p === null || p === undefined) return { kind: 'unknown', st: g.st, f1: f, rule };
  if (p.cnt > 0) return { kind: 'found', st: g.st, f1: f, rule, result: p };
  return { kind: 'none', st: g.st, f1: f, rule };
}
