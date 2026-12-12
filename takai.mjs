// 出品中で他店より高い品の一覧と値段の案（12/12 ClaudeとMuseで合意）。
// 入力：表「高い出品チェック」の1枚目（品番・商品ID・今の出品価格・注文に近い印）。印あり・品番ありの行だけ回す。
// 原価：台帳の「最安_対象」（I列）。値段の案＝他店最安−100円。粗利1,000円以下になるなら「見送り」。
// 決まり：1件ごとに2.5秒あける／403・429はすぐ止める（迂回しない）／自分の出品は数えない。数字は記録（ログ）に出さず表へだけ書く。
import { append, readRange } from './sheets.mjs';
import { buymaSearch } from './kakunin.mjs';
import { N, fee } from './send-queue.mjs';
import { google } from 'googleapis';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const profitOf = (p, cost) => Math.round(p * 0.923) - fee(p) - cost;
export async function takai(IN, LEDGER, say, leftMs) {
  const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
  const meta = await api.spreadsheets.get({ spreadsheetId: IN, fields: 'sheets.properties.title' });
  const first = meta.data.sheets[0].properties.title;
  const rows = (await readRange(IN, `'${first}'!A2:D`)).filter(r => String(r[0] || '').trim() && String(r[3] || '').trim());
  const done = new Set((await readRange(IN, "'結果2'!B2:B").catch(() => [])).map(r => String(r[0])));
  const cost = new Map(), brand = new Map();
  for (const r of await readRange(LEDGER, "'最安_対象'!A2:I")) { if (r[8]) cost.set(String(r[0]), Number(r[8])); if (r[3]) brand.set(String(r[0]), String(r[3])); }
  const H = ['品番', '商品ID', '今の値段', '他店最安', '差額', '他店の件数', '最安の店', '原価', '値段の案', '案の粗利', '判定', '注文に近い印', '時刻(JST)'];
  const st = {}; let buf = [], n = 0, why = '回り切った';
  const cnt = {};
  for (const r of rows) {
    const [code, id, price, mark] = [String(r[0]).trim(), String(r[1]), Number(r[2]), String(r[3])];
    if (done.has(id)) continue;
    if (leftMs() < 40000) { why = '時間切れ（次の回で続きから）'; break; }
    let g;
    try { const x = await fetch(`https://www.buyma.com/r/${encodeURIComponent(code)}/`, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); g = { st: x.status, body: x.status === 200 ? await x.text() : '' }; }
    catch (e) { g = { st: 'err', body: '' }; }
    st[g.st] = (st[g.st] || 0) + 1;
    if (g.st === 403 || g.st === 429) { why = `BUYMA が ${g.st} → 止めた（迂回しない）`; break; }
    let row;
    if (g.st !== 200) row = [code, id, price, '', '', '', '', '', '', '', '応答' + g.st, mark, jst()];
    else {
      const b = brand.get(N(code)) || '';
      const s = b ? buymaSearch(g.body, code, b) : { cnt: 0 };
      const c = cost.get(N(code)) || '';
      let judge, plan = '', pp = '';
      if (!b) judge = 'ブランド不明で確かめられない';
      else if (!s.cnt) judge = '他店なし';
      else if (s.min >= price) judge = '最安のまま';
      else if (!c) judge = '高い・原価不明で見送り';
      else { plan = s.min - 100; pp = profitOf(plan, c); judge = pp > 1000 ? '高い・値下げ案' : '高い・粗利1,000円以下で見送り'; }
      row = [code, id, price, s.min, s.cnt ? price - s.min : '', s.cnt, s.shop, c, plan, pp, judge, mark, jst()];
    }
    cnt[row[10]] = (cnt[row[10]] || 0) + 1;
    buf.push(row); n++;
    if (buf.length >= 25) { await append(IN, '結果2', H, buf); buf = []; }
    await sleep(2500);
  }
  if (buf.length) await append(IN, '結果2', H, buf);
  say(`高い出品チェック：この回 ${n}件（対象 ${rows.length}件・済み ${done.size}件）判定別 ${JSON.stringify(cnt)} 応答別 ${JSON.stringify(st)}／${why}`);
}
