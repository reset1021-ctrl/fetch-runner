// 「最安の店」の列が空になる原因を調べるための一回きりの確認（12/12）。1品番の検索結果の商品ブロック1つを表に書き出す。
import { append } from './sheets.mjs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
export async function shopdbg(IN, say) {
  const r = await fetch('https://www.buyma.com/r/RO01E7616KGRIDM09/', { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' } });
  const html = await r.text();
  const blocks = html.split(/<li[^>]*class="[^"]*\bproduct\b[^"]*"/).slice(1, 3);
  const rows = blocks.map((b, i) => [i, b.slice(0, 45000)]);
  await append(IN, 'debug', ['番号', 'HTML'], rows);
  say(`shopdbg: 応答${r.status} ブロック${blocks.length}`);
}
