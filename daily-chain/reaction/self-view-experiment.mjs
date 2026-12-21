#!/usr/bin/env node
// 自分たちの閲覧汚染の確かめ（2026-12-20 論点7。Claudeの案）：
// 私たち自身のプログラムや画面作業が商品ページを開く動きが、BUYMAの「閲覧」に
// 数えられていると、優先の順番が自分たちの読みの多さで決まってしまう。
// 確かめ方：反応の無い商品1件で、ichihon と同じ読み方で公開ページを読み、
// 閲覧数を記録 → 続けて3回読む → 翌日に同じ読み方でもう1回読む。
// 翌日の数が増えていれば、自分たちの読みが数えられている（＝閲覧は優先の材料に使えない）。
//
// 使い方:
//   node self-view-experiment.mjs start    前半：対象を1件選び、1回読んで記録し、続けて3回読む
//   node self-view-experiment.mjs nextday  後半：翌日に1回読み、比べた結果を状態ファイルへ書く
// 状態ファイル: self-view-experiment.json（このフォルダ）
// 決まり：BUYMAへは1件2.5秒あける（ichihon と同じ）。403・429 が出たらその場で止めて記録する。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reaction } from '../../ichihon-logic.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = join(dir, 'self-view-experiment.json');
const SNAP_FILE = join(dir, 'snapshots.jsonl');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';   // ichihon と同じ
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 19) + '+09:00';

async function readOnce(id) {
  const at = Date.now();
  // 試し実行では外へ取りに行かないスイッチ（PRESENCE_NO_FETCH=1・fetch-runner/no-fetch.mjs と同じ決まり）。
  // 取得なしは status 'nofetch' として記録に残す
  if (process.env.PRESENCE_NO_FETCH === '1') return { at: jst(at), atMs: at, status: 'nofetch', view: null, wish: null };
  let status = 0, z = null;
  try {
    const x = await fetch(`https://www.buyma.com/item/${id}/`, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
    status = x.status;
    if (status === 200) z = reaction(await x.text());
  } catch { status = status || 'err'; }
  return { at: jst(at), atMs: at, status, view: z ? z.view : null, wish: z ? z.wish : null };
}

function pickTarget() {
  const lines = readFileSync(SNAP_FILE, 'utf8').split('\n').filter(Boolean);
  const snap = JSON.parse(lines[lines.length - 1]);
  const now = Date.now();
  // 閲覧0・ほしいもの0で、出品から14日以上たった物から、商品IDの小さい順に1件（決め打ちで再現できる形）
  const cands = snap.items.filter(r => r[1] === 0 && r[2] === 0 && r[5] && now - Date.parse(String(r[5]).replace(/\//g, '-').replace(' ', 'T') + ':00+09:00') >= 14 * 864e5).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!cands.length) throw new Error('対象（閲覧0・ほしいもの0・出品14日以上）が写しに無い');
  const [id, , , , shop, pub] = cands[0];
  return { id, shop, pub };
}

async function start() {
  if (existsSync(STATE_FILE)) { console.error('状態ファイルが既にあるため開始しない（やり直す時はファイルを消す）'); process.exit(2); }
  const target = pickTarget();
  const state = {
    purpose: '自分たちのプログラム・画面作業による商品ページの読みが、BUYMAの「閲覧」に数えられているかを確かめる',
    method: 'ichihon と同じ読み方（GET https://www.buyma.com/item/<商品ID>/、同じ User-Agent、2.5秒間隔、reaction() で解析）',
    target,
    startedAt: jst(),
    reads: [],
    status: '前半の途中',
    nextStep: '翌日（開始の翌日）に `node self-view-experiment.mjs nextday` で同じ読み方で1回読み、閲覧数が増えているか比べる。増えていれば閲覧は優先の材料に使えない（ほしいものだけを使う）',
    verdict: null,
  };
  for (let i = 1; i <= 4; i++) {
    const r = await readOnce(target.id);
    state.reads.push({ phase: '前半', n: i, ...r });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + '\n');
    console.log(`read ${i}: status=${r.status} view=${r.view} wish=${r.wish} at=${r.at}`);
    if (r.status === 403 || r.status === 429) { state.status = `前半で中止（BUYMAが${r.status}を返した）`; writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + '\n'); process.exit(3); }
    if (i < 4) await sleep(2500);
  }
  state.status = '前半完了・後半（翌日の再読）待ち';
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + '\n');
  console.log('前半完了。状態ファイル: ' + STATE_FILE);
}

async function nextday() {
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  const r = await readOnce(state.target.id);
  state.reads.push({ phase: '後半', n: state.reads.length + 1, ...r });
  const first = state.reads[0], lastFirstDay = state.reads.filter(x => x.phase === '前半').pop();
  if (r.view !== null && first.view !== null) {
    state.verdict = {
      firstReadView: first.view, lastFirstDayView: lastFirstDay.view, nextDayView: r.view,
      conclusion: r.view > first.view
        ? '翌日の閲覧が初回より増えている。自分たちの読み（前半の4回）が数えられた疑いが強い。閲覧は優先の材料に使わず、ほしいものだけを使う'
        : '翌日の閲覧は初回から増えていない。少なくともこの1件では、自分たちの読みが閲覧に数えられる様子は無い',
    };
  }
  state.status = '完了';
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 1) + '\n');
  console.log(JSON.stringify(state.verdict));
}

const mode = process.argv[2];
if (mode === 'start') await start();
else if (mode === 'nextday') await nextday();
else { console.error('使い方: node self-view-experiment.mjs start|nextday'); process.exit(2); }
