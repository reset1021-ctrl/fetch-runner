// script-content.mjs の純粋関数のテスト（ネットワーク・認可なしで動く）
// 実行: node test-script-content.mjs
import fs from 'node:fs';
import assert from 'node:assert';
import { buildPayload, codeLines, compareContents, normType } from './script-content.mjs';

const snapPath =
  '/home/hatch/workspace/buyma-listing-5000/s232-stage-timing-2026-12-22/installed-after-s232-2026-12-22.json';
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
const current = snap.files.map((f) => ({ name: f.name, type: normType(f.type), source: f.source ?? '' }));
console.log(`実物控え: ${current.length} ファイル`);

// 1. 差し替えのみ: 集合は不変、マニフェストはバイト一致
{
  const target = current.find((f) => f.name === 'autoqueue-send');
  const payload = buildPayload(current, new Map([['autoqueue-send', target.source + '\n// x']]));
  assert.equal(payload.length, current.length, '件数が変わらない');
  const maniA = current.find((f) => f.type === 'JSON').source;
  const maniB = payload.find((f) => f.type === 'JSON').source;
  assert.equal(maniA, maniB, 'マニフェストがバイト一致');
  assert.equal(payload.find((f) => f.name === 'autoqueue-send').source, target.source + '\n// x');
  console.log('OK 1: 差し替えのみで集合不変・マニフェスト一致');
}

// 2. コメントだけの差は照合で一致扱い、コードの差は不一致扱い
{
  const target = current.find((f) => f.name === 'autoqueue-send');
  const commentOnly = { ...target, source: target.source + '\n// コメントだけ追加\n' };
  const results1 = compareContents([commentOnly], [target]);
  assert.equal(results1[0].ok, true, 'コメント差は一致扱い');
  const codeChanged = { ...target, source: target.source + '\nvar __x = 1;\n' };
  const results2 = compareContents([codeChanged], [target]);
  assert.equal(results2[0].ok, false, 'コード差は不一致');
  console.log('OK 2: 照合はコメント差を無視しコード差を検出');
}

// 3. マニフェスト差し替えは拒否
{
  assert.throws(
    () => buildPayload(current, new Map([['appsscript', '{}']])),
    /差し替え禁止/,
  );
  console.log('OK 3: マニフェスト差し替えを拒否');
}

// 4. 無いファイルの差し替え（追加）はフラグなしで拒否、ありで許可
{
  assert.throws(() => buildPayload(current, new Map([['no-such-file', 'x']])), /--allow-add/);
  const payload = buildPayload(current, new Map([['brand-new', 'x']]), { allowAdd: true });
  assert.equal(payload.length, current.length + 1);
  console.log('OK 4: 追加はフラグなし拒否・フラグあり許可');
}

// 5. 削除はフラグなしで拒否、ありで許可、マニフェスト削除は常に拒否
{
  assert.throws(() => buildPayload(current, new Map(), { deletes: ['tmp-halt-219'] }), /--allow-delete/);
  const payload = buildPayload(current, new Map(), { deletes: ['tmp-halt-219'], allowDelete: true });
  assert.equal(payload.length, current.length - 1);
  assert.throws(
    () => buildPayload(current, new Map(), { deletes: ['appsscript'], allowDelete: true }),
    /マニフェストの削除は禁止/,
  );
  console.log('OK 5: 削除のフラグ制御とマニフェスト保護');
}

// 6. codeLines の基本動作
{
  const lines = codeLines('// 見出し\nvar a = 1; // 行末\n\n/* block\ncomment */\nvar b = 2;\n');
  assert.deepEqual(lines, ['var a = 1;', 'var b = 2;']);
  console.log('OK 6: codeLines がコメント・空行を落とす');
}

console.log('全テスト合格');
