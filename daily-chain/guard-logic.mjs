// 日次チェーンの二重実行防止ガードの判断ロジック（純粋関数）。
//
// 背景（2026-12-20 朝の実績）：定時（06:07 JST）が GitHub 側で遅れ、
// 手動の本番（07:32〜07:43・全段成功）の後に、遅れた定時ラン（08:50〜09:01）が
// もう1回本番を走らせた。同じ日に本番が2回走ると、日報が2セットになり、
// realign-prune の「連続検知」の数えが1日分前倒しになる等の副作用が出る。
// 回復段（recover.mjs）は「起こす側」の判断で二重起動を防いでいるが、
// チェーン本体には「今日すでに成功していたら自分は走らない」歯止めが無かった。
// この関数がその歯止めの判断を担う（daily-chain.mjs の最初で使う）。
//
// 「今日すでに本番が成功している」の判定は、日報（注文一覧ブック「日次チェーン」
// タブ）の行で見る。チェーンは段が失敗したら後段へ進まない作りのため、
// 最終段の行が「成功」で、その備考に「チェーン終了」が含まれていれば、
// その回の全段が成功して完了したことと等しい。
// 部分実行（--from / --to）の行は最終段だけ成功でも「チェーン終了」の印が
// 付かないことがあるため、印が無い行は成功扱いにしない（誤って止めない側ではなく、
// 「完了した本番」と確実に言える行だけを拾う）。

/**
 * 日報の行一覧から、今日（JST）すでに完了した本番の成功を示す行を1つ取り出す。
 * rows: 日報の値の配列（各行は [日時, 段, 結果, 件数, 備考] の配列）。
 * today: 'yyyy-MM-dd'（JST）。lastStageLabel: チェーン最終段の表示名。
 * 無ければ null。
 */
export function findTodayCompletedSuccess(rows, today, lastStageLabel) {
  for (const r of rows || []) {
    if (!Array.isArray(r)) continue;
    const at = String(r[0] ?? '');
    const stage = String(r[1] ?? '');
    const result = String(r[2] ?? '');
    const note = String(r[4] ?? '');
    if (!at.startsWith(today)) continue;
    if (stage !== lastStageLabel) continue;
    if (!result.startsWith('成功')) continue;
    if (!note.includes('チェーン終了')) continue;
    return r;
  }
  return null;
}
