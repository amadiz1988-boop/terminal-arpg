# Dashboard classic script／CSS 內容版本

`index.html` 的本機 classic `<script src>` 與 stylesheet `<link href>` 使用實際檔案 bytes 的 SHA256 前 16 hex 作為 `?v=`。同內容永遠同版本，不看時間、git commit 或檔案 mtime。

```sh
# 修改 classic JS／CSS 後，產生並提交 index.html；不用手改 token。
node scripts/gen-dashboard-asset-versions.mjs --write
# 預設／--check 只檢查，過期或缺檔 exit 1，絕不偷偷修檔。
node scripts/gen-dashboard-asset-versions.mjs --check
node --max-old-space-size=512 --test --test-timeout=30000 scripts/test-dashboard-asset-versions.mjs
```

`check-dashboard-syntax.mjs`（既有 notify 前置）一併執行唯讀版本檢查，因此漏產生 index 會使完整 notify 失敗。新測試加入 notify 的精確清單依中控裁定另行整合；不放寬既有測試。

產生器只改 URL 的版本值，保留載入順序、defer、fetchpriority、其他 query 與 fragment。每次執行每個資源只讀取／計算一次，缺檔時不寫出部分 index。`.gitattributes` 固定相關 JS／CSS／index 為 LF，跨平台 checkout 可重現相同 bytes。

## 範圍

依 2026-10-23 cachebust 派工裁定，ES module（含 `type="module"` 的 `.js`）URL 完全不改。它們的共用模組實例／import 版本契約另列後續工作；不可只改 index 的模組 URL 使同一模組變成兩個實例。app.js 本身沒有修改，不需要重 pin。

## 原廠與既有工具

- [roBrowser api.js:223–227](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/api.js#L223-L227) 說明 version 避免載入舊快取；[270–296](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/api.js#L270-L296) 將版本放入 query（iframe 另用 random，不是內容 hash）。本案沿用 URL 版本，不新增 reload／輪詢。
- [維護版 roBrowserLegacy vite.config.js:85–94](https://github.com/MrAntares/roBrowserLegacy/blob/cf2b573f9afd83c70db26f5418f990b7c300f2e6/vite.config.js#L85-L94) 使用標準 Vite/Rollup HTML 建置；[Vite](https://vite.dev/guide/build.html) 產生 hashed assets。本 repo 是既有 classic/global scripts，不引進重新打包流程。
- 雜湊沿用本 repo `scripts/lib/ro-showcase-versioning.mjs` 的 Node crypto／16 hex query 慣例，但不使用 buildEpoch，因為未改內容必須維持版本。
- 產物流程沿用 `gen-reason-text.mjs` 的 `--write`／唯讀 `--check`。無新依賴，無自製 hash 或測試框架。

## 單項部署／可驗來源

**不在部署時或正式機產生版本。** 先在來源 worktree 產生並提交 index，dry-run 前核對完整來源／候選樹：

```sh
node scripts/gen-dashboard-asset-versions.mjs --check
# 可用於有完整資源的候選 dashboard 目錄（不適用只有差異檔的部署資料夾）
node scripts/gen-dashboard-asset-versions.mjs --check --dashboard-dir <complete-dashboard-dir>
```

deploy-211 不帶入版本也不改寫 HTML，它直接複製已封版的 candidate，並在 `record.json` 記錄 source commit、candidate SHA256，swap 核對 target SHA256，最後比對 served bytes。應沿用該三方 hash 證據；本 PR 沒有修改部署工具或正式機檔案。

此 PR 只改 index 引用；若此次部署的 JS／CSS bytes 已與來源相同，只需交付 index。若不同，需先依單項部署原則核對來源並連同對應資源交付，不得為了湊 hash 用 main 整檔覆蓋正式機專有差異。HTML 現行 no-store、code 現行 300 秒政策不變。

## 負擔

N=1000：新增 SQL 0、計時器 0、推送事件 0、遊戲熱路徑 bytes/CPU 0。INFERENCE：每次進場請求數不增加，只有內容改變的資源 URL 失效；本次首次切換會冷載入變更 token 的資源。已開啟頁面不強制刷新，於下次載入取得新版。
