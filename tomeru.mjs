// 間違って出した出品を停止する（12/16 7:22 陽貴さん「はい、THEBSの113件を停止してよいです。削除はしないでください」）。停止は control:'suspend' だけ。削除は使わない。
// 対象は送信記録で「新規・201」だった物のうち、決めた時刻の間の物だけ。件数か店が1件でも合わなければ何も送らない。公開の記録には件数だけを出す。
import fs from 'node:fs';
import { google } from 'googleapis';
import { append, replaceAll } from './sheets.mjs';
import { full, isOrder, RH, updAt } from './ichihon-send.mjs';
const { OUT, RAW_SHEET_ID: RAW, API_LOG, MODE = 'plan', FROM, TO, SHOP, EXPECT, LIST, ZAIKO = 'yes', NOKOSU = '' } = process.env, API = 'https://personal-shopper-api.buyma.com/api/v1/products.json', sleep = ms => new Promise(r => setTimeout(r, ms)), jst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) }), read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw new Error('表を読めない'); } };
const g = (x, re) => (String(x || '').match(re) || [])[1] || '', count = a => JSON.stringify(a.reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {}));
if (LIST) {
  // 一覧方式（2026-12-22 Claude決定）：商品IDの一覧ファイルで対象を決める。従来方式（送信記録の時刻範囲で選ぶ形）は下にそのまま残してある
  // 安全装置は従来と同じ考え方：件数が EXPECT と合わなければ何も送らない／店が SHOP の範囲に全部入っていなければ何も送らない。SHOP はカンマ区切りで複数を許し、一覧の店が全部その中にある時だけ送る
  // 一覧ファイルは「1行に商品IDだけ」か「商品ID,店,品番」のどちらでも読む。店の照合はファイルの店列では行わず、必ず webhook の実物で見る（ファイルの品番は、実物の style_numbers が空の物の補いにだけ使う）
  const rows = fs.readFileSync(LIST, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(s => s.split(',').map(x => x.trim())), nokosu = new Set(NOKOSU ? fs.readFileSync(NOKOSU, 'utf8').split(/\r?\n/).map(s => s.split(',')[0].trim()).filter(Boolean) : []), ids = [...new Set(rows.map(r => r[0]).filter(Boolean))], fileSku = new Map(rows.filter(r => r[0] && r[2]).map(r => [r[0], r[2]]));
  if (rows.length !== ids.length) console.log(`一覧に重なりが ${rows.length - ids.length}件ある（重なりを除いた ${ids.length}件で進める）`);
  const want = new Set(ids), lastL = new Map();
  for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); for (const r of x) { if (isOrder(r)) continue; const pid = String(r[4] || '').replace(/\.0$/, ''); if (!want.has(pid)) continue; const o = lastL.get(pid) || {}; if (o.at > updAt(r)) continue; lastL.set(pid, { at: updAt(r), ref: r[3] || o.ref || '', st: r[5] || (/"errors"/.test(r[6] || '') ? '出せなかった' : o.st || ''), raw: /"variants"/.test(r[6] || '') ? r[6] : o.raw }); } if (x.length < 3900) break; }
  // 店名は buying_shop_name を正とするが、null の出品（2026-12-22 plan で17件実測）では shop_urls の label で見る。同じ店の別表記（G&B と G_and_B）は照合の時に寄せる
  // 店名の寄せ方（2026-12-22 plan と実物確認）：空白は _ に寄せる（Feuille Shop→feuille_shop）。別表記は実物の shop_urls で裏を取った分だけ寄せる（G&B＝gebnegozionline.com の店で G_and_B と同一／NUGNES＝nugnes1920.com の店で nugnes1920 と同一）
  const normShop = s => { const x = String(s || '').trim().toLowerCase().replace(/\s+/g, '_'); return { 'g&b': 'g_and_b', 'nugnes': 'nugnes1920' }[x] || x; };
  const T = ids.map(id => { const o = lastL.get(id) || {}; let sku = ''; try { sku = (JSON.parse(o.raw || '{}').style_numbers || []).map(s => s.number).join(' '); } catch { } if (!sku) sku = fileSku.get(id) || ''; return { id, ref: o.ref || '', sku, st: o.st || '記録なし', raw: o.raw }; });
  for (const t of T) t.shop = g(t.raw, /"buying_shop_name":"([^"]*)"/) || g(t.raw, /"shop_urls":\[\{"label":"([^"]*)"/) || '不明';
  console.log(`対象 ${T.length}件・店 ${count(T.map(t => normShop(t.shop)))}・今の状態 ${count(T.map(t => t.st))}`);
  if (ZAIKO !== 'no') for (const t of T) console.log(`一覧 ${t.id} 店=${t.shop} 状態=${t.st} 品番=${t.sku || ''} 管理番号=${t.ref || ''}`);
  const noRaw = T.filter(t => !t.raw); if (noRaw.length) console.log(`中身の記録が無い ${noRaw.length}件：${noRaw.map(t => t.id).join(',')}`);
  if (T.length !== Number(EXPECT)) { console.log(`件数が ${EXPECT}件と合わないので何もしない`); process.exit(1); }
  const shops = String(SHOP || '').split(',').map(s => normShop(s)).filter(Boolean);
  const wrong = T.filter(t => !shops.includes(normShop(t.shop))); if (wrong.length) { console.log(`店が指定の範囲（${SHOP}）に無い物が ${wrong.length}件あるので何もしない：${wrong.map(t => t.id + '(' + t.shop + ')').join(',')}`); process.exit(1); }
  if (MODE === 'yes') {
    // 送る前に仕入れ先の在庫を取り直す（2026-12-22 Claude決定）：「買える」と確かめられた物だけ一覧から外し、外した数を出す。取り直せなかった物は外さず「未確認」として数える（外すのは確かめられた物だけ）
    // THEBS：11秒に1件。403・429・確認画面が出たら、その後は読まない。「売り切れ」とはっきり書いてある時だけ買えない。ほかは未確認＝止めない
    let thebsEnd = false; const thebsAlive = async url => { if (thebsEnd) return '未確認'; await sleep(11000); try { const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', 'Accept': '*/*', 'Accept-Language': '*' }, signal: AbortSignal.timeout(40000) }); if (r.status === 403 || r.status === 429) { thebsEnd = true; console.log(`停止：THEBSの応答 ${r.status}。ここから先は読まない`); return '未確認'; } if (r.status !== 200) { const l = r.headers.get('location') || ''; console.log(`在庫 THEBSの応答 ${r.status}・移り先 ${!l ? 'なし' : /-\d{4,}\/?$/.test(l.split('?')[0]) ? '別の商品ページ' : '一覧など商品以外'}`); return '未確認'; } const h = await r.text(); if (/just a moment|captcha-delivery|cf-challenge/i.test(h.slice(0, 5000))) { thebsEnd = true; return '未確認'; } const av = (h.match(/"availability"\s*:\s*"([^"]+)"/) || [])[1] || ''; return /InStock/.test(av) ? '買える' : /OutOfStock|SoldOut/.test(av) ? '買えない' : '未確認'; } catch { return '未確認'; } };
    const alive = async t => { const url = g(t.raw, /"shop_urls":\[\{[^}]*"url":"([^"]+)"/); if (!url) return '未確認'; // 「買える」と判定してよいのは Shopify の .js で available がある時だけ（2026-12-22 Claude指示で厳格化）。それ以外は全部「未確認」として外さずに止める側に倒す：在庫表示を後から読み込むページでは売り切れの文字が無くても在庫なしのことが多く、本文の文字だけで「買える」とすると止め損ねるため
      if (/^https:\/\/www\.thebs\.com\//.test(url)) return thebsAlive(url); // THEBS（2027-01-02）：商品ページの在庫の言葉で見る
      if (!url.includes('/products/')) return '未確認'; try { const r = await fetch(url.replace(/\/$/, '') + '.js', { headers: { 'Accept-Language': 'en' }, signal: AbortSignal.timeout(30000) }); if (r.status === 404) return '買えない'; if (!r.ok) return '未確認'; const j = await r.json().catch(() => null); if (!j || !Array.isArray(j.variants)) return '未確認'; return j.variants.some(v => v.available) ? '買える' : '買えない'; } catch { return '未確認'; } };
    const back = [], unknown = [];
    // ZAIKO=no（2026-12-24）：入れ替えのために止める時は、仕入れ先で買える物も止める対象なので在庫は見ない
    const akaji = async t => { // ZAIKO=akaji（2027-01-02）：THEBSの今の値段で計算し、原価の2%を超える赤字の時だけ止める。読めない物は止めない
      const url = g(t.raw, /"shop_urls":\[\{[^}]*"url":"([^"]+)"/), p = Number(g(t.raw, /"price":(\d+)/)); if (thebsEnd || !/^https:\/\/www\.thebs\.com\//.test(url) || !p) return '未確認'; await sleep(11000);
      try { const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)', 'Accept': '*/*', 'Accept-Language': '*' }, signal: AbortSignal.timeout(40000) }); if (r.status === 403 || r.status === 429) { thebsEnd = true; console.log(`停止：THEBSの応答 ${r.status}。ここから先は読まない`); } if (r.status !== 200) return '未確認'; const h = await r.text(), c = Number(g(h, /"price"\s*:\s*"?([\d.]+)/)); if (!c || !/"priceCurrency"\s*:\s*"EUR"/.test(h)) return '未確認'; const cost = 181.6 * c + 7990, pr = p * .923 - (p < 10000 ? 55 : p < 20000 ? 110 : p < 100000 ? 165 : 220) - cost; return pr < -cost * .02 ? '赤字' : '買える'; } catch { return '未確認'; } };
    if (ZAIKO === 'akaji') for (const t of T) { const a = await akaji(t); if (a === '買える') back.push(t); else if (a === '未確認') unknown.push(t); }
    else if (ZAIKO !== 'no') for (const t of T) { const a = await alive(t); if (a === '買える') back.push(t); else if (a === '未確認') unknown.push(t); await sleep(500); }
    console.log(`在庫の取り直し：戻っていた（外す） ${back.length}件${back.length ? '：' + back.map(t => t.id).join(',') : ''}・取り直せなかった（外さない） ${unknown.length}件`);
    const S0 = T.filter(t => !back.includes(t) && !nokosu.has(t.id) && !((process.env.KAKUJITSU === '1' || /"url":"https:\/\/www\.thebs\.com\//.test(t.raw)) && unknown.includes(t)));   // NOKOSU＝「ほしい」かカートが付いた商品の一覧。載っている物は止めない
    console.log(`「ほしい」かカートがあるので残す ${T.filter(t => nokosu.has(t.id)).length}件`);
    console.log(`外した後の対象 ${S0.length}件（EXPECT は ${EXPECT} から ${Number(EXPECT) - back.length} に下がる）`);
    const kv = await read(RAW, "'送信の合言葉'!A1:A2"), tk = JSON.parse(await (await fetch(`${kv[1][0]}?op=ghjobs&n=0&key=${encodeURIComponent(kv[0][0])}`, { signal: AbortSignal.timeout(90000) })).text()).token; if (!tk) throw new Error('鍵をもらえない');
    const S = S0.filter(t => t.id && t.raw && ['public', 'in_review'].includes(t.st)), rows = [], n = []; let ng = 0;
    for (const t of S) { const product = full(t.raw, t.id, 'suspend'); if (!product) { n.push('中身が無い'); continue; } let code = 0, msg = ''; try { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Buyma-Personal-Shopper-Api-Access-Token': tk }, body: JSON.stringify({ product }), signal: AbortSignal.timeout(60000) }); code = r.status; const x = await r.text(); msg = x.slice(0, 300); if (code === 429) msg = `reset=${Number(r.headers.get('x-rate-limit-reset')) || 0} ` + msg; if (code === 201) try { msg = JSON.parse(x).request_uid || ''; } catch { } } catch { msg = '届かなかった'; }
      n.push(String(code)); rows.push([jst(), '停止', t.id, t.ref, t.sku || '', product.price || '', code, msg, Date.now()]); ng = code === 201 || code === 200 ? 0 : ng + 1; if (rows.length === 1 && code !== 201) { console.log(`1件目の応答が ${code}（201ではない）ため全体をやめた`); break; } if ([401, 403, 429].includes(code) || ng >= 5) { console.log(`応答 ${code} のため途中でやめた`); break; } await sleep(1000); }
    await append(OUT, '送信記録', RH, rows); console.log(`停止を送った ${rows.length}件・応答 ${count(n)}・今の状態が対象外で送らなかった ${S0.length - S.length}件`);
    await replaceAll(OUT, '停止の証跡', ['商品ID', '管理番号', '品番', '店', '今の状態', '確かめた時刻'], S0.map(t => [t.id || '', t.ref, t.sku || '', t.shop, t.st, jst()]));
  }
  console.log(MODE === 'yes' ? '一覧方式はここまで' : `一覧方式 plan：数えるだけ（MODE=${MODE}・シートへは書かない・送らない）`);
  process.exit(0);
}
const refs = new Map((await read(OUT, "'送信記録'!A2:I")).filter(r => r[1] === '新規' && String(r[6]) === '201' && r[0] >= FROM && r[0] <= TO).map(r => [r[3], r]));
const hist = new Map(), last = new Map(); for (let i = 2; ; i += 4000) { const x = await read(API_LOG, `'webhook'!A${i}:G${i + 3999}`); for (const r of x) if (!isOrder(r) && refs.has(r[3])) { hist.set(r[3], [...(hist.get(r[3]) || []), String(r[0]).slice(5, 19) + ' ' + (r[5] || 'エラー') + ' 更新' + (String(r[6] || '').match(/"updated_at":"([^"]+)"/) || [])[1]]); const o = last.get(r[3]) || {}; if (o.at > updAt(r)) continue; last.set(r[3], { at: updAt(r), id: String(r[4] || o.id || '').replace(/\.0$/, ''), st: r[5] || (/"errors"/.test(r[6] || '') ? '出せなかった' : ''), raw: /"variants"/.test(r[6] || '') ? r[6] : o.raw }); } if (x.length < 3900) break; }
const T = [...refs.keys()].map(ref => ({ ref, sku: refs.get(ref)[4], ...(last.get(ref) || { st: '結果待ち' }) })), shop = t => g(t.raw, /"buying_shop_name":"([^"]*)"/) || '不明';
console.log(`対象 ${T.length}件・店 ${count(T.map(shop))}・今の状態 ${count(T.map(t => t.st))}`);
for (const t of T.filter(x => x.st === 'public').slice(0, 4)) console.log('公開のままの記録の並び：' + hist.get(t.ref).join(' → '));
for (const t of T.filter(x => x.st === 'buyer_suspended').slice(0, 2)) console.log('停止の記録の並び：' + hist.get(t.ref).join(' → '));
if (T.length !== Number(EXPECT)) { console.log(`件数が ${EXPECT}件と合わないので何もしない`); process.exit(1); }
const wrong = T.filter(t => t.raw && !new RegExp(SHOP, 'i').test(shop(t) + ' ' + g(t.raw, /"shop_urls":\[\{[^}]*"url":"([^"]+)"/))); if (wrong.length) { console.log(`店が違う物が ${wrong.length}件あるので何もしない`); process.exit(1); }
if (MODE === 'yes') {
  const kv = await read(RAW, "'送信の合言葉'!A1:A2"), tk = JSON.parse(await (await fetch(`${kv[1][0]}?op=ghjobs&n=0&key=${encodeURIComponent(kv[0][0])}`, { signal: AbortSignal.timeout(90000) })).text()).token; if (!tk) throw new Error('鍵をもらえない');
  const S = T.filter(t => t.id && t.raw && ['public', 'in_review'].includes(t.st)), rows = [], n = []; let ng = 0;
  for (const t of S) { const product = full(t.raw, t.id, 'suspend'); if (!product) { n.push('中身が無い'); continue; } let code = 0, msg = ''; try { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Buyma-Personal-Shopper-Api-Access-Token': tk }, body: JSON.stringify({ product }), signal: AbortSignal.timeout(60000) }); code = r.status; const x = await r.text(); msg = x.slice(0, 300); if (code === 429) msg = `reset=${Number(r.headers.get('x-rate-limit-reset')) || 0} ` + msg; if (code === 201) try { msg = JSON.parse(x).request_uid || ''; } catch { } } catch { msg = '届かなかった'; }
    n.push(String(code)); rows.push([jst(), '停止', t.id, t.ref, t.sku || '', product.price || '', code, msg, Date.now()]); ng = code === 201 || code === 200 ? 0 : ng + 1; if (rows.length === 1 && code !== 201) { console.log(`1件目の応答が ${code}（201ではない）ため全体をやめた`); break; } if ([401, 403, 429].includes(code) || ng >= 5) { console.log(`応答 ${code} のため途中でやめた`); break; } await sleep(1000); }
  await append(OUT, '送信記録', RH, rows); console.log(`停止を送った ${rows.length}件・応答 ${count(n)}・まだ商品IDが無く送れない ${T.length - S.length}件`);
}
// check モード（商品ページ www.buyma.com/item/... を外から読んで買えるか確かめる作り）は2026-12-23に除去した。止まったかの確認は公式API側の状態（buyer_suspended）で見る
await replaceAll(OUT, '停止の証跡', ['商品ID', '管理番号', '品番', '店', '今の状態', '確かめた時刻'], T.map(t => [t.id || '', t.ref, t.sku || '', shop(t), t.st, jst()]));
