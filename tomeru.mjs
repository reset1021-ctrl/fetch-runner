// 間違って出した出品を停止する（12/16 7:22 陽貴さん「はい、THEBSの113件を停止してよいです。削除はしないでください」）。停止は control:'suspend' だけ。削除は使わない。
// 対象は送信記録で「新規・201」だった物のうち、決めた時刻の間の物だけ。件数か店が1件でも合わなければ何も送らない。公開の記録には件数だけを出す。
import { google } from 'googleapis';
import { append, replaceAll } from './sheets.mjs';
import { full, isOrder, RH, updAt } from './ichihon-send.mjs';
const { OUT, RAW_SHEET_ID: RAW, API_LOG, MODE = 'plan', FROM, TO, SHOP, EXPECT } = process.env, API = 'https://personal-shopper-api.buyma.com/api/v1/products.json', sleep = ms => new Promise(r => setTimeout(r, ms)), jst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
const api = google.sheets({ version: 'v4', auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] }) }), read = async (id, range) => { try { return (await api.spreadsheets.values.get({ spreadsheetId: id, range })).data.values || []; } catch (e) { if ((e.code || e.status) === 400) return []; throw new Error('表を読めない'); } };
const g = (x, re) => (String(x || '').match(re) || [])[1] || '', count = a => JSON.stringify(a.reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {}));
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
    n.push(String(code)); rows.push([jst(), '停止', t.id, t.ref, t.sku || '', product.price || '', code, msg, Date.now()]); ng = code === 201 || code === 200 ? 0 : ng + 1; if ([401, 403, 429].includes(code) || ng >= 5) { console.log(`応答 ${code} のため途中でやめた`); break; } await sleep(1000); }
  await append(OUT, '送信記録', RH, rows); console.log(`停止を送った ${rows.length}件・応答 ${count(n)}・まだ商品IDが無く送れない ${T.length - S.length}件`);
}
if (MODE === 'check') {   // 商品のページを外から見て、買えない状態になったかを確かめる
  const pg = []; for (const t of T.filter(x => x.id)) { let s = ''; try { const r = await fetch(`https://www.buyma.com/item/${t.id}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }); const x = await r.text(); s = r.status + (/カートに入れる|購入手続き/.test(x) ? '・買える' : '・買えない') + (/出品停止|販売を停止|終了しました|取り扱いを停止/.test(x) ? '・停止の表示' : ''); if (r.status === 403 || r.status === 429) { pg.push(s); break; } } catch { s = '読めず'; } pg.push(s); await sleep(1500); }
  console.log(`商品のページ ${count(pg)}`);
}
await replaceAll(OUT, '停止の証跡', ['商品ID', '管理番号', '品番', '店', '今の状態', '確かめた時刻'], T.map(t => [t.id || '', t.ref, t.sku || '', shop(t), t.st, jst()]));
