// 在庫の変化の記録（2026-12-21 Claude決定）：店タブ（S_<店>）は取得のたびに全件差し替えで履歴が無く、
// 在庫判定の食い違いを事後に追えなかった。差し替えの直前に前の値と比べて、在庫（L列）が
// 「あり⇔なし」で変わった行だけを RAWブックの「在庫の変化」タブへ1行ずつ残す（記録だけ・通知は付けない）。
// 対象は S_ の店タブだけ（2026-12-21 直し2で実読み確認）：S2_<店> は台帳（L_<店>）から作る派生ビューで、
// 在庫の判定に使っている経路は無い（ichihon は THEBS／LN-CC を台帳から読み S2_ は読まない。S2_ の読みは
// incremental の初回の種作りだけ）。台帳は増分マージで前が残るため、S2_ には同じ記録は足さない。
// 全件の履歴は持たない（RAWブックが膨らみ Sheets の上限を圧迫するため）。30日より古い行は追記のついでに捨てる。
// 店タブの列：A店 B handle C ブランド D 商品名 E 種類 F タグ G SKU（品番） H 最安 I 最高 J 定価
//             K 在庫サイズ L 在庫 M URL N 取得時刻(JST) O 通貨 P 画像URL
export const STOCK_CHANGE_HEADER = ['時刻', '店', 'ハンドル', '品番', '前', '今', '前の取得時刻'];
const HANDLE = 1, SKU = 6, STOCK = 11, AT = 13;

// 前の行と新しい行をハンドル（B列）で突き合わせ、在庫があり⇔なしで変わった行だけを記録行にして返す。
// 記録行：[今回の取得時刻（新しい行のN列）, 店, ハンドル, 品番（G列）, 前の在庫, 今の在庫, 前の取得時刻]
// 新規の行（前が無い）・消えた行（新が無い）・変わらない行・あり/なし以外の値の変化は記録しない。
export function stockChangeRows(shop, prevRows, newRows) {
  const prev = new Map();
  for (const r of prevRows || []) if (r && r[HANDLE]) prev.set(String(r[HANDLE]), r);
  const out = [];
  for (const r of newRows || []) {
    if (!r || !r[HANDLE]) continue;
    const p = prev.get(String(r[HANDLE]));
    if (!p) continue;   // 新規の行（前が無い）は記録しない
    const before = String(p[STOCK] || ''), now = String(r[STOCK] || '');
    if (before === now) continue;   // 変わらない行は記録しない
    if (!((before === 'あり' && now === 'なし') || (before === 'なし' && now === 'あり'))) continue;
    out.push([String(r[AT] || ''), shop, String(r[HANDLE]), String(r[SKU] || ''), before, now, String(p[AT] || '')]);
  }
  return out;
}

const err1 = e => String(e && e.message || e).slice(0, 120);

// 記録のための読みが失敗しても、本業（店タブの差し替え）を止めないための包み（2026-12-21 Claude直し1）。
// readPrev（前の行を読む関数）が失敗したら、say で1行だけ出して [] を返す（記録なしで差し替えへ進む）。
export async function stockChangesSafe(shop, readPrev, newRows, say) {
  try { return stockChangeRows(shop, await readPrev(), newRows); }
  catch (e) { say(`${shop}：在庫の変化のための読みが失敗（記録なし・差し替えは進める）：${err1(e)}`); return []; }
}

// 記録の書き込みが失敗しても、例外を外へ出さないための包み（2026-12-21 Claude直し1）。
// record（「在庫の変化」へ書く関数）が失敗したら、say で1行だけ出して false を返す。
export async function recordStockChangesSafe(shop, changes, record, say) {
  if (!changes.length) return true;
  try { await record(changes); return true; }
  catch (e) { say(`${shop}：在庫の変化の記録が失敗（差し替えは済み）：${err1(e)}`); return false; }
}

// 30日より古い行を捨てる。時刻は 'YYYY-MM-DD HH:MM'（JST）。読めない行も捨てる（記録の形が違う物は残さない）。
export function pruneStockChanges(rows, nowMs, days = 30) {
  const lim = nowMs - days * 864e5;
  return (rows || []).filter(r => {
    const t = Date.parse(String((r || [])[0] || '').replace(' ', 'T') + ':00+09:00');
    return Number.isFinite(t) && t >= lim;
  });
}
