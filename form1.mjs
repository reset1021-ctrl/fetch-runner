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
// - 色の対応表（2026-12-21 Claude決定）: 同じ色の別の書き方（BLACK・ブラック・NERO など）は
//   対応表で同じ色とみなす。近いだけの色（ブラウンとダークブラウン、色番号が違う物）は
//   合わないとし「確かめられなかった」に倒す。迷う物は送らない側に倒す。
//   実装: COLOR_CANON にイタリア語・フランス語などの書き方を同じ代表形へ寄せ、
//   修飾語（ダーク・ライト・オフ等）が付いた色は colorWordsOf が「DARK:BROWN」のような
//   別の印で返し、付いていない色とは合わないようにする。
// - 元の形で競合がいた物も形①で確かめる（2026-12-21 Claude検証の規則変更）:
//   形①で色が合う競合が見つかれば、元の形と形①の両方の中で一番安い物をその物の最安とする
//   （呼び出し側が unionRivals で合わせる）。元の形で競合がいた物は、形①が作れない・
//   取得できない・色が合う競合が無い場合でも、元の形の結果をそのまま残す
//   （本当に見えた競合を捨てないため）。unknown に倒すのは元の形で競合が無かった物だけ。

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

// 色の語（英語・日本語・イタリア語・フランス語など）。同じ色の別の書き方は代表形に寄せる
// （色の対応表。2026-12-21 Claude決定）。基本は部分一致で拾う
// （品番やタイトルは語が連結していることが多いため）が、英字の短い語と漢字1字の色には
// 誤読を防ぐ条件が付く（BOUNDARY_WORDS／KANJI1_COLORS の所を参照）。
// 入れなかった書き方: BLU（BLUSH等に当たる）・VERT（CONVERT等に当たる）・ROT（PROTEIN等に当たる）・
// OR（短すぎて無関係の語に当たる）は、誤って別の色と数える危険が大きいため対応表に入れていない。
const COLOR_CANON = [
  ['BLACK', ['BLACK', 'ブラック', '黒', 'NERO', 'NOIR', 'NEGRO', 'SCHWARZ']],
  ['WHITE', ['WHITE', 'ホワイト', '白', 'BIANCO', 'BLANC', 'BRANCO']],
  ['RED', ['RED', 'レッド', '赤', 'ROSSO', 'ROUGE', 'ROJO']],
  ['BLUE', ['BLUE', 'ブルー', '青', 'BLEU', 'BLAU', 'AZUL']],
  ['NAVY', ['NAVY', 'ネイビー', '紺']],
  ['GREEN', ['GREEN', 'グリーン', '緑', 'VERDE']],
  ['BROWN', ['BROWN', 'ブラウン', '茶', 'MARRONE', 'MARRON', 'BRAUN', 'CASTANHO']],
  ['BEIGE', ['BEIGE', 'ベージュ']],
  ['GRAY', ['GRAY', 'GREY', 'グレー', 'GRIGIO', 'GRIS', 'GRAU', 'CINZA']],
  ['PINK', ['PINK', 'ピンク', 'ROSA', 'ROSE']],
  ['YELLOW', ['YELLOW', 'イエロー', '黄', 'GIALLO', 'JAUNE', 'GELB', 'AMARILLO', 'AMARELO']],
  ['ORANGE', ['ORANGE', 'オレンジ', 'ARANCIONE', 'NARANJA', 'LARANJA']],
  ['PURPLE', ['PURPLE', 'パープル', '紫', 'VIOLA', 'VIOLET', 'LILA', 'ROXO']],
  ['SILVER', ['SILVER', 'シルバー', '銀', 'ARGENTO', 'ARGENT', 'PLATA', 'PRATA']],
  ['GOLD', ['GOLD', 'ゴールド', '金', 'ORO', 'OURO', 'DORADO']],
  ['IVORY', ['IVORY', 'アイボリー', 'AVORIO', 'IVOIRE']],
  ['CREAM', ['CREAM', 'クリーム', 'CREMA']],
  ['KHAKI', ['KHAKI', 'カーキ', 'KAKI']],
  ['CHARCOAL', ['CHARCOAL', 'チャコール', 'ANTRACITE', 'ANTHRACITE']],
  ['BURGUNDY', ['BURGUNDY', 'バーガンディ', 'ボルドー', 'ワインレッド', 'BORDEAUX', 'BORDO']],
  ['CAMEL', ['CAMEL', 'キャメル', 'CAMMELLO']],
  ['MULTICOLOR', ['MULTICOLOR', 'マルチカラー', 'マルチ', 'MULTICOLORE']],
];

// 修飾語（ダーク・ライト等）が付いた色は、付いていない色とは別の色として扱う
// （近いだけの色は合わない、という上の決定）。修飾語＋色の語が見つかったら
// 「DARK:BROWN」のような印で返し、その範囲は伏せて修飾語なしの色としては拾わない
// （ダークブラウンの中の「ブラウン」を拾ってしまうと、近いだけの色が合ってしまうため）。
const MODIFIERS = [
  ['DARK', ['ダーク', 'DARK']],
  ['LIGHT', ['ライト', 'LIGHT']],
  ['DEEP', ['ディープ', 'DEEP']],
  ['PALE', ['ペール', 'PALE']],
  ['OFF', ['オフ', 'OFF']],
];

// 英字の短い色の語は、単語の途中では拾わない（2026-12-21 Claudeの実物検証で見つけた穴）。
// FEATURED／LAYERED の中の RED、OROLOGIO（時計）の中の ORO のような誤読を防ぐため、
// 前後が英字でない時だけ拾う。ただし前後に別の色の語が連結している場合（REDBLACK のような
// 色同士の連結）は、色の語同士の境目を区切りとして拾う。
const BOUNDARY_WORDS = new Set(['RED', 'ORO', 'ROSA', 'ROSE', 'GRIS', 'ROJO', 'BLAU', 'GOLD']);
const ALPHA_WORDS = [...new Set(COLOR_CANON.flatMap(([, ws]) => ws.filter(w => /^[A-Z]+$/.test(w))))]
  .sort((a, b) => b.length - a.length);
function boundaryHit(hay, w) {
  let i = 0;
  for (;;) {
    const j = hay.indexOf(w, i); if (j < 0) return false;
    const before = j === 0 ? '' : hay[j - 1];
    const after = j + w.length >= hay.length ? '' : hay[j + w.length];
    const leftOk = !/[A-Z]/.test(before)
      || ALPHA_WORDS.some(cw => cw.length <= j && hay.slice(j - cw.length, j) === cw);
    const rightOk = !/[A-Z]/.test(after)
      || ALPHA_WORDS.some(cw => hay.startsWith(cw, j + w.length));
    if (leftOk && rightOk) return true;
    i = j + 1;
  }
}

// 漢字1字の色（金・銀・茶・青・赤・白・黒）は、「色」「系」が続く時か、前後とも
// 日本語の文字でない（区切り・英数字・文字列の端）時だけ拾う。
// 「お茶」の茶や「金具」の金の誤読を防ぐため（2026-12-21 Claudeの実物検証）。
const KANJI1_COLORS = new Set(['金', '銀', '茶', '青', '赤', '白', '黒']);
const isJpCh = ch => /[぀-ゟ゠-ヿ一-鿿]/.test(ch);
function kanjiHit(hay, c) {
  let i = 0;
  for (;;) {
    const j = hay.indexOf(c, i); if (j < 0) return false;
    const next = j + 1 < hay.length ? hay[j + 1] : '';
    if (next === '色' || next === '系') return true;
    const prev = j === 0 ? '' : hay[j - 1];
    if ((prev === '' || !isJpCh(prev)) && (next === '' || !isJpCh(next))) return true;
    i = j + 1;
  }
}

// 金具・銀具・HARDWARE の直前にある色の語は色に数えない（2026-12-21 Claudeの追加の直し）。
// 「ゴールド金具」「シルバー金具」「GOLD HARDWARE」の色は金具の色で、商品の色ではない。
// 金具の語の直前（空白は挟んでよい）で終わる色の語を、長さを変えずに伏せ字にする
const ALL_COLOR_WORDS = [...new Set(COLOR_CANON.flatMap(([, ws]) => ws))]
  .sort((a, b) => b.length - a.length);
function maskFixtureColors(s) {
  const up = s.toUpperCase(), chars = s.split('');
  for (const F of ['金具', '銀具', 'HARDWARE']) {
    let i = 0;
    for (;;) {
      const j = up.indexOf(F, i); if (j < 0) break;
      let k = j; while (k > 0 && up[k - 1] === ' ') k--;
      for (const w of ALL_COLOR_WORDS) {
        if (w.length <= k && up.slice(k - w.length, k) === w.toUpperCase()) {
          for (let p = k - w.length; p < k; p++) chars[p] = '';
          break;
        }
      }
      i = j + F.length;
    }
  }
  return chars.join('');
}

// --- ブランド名の伏せ字（2026-12-21 Claude検証で見つけた穴） ---
// ブランド名に色の語が含まれていると、タイトルからの色の抽出が誤読する：
// THOM BROWNE／トムブラウン→茶、OFF-WHITE／オフホワイト→白と合わなくなる、
// RED VALENTINO→赤、BLACK COMME DES GARCONS→黒、GREEN LABEL RELAXING→緑、
// BLUE BLUE JAPAN→青、RED WING→赤。colorWordsOf の前に、ブランド名の表に
// 当たった範囲を長さを変えずに伏せ字にして、色として拾わないようにする。
// 表の作り方（洗い出し）: ローカルの仕入れデータ（buyma-listing-5000/
// extension-run の pool-direct の P_*.json・targets.json・候補CSV）のブランド欄
// distinct 86,347 件のうち、ブランド名らしい形（数字なし・英字と空白等のみ・
// 45字以内）884 件に絞り、現行の colorWordsOf で色が付く物を抽出。S2_THEBS の
// 列ずれ（商品名の連結文字列）はブランドではないので除き、実ブランド・ライン名
// だけを採用した。加えて Claude 指定の7ブランド。
// 表に入れなかった物: NERO・PURPLE のような色の語そのものは、タイトルでは
// 色として書かれる方が普通なので伏せない（伏せると本当の色まで消える）。
const BRAND_PHRASES_EN = [
  'THOM BROWNE', 'OFF-WHITE', 'RED VALENTINO', 'VALENTINO RED',
  'BLACK COMME DES GARCONS', 'COMME DES GARCONS BLACK', 'GREEN LABEL RELAXING',
  'BLUE BLUE JAPAN', 'BLUE BLUE', 'RED WING',
  'WHITE MOUNTAINEERING', 'WHITE SAND', 'WHITE LABEL', 'BLACK LABEL',
  'PURPLE LABEL', 'PURPLE BRAND', 'PINKO', 'PENNYBLACK', 'MONTBLANC',
  'MONT BLANC', 'CASABLANCA', 'BLANCHA', 'BLUEMARBLE', 'BLUE SKY INN',
  'BIANCO LEVRIN', 'BLANCA VITA', 'STUDIO BLANCO', 'VOILE BLANCHE', 'LE NOIR',
  'MARIA BLACK', 'PHILIP NOIR', 'NOIR KEI NINOMIYA', 'DUCANERO',
  'NEROGIARDINI', 'CRAIG GREEN', 'EDWARD GREEN', 'GREEN GEORGE',
  'MISTER GREEN', 'BOSS GREEN', 'ORLEBAR BROWN', 'MARTINE ROSE',
  'ROWEN ROSE', 'LA ROSE', 'THE ROSE IBIZA', 'ROSE BURRITO', 'ROSSO PURO',
  'VIOLA RICCI', 'WALTER VIOLET', 'GREY MER', 'GOLD HAWK', 'ICECREAM',
  'QUIKSILVER', 'INCOTEX BLUE DIVISION', 'IVORY PARIS',
];
const BRAND_PHRASES_JA = [
  'トムブラウン', 'オフホワイト', 'レッドヴァレンティノ', 'レッドバレンティノ',
  'ブラックコムデギャルソン', 'コムデギャルソンブラック',
  'グリーンレーベルリラクシング', 'ブルーブルージャパン', 'レッドウィング',
  'ホワイトマウンテニアリング', 'カサブランカ', 'モンブラン', 'ピンコ',
  'ペニーブラック', 'クレイググリーン', 'エドワードグリーン', 'マーティンローズ',
  'マリアブラック', 'ノワールケイニノミヤ', 'ブルーマーブル', 'クイックシルバー',
];
const brandPhraseRe = p => new RegExp(
  p.split(/[\s-]+/).filter(Boolean)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\-]*'), 'g');
function maskBrandNames(s) {
  const chars = s.split('');
  const blank = (j, len) => { for (let k = j; k < j + len && k < chars.length; k++) chars[k] = '\u0001'; };
  // 英語のブランド名: 大文字化したテキストに、語の区切り（空白・ハイフン・
  // 無し）の違いを吸収して照らす。前後が英字の時は単語の途中なので伏せない
  const up = s.toUpperCase();
  for (const p of BRAND_PHRASES_EN) {
    const re = brandPhraseRe(p);
    let m;
    while ((m = re.exec(up)) !== null) {
      const j = m.index, len = m[0].length;
      if (!len) { re.lastIndex++; continue; }
      const before = j === 0 ? '' : up[j - 1];
      const after = j + len >= up.length ? '' : up[j + len];
      if (!/[A-Z]/.test(before) && !/[A-Z]/.test(after)) blank(j, len);
    }
  }
  // 日本語のブランド名: 空白を除いた並びで照らす
  // （「グリーンレーベル リラクシング」のような空白入りの表記も伏せるため）
  const stripped = [], map = [];
  for (let i = 0; i < s.length; i++)
    if (s[i] !== ' ' && s[i] !== '　') { stripped.push(s[i]); map.push(i); }
  const st = stripped.join('');
  for (const p of BRAND_PHRASES_JA) {
    const q = p.replace(/[ 　]/g, '');
    let i = 0;
    for (;;) {
      const j = st.indexOf(q, i); if (j < 0) break;
      blank(map[j], map[j + q.length - 1] - map[j] + 1);
      i = j + 1;
    }
  }
  return chars.join('');
}

// テキスト（品番・商品名・競合のタイトル）から色の語を拾い、代表形の配列で返す
export function colorWordsOf(text) {
  // ブランド名に含まれる色の語は色に数えない（上の maskBrandNames）。
  // 「金具」「銀具」の金・銀も色に数えない（金属の留め具の話で、色ではない）。
  // どちらも長さを変えずに伏せ字にして、後段の全ての照合（修飾語の段を含む）から外す
  const s = maskFixtureColors(maskBrandNames(String(text || ''))).replace(/金具/g, '').replace(/銀具/g, ''), up = s.toUpperCase();
  const aS = s.split(''), aU = up.split(''), spans = [], qualified = [];
  const findAll = (hay, pat) => { const out = []; let i = 0; for (;;) { const j = hay.indexOf(pat, i); if (j < 0) return out; out.push([j, pat.length]); i = j + 1; } };
  for (const [mod, mwords] of MODIFIERS)
    for (const [canon, words] of COLOR_CANON)
      for (const w of words)
        for (const mw of mwords)
          for (const pat of [mw + w, mw + ' ' + w]) {
            const hits = [...findAll(s, pat), ...findAll(up, pat.toUpperCase())];
            if (hits.length) { qualified.push(mod + ':' + canon); for (const h of hits) spans.push(h); }
          }
  for (const [j, len] of spans) for (let k = j; k < j + len && k < aS.length; k++) { aS[k] = '\u0001'; aU[k] = '\u0001'; }
  const mS = aS.join(''), mU = aU.join(''), found = [];
  const wordFound = w => {
    if (BOUNDARY_WORDS.has(w)) return boundaryHit(mU, w);       // 英字の短い語は単語境界でのみ
    if (w.length === 1 && KANJI1_COLORS.has(w)) return kanjiHit(mS, w);  // 漢字1字の色は条件つき
    return mU.includes(w) || mS.includes(w);
  };
  for (const [canon, words] of COLOR_CANON)
    if (words.some(wordFound)) found.push(canon);
  return [...found, ...new Set(qualified)];
}

// 競合の一覧から、色が元の商品（origColors）と合う物だけを残す。
// textOf(entry) は競合1件のタイトル等のテキストを返す関数。
export function colorKept(entries, origColors, textOf) {
  if (!entries.length) return [];
  return entries.filter(e => colorWordsOf(textOf(e)).some(c => origColors.includes(c)));
}

// --- 色の欄で照らす段（2026-12-21 Claude決定） ---
// 形①の検索ページに競合は出るのに、競合のタイトルに色の語が無く色が合うか確かめられない物が
// 取得した物の29.2%（888件）あった。その競合の商品ページには、購入の色・サイズ選択の土台になる
// 構造化データ（React部品「ShippingMethods」の JSON、その中の colorSizes）に色の欄が入っていて、
// 静的HTMLのまま取得できる（実ページ3件＋実ケース1件で確認済み。詳細は
// form1-colorfield-2026-12-21.md）。ここではその色の欄の値を取り、タイトルと同じ色の対応表・
// 正規化（colorWordsOf）で照らす。欄が取れない・解釈できない場合は「合わない」ではなく
// 「確かめられない」のまま倒す（推測で found にしない）。

// 商品ページのHTMLから色の欄の色（代表形の配列）を取り出す。
// 戻り値： 色の欄が見つからなければ null／欄はあるが色の語が読み取れなければ []／読み取れれば色の配列。
export function colorFieldColors(html) {
  if (typeof html !== 'string' || !html) return null;
  // まず "colorSizes":[...] の配列だけを、括弧の対応を取りながら切り出して読む
  let arr = null;
  const at = html.indexOf('"colorSizes"');
  if (at >= 0) {
    const open = html.indexOf('[', at);
    if (open >= 0) {
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let i = open; i < html.length; i++) {
        const ch = html[i];
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') inStr = true;
        else if (ch === '[' || ch === '{') depth++;
        else if (ch === ']' || ch === '}') { depth--; if (depth === 0) { end = i; break; } }
      }
      if (end > open) { try { arr = JSON.parse(html.slice(open, end + 1)); } catch { arr = null; } }
    }
  }
  // 駄目なら ShippingMethods 部品の JSON 全体を読んで colorSizes を取る
  if (!Array.isArray(arr)) {
    const m = html.match(/data-component-name="ShippingMethods"[^>]*>([\s\S]*?)<\/script>/);
    if (m) { try { const j = JSON.parse(m[1]); if (j && Array.isArray(j.colorSizes)) arr = j.colorSizes; } catch { /* 解釈できない */ } }
  }
  if (!Array.isArray(arr)) return null;
  const colors = [];
  for (const cs of arr) {
    const c = (cs && cs.color) || {};
    // 出品者が入れた色名（name）と、BUYMAの色の分類（master_name／master_english_name）を
    // まとめてタイトルと同じ規則で読む。色名が番号だけの物は分類の方が拾う。
    const words = colorWordsOf([c.name, c.master_name, c.master_english_name].filter(x => typeof x === 'string').join(' '));
    for (const w of words) if (!colors.includes(w)) colors.push(w);
  }
  return colors;
}

// 土台（webhook の最新レコードの完全JSON）から自分の商品の色を読む。
// 実物確認（2026-12-21）: webhook の記録に colorSizes は入っていないが、
// options の {type:'color', value, master_id} に、出品時に宣言した色が
// そのまま入っている（実レコード6件で確認。例 value:'ホワイト' master_id:1、
// 'ブラック' 2、'ベージュ' 5、'ブルー' 7）。自出品ページの色の欄（colorSizes）は
// この options を BUYMA が表示用に展開した物で、出どころは同じ。
// raw: JSON文字列かオブジェクト。{product:{...}} の包みも受ける。
// 戻り値： 色（代表形）の配列。土台が無い・壊れている・色の選択肢が無い・
// 色の語として読み取れなければ null（呼び出し側は次の出どころに落とす）。
export function baseColors(raw) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { return null; } }
  if (!o || typeof o !== 'object') return null;
  const p = (o.product && typeof o.product === 'object') ? o.product : o;
  const vals = [];
  const take = opts => { for (const x of Array.isArray(opts) ? opts : []) if (x && x.type === 'color' && typeof x.value === 'string' && x.value) vals.push(x.value); };
  take(p.options);
  if (!vals.length && Array.isArray(p.variants)) for (const v of p.variants) take(v && v.options);
  if (!vals.length) return null;
  const colors = [];
  for (const w of colorWordsOf(vals.join(' '))) if (!colors.includes(w)) colors.push(w);
  return colors.length ? colors : null;
}

// --- 自分の商品の色は、自出品ページの色の欄を正にする（2026-12-21 Claude決定） ---
// 自分の商品の色をタイトル（品番＋商品名）から拾うと、ブランド名の色の語や
// 商品名の言い回しに引っ張られる。THOM BROWNE の件（MJC405E06455 100）では
// 手作業で自出品ページの色の欄（ホワイト系）を正として照らし直した。
// その形の部品：自分のデータ（土台→色の欄の順）に色があればそれを正とし、
// 取れない時だけタイトルから拾う。正が色を返した時はタイトルの色とは
// 混ぜない（正は1つに決める）。
// 優先順位（2026-12-21 Claude決定・実物確認の上で組み込み）:
//   1. baseRaw: webhook の土台（baseColors）。取得は増えない。
//   2. fieldHtml: 自出品ページの色の欄（colorSizes）。
//   3. タイトル（品番＋商品名）。
// ただし baseStale（土台より後の画面操作がある）の時は土台を使わず、
// 色の欄→タイトルの順に倒す（2026-12-21 20:02 Claude決定。画面で色を
// 直した出品は土台が古いため。値段で「土台より新しい画面操作がある物は
// 土台を使わない」のと同じ考え方）。
// 戻り値 { colors, source }: source は 'base'（土台）か 'field'（色の欄）か
// 'title'（タイトル）。
export function ownColors({ baseRaw = null, baseStale = false, fieldHtml = null, sku = '', name = '' } = {}) {
  if (baseRaw && !baseStale) {
    const bc = baseColors(baseRaw);
    if (bc && bc.length) return { colors: bc, source: 'base' };
  }
  if (fieldHtml) {
    const fc = colorFieldColors(fieldHtml);
    if (fc && fc.length) return { colors: fc, source: 'field' };
  }
  return { colors: colorWordsOf(`${sku || ''} ${name || ''}`.trim()), source: 'title' };
}

// 自出品ページを取得して ownColors を適用する形。
// fetchPage(url) -> { st, body }、pace は取得の前に1回呼ぶ（colorFieldKept と同じ流儀）。
// 403/429 の時は { colors: null, source: 'field', stop } を返して呼び出し側の
// 当日停止に乗せる（タイトルの色で誤魔化して先へ進まない）。
// 取得失敗・欄なし・欄に色の語なしの時はタイトルに落とす（stop は 0）。
// baseRaw（土台）に色があれば、取得せずにそれを正とする（取得は増やさない）。
// baseStale（土台より後の画面操作がある）の時は土台を正とせず、色の欄→
// タイトルの順に倒す（ownColors と同じ）。
export async function ownColorsWithFetch({ baseRaw = null, baseStale = false, sku = '', name = '', itemUrl = '', fetchPage, pace } = {}) {
  if (baseRaw && !baseStale) {
    const bc = baseColors(baseRaw);
    if (bc && bc.length) return { colors: bc, source: 'base', stop: 0 };
  }
  if (itemUrl && typeof fetchPage === 'function') {
    if (pace) await pace();
    let g = null;
    try { g = await fetchPage(itemUrl); } catch { g = null; }
    if (g && (g.st === 403 || g.st === 429)) return { colors: null, source: 'field', stop: g.st };
    if (g && g.st === 200 && g.body) {
      const r = ownColors({ fieldHtml: g.body, sku, name });
      if (r.source === 'field') return { ...r, stop: 0 };
    }
  }
  return { ...ownColors({ sku, name }), stop: 0 };
}

// タイトルで色が合わなかった競合を、商品ページの色の欄で照らし直す。
// rivals: 競合の配列／origColors: 元の商品の色（代表形）
// urlOf(rival): 商品ページのURL。空なら開けないので飛ばす
// fetchPage(url): { st, body } を返す取得関数（呼び出し側の取得部品をそのまま使う）
// pace: 取得の前に1回呼ぶ（呼び出し側の pace と同じカウンタで数える）
// priceOf(rival): 競合の値段。任意。既定は入口の形に合わせて r.p（kakunin系）→
//   r.price（第2層系）の順に読み、読めない競合は最後に回す。
// 戻り値 { kept, stop, early }：
//   kept は最大1件だけ＝「色が合う競合の中で一番安い物」。欲しいのは色が合う中の最安
//   だけなので、競合を安い順に開き、最初に色が合った物で止める（2026-12-21 Claude検証
//   での直し。当初は全件開いていて、競合54件で54回取得していた）。
//   そのため呼び出し側が kept の件数から作る cnt は全件数ではなく「1以上」の下限になる。
//   early は「まだ開いていない競合が残ったまま止めた」印で、cnt が下限であることが
//   分かるよう呼び出し側の結果・記録へ伝える（数え方を変えたことの明記）。
//   stop は 403／429 が出た時のその値（呼び出し側の当日停止に乗せるため。0 は停止なし）。
// 色の欄が取れない・欄が無い・解釈できない・取得失敗の競合は kept に入れない（unknown のまま）。
// 環境変数 PRESENCE_FORM1_COLORFIELD=off でこの段そのものを無効化できる。
export async function colorFieldKept(rivals, origColors, { urlOf, fetchPage, pace, priceOf } = {}) {
  const kept = [];
  if (process.env.PRESENCE_FORM1_COLORFIELD === 'off') return { kept, stop: 0, early: false };
  if (!origColors || !origColors.length || typeof fetchPage !== 'function' || typeof urlOf !== 'function') return { kept, stop: 0, early: false };
  const price = typeof priceOf === 'function' ? priceOf : (r => { const v = r && (r.p ?? r.price); return typeof v === 'number' && Number.isFinite(v) ? v : Infinity; });
  // 開ける競合だけを安い順に並べる（同額は元の並びのまま＝安定ソート）。
  // 値段が読めない競合は最後に回すが、落としはしない（全部開けば当たる可能性は残す）。
  const targets = [];
  for (const r of rivals || []) { const url = urlOf(r); if (url) targets.push({ r, url }); }
  targets.sort((a, b) => price(a.r) - price(b.r));
  let examined = 0;
  for (const t of targets) {
    if (pace) await pace();
    examined++;
    let g = null;
    try { g = await fetchPage(t.url); } catch { g = null; }
    if (g && (g.st === 403 || g.st === 429)) return { kept, stop: g.st, early: false };
    if (!g || g.st !== 200 || !g.body) continue;   // 取得失敗は記録せず unknown に倒す（既存の流儀）
    const cols = colorFieldColors(g.body);
    if (cols && cols.some(c => origColors.includes(c))) {
      kept.push(t.r);
      // 最初に色が合った物＝色が合う中での最安。ここで止める。
      // まだ開いていない競合が残っていれば early（cnt は「1以上」の下限という印）。
      return { kept, stop: 0, early: examined < targets.length };
    }
  }
  return { kept, stop: 0, early: false };
}

// 元の形の競合と、形①で色が合った競合を1つの一覧にまとめる（同じ出品は重ねて数えない）。
// 元の形で競合がいた物も形①で確かめる規則変更（2026-12-21）で、両方の中で一番安い物を
// その物の最安とするための部品。keyOf(entry) は同じ出品に同じ値を返す関数、
// priceOf(entry) は値段を返す関数。戻り値: { list, cnt, min, cheapest }（空なら min・cheapest は null）
export function unionRivals(a, b, keyOf, priceOf) {
  const seen = new Map();
  for (const e of [...(a || []), ...(b || [])]) { const k = keyOf(e); if (!seen.has(k)) seen.set(k, e); }
  const list = [...seen.values()];
  let cheapest = null;
  for (const e of list) if (cheapest === null || priceOf(e) < priceOf(cheapest)) cheapest = e;
  return { list, cnt: list.length, min: cheapest ? priceOf(cheapest) : null, cheapest };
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
// parse は非同期でもよい（色の欄で照らす段が追加取得をするため）。parse が { stop: 403|429 } を
// 返したら、追加取得の途中で止められた合図として kind: 'stop' を返す。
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
  const p = await parse(g.body, f);
  if (p === null || p === undefined) return { kind: 'unknown', st: g.st, f1: f, rule };
  if (p.stop === 403 || p.stop === 429) return { kind: 'stop', st: p.stop, f1: f, rule };
  if (p.cnt > 0) return { kind: 'found', st: g.st, f1: f, rule, result: p };
  return { kind: 'none', st: g.st, f1: f, rule };
}
