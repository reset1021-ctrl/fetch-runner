// カタログ画像で新規を出す道具（BUYMAにログインしたブラウザの出品画面 /my/sell/new で動かす）
// 使い方：全部を貼って実行 → await ENTO.junbi(候補) … 中身を作ってBUYMAの検査まで。公開はしない
//         陽貴さん本人の「はい」の後だけ → await ENTO.dasu(['品番', …]) … 言われた品番だけを公開する
// 候補1件の形：{sku,shop,brand,label,col,colId,bid,cat,price,profit,cost,sizes,url,kind}（正本の表の「カタログ候補」と「候補品番」から作る。原価は画面の外に出さない）
// 決まり：画像はBUYMAのカタログだけ。店の写真は使わない。THEBSは出さない。1件でも失敗したら全部止める。同じ品番は2回出さない
window.ENTO = (() => {
  const N = s => String(s || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''), sleep = ms => new Promise(r => setTimeout(r, ms)), ME = '/buyer/12885206';
  const TPL = { BIFFI: 143081738, ANTONIOLI: 143078862, JULIAN: 143078871, nugnes1920: 143078867, WISE_BOUTIQUE: 143077856, Feuille_Shop: 143078918, G_and_B: 143075464, SVRN: 143078739, italist: 143078897 };   // 地域と送り方を写す元
  const COLW = /^(nero|bianco|blu|azzurro|celeste|marrone|grigio|verde|rosso|rosa|beige|giallo|arancione|viola|lilla|oro|argento|bordeaux|fucsia|panna|avorio|multicolou?r|multicolore|fantasia|black|white|blue|brown|gr[ea]y|green|red|pink|yellow|orange|purple|gold|silver|burgundy)$/i;
  const H = () => ({ 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json', 'X-CSRF-TOKEN': document.querySelector('meta[name=csrf-token]').content });
  const open = n => new Promise((a, b) => { const q = indexedDB.open(n); q.onsuccess = () => a(q.result); q.onerror = () => b(q.error); });
  const all = async (n, s) => { const db = await open(n), x = await new Promise((a, b) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => a(q.result); q.onerror = () => b(q.error); }); db.close(); return x.filter(Array.isArray).flat().filter(Array.isArray); };   // 記録用の行（配列でない物）は読まない
  const DONE = 'ento_catalog_dashita', done = () => { try { return JSON.parse(localStorage.getItem(DONE) || '[]'); } catch { return []; } };
  const api = async (u, body) => { const r = await fetch(u, body ? { method: 'POST', headers: H(), body: JSON.stringify(body) } : { headers: H() }), t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { } return { st: r.status, j, t }; };
  const ready = new Map(), tpl = {}; let halt = '';
  // 他店の値段を今の画面で見直す。自分の出品は数えない
  async function tana(sku) {
    const r = await fetch(`/r/${encodeURIComponent(sku)}/`); if (r.status === 404) return { min: 0, cnt: 0, mine: 0 }; if (r.status !== 200) return null;
    const d = new DOMParser().parseFromString(await r.text(), 'text/html'), p = [], q = [], head = N(sku).slice(0, Math.max(8, N(sku).length - 5)); let mine = 0;
    for (const li of d.querySelectorAll('li.product')) { const t = li.textContent.replace(/\s+/g, ' '); const m = t.match(/[¥￥]\s?([\d,]+)\s*送料込/), y = m ? +m[1].replace(/,/g, '') : 0, f = N(t).includes(N(sku)); if (!f) { if (y && N(t).includes(head) && !li.innerHTML.includes(ME)) q.push(y); continue; } if (li.innerHTML.includes(ME)) { mine++; continue; } if (y) p.push(y); }   // q：色番号などを省いて書いた、同じ品番らしい出品（12/16 GUCCI 837280AAE38 で見つけた）
    return { min: p.length ? Math.min(...p) : 0, cnt: p.length, mine, near: q.length ? Math.min(...q) : 0 };
  }
  async function one(x, cat, col) {
    const k = N(x.sku); if (x.shop === 'THEBS') return 'THEBSは出さない'; if (done().includes(k)) return 'もう出した品番'; if (!TPL[x.shop]) return '写す元の無い店';
    if (!(x.profit > 1000)) return '利益1,000円以下'; if (!x.sizes || !x.sizes.length || x.sizes.some(s => s.split(/[\/ ]/).every(w => COLW.test(w)))) return 'サイズに色の名前が入っている';
    const hit = (cat.get(k) || []).filter(c => c[1] === x.bid && c[5] > 0); let c = null;
    for (const h of hit) { const r = await api('/rorapi/sell/catalogs?catalog_ids=' + h[0]); await sleep(1200); const i = r.j && r.j.items && r.j.items[0]; if (!i) continue;
      if (i.brand.id !== x.bid || !i.images.length || !i.images.every(m => m.path.startsWith('https://cdn-catalog-images.buyma.com/item/'))) continue;
      const nums = [i.reference_info, ...(i.style_numbers || []).map(s => s.number || s)].map(N); if (!nums.includes(k)) continue;
      const cs = i.colors.map(z => z.master_id); if (cs.length === 1 && cs[0] === x.colId) { c = i; break; } }
    if (!c) return '品番・ブランド・色が全部合うカタログが無い';
    const o = await tana(x.sku); await sleep(1500); if (!o) return '他店の値段が読めない'; if (o.mine) return 'もう自分の出品がある'; if (o.min && x.price >= o.min) return `最安でなくなった（他店 ${o.min}円）`; if (o.near && x.price >= o.near) return `色番号を省いた同じ品番らしい出品の方が安い（${o.near}円）`; if (!o.min && x.kind === '最安で利益あり') return '他店が居なくなった（並べ直す）';
    if (!tpl[x.shop]) { const r = await api('/rorapi/sell/products/' + TPL[x.shop]); if (!r.j) return '写す元が読めない'; tpl[x.shop] = r.j.data; await sleep(1000); }
    // 種類はBUYMAのカタログを正しいとする（12/16：店の名前から決めた種類が、水着をポロシャツ、Tシャツをシャツにしていた）
    const ck = c.category && c.category.id; if (!ck) return 'カタログに種類が無い'; const label = x.cat === ck ? x.label : c.category.name, kind = x.cat === ck ? '' : `（種類を直した：${x.label}→${label}）`; if (/バッグ|財布|靴|シューズ/.test(c.category.ancestor_path) !== /バッグ|財布|カード|スニーカー|ブーツ|サンダル|パンプス|ローファー|バレエ/.test(x.label)) return '種類が大きく違う ' + c.category.ancestor_path + '>' + c.category.name;
    const T = tpl[x.shop], title = c.brand.title.match(/^(.*?)[（(](.*)[)）]$/), name = `${x.brand} ${label} ${x.col}`.slice(0, 60), sizes = [...new Set(x.sizes)];
    const bc = await api('/rorapi/item_image/bulk_create.json', { images: c.images.slice(0, 20).map((e, i) => ({ catalogImageId: e.id, index: i + 1, image_url: e.path })) }); if (!bc.j || !bc.j.images || bc.j.images.some(m => String(m.status) !== '0')) return 'カタログ画像を取り込めない ' + bc.st;
    const line = /在庫のあるサイズ：[^\n]*/, base = T.comment.slice(T.comment.indexOf('\n')); if (!line.test(base) || !/Style No: [^\n]*$/.test(base)) return '写す元の説明文の形が違う';
    const body = { status: 'publish', item_images: bc.j.images.map((m, i) => ({ id: null, position: i + 1, image_key: m.img_key, image_index: Number(m.image_index), _destroy: false, catalog_image_id: c.images[i].id, catalog_image_source: 'sell_ui', is_checked: false })), name,
      comment: name + base.replace(line, () => '在庫のあるサイズ：' + sizes.join('／')).replace(/Style No: [^\n]*$/, () => 'Style No: ' + x.sku), category_id: ck, brand: { id: x.bid, text: title ? title[2] : c.brand.title, phonetic: title ? title[1] : c.brand.title }, season_id: 0, theme_id: 0,
      shipping_methods: T.shipping_methods, shop_name: '', period: new Date(Date.now() + 87 * 864e5).toISOString().slice(0, 10) + 'T23:59:59+09:00', tags: [], memo: 'カタログ画像', purchase_area: T.purchase_area, shipping_area: T.shipping_area,
      colors: [{ master_id: x.colId, name: x.col }], sizes: sizes.map(n => ({ master_id: 0, name: n, details: [] })), colorsizes: [sizes.map(() => ({ selectable: 1 }))], variations_note: 'サイズ表記は仕入れ先のものです。', model_id: 0, size_unit_id: 1, price: x.price, reference_price_type: 'none', variable_price_type: 'none',
      style_numbers: [{ number: x.sku, memo: '' }], include_duty: false, duty_type: '', capacity_amount: '2', unit_summary: '0', reference_number: `${x.shop}-${k}`, shop_urls: [{ label: x.shop, url: x.url, description: x.cost ? `仕入値${x.cost}円` : "" }] };
    const v = await api('/rorapi/sell/products/validation', body); if (v.st < 200 || v.st > 299) return `BUYMAの検査で不合格 ${v.st} ${v.t.slice(0, 160)}`;
    ready.set(k, { x, body, at: Date.now(), other: o }); return '合格' + kind;
  }
  async function junbi(list) {   // 公開はしない
    const cat = new Map(); for (const r of await all('ento_catalog', 'p')) for (const s of new Set([N(r[2]), N(r[3])])) if (s) { if (!cat.has(s)) cat.set(s, []); cat.get(s).push(r); }
    const out = []; for (const x of list) { let r; try { r = await one(x, cat); } catch (e) { r = '止まった：' + e.message; } out.push([x.sku, x.shop, r]); await sleep(800); } return out;
  }
  async function dasu(skus) {   // 陽貴さん本人の「はい」で決まった品番だけを渡す
    const out = []; if (!Array.isArray(skus) || !skus.length) return '品番が無い';
    for (const s of skus) { const k = N(s), g = ready.get(k); if (halt) { out.push([s, '止めた：' + halt]); continue; } if (!g) { out.push([s, '検査に合格していない']); continue; } if (Date.now() - g.at > 60 * 6e4) { out.push([s, '検査から1時間過ぎた。junbi からやり直す']); continue; } if (done().includes(k)) { out.push([s, 'もう出した']); continue; }
      localStorage.setItem(DONE, JSON.stringify([...done(), k]));   // 送る前に印を付ける。返事が無くても2回は出さない
      const r = await api('/rorapi/sell/products', g.body), id = r.j && r.j.data && r.j.data.id; if (!id) { halt = `${s} が断られた ${r.st} ${r.t.slice(0, 160)}`; out.push([s, halt]); continue; } out.push([s, '公開', id]); await sleep(8000); }
    return out;
  }
  return { junbi, dasu, ready, done, tana };
})(); 'ENTO 準備できた';
