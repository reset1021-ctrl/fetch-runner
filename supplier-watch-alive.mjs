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
import { google } from 'googleapis';

export const WATCH_STALE_MIN = Number(process.env.SUPPLIER_WATCH_STALE_MIN || 30);
export const WATCH_REALERT_HOURS = Number(process.env.SUPPLIER_WATCH_REALERT_HOURS || 6);
export const WATCH_STAMP_LOCAL = 'supplier-watch__alive-local.json';
export const WATCH_STAMP_GITHUB = 'supplier-watch__alive-github.json';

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
export function watchAliveRows(rows0, stamp, now = Date.now(), cfg = {}) {
  const staleMin = Number.isFinite(cfg.staleMin) ? cfg.staleMin : WATCH_STALE_MIN;
  const ra = Number.isFinite(cfg.realertHours) ? cfg.realertHours : WATCH_REALERT_HOURS;
  const v = watchVerdict(stamp, now, staleMin);
  if (!v.stale) return [];
  const lastA = (rows0 || []).filter(r => r[1] === '変動検知' && r[2] === '異常').pop();
  const ah = lastA ? hoursAgo(lastA[0], now) : null;
  if (ah !== null && ah < ra) return [];
  const why = v.why + '。印の同期が止まっている場合も同じ見え方になるため、次の一手：変動検知の実プロセスと印の最終更新を確認';
  return [[jst(now), '変動検知', '異常', '', '', '', why]];
}

/** Drive の状態フォルダから印を読む。読めなければ null（行は出さない）。 */
export async function fetchWatchStamp(source = 'local-vm') {
  const folder = process.env.SUPPLIER_WATCH_STATE_FOLDER_ID || process.env.SUPPLIER_FULL_STATE_FOLDER_ID;
  if (!folder) return null;
  const name = source === 'github-actions' ? WATCH_STAMP_GITHUB : WATCH_STAMP_LOCAL;
  try {
    const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
    const drive = google.drive({ version: 'v3', auth });
    const r = await drive.files.list({ q: `name = '${name}' and '${folder}' in parents and trashed = false`, fields: 'files(id,name)', spaces: 'drive' });
    const f = (r.data.files || [])[0];
    if (!f) return null;
    const res = await drive.files.get({ fileId: f.id, alt: 'media' }, { responseType: 'text' });
    return parseStamp(typeof res.data === 'string' ? res.data : JSON.stringify(res.data));
  } catch { return null; }
}

/** orders.mjs の main から呼ぶ入口。失敗しても注文の確認は止めない。 */
export async function checkSupplierWatch(rows0, now = Date.now()) {
  try {
    const stamp = await fetchWatchStamp(process.env.SUPPLIER_WATCH_SOURCE || 'local-vm');
    return watchAliveRows(rows0, stamp, now);
  } catch { return []; }
}
