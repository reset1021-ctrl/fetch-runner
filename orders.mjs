// BUYMAの注文を、公式の受注API（GET orders.json）で直接見て「BUYMA 注文一覧」に書く（12/16 陽貴さん「プログラムで検知して、注文があった時だけAIが起きる形に」）。
// 表に行が増えるのは、新しい注文・状態の変化・仕組みの異常の時だけ。AIはこの表が変わった時だけ起きればよい。
// 公開の記録（GitHubのログ）には件数だけを出す。お客様の名前・住所・電話は読み捨てて、どこにも書かない。
import { google } from 'googleapis';
import { append, replaceAll } from './sheets.mjs';
import { profitOf, hoursAgo } from './ichihon-logic.mjs';
import { isOrder } from './ichihon-send.mjs';
import fs from 'node:fs';
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) });
const OUT = '1SY3XPhRK1l4wd4auqPsWsi_VRdRvorAv55nLE6680PU', ORD = '1et6MQyCe41WwstAKl7kPaHuiarUKOMEYNUGxii701VQ', RAW = process.env.RAW_SHEET_ID, EVERY = Number(process.env.EVERY_MIN || 10);
const sleep = ms => new Promise(r => setTimeout(r, ms)), jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' '), say = s => console.log(s), num = v => v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v);
const read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw new Error('表を読めない'); } };
export const OH = ['知らせの時刻', '取引ID', '状態', '商品ID', '仕入れ先', '品番', '商品名', '色・サイズ', '売値', '数', 'クーポン', '原価', '粗利の見込み', '注文の時刻', '発送の期限', '仕入れ先URL', '店の今の値段', '店の今の在庫サイズ', '判定'];
export const ST = { new: '受注', waiting_on_payment: '仮受注', product_sent: '発送済み', product_received: '購入者に到着', canceled: 'キャンセル', forcibly_canceled: '強制キャンセル' };
// 新しい行だけを選ぶ。古い注文を初めて書く時は、知らせの時刻を注文の時刻にして「新しい注文」と読みちがえないようにする
export function pick(list, had, now = Date.now()) {
  return list.filter(o => o && o.id && !had.has(o.id + '|' + (ST[o.status] || o.status))).map(o => { const t = Date.parse(String(o.ordered_at || o.pre_ordered_at || '').replace(/ ([+-]\d{4})$/, '$1').replace(' ', 'T')), p = o.product || {}, old = Number.isFinite(t) && now - t > 24 * 36e5 && ![...had].some(x => x.startsWith(o.id + '|'));
    return { at: jst(old ? t : now), id: String(o.id), st: ST[o.status] || o.status || '', pid: String(p.id || ''), ref: p.reference_number || '', name: p.name || '', opt: o.color_size_text || '', price: num(o.unit_price) || 0, n: num(o.amount) || 1, coupon: num(o.coupon && o.coupon.price) || 0, ordered: Number.isFinite(t) ? jst(t) : '', due: String(o.shipping_deadline || ''), fresh: !old && (o.status === 'new' || o.status === 'waiting_on_payment') }; });
}
export const verdict = (v, was) => { const a = v.length ? Math.min(...v.map(y => y.price)) / 100 : null; return [a ?? '', v.map(y => y.option1).slice(0, 30).join('/'), !v.length ? '在庫なし：発注しない' : was && a > was * 1.01 ? '店が値上げ：粗利を計算し直してから発注' : '在庫あり：注文のサイズがあるか列で確かめて発注']; };
async function main() {
  const beat = (await read(OUT, "'動作'!A2:C"))[0] || []; if (process.env.FORCE !== '1' && num(beat[1]) && Date.now() - num(beat[1]) < EVERY * 60000) return say('注文の確認：前の確認から間もないのでとばす');
  const kv = await read(RAW, "'送信の合言葉'!A1:A2"), key = (kv[0] || [])[0], gate = (kv[1] || [])[0]; if (!key || !gate) throw new Error('合言葉が無い');
  const tk = JSON.parse(await (await fetch(`${gate}?op=ghjobs&n=0&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(90000) })).text()).token; if (!tk) throw new Error('鍵をもらえない');
  const H = { 'X-Buyma-Personal-Shopper-Api-Access-Token': tk }, B = 'https://personal-shopper-api.buyma.com/api/v1/orders.json'; let list = [], st = 0; const tried = [];
  // 12/16 06:37：画面には受注が1件あるのに、status=any では0件が返った。0件の時は別の聞き方でも確かめ、どの聞き方で何件かを記録に残す（中身は出さない）
  for (const q of ['?status=any', '', '?status=new', '?status=any&ordered_at_min=2026-11-01']) {
    let u = B + q, got = [], shape = ''; for (let i = 0; u && i < 10; i++) { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(60000) }); st = r.status; const x = await r.text(); if (st !== 200) break; const j = JSON.parse(x); shape = Array.isArray(j) ? '配列' : '箱:' + Object.keys(j).slice(0, 5).join('/'); got.push(...(Array.isArray(j) ? j : j.orders || [])); u = (String(r.headers.get('link') || '').match(/<([^>]+)>;\s*rel="?next"?/) || [])[1] || ''; await sleep(1000); }
    tried.push(`${q || '条件なし'}＝${st}・${got.length}件・${shape}`); if (got.length) { list = got; break; } if (st === 401 || st === 403 || st === 429) break; await sleep(1000);
  }
  // 12/16 06:55：一覧が0件の時、画面にある取引（CHECK_ID）を名指しで読めるかを確かめる。出すのは応答の番号と状態だけ
  if (!list.length && process.env.CHECK_ID) { const r = await fetch(B.replace('.json', `/${process.env.CHECK_ID}.json`), { headers: H, signal: AbortSignal.timeout(60000) }); const x = await r.text(); let o = null; try { o = JSON.parse(x); o = o.order || o; } catch { } tried.push(`名指し ${process.env.CHECK_ID}＝${r.status}・${o && o.status ? ST[o.status] || o.status : '中身なし'}`); }
  say('注文の聞き方 ' + tried.join(' ／ '));
  const cnt = {}; for (const o of list) cnt[ST[o.status] || o.status] = (cnt[ST[o.status] || o.status] || 0) + 1; say(`注文の確認：応答 ${st}・BUYMAにある注文 ${list.length}件 ${JSON.stringify(cnt)}`);
  const rows0 = await read(ORD, "'注文'!A2:S"), had = new Set(rows0.map(r => r[1] + '|' + r[2])), add = [];
  const bad = async (id, why) => { const last = rows0.filter(r => r[1] === id).pop(); const h = last ? hoursAgo(last[0]) : null; if (h === null || h > 6) add.push([jst(), id, '異常', '', '', '', why]); };
  if (st !== 200) await bad('注文の確認', `BUYMAの受注APIが応答 ${st}。注文が見えていない`);
  // 見張り（12/16 6:54 陽貴さん「見えている件数と画面の件数が合わない時に知らせる」）：注文の一覧と、別の道（BUYMAが注文のたびに送ってくる窓口の記録）・画面で見た取引（SCREEN_IDS）を突き合わせる。一覧に無い取引は1回だけ「異常」で書き、窓口にしか無い注文はそこから拾う
  const seenIds = new Set(list.map(o => String(o.id))); let via = 0, miss = [];
  const HOOK = '1AvFIWQPXvjT1zzwNu1dSSPO9bJuaf6m8e4Zj8mTgDJM', last = new Map(); try { const n0 = ((await api.spreadsheets.values.get({ spreadsheetId: HOOK, range: "'webhook'!A:A" })).data.values || []).length;
    for (let i = 2; i <= n0; i += 4000) for (const r of await read(HOOK, `'webhook'!A${i}:G${i + 3999}`)) { if (!isOrder(r)) continue; let o; try { o = JSON.parse(r[6]); o = o.order || o; } catch { continue; } if (o.id) last.set(String(o.id), o); } via = last.size; } catch (e) { say('窓口の記録は読めなかった'); }
  for (const [id, o] of last) if (!seenIds.has(id)) { seenIds.add(id); list.push(o); miss.push(id); }
  // 画面（ログインが要るのでプログラムからは読めない）で人かAIが見た取引。新しく見た物はここに足す
  const scr = String(process.env.SCREEN_IDS || '35468606').split(',').filter(Boolean), lost = scr.filter(id => !seenIds.has(id));
  say(`注文の突き合わせ：一覧 ${seenIds.size - miss.length}件・窓口の記録 ${via}件（一覧に無い ${miss.length}件）・画面で見た取引 ${scr.length}件のうち見えない ${lost.length}件`);
  for (const id of [...miss, ...lost]) if (!rows0.some(r => r[1] === id && r[2] === '異常')) add.push([jst(), id, '異常', '', '', '', miss.includes(id) ? '注文の一覧に出ていない（窓口の記録から拾った）' : '画面にはあるのに、プログラムからは見えない']);
  const P = pick(list, had); if (P.length) {
    const cur = new Map((await read(OUT, "'今の出品'!A2:M")).map(r => [String(r[0]), r])), pl = new Map((await read(OUT, "'計画'!A2:Q")).filter(r => r[2]).map(r => [String(r[2]), r])), shops = JSON.parse(fs.readFileSync('shops.json', 'utf8')).shopify;
    for (const o of P) { const c = cur.get(o.pid) || [], p = pl.get(o.pid) || [], url = p[16] || c[6] || '', shop = p[3] || c[5] || '', cost = num(p[10]) || num(c[8]), h = (url.match(/\/products\/([^?#/]+)/) || [])[1]; let v = ['', '', o.fresh ? '店を見られない：手で確かめる' : ''];
      if (o.fresh && h && shops[shop]) try { const f = await fetch(`${shops[shop]}/products/${h}.js`, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); if (f.status === 404) v = ['', '', '店から消えた：発注しない']; else if (f.status === 200) v = verdict((JSON.parse(await f.text()).variants || []).filter(y => y.available)); } catch { }
      add.push([o.at, o.id, o.st, o.pid, shop, p[4] || c[2] || '', o.name, o.opt, o.price, o.n, o.coupon || '', cost || '', cost && o.price ? profitOf(o.price, cost) * o.n : '', o.ordered, o.due, url, ...v]); }
  }
  // 仕組みの見張り：出品のプログラムが3時間動いていなければ起こし直し、知らせる。店の表が30時間より古い時も知らせる
  if (process.env.GH_TOKEN && process.env.GITHUB_REPOSITORY) try {
    const g = (p, o) => fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/ichihon.yml/${p}`, { ...o, headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000) });
    const rs = JSON.parse(await (await g('runs?per_page=5')).text()).workflow_runs || [], live = rs.some(r => ['in_progress', 'queued', 'pending', 'waiting'].includes(r.status)), last = Math.max(0, ...rs.filter(r => r.status === 'completed').map(r => Date.parse(r.updated_at))), done = rs.filter(r => r.status === 'completed' && r.conclusion !== 'cancelled'), fail = done.length >= 2 && done.slice(0, 2).every(r => r.conclusion !== 'success');   // 人が止めた回（cancelled）は失敗に数えない（12/16 7:30 の誤報の直し）
    if (!live && Date.now() - last > 3 * 36e5) { const d = await g('dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { live: 'yes' } }) }); await bad('出品のプログラム', `3時間動いていなかった。起こし直した（応答 ${d.status}）`); } else if (fail) await bad('出品のプログラム', '2回続けて失敗した');
  } catch { say('出品のプログラムの見張りは、この回は見られなかった'); }
  // 取得の鎖（注文の確認もここで回る）が90分動いていなければ起こし直す。出品のプログラムの側からも同じ確認をするので、互いに見張る形になる
  if (process.env.GH_TOKEN && process.env.GITHUB_REPOSITORY) try {
    const g = (p, o) => fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/fetch.yml/${p}`, { ...o, headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30000) });
    const rs = JSON.parse(await (await g('runs?event=workflow_dispatch&per_page=10')).text()).workflow_runs; if (rs && !rs.some(r => r.status !== 'completed') && Date.now() - Math.max(0, ...rs.map(r => Date.parse(r.updated_at))) > 90 * 60000) { const d = await g('dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { mode: 'hourly' } }) }); await bad('取得の鎖', `90分動いていなかった。起こし直した（応答 ${d.status}）`); }
  } catch { say('取得の鎖の見張りは、この回は見られなかった'); }
  const old = (await read(RAW, "'状態'!A2:G")).map(r => [r[0], hoursAgo(r[6])]).filter(x => x[1] === null || x[1] > 30).map(x => x[0]); if (old.length) await bad('店の表', '30時間より古い店：' + old.join('・'));
  if (add.length) await append(ORD, '注文', OH, add); await replaceAll(OUT, '動作', ['注文の確認の時刻', '時刻(ms)', 'BUYMAにある注文の数'], [[jst(), Date.now(), list.length]]); await replaceAll(ORD, '最後に動いた時刻', ['注文の確認の時刻', 'BUYMAにある注文の数', '聞き方と結果'], [[jst(), list.length, tried.join(' ／ ')]]);
  // 作業進捗の「見張り」の赤い枠が読む1枚目の表：1日以内の新しい注文と異常。商品名と取引IDだけで、お客様の情報は書かない
  { const clean = x => String(x || '').replace(/[",\n]/g, ' '), R = [...rows0, ...add].filter(r => { const h = hoursAgo(r[0]); return h !== null && h < 24; }); await replaceAll(ORD, 'シート1', ['ENTO注文の見張り'], [[`更新 ${jst()}`], [`件数 一覧${seenIds.size - miss.length}・窓口${via}・画面で見た取引${scr.length}・見えない${lost.length}`], ...R.filter(r => r[2] === '異常').slice(-10).map(r => [`異常 ${r[0]} ${clean(r[1])}：${clean(r[6])}`]), ...R.filter(r => r[2] === '受注' || r[2] === '仮受注').slice(-10).map(r => [`注文 ${r[0]} 取引ID ${clean(r[1])}：${clean(r[6])}（${r[2]}・${clean(r[18])}）`])]); }
  say(`注文一覧に足した行 ${add.length}件（うち新しい注文 ${P.filter(o => o.fresh).length}件・異常 ${add.filter(r => r[2] === '異常').length}件）`);
}
if (process.argv[1] && process.argv[1].endsWith('orders.mjs')) main().catch(e => { say('注文の確認でエラー：' + String(e && e.message || e).slice(0, 120)); process.exit(1); });
