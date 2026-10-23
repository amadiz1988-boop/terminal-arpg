# Dashboard classic script／CSS／ES module 內容版本

`index.html` 的本機 classic `<script src>` 與 stylesheet `<link href>` 使用實際檔案 bytes 的 SHA256 前 16 hex 作為 `?v=`。同內容永遠同版本，不看時間、git commit 或檔案 mtime。

雜湊的對象是 `serveFile` 實際送出的那份檔案。`production-item-drop-files.mjs` 把少數 URL（目前只有 `/rainbow-item-search.js`）映射到 `archive/G8L-236-production-payload` 的凍結檔；產生器沿用同一張對照表取那些 bytes，不另列清單。沒有映射的 URL 仍對 dashboard 目錄取 hash。`--dashboard-dir` 給的目錄必須是 repo 根底下的 `ops/ro-stack/dashboard`（映射檔用 repo 根解析）；孤立的 dashboard 副本沒有 archive，映射檔會缺檔失敗，這是故意的。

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

2026-10-23 ES module 後續工作擴充同一產生器／檢查，涵蓋 dashboard 下所有 HTML 的本機 module entry（含 `.js`）、classic script 的動態 import、inline import、static import／export-from。TypeScript AST 只解析 literal URL；非 literal dynamic import、缺檔、既有未受管理 import map 均 fail closed，不靜默漏掉版本。

每頁在任何 script 之前生成一個原生 import map，將該頁可達模組的無版本與歷史 query specifier 映射到該檔內容 SHA256 前 16 hex URL。**import map 不作用於 script src**，所以 HTML module src 也同步生成相同內容 URL。module 檔與 app.js bytes 不改，不需重 pin；原始碼中的舊 token 只是可解析的歷史別名，不再是實際載入版本的權威。

leaf 變更只更新 map 裡的目標；parent 的內容與 URL 不用變，新頁載入時由最新 map 解析 parent 裡的 import。循環相依按 pathname visited 終止；同一次產生每檔只 read/hash/parse 一次，整批來源／相依都驗完才寫 HTML，check 全程唯讀。保留其他 query 與 fragment（不同的非 v 參數仍保有其 URL 語意）。

既有 `script-src 'self'` 不允許 inline map，`static-content.mjs` 為生成 map 的精確 text 加 CSP SHA256 hash-source；不加 unsafe-inline，也不授權任意 inline JS。這是 Node import 變更，部署時須由中控安排 Dashboard 重啟。驗證命令：`npm run test:dashboard-asset-versions`。新增測試由 npm test 的 pretest 執行，不動既有 notify 凍結清單；工作者不跑完整 notify。

## 原廠與既有工具

- [roBrowser api.js:223–227](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/api.js#L223-L227) 說明 version 避免載入舊快取；[270–296](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/api.js#L270-L296) 將版本放入 query（iframe 另用 random，不是內容 hash）。本案沿用 URL 版本，不新增 reload／輪詢。
- [維護版 roBrowserLegacy vite.config.js:85–94](https://github.com/MrAntares/roBrowserLegacy/blob/cf2b573f9afd83c70db26f5418f990b7c300f2e6/vite.config.js#L85-L94) 使用標準 Vite/Rollup HTML 建置；[Vite](https://vite.dev/guide/build.html) 產生 hashed assets。本 repo 是既有 classic/global scripts，不引進重新打包流程。
- 雜湊沿用本 repo `scripts/lib/ro-showcase-versioning.mjs` 的 Node crypto／16 hex query 慣例，但不使用 buildEpoch，因為未改內容必須維持版本。
- 產物流程沿用 `gen-reason-text.mjs` 的 `--write`／唯讀 `--check`。無新依賴；使用既有 TypeScript、Node crypto／node:test，無自製 lexer／hash／測試框架。
- [MDN import map](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap)：原生集中 specifier 解析，解決 queryless／舊 token／循環的單例一致性，不發明 runtime loader。[webpack contenthash](https://webpack.js.org/guides/caching/) 的集中 runtime 引用與內容定位是同類方向。
- rAthena `src/web/web.cpp:479–498`（本次親查 Native `41a000578`，亦查官方 `d4b8e7b8`）只註冊設定／徽章等 POST，沒有瀏覽器 ESM 建置；官方客戶端 PACKETVER 是封包版本，不是內容版本。PE 為 Native AI，也不適用 ESM 交付。roBrowserLegacy 的整套 Vite bundling 無法直接接上本 repo classic/global scripts 與停用的 legacy build，因此保留原廠 URL 版本方向，採 HTML 標準 import map 作本題要求的集中內容索引，而不是自創通訊協定。

## 單項部署／可驗來源

**不在部署時或正式機產生版本。** 先在來源 worktree 產生並提交 index，dry-run 前核對完整來源／候選樹：

```sh
node scripts/gen-dashboard-asset-versions.mjs --check
# 可用於有完整資源的候選 dashboard 目錄（不適用只有差異檔的部署資料夾）
node scripts/gen-dashboard-asset-versions.mjs --check --dashboard-dir <complete-dashboard-dir>
```

deploy-211 不帶入版本也不改寫 HTML，它直接複製已封版的 candidate，並在 `record.json` 記錄 source commit、candidate SHA256，swap 核對 target SHA256，最後比對 served bytes。應沿用該三方 hash 證據；本 PR 沒有修改部署工具或正式機檔案。

交付生成的所有 HTML 與本項 `static-content.mjs`（Node 端 CSP 接線）；若 JS／CSS bytes 與來源不同，需先依單項部署原則核對來源並連同對應資源交付，不得為了湊 hash 用 main 整檔覆蓋正式機專有差異。HTML 現行 no-store、code 現行 300 秒政策不變。候選必須包含完整相依與生成 HTML，一起交付／還原。已開啟頁面不熱換 map 或強制刷新。

## 負擔

N=1000：新增 SQL 0、計時器 0、推送事件 0、遊戲熱路徑 bytes/CPU 0。主頁 inline map 約 5.8KB；每次 HTML 回應多做一次此 map 的 SHA256 以授權 CSP（不隨每秒狀態推送執行）。INFERENCE：1000 次主頁載入額外約 5.8MB HTML 與約 5.8MB hash input，無額外 HTTP 請求；只有內容改變的資源 URL 失效。首次切換會冷載入變更 token 的資源，已開啟頁面於下次載入取得新版。
