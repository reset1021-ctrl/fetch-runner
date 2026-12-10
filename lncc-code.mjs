// LN-CC 本文「Code: …」抽出（2026-12-10）。取得はしない。既存収集（fetch-runner pages()）が
// 既に読んだHTML文字列を受け取り、ブランド品番だけを返す部品。
// supply-audit2/ldpick-fix.mjs との違い（lncc-README.md 4節の実走で出た3点）:
//  (a) JSON-LDの sku/mpn（店内コード sla0258046col 等）には一切触らない。
//      本文Codeが使えない商品で店内コードが brand として残る事故（実走100件中6件）が起きない。
//  (b) Moncler「L2091 1A00151 599UF 997」型は2語目を検索キーにする（実走3/94）。
//  (c) 戻りは codeFull / searchKey / internalId / kind のみ。既存の ldPick の戻りは変えない。
export function lnccCode(html, url = '') {
  const internalId = (String(url).match(/-([a-z]{3}\d{7}[a-z]{3})(?:_[a-zA-Z])?\.html$/i) || [])[1]?.toLowerCase() || '';
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;?/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&#0?39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  // 値は1行・数字を含む・4〜35文字。数字なし（説明文・書名）と35文字超は実走どおり捨てる
  const m = text.match(/\bCode:\s*([A-Z0-9][A-Z0-9 ._\/-]{2,34}?)\s*(?:\n|$)/i);
  const code = m ? m[1].trim().replace(/\s+/g, ' ') : '';
  if (!code || !/\d/.test(code) || /^(extra|sale|promo)/i.test(code))
    return { codeFull: '', searchKey: '', internalId, kind: '' };
  if (/^97[89]\d{10}$/.test(code.replace(/[ -]/g, '')))
    return { codeFull: code, searchKey: '', internalId, kind: 'isbn' };
  const toks = code.split(' ');
  const searchKey = /^L\d{4}$/.test(toks[0]) && toks[1] ? toks[1] : toks[0];
  return { codeFull: code, searchKey, internalId, kind: 'brand' };
}
export default lnccCode;
