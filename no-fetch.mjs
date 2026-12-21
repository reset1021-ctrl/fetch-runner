// 試し実行では外へ取りに行かないスイッチ（2026-12-21 再発防止・Claude指示）
//
// 環境変数 PRESENCE_NO_FETCH=1 の間は、BUYMA・仕入れ先への取得を一切行わない。
// 背景：集計の試し実行で、コピー側のフォルダから実際の BUYMA 取得が約2分走り、
// 並行する確かめ直しと合わせて毎秒1件の上限を超えた恐れがあった
// （経緯: buyma-listing-5000/rival3plus-early-line-2026-12-21.md の3(c)）。
//
// 決まり：試し実行（テスト・集計の試し実行・動作確認）では必ずこのスイッチを入れる。
// 取得部品は外へ出ずに「取得なし（試し）」の印（st: 'nofetch'）を返し、
// 呼び出し側はその件数を「取得なし（試し）」として記録・集計に出す。
// 既定（スイッチ未設定）の本番の動きは一切変えない。
export const NO_FETCH = process.env.PRESENCE_NO_FETCH === '1';

let blocked = 0;
// このプロセスで止めた取得の回数（集計・記録に出すための数）
export const noFetchCount = () => blocked;
// 「取得なし（試し）」の印。{st, body} 形の取得部品の戻りに合わせた形
export const noFetchResult = () => ({ st: 'nofetch', body: '', nofetch: true });

// {st, body} 形の取得関数を包む。スイッチが入っていれば外へ出ずに印を返す。
// スイッチが入っていなければ元の関数をそのまま返す（本番の動きは不変）。
export function guardGet(getFn) {
  if (!NO_FETCH) return getFn;
  return async () => { blocked++; return noFetchResult(); };
}

// 生の fetch を使う入口向け。スイッチが入っていれば取得なしの例外を投げる
// （呼び出し側の catch で「取れなかった」扱いになる。投げた回数も数える）。
export class NoFetchError extends Error {
  constructor(url) {
    super('取得なし（試し）: PRESENCE_NO_FETCH=1 のため外へ取りに行かない');
    this.name = 'NoFetchError';
    this.nofetch = true;
    this.url = String(url || '');
  }
}
export async function guardedFetch(url, opts) {
  if (NO_FETCH) { blocked++; throw new NoFetchError(url); }
  return fetch(url, opts);
}
