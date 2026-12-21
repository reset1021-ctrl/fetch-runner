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
//   ただし「区切りが無く末尾が数字で終わる」品番は例外: 色・サイズ番号が末尾に付いて
//   いる可能性を否定できないため、形①を作れなかったら「確かめられなかった」に倒す
//   （2026-12-21 追加指示。初回79件の確かめ直しで38件がこの形だった）。
// - 形①の取得が失敗したら「競合なし」と確定させず「確かめられなかった」に倒す
//   （呼び出し側は記録を書かない／確かめられない区分にする）。
// - 形①は別の商品に当たることがある（色番号を外すと同じ型の別の色・素材まで拾う）ため、
//   形①で出た競合は「色が元の商品と合う物」だけを数える。色が合う物が1件も無ければ
//   「競合あり」にも「競合なし」にもせず「確かめられなかった」に倒す
//   （2026-12-21 Claude指示。例: 計画121,790円に対し形①の最安59,122円＝同じ商品とは考えにくい）。
//   色の照合は colorWordsOf / colorKept を使い、解析側（parse）が競合0件でなく
//   「色が合う物なし」の時に null を返すことで recheckForm1 の unknown に合流させる。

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
  // 規則d: 区切りが無く末尾が数字で終わる形で、末尾の数字列（4桁以上）を除く。
  // 数字列の直前が英字で、残り（頭）が6文字以上の時だけ（頭が短いと別の商品に当たりやすい）。
  // 初回79件で作れなかった38件のうち22件がこの規則で作れるようになる（残り16件は未確認に倒す）
  {
    const m = sku.match(/^(.+?[A-Za-z])(\d{4,})$/);
    if (m && N(m[1]).length >= 6) return { f: m[1], rule: `d: 末尾の数字列 ${m[2]} を除去` };
  }
  return { f: null, rule: '形①を作れない' };
}

// 色の語（英語・日本語）。表記ゆれは代表形に寄せる。部分一致で拾う
// （品番やタイトルは語が連結していることが多いため）。
const COLOR_CANON = [
  ['BLACK', ['BLACK', 'ブラック', '黒']],
  ['WHITE', ['WHITE', 'ホワイト', '白']],
  ['RED', ['RED', 'レッド', '赤']],
  ['BLUE', ['BLUE', 'ブルー', '青']],
  ['NAVY', ['NAVY', 'ネイビー', '紺']],
  ['GREEN', ['GREEN', 'グリーン', '緑']],
  ['BROWN', ['BROWN', 'ブラウン', '茶']],
  ['BEIGE', ['BEIGE', 'ベージュ']],
  ['GRAY', ['GRAY', 'GREY', 'グレー']],
  ['PINK', ['PINK', 'ピンク']],
  ['YELLOW', ['YELLOW', 'イエロー', '黄']],
  ['ORANGE', ['ORANGE', 'オレンジ']],
  ['PURPLE', ['PURPLE', 'パープル', '紫']],
  ['SILVER', ['SILVER', 'シルバー', '銀']],
  ['GOLD', ['GOLD', 'ゴールド', '金']],
  ['IVORY', ['IVORY', 'アイボリー']],
  ['CREAM', ['CREAM', 'クリーム']],
  ['KHAKI', ['KHAKI', 'カーキ']],
  ['CHARCOAL', ['CHARCOAL', 'チャコール']],
  ['BURGUNDY', ['BURGUNDY', 'バーガンディ', 'ボルドー', 'ワインレッド']],
  ['CAMEL', ['CAMEL', 'キャメル']],
  ['MULTICOLOR', ['MULTICOLOR', 'マルチカラー', 'マルチ']],
];

// テキスト（品番・商品名・競合のタイトル）から色の語を拾い、代表形の配列で返す
export function colorWordsOf(text) {
  const s = String(text || ''), up = s.toUpperCase(), found = [];
  for (const [canon, words] of COLOR_CANON)
    if (words.some(w => up.includes(w) || s.includes(w))) found.push(canon);
  return found;
}

// 競合の一覧から、色が元の商品（origColors）と合う物だけを残す。
// textOf(entry) は競合1件のタイトル等のテキストを返す関数。
export function colorKept(entries, origColors, textOf) {
  if (!entries.length) return [];
  return entries.filter(e => colorWordsOf(textOf(e)).some(c => origColors.includes(c)));
}

// 形①で確かめ直す。
//   check(f1)      -> { st, body }  形①のページ取得（呼び出し側の取得関数をそのまま使う）
//   parse(body,f1) -> { cnt, ... } | null   呼び出し側の解析。null は「ページを解釈できない」
//   pace           -> 任意。形①の取得の前に1回呼ぶ（取得間隔の確保は呼び出し側の流儀に合わせる）
// 戻り値:
//   { kind: 'found',    st, f1, rule, result }  形①で競合が見つかった（result は parse の戻り値）
//   { kind: 'none',     st, f1, rule }          形①でも競合なし（404、または解析で0件）
//   { kind: 'unmakable', rule }                 形①が作れない（check は呼ばない）→ 元の形の結果を使う
//   { kind: 'unknown',  st, f1, rule }          形①の取得が失敗・解釈不能・色が合う競合なし → 競合なしと確定させない
//   { kind: 'unknown',  nofetch: true, rule }   形①を作れなかった「区切りなし・末尾数字」型（check は呼ばない）
//   { kind: 'stop',     st, f1, rule }          403/429 → 呼び出し側の当日停止の決めに従う
// parse が null を返すのは「ページを解釈できない」場合と「競合は出たが色が合う物が無い」場合の両方で、
// どちらも unknown（確かめられなかった）に合流する。
export async function recheckForm1({ sku, check, parse, pace }) {
  const { f, rule } = form1Of(sku);
  if (!f || N(f) === N(sku)) {
    // 「区切りが無く末尾が数字で終わる」品番は、形①を作れなくても元の形だけで
    // 「競合なし」を確定させない（色・サイズ番号が末尾に付いている可能性を否定できないため）
    const s = String(sku || '').trim();
    if (!/[-_ ]/.test(s) && /\d$/.test(s) && N(s).length >= 4)
      return { kind: 'unknown', nofetch: true, rule: rule + '（区切りなし・末尾数字のため未確認に倒す）' };
    return { kind: 'unmakable', rule };
  }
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
