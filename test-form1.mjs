// 形①（色番号などを外した形）での確かめ直しのテスト（2026-12-21）。
// 同じフォルダの form1.mjs から import して `node test-form1.mjs` で実行する。
// 背景：元の形で「競合なし（404／検索0件）」だった物の半数が形①では競合がいた
// （抜き出し検証2回・各10件中5件）。形①の生成規則は検証スクリプトの正本と同一であること、
// 確かめ直しの分岐（見つけた／なし／作れない／確かめられなかった／停止）が仕様どおりであることを確かめる。
import { form1Of, recheckForm1 } from './form1.mjs';
import { buymaSearch } from './kakunin.mjs';

let ng = 0;
const check = (name, ok) => { console.log((ok ? 'ok  ' : 'NG  ') + name); if (!ok) ng++; };

// --- 形①の生成：検証済みサンプル20件（404サンプル10件＋検索0件サンプル10件） ---
{
  const cases = [
    // 404サンプル（notfound404-sample-2026-12-21.md）
    ['VI-1101039HW009QAAAK404-IT', 'VI-1101039HW009QAAAK404'],
    ['LDTB247LCL439GNAA', 'LDTB247LCL439'],
    ['10261881A191066ED9K-4', '10261881A191066ED9K'],
    ['LD1002081003REDBLACK', 'LD1002081003'],
    ['LDJ17PO742BLACK', 'LDJ17PO742'],
    ['MA-317091-IT38', 'MA-317091'],
    ['LDSI1GP0001S18064106F', 'LDSI1GP0001S18064106'],
    ['VE-330730-IT4', 'VE-330730'],
    ['AZIA95PAT RUBYRED', 'AZIA95PAT'],
    ['B0014782FA558 099', 'B0014782FA558'],
    // 検索0件サンプル（searchzero-sample-2026-12-21.md）
    ['PAN74567LH', 'PAN74567'],
    ['62267941612000-3', '62267941612000'],
    ['CH27SMC1671141D-P27', 'CH27SMC1671141D'],
    ['MI-306719-IT', 'MI-306719'],
    ['KQ9795B', 'KQ9795'],
    ['COAFX5ZA0FWD SD740990', 'COAFX5ZA0FWD'],
    ['1131170009FW25M', '1131170009FW25'],
    ['FFLT-PA08', 'FFLT'],
    ['D123CID0650-4', 'D123CID0650'],
    ['J22DL0347J45323406-4', 'J22DL0347J45323406'],
  ];
  for (const [sku, want] of cases) {
    const { f } = form1Of(sku);
    check(`form1Of: ${sku} → ${want}`, f === want);
  }
}

// --- 形①を作れない品番（検索0件サンプルで実際に飛ばされた4件＋端の形） ---
{
  for (const sku of ['K2116RWK89', 'LD8102002JK008IN401', '143206331', 'LDMPCLF208XC722', '', 'ABC']) {
    check(`form1Of: ${JSON.stringify(sku)} は作れない`, form1Of(sku).f === null);
  }
  check('form1Of: 元の形と同じにはならない', form1Of('MA-317091-IT38').f !== 'MA-317091-IT38');
}

// --- 確かめ直しの分岐（取得・解析は差し替え） ---
const foundPage = { st: 200, body: 'FOUND' };
const parseStub = body => body === 'FOUND' ? { cnt: 2, min: 1000 } : body === 'BROKEN' ? null : { cnt: 0 };
{
  // 形①で見つけた
  let seen = null;
  const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async f1 => { seen = f1; return foundPage; }, parse: parseStub });
  check('recheck: 形①で見つけた → found', rc.kind === 'found' && rc.result.cnt === 2 && rc.result.min === 1000);
  check('recheck: 取得は形①の品番で呼ぶ', seen === 'MA-317091');
}
{
  // 形①が404 → none
  const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 404, body: '' }), parse: parseStub });
  check('recheck: 形①が404 → none', rc.kind === 'none');
}
{
  // 形①が200で0件 → none
  const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: 'EMPTY' }), parse: parseStub });
  check('recheck: 形①が200で0件 → none', rc.kind === 'none');
}
{
  // 形①の取得が失敗（err / 500）→ unknown（競合なしと確定させない）
  for (const st of ['err', 'timeout', 500, 503]) {
    const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st, body: '' }), parse: parseStub });
    check(`recheck: 形①の取得が ${st} → unknown`, rc.kind === 'unknown');
  }
}
{
  // 形①が200だがページを解釈できない → unknown
  const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: 'BROKEN' }), parse: parseStub });
  check('recheck: 形①の200が解釈不能 → unknown', rc.kind === 'unknown');
}
{
  // 403/429 → stop
  for (const st of [403, 429]) {
    const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st, body: '' }), parse: parseStub });
    check(`recheck: 形①で ${st} → stop`, rc.kind === 'stop' && rc.st === st);
  }
}
{
  // 作れない品番は取得自体を呼ばない
  let called = false;
  const rc = await recheckForm1({ sku: 'K2116RWK89', check: async () => { called = true; return foundPage; }, parse: parseStub });
  check('recheck: 作れない → unmakable・取得しない', rc.kind === 'unmakable' && !called);
}
{
  // pace は取得の前に1回だけ呼ばれる
  const order = [];
  await recheckForm1({ sku: 'MA-317091-IT38', pace: async () => { order.push('pace'); }, check: async () => { order.push('check'); return foundPage; }, parse: parseStub });
  check('recheck: pace は取得の前に1回', order.join(',') === 'pace,check');
}

// --- 実物の解析部品（kakunin の buymaSearch）と組み合わせた形 ---
{
  const page = '<ul><li class="product x"><div class="product_img" price="60230" syo_name="Max Mara Vernice Skirt MA-317091" brand_name="Max Mara"></div>' +
    '<span class="product_Buyer"><a href="/buyer/999.html">italist</a></span></li></ul>';
  const rc = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: page }), parse: (b, f1) => buymaSearch(b, f1, 'Max Mara') });
  check('recheck×buymaSearch: 形①のページで競合を見つける', rc.kind === 'found' && rc.result.min === 60230 && rc.result.cnt === 1);
  const rc2 = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: '<html><body>該当する商品はありません</body></html>' }), parse: (b, f1) => buymaSearch(b, f1, 'Max Mara') });
  check('recheck×buymaSearch: 出品が無いページ → none', rc2.kind === 'none');
}

console.log(ng ? `\n失敗 ${ng} 件` : '\n全部合格');
process.exit(ng ? 1 : 0);
