// 反応の点数からカートを外した直し（2026-12-20 論点7）のテスト。
// カートは公開ページに数字が無く取得できないため「未取得」として扱い、優先の計算に入れない。
// 同じフォルダの ichihon-logic.mjs から import して `node test-reaction-score.mjs` で実行する。
// ネットワーク・シート・鍵は使わない（score / plan / reaction は純粋関数）。
import { score, plan, reaction } from './ichihon-logic.mjs';

let ok = true;
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); ok = ok && cond; };

// --- score：カートの値で点数が変わらない ---
{
  const base = score(6000, 100000, 0, { wish: 0, view: 0, cart: 0 });
  check('score：カート99でも点数は同じ（カートは未取得で計算に入れない）', score(6000, 100000, 0, { wish: 0, view: 0, cart: 99 }) === base);
  check('score：カート欄が無い物（undefined）でも同じ', score(6000, 100000, 0, { wish: 0, view: 0 }) === base);
  check('score：ほしいもの1で+5', score(6000, 100000, 0, { wish: 1, view: 0 }) === base + 5);
  check('score：閲覧3で+1', score(6000, 100000, 0, { wish: 0, view: 3 }) === base + 1);
}

// --- plan：枠の外で残すのは「ほしいもの」がある物だけ（カートだけでは残さない） ---
{
  const cur = [
    { id: 'A', sku: 'SKU-A', state: 'ok', score: 10, profit: 5000, price: 10000, now: 10000, wish: 1, view: 0, cart: 0 },
    { id: 'B', sku: 'SKU-B', state: 'ok', score: 9, profit: 5000, price: 10000, now: 10000, wish: 0, view: 0, cart: 99 },
    { id: 'C', sku: 'SKU-C', state: 'ok', score: 8, profit: 5000, price: 10000, now: 10000, wish: 2, view: 0, cart: 0 },
  ];
  const P = plan(cur, [], 1);
  check('plan：ほしいものがある C は枠の外でも残る', P.top.some(r => r.id === 'C'));
  check('plan：カートだけの B は残らず「上位に入らない」で停止側', P.stop.some(r => r.id === 'B' && r.why === '上位に入らない') && !P.top.some(r => r.id === 'B'));
}

// --- reaction：公開ページから読めるのは閲覧とほしいものだけ（カートは返さない） ---
{
  const html = '<html><body><div>アクセス： 12</div><div>お気に入りアイテム登録： 3人</div></body></html>';
  const z = reaction(html);
  check('reaction：閲覧とほしいものを読む', !!z && z.view === 12 && z.wish === 3);
  check('reaction：カートは含まれない', !!z && !('cart' in z));
}

console.log(ok ? 'TEST: ALL PASS' : 'TEST: FAIL');
process.exit(ok ? 0 : 1);
