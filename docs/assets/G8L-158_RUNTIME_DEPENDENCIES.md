# G8L-158 方案 B：執行期暫留素材

使用者已決定方案 B。下列 18 筆保留原路徑與原 bytes，manifest 標記 deployment_status=runtime-pending、followup_task=G8L-161；該任務負責後續替換。其餘 211 筆已 git mv 至 private-assets/local-ingest/，供私有 Git 保存，永不部署。

作業限定既有 W：C:/Users/Administrator/.codex/worktrees/G8L-158-asset-ingest，分支 feat/G8L-158-local-asset-ingest。開工前已 fetch 並一般 merge origin/main，merge SHA c2244deb573cc521edfe1f83b7f2c311fa86bbb0。原 runtime 停止線由使用者方案 B 解決。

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


## 驗證與後續

- npm test：8 個檔案，133/133 通過；其中 local-ingest-exclusion.test.ts 為 19/19。
- structure-budget：10/10 通過；pretest agentsLines=400、violations=0。
- git lfs fsck：OK。229/229 payload hash、size、storage 與 manifest 相符，208 LFS、21 Git。
- 18/18 Dashboard 程式／app manifest 引用可解析，原檔 hash 保持一致。此為來源碼檢查，沒有 Browser／Production 驗收。
- 3 份移動後的 pet manifest 更新 28 個相對路徑，28/28 可解析。ingest_sha256 留存搬移前 committed blob hash，source_sha256 留存更早來源 hash；兩者已有前次來源路徑轉換，不能混為同一 hash。
- 跨 process 與 write 前的既有驗證不變，詳見 [部署排除清單](G8L-158_DEPLOY_EXCLUSION.md)。
- 額外 UI theme private asset release 離線回歸：5/5 通過。
- 額外 test-web-full-manifest.mjs 未進入測試，其 pwsh 前置工具不在目前 PATH。本次不安装或改寫該既有測試；npm 與新增隔離測試均完成。

PR #15 保持未合併。本次沒有部署、推 main、改 config.toml、新增／移除 worktree，未操作主專案資料夾。授權狀態保留 unverified。G8L-161 接手時先核對這 18 筆 URL 與產品素材替換方案。

額外 Native promotion 離線回歸已通過前 47 項，其後在未修改的 test-native-start-adapter.mjs:102 停止：測試預期污染 PSModulePath 後 Get-FileHash 不可用（exit 7），本機實測為可用（exit 0）。這是既有環境重現前提不成立，未改測試或 launcher；本輪不將該完整套件標成 PASS。
