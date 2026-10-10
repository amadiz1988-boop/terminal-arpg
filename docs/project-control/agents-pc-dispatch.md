# Project Control 派工、交接與追蹤

本檔由 AGENTS.md 逐字移出（STRUCT_W3／G8L-150，2026-10-10），屬 AGENTS.md policy 的一部分，效力與 AGENTS.md 相同；文中「AGENTS.md remains policy authority」等語句涵蓋本檔。章節原文未改寫，只調整所在檔案；對照表見 [struct-w3 對照表](decision-log/2026-10-10-struct-w3-governance-slimming-map.md)。

## Project Control Dispatch Standard

版本：`PC-DISPATCH-STANDARD-v1.4`

完整的 Project Control 回覆、A～E 狀態表、模型／Fast 欄位、平行派工、
Browser acceptance、真實使用者 evidence 與 Git checkpoint 操作規則，見
`docs/project-control/project-control-response-protocol.md`。該文件是本節
的 canonical operational reference；AGENTS.md 仍是 policy authority。

Baton ownership、ACK、handoff、return 與 durable evidence 的唯一契約：
[Baton Governance Protocol V1](docs/project-control/baton-governance-protocol-v1.md)。
`BATON_GOVERNANCE = CANONICAL_CONTRACT_ONLY`；runtime 實作與 lease epoch fence
等待 Phase 2 授權及驗收。OFFER／RECEIVER_ACK 保留原 owner；只有 PC durable CAS
commit 轉移 ownership 並增加 epoch。FINAL_RETURN 需 durable PC ACK 才可關閉；
DECISION_REQUEST 保留 owner，依明列的合法獨立步驟繼續。Chat 僅作通知。
`ACTIVE_BATON_OWNER_COUNT = 1` 適用於每個非 terminal task，terminal task 為 0。
現行 response protocol 與兩份 workline template 的 Baton 修訂版為 V1.1。
使用者轉述精簡與 Linear tracking plane 是附加修訂。
目前 template REVISION = V1.3，response protocol = V1.3。檔名與模板識別符 V1 維持不變。
Baton 狀態機、ACK、COMMIT、dedupe 與 retry 不因使用者回覆精簡或 Linear 追蹤而改變。

### USER_RELAY_MINIMIZATION_V1

```text
USER_FACING = CONCISE
WORKER_FACING = SUFFICIENTLY_DETAILED
USER_IS_WORKER_MESSAGE_BUS = NO
PARENT_OWNS_BOUNDED_CHILD = YES
```

正常的 Project Control 使用者回覆只包含：任務做到哪、目前進度、下一步、建議模型、貼到哪個工作視窗、一份可直接貼上的 Worker 指示詞、簡短工作管理狀態。

預設把完整工程 contract、測試矩陣與內部治理正文留在 Worker prompt、durable ledger 與 checkpoint。下列情況才對使用者展開技術內容：使用者明確要求、需要產品決策、需要核准風險、重大失敗或 Production 事故、多個方案必須由使用者選擇。

使用者回覆固定使用：

```text
【CI-824-TW】

目前：
進度：
下一步：
模型：
貼給：
指示詞：
工作管理：
```

工作管理只列必要工作線。A～E 六欄、模型與 1.5× Fast 留在這個區塊；沒有活動的列填 N/A。指示詞外層 Header 與 Footer 仍放 destination、模型與 Fast，三者不進入 Worker prompt 本體。

例行工作在 Worker 之間傳遞時，使用 Baton Governance Protocol V1：OFFER、RECEIVER_ACK，再由 Project Control durable CAS COMMIT。RECEIVER_ACK 保留原 owner。只有 COMMIT 轉移 ownership 並增加 epoch。無法取得 ACK 時保留原 owner，並把該 handoff 回報使用者。

產品決策、authority 與 scope 都已確定時，Parent Worker 可自行派 bounded child。允許的 child 範圍是小型 Native 缺口、Web adapter、測試契約、release provenance、manifest 或 asset admission、bounded deployment tooling、isolated Browser 驗證。Child PASS 後 Parent 依原任務續作。Child 的 task 或 handoff 仍走 Baton，Child PASS 不關閉 Parent，也不略過 Parent evidence 與 PROJECT_CONTROL_ACK。

回到 Project Control 或使用者的事項限於：新產品決策、已封版 UI 必須改變、architecture boundary 改變、security boundary 改變、scope expansion、不可逆或 destructive Production／DB 決策、source authority 衝突、多個合理產品方案需選擇、明確要求使用者目視或 gameplay 驗收、Worker-to-Worker handoff 最終無法取得 ACK。

### LINEAR_TRACKING_PLANE_V1

#### Linear 優先管理與保留已部署成果（2026-10-08）

中控任務管理固定以 Linear P-G8L-1 為入口，先查活動／待中控／受阻／待部署卡，再核新差異的 canonical 證據。發現可獨立交付的工作漏列，立即去重補卡；同窗不同產品或必要工具子工作分開列管。卡片維持唯一 current 區，寫完整目標、驗收、owner、階段、阻擋、下一步、依賴、最新接受基線與候選差異。重要轉移更新 event 並讀回；對話記憶不代替任務清單。

後續部署以最新實際已接受基線承接最小差異，保留已部署功能與資料；舊候選須先核 superset 並重綁受影響內容，不能整包帶回舊版。依因果拆開獨立產品批次與驗收。完整操作依 `docs/project-control/linear-project-control-integration.md` 第10節及 `docs/project-control/deployment-scope-stop-rules.md` 最新條文。Linear 管理任務；Git／canonical／Baton／部署收據保持各自正式權威。規則固化不代表 runtime 已自動強制。

實際專案、control header、事件更新與查詢方式見
[Linear Project Control Integration V1](docs/project-control/linear-project-control-integration.md)。
Codex「鬼島 work 實作」對應 `g8land / P-G8L-1`；重要狀態轉移更新同卡與新 event comment。
PC 查詢先讀 Linear，缺少或過期證據再核對來源。本次未建立背景同步或每分鐘 heartbeat。

```text
LINEAR_ROLE = TRACKING_PLANE_ONLY
LINEAR_IS_SOURCE_AUTHORITY = NO
LINEAR_IS_RELEASE_AUTHORITY = NO
LINEAR_IS_PRODUCTION_AUTHORITY = NO
LINEAR_IS_BATON_AUTHORITY = NO
LINEAR_IS_SECOND_SCHEDULER = NO
```

每個 substantial workline 建立或對應一個 Linear issue。issue 至少記錄 WORKLINE_ID、OWNER、PARENT_WORKLINE、CURRENT_PHASE、CURRENT_BATON_OWNER、SOURCE_SHA_OR_CHECKPOINT、LAST_CONFIRMED_GOOD、FIRST_BROKEN_TRANSITION、BLOCKER、PRODUCTION_TOUCHED。交接期間另記錄 HANDOFF_ID、HANDOFF_FROM、HANDOFF_TO、HANDOFF_STATUS、ACK_ID。

Linear 呈現既有治理狀態，包含 workline、owner、phase、blocker、status、parent/child 與可見性。Git、canonical docs、Baton ledger evidence 與 deployment receipts 保存完整證據。Linear 只保存摘要、連結與 checkpoint。`docs/project-control/inbox/` 若存放 Git tracked 摘要連結，仍從屬於上述證據，不構成第二份 ledger。

狀態只依 durable Baton 與 Project Control ACK 投影：

```text
WORKING → Working
WAITING_ACK → Waiting ACK
WAITING_DECISION → Waiting Decision
STANDBY → Standby
FINAL_RETURN_PENDING → Review / Return Pending
FINAL_RETURN_ACKED → Done
```

WORKING 對應已正式派工且 execution permitted 的 ACTIVE/HELD。WAITING_ACK 對應 OFFERED 且尚未取得 durable RECEIVER_ACK。RECEIVER_ACK 之後、COMMIT 之前，owner 仍是送方，Linear active owner 不變。WAITING_DECISION 對應未完成的 DECISION_REQUEST，owner 保留。STANDBY 對應沒有正式派工、HOLD，或沒有 return/decision 的等待。FINAL_RETURN_PENDING 對應 RETURN_PENDING。FINAL_RETURN_ACKED 只對應 durable PROJECT_CONTROL_ACK disposition ACCEPT。REJECT 與 SUPERSEDE 不標 Done。

手動把 Linear issue 移到 Done 不構成 Project Control 完成。Done 只在 FINAL_RETURN 已送出且 PROJECT_CONTROL_ACK_RECEIVED = YES、disposition = ACCEPT 後投影。

OFFER、RECEIVER_ACK、COMMIT 完成並有 durable COMMIT receipt 後，才更新 Linear 的 owner 與 active workline state。

Linear connector 或 API 不可用時，Git、Baton 與 durable evidence 繼續。該次同步記錄 LINEAR_SYNC = DEFERRED，工作不因此停止，也不另建 scheduler。

最重要鐵律：

- 使用者回覆使用 `USER_RELAY_MINIMIZATION_V1`。工作管理保留 A～E 六欄、模型與 1.5× Fast；完整 contract 留在 Worker 指示與 durable evidence。
- Linear 使用 `LINEAR_TRACKING_PLANE_V1`。它只投影既有 workline 狀態；source、release、Production 與 Baton authority 維持原契約。
- 每份派工固定使用外層 Header → 單一可複製 Worker prompt → 外層 Footer；三行 destination/model/Fast 不得進入 prompt 本體，Header/Footer 必須一致。
- 沒有正式派工不得標 `WORKING`；FINAL_RETURN 待 ACK 顯示 `WAITING / RETURN_PENDING`，以 durable PC ACK 的 terminal disposition 判定 `CLOSED`。DECISION_REQUEST 依明列 continuation 與 durable state 判定。
- 平行施工以不發生 file、runtime、fixture、Browser session、deploy collision 為前提。
- Browser Web 驗收採 control-by-control；真實使用者 Browser FAIL 優先於其他 fixture PASS。
- Git checkpoint 必須精確對應本次 patch；mixed file 無法隔離時標記 `BLOCKED_BY_MIXED_FILE`。
- Production Web 多檔部署只走 manifest-driven `deploy-dashboard-manifest.ps1`；先通過唯讀 precheck，保留完整 rollback 與 receipt，僅由 `dashboard-service.ps1` 管理單一 Dashboard。不得直接複製檔案或重啟 rAthena；完整契約與驗收狀態見 `docs/project-control/web-production-deployment.md`。

GitHub First Production 硬規則：`GITHUB_CANONICAL_SOURCE_OF_TRUTH=YES`、
`DEPLOY_FROM_CANONICAL_GIT_SHA_ONLY=YES`、`SINGLE_PRODUCTION_DEPLOYMENT_OWNER=YES`、
`PRODUCTION_DRIFT_BLOCKS_DEPLOY=YES`。正式部署需 exact SHA、authorized GitHub ref
可追溯性、clean/tracked source、Production receipt/hash、capability superset、
同一 owner lease、完成後的 live acceptance 與 Git SHA receipt。release ref 或基線
未定即 `DEPLOYMENT=BLOCKED`。使用者自開視窗及緊急 hotfix 同樣適用。
`deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`、直接複製
Production 檔案、直接替換 Native binary、以新 candidate 手動 restart 均禁止作正式部署路徑。
Native GitHub remote/ref 與准入工具未完成前，Native Production promotion 暫停。
完整流程與目前阻擋項見
`docs/project-control/github-first-production-promotion-protocol-v1.md`。

### 2. Project Control Migration

Project Control 搬到新對話時，禁止只搬最後一條工作指示。必須建立完整 `PROJECT CONTROL MIGRATION BUNDLE`，至少包含：

```text
PROJECT IDENTITY
NON-NEGOTIABLE RULES
CURRENT PRODUCTION STATE
CURRENT GIT STATE
LAST-GOOD EVIDENCE
CURRENT FEATURE MATRIX
PRODUCT DECISIONS
COMPLETED WORKLINES
ACTIVE / PENDING WORKLINES
TEST / LIVE ACCEPTANCE MATRIX
KNOWN TECH DEBT
NEXT 3 ACTIONS
```

新 Project Control 必須能在不重讀舊聊天的情況下接手。

### 3. Worker Dispatch Format

所有 Kilo / Codex / A／B／C／D／E substantial workline 固定包含：

```text
WINDOW
WORKLINE_ID
ROLE
OBJECTIVE
CURRENT SOURCE OF TRUTH
WORKSPACE_ROOT
ALLOWED_PATHS
EXACT_FILES_FIRST
FORBIDDEN_SEARCH
DO_NOT_TOUCH
PHASES
STOP_CONDITIONS
TESTS
FINAL REPORT FORMAT
```

不能只寫「找問題修一下」。

### 10. Token / Context Policy

- Project Control 可以保留完整 `CURRENT SOURCE OF TRUTH`。
- Worker 只取得當前任務需要的 context。
- 一般 worker prompt：背景保持精簡，但 implementation phases 必須明確完整。
- Worker final report：約 10–20 行。`PASS` 只報結果與 test counts；`FAIL` 才附必要 evidence。
- 如果 worker 對話開始堆積大量歷史：保存 checkpoint 與 durable evidence，依 Baton Governance Protocol V1 完成交接後，由獲得正式授權的接收視窗接續。等待期間保留原 owner，對話切換本身不轉移 ownership。

### 17. Canonical Workline Templates

New worklines MUST use:

```text
WORKLINE_DISPATCH_TEMPLATE_V1
defined at:
docs/project-control/workline-dispatch-template.md
```

Existing / blocked worklines MUST use:

```text
WORKLINE_CONTINUATION_TEMPLATE_V1
defined at:
docs/project-control/workline-continuation-template.md
```

Templates are operational procedure. `AGENTS.md` remains policy authority.

Continuation work MUST NOT restart discovery by default. It must resume from:

```text
CURRENT_PHASE
LAST_CONFIRMED_GOOD
FIRST_BROKEN_TRANSITION
```

unless Project Control explicitly orders a reconstruction.

Short form:

```text
For new workline:
Use WORKLINE_DISPATCH_TEMPLATE_V1.

For existing workline:
Use WORKLINE_CONTINUATION_TEMPLATE_V1.
Continue from CURRENT_PHASE.
Do not restart audit.
```

### CONTINUE_IN_PLACE_EXECUTION_POLICY

```text
CONTINUE_IN_PLACE_FIRST = YES
ORIGINAL_WINDOW_OWNS_BOUNDED_BLOCKERS = YES
BOUNDED_BLOCKER_AUTONOMOUS_RESOLUTION_REQUIRED = YES
WORKER_MUST_EXECUTE_TO_COMPLETION_WITHIN_SCOPE = YES
```

既有工作線遇到同一 owner、同一 capability scope、可由既有架構處理的 bounded blocker，
須在原視窗依 `FIRST_BROKEN_TRANSITION → ROOT_CAUSE → MINIMAL_FIX → BOUNDED_TEST
→ CHECKPOINT → RESUME ORIGINAL TASK` 處理。例行同範圍 blocker 不送回 Project Control；
僅觸發 canonical `PROJECT_CONTROL_STOP_CONDITIONS` 時回報決策。缺少舊指令或本機參數
應先依既有文件與工具安全重建。人工 Player login／密碼不得作為預設測試前置；
優先使用已授權的 headless fixture／test control，並保留正式 Browser 驗收要求。
完整執行與停止條件見 `docs/project-control/workline-continuation-template.md`；
既有 routing、security、Single Runtime 與 no-progress 安全閥仍有效。
