#!/usr/bin/env node
// Apps Script API 経由の設置スクリプト（BUYMA API プロジェクト用）
//
// 経路: ユーザーOAuth（clasp login で得た ~/.clasprc.json のトークン）
//       + Apps Script API projects.getContent / projects.updateContent
//
// 安全設計（このスクリプトの絶対条件）:
// - updateContent は「ペイロードに無いファイルは消える」APIなので、
//   必ず「現行の全ファイルを取得 → 指定ファイルだけ差し替え → 全件送信」
//   の形にする。ペイロードのファイル集合は、取得した集合と完全一致を
//   コードで強制する（追加・削除は明示フラグ時のみ）。
// - マニフェスト（type=JSON）は差し替え対象にできない（常に拒否）。
//   ペイロード内のマニフェストは取得した実物とバイト一致を検証する。
// - 書き込み（updateContent）は --apply を付けた時だけ実行する。
//   付けなければ計画の表示（ドライラン）で止まる。
// - 書き込み前に取得した現行全ファイルを snapshots/ へ控えとして保存する。
// - 書き込み後は getContent で取り直し、ファイルごとに照合する。
//   照合は SERVER_JS はコード行（コメント・空行を除く行）、
//   JSON / HTML は原文そのままで行う。
//
// 使い方:
//   node script-content.mjs list     <scriptId>
//   node script-content.mjs snapshot <scriptId> <出力JSONパス>
//   node script-content.mjs push     <scriptId> --replace <名前>=<ローカルファイル> [--replace ...]
//                                    [--allow-add] [--delete <名前> --allow-delete] [--apply]
//
// 認証情報は ~/.clasprc.json から読むだけ。値の表示・保存は一切しない。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- 純粋関数（テスト対象） ----------

// ファイル型の表記ゆれ（API: SERVER_JS / export: server_js）をそろえる
export function normType(t) {
  return String(t || '').toUpperCase();
}

// SERVER_JS の「コード行」= コメントと空行を除いた行。
// ブロックコメント /* ... */ と行コメント // 、行末コメントを落とす。
export function codeLines(source) {
  const noBlock = String(source).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const raw of noBlock.split('\n')) {
    let line = raw;
    const idx = line.search(/(^|\s)\/\//);
    if (idx >= 0) line = line.slice(0, idx + (line[idx] === '/' ? 0 : 1));
    line = line.trim();
    if (line) out.push(line);
  }
  return out;
}

// ファイル単位の照合。expected / actual は {name, type, source}
export function compareFile(expected, actual) {
  if (!actual) return { name: expected.name, ok: false, detail: '取り直し側に無い' };
  const t = normType(expected.type);
  if (t === 'SERVER_JS') {
    const a = codeLines(expected.source || '');
    const b = codeLines(actual.source || '');
    if (a.length !== b.length) {
      return { name: expected.name, ok: false, detail: `コード行数 ${a.length} != ${b.length}` };
    }
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        return { name: expected.name, ok: false, detail: `コード行 ${i + 1} が不一致` };
      }
    }
    return { name: expected.name, ok: true, detail: `コード行 ${a.length} 行一致` };
  }
  // JSON（マニフェスト）・HTML は原文一致
  const ok = (expected.source || '') === (actual.source || '');
  return { name: expected.name, ok, detail: ok ? '原文一致' : '原文が不一致' };
}

export function compareContents(expectedFiles, actualFiles) {
  const byName = new Map(actualFiles.map((f) => [f.name, f]));
  const results = expectedFiles.map((f) => compareFile(f, byName.get(f.name)));
  const extra = actualFiles.filter((f) => !expectedFiles.some((e) => e.name === f.name));
  for (const f of extra) results.push({ name: f.name, ok: false, detail: '想定外のファイルがある' });
  return results;
}

// 拡張子から API のファイル型を推定する（--allow-add の時だけ使う）
function inferType(name) {
  if (name.endsWith('.html')) return 'HTML';
  if (name.endsWith('.json')) return 'JSON';
  return 'SERVER_JS';
}

// 現行ファイル一覧から、差し替えだけを行ったペイロードを作る。
// 追加・削除はフラグが無ければ例外で止める。マニフェストは常に不変。
export function buildPayload(currentFiles, replaces, opts = {}) {
  const { allowAdd = false, deletes = [], allowDelete = false } = opts;
  const current = currentFiles.map((f) => ({
    name: f.name,
    type: normType(f.type),
    source: f.source ?? '',
  }));
  const manifest = current.find((f) => f.type === 'JSON');
  if (!manifest) throw new Error('現行ファイルにマニフェスト（JSON）が無い。取得が不完全な可能性があるため中止');

  const payload = current.map((f) => ({ ...f }));
  const byName = new Map(payload.map((f) => [f.name, f]));

  for (const [name, source] of replaces) {
    const target = byName.get(name);
    if (target) {
      if (target.type === 'JSON') {
        throw new Error(`マニフェスト（${name}）は差し替え禁止`);
      }
      target.source = source;
    } else {
      if (!allowAdd) {
        throw new Error(`差し替え対象「${name}」が現行プロジェクトに無い。追加は --allow-add が必要`);
      }
      const type = inferType(name);
      if (type === 'JSON') throw new Error('マニフェストの追加は禁止');
      const nf = { name, type, source };
      payload.push(nf);
      byName.set(name, nf);
    }
  }

  if (deletes.length > 0) {
    if (!allowDelete) throw new Error('ファイル削除は --allow-delete が必要');
    for (const name of deletes) {
      const target = byName.get(name);
      if (!target) throw new Error(`削除対象「${name}」が現行プロジェクトに無い`);
      if (target.type === 'JSON') throw new Error('マニフェストの削除は禁止');
      payload.splice(payload.indexOf(target), 1);
      byName.delete(name);
    }
  }

  // 集合の検証：フラグで許可された追加・削除を除き、取得時と完全一致すること
  const expectedNames = new Set(current.map((f) => f.name));
  for (const d of deletes) expectedNames.delete(d);
  for (const [name] of replaces) if (!current.some((f) => f.name === name)) expectedNames.add(name);
  const payloadNames = new Set(payload.map((f) => f.name));
  if (payloadNames.size !== payload.length) throw new Error('ペイロード内に同名ファイルが重複している');
  if (expectedNames.size !== payloadNames.size || [...expectedNames].some((n) => !payloadNames.has(n))) {
    throw new Error('ペイロードのファイル集合が取得時と一致しない。中止');
  }
  // マニフェストはバイト一致を保証
  const pManifest = payload.find((f) => f.type === 'JSON');
  if (!pManifest || pManifest.source !== manifest.source) {
    throw new Error('マニフェストが変わっている。中止');
  }
  return payload;
}

// ---------- API 接続 ----------

function loadAuth() {
  const rcPath = path.join(os.homedir(), '.clasprc.json');
  if (!fs.existsSync(rcPath)) {
    throw new Error('~/.clasprc.json が無い。先に clasp login --no-localhost で認可すること');
  }
  const rc = JSON.parse(fs.readFileSync(rcPath, 'utf8'));
  // clasp 3.x の新形式: tokens.default.{client_id, client_secret, refresh_token, access_token}
  const t = rc.tokens && rc.tokens.default;
  if (t && t.client_id && t.client_secret && t.refresh_token) {
    const oauth2 = new google.auth.OAuth2(t.client_id, t.client_secret);
    oauth2.setCredentials({ refresh_token: t.refresh_token, access_token: t.access_token });
    return oauth2;
  }
  // 旧形式: token + oauth2ClientSettings
  const settings = rc.oauth2ClientSettings || {};
  if (!rc.token || !settings.clientId || !settings.clientSecret) {
    throw new Error('~/.clasprc.json の形が想定と違う（token / oauth2ClientSettings が不足）');
  }
  const oauth2 = new google.auth.OAuth2(settings.clientId, settings.clientSecret, settings.redirectUri);
  oauth2.setCredentials(rc.token);
  return oauth2;
}

async function getContent(script, scriptId) {
  const res = await script.projects.getContent({ scriptId });
  return (res.data.files || []).map((f) => ({
    name: f.name,
    type: normType(f.type),
    source: f.source ?? '',
  }));
}

function saveSnapshot(scriptId, files, label) {
  const dir = path.join(HERE, 'snapshots');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const p = path.join(dir, `${scriptId}-${label}-${stamp}.json`);
  fs.writeFileSync(p, JSON.stringify({ scriptId, fetchedAt: new Date().toISOString(), files }, null, 2));
  return p;
}

// ---------- CLI ----------

async function main() {
  const [cmd, scriptId, ...rest] = process.argv.slice(2);
  if (!cmd || !scriptId) {
    console.error('使い方: node script-content.mjs <list|snapshot|push> <scriptId> [options]');
    process.exit(2);
  }
  const auth = loadAuth();
  const script = google.script({ version: 'v1', auth });

  if (cmd === 'list') {
    const files = await getContent(script, scriptId);
    console.log(`全 ${files.length} ファイル`);
    for (const f of files) console.log(`  ${f.type}\t${f.name}`);
    return;
  }

  if (cmd === 'snapshot') {
    const out = rest[0];
    if (!out) throw new Error('snapshot には出力パスが必要');
    const files = await getContent(script, scriptId);
    fs.writeFileSync(out, JSON.stringify({ scriptId, fetchedAt: new Date().toISOString(), files }, null, 2));
    console.log(`取得: ${files.length} ファイル -> ${out}`);
    return;
  }

  if (cmd === 'push') {
    const replaces = new Map();
    const deletes = [];
    let allowAdd = false;
    let allowDelete = false;
    let apply = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--replace') {
        const spec = rest[++i] || '';
        const eq = spec.indexOf('=');
        if (eq < 0) throw new Error('--replace は <名前>=<ローカルファイル> の形');
        const name = spec.slice(0, eq);
        const file = spec.slice(eq + 1);
        replaces.set(name, fs.readFileSync(file, 'utf8'));
      } else if (a === '--delete') {
        deletes.push(rest[++i]);
      } else if (a === '--allow-add') allowAdd = true;
      else if (a === '--allow-delete') allowDelete = true;
      else if (a === '--apply') apply = true;
      else throw new Error(`不明な引数: ${a}`);
    }
    if (replaces.size === 0 && deletes.length === 0) {
      throw new Error('--replace か --delete の指定が必要');
    }

    const current = await getContent(script, scriptId);
    const snap = saveSnapshot(scriptId, current, 'before-push');
    console.log(`現行: ${current.length} ファイル（控え: ${snap}）`);

    const payload = buildPayload(current, replaces, { allowAdd, deletes, allowDelete });
    console.log(`ペイロード: ${payload.length} ファイル`);
    console.log(`差し替え: ${[...replaces.keys()].join(', ') || 'なし'}`);
    if (deletes.length) console.log(`削除: ${deletes.join(', ')}`);
    console.log('マニフェスト: 無変更（バイト一致を検証済み）');

    if (!apply) {
      console.log('--apply が無いためドライランで終了（書き込みはしていない）');
      return;
    }
    await script.projects.updateContent({ scriptId, requestBody: { scriptId, files: payload } });
    console.log('updateContent: 送信完了');

    const after = await getContent(script, scriptId);
    const results = compareContents(payload, after);
    let bad = 0;
    for (const r of results) {
      console.log(`  ${r.ok ? 'OK ' : 'NG '} ${r.name}: ${r.detail}`);
      if (!r.ok) bad++;
    }
    if (bad > 0) {
      console.error(`照合: ${bad} 件不一致`);
      process.exit(1);
    }
    console.log(`照合: 全 ${results.length} ファイル一致`);
    return;
  }

  throw new Error(`不明なコマンド: ${cmd}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error('エラー:', e.message);
    process.exit(1);
  });
}
