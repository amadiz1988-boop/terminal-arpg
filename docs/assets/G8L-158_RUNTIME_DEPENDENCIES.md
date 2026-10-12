# G8L-158 私有隔離續作：runtime 停止線報告

使用者要求：runtime 實際依賴本批素材時，先列出引用並停下，保留遊戲行為。經 W 內程式與清單核對，已確認直接引用，故未移動 229 筆素材，也未修改 .gitattributes、素材 manifest、部署 guard 或 runtime 程式。

作業 worktree：C:/Users/Administrator/.codex/worktrees/G8L-158-asset-ingest。分支：feat/G8L-158-local-asset-ingest。一般 merge origin/main 已完成，SHA 7f0a9b516f5b11da7aacf3e961d81e284e90b314；無 rebase／force push。

## 引用清單

下表是本批素材與 runtime 程式／Web app manifest 的精確 URL 交集。引用證據來自來源碼，未進行正式 Browser／Production 驗收。

| 素材路徑 | 引用位置 |
| --- | --- |
| ops/ro-stack/dashboard/app-icon/apple-touch-icon.png | ops/ro-stack/dashboard/index.html:12 |
| ops/ro-stack/dashboard/app-icon/icon-192.png | ops/ro-stack/dashboard/app-icon/manifest.json:11 |
| ops/ro-stack/dashboard/app-icon/icon-512.png | ops/ro-stack/dashboard/app-icon/manifest.json:17 |
| ops/ro-stack/dashboard/app-icon/manifest.json | ops/ro-stack/dashboard/index.html:13 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/happy.webp | ops/ro-stack/dashboard/pet-sprite-source.js:83 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/idle.webp | ops/ro-stack/dashboard/pet-sprite-source.js:81 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/pant.webp | ops/ro-stack/dashboard/pet-sprite-source.js:85 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/run.webp | ops/ro-stack/dashboard/pet-sprite-source.js:84 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/sleep.webp | ops/ro-stack/dashboard/pet-sprite-source.js:86 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/walk.webp | ops/ro-stack/dashboard/pet-sprite-source.js:82 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/happy.webp | ops/ro-stack/dashboard/pet-showcase.js:6; ops/ro-stack/dashboard/pet-sprite-source.js:15; ops/ro-stack/dashboard/styles.css:1798 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/idle.grok-preview.webp | ops/ro-stack/dashboard/pet-sprite-source.js:76 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/idle.webp | ops/ro-stack/dashboard/pet-showcase.js:5; ops/ro-stack/dashboard/pet-sprite-source.js:13; ops/ro-stack/dashboard/styles.css:1752 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/shadow.png | ops/ro-stack/dashboard/styles.css:1687 |
| ops/ro-stack/dashboard/assets/pets/bulbasaur/walk.webp | ops/ro-stack/dashboard/pet-sprite-source.js:14; ops/ro-stack/dashboard/styles.css:1761 |
| ops/ro-stack/dashboard/assets/pets/terasoid/happy.webp | ops/ro-stack/dashboard/pet-sprite-source.js:29 |
| ops/ro-stack/dashboard/assets/pets/terasoid/idle.webp | ops/ro-stack/dashboard/pet-sprite-source.js:24; ops/ro-stack/dashboard/pet-sprite-source.js:27; ops/ro-stack/dashboard/pet-sprite-source.js:28 |
| ops/ro-stack/dashboard/assets/pets/terasoid/walk.webp | ops/ro-stack/dashboard/pet-sprite-source.js:25; ops/ro-stack/dashboard/pet-sprite-source.js:26 |

## 載入與影響

- Dashboard index.html 第 12、13 行直接請求 apple-touch-icon 與 app-icon/manifest.json，該 manifest 第 11、17 行再請求 192／512 圖示。
- styles.css 第 1687、1752、1761、1798 行以背景圖片直接載入本批 bulbasaur shadow／idle／walk／happy；pet-showcase.js 第 5、6、48 行亦以這些圖片顯示寵物。
- app.js 第 72 行載入 pet-sprite-source.js；該模組第 5 行預設 grok-v1，第 81～86 行列六個本批動畫，第 24～29 行列三個 terasoid 動畫。這些是已載入 runtime 模組中的解析來源；本輪沒有觀測實際玩家動畫 request，不將配置引用誇大為 live PASS。
- dashboard.mjs 第 287 行將 webRoot 固定為 dashboard，第 10640～10651 行把 /assets/ 和 /app-icon/ 請求解析到該處並 readFile。移出素材後，原 URL 無檔案可讀，除非另有經核准的獨立 runtime 供應。
- web-runtime-source-policy.mjs 第 8～10 行還明列三個 app 圖示為 Dashboard source；這批素材尚未完成「永不部署」隔離。

## 驗證結果

- npm test：7 個檔案、114/114 通過，exit 0。
- npm run test:structure-budget：10/10 通過，exit 0；pretest agentsLines=400、violations=0。
- git lfs fsck：OK，exit 0。
- 229/229 committed Git blob／LFS pointer＋LFS payload hash、大小與 storage 符合 manifest；Git 21、LFS 208。
- 工作目錄 raw bytes 228/229 相符。g8land-logo.svg 被 checkout 轉為 CRLF，多 2 bytes；Git blob 3581 bytes 與 manifest SHA 相同，工作檔 3583 bytes。僅 CRLF／LF 差異，未修改該檔案。
- 新增報告與 commit message 以 UTF-8 無 BOM、LF 寫入。開始日誌首次中文轉碼失敗的紀錄保留，另以 ff51994b 追加 UTF-8 更正。
- 部署排除測試未建立／未執行：已依 runtime 停止線停止搬移，不能宣稱隔離完成。

## 待使用者決定

這份 PR 尚未完成私有隔離。先決定已引用素材的 runtime 供應：例如核准另一條正式素材發行來源，保留既有 URL，再把這批未確認來源副本全部移到 private-assets/local-ingest/。在供應方案核定前，不以空圖、替代圖片、改 UI 或刪 runtime 引用來通過隔離；未自動裁定授權，也未新增檔案副本。

PR #15 保持未合併，未部署、未推 main、未改 config.toml，W 與原本 4 個 untracked LFS hook helper 保留。下一步為核對引用清單及 runtime 供應決策，再續作素材搬移與部署排除。
