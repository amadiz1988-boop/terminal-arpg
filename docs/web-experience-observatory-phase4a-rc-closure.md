# Web Experience Observatory Phase 4A Production RC Closure

建立日期：2026-09-16
最後驗證：2026-09-16

## 結論

Phase 4A 已完成乾淨 RC 組裝並通過限定測試帳號的 production canary。Dashboard 以候選版本執行，rAthena 與 OpenKore 均未重啟。候選範圍只包含五項 Web telemetry、aggregator、bounded rolling sink、fail-open、LIVE/SYNTHETIC 分離、deployment correlation 與 admin live view。

## Production baseline provenance

正式基準採 `FILE_HASH_BASED`。來源工作樹為 `.tmp-hotfix-false-red-potion`，對應來源提交為：

- P0-A Dashboard：`e3fbfe5e88a70d00f2c3180c14dab757f15862dd`
- Stat Delta RC：`8f9eb15e7e93c1fd86fe3e062ece3a1c5c06a3da`

回滾來源檔案已保存並完成來源雜湊與 ZIP round-trip 驗證。canary 前 rAthena PID 為 login `38176`、char `33868`、map `38680`，canary 後相同。OpenKore 進程集合亦保持不變。

## Phase 4A RC scope

RC 實際修改檔案共 16 個，完整清單與行數 ledger 收錄於 `.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE/rc-manifest.json`：

- `ops/ro-stack/dashboard.mjs`
- `ops/ro-stack/dashboard/app.js`
- `ops/ro-stack/web-experience/action-registry.json`
- `ops/ro-stack/web-experience/production-telemetry.mjs`
- `ops/ro-stack/web-experience/telemetry-aggregator.mjs`
- `ops/ro-stack/web-experience/test-production-telemetry.mjs`
- `ops/ro-stack/web-experience/test-telemetry-aggregator.mjs`
- `ops/ro-stack/web-experience/admin-prototype/index.html`
- `ops/ro-stack/web-experience/admin-prototype/app.js`
- `ops/ro-stack/web-experience/admin-prototype/styles.css`
- `ops/ro-stack/web-experience/admin-prototype/mock-data.json`
- `ops/ro-stack/web-experience/admin-prototype/retention-model.mjs`
- `ops/ro-stack/web-experience/admin-prototype/retention-policy.json`
- `ops/ro-stack/web-experience/admin-prototype/test-retention-model.mjs`
- `ops/ro-stack/web-experience/admin-prototype/test-admin-observatory.mjs`
- `docs/web-experience-observatory-phase4a.md`

排除項目：小地圖候選、hidden→foreground timeout 修正、遊戲玩法、OpenKore、Persistent Agent、rAthena 與其他工作樹差異。`unrelatedDiffCount=0`。

## Isolated verification

語法、telemetry、aggregator、admin observatory 與 rollback round-trip 均通過。fail-open、LIVE/SYNTHETIC separation、deployment correlation 與 admin live view 均為 PASS。isolated telemetry 額外成本 p50 `0.0344 ms`、p95 `0.1056 ms`。

## Production canary

證據檔：`.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE/production-canary.json`

限定帳號 `gate2_02`、390×844 瀏覽器的真實樣本：

- automation start：11
- automation stop：11
- quest open：20
- inventory open：20
- minimap marker update：103
- browser runtime errors：0
- telemetry accepted：165
- rejected / dropped / sink errors：0 / 0 / 0
- telemetry bytes written：102,593
- telemetry overhead p50 / p95 / p99：`0.1103 / 0.2273 / 0.5087 ms`
- action metrics error rate / reject rate：全部 `0`

canary 後 Dashboard health：database、login、character、map 均為 true，online players `10`。Dashboard PID 為 `28412`，deployment provenance 為 `GIT_SHA=79db6a4`。實測 event-loop p95 / p99 / max 為 `32.98 / 62.88 / 72.16 ms`，RSS `85,299,200 bytes`，heap used `22,879,512 bytes`。

Admin LIVE summary 已顯示五項 action 的真實樣本與 `LIVE_CANARY` deployment；未取樣 action 維持 Gray。

## Final provenance and health bookkeeping

### Runtime provenance

正式 Dashboard runtime 來自 commit `79db6a4eeaa8685f46b3d44e33c19f9c764aa748`（部署遙測短值 `79db6a4`）。本次 provenance 對帳使用的候選最新 commit 為 `091e6edc375eeb6e3a439e45d6a6168f8d4c73c2`；結案 bookkeeping 已與本檔及對帳工具一併提交。兩者差異只有下列非 production runtime 檔案：

- `docs/web-experience-observatory-phase4a-rc-closure.md`
- `scripts/run-phase4a-production-canary.mjs`

差異分類為文件與 canary 測試 harness。未修改 Dashboard runtime、rAthena、OpenKore、Persistent Agent 或遊戲行為。正式 runtime 四個檔案與已驗證 RC assembled bytes 完全一致，對帳證據位於 `runtime-reconciliation.json`。

完整 runtime hashes：

- `ops/ro-stack/dashboard.mjs`: `ef0e4721bdf10fd0b94c2bedf8896f14c6fb01f3091840b6a217f6a416a6ede3`
- `ops/ro-stack/dashboard/app.js`: `9c648dfba367aa664eb22d71be40232e3f683e83d6d9ee12306d370006efb900`
- `ops/ro-stack/web-experience/production-telemetry.mjs`: `a2dcfef5230078b9de2bc8f47ca636d2d4820c1a27a67ac6b55002adc8ee5a65`
- `ops/ro-stack/web-experience/telemetry-aggregator.mjs`: `e7442390201b22913c9698b867e6b7ec29e78b1aea706a5cba777400a7c482b9`

`DEPLOYED_RUNTIME_SHA=79db6a4eeaa8685f46b3d44e33c19f9c764aa748`。`CANONICAL_RECORD_SHA=FILE_HASH_BASED:7130897d40009cb6ef39064880bc66c98edb937639916ab091a3b80d4b1a4c05`。兩者不同的原因是 canonical record 以部署 runtime 檔案雜湊、overlay、tree 與 patch 雜湊組成，可在候選 commit 含文件與測試變更時維持 runtime identity 不變。

### Reload semantics

- `DASHBOARD_RELOAD_PERFORMED=YES`
- `CORE_GAME_SERVICES_RELOAD_PERFORMED=NO`
- `login-server unchanged=YES`
- `char-server unchanged=YES`
- `map-server unchanged=YES`
- `rAthena unchanged=YES`
- `OpenKore process set unchanged=YES`

### PID reconciliation and health classification

Dashboard PID `BEFORE=2404`、`AFTER=28412`。canary reload 後舊追蹤 PID 消失，但 listener 與 HTTP health 均通過，根因確認為 `Dashboard PID changed + tracking metadata stale`。目前 `.local/ro-stack/dashboard/state.json` 已更新為 PID `28412`，health endpoint 與 listener 均通過，故已完成 reconciliation，沒有重啟 Dashboard。

健康分類驗證：

- Case A：PID 有效、port PASS、HTTP PASS → `HEALTHY`，PASS
- Case B：PID stale、port PASS、HTTP PASS → 先標記 `HEALTHY_WITH_STALE_PID` 等價狀態並更新追蹤 PID，不得判定 DOWN，PASS
- Case C：PID missing、port FAIL、HTTP FAIL → `DOWN/RED`，PASS

### Canonical identity

- `PRODUCTION_CANONICAL_PROVENANCE_TYPE`: `FILE_HASH_BASED`
- `CANONICAL_BASE_SHA`: `FILE_HASH_BASED:0feb2c41f9b64405faf74d79ddd2a279149e2cbc217b6d38947743a0539b9971`
- `CANONICAL_HEAD_SHA`: `FILE_HASH_BASED:7130897d40009cb6ef39064880bc66c98edb937639916ab091a3b80d4b1a4c05`
- `CANONICAL_BRANCH`: `candidate/web-experience-phase4a`
- `TREE_SHA`: `9185dc0ee9d472223291e2a9962f4d4f9350053eafaf26082abc01995b7d08ea`
- `PATCH_SHA256`: `dc0f8e14f17958131eb1850da128cc67ddacddff72ebd75bcec71ca27b6d88db`
- `DEPLOYED_RUNTIME_SHA`: `79db6a4eeaa8685f46b3d44e33c19f9c764aa748`
- `CANONICAL_RECORD_SHA`: `FILE_HASH_BASED:7130897d40009cb6ef39064880bc66c98edb937639916ab091a3b80d4b1a4c05`
- `EVIDENCE_PATH`: `.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE`
- `REPLACES_PREVIOUS_CANONICAL`: `YES`

### Behaviour guards and rollback

- `GAMEPLAY_BEHAVIOR_CHANGE=NO`
- `OPENKORE_CHANGE=NO`
- `RATHENA_CHANGE=NO`
- `PERSISTENT_AGENT_CHANGE=NO`
- `PHASE4A_PRODUCTION_CANARY_PASS=YES`
- `PROMOTE_TO_PRODUCTION_CANONICAL=YES`
- `PHASE4A_CLOSED=YES`
- `C_OBSERVATORY=STANDBY`
- `KNOWN_STATIC_WARNING_BACKLOG=368`

Rollback artifact：`.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip`，SHA256 `3dbccc77d96e1fb9789d5dcb9e32bcbbb74633da494cbe5777476f9d57245896`。來源雜湊與 archive round-trip 均通過，已驗證可恢復目前 production canonical state。更新後 RC 壓縮包為 `.local/ro-stack/deployments/PHASE4A_PRODUCTION_RC.zip`，SHA256 `784e7ff3013a3396f132fa25c36ecf80813558d6d764e3131dab12cd826bf974`。

`hidden→foreground timeout` 保留為 `KNOWN_NON_BLOCKING_ISSUE`。368 筆既有靜態 404/429 保留為 `KNOWN_STATIC_WARNING_BACKLOG`，本輪不擴張修正。

## Deployment status

Phase 4A canonical bookkeeping 已完成。正式核心服務維持原進程，Dashboard reload 語意已分離記錄，C Observatory 進入 `STANDBY`。

## Evidence path

`.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE`

主要檔案：`rc-manifest.json`、`verification.json`、`production-baseline-hashes.json`、`rollback-verification.json`、`archive-identity.json`、`production-canary.json` 與兩份 patch spec。
