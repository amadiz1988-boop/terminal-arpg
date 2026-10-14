# G8L-216 GitHub First Production 硬規則改為單一項目路徑

來源：使用者 2026-10-14 17:51 核准單一項目分級部署，專案管家 18:59 裁定修改 GitHub First Production 硬規則。現行規則見 [agents-pc-dispatch.md](../agents-pc-dispatch.md) 與 [AGENTS.md「部署與容量」](../../../AGENTS.md#部署與容量)；本檔依 R3 保存被取代原文，供歷史查核。PR #76 合併前，正式部署仍依下列舊原文執行。

## 異動對照

| 既有段落 | 本次調整 |
| --- | --- |
| agents-pc-dispatch.md「Production Web 多檔部署」 | PR #76 合併後 Web 走 `single-item-deploy.mjs`；合併前與 Native 項目沿用 manifest 流程。 |
| agents-pc-dispatch.md「GitHub First Production 硬規則」 | 移除 exact SHA pin、owner lease、fence／drift 比對、release identity 重新認證；保留備份（只在寫玩家資料時）、一鍵回滾、玩家資料保護；新增單一項目、不翻查歷史、部署前相依檢查；保留 Agent 不得讀取正式機目錄。 |
| AGENTS.md「部署與容量」的硬規則摘錄 | 改為新規則摘要。 |

## 被取代原文

### agents-pc-dispatch.md「Production Web 多檔部署」

> - Production Web 多檔部署只走 manifest-driven `deploy-dashboard-manifest.ps1`；先通過唯讀 precheck，保留完整 rollback 與 receipt，僅由 `dashboard-service.ps1` 管理單一 Dashboard。不得直接複製檔案或重啟 rAthena；完整契約與驗收狀態見 `docs/project-control/web-production-deployment.md`。

### agents-pc-dispatch.md「GitHub First Production 硬規則」

> GitHub First Production 硬規則：`GITHUB_CANONICAL_SOURCE_OF_TRUTH=YES`、
> `DEPLOY_FROM_CANONICAL_GIT_SHA_ONLY=YES`、`SINGLE_PRODUCTION_DEPLOYMENT_OWNER=YES`、
> `PRODUCTION_DRIFT_BLOCKS_DEPLOY=YES`。正式部署需 exact SHA、authorized GitHub ref
> 可追溯性、clean/tracked source、Production receipt/hash、capability superset、
> 同一 owner lease、完成後的 live acceptance 與 Git SHA receipt。release ref 或基線
> 未定即 `DEPLOYMENT=BLOCKED`。使用者自開視窗及緊急 hotfix 同樣適用。
> `deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`、直接複製
> Production 檔案、直接替換 Native binary、以新 candidate 手動 restart 均禁止作正式部署路徑。

### AGENTS.md「部署與容量」的硬規則摘錄

> GitHub First Production 硬規則：`GITHUB_CANONICAL_SOURCE_OF_TRUTH=YES`、`DEPLOY_FROM_CANONICAL_GIT_SHA_ONLY=YES`、`SINGLE_PRODUCTION_DEPLOYMENT_OWNER=YES`、`PRODUCTION_DRIFT_BLOCKS_DEPLOY=YES`。正式部署需 exact SHA、authorized GitHub ref可追溯性、clean/tracked source、Production receipt/hash、capability superset、同一 owner lease、完成後的 live acceptance 與 Git SHA receipt。release ref 或基線未定即 `DEPLOYMENT=BLOCKED`。使用者自開視窗及緊急 hotfix 同樣適用。
> `deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`、直接複製Production 檔案、直接替換 Native binary、以新 candidate 手動 restart 均禁止作正式部署路徑。
> （以上逐字摘自 [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) 的 GitHub First Production 硬規則，全文與 Native promotion 暫停條件以該處為準。）
