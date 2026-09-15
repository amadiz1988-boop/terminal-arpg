# Web Experience Observatory Phase 4A Production RC Closure

建立日期：2026-09-16

## 結論

Phase 4A 已完成乾淨 RC 組裝，正式服務維持原程序與 PID，沒有重新載入 Dashboard，也沒有重啟 rAthena 或 OpenKore。RC 以 overlay 方式組裝，未納入目前工作樹中的小地圖候選、遊戲行為與其他未提交差異。

## Production baseline provenance

正式 Dashboard PID 為 17960，啟動時間為 2026-09-15T12:32:30Z，來源為 `FILE_HASH_BASED`。正式來源由 P0-A 熱修正工作樹與 Stat Delta RC 工作樹保存，對應提交為：

- P0-A Dashboard：`e3fbfe5e88a70d00f2c3180c14dab757f15862dd`
- Stat Delta RC：`8f9eb15e7e93c1fd86fe3e062ece3a1c5c06a3da`

基準檔案完整保存於 `PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT`，並完成來源雜湊及 ZIP round-trip 驗證。

## Phase 4A RC scope

RC 只包含：

- 五項操作遙測：automation start、automation stop、quest open、inventory open、minimap marker update
- telemetry aggregator 與 bounded rolling NDJSON sink
- fail-open sink 隔離與 `telemetryDropped` 計數
- LIVE_CANARY 與 SYNTHETIC 資料來源分離
- deployment correlation 與檔案雜湊 provenance
- loopback admin live summary 與 action detail

組裝方式保留兩份 patch spec：

- `dashboard.mjs.phase4a.patch-spec.json`
- `dashboard.app.js.phase4a.patch-spec.json`

RC 組裝後的 Dashboard 與 app.js 均完成 `node --check`。

## Verification

`test-production-telemetry.mjs` 通過五項樣本門檻：automation start 10、automation stop 10、quest open 20、inventory open 20、minimap 100。`telemetryDropped=0`，fail-open、deployment correlation 通過。Aggregator 與 admin observatory 測試通過，admin 測試涵蓋 LIVE/SYNTHETIC 標示、deployment badge 與 390×844 版面。

遙測處理額外成本：p50 `0.0234 ms`，p95 `0.0689 ms`。這是 isolated RC 測試資料，正式 canary 仍須依部署計畫收集真實指標。

## Canonical identity

- `CANONICAL_BASE_SHA`: `FILE_HASH_BASED:ee71b6f93671d6f2de0b08f4b2bd87b175c6d499223789be40059945539888b2`
- `CANONICAL_HEAD_SHA`: `FILE_HASH_BASED:cf2467d06fd716ebf775ae7a6389e6927dc6fd91aad7f29c6dd4846f3401fddd`
- `CANONICAL_BRANCH`: `candidate/web-experience-phase4a`
- `TREE_SHA`: `cf1e8da81f2d90c9222890fda956cfcdd868c537339c6df5fac2d690f93f0d46`
- `PATCH_SHA256`: `96fcfbca21d797a67c27edb5262ce7c951e20f8fd138b94179e5492435f9ac48`
- `REPLACES_PREVIOUS_CANONICAL`: `YES`, 新回滾包取代過舊的 Phase2 canonical 回滾基準

## Changed files and guards

RC changed file list、changed line ledger 與 runtime affected list 收錄於 `rc-manifest.json`。Dashboard patch 114 行、app.js patch 107 行，overlay 檔案為獨立來源。當前工作樹在 RC allowlist 以外仍有 1141 筆既有差異，均未收錄。

行為守門結果：

- `GAMEPLAY_BEHAVIOR_CHANGE=NO`
- `OPENKORE_CHANGE=NO`
- `RATHENA_CHANGE=NO`
- `PERSISTENT_AGENT_CHANGE=NO`
- `PRODUCTION_RELOAD_PERFORMED=NO`

## Rollback

- Artifact：`.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip`
- SHA256：`4ee80df43c95feaf0b7e233af8aaa4a4132587b5de3ad5ab9825b7a73a1b2bdd`
- 驗證：來源檔案雜湊、ZIP round-trip 與目前正式基準 provenance 均通過

舊的 `.local/ro-stack/deployments/PHASE2_CANONICAL_DEPLOYMENT.zip` SHA256 仍為 `392bf7f4ed2af5b0f1217de3a673c77f2d71bf7bc74ddcf866029c487c214572`，其內容早於 P0-A 與 Stat Delta，已標記為 superseded。

RC 壓縮包為 `.local/ro-stack/deployments/PHASE4A_PRODUCTION_RC.zip`，SHA256：`8a997ee55df2b51340efa1ed75b9c67277964347e182c47ad79ecf08d001c6b8`。

## Deployment plan

正式 canary 只在維護時段執行：內部 allowlist、僅重載 Dashboard、收集真實五項操作遙測，再依 CPU、heap、RSS、儲存、錯誤率與玩家體驗門檻決定擴大或回滾。回滾動作只還原 Dashboard artifact，不重啟 rAthena 或 OpenKore。

hidden-to-foreground timeout 保留為 `KNOWN_NON_BLOCKING_ISSUE`，本輪沒有修正，也沒有放入 RC。

## Evidence path

`.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE`

主要檔案：`rc-manifest.json`、`verification.json`、`production-baseline-hashes.json`、`rollback-verification.json`、`archive-identity.json` 與兩份 patch spec。
