// 在庫の変化の記録（stock-change.mjs）のテスト（2026-12-21 Claude決定の実装）
// 店タブの全件差し替えの直前に、前の値と比べて在庫（L列）が「あり⇔なし」で変わった行だけを
// 「在庫の変化」タブへ残す。4形（変わった行／変わらない行／新規の行／消えた行）と、30日の掃除を確かめる。
import { STOCK_CHANGE_HEADER, stockChangeRows, pruneStockChanges, stockChangesSafe, recordStockChangesSafe } from './stock-change.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

// 店タブ（S_<店>）の行を作る：A店 B handle C ブランド D 商品名 E 種類 F タグ G SKU（品番）
// H 最安 I 最高 J 定価 K 在庫サイズ L 在庫 M URL N 取得時刻 O 通貨 P 画像URL
const row = (handle, sku, stock, at) => ['ANTONIOLI', handle, 'BRAND', '商品名', '種類', '', sku, 100, 100, 120, 'M', stock, 'https://example.com/products/' + handle, at, 'EUR', ''];

const PREV_AT = '2026-12-21 19:00';
const NOW_AT = '2026-12-21 20:02';

// ① 在庫が変わった行（あり→なし／なし→あり）は記録される
{
  const prev = [row('h1', 'SKU1', 'あり', PREV_AT), row('h2', 'SKU2', 'なし', PREV_AT)];
  const next = [row('h1', 'SKU1', 'なし', NOW_AT), row('h2', 'SKU2', 'あり', NOW_AT)];
  const ch = stockChangeRows('ANTONIOLI', prev, next);
  check('① あり→なし・なし→あり の2件が記録される', ch.length === 2);
  check('① 記録行の列（時刻=新しい行の取得時刻／店／ハンドル／品番=G列／前／今／前の取得時刻）',
    JSON.stringify(ch[0]) === JSON.stringify([NOW_AT, 'ANTONIOLI', 'h1', 'SKU1', 'あり', 'なし', PREV_AT]) &&
    JSON.stringify(ch[1]) === JSON.stringify([NOW_AT, 'ANTONIOLI', 'h2', 'SKU2', 'なし', 'あり', PREV_AT]));
}

// ② 変わらない行は記録されない
{
  const prev = [row('h1', 'SKU1', 'あり', PREV_AT), row('h2', 'SKU2', 'なし', PREV_AT)];
  const next = [row('h1', 'SKU1', 'あり', NOW_AT), row('h2', 'SKU2', 'なし', NOW_AT)];
  check('② 変わらない行は記録されない', stockChangeRows('ANTONIOLI', prev, next).length === 0);
}

// ③ 新規の行（前が無い）は記録されない
{
  const prev = [row('h1', 'SKU1', 'あり', PREV_AT)];
  const next = [row('h1', 'SKU1', 'あり', NOW_AT), row('h-new', 'SKU9', 'なし', NOW_AT)];
  check('③ 新規の行は記録されない', stockChangeRows('ANTONIOLI', prev, next).length === 0);
}

// ④ 消えた行（新が無い）は記録されない
{
  const prev = [row('h1', 'SKU1', 'あり', PREV_AT), row('h-gone', 'SKU8', 'なし', PREV_AT)];
  const next = [row('h1', 'SKU1', 'あり', NOW_AT)];
  check('④ 消えた行は記録されない', stockChangeRows('ANTONIOLI', prev, next).length === 0);
}

// あり⇔なし 以外の変化（空→あり等）は記録しない。前が空・新が空も同じ
{
  const prev = [row('h1', 'SKU1', '', PREV_AT), row('h2', 'SKU2', 'あり', PREV_AT)];
  const next = [row('h1', 'SKU1', 'あり', NOW_AT), row('h2', 'SKU2', '', NOW_AT)];
  check('あり⇔なし以外の変化は記録されない', stockChangeRows('ANTONIOLI', prev, next).length === 0);
}

// 前が空（初回・タブが無い）でも落ちず、新規扱いで記録なし
check('前が空でも落ちない', stockChangeRows('ANTONIOLI', [], [row('h1', 'SKU1', 'あり', NOW_AT)]).length === 0);
check('前が undefined でも落ちない', stockChangeRows('ANTONIOLI', undefined, [row('h1', 'SKU1', 'あり', NOW_AT)]).length === 0);

// 30日の掃除：30日以内は残り、30日より古い行と読めない行は捨てる
{
  const nowMs = Date.parse('2026-12-21T20:02:00+09:00');
  const rows = [
    ['2026-12-21 20:02', 'ANTONIOLI', 'h1', 'SKU1', 'あり', 'なし', PREV_AT],   // 今日 → 残る
    ['2026-11-22 20:02', 'ANTONIOLI', 'h2', 'SKU2', 'なし', 'あり', PREV_AT],   // 29日前 → 残る
    ['2026-11-20 20:02', 'ANTONIOLI', 'h3', 'SKU3', 'あり', 'なし', PREV_AT],   // 31日前 → 捨てる
    ['読めない時刻', 'ANTONIOLI', 'h4', 'SKU4', 'あり', 'なし', PREV_AT],       // 読めない → 捨てる
  ];
  const kept = pruneStockChanges(rows, nowMs);
  check('掃除：30日以内は残り、古い行と読めない行は捨てる', kept.length === 2 && kept[0][2] === 'h1' && kept[1][2] === 'h2');
}

// 見出しは仕様の7列
check('見出しは 時刻／店／ハンドル／品番／前／今／前の取得時刻', JSON.stringify(STOCK_CHANGE_HEADER) === JSON.stringify(['時刻', '店', 'ハンドル', '品番', '前', '今', '前の取得時刻']));

// 直し1：読みが失敗しても差し替えは進む（runner.mjs の流れを再現：包みで変化を取り、その成否に関係なく差し替える）
{
  const logs = [];
  const changes = await stockChangesSafe('ANTONIOLI', async () => { throw new Error('Sheetsの上限'); },
    [row('h1', 'SKU1', 'なし', NOW_AT)], m => logs.push(m));
  let replaced = false;
  if (changes) replaced = true;   // runner は changes が [] でも replaceAll を必ず実行する
  check('直し1 読みが失敗しても落ちず、記録なし（0件）で差し替えへ進む', changes.length === 0 && replaced);
  check('直し1 読みの失敗は say で1行だけ', logs.length === 1 && logs[0].includes('読みが失敗'));
}
// 直し1：読みが成功すれば変化はそのまま返る
{
  const prev = [row('h1', 'SKU1', 'あり', PREV_AT)];
  const next = [row('h1', 'SKU1', 'なし', NOW_AT)];
  const changes = await stockChangesSafe('ANTONIOLI', async () => prev, next, () => {});
  check('直し1 読みが成功すれば変化が返る', changes.length === 1 && changes[0][4] === 'あり' && changes[0][5] === 'なし');
}
// 直し1：書き込みが失敗しても例外を外へ出さない（差し替えは済んだ後に呼ばれる側）
{
  const logs = [];
  const recorded = await recordStockChangesSafe('ANTONIOLI', [['x']], async () => { throw new Error('書けない'); }, m => logs.push(m));
  check('直し1 書きの失敗は false で返り、say で1行だけ', recorded === false && logs.length === 1 && logs[0].includes('記録が失敗'));
  const okRec = await recordStockChangesSafe('ANTONIOLI', [['x']], async () => {}, () => {});
  check('直し1 書きが成功すれば true', okRec === true);
  let called = false;
  const empty = await recordStockChangesSafe('ANTONIOLI', [], async () => { called = true; }, () => {});
  check('直し1 変化0件なら書かずに true', empty === true && !called);
}

console.log(ok ? 'TEST: ALL PASS' : 'TEST: FAILED');
process.exit(ok ? 0 : 1);
