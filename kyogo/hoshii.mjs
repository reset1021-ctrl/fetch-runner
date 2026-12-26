// 止める前に、公開の商品ページで「お気に入り」と「アクセス」の数を見る。1.5秒に1件。403・429・確認の画面が出たらそこで止める（2026-12-26 Claude）
import { readFileSync, writeFileSync } from 'node:fs'; import { reaction } from '../ichihon-logic.mjs';
const ids = readFileSync(process.env.LIST, 'utf8').split(/\r?\n/).filter(x => /^\d+$/.test(x)), out = [], w = ms => new Promise(r => setTimeout(r, ms));
for (const id of ids) {
  const r = await fetch(`https://www.buyma.com/item/${id}/`, { headers: { 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) }).catch(e => ({ status: 'err' })), t = r.status === 200 ? await r.text() : '', a = t ? reaction(t) : null;
  out.push([id, r.status, a?.wish ?? '', a?.view ?? '', /出品者が休暇中|販売終了|出品を停止|現在購入できません/.test(t) ? '停止中の表示' : ''].join(',')); console.log('結果 ' + out.at(-1));
  if ([403, 429, 503].includes(r.status)) { console.log('断られたので止める'); process.exitCode = 1; break; } await w(1500);
}
writeFileSync('hoshii.csv', out.join('\n'));
