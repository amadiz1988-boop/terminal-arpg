# 雲端窗共同規則（氣象、劇情以外的工作單用）

- 全程繁體中文，回報簡短。先讀 `AGENTS.md`。
- 工作單在分支 `docs/G8L-211-weather-briefs`，產品程式從**最新 `origin/main`** 另開分支。讀工作單：`git fetch origin docs/G8L-211-weather-briefs && git show FETCH_HEAD:docs/cloud/<檔名>`。
- 只開 PR。不合併、不部署、不 force push、不直接推 `main`。
- 這是公開 repo：不放私有素材、劇情、玩家帳號或角色資料、金鑰、正式機位置。
- 最小改動；不順手重構；不改玩家看得到的行為，除非工作單明寫。
- 不新增輪詢、不放寬守門測試。測試過期才改測試，並附「故意改壞會紅」的證明。
- 缺私有素材、資料庫、Windows、顯示卡或 Native 原始碼而跑不了的測試：列出名稱與原因，寫「未驗證」，不可跳過或刪掉。
- 先在 `origin/main` 跑一次同樣的測試當底，再比自己改後的結果；本來就紅的不算你的，但要列出。
- 產生檔（`scripts/dashboard-static-files.json`、`tests/ops/dashboard-file-inventory.json`、打包檔、流程登記）一律用專案的產生腳本重產；和 `main` 衝突時也是重產，不手動合併。
- 正在被別人改、不要碰：`odin-glass*`、`odin-sea*`、水窪與淡水、天空與雲、氣象接舞台、彩虹橋頁、NPC 語音、`opening-preload.mjs` 的內容。
- 提交訊息結尾加 `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`。
- 完成回報：PR 編號、完整 head、改前改後測試結果、沒做的事與風險、下一張工作單能不能開始。
