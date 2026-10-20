# app.js 自動重 pin

從 repo 根目錄執行：

```sh
git merge origin/main
# 先解完 app/index/pin 的真正內容衝突；本工具不選 ours/theirs。
node --max-old-space-size=2048 scripts/resolve-app-pin.mjs
node --max-old-space-size=2048 scripts/resolve-app-pin.mjs --check
```

也可傳入 `[repo]` 路徑（與 `--check` 順序可交換）。這是 merge 後明確執行的離線工具，不安裝 git hook、不自動 commit/stage、不修改 app.js。

- SHA256 完全沿用 `scripts/lib/g95-app-pin.mjs`：只把 CRLF 正規化 LF，沒有語意遮罩。
- 更新 `G95_APP_SHA256` 與 `ops/ro-stack/dashboard/index.html` 唯一 app.js src 的 `v=g211-app-<完整 SHA256>`。同內容不寫檔、不改 mtime。
- `--check` 不寫檔；一致 exit 0，不一致輸出 `STALE_APP_PIN` 並 exit 1。
- 缺檔、重複／缺少 pin 或 app src、殘留 merge marker、未知選項一律失敗，不選邊、不繼續部分更新。
- 必須先完成 app.js 的人審；本工具只更新衍生值，不代表產品語意授權。

測試（可用 `TEST_TMPDIR` 指定暫存）：

```sh
node --max-old-space-size=2048 --test scripts/test-resolve-app-pin.mjs
node --max-old-space-size=2048 scripts/test-resolve-app-pin-mutations.mjs
```

一般測試已納入 `test:g211-notify`。變異獨立執行，每個子程序有記憶體上限與逾時。

## 原廠對照

roBrowser [tools/build/worker.js](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/tools/build/worker.js) 以 RequireJS optimize 產生 bundle，loader 用 Date.now cache bust；[script.js](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/tools/build/script.js) 提供 bundle 下載。rAthena [MSBuild workflow](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/.github/workflows/build_servers_msbuild.yml) 不涉及 Web 原始碼 pin。

本專案直接發佈 app.js 且 G95 測試以精確原始碼 SHA 檢查來源；直接改用 bundle／Date.now 會破壞既有合約與冪等。因此照原廠「離線產生快取識別」的分層，唯一必要適配是沿用現有精確 SHA，同步兩個衍生 pin；不重做 bundler、不改遊戲通訊。N=1000 時新增遊戲 SQL／頻率／流量均為 0（INFERENCE；工具不在 runtime）。
