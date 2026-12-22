# kyogo ドライラン結果（2026-12-23 06:58 JST ごろ実施）

BUYMAには一切触っていない。検証は2段：

## 1. ローカルテストサーバーでの全機能検証（node dryrun.mjs --shards 5 --count 25）

ローカルにテスト用HTTPサーバーを立て、価格と /item/ リンクを含む検索結果風ページを返す。
入力25件のうち中央の1件（STOP403）だけ403を返す設定。

結果：**PASS（全7項目合格）**

- シャード数：5（並行プロセス、GitHub Actions の matrix と同じ分割方式）
- 処理件数：14件で全シャード停止（入力25件中の14件。残り11件は未処理のまま＝停止が効いた証拠）
- 重複なし：処理された14件は全て distinct（各品番は1シャードだけが処理）
- 停止動作：403を受けたシャード（local-2）が即停止し証跡ファイル
  `evidence-http-403-local-2-*.json`（ステータス・ヘッダー・本文先頭入り）を作成、
  停止マーカーを設置。他の4シャードもマーカーを見て停止（全シャード終了コード2）
- 抽出の正確さ：SKU-DRY-001 で最安=10,137円・他店数=3 が期待値どおり抽出できた
- 統合：merge.mjs が results-*.csv を統合し merged.csv 14行を生成

## 2. example.com への実HTTPスモークテスト

`node fetch.mjs --url-template 'https://example.com/?q={sku}'`、1シャード・3件。
結果：3件とも status=200 で正常終了（example.com には価格・商品リンクが無いため
最安は空欄・他店数0。これは期待どおり）。

## 構文確認

- fetch.mjs / merge.mjs / dryrun.mjs：`node --check` 合格
- .github/workflows/kyogo.yml：YAML パース合格

## 実走について

このタスクでは BUYMA への実走は行っていない。実走は GitHub Actions の
`kyogo` ワークフローを手動起動する形（入力CSVをリポジトリに置き、
shard_count / interval_ms / url_template を指定）。
