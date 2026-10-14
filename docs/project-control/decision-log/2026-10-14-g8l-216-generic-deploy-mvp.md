# G8L-216 通用單一項目部署 MVP 條款異動（2026-10-14）

來源：使用者 23:06 裁定（G8L-216 MVP 任務）。新條文見 AGENTS.md「分支數量」「部署與容量」、`agents-pc-dispatch.md` GitHub First Production 硬規則與 `single-item-deploy-v1.md`。以下為被取代原文。

## AGENTS.md 分支數量

- 同時進行中的分支最多 5 條。超過時，要先完成或封存舊的，才能開新的。

## AGENTS.md 部署與容量

GitHub First Production 硬規則（2026-10-14 G8L-216 改版）：正式部署一次只上一個項目，內容取自 GitHub canonical 來源的該次提交，不夾帶 main 其他變更，不翻查歷史或與前一輪紀錄比對；部署前先跑本項目影響範圍的相依檢查，需要連動即 BLOCK。保護只保留三項：只在寫入玩家資料時備份、保留被改檔案前一版供一鍵回滾、玩家資料寫入前必先有備份；不再要求 exact SHA pin、owner lease、fence／drift 比對與 release identity 重新認證。部署後只驗變更區塊與 TEST_PLAYER login／AFK 冒煙。Agent 不得以檔案工具或指令讀取正式機目錄，唯讀也不行；正式機的讀寫只經部署工具在授權下執行。
過渡：PR #76 合併前，正式部署沿用舊流程與舊規則；Native 原始碼、`npc/**`、`private-assets/**` 合併後仍走舊流程（暫時；待之後簡化）。`deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`、手動直接複製 Production 檔案、直接替換 Native binary、以新 candidate 手動 restart 均禁止作正式部署路徑。

使用者決定：每次部署只上一個項目（一份檔案清單或一個 PR 的差異），不夾帶 main 其他變更，不與歷史或前一輪紀錄比對。依變更範圍分級：Web 前端只換靜態檔不重啟後端；設定只換該檔並 reload；後端程式只重啟該服務；動到玩家資料才備份＋資料檢查。不跑完整流程，不鎖整個版本。
新路徑只有三道檢查：只在寫玩家資料時備份、保留被改檔案前一版供一鍵回滾、資料寫入前必先備份。部署前以 repo 內 git 快速檢查本項目影響範圍內的模組、API、事件、資料表與設定，需要連動調整即 BLOCK 並列出；部署後只驗變更區塊與 TEST_PLAYER login／AFK 冒煙，影響不確定時擴大。工具 `ops/ro-stack/single-item-deploy.mjs`，契約見[單一項目分級部署 V1](docs/project-control/single-item-deploy-v1.md)；PR #76 合併前，正式部署沿用舊流程，舊流程完整保留為備援。

## agents-pc-dispatch.md

- Production Web 部署在 PR #76 合併後走單一項目路徑 `ops/ro-stack/single-item-deploy.mjs`；合併前與 Native 項目（暫時；待之後簡化）沿用 manifest-driven `deploy-dashboard-manifest.ps1`（契約見 `docs/project-control/web-production-deployment.md`）。兩條路徑都只由 `dashboard-service.ps1` 管理單一 Dashboard，不得重啟 rAthena。

GitHub First Production 硬規則（2026-10-14 G8L-216 改版，使用者 17:51 核准，專案管家 18:59 裁定）：
正式部署一次只上一個項目（一份檔案清單或一個 PR 的差異），內容取自 GitHub canonical 來源的該次提交，不夾帶 main 其他變更，不翻查歷史或與前一輪紀錄比對。
部署前先跑本項目影響範圍的相依檢查（模組、API、事件、資料表、設定），需要連動調整即 BLOCK 並列出。
保護只保留三項：只在寫入玩家資料時備份、保留被改檔案的前一版供一鍵回滾、玩家資料寫入前必先有備份。
不再要求 exact SHA pin、owner lease、fence／drift 比對與 release identity 重新認證。部署後只驗變更區塊與 TEST_PLAYER login／AFK 冒煙。
Agent 不得以檔案工具或指令讀取正式機目錄（例如 `ghost-island-production`），唯讀也不行；正式機的讀寫只經部署工具在授權下執行。
工具 `ops/ro-stack/single-item-deploy.mjs`，契約見 [單一項目分級部署 V1](single-item-deploy-v1.md)。
過渡：PR #76 合併前，正式部署沿用舊流程與舊規則；Native 原始碼、`npc/**`、`private-assets/**` 合併後仍走舊流程（暫時；待之後簡化）。
`deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`、手動直接複製 Production 檔案、直接替換 Native binary、以新 candidate 手動 restart 均禁止作正式部署路徑。
