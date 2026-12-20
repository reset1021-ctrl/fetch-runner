// 日次チェーンの状態同期（GitHub Actions ⇄ Google Drive 状態フォルダ）。
// 状態の正本は Drive フォルダ（既存 supplier-full の方式と同じ）。実行の最初に
// ランナーへ写し、最後に（失敗時も）Drive へ戻す。対象は latest と history と
// send-verify の台帳だけ（run ごとの詳細ファイルは同期しない）。
//
// 使い方:
//   node state-sync.mjs download <chainDir>   Drive → <chainDir> 配下の所定パスへ
//   node state-sync.mjs upload   <chainDir>   <chainDir> 配下 → Drive
//   node state-sync.mjs plan     <chainDir>   対象の一覧だけ出す（認証なし・確認用）
// 環境変数: DAILY_CHAIN_STATE_FOLDER_ID（Drive フォルダID。要決定事項：新規フォルダ）
// 認証: google-github-actions/auth の既定認証（サービスアカウント）。
import { google } from 'googleapis';
import fs from 'node:fs';
import path from 'node:path';

// [チェーン内の相対パス, Drive 上のファイル名]
export const STATE_FILES = [
  ['count-diff/results/latest.json', 'count-diff__results__latest.json'],
  // compare の履歴は count-diff/history.jsonl（results/ の中ではない）。
  // 段2〜4の歯止めがこの履歴の前回成功行を読むため、同期しないと毎回
  // リポジトリ同梱の古い1行と比べる形になる（2026-12-19 修理で是正）。
  ['count-diff/history.jsonl', 'count-diff__history.jsonl'],
  ['count-diff/listed-rebuild-results/latest.json', 'count-diff__listed-rebuild-results__latest.json'],
  ['count-diff/listed-rebuild-results/history.jsonl', 'count-diff__listed-rebuild-results__history.jsonl'],
  ['count-diff/realign-results/latest.json', 'count-diff__realign-results__latest.json'],
  ['count-diff/prune-results/latest.json', 'count-diff__prune-results__latest.json'],
  ['count-diff/prune-results/history.jsonl', 'count-diff__prune-results__history.jsonl'],
  ['send-verify/state/send-verify-ledger.json', 'send-verify__state__send-verify-ledger.json'],
  ['send-verify/state/last-check-summary.json', 'send-verify__state__last-check-summary.json'],
  // reaction（反応の写し・優先候補。2026-12-20 論点7）：写しの蓄積が正本。
  // 同期しないと GitHub Actions の実行ごとに写しが1日目からやり直しになり、
  // 「直近7日の増えた分」が永遠に計算できない。
  ['reaction/snapshots.jsonl', 'reaction__snapshots.jsonl'],
  ['reaction/results/latest.json', 'reaction__results__latest.json'],
  ['reaction/history.jsonl', 'reaction__history.jsonl'],
];

const mode = process.argv[2], root = process.argv[3];
if (!['download', 'upload', 'plan'].includes(mode) || !root) {
  console.error('使い方: node state-sync.mjs <download|upload|plan> <chainDir>');
  process.exit(2);
}
if (mode === 'plan') {
  for (const [rel, name] of STATE_FILES) console.log(`${rel}  <->  ${name}`);
  process.exit(0);
}
const folder = process.env.DAILY_CHAIN_STATE_FOLDER_ID;
if (!folder) { console.error('state-sync: DAILY_CHAIN_STATE_FOLDER_ID が未設定です'); process.exit(1); }

const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
const drive = google.drive({ version: 'v3', auth });

async function findId(name) {
  const r = await drive.files.list({ q: `name = '${name}' and '${folder}' in parents and trashed = false`, fields: 'files(id,name)', spaces: 'drive' });
  return (r.data.files || [])[0]?.id || null;
}

let moved = 0, skipped = 0;
for (const [rel, name] of STATE_FILES) {
  const local = path.join(root, rel);
  if (mode === 'download') {
    const id = await findId(name);
    if (!id) { skipped++; continue; }   // 初回は Drive 側に無いのが正常（その段の初回実行で作られる）
    const res = await drive.files.get({ fileId: id, alt: 'media' }, { responseType: 'arraybuffer' });
    const buf = Buffer.from(res.data);
    // 空の状態ファイルで段を壊さない（fail-closed）：空なら写さず、段側の
    // 既定（初回扱い）に任せる。
    if (buf.length === 0) { console.log(`state-sync download: ${name} は空のため写しません`); skipped++; continue; }
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, buf);
    moved++;
  } else {
    if (!fs.existsSync(local)) { skipped++; continue; }
    const media = { mimeType: 'application/octet-stream', body: fs.createReadStream(local) };
    const id = await findId(name);
    if (id) await drive.files.update({ fileId: id, media });
    else {
      // サービスアカウントは新規ファイルを作れない（容量を持たないため
      // 403 storageQuotaExceeded）。状態ファイルは先に利用者アカウントで
      // フォルダへ用意（種まき）しておき、ここでは更新だけが正常経路。
      // 無い場合は理由を明示して止める（無言で欠けたまま進めない）。
      console.error(`state-sync upload: ${name} が Drive 側にありません。サービスアカウントは新規作成できないため、先に種まき（利用者アカウントでのアップロード）が必要です`);
      process.exit(1);
    }
    moved++;
  }
}
console.log(`state-sync ${mode}: 移動 ${moved} 件・対象なし ${skipped} 件`);
