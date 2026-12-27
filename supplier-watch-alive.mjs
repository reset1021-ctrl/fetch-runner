// 変動検知（supplier-watch）の「生きている印」を読む段（移行第1段・2026-12-20）。
// 印は Drive の状態フォルダにある JSON（書き手: ローカル版は alive_drive_sync.py、
// GitHub 版は supplier_watch_gh.py）。orders.mjs の main から呼ばれ、最終成功時刻
// （last_ok_at）が閾値より古ければ、注文タブへ「異常」行を1行足す。
//
// 判定の要点:
// - 主の時刻は last_ok_at（取得が1件以上成功した時にだけ進む時刻）。
//   heartbeat だけ進んで last_ok_at が凍る形（取得全滅）も拾うため、
//   stamp_at（印の書き込み時刻）では判定しない。
// - 閾値は30分（会議決定：通知閾値は30分級）。再通知は6時間あける
//   （ローカルの見張りフックの再通知間隔と揃えた）。
// - 印が読めない・無い時は行を出さない（読み手側の失敗で騒がない。
//   読み手自体の死は missedRunWatch 側の心拍で別に拾う）。
// - ただし「設定不足」は別扱い（2026-12-21 穴17の根の直し）：状態フォルダの
//   環境変数が空・印ファイルが見つからない・印の中身が解釈できない時は、
//   黙って「異常なし」にせず、設定不足の異常行を出す（watchConfigRows）。
//   フォルダ ID が空だと読みに行かず黙る作りだったため、配線漏れに
//   19時間気付けなかったのが穴17。ネットワーク等の一時的な読み取り
//   エラー（read-error）は従来どおり行を出さない（区別は
//   fetchWatchStampStatus の problem で返す）。
// - 印ファイルの特定はファイル ID で行う（設定は環境変数
//   SUPPLIER_WATCH_STAMP_LOCAL_ID / SUPPLIER_WATCH_STAMP_GITHUB_ID。
//   リポジトリ Variables に持ち、各ワークフローの env へ渡す）。
//   2026-12-21 の穴：名前検索だと同名の重複のどれを読むか決まらず、
//   さらに orders を回すワークフローへフォルダ ID の環境変数が渡って
//   おらず、読み手は印を一度も読めていなかった（19時間の見落とし）。
//   ID 未設定の時だけ名前検索へ倒すが、その場合も更新時刻が最新の
//   1件に決める（先頭の1件を無条件に掴まない）。
import { google } from 'googleapis';

export const WATCH_STALE_MIN = Number(process.env.SUPPLIER_WATCH_STALE_MIN || 30);
export const WATCH_REALERT_HOURS = Number(process.env.SUPPLIER_WATCH_REALERT_HOURS || 6);
export const WATCH_STAMP_LOCAL = 'supplier-watch__alive-local.json';
export const WATCH_STAMP_GITHUB = 'supplier-watch__alive-github.json';
export const WATCH_STAMP_IDS = {
  'local-vm': process.env.SUPPLIER_WATCH_STAMP_LOCAL_ID || '',
  'github-actions': process.env.SUPPLIER_WATCH_STAMP_GITHUB_ID || '',
};

/** 名前検索の結果から読む1件を決める（純粋関数）。更新時刻が最新の物。
 * 同名の重複があっても古い方を掴まないための決め方。 */
export function pickStampFile(files) {
  const fs = (files || []).filter(f => f && f.id);
  if (!fs.length) return null;
  return fs.slice().sort((a, b) =>
    String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')))[0];
}

const jst = (t = Date.now()) => new Date(t + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
// シートの時刻文字列は JST（'yyyy-MM-dd HH:mm'）。ichihon-logic の hoursAgo と同じ解釈にする
export const hoursAgo = (s, now = Date.now()) => { const t = Date.parse(String(s || '').trim().replace(' ', 'T').slice(0, 16) + ':00+09:00'); return Number.isFinite(t) ? (now - t) / 36e5 : null; };

/** 印 JSON の文字列を解釈する。解釈できなければ null。 */
export function parseStamp(text) {
  try {
    const o = JSON.parse(text);
    if (!o || typeof o !== 'object') return null;
    return o;
  } catch { return null; }
}

/**
 * 印の判定（純粋関数）。
 * 戻り: {stale: bool, ageMin: 数値 or null, why: 理由文}
 * last_ok_at が無い・解釈できない時は stale（成功時刻が無い＝正常とは言えない）。
 */
export function watchVerdict(stamp, now = Date.now(), staleMin = WATCH_STALE_MIN) {
  if (!stamp) return { stale: false, ageMin: null, why: '' };
  const t = Date.parse(String(stamp.last_ok_at || ''));
  if (!Number.isFinite(t)) {
    return { stale: true, ageMin: null, why: '変動検知の最終成功時刻が印に無い（取得が成功していない可能性）' };
  }
  const ageMin = Math.floor((now - t) / 60000);
  if (ageMin > staleMin) {
    return { stale: true, ageMin, why: `変動検知が${ageMin}分動いていない（最終成功 ${String(stamp.last_ok_at).slice(0, 16)}・${stamp.source || '不明'}）` };
  }
  return { stale: false, ageMin, why: '' };
}

/**
 * 異常行を作る（純粋関数）。orders.mjs の他の異常行と同じ7列の形。
 * rows0 は注文タブの既存行。再通知は WATCH_REALERT_HOURS あける
 * （理由文に「変動検知」を含む異常行の最終時刻で判定する）。
 */
/** 設定不足の異常行の理由文に入れる印。古さの異常行と再通知の判定を
 * 混ぜないために使う（設定行は古さ行を抑えず、古さ行も設定行を抑えない）。 */
export const WATCH_CONFIG_MARKER = '印の読み手の設定';

export function watchAliveRows(rows0, stamp, now = Date.now(), cfg = {}) {
  const staleMin = Number.isFinite(cfg.staleMin) ? cfg.staleMin : WATCH_STALE_MIN;
  const ra = Number.isFinite(cfg.realertHours) ? cfg.realertHours : WATCH_REALERT_HOURS;
  const v = watchVerdict(stamp, now, staleMin);
  if (!v.stale) return [];
  const lastA = (rows0 || []).filter(r => r[1] === '変動検知' && r[2] === '異常' && !String(r[6] || '').includes(WATCH_CONFIG_MARKER)).pop();
  const ah = lastA ? hoursAgo(lastA[0], now) : null;
  if (ah !== null && ah < ra) return [];
  const why = v.why + '。印の同期が止まっている場合も同じ見え方になるため、次の一手：変動検知の実プロセスと印の最終更新を確認';
  return [[jst(now), '変動検知', '異常', '', '', '', why]];
}

/**
 * 設定不足の異常行を作る（純粋関数）。穴17の根の直し：
 * 「設定が空なら黙って何もしない」をやめ、異常として知らせる側へ倒す。
 * problem: 'no-folder'（状態フォルダの環境変数が未設定）/
 *          'not-found'（印ファイルが見つからない。ID の誤りか未作成）/
 *          'bad-stamp'（印の中身が解釈できない）
 * の時だけ1行出す。'read-error'（一時的な読み取りエラー）と null は
 * 従来どおり出さない。再通知は古さの異常行と同じく WATCH_REALERT_HOURS
 * あけるが、判定は理由文の設定印を含む行だけで行う。
 */
export function watchConfigRows(rows0, problem, now = Date.now(), cfg = {}) {
  const ra = Number.isFinite(cfg.realertHours) ? cfg.realertHours : WATCH_REALERT_HOURS;
  const why = {
    'no-folder': '変動検知の印の読み手の設定が不足している（状態フォルダの環境変数 SUPPLIER_WATCH_STATE_FOLDER_ID が未設定）。印を読めないため、変動検知の止まりに気付けない。次の一手：orders を回すワークフローの env とリポジトリ Variables を確認',
    'not-found': '変動検知の印の読み手の設定が不足している（印ファイルが見つからない。ファイル ID の誤りか、印がまだ作られていない）。印を読めないため、変動検知の止まりに気付けない。次の一手：印ファイルの ID と書き手の状態を確認',
    'bad-stamp': '変動検知の印の中身が解釈できない（印の読み手の設定または書き手の出力形式の不一致の可能性）。印を読めないため、変動検知の止まりに気付けない。次の一手：印ファイルの中身と書き手の出力を確認',
  }[problem];
  if (!why) return [];
  const lastA = (rows0 || []).filter(r => r[1] === '変動検知' && r[2] === '異常' && String(r[6] || '').includes(WATCH_CONFIG_MARKER)).pop();
  const ah = lastA ? hoursAgo(lastA[0], now) : null;
  if (ah !== null && ah < ra) return [];
  return [[jst(now), '変動検知', '異常', '', '', '', why]];
}

const httpStatus = e => Number(e?.code ?? e?.response?.status ?? e?.status) || 0;

/** Drive の状態フォルダから印を読み、結果と「読めなかった理由の分類」を返す。
 * 戻り: {stamp, problem}。problem は null（読めた）/
 * 'no-folder'（フォルダの環境変数が未設定）/'not-found'（印が無い・ID 誤り）/
 * 'bad-stamp'（中身が解釈できない）/'read-error'（一時的な読み取りエラー）。
 * 印ファイルは ID で特定する（設定は WATCH_STAMP_IDS）。
 * ID が無い時だけ名前検索し、更新時刻が最新の1件を読む。 */
export async function fetchWatchStampStatus(source = 'local-vm') {
  const folder = process.env.SUPPLIER_WATCH_STATE_FOLDER_ID || process.env.SUPPLIER_FULL_STATE_FOLDER_ID;
  if (!folder) return { stamp: null, problem: 'no-folder' };
  const name = source === 'github-actions' ? WATCH_STAMP_GITHUB : WATCH_STAMP_LOCAL;
  const fid = WATCH_STAMP_IDS[source] || WATCH_STAMP_IDS['local-vm'];
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
  const drive = google.drive({ version: 'v3', auth });
  let id = fid;
  if (!id) {
    let files;
    try {
      const r = await drive.files.list({ q: `name = '${name}' and '${folder}' in parents and trashed = false`, fields: 'files(id,name,modifiedTime)', spaces: 'drive' });
      files = r.data.files || [];
    } catch { return { stamp: null, problem: 'read-error' }; }
    const f = pickStampFile(files);
    if (!f) return { stamp: null, problem: 'not-found' };
    id = f.id;
  }
  let res;
  try {
    res = await drive.files.get({ fileId: id, alt: 'media' }, { responseType: 'text' });
  } catch (e) {
    return { stamp: null, problem: httpStatus(e) === 404 ? 'not-found' : 'read-error' };
  }
  const stamp = parseStamp(typeof res.data === 'string' ? res.data : JSON.stringify(res.data));
  return stamp ? { stamp, problem: null } : { stamp: null, problem: 'bad-stamp' };
}

/** Drive の状態フォルダから印を読む。読めなければ null（互換用の薄い包み）。 */
export async function fetchWatchStamp(source = 'local-vm') {
  try {
    return (await fetchWatchStampStatus(source)).stamp;
  } catch { return null; }
}

/** orders.mjs の main から呼ぶ入口。失敗しても注文の確認は止めない。
 * 印が読めたら古さの判定、設定不足なら設定の異常行、一時エラーなら無行。 */
export async function checkSupplierWatch(rows0, now = Date.now()) {
  try {
    // 既定は github-actions（2026-12-21 移行完了）。local-vm 印は移行で凍結しており、
    // 既定が local-vm のままだと env 設定漏れのたびに「止まっている」誤報が続く
    // （2026-12-22〜27 に最終成功 12/21 08:53 の異常メールが繰り返し出た実例）。
    const { stamp, problem } = await fetchWatchStampStatus(process.env.SUPPLIER_WATCH_SOURCE || 'github-actions');
    if (stamp) return watchAliveRows(rows0, stamp, now);
    return watchConfigRows(rows0, problem, now);
  } catch { return []; }
}
