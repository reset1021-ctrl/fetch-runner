# fetch-runner

取りに行く手順だけを置く場所です。取れたデータと鍵はここに置きません。

形は、よくある標準の組み合わせです：GitHub Actions の定期実行 → サービスアカウントで Googleシートへ書く。

- `runner.mjs shopify`：`shops.json` の店の全商品リストを取り、シート「取得_Shopify」を書き換える（毎日1回）
- `runner.mjs buyma`：シート「取得_BUYMA対象」の品番を BUYMA で調べ、「BUYMA最安（取り直し）」へ足す（1時間ごと）
- `sheets.mjs`：シートへの読み書き（公式の googleapis）
- `shoptest.mjs`：仕入れ先の取得テスト（手で動かす）

認証：Google の Workload Identity 連携（鍵ファイルなし）。シートはサービスアカウント fetch-runner@ento-fetch.iam.gserviceaccount.com に編集者として共有してある。
