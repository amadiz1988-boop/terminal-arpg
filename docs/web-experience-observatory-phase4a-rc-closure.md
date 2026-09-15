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

## Canonical identity

- `CANONICAL_BASE_SHA`: `FILE_HASH_BASED:0feb2c41f9b64405faf74d79ddd2a279149e2cbc217b6d38947743a0539b9971`
- `CANONICAL_HEAD_SHA`: `FILE_HASH_BASED:0f068f7cd837ad79da1b03eb863eae309deaa1e3c5a748fad7de4fca604604db`
- `CANONICAL_BRANCH`: `candidate/web-experience-phase4a`
- `TREE_SHA`: `1048e9889f244c886a1109c3e657cfeec662b4ee527c2939582d60ff09791053`
- `PATCH_SHA256`: `dc0f8e14f17958131eb1850da128cc67ddacddff72ebd75bcec71ca27b6d88db`
- `REPLACES_PREVIOUS_CANONICAL`: `YES`，限定 canary 已通過

## Behaviour guards

- `GAMEPLAY_BEHAVIOR_CHANGE=NO`
- `OPENKORE_CHANGE=NO`
- `RATHENA_CHANGE=NO`
- `PERSISTENT_AGENT_CHANGE=NO`
- `PRODUCTION_RELOAD_PERFORMED=NO`（rAthena、login、char、map、OpenKore 均未重載；本輪僅 Dashboard canary reload）

## Rollback

- Artifact：`.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip`
- SHA256：`3dbccc77d96e1fb9789d5dcb9e32bcbbb74633da494cbe5777476f9d57245896`
- 驗證：`YES_FILE_HASH_PROVENANCE`，來源雜湊與 archive round-trip 均通過

RC 壓縮包：`.local/ro-stack/deployments/PHASE4A_PRODUCTION_RC.zip`，SHA256：`367ab6df90f1a077efc10b8b38997997d31e75adf3bf2dd37a74b44b8beee38a`。

舊 `PHASE2_CANONICAL_DEPLOYMENT.zip` SHA256 `392bf7f4ed2af5b0f1217de3a673c77f2d71bf7bc74ddcf866029c487c214572` 已標記 superseded。

## Deployment status

目前保留限定帳號 canary allowlist，未擴大至全體玩家。回滾只需停止候選 Dashboard、啟動回滾 artifact 並維持 rAthena/OpenKore 原進程。`PHASE4A_RC_READY=YES`。

hidden→foreground timeout 保留為 `KNOWN_NON_BLOCKING_ISSUE`，沒有納入本 RC。

## Evidence path

`.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE`

主要檔案：`rc-manifest.json`、`verification.json`、`production-baseline-hashes.json`、`rollback-verification.json`、`archive-identity.json`、`production-canary.json` 與兩份 patch spec。
