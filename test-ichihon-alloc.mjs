// 一本プログラムの確認枠の配分（2026-12-21の直し）のテスト。
// 同じフォルダの ichihon-logic.mjs から import して `node test-ichihon-alloc.mjs` で実行する。
// 直しの内容：①候補は「不足分÷合格率」で打ち切らず、出品中の1日1周の残りの枠で需要の点の高い順に全部見る
// ②1回で終わらなければ次の回へつなぐ（chainMore が確認の残り leftWant を見る）
import { candScore, chainMore } from './ichihon-logic.mjs';

let ng = 0;
const check = (name, ok) => { console.log((ok ? 'ok  ' : 'NG  ') + name); if (!ok) ng++; };

// --- candScore（需要の点） ---
check('candScore: 売れ筋が一番高い', candScore(true, false, 0) > candScore(false, true, 1e5));
check('candScore: カタログ一致がブランド反応だけより高い', candScore(false, true, 0) > candScore(false, false, 1e5));
check('candScore: ブランド反応は上限10万で止まる', candScore(false, false, 999999) === 1e5);
check('candScore: 何も無ければ0', candScore(false, false, 0) === 0 && candScore(false, false, undefined) === 0);
check('candScore: 合算（売れ筋＋カタログ＋反応）', candScore(true, true, 30000) === 1e6 + 5e5 + 30000);
check('candScore: 候補の点は出品中（1e9以上）・数え直し（9e8）より必ず低い', candScore(true, true, 1e5) < 9e8);

// --- chainMore（次の回へつなぐか） ---
const base = { live: '', halt: '', waitCand: 0, waitCur: 0, rest: 0, stopWhy: '', leftWant: 0 };
check('chainMore: 残りが無ければつながない', chainMore({ ...base }) === false);
check('chainMore: 確認の残りがあり時間切れならつなぐ', chainMore({ ...base, leftWant: 500, stopWhy: 'この回の時間切れ' }) === true);
check('chainMore: 確認の残りがあり正常に終わってもつなぐ', chainMore({ ...base, leftWant: 500 }) === true);
check('chainMore: BUYMAに止められた回はつながない', chainMore({ ...base, leftWant: 500, stopWhy: 'BUYMAが403を返したので止めた' }) === false);
check('chainMore: 接続の失敗が続いた回はつながない', chainMore({ ...base, leftWant: 500, stopWhy: '接続の失敗が続いたので止めた' }) === false);
check('chainMore: 送る枠の都合で止めた回はつながない', chainMore({ ...base, leftWant: 500, stopWhy: '送る枠が空いたので、確認をやめて送る' }) === false);
check('chainMore: 従来の条件（数え直し待ち）でもつなぐ', chainMore({ ...base, waitCur: 3 }) === true && chainMore({ ...base, waitCand: 3 }) === true);
check('chainMore: 従来の条件（送信の残り）でもつなぐ', chainMore({ ...base, rest: 21 }) === true);
check('chainMore: 止める札（halt）があればつながない', chainMore({ ...base, leftWant: 500, halt: '停止中' }) === false);
check('chainMore: test・probe はつながない', chainMore({ ...base, leftWant: 500, live: 'test' }) === false && chainMore({ ...base, leftWant: 500, live: 'probe' }) === false);

// --- 配分の組み立て（ichihon.mjs と同じ並べ方）の模擬確認 ---
// 出品中 4,965件（p=1e9〜2e9台）＋未確認の候補 39,239件（p=candScore）を優先順に並べ、
// 1回の枠800件ずつ消化する。出品中が先に全部終わり、その後は候補が需要の高い順に出ることを確かめる
{
  let seed = 42; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const want = [];
  for (let i = 0; i < 4965; i++) want.push({ kind: '出品中', p: 1e9 + Math.floor(rnd() * 1e9) });
  const candP = [];
  for (let i = 0; i < 39239; i++) { const p = candScore(rnd() < 0.01, rnd() < 0.05, Math.floor(rnd() * 2e5)); candP.push(p); want.push({ kind: '候補', p }); }
  want.sort((a, b) => b.p - a.p);
  const BUDGET = 800; let runs = 0, lastListingRun = 0; const candOrder = [];
  for (let i = 0; i < want.length; i += BUDGET) {
    runs++;
    const slice = want.slice(i, i + BUDGET);
    if (slice.some(w => w.kind === '出品中')) lastListingRun = runs;
    for (const w of slice) if (w.kind === '候補') candOrder.push(w.p);
  }
  check(`模擬: 出品中4,965件は候補より先に終わる（出品中を含む最後の回=${lastListingRun}・全${runs}回）`, lastListingRun === Math.ceil(4965 / BUDGET));
  check('模擬: 候補は需要の点の高い順に出る', candOrder.every((p, i) => i === 0 || candOrder[i - 1] >= p));
  check('模擬: 候補の先頭は売れ筋・カタログ一致の物', candOrder[0] >= 1.5e6);
  check('模擬: 全候補39,239件がいつか枠に入る', candOrder.length === 39239);
}

console.log(ng ? `\n${ng}件の失敗` : '\n全部合格');
process.exit(ng ? 1 : 0);
