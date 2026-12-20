# daily-chain（リポジトリ配置時の説明）

BUYMA 日次チェーンを GitHub Actions で回すための一式。リポジトリ
`reset1021-ctrl/fetch-runner` の直下に `daily-chain/` として置く。

**正本はこのリポジトリ**（2026-12-19 Claudeとの合意）。VM 側の写しは
リポジトリから取る側で、直す時はここを直す。

## 置く物

| ファイル | 役割 |
|---|---|
| `daily-chain.mjs` | 本体。6段を順に実行し、段の失敗で止め、最後に日報（注文一覧ブック「日次チェーン」タブ）へ1段1行を書く。例外は最後の reaction だけ：前段が失敗しても実行するが、全体の結果は失敗のまま。1〜4段目が成功していない日の写しには「一覧が古い」印が付き増えた分の計算から外れ、試し運転（CHAIN_APPLY でない）の日は写しを残さない |
| `gws-shim.mjs` | `hatch_gws_cli` 互換シム。5段は既定でこのシムを相対パスで呼ぶ（環境変数 `HATCH_GWS_CLI` で差し替え可能）。5段のシート読み書き（values get/update/append/clear の4操作）を googleapis＋サービスアカウントで受ける |
| `state-sync.mjs` | 状態（latest／history／send-verify台帳）の Drive 同期。`download`／`upload`／`plan` |
| `count-diff/compare.mjs` ほか4本 | チェーンの段1〜4（正本） |
| `send-verify/send_verify.py` | チェーンの段5（正本） |

## 前提

- 認証は既存ワークフローと同じ Workload Identity 連携（鍵なし）。
  サービスアカウントは材料表・送信済み・APIログ・注文一覧の各ブックへ
  既に読み書きできている（ichihon.yml の実績）。
- repo の Variables に `DAILY_CHAIN_STATE_FOLDER_ID`（状態用 Drive フォルダID）を登録する。
- 日報のタブが無ければ本体が作る（見出し：日時／段／結果／件数／備考）。

## 実行モード

- `CHAIN_APPLY=1`：本番（rebuild/realign がシートへ書く）。
  それ以外はドライラン（シートへ書かない）。
- `REPORT_DRY_RUN=1`：日報をシートでなく `./chain-report-rows.jsonl` へ出す（ローカル確認用）。
- 段の差し替え（テスト用）：`CMD_COMPARE` 等の環境変数にコマンドを入れると、その段だけ差し替わる。
