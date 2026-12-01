# fetch-runner

取りに行く手順だけを置く場所です。取れたデータと鍵はここに置きません。

- `runner.mjs`：受け取り口（Apps Script）から仕事をもらい、店ごとに間をあけて取りに行き、結果を受け取り口へ返す
- `.github/workflows/fetch.yml`：1時間ごとに起きて最大50分動く

受け取り口の場所と鍵は、リポジトリの Secrets に入れます。

- `GAS_URL` と `RUNNER_TOKEN`（受け取り口が1つのとき）
- または `RECEIVERS`（複数のとき。Step 2 を載せるときに使う）
