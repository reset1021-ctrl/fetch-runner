// 形①（色番号などを外した形）での確かめ直しのテスト（2026-12-21）。
// 同じフォルダの form1.mjs から import して `node test-form1.mjs` で実行する。
// 背景：元の形で「競合なし（404／検索0件）」だった物の半数が形①では競合がいた
// （抜き出し検証2回・各10件中5件）。形①の生成規則は検証スクリプトの正本と同一であること、
// 確かめ直しの分岐（見つけた／なし／作れない／確かめられなかった／停止）が仕様どおりであることを確かめる。
import { form1Of, recheckForm1, colorWordsOf, colorKept, unionRivals, colorFieldColors, colorFieldKept, ownColors, ownColorsWithFetch, baseColors } from './form1.mjs';
import { buymaSearch, mergeSearchResults, colorFieldFallback } from './kakunin.mjs';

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
  // 作れない品番（数字で終わらない形）は取得自体を呼ばない
  let called = false;
  const rc = await recheckForm1({ sku: 'ABCDEFGH', check: async () => { called = true; return foundPage; }, parse: parseStub });
  check('recheck: 作れない → unmakable・取得しない', rc.kind === 'unmakable' && !called);
}
{
  // 「区切りなし・末尾数字」で形①を作れない品番は、取得せずに「確かめられなかった（nofetch）」へ倒す
  for (const sku of ['K2116RWK89', '11567918091809', 'RS25072', 'LDMPCLF208XC722']) {
    let called = false;
    const rc = await recheckForm1({ sku, check: async () => { called = true; return foundPage; }, parse: parseStub });
    check(`recheck: ${sku} は未確認（nofetch）に倒す`, rc.kind === 'unknown' && rc.nofetch === true && !called);
  }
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

// --- 規則d：初回79件で「作れなかった」38件（first79-recheck-2026-12-21.md）の実物フィクスチャ ---
{
  const makable = [
    ['817166V5AG13299', '817166V5AG'], ['F0X1ZTHU2AXN0000', 'F0X1ZTHU2AXN'],
    ['FTDFKLHULYLN0000', 'FTDFKLHULYLN'], ['852334TTL781240', '852334TTL'],
    ['FTC17TFUBGBN0000', 'FTC17TFUBGBN'], ['S56WF0161P4300T5166', 'S56WF0161P4300T'],
    ['S74KB0819S39021900', 'S74KB0819S'], ['F27DQTFQZAES8100', 'F27DQTFQZAES'],
    ['MPF26DN00201', 'MPF26DN'], ['FXXDATJBSR9B6724', 'FXXDATJBSR9B'],
    ['GC000581D124222157', 'GC000581D'], ['LDJ08WC0009P8931001', 'LDJ08WC0009P'],
    ['LDJ03GP0168J14818001', 'LDJ03GP0168J'], ['LDJ22GP0153J14511106', 'LDJ22GP0153J'],
    ['LDJ21GP0153J14747331', 'LDJ21GP0153J'], ['LDJ47GP0164J15365102', 'LDJ47GP0164J'],
    ['GUP01053P00066735759', 'GUP01053P'], ['LDJ03GP0150J14747001', 'LDJ03GP0150J'],
    ['MWL437OF1157035', 'MWL437OF'], ['M61045MM08LM6713', 'M61045MM08LM'],
    ['LDJ08ZH0123P9447001', 'LDJ08ZH0123P'], ['LDJ07ZH0059P8930280', 'LDJ07ZH0059P'],
  ];
  for (const [sku, want] of makable) check(`form1Of 規則d: ${sku} → ${want}`, form1Of(sku).f === want);
  const stillNull = ['26260161726E15', 'N0611707C05', '271E15', '10270391A193412B020',
    '10221851A167321B000', 'D233006BLINK011', 'RO01F6701TUS09', '11567918091809',
    '2611131201600021', 'RS25072', 'MCC00TCO122U901', 'MCC00UCO122U897', '2500996S642',
    'A1212281AYG1', '6201005302P154SMP154', '5403000MWL0098N401'];
  for (const sku of stillNull) check(`form1Of 規則d: ${sku} は作れないまま`, form1Of(sku).f === null);
}

// --- 色の語の抽出 ---
{
  check('color: ブラック → BLACK', JSON.stringify(colorWordsOf('スカート ブラック')) === '["BLACK"]');
  check('color: Black → BLACK', JSON.stringify(colorWordsOf('Skirt Black')) === '["BLACK"]');
  check('color: ネイビー → NAVY', JSON.stringify(colorWordsOf('ネイビー')) === '["NAVY"]');
  check('color: グレーとGREYは同じGRAY', JSON.stringify(colorWordsOf('グレー')) === '["GRAY"]' && JSON.stringify(colorWordsOf('GREY')) === '["GRAY"]');
  check('color: ボルドー → BURGUNDY', JSON.stringify(colorWordsOf('ボルドー')) === '["BURGUNDY"]');
  check('color: REDBLACK は RED と BLACK', JSON.stringify(colorWordsOf('LD1002081003REDBLACK')) === '["BLACK","RED"]');
  check('color: 色の語が無ければ空', colorWordsOf('MA-317091').length === 0);
  const kept = colorKept([{ t: 'バッグ ブラック' }, { t: 'バッグ ブラウン' }, { t: 'バッグ' }], ['BROWN'], e => e.t);
  check('colorKept: 色が合う物だけ残す', kept.length === 1 && kept[0].t === 'バッグ ブラウン');
}

// --- 色ルール×buymaSearch（Claude指摘の形: 形①で別の色の安い競合が出る） ---
{
  const li = (price, name, shop) => `<li class="product x"><div class="product_img" price="${price}" syo_name="${name}" brand_name="Antonioli"></div>` +
    `<span class="product_Buyer"><a href="/buyer/999.html">${shop}</a></span></li>`;
  // 元の商品は BROWN。形① M4265VC のページに、ブラックの59,122円とブラウンの130,000円が出ている
  const page = '<ul>' + li(59122, 'Rick Owens M4265VC レザーバッグ ブラック', 'GUHADA') + li(130000, 'Rick Owens M4265VC レザーバッグ ブラウン', 'OTHERSHOP') + '</ul>';
  const origColors = colorWordsOf('M4265VC BROWN');
  const r = buymaSearch(page, 'M4265VC', 'Antonioli', origColors);
  check('color×buymaSearch: 色が合う物だけ数える（最安はブラウンの130,000円）', r && r.min === 130000 && r.cnt === 1);
  const pageBlackOnly = '<ul>' + li(59122, 'Rick Owens M4265VC レザーバッグ ブラック', 'GUHADA') + '</ul>';
  check('color×buymaSearch: 色が合う物が無ければ null（＝確かめられなかった）', buymaSearch(pageBlackOnly, 'M4265VC', 'Antonioli', origColors) === null);
  check('color×buymaSearch: origColors を渡さなければ従来どおり全部数える', buymaSearch(page, 'M4265VC', 'Antonioli').min === 59122);
  const rc = await recheckForm1({ sku: 'M4265VC BROWN', check: async () => ({ st: 200, body: pageBlackOnly }),
    parse: (b, f) => buymaSearch(b, f, 'Antonioli', origColors) });
  check('color×recheck: 色違いしか出なければ unknown', rc.kind === 'unknown');
  const rc2 = await recheckForm1({ sku: 'M4265VC BROWN', check: async () => ({ st: 200, body: page }),
    parse: (b, f) => buymaSearch(b, f, 'Antonioli', origColors) });
  check('color×recheck: 色が合う競合は found で最安130,000円', rc2.kind === 'found' && rc2.result.min === 130000);
}

// --- 色の対応表：同じ色の別の書き方は同じ色とみなす（2026-12-21 Claude決定） ---
{
  const cases = [
    ['NERO', 'BLACK'], ['NOIR', 'BLACK'], ['BIANCO', 'WHITE'], ['BLANC', 'WHITE'],
    ['ROSSO', 'RED'], ['ROUGE', 'RED'], ['ROJO', 'RED'], ['BLEU', 'BLUE'], ['AZUL', 'BLUE'],
    ['VERDE', 'GREEN'], ['MARRONE', 'BROWN'], ['MARRON', 'BROWN'], ['GRIGIO', 'GRAY'], ['GRIS', 'GRAY'],
    ['ROSA', 'PINK'], ['ROSE', 'PINK'], ['GIALLO', 'YELLOW'], ['ARANCIONE', 'ORANGE'],
    ['VIOLA', 'PURPLE'], ['ARGENTO', 'SILVER'], ['ORO', 'GOLD'], ['AVORIO', 'IVORY'],
    ['BORDEAUX', 'BURGUNDY'], ['CAMMELLO', 'CAMEL'], ['ANTRACITE', 'CHARCOAL'],
  ];
  for (const [w, canon] of cases)
    check(`対応表: ${w} → ${canon}`, JSON.stringify(colorWordsOf('バッグ ' + w)) === `["${canon}"]`);
  check('対応表: Nero e latte は BLACK を含む', colorWordsOf('RP01F6316KP1 0911 Nero e latte').includes('BLACK'));
  const kept = colorKept([{ t: 'バッグ NERO' }, { t: 'バッグ ROSSO' }, { t: 'バッグ ブラック' }], colorWordsOf('バッグ ブラック'), e => e.t);
  check('対応表: NERO と ブラック は同じ色として残る', kept.length === 2 && kept[0].t === 'バッグ NERO' && kept[1].t === 'バッグ ブラック');
}

// --- 近いだけの色は合わない：修飾語つきの色は、付いていない色と別の色（2026-12-21 Claude決定） ---
{
  check('色合い: ダークブラウン は BROWN でなく DARK:BROWN', JSON.stringify(colorWordsOf('ダークブラウン')) === '["DARK:BROWN"]');
  check('色合い: DARK BROWN も DARK:BROWN', JSON.stringify(colorWordsOf('DARK BROWN')) === '["DARK:BROWN"]');
  // オフホワイト は旧ルールでは OFF:WHITE だったが、ブランド名（OFF-WHITE）として
  // 伏せる新ルール（2026-12-21 Claude指定）が優先する。修飾語の段自体は残る
  check('色合い: オフホワイト はブランド名として伏せる（旧ルールから変更）', colorWordsOf('オフホワイト').length === 0);
  check('色合い: OFF BLACK は OFF:BLACK のまま（修飾語の段は残る）', JSON.stringify(colorWordsOf('OFF BLACK')) === '["OFF:BLACK"]');
  check('色合い: ホワイト は WHITE のまま', JSON.stringify(colorWordsOf('ホワイト')) === '["WHITE"]');
  check('色合い: ブラウン は BROWN のまま', JSON.stringify(colorWordsOf('ブラウン')) === '["BROWN"]');
  const kept = colorKept([{ t: 'バッグ ダークブラウン' }, { t: 'バッグ ブラウン' }], colorWordsOf('バッグ ブラウン'), e => e.t);
  check('色合い: 元がブラウンならダークブラウンは残らない', kept.length === 1 && kept[0].t === 'バッグ ブラウン');
  const kept2 = colorKept([{ t: 'バッグ ダークブラウン' }, { t: 'バッグ ブラウン' }], colorWordsOf('バッグ ダークブラウン'), e => e.t);
  check('色合い: 元がダークブラウンならダークブラウンだけ残る', kept2.length === 1 && kept2[0].t === 'バッグ ダークブラウン');
  // 留保2件の形（first79-recheck2）: コード違い・色名近似は同色と数えない
  const orig9 = colorWordsOf('RR01F2279UC 11 BIANCO ミルクホワイト');
  const kept9 = colorKept([{ t: 'RR01F2279 UC 51 オフホワイト アイボリー ミルクウォッシュ' }], orig9, e => e.t);
  check('色合い: #9の形（オフホワイト・ミルクウォッシュ）はミルクホワイトと合わない', kept9.length === 0);
  const orig2 = colorWordsOf('RP01F6316KP1 0911 NERO');
  const kept2b = colorKept([{ t: 'RP01F6316KP109' }], orig2, e => e.t);
  check('色合い: #2の形（色の語なし・コード違い）は同色と数えない', kept2b.length === 0);
}

// --- 色の対応表×buymaSearch：イタリア語表記の元の商品に、日本語表記の競合が当たる ---
{
  const li = (price, name, shop) => `<li class="product x"><div class="product_img" price="${price}" syo_name="${name}" brand_name="Antonioli"></div>` +
    `<span class="product_Buyer"><a href="/buyer/999.html">${shop}</a></span></li>`;
  const page = '<ul>' + li(75815, 'C.P. Company COPT115F3064 ブラック', 'BRING') + li(70000, 'C.P. Company COPT115F3064 ブラウン', 'OTHERSHOP') + '</ul>';
  const r = buymaSearch(page, 'COPT115F3064', 'Antonioli', colorWordsOf('COPT115F3064 NERO'));
  check('対応表×buymaSearch: NERO の商品にブラックの競合だけが当たる', r && r.min === 75815 && r.cnt === 1);
}

// --- unionRivals：元の形と形①の競合を重ねずに合わせ、一番安い物を取る ---
{
  const key = e => 'id:' + e.id, price = e => e.p;
  const u = unionRivals([{ p: 130000, id: 'x' }, { p: 140000, id: 'y' }], [{ p: 120000, id: 'z' }, { p: 130000, id: 'x' }], key, price);
  check('union: 重なった出品は1件に数える', u.cnt === 3 && u.list.length === 3);
  check('union: 一番安い物は両方の中から', u.min === 120000 && u.cheapest.id === 'z');
  const e = unionRivals([], [], key, price);
  check('union: 両方空なら空', e.cnt === 0 && e.min === null && e.cheapest === null);
  const o = unionRivals([{ p: 5000, id: 'a' }], [], key, price);
  check('union: 片方だけでも動く', o.cnt === 1 && o.min === 5000);
}

// --- 他店ありの物の合わせ方（呼び出し側の規則変更を、実物の部品で再現） ---
{
  const li = (price, name, shop) => `<li class="product x"><div class="product_img" price="${price}" syo_name="${name}" brand_name="Antonioli"></div>` +
    `<span class="product_Buyer"><a href="/buyer/999.html">${shop}</a></span></li>`;
  // 元の形（M4265VC BROWN）ではブラウンの130,000円が1件見えている
  const origPage = '<ul>' + li(130000, 'Rick Owens M4265VC BROWN レザーバッグ', 'SHOPA') + '</ul>';
  const orig = buymaSearch(origPage, 'M4265VC BROWN', 'Antonioli');
  check('他店あり: 元の形の結果が取れる', orig.cnt === 1 && orig.min === 130000);
  // 形①（M4265VC）では、色が合うブラウンの120,000円と、色違いのブラック59,122円が出る
  const f1Page = '<ul>' + li(120000, 'Rick Owens M4265VC レザーバッグ ブラウン', 'SHOPB') + li(59122, 'Rick Owens M4265VC レザーバッグ ブラック', 'GUHADA') + '</ul>';
  const rc = await recheckForm1({ sku: 'M4265VC BROWN', check: async () => ({ st: 200, body: f1Page }),
    parse: (b, f) => buymaSearch(b, f, 'Antonioli', colorWordsOf('M4265VC BROWN')) });
  check('他店あり: 形①で色が合う競合が見つかる', rc.kind === 'found' && rc.result.min === 120000);
  const merged = mergeSearchResults(orig, rc.result);
  check('他店あり: 最安は両方の中で一番安い120,000円・件数は重ねず2件', merged.min === 120000 && merged.cnt === 2 && merged.shop === 'SHOPB');
  // 形①が作れない品番でも、元の形で見えた競合は残す（呼び出し側は rc.kind が found 以外なら元の結果を使う）
  const rc2 = await recheckForm1({ sku: 'ABCDEFGH', check: async () => ({ st: 200, body: f1Page }), parse: (b, f) => buymaSearch(b, f, 'Antonioli') });
  check('他店あり: 形①が作れない → unmakable（元の結果を残す側）', rc2.kind === 'unmakable');
}

// --- 色の拾い方の穴（2026-12-21 Claudeが本線 c33e390 を実物で試して発見） ---
{
  // 「金具」「銀具」の金・銀は色に数えない
  check('色の穴: バッグ 金具 → 色なし', colorWordsOf('バッグ 金具').length === 0);
  check('色の穴: バッグ 銀具 → 色なし', colorWordsOf('バッグ 銀具').length === 0);
  check('色の穴: ブラック バッグ 金具 → BLACKだけ', JSON.stringify(colorWordsOf('ブラック バッグ 金具')) === '["BLACK"]');
  // 金具の直前の色の語は色に数えない（金具の色は商品の色ではない。2026-12-21 Claudeの追加の直し）
  check('色の穴: ブラック バッグ ゴールド金具 → BLACKのみ',
    JSON.stringify(colorWordsOf('ブラック バッグ ゴールド金具')) === '["BLACK"]');
  check('色の穴: バッグ シルバー金具 → 色なし',
    colorWordsOf('バッグ シルバー金具').length === 0);
  check('色の穴: BAG GOLD HARDWARE → 色なし',
    colorWordsOf('BAG GOLD HARDWARE').length === 0);
  check('色の穴: BAG SILVER HARDWARE → 色なし',
    colorWordsOf('BAG SILVER HARDWARE').length === 0);
  check('色の穴: バッグ ゴールド → GOLD（金具が付かなければ色として拾う）',
    JSON.stringify(colorWordsOf('バッグ ゴールド')) === '["GOLD"]');
  // 英字の短い語は単語の途中では拾わない
  check('色の穴: FEATURED → 色なし（REDを誤読しない）', colorWordsOf('FEATURED').length === 0);
  check('色の穴: LAYERED → 色なし（REDを誤読しない）', colorWordsOf('LAYERED').length === 0);
  check('色の穴: OROLOGIO → 色なし（OROを誤読しない）', colorWordsOf('OROLOGIO').length === 0);
  check('色の穴: GOLDEN → 色なし', colorWordsOf('GOLDEN').length === 0);
  // 単語境界なら拾う（対応表の従来ケース＋色同士の連結）
  check('色の穴: バッグ ORO → GOLD', JSON.stringify(colorWordsOf('バッグ ORO')) === '["GOLD"]');
  check('色の穴: バッグ RED → RED', JSON.stringify(colorWordsOf('バッグ RED')) === '["RED"]');
  check('色の穴: REDBLACK は色同士の連結として RED も拾う', JSON.stringify(colorWordsOf('LD1002081003REDBLACK')) === '["BLACK","RED"]');
  // 漢字1字の色：続く「色」「系」か、前後が区切りの時だけ拾う
  check('色の穴: お茶 マグ → 色なし（茶を誤読しない）', colorWordsOf('お茶 マグ').length === 0);
  check('色の穴: シャツ 黒色 → BLACK（色が続く）', JSON.stringify(colorWordsOf('シャツ 黒色')) === '["BLACK"]');
  check('色の穴: シャツ 黒 → BLACK（前後が区切り）', JSON.stringify(colorWordsOf('シャツ 黒')) === '["BLACK"]');
  check('色の穴: バッグ 茶系 → BROWN（系が続く）', JSON.stringify(colorWordsOf('バッグ 茶系')) === '["BROWN"]');
  check('色の穴: バッグ 赤 → RED（前後が区切り）', JSON.stringify(colorWordsOf('バッグ 赤')) === '["RED"]');
}

// --- 色の欄で照らす段（2026-12-21 Claude決定。商品ページの構造化データ＝ShippingMethods の colorSizes） ---
{
  const itemPage = cs => '<html><body><script class="js-react-on-rails-component" data-component-name="ShippingMethods" data-dom-id="x" type="application/json">' +
    JSON.stringify({ isSmartPhone: false, colorSizes: cs }) + '</script></body></html>';
  const csOf = (name, master_name, master_english_name, size = 'M') => ({ color: { id: 1, name, master_name, master_english_name }, is_buyable: true, size: { name: size } });
  // 実ページの形：色名が番号だけ（0474）でも、BUYMAの色の分類（master）で拾える
  check('色の欄: 色名が番号だけでも分類で WHITE', JSON.stringify(colorFieldColors(itemPage([csOf('0474', 'ホワイト（白）系', 'white')]))) === '["WHITE"]');
  check('色の欄: Black／ブラック（黒）系 → BLACK', JSON.stringify(colorFieldColors(itemPage([csOf('Black', 'ブラック（黒）系', 'black')]))) === '["BLACK"]');
  check('色の欄: ブルー（青）系 → BLUE', JSON.stringify(colorFieldColors(itemPage([csOf('Blue', 'ブルー（青）系', 'blue')]))) === '["BLUE"]');
  // 複数色の出品は全色を返す
  check('色の欄: 複数色は全色', JSON.stringify(colorFieldColors(itemPage([csOf('ブラック', 'ブラック（黒）系', 'black'), csOf('ブラウン', 'ブラウン系', 'brown', 'L')]))) === '["BLACK","BROWN"]');
  // 修飾語つきはタイトルと同じ規則（ダークブラウンは BROWN と合わない）
  check('色の欄: ダークブラウン系 は DARK:BROWN', JSON.stringify(colorFieldColors(itemPage([csOf('ダークブラウン', 'ダークブラウン系', '')]))) === '["DARK:BROWN"]');
  // 欄が無い・壊れている・色の語が無い
  check('色の欄: colorSizes が無ければ null', colorFieldColors('<html><body>商品ページ</body></html>') === null);
  check('色の欄: JSONが壊れていれば null', colorFieldColors('<script data-component-name="ShippingMethods" type="application/json">{broken</script>') === null);
  check('色の欄: 欄はあるが色の語が無ければ []', JSON.stringify(colorFieldColors(itemPage([csOf('0474', 'その他', '')]))) === '[]');
  check('色の欄: 空文字・null は null', colorFieldColors('') === null && colorFieldColors(null) === null);

  // 照らす段そのもの（取得は差し替え）
  const rivals = [{ id: '111', p: 5000 }, { id: '222', p: 3000 }, { id: '', p: 1000 }];
  const pages = {
    'https://www.buyma.com/item/111/': { st: 200, body: itemPage([csOf('ブラウン', 'ブラウン系', 'brown')]) },
    'https://www.buyma.com/item/222/': { st: 200, body: itemPage([csOf('ブラック', 'ブラック（黒）系', 'black')]) },
  };
  let paceCnt = 0, fetchCnt = 0;
  const cf = await colorFieldKept(rivals, ['BROWN'], { urlOf: r => r.id ? `https://www.buyma.com/item/${r.id}/` : '',
    fetchPage: async u => { fetchCnt++; return pages[u]; }, pace: async () => { paceCnt++; } });
  check('色の欄で照らす: 色が合う競合だけ残る', cf.kept.length === 1 && cf.kept[0].id === '111' && cf.stop === 0);
  check('色の欄で照らす: URLが無い競合は開かず、pace は取得の前に毎回', fetchCnt === 2 && paceCnt === 2);
  // 欄なし・取得失敗は unknown のまま（kept に入れない）
  const cf2 = await colorFieldKept([{ id: '333' }, { id: '444' }], ['BROWN'], { urlOf: r => `https://www.buyma.com/item/${r.id}/`,
    fetchPage: async u => u.includes('333') ? { st: 200, body: '<html>欄なし</html>' } : { st: 'err', body: '' } });
  check('色の欄で照らす: 欄なし・取得失敗は残らない', cf2.kept.length === 0 && cf2.stop === 0);
  // 403 は当日停止の合図として返す
  const cf3 = await colorFieldKept([{ id: '555' }], ['BROWN'], { urlOf: r => `https://www.buyma.com/item/${r.id}/`,
    fetchPage: async () => ({ st: 403, body: '' }) });
  check('色の欄で照らす: 403 は stop として返す', cf3.stop === 403 && cf3.kept.length === 0);
  // 無効化スイッチ
  process.env.PRESENCE_FORM1_COLORFIELD = 'off';
  let calledOff = false;
  const cf4 = await colorFieldKept(rivals, ['BROWN'], { urlOf: r => 'https://www.buyma.com/item/111/',
    fetchPage: async () => { calledOff = true; return pages['https://www.buyma.com/item/111/']; } });
  delete process.env.PRESENCE_FORM1_COLORFIELD;
  check('色の欄で照らす: PRESENCE_FORM1_COLORFIELD=off では取得しない', cf4.kept.length === 0 && !calledOff);
  // 元の商品の色が取れていない時は照らさない（タイトル側と同じく絞らない側の話ではなく、この段は発動しない）
  const cf5 = await colorFieldKept(rivals, [], { urlOf: r => 'https://www.buyma.com/item/111/', fetchPage: async () => pages['https://www.buyma.com/item/111/'] });
  check('色の欄で照らす: 元の色が空なら発動しない', cf5.kept.length === 0);

  // 安い順に開いて最初に色が合った物で止める（2026-12-21 Claude検証での直し）。
  // 並びは渡した順ではなく値段順：1000（合わない）→2000（合わない）→3000（合う）で止まり、
  // 4000（合うはずの物）は開かない。取得は3回、kept は3件目だけ、early（早止めの印）が付く
  {
    const pagesE = {
      'https://www.buyma.com/item/e1/': { st: 200, body: itemPage([csOf('ブラウン', 'ブラウン系', 'brown')]) },
      'https://www.buyma.com/item/e2/': { st: 200, body: itemPage([csOf('ブラック', 'ブラック（黒）系', 'black')]) },
      'https://www.buyma.com/item/e3/': { st: 200, body: itemPage([csOf('ブラウン', 'ブラウン系', 'brown')]) },
      'https://www.buyma.com/item/e4/': { st: 200, body: itemPage([csOf('ブラック', 'ブラック（黒）系', 'black')]) },
    };
    let fE = 0, pE = 0;
    const cfE = await colorFieldKept(
      [{ id: 'e1', p: 4000 }, { id: 'e2', p: 1000 }, { id: 'e3', p: 3000 }, { id: 'e4', p: 2000 }],
      ['BROWN'], { urlOf: r => `https://www.buyma.com/item/${r.id}/`,
        fetchPage: async u => { fE++; return pagesE[u]; }, pace: async () => { pE++; } });
    check('色の欄で照らす: 安い順の3件目で合えば取得は3回で止まる', fE === 3 && pE === 3 && cfE.kept.length === 1 && cfE.kept[0].id === 'e3' && cfE.stop === 0);
    check('色の欄で照らす: 早止めの時は early の印が付く（cnt は1以上の下限）', cfE.early === true);
    // 第2層の形（price）でも値段順に開く：一番安い物で合えば1回で止まる
    let fE2 = 0;
    const cfE2 = await colorFieldKept(
      [{ rivalItemId: 'e1', price: 9000 }, { rivalItemId: 'e2', price: 500 }],
      ['BLACK'], { urlOf: r => `https://www.buyma.com/item/${r.rivalItemId}/`,
        fetchPage: async u => { fE2++; return pagesE[u]; } });
    check('色の欄で照らす: price の形でも安い順（一番安い物で合えば1回）', fE2 === 1 && cfE2.kept.length === 1 && cfE2.kept[0].rivalItemId === 'e2' && cfE2.early === true);
    // 全部開いて最後に合った時は全件数えているので early は付かない
    let fE3 = 0;
    const cfE3 = await colorFieldKept(
      [{ id: 'e2', p: 1000 }, { id: 'e3', p: 3000 }],
      ['BROWN'], { urlOf: r => `https://www.buyma.com/item/${r.id}/`,
        fetchPage: async u => { fE3++; return pagesE[u]; } });
    check('色の欄で照らす: 最後まで開いて合った時は early は付かない', fE3 === 2 && cfE3.kept.length === 1 && cfE3.early === false);
  }

  // recheckForm1 とのつなぎ：非同期 parse と { stop } の合図
  const rcStop = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: 'X' }), parse: async () => ({ stop: 429 }) });
  check('色の欄×recheck: parse の { stop: 429 } は当日停止になる', rcStop.kind === 'stop' && rcStop.st === 429);
  const rcAsync = await recheckForm1({ sku: 'MA-317091-IT38', check: async () => ({ st: 200, body: 'X' }), parse: async () => ({ cnt: 1, min: 777 }) });
  check('色の欄×recheck: 非同期 parse でも found になる', rcAsync.kind === 'found' && rcAsync.result.min === 777);

  // 実物の解析部品との一気通し：形①ページの競合はタイトルに色の語が無く、商品ページの色の欄で当たる
  const li = (price, name, shop, id) => `<li class="product x" item-id="${id}"><div class="product_img" price="${price}" syo_name="${name}" brand_name="Antonioli"></div>` +
    `<span class="product_Buyer"><a href="/buyer/999.html">${shop}</a></span></li>`;
  const f1Page = '<ul>' + li(120000, 'Rick Owens M4265VC レザーバッグ', 'SHOPB', '900001') + li(59122, 'Rick Owens M4265VC レザーバッグ', 'GUHADA', '900002') + '</ul>';
  const itemPages = {
    'https://www.buyma.com/item/900001/': { st: 200, body: itemPage([csOf('ブラウン', 'ブラウン系', 'brown')]) },
    'https://www.buyma.com/item/900002/': { st: 200, body: itemPage([csOf('Black', 'ブラック（黒）系', 'black')]) },
  };
  const parseWithField = async (b, f) => {
    const oc = colorWordsOf('M4265VC BROWN');
    const r1 = buymaSearch(b, f, 'Antonioli', oc);
    if (r1) return r1;
    return await colorFieldFallback(b, f, 'Antonioli', oc, { fetchPage: async u => itemPages[u] });
  };
  const rcF = await recheckForm1({ sku: 'M4265VC BROWN', check: async () => ({ st: 200, body: f1Page }), parse: parseWithField });
  check('色の欄×一気通し: 色の欄で当たった競合が found（最安120,000円・1件）', rcF.kind === 'found' && rcF.result.min === 120000 && rcF.result.cnt === 1);
  const itemPagesMiss = {
    'https://www.buyma.com/item/900001/': { st: 200, body: itemPage([csOf('ブラック', 'ブラック（黒）系', 'black')]) },
    'https://www.buyma.com/item/900002/': { st: 200, body: itemPage([csOf('Black', 'ブラック（黒）系', 'black')]) },
  };
  const rcM = await recheckForm1({ sku: 'M4265VC BROWN', check: async () => ({ st: 200, body: f1Page }),
    parse: async (b, f) => { const oc = colorWordsOf('M4265VC BROWN'); const r1 = buymaSearch(b, f, 'Antonioli', oc);
      return r1 || await colorFieldFallback(b, f, 'Antonioli', oc, { fetchPage: async u => itemPagesMiss[u] }); } });
  check('色の欄×一気通し: 色の欄でも合わなければ unknown のまま', rcM.kind === 'unknown');
}

// --- ブランド名の色の語は色に数えない（2026-12-21 Claude検証で見つけた穴） ---
{
  // 指定の7ブランド：ブランド名だけでは色が付かない（英語・カタカナとも）
  check('ブランド: THOM BROWNE → 色なし', colorWordsOf('THOM BROWNE シャツ').length === 0);
  check('ブランド: トムブラウン → 色なし', colorWordsOf('トムブラウン シャツ').length === 0);
  check('ブランド: OFF-WHITE → 色なし', colorWordsOf('OFF-WHITE スニーカー').length === 0);
  check('ブランド: OFF WHITE（空白区切り）→ 色なし', colorWordsOf('OFF WHITE スニーカー').length === 0);
  check('ブランド: オフホワイト → 色なし', colorWordsOf('オフホワイト スニーカー').length === 0);
  check('ブランド: RED VALENTINO → 色なし', colorWordsOf('RED VALENTINO ドレス').length === 0);
  check('ブランド: レッドヴァレンティノ → 色なし', colorWordsOf('レッドヴァレンティノ ドレス').length === 0);
  check('ブランド: レッドバレンティノ → 色なし', colorWordsOf('レッドバレンティノ ドレス').length === 0);
  check('ブランド: BLACK COMME DES GARCONS → 色なし', colorWordsOf('BLACK COMME DES GARCONS シャツ').length === 0);
  check('ブランド: COMME DES GARCONS BLACK → 色なし', colorWordsOf('COMME DES GARCONS BLACK シャツ').length === 0);
  check('ブランド: ブラックコムデギャルソン → 色なし', colorWordsOf('ブラックコムデギャルソン シャツ').length === 0);
  check('ブランド: GREEN LABEL RELAXING → 色なし', colorWordsOf('GREEN LABEL RELAXING ジャケット').length === 0);
  check('ブランド: グリーンレーベルリラクシング → 色なし', colorWordsOf('グリーンレーベルリラクシング ジャケット').length === 0);
  check('ブランド: グリーンレーベル リラクシング（空白入り）→ 色なし', colorWordsOf('グリーンレーベル リラクシング ジャケット').length === 0);
  check('ブランド: BLUE BLUE JAPAN → 色なし', colorWordsOf('BLUE BLUE JAPAN シャツ').length === 0);
  check('ブランド: ブルーブルージャパン → 色なし', colorWordsOf('ブルーブルージャパン シャツ').length === 0);
  check('ブランド: RED WING → 色なし', colorWordsOf('RED WING ブーツ').length === 0);
  check('ブランド: レッドウィング → 色なし', colorWordsOf('レッドウィング ブーツ').length === 0);
  // ブランド名の後ろにある本来の色の語は今までどおり拾える
  check('ブランド: THOM BROWNE＋ホワイト → WHITE', JSON.stringify(colorWordsOf('THOM BROWNE シャツ ホワイト')) === '["WHITE"]');
  check('ブランド: トムブラウン＋ブラック → BLACK', JSON.stringify(colorWordsOf('トムブラウン シャツ ブラック')) === '["BLACK"]');
  check('ブランド: OFF-WHITE＋ブラック → BLACK', JSON.stringify(colorWordsOf('OFF-WHITE スニーカー ブラック')) === '["BLACK"]');
  check('ブランド: RED WING＋ブラウン → BROWN', JSON.stringify(colorWordsOf('RED WING ブーツ ブラウン')) === '["BROWN"]');
  check('ブランド: バッグ レッド → RED（ブランドでない色は拾う）', JSON.stringify(colorWordsOf('バッグ レッド')) === '["RED"]');
  check('ブランド: バッグ RED → RED', JSON.stringify(colorWordsOf('バッグ RED')) === '["RED"]');
  // 洗い出しで足したブランドの抜き出し確認
  check('ブランド: PINKO → 色なし', colorWordsOf('PINKO バッグ').length === 0);
  check('ブランド: MONTBLANC → 色なし', colorWordsOf('MONTBLANC バッグ').length === 0);
  check('ブランド: モンブラン → 色なし', colorWordsOf('モンブラン バッグ').length === 0);
  check('ブランド: CASABLANCA → 色なし', colorWordsOf('CASABLANCA シャツ').length === 0);
  check('ブランド: White Mountaineering → 色なし', colorWordsOf('White Mountaineering ジャケット').length === 0);
  check('ブランド: CRAIG GREEN＋ブラック → BLACKだけ', JSON.stringify(colorWordsOf('CRAIG GREEN ジャケット ブラック')) === '["BLACK"]');
  check('ブランド: クイックシルバー → 色なし（SILVERを誤読しない）', colorWordsOf('クイックシルバー Tシャツ').length === 0);
  // 色の語そのものは伏せない（タイトルでは色として書かれる方が普通）
  check('ブランド: NERO は色として拾うまま', JSON.stringify(colorWordsOf('バッグ NERO')) === '["BLACK"]');
  check('ブランド: PURPLE は色として拾うまま', JSON.stringify(colorWordsOf('バッグ PURPLE')) === '["PURPLE"]');
  // 照合への効き方：ブランド名しか色の手がかりが無い商品は、色が合う扱いにせず unknown 側へ倒れる
  const origBrandOnly = colorWordsOf('MJC405E06455 100 THOM BROWNE');
  check('ブランド: THOM BROWNE の品番＋商品名からは色が取れない', origBrandOnly.length === 0);
  const liB = (price, name, shop) => `<li class="product x"><div class="product_img" price="${price}" syo_name="${name}" brand_name="Thom Browne"></div>` +
    `<span class="product_Buyer"><a href="/buyer/999.html">${shop}</a></span></li>`;
  const pageB = '<ul>' + liB(50000, 'Thom Browne MJC405E06455 シャツ ホワイト', 'SHOPX') + '</ul>';
  check('ブランド: 元の色が空なら競合は残らず null（＝確かめられなかった）',
    buymaSearch(pageB, 'MJC405E06455', 'Thom Browne', origBrandOnly) === null);
  // 競合タイトル側のブランド名も伏せる：THOM BROWNE の白シャツは WHITE として当たる
  const keptB = colorKept([{ t: 'THOM BROWNE シャツ ホワイト' }, { t: 'THOM BROWNE シャツ' }], ['WHITE'], e => e.t);
  check('ブランド: 競合タイトルのブランド名は伏せ、本来の色で当たる', keptB.length === 1 && keptB[0].t === 'THOM BROWNE シャツ ホワイト');
}

// --- 自分の商品の色は、自出品ページの色の欄を正にする（2026-12-21 Claude決定の部品） ---
{
  const itemPage = cs => '<html><body><script class="js-react-on-rails-component" data-component-name="ShippingMethods" data-dom-id="x" type="application/json">' +
    JSON.stringify({ isSmartPhone: false, colorSizes: cs }) + '</script></body></html>';
  const csOf = (name, master_name, master_english_name) => ({ color: { id: 1, name, master_name, master_english_name }, is_buyable: true, size: { name: 'M' } });
  const whitePage = itemPage([csOf('ホワイト', 'ホワイト（白）系', 'white')]);
  // 色の欄が取れればそれが正（タイトルに別の色の語があっても混ぜない）
  const oc1 = ownColors({ fieldHtml: whitePage, sku: 'ABC123', name: 'バッグ ブラウン' });
  check('自出品の色: 色の欄が正（タイトルのブラウンに引っ張られない）', oc1.source === 'field' && JSON.stringify(oc1.colors) === '["WHITE"]');
  // THOM BROWNE の件の形：自出品ページの色の欄（ホワイト系）を正として照らす
  const oc2 = ownColors({ fieldHtml: whitePage, sku: 'MJC405E06455 100', name: 'THOM BROWNE シャツ' });
  check('自出品の色: THOM BROWNE 件は色の欄の WHITE', oc2.source === 'field' && JSON.stringify(oc2.colors) === '["WHITE"]');
  // 欄が無い・壊れている・色の語が無い時はタイトルに落とす
  const oc3 = ownColors({ sku: 'ABC123', name: 'バッグ ブラウン' });
  check('自出品の色: ページが無ければタイトル', oc3.source === 'title' && JSON.stringify(oc3.colors) === '["BROWN"]');
  const oc4 = ownColors({ fieldHtml: '<html>欄なし</html>', sku: 'ABC123', name: 'バッグ ブラウン' });
  check('自出品の色: 欄が無ければタイトル', oc4.source === 'title' && JSON.stringify(oc4.colors) === '["BROWN"]');
  const oc5 = ownColors({ fieldHtml: itemPage([csOf('0474', 'その他', '')]), sku: 'ABC123', name: 'バッグ ブラウン' });
  check('自出品の色: 欄に色の語が無ければタイトル', oc5.source === 'title' && JSON.stringify(oc5.colors) === '["BROWN"]');
  // 取得する形：200で欄があれば field、403は当日停止の合図、取得失敗はタイトル
  const ow1 = await ownColorsWithFetch({ sku: 'ABC123', name: 'バッグ ブラウン', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => ({ st: 200, body: whitePage }) });
  check('自出品の色（取得）: 200で色の欄が正になる', ow1.source === 'field' && JSON.stringify(ow1.colors) === '["WHITE"]' && ow1.stop === 0);
  const ow2 = await ownColorsWithFetch({ sku: 'ABC123', name: 'バッグ ブラウン', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => ({ st: 403, body: '' }) });
  check('自出品の色（取得）: 403 は stop で colors は null', ow2.stop === 403 && ow2.colors === null);
  const ow3 = await ownColorsWithFetch({ sku: 'ABC123', name: 'バッグ ブラウン', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => ({ st: 'err', body: '' }) });
  check('自出品の色（取得）: 取得失敗はタイトルに落とす', ow3.source === 'title' && JSON.stringify(ow3.colors) === '["BROWN"]' && ow3.stop === 0);
  let paceCnt2 = 0;
  await ownColorsWithFetch({ sku: 'ABC123', name: 'バッグ', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => ({ st: 200, body: whitePage }), pace: async () => { paceCnt2++; } });
  check('自出品の色（取得）: pace は取得の前に1回', paceCnt2 === 1);
}

// --- 自分の商品の色は、土台（webhook の最新レコード）から読む（2026-12-21 組み込み） ---
// 実レコードの形：options に {type:'color', value:'ホワイト', master_id:1} が入る
// （colorSizes は入っていない。APIログブック webhook タブの実レコード6件で確認）。
{
  const baseJson = JSON.stringify({ id: 143448333, name: 'GIVENCHY シャツ ホワイト', price: 263900,
    options: [{ type: 'size', value: '36', master_id: 2, position: 1 }, { type: 'color', value: 'ホワイト', master_id: 1, position: 1 }],
    variants: [{ options: [{ type: 'size', value: '36' }, { type: 'color', value: 'ホワイト' }], stock_type: 'purchase_for_order' }] });
  check('土台の色: options の color から WHITE', JSON.stringify(baseColors(baseJson)) === '["WHITE"]');
  const ob1 = ownColors({ baseRaw: baseJson, sku: 'BW61PS165R 100', name: 'シャツ ブラウン' });
  check('土台の色: 土台が正（タイトルのブラウンに引っ張られない）', ob1.source === 'base' && JSON.stringify(ob1.colors) === '["WHITE"]');
  // THOM BROWNE 件の形：土台の options の色（ホワイト）が正になる
  const baseTb = JSON.stringify({ options: [{ type: 'color', value: 'ホワイト', master_id: 1 }], variants: [] });
  const ob2 = ownColors({ baseRaw: baseTb, sku: 'MJC405E06455 100', name: 'THOM BROWNE シャツ' });
  check('土台の色: THOM BROWNE 件は土台の WHITE', ob2.source === 'base' && JSON.stringify(ob2.colors) === '["WHITE"]');
  // オブジェクトのまま・{product:{...}} の包みでも読める
  check('土台の色: オブジェクトでも読める', JSON.stringify(baseColors(JSON.parse(baseJson))) === '["WHITE"]');
  check('土台の色: product の包みでも読める', JSON.stringify(baseColors(JSON.stringify({ product: JSON.parse(baseJson) }))) === '["WHITE"]');
  // options が無く variants だけに色がある形
  const baseVarOnly = JSON.stringify({ variants: [{ options: [{ type: 'size', value: 'M' }, { type: 'color', value: 'ブラック' }] }] });
  check('土台の色: variants の color から BLACK', JSON.stringify(baseColors(baseVarOnly)) === '["BLACK"]');
  // 実レコードの他の色名（ベージュ・ブルー）
  check('土台の色: ベージュ は BEIGE', JSON.stringify(baseColors(JSON.stringify({ options: [{ type: 'color', value: 'ベージュ', master_id: 5 }] }))) === '["BEIGE"]');
  check('土台の色: ブルー は BLUE', JSON.stringify(baseColors(JSON.stringify({ options: [{ type: 'color', value: 'ブルー', master_id: 7 }] }))) === '["BLUE"]');
  // 土台が読めない・色が無い時は null → ownColors はタイトルに落とす
  check('土台の色: 壊れた JSON は null', baseColors('{壊れた') === null);
  check('土台の色: 色の選択肢が無ければ null', baseColors(JSON.stringify({ options: [{ type: 'size', value: 'M' }] })) === null);
  check('土台の色: 色の語として読めない値は null', baseColors(JSON.stringify({ options: [{ type: 'color', value: '0474' }] })) === null);
  check('土台の色: 空・数値は null', baseColors('') === null && baseColors(null) === null && baseColors(42) === null);
  const ob3 = ownColors({ baseRaw: '{壊れた', sku: 'ABC123', name: 'バッグ ブラウン' });
  check('土台の色: 土台が壊れていればタイトル', ob3.source === 'title' && JSON.stringify(ob3.colors) === '["BROWN"]');
  const ob4 = ownColors({ baseRaw: JSON.stringify({ options: [{ type: 'size', value: 'M' }] }), sku: 'ABC123', name: 'バッグ ブラウン' });
  check('土台の色: 土台に色が無ければタイトル', ob4.source === 'title' && JSON.stringify(ob4.colors) === '["BROWN"]');
  // 優先順位：土台が色の欄より先（両方ある時は土台）
  const fieldBlack = '<html><body><script class="js-react-on-rails-component" data-component-name="ShippingMethods" data-dom-id="x" type="application/json">' +
    JSON.stringify({ colorSizes: [{ color: { id: 2, name: 'ブラック', master_name: 'ブラック（黒）系', master_english_name: 'black' }, size: { name: 'M' } }] }) + '</script></body></html>';
  const ob5 = ownColors({ baseRaw: baseJson, fieldHtml: fieldBlack, sku: 'ABC123', name: 'バッグ' });
  check('土台の色: 土台と色の欄が両方あれば土台が正', ob5.source === 'base' && JSON.stringify(ob5.colors) === '["WHITE"]');
  // 取得する形：土台に色があれば取得しない（fetchPage は呼ばれない）
  let fetchCnt = 0;
  const owb = await ownColorsWithFetch({ baseRaw: baseJson, sku: 'ABC123', name: 'バッグ ブラウン', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => { fetchCnt++; return { st: 200, body: '' }; } });
  check('土台の色（取得）: 土台があれば取得せず土台が正', owb.source === 'base' && JSON.stringify(owb.colors) === '["WHITE"]' && fetchCnt === 0 && owb.stop === 0);
  // 土台より後の画面操作がある（baseStale）時は土台を使わずタイトルに倒す（2026-12-21 20:02 Claude決定）
  const obs1 = ownColors({ baseRaw: baseJson, baseStale: true, sku: 'BW61PS165R 100', name: 'シャツ ブラウン' });
  check('土台の色: 画面操作が土台より後なら土台を使わずタイトル', obs1.source === 'title' && JSON.stringify(obs1.colors) === '["BROWN"]');
  const obs2 = ownColors({ baseRaw: baseJson, baseStale: false, sku: 'BW61PS165R 100', name: 'シャツ ブラウン' });
  check('土台の色: 画面操作が土台より後でなければ従来どおり土台が正', obs2.source === 'base' && JSON.stringify(obs2.colors) === '["WHITE"]');
  // baseStale でも色の欄があれば色の欄が正（土台だけを飛ばす）
  const obs3 = ownColors({ baseRaw: baseJson, baseStale: true, fieldHtml: fieldBlack, sku: 'ABC123', name: 'バッグ ブラウン' });
  check('土台の色: 画面操作が土台より後でも色の欄があれば色の欄が正', obs3.source === 'field' && JSON.stringify(obs3.colors) === '["BLACK"]');
  // 取得する形でも baseStale なら土台を正としない（取得して色の欄を見る）
  let fetchCnt2 = 0;
  const ows = await ownColorsWithFetch({ baseRaw: baseJson, baseStale: true, sku: 'ABC123', name: 'バッグ', itemUrl: 'https://www.buyma.com/item/1/',
    fetchPage: async () => { fetchCnt2++; return { st: 200, body: fieldBlack }; } });
  check('土台の色（取得）: 画面操作が土台より後なら土台を使わず色の欄', ows.source === 'field' && JSON.stringify(ows.colors) === '["BLACK"]' && fetchCnt2 === 1 && ows.stop === 0);
}

console.log(ng ? `\n失敗 ${ng} 件` : '\n全部合格');
process.exit(ng ? 1 : 0);
