// 一本プログラムの候補の並びと再確認の上限（2026-12-21 夕の直し）のテスト。
// 同じフォルダの ichihon-logic.mjs から import して `node test-ichihon-order.mjs` で実行する。
// 直しの内容：①同点では再確認（g:1）より新規（g:0）を先にする ②再確認は1回150件（RECHECK_CAP）まで
// 背景：2026-12-21 13:07の回で、再確認プール約1,058件が同点で先頭を占め、候補確認 約460件のうち初めての確認は約100件だけだった
import { orderCand, RECHECK_CAP } from './ichihon-logic.mjs';

let ng = 0;
const check = (name, ok) => { console.log((ok ? 'ok  ' : 'NG  ') + name); if (!ok) ng++; };
const item = (p, g, id) => ({ sku: 'SKU' + id, brand: 'B', p, g });

// --- 並びの基本 ---
{
  const xs = [item(100, 1, 1), item(100, 0, 2), item(200, 1, 3), item(50, 0, 4)];
  const o = orderCand(xs, 10);
  check('orderCand: 点が高い順が最優先（再確認でも点が高ければ先）', o[0].sku === 'SKU3');
  check('orderCand: 同点では新規が再確認より先', o[1].sku === 'SKU2' && o[2].sku === 'SKU1');
  check('orderCand: 点が低い新規は最後', o[3].sku === 'SKU4');
  check('orderCand: 元の配列は書き換えない', xs[0].sku === 'SKU1' && xs.length === 4);
  check('orderCand: 空でも壊れない', orderCand([], 10).length === 0);
}

// --- 再確認の上限 ---
{
  const xs = [];
  for (let i = 0; i < 10; i++) xs.push(item(1000 - i, 1, 'r' + i));   // 再確認10件（点は r0 が最高）
  for (let i = 0; i < 5; i++) xs.push(item(10, 0, 'n' + i));          // 新規5件（点は低い）
  const o = orderCand(xs, 3);
  check('orderCand: 再確認は上限まで（3件）', o.filter(w => w.g === 1).length === 3);
  check('orderCand: 上限に入る再確認は点の高い順', o.filter(w => w.g === 1).map(w => w.sku).join(',') === 'SKUr0,SKUr1,SKUr2');
  check('orderCand: 新規は上限の対象外で全部残る', o.filter(w => w.g === 0).length === 5);
  check('orderCand: 上限0なら再確認は全部次の回へ', orderCand(xs, 0).every(w => w.g === 0));
}
check('RECHECK_CAP: 既定値は150（1日約1,058件÷定時8回→切り上げ）', RECHECK_CAP === 150);
{
  const xs = [];
  for (let i = 0; i < 400; i++) xs.push(item(100, 1, 'r' + i));
  check('orderCand: 既定の上限が効く（再確認400件→150件）', orderCand(xs).filter(w => w.g === 1).length === 150);
}

// --- 模擬：2026-12-21 13:07の回の再現と前後比較 ---
// 再確認プール1,058件と新規5,000件が、ブランド単位の点（同点だらけ）で混ざっている状態。
// 1回の候補確認 約460件を先頭から消化したとき、初めての確認（新規）が何件入るかを旧並びと新並びで比べる
{
  const bands = [100000, 50000, 0];
  const mk = (counts, g, tag) => counts.flatMap((c, bi) => Array.from({ length: c }, (_, i) => item(bands[bi], g, tag + bi + '_' + i)));
  const pool = [...mk([500, 300, 258], 1, 'r'), ...mk([500, 1500, 3000], 0, 'n')];   // 再確認1,058件・新規5,000件
  const BUDGET = 460;
  const oldOrder = [...pool].sort((a, b) => b.p - a.p || b.g - a.g);                  // 旧：同点で再確認が先・上限なし
  const oldFirst = oldOrder.slice(0, BUDGET).filter(w => w.g === 0).length;
  const newOrder = orderCand(pool);
  const newFirst = newOrder.slice(0, BUDGET).filter(w => w.g === 0).length;
  check(`模擬: 旧並びでは初めての確認が枠の2割ほど（${oldFirst}件/${BUDGET}件）`, oldFirst < BUDGET * 0.25);
  check(`模擬: 新並びでは初めての確認が枠の大半（${newFirst}件/${BUDGET}件）`, newFirst >= BUDGET * 0.85);
  check('模擬: 新並びでも再確認は1日分が残る（上限150件だけ今回・残りは次の回）', newOrder.filter(w => w.g === 1).length === 150 && pool.filter(w => w.g === 1).length === 1058);
}

console.log(ng ? `\n${ng}件の失敗` : '\n全部合格');
process.exit(ng ? 1 : 0);
