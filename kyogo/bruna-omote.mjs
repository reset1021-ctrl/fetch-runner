// BRUNA_ROSSOの表のページと商品3つで、割引の案内（コード・会員割引）が出ているかを見る。3秒に1件。403・429で終わり
for (const u of ['https://www.brunarosso.com/', 'https://www.brunarosso.com/products/luxury-arctic-raccoon-parka', 'https://www.brunarosso.com/products/classic-polo', 'https://www.brunarosso.com/products/talco-dress']) {
  const r = await fetch(u, { headers: { 'User-Agent': 'KyogoFetcher/1.0 (price check program)' }, signal: AbortSignal.timeout(30000) }), t = (await r.text()).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '\n').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  console.log('##', r.status, u, r.url); if (r.status === 403 || r.status === 429) break;
  console.log([...new Set(t.filter(x => x.length < 220 && /%|sale|sold|discount|code|off\b|€|\$|tax|vat|dut|promo/i.test(x)))].slice(0, 30).join('\n')); await new Promise(r => setTimeout(r, 3000));
}
