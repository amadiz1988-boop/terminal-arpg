# 偵錯、測試與驗收

本檔以 R00 `80457695` 的 STRUCT_W3 分拆為來源，屬 AGENTS.md policy 的一部分。G8L-156 保留 main 現行權威及必要條款，具體移出、改寫與退休項目見 [B01 異動清單](decision-log/2026-10-12-g8l-156-b01-rule-changes.md)；歷史拆分見 [STRUCT_W3 對照表](decision-log/2026-10-10-struct-w3-governance-slimming-map.md)。

## Project Control Dispatch Standard（AGENTS.md 編號章節）

### SYNTHETIC_FIRST_DEBUGGING_GATE_V1

跨層 runtime／control-flow 問題涉及 Player Web、Dashboard API、Auth、
Ownership、Controller、Command Dispatch、Native、Persistent Agent、
rAthena、Event Ledger 或 state reconciliation 時，必須先使用
`SYNTHETIC_FIRST_DEBUGGING_GATE_V1`。正式順序為：

```text
DIAGNOSTIC FIRST
→ TRACE FIRST
→ SYNTHETIC FIRST
→ FIRST_BROKEN_TRANSITION
→ MINIMAL FIX
→ SYNTHETIC REGRESSION
→ BROWSER LAST
```

完整 Worker 執行方式見：
`.agents/skills/synthetic-first-debugging/SKILL.md`。

Canonical execution sequence：

```text
LAST_GOOD / CURRENT
→ WEB_DIAGNOSTIC / RUNTIME_HEALTH
→ ACTION_TRACE
→ SYNTHETIC_SCENARIO
→ FIRST_BROKEN_TRANSITION
→ OWNER
→ MINIMAL_FIX
→ BOUNDED_TEST
→ SYNTHETIC_REGRESSION
→ CLEAN_CHECKPOINT
→ SUPERSET / PROVENANCE
→ CONTROLLED_DEPLOY
→ SYNTHETIC_LIVE_ACCEPTANCE
→ BROWSER_FINAL_ACCEPTANCE
```

`HTTP 200 != PASS`、`SOURCE_PASS != PRODUCTION_PASS`、`NO_EVIDENCE != PASS`、
`STALE_EVIDENCE != CURRENT_PASS`。Synthetic PASS 不取代涉及 UI 的 Player Web
最終 Browser acceptance。

有既有 scenario 支援時，Worker 必須優先使用
`scripts/player-scenario-runner.mjs`。預設為 dry-run；live mutation 需要
明確 `--execute`，並使用合法 auth、canonical endpoint、canonical controller
與唯一 canonical runtime。不得 bypass auth、手動改 DB、偽造 success 或建立
第二套 runtime。

純 CSS／layout／DOM／browser-only presentation defect 可由 Browser 先定位，
並將 Browser 標為 `FIRST_BROKEN_TRANSITION` domain。此例外不改變 Browser
final acceptance 規則。

Owner stop rule：

```text
A 發現斷點已進 Native → STOP，OWNER = D
D 發現 Native 正常而 Web projection 錯 → STOP，OWNER = A / B
B 發現 server state 正確但 DOM reconcile 錯 → B 繼續
```

預設 owner routing 為：Browser／presentation → B、Dashboard／API／Controller
→ A、Native／PA → D、Quest semantics → E、reference gap → F。Admin diagnostic
read model → G 與 Synthetic／Trace infrastructure → H 僅是 Project Control
明確指定後才成立的邏輯 owner，不改變既有 A～E footer 狀態表。

不得跨 owner 擴修。Synthetic First 只負責 bounded reproduction／diagnosis，
不覆蓋 Quest Flow First、rAthena Reference Atlas、OpenKore Reference Atlas、
Single Runtime Policy、nearest legal reproducible state、Browser final
acceptance 或 Git hygiene。

### DEBUG_TOOLING_MANDATORY_V1

```text
DEBUG_TOOL_REQUIRED = YES
NO_TOOL_IS_NOT_A_REASON = YES
MISSING_TOOL_MUST_BE_BUILT_OR_ROUTED = YES
CHECKER_FAIL_BLOCKS_READY = YES
```

所有偵錯（bug、regression、測試失敗、runtime 行為錯誤、跨層斷點）先查
`docs/debugging/debug-tool-registry.json`，使用涵蓋該 capability 與 layer 的登記工具定位
`FIRST_BROKEN_TRANSITION`。不使用工具時，只接受 `NON_RUNTIME_CHANGE`、
`BROWSER_ONLY_PRESENTATION`、`TOOL_BLOCKED_BY_RUNTIME` 三種理由代碼，並附具體說明。
登記表沒有對應工具時，先登記 `GAP-*`，在本工作線授權範圍內製作工具並登記後使用
（`GAP_BUILT`）；需要其他 owner 或未授權 scope 時依 owner routing 轉交（`GAP_ROUTED`）。
新工具優先擴充既有工具，須 headless、預設唯讀、mutation 需 `--execute`、附 bounded test。

Worker 交回偵錯報告前執行 `node scripts/check-debug-tool-evidence.mjs --report <file>`；
FAIL 時 `READY / DONE` 只能為 NO。Project Control 收件時以同一檢查判定。
唯讀任務同樣要執行檢查：以 stdin 傳入報告（`node scripts/check-debug-tool-evidence.mjs --report -`），不需寫檔。`DEBUG_TOOL_*` 每個欄位獨立一行。無法登記缺口時列出建議的 GAP 內容，`READY / DONE = NO`。
驗收時 Project Control 以 `--final` 重跑檢查：報告必須附上檢查程式輸出的 `DEBUG_TOOL_CHECK = PASS sha256:…` 行，報告在檢查後被修改或只寫 PASS 都判定不合格。
本規則與 `SYNTHETIC_FIRST_DEBUGGING_GATE_V1` 並用，完整操作契約見
`docs/debugging/debug-tooling-policy.md`。

### 14. Default Workflow

任何工作線預設：

```text
PHASE 1  LAST_GOOD / CURRENT
PHASE 2  FIRST_BROKEN_TRANSITION
PHASE 3  MINIMAL_FIX
PHASE 4  BOUNDED_TEST
PHASE 5  LIVE_ACCEPTANCE（如必要）
PHASE 6  GIT_CHECKPOINT
```

若某 Phase 不需要，必須說明原因。

### 16. Browser / UI Live Acceptance Policy

When a feature's acceptance criteria require observing or interacting with the actual Player Web / Admin Web browser UI, backend evidence alone is insufficient.

The following are NOT equivalent to browser/UI acceptance:

```text
API returns 200
backend command CONFIRMED
database/read-model updated
native/server logs show PASS
curl/http request succeeds
source/unit tests pass
```

These may prove the backend path, but they do NOT prove that the user-facing Web flow is correct.

If the worker environment does not have real browser/UI interaction capability, the worker MUST report separately:

```text
BACKEND_PATH = PASS/FAIL
UI_LIVE_ACCEPTANCE = REQUIRES_BROWSER
```

and MUST NOT report:

```text
PLAYER_WEB_E2E = PASS
ADMIN_WEB_E2E = PASS
MINIMAP_REALTIME = PASS
UI_STATE_SYNC = PASS
```

unless the actual browser UI was observed/interacted with.

For browser-required features, final acceptance must verify the actual UI behavior, including where relevant:

- button click works
- visible state changes correctly
- loading/disabled states are correct
- rendered values match backend state
- live freshness/latency is acceptable
- map/marker/UI position updates are visible
- no stale UI remains after backend success

Project Control must distinguish:

```text
SOURCE_PASS
BACKEND_PASS
BROWSER_UI_PASS
```

Only BROWSER_UI_PASS qualifies as full E2E PASS when UI observation is part of the acceptance criteria.

If browser access is unavailable:

```text
STOP at backend/source acceptance and explicitly request browser/live acceptance.
Do not substitute API/log evidence.
```

## 第一性原理優先鐵律

所有架構、功能、測試與除錯工作，先定義真正目標，再檢查現有實作與工具。

固定區分以下責任層：

- `Server Authority`：裁定世界、角色、任務、物品、地圖、NPC、冷卻、擁有權與生命週期。
- `Controller`：提出並執行合法意圖，例如 Native Client、`SERVER_AGENT` 或 OpenKore。
- `Transport`：傳遞意圖、回應與事件的封包、命令、檔案或 API。
- `Presentation / UI`：呈現狀態與收集輸入。
- `Historical implementation`：保留作來源與相容性參考的舊流程。

Native Client、OpenKore、packet、UI、`status.json`、`.cmd` 與 `.result` 先視為可替換實作方式；遊戲規則由 Server Authority 與不可破壞的 invariant 定義。修改前固定回答：

1. 真正的 authority 在哪裡？
2. 哪些 invariant 不能破壞？
3. 哪些部分只負責 transport？
4. 哪些部分只負責 UI？
5. 哪些部分屬於歷史相容層？
6. 最短可驗證的玩家流程是什麼？

優先重用既有 Server Authority，維持 `docs/testing-fixture-policy.md` 的 Player-flow First 驗收與 `docs/openkore-exit-source-of-truth.md` 的 OpenKore Exit 判定。完整思考流程、範例與決策模板集中於 [RO 自動掛機版產品鐵律](../RO_AUTOMATION_PRODUCT_CONSTITUTION.md#第一性原理優先)。

執行大型功能驗證、Integration、Vertical Slice、Restart、Quest、Agent 或長時間自動化測試前，必須讀取 `.agents/skills/nearest-valid-test-state/SKILL.md`。除非任務明確要求 Full End-to-End Regression，測試必須從距離被測功能最近、合法、可重現且不污染正式資料的已知狀態開始。不得為取得後段測試資格，重跑與本輪目標無直接關係的練等、農素材、onboarding、一轉、長距離導航或已驗證任務鏈。

### Representative Evidence / Test Acceleration Rule

固定原則：「可以加速環境，不可以偽造結果。」測試加速只限隔離測試帳號、fixture、PoC、regression 或 production-like 測試環境；正式玩家與 production gameplay 全數禁止。

啟用加速前，必須先以真實 runtime evidence 完成至少一次與被加速重複條件相同的核心機制閉環。例如擊殺任務必須先證明 target selection → movement → combat → kill attribution → rAthena 真實 quest progress 增加，後續才可在隔離環境生成剩餘同種測試怪物。Agent 仍必須自行尋找、移動、戰鬥與擊殺，任務進度仍由 rAthena 原生機制產生。EXP／Job EXP、測試資源、fixture cooldown／timer 與重複純等待也適用相同閥門。

禁止直接修改 quest count、以 SQL 改 quest state、直接標記 quest complete、直接發放正式 quest reward，或將手動改寫 Inventory、Zeny、HP／SP 當成 loot、shop／service、recovery evidence。不得跳過當前被測的 NPC script、Navigation、ownership collision、restart recovery 或 reward confirmation，也不得將 fixture 結果稱為 production PASS。

每次使用測試加速，必須在 runtime evidence、`RESULTS.md` 或 Roadmap 標記 `TEST ACCELERATION`，並記錄加速原因、加速前真實證據、被調整的環境條件、仍由真實系統產生的結果，以及對 production validity 的影響。完整決策與範例見 `.agents/skills/nearest-valid-test-state/SKILL.md`。

## Player-flow First 測試鐵律

1. 功能驗收優先使用真實玩家正常會採取的行為流程。
2. 設計測試前，先回答三個問題：玩家正常會怎麼做？正式遊玩時的完整行為鏈是什麼？這次測試是否覆蓋該玩家流程？
3. DB provisioning、GM／admin command、teleport、heal、item injection、deterministic monster spawn、固定座標與 `test-only allowlist` 可用於建立 fixture、加速測試、diagnostic test 與問題重現。人工化診斷結果不得直接作為完整功能驗收 PASS。
4. 功能最終 PASS 必須由 Player-flow test 完成。
5. 玩家會走路、使用蒼蠅翅膀、回城、補給、使用 Kafra、找 NPC、換地圖、找怪、戰鬥、撿物或死亡後恢復時，主要驗收優先覆蓋同一條真實行為鏈。
6. Diagnostic test 可以高度人工化，只用於定位底層問題，不能取代 Player-flow acceptance。

固定測試身分契約見 `docs/project-control/canonical-test-identities.md`：`TEST_SUPERUSER` 僅建立測試前置條件，`TEST_PLAYER` 以一般玩家權限執行最終驗收。`GM_FIXTURE_RESULT != PLAYER_FLOW_PASS`；每次測試加速必須揭露原因、管理員動作、先前真實證據與有效性限制。測試帳號須排除公開排名與正式經濟、Life／Social 模擬；帳密、token、cookie 與 secret 只存放本機受控憑證機制，禁止寫入 Git、治理文件或測試回報。

## OpenKore Exit 驗收鐵律

- Source presence 不等於能力完成。
- 每項 OpenKore 能力依序使用 `SOURCE_ONLY` → `DIAGNOSTIC_PASS` → `PLAYER_FLOW_PASS` → `OPENKORE_REMOVED`。
- 最終完成度以 Player-flow First 驗收。
- 沒有 runtime evidence 不得標記 `READY`。
- 完整狀態以 `docs/openkore-exit-source-of-truth.md` 為唯一 Source of Truth。

修改 Quest、NPC、補給、回程、掛機地圖或其他自動導航前，必須讀取 `.agents/skills/navigation-stall-safety/SKILL.md`。所有導航步驟都要以地圖變更、座標變更、有效 NPC 對話或任務階段推進判定進度；相同動作不得高頻重送，重試不得刷新自身停滯計時，並必須具備有限重試、已查核替代路線及恢復一般自動操作的終止狀態。

### 16A. Developer Diagnostics / Admin Browser Separation Policy

Before writing a new diagnostic or handing off a same-owner blocker, inspect
`node ops/ro-stack/ghost-island-dev.mjs capabilities <domain> --json` and use
the registered local command when it supplies the required evidence. The
canonical guide is `docs/project-control/developer-diagnostics-console.md`.
Use the lower-level authority when the registry has a gap or the task needs
evidence the console does not expose. A local action is permitted only through
the existing canonical action contract and its approval, audit and admission
gates. Report `DEVELOPER_CONSOLE_CAPABILITY_CHECK`,
`DEVELOPER_CONSOLE_USED`, `DEVELOPER_CONSOLE_COMMANDS`, and
`DEVELOPER_CONSOLE_GAP`; if a relevant command exists but is unused, explain why.
The same owner continues bounded diagnosis or maintenance in place.

```text
DEVELOPER_DIAGNOSTICS_BROWSER_REQUIRED = NO
LOCAL_CANONICAL_AUTHORITY_FIRST = YES
CANONICAL_SERVER_SIDE_ACTION_FIRST = YES
BROWSER_REQUIRED_ONLY_FOR_UI_ACCEPTANCE = YES
DIRECT_DB_MUTATION_AS_ACTION_SUBSTITUTE = FORBIDDEN
```

Developer debugging uses local authoritative evidence in this order: rAthena /
Native / PA logs; runtime process, listener and state; PA / SERVER_AGENT live
projections; Event Ledger and command state; read-only DB; deployment, runtime,
lease and receipt evidence; ProcDump / memory dump; Windows process and event
evidence. Inspect mode, ownership, quarantine reason, command, target, errors,
logs, health and crash or hang evidence through these channels. Determine
`FIRST_BROKEN_TRANSITION` without requiring Admin Browser or human login.

For an existing state-changing capability, use an approved local developer
entry point to the **same** canonical server-side action and its authorization
and business validation. This includes `recover_quarantined_to_idle`, runtime
recovery, safe release and controlled stop/start. A CLI, local adapter or
server-side command is valid only when it invokes that existing action contract.
Human Admin Web remains protected by Cloudflare Access. Local diagnostics and
developer actions retain their own authorized boundary. Never substitute direct
SQL state mutation, forged or copied credentials, disabled authentication or a
second action authority.

If the Browser is the only executable entry point for an existing backend
action, report `DEVELOPER_ACTION_ENTRYPOINT_MISSING = YES`. The same owner may
add a bounded local developer entry point only when it reuses the canonical
action, preserves authorization and validation, stays local, and parity tests
pass. A new subsystem or authority boundary requires Project Control review.

Real Browser evidence remains mandatory for visible UI behavior, button
interaction, responsive layout, map rendering, animation, Browser audio and
visible state synchronization. Backend evidence does not establish
`BROWSER_UI_PASS`. Applicable reports include
`DIAGNOSTIC_AUTHORITY_USED`, `BROWSER_REQUIRED_FOR_TASK`, `BROWSER_USED`,
`SERVER_SIDE_ACTION_USED`, `DIRECT_DB_MUTATION_USED` and
`DEVELOPER_ACTION_ENTRYPOINT_MISSING`.

## 測試 Fixture 與開發驗證鐵律

所有工作線（A/B/C/D/E/G）在開發測試時，必須遵守 `docs/testing-fixture-policy.md`。

固定原則：

```text
SETUP / PROVISION
→ EXECUTE
→ ASSERT
→ CLEANUP
```

1. 在 `DEV_ISOLATED` 或明確 test-only fixture 中，可以合理使用測試 DB 修改、GM／管理指令、角色能力調整、裝備與補給、傳送、生成測試怪、allowlist 與 fixture provisioning，以快速建立穩定、可重現的前置條件。
2. 不得為了「測試純粹」而讓無關條件反覆阻塞，例如角色太弱一直死亡、位置離目標太遠、附近隨機沒有怪、舊 ownership residue 沒清乾淨等。
3. 每輪測試都要先界定 `TEST_OBJECTIVE / TEST_BOUNDARY / SETUP_ALLOWED / SETUP_FORBIDDEN / PASS_EVIDENCE / CLEANUP`。
4. 前置條件可以人工建立，但本輪核心被測行為必須由真正系統執行；不得用 SQL、GM 指令或 mock 直接偽造 PASS。
5. PASS 必須有 authority / runtime evidence；command 回傳成功本身不等於功能成功。
6. FLOW fixture 與 BALANCE fixture 必須分開。流程驗證可以合理偏安全，避免平衡噪音阻塞功能測試。
7. 重要 fixture 優先做成 provisioning/reset script 或 manifest，避免依賴人工記憶。
8. Production 不適用 test shortcut。除非有明確正式操作批准，測試必須維持 `production_process_modified=0 / production_db_mutation=0 / production_player_modified=0`。

遇到 blocker 時，固定依序排查：

```text
Fixture 問題
→ Harness 問題
→ Observation 問題
→ 真正 Runtime / Product Bug
```

詳細規定以 `docs/testing-fixture-policy.md` 為準。
