// 一本プログラムの候補の関門（画像が使えない店だけを外す・2026-12-21の直し）のテスト。
// 陽貴さんの2026-12-17の決定「店の写真でも出す。外すのは画像が使えない5店だけ」に合わせ、
// それまでの関門（IMAGE_OK_SHOPS＝0店のため全店の候補が落ちていた）を imageNgShop に置き換えた。
// `node test-ichihon-gate.mjs` で実行する。
import { imageNgShop } from './ichihon-logic.mjs';
import { FORBIDDEN_SHOPS } from './send-queue.mjs';

let ng = 0;
const check = (name, ok) => { console.log((ok ? 'ok  ' : 'NG  ') + name); if (!ok) ng++; };

// --- 外す5店（表記ゆれ含む） ---
for (const s of ['THE_WEBSTER', 'THE WEBSTER', 'The Webster', 'the_webster',
  'The_Double_F', 'THE DOUBLE F', 'the-double-f',
  'MICHELE_FRANZESE', 'Michele Franzese', 'michelefranzese',
  'FARFETCH', 'Farfetch', 'farfetch',
  'CETTIRE', 'Cettire', 'cettire'])
  check(`外す店: ${s}`, imageNgShop(s) === true);

// --- 禁止の仕入れ先は全て外す側に入る（FORBIDDEN_SHOPS とずれないこと） ---
for (const s of FORBIDDEN_SHOPS) check(`禁止の仕入れ先を含む: ${s}`, imageNgShop(s) === true);
check('World_Class_Fashion（表記ゆれ）も外す', imageNgShop('WORLD CLASS FASHION') === true && imageNgShop('world class fashion') === true);

// --- 今使っている店は全部通る ---
for (const s of ['italist', 'ANTONIOLI', 'G_and_B', 'BIFFI', 'Feuille_Shop', 'BRUNA_ROSSO', 'SIEBENTASCHEN', 'SVRN',
  'colognese', 'END', 'JULIAN', 'Le_Lunetier_Milano', 'SLAMJAM', 'WISE_BOUTIQUE', 'le_Noir', 'nugnes1920', 'SNS', 'THEBS', 'LN-CC'])
  check(`通す店: ${s}`, imageNgShop(s) === false);

// --- 店名が無い・読めない時は外さない（関門で落とさない） ---
check('空・未定義は通す', imageNgShop('') === false && imageNgShop(undefined) === false && imageNgShop(null) === false);

// --- 関門の模擬：候補集合から外れるのは画像が使えない店の分だけ ---
{
  const best = new Map([
    ['SKU1', { shop: 'italist' }], ['SKU2', { shop: 'THE WEBSTER' }], ['SKU3', { shop: 'FARFETCH' }],
    ['SKU4', { shop: 'THEBS' }], ['SKU5', { shop: 'Cettire' }], ['SKU6', { shop: 'ANTONIOLI' }],
  ]);
  let z = 0; for (const [k, v] of best) if (imageNgShop(v.shop)) { best.delete(k); z++; }
  check(`模擬: 外れたのは3件（残り${best.size}件）`, z === 3 && best.size === 3 && best.has('SKU1') && best.has('SKU4') && best.has('SKU6'));
}

console.log(ng ? `\n${ng}件の失敗` : '\n全部合格');
process.exit(ng ? 1 : 0);
