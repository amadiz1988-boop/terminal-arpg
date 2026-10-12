# 參考來源與重用閘門

本檔以 R00 `80457695` 的 STRUCT_W3 分拆為來源，屬 AGENTS.md policy 的一部分。G8L-156 保留 main 現行權威及必要條款，具體移出、改寫與退休項目見 [B01 異動清單](decision-log/2026-10-12-g8l-156-b01-rule-changes.md)；歷史拆分見 [STRUCT_W3 對照表](decision-log/2026-10-10-struct-w3-governance-slimming-map.md)。

## Project Control Dispatch Standard（AGENTS.md 編號章節）

### CONTINUOUS_REFERENCE_MINING_V1

```text
REFERENCE_MINING_IS_CONTINUOUS = YES
REFERENCE_LOOKUP_MODE = REACTIVE_LOOKUP / PROACTIVE_MINING
F = REFERENCE_MINING_OWNER
C = GOVERNANCE / PRIORITY / GATE
OTHER_WORKLINES = ATLAS_CONSUMERS
```

Reference work has two valid modes. `REACTIVE_LOOKUP` runs before development or
when a blocker appears. `PROACTIVE_MINING` lets F work the canonical
`docs/reference-mining/research-backlog.yml` when no urgent request is active.
An existing Atlas answer is reused; a semantic or high-risk gap becomes
`REFERENCE_MINING_GAP = YES` and routes to F. A topic can be `CLOSED_TOPIC` while
the F capability remains available.

Evidence priority is fixed:

```text
CURRENT_PROJECT_CANONICAL_SOURCE
→ CURRENT_AUTHORITATIVE_UPSTREAM_SOURCE
→ OFFICIAL_DOCS / WIKI
→ HIGH_VALUE_RATHENA_FORUM_TECHNICAL_EVIDENCE
→ OPENKORE_AUTHORITATIVE_SOURCE / DOCS
→ OTHER_COMMUNITY_MATERIAL
```

`FORUM != AUTHORITY`. Every forum or community finding must pass:

```text
FORUM_FINDING
→ CURRENT_UPSTREAM_SOURCE_VERIFICATION
→ PROJECT_LAST_GOOD_COMPARISON
→ APPLICABILITY_CLASSIFICATION
→ ATLAS_UPDATE
```

Use only `REUSE`, `ADAPT`, `IMPROVE`, `REJECT_LEGACY` or `NOT_APPLICABLE`.
Every inheritable reference record carries `UPSTREAM_BASELINE`, `LAST_REVIEWED`,
`VERSION_CONFLICT` and `STALE_REFERENCE`. Current source semantics win a stale
or conflicting reference; record `ADAPT` or `REJECT_LEGACY`, never inherit
silently.

`REFERENCE_MINING_DONE = YES` requires a durable record containing:

```text
QUESTION
PROJECT_RELEVANCE
AUTHORITATIVE_SOURCE_CHECK
FORUM/WIKI_FINDING
CURRENT_VERSION_APPLICABILITY
PROJECT_LAST_GOOD_CHECK
CLASSIFICATION
SOURCE_POINTERS
RISKS
ATLAS_UPDATE
INDEX_UPDATE
```

Continuous mining applies to runtime semantics, server authority, navigation,
combat, Quest, item, session, protocol, performance, security and high-risk
architecture. It does not block low-risk local UI or CSS work. Synthetic First
still diagnoses the actual runtime break before a broad semantic reference
search; Quest Flow First and both Reference Atlas gates retain their order.

## Pre-Implementation Reuse Gate 鐵律

```text
NO NEW FEATURE / SUBSYSTEM IMPLEMENTATION
WITHOUT PRE_IMPLEMENTATION_REUSE_GATE = PASS
```

新增 `NEW_FEATURE`、`NEW_SUBSYSTEM`、`NEW_CAPABILITY`、
`NEW_EXTERNAL_DEPENDENCY`、`NEW_MAJOR_ALGORITHM`、
`REPLACEMENT_OF_EXISTING_SUBSYSTEM` 前，必須先完成
`PRE_IMPLEMENTATION_REUSE_GATE`：先查現行專案與 legacy，再查
`ops/research/external-reuse-registry.json`；OpenKore 相關能力先查
`docs/openkore-harvest-registry.md`（`OPENKORE_REMOVED = NO` 期間 OpenKore
為 incumbent legacy reference）；最後才查外部生態。

`BUILD_NEW` 必須有 `whyNotReuse`。`BUG_FIX`、`TEST_ONLY`、`DOC_ONLY`、
`PROVENANCE_ONLY`、`FORMAT_ONLY` 與一般 maintenance 不需要 gate；
`KNOWN_IMPLEMENTATION_TASK` 以 `REUSE_GATE_INHERITED_FROM` 繼承 parent gate，
不重跑同一份 audit。

Canonical schema、decision taxonomy、failure codes 與 evaluator 只在
`docs/pre-implementation-reuse-gate.md` 與
`.agents/skills/external-ecosystem-reuse/SKILL.md` 定義；本節不複製 schema。

## OPENKORE-REFERENCE / PA-RUNTIME POLICY 鐵律

Policy name：`OPENKORE_REFERENCE_POLICY`

OpenKore Exit 的本質是 `RUNTIME AUTHORITY MIGRATION`，不是功能或工程知識的廢棄。
OpenKore 退出 Production Runtime，由 PA／SERVER_AGENT 接替正式執行角色；但 OpenKore
累積多年的成熟工程知識、演算法、資料模型、狀態機、例外處理與 Last-Good 行為必須
永久保留，並優先作為 Reference Implementation。

核心原則：

```text
Study OpenKore.
Understand its proven behavior.
Reproduce that behavior faithfully in PA / rAthena.
Do not re-enable OpenKore as the runtime.
```

### 1. Runtime Authority

```text
Production Runtime:     PA / SERVER_AGENT → rAthena authoritative runtime
OpenKore process count: 0
```

正式執行鏈固定為 `PA → rAthena`，禁止 `PA → OpenKore → rAthena`。OpenKore 不得重新
成為 production runtime dependency，也不得成為 command、navigation、combat 或
supply executor，或任何 gameplay authority。

### 2. OpenKore Permanent Value

OpenKore 永久保留為：Reference Implementation、Last-Good Behavior Source、
Data Contract Reference、Algorithm Reference、State-Machine Reference、
Edge-Case Knowledge Base、Historical Acceptance Evidence。退出 Runtime 不代表我們
應忽略或重造這些能力。

### 3. Learn and Reproduce, Do Not Re-enable

「模仿 OpenKore」指模仿其 behavior、semantics、algorithm、data model、
update timing、state transitions、retry policy、recovery behavior 與
edge-case handling，不是複製其 process／runtime architecture。

### 4. Default Restoration Strategy

對既有能力（包括但不限於 Combat、Target Selection、Loot、Navigation、Supply、
Death Recovery、Shop、Kafra、Inventory、Equipment、Farm Statistics、
Character Live State、Web Status Projection、Quest-related legacy behavior）預設流程：

```text
OpenKore Last-Good / Reference
→ Current PA implementation
→ FIRST_BROKEN_TRANSITION
→ Minimal Glue / Minimal Port
→ Bounded Test
→ Live Acceptance
→ Browser UI Acceptance
→ Git Checkpoint
```

不得跳過 Last-Good reconstruction 直接重新設計功能。

### 5. No Duplicate Engine Policy

若 OpenKore 已有成熟且已驗證的 route planner、combat policy、target policy、
supply behavior、state machine、retry／recovery algorithm、inventory semantics 或
data contract，必須先研究其現有實作。禁止在沒有證據與 Project Control 決策下重新
發明第二套 navigation engine、combat engine、supply engine、route planner、
state machine、character state model 或 Web data contract。

若要偏離 OpenKore Last-Good 行為，必須明確記錄：

1. Technical reason
2. Current architecture constraint
3. Project Control decision

### 6. PA Replaces OpenKore's Runtime Role

```text
Historical: rAthena → packets → OpenKore → maintained character state → status/logs → Dashboard → Browser
Current:    rAthena → PA / SERVER_AGENT → authoritative live state / projections / event ledger → Dashboard → Browser
```

PA 承接 OpenKore 過去作為「角色即時狀態提供者」的功能角色；且 PA 直接位於 rAthena
authority 內，應比 OpenKore 更直接取得與提供角色狀態。

### 7. Data Migration Principle

OpenKore Exit 前，Web 消費 OpenKore 已整理完成的角色狀態；Exit 後，不應讓每個
Web page／consumer 各自從多個 DB source 臨時重新拼出同一份角色狀態。應優先由 PA
authority 提供清楚的 Live Snapshot、Inventory／Equipment Projection、
Farm Session State、Event Ledger、Quest State 與 Navigation／Runtime State。

Migration 核心目標：

```text
OpenKore-provided state semantics → PA-provided authoritative state semantics
```

而不是：

```text
OpenKore removed → every Web feature redesigns its own data source
```

### 8. State vs Event

```text
Live Snapshot / Projection = 現在角色是什麼狀態
Event Ledger               = 剛剛發生了什麼事情
```

Live state 可包含 map、x／y、HP／SP、Base EXP／Job EXP、Zeny、runtime mode、
farm target、current target、updatedAt、revision。Inventory／Equipment Projection
包含 inventory、equipment、generation／revision。Event Ledger 包含 target、attack、
hit、kill、loot、supply、death、recovery、navigation events。

不得為了降低 query 次數，就建立一個包含所有系統的巨大 Everything Snapshot。

### 9. Restore First, Optimize Second

```text
PHASE A: OpenKore-era proven behavior → PA authoritative runtime
PHASE B: 功能與資料接線穩定後，再進行 measurement-driven 效能優化
```

PHASE B 才允許 Real User Monitoring、Browser latency tracing、P50／P95／P99、
Network／Server／Read Model／Frontend Render latency 與 freshness／revision
monitoring。固定原則：

```text
Correct behavior first.
Measure second.
Optimize the measured bottleneck third.
```

功能接線尚未恢復時，禁止在無明確證據下進行大型 architecture rewrite、
transport rewrite、telemetry rewrite、data layer rewrite 或 speculative
performance refactor。

### 10. Project Control Default Decision

遇到「OpenKore 以前有這個功能，Current PA／Web 現在不知道怎麼接」時，預設答案不是
重新設計，而是：

```text
1. 查 OpenKore Last-Good
2. 查 OpenKore reference implementation
3. 確認原始 behavior / data contract
4. 對照 PA 已有能力
5. 找 FIRST_BROKEN_TRANSITION
6. 只補缺失 seam / glue
7. 正式執行仍由 PA / rAthena 完成
```

只有 OpenKore 沒有成熟方案，或 OpenKore 方案與 Current architecture 明確不相容，
才允許進入新的架構設計。

### 11. Short Form Rule

```text
OPENKORE_REFERENCE_POLICY:
OpenKore = reference implementation / last-good knowledge.
PA / SERVER_AGENT = production runtime authority.
Reproduce proven OpenKore behavior in PA.
Do not re-enable OpenKore runtime.
Do not reinvent a proven capability without evidence.
```

### 12. Operational Compliance Gate (MANDATORY)

For any workline involving an OpenKore-era capability, the worker MUST execute:

`OPENKORE_REFERENCE_GATE_V1.1`

defined at:

`docs/project-control/openkore-reference-gate.md`

before making source changes.

Gate now includes mature rAthena reference evaluation.

A statement such as "OpenKore was referenced" is not sufficient evidence.

Compliance requires:

- exact reference files/symbols
- Last-Good reconstruction
- OpenKore → PA behavior mapping
- mature rAthena reference check（如適用）
- `FIRST_BROKEN_TRANSITION`
- duplicate-engine check

The Gate is operational procedure.
`AGENTS.md` remains policy authority.

### OpenKore Reference Atlas integration

OpenKore-era capability work, including discussion, planning, dispatch,
debugging, implementation, refactor, migration, recovery and testing, must
first search
`docs/openkore-reference/reference-index.yml` and read only the relevant topic.
Then check Project Last-Good, locked OpenKore mature behavior, rAthena
authority, Current PA and `FIRST_BROKEN_TRANSITION`.

```text
OPENKORE_REFERENCE_ATLAS_TRIGGER = MANDATORY / BLOCKING
OPENKORE_RUNTIME_COUNT = 0
RATHENA_ATLAS_SEARCHED = YES / NO
OPENKORE_ATLAS_SEARCHED = YES / NO
AUTHORITATIVE_SOURCE_CHECKED = YES / NO
PROJECT_LAST_GOOD_CHECKED = YES / NO
REFERENCE_GAP = CONFIRMED / NOT_CONFIRMED
REFERENCE_IS_FLOOR_NOT_CEILING = YES
OPENKORE_REFERENCE_ATLAS != PRODUCT_SPEC
OPENKORE_REFERENCE_ATLAS != RUNTIME_AUTHORITY
FINAL_DESIGN_CENTER = PA / SERVER_AGENT
REUSE_CLASSIFICATIONS = REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
REFERENCE_CONFLICT = YES / NO
OPENKORE_BEHAVIOR =
PROJECT_LAST_GOOD =
RATHENA_BEHAVIOR =
CURRENT_PA_BEHAVIOR =
PROJECT_RULE =
LIKELY_REASON =
PA_RECOMMENDED_DIRECTION =
NEEDS_PC_DECISION = YES / NO
```

OpenKore Atlas knowledge is a floor for mature behavior, retry, recovery and
edge-case coverage. PA may improve it when server authority and player-visible
equivalence are preserved. A deviation records `WHY_DEVIATE`,
`WHAT_IS_BETTER`, `SERVER_AUTHORITY_PRESERVED`, `REGRESSION_RISK` and
`RESULT_EQUIVALENT_OR_BETTER`.

### 12A. OPENKORE_REFERENCE_FIRST_HARD_GATE

```text
OPENKORE_REFERENCE_FIRST_HARD_GATE = MANDATORY / BLOCKING
VERSION = V1
```

任何涉及 OpenKore-era gameplay capability、Web gameplay control、Controller、
SERVER_AGENT、Persistent Agent、功能恢復、重構或新增能力的 workline，source edit
前必須完成 `OPENKORE_REFERENCE_GATE_V1.1`，並回報完整 reconstruction evidence。
缺少任一必要欄位時：

```text
OPENKORE_REFERENCE_GATE = FAIL
SOURCE_EDIT = PROHIBITED
```

強制順序：

```text
OpenKore Reference Atlas lookup
→ OpenKore mature behavior
→ Last-Good reconstruction
→ Current Ghost Island behavior
→ REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE mapping
→ GHOST_ISLAND_OPTIMIZATION_REVIEW
→ source edit
```

適用範圍包含 AUTO_FARM、Combat、Target、Loot、Survival、Recovery、Supply、
Fly Wing／Butterfly Wing、SaveMap／LockMap、Buy／Sell／Storage、Kafra、Navigation、
Routing、NPC、Quest、Skill、Equipment、Inventory、Weight、Death、Restart、Reconnect、
Party、Follow，以及控制或呈現上述能力的任何 Web button、API 或 controller action。

`PRE_IMPLEMENTATION_REUSE_GATE` 的 `BUG_FIX`、`MAINTENANCE`、`REFACTOR`、
`OPTIMIZATION` 或既有 implementation exemption，不豁免
`OPENKORE_REFERENCE_FIRST_HARD_GATE`。只要會影響 gameplay semantics、state
machine、authority、control、player-visible result 或 recovery，仍必須完成本
hard gate。純文件、純格式、純 CSS/layout 且不改變上述行為者，才可標記
`OPENKORE_REFERENCE_REQUIRED = NO`。

Worker 在 source edit 前必須回報：

```text
OPENKORE_REFERENCE_GATE =
FEATURE =
OPENKORE_CAPABILITY_EXISTS = YES / NO / UNKNOWN
OPENKORE_EXACT_REFERENCE_FILES =
OPENKORE_EXACT_SYMBOLS =
OPENKORE_CONFIG_KEYS =
OPENKORE_LAST_GOOD_BEHAVIOR =
OPENKORE_TRIGGER_CONDITION =
OPENKORE_STATE_MACHINE =
OPENKORE_SUCCESS_PATH =
OPENKORE_FAILURE_PATH =
OPENKORE_RECOVERY_PATH =
OPENKORE_RETRY_POLICY =
OPENKORE_EDGE_CASES =
OPENKORE_AUTHORITY_BOUNDARY =
CURRENT_GHOST_ISLAND_BEHAVIOR =
BEHAVIOR_DIFFERENCES =
OPENKORE_REFERENCE_VERSION =
OPENKORE_REFERENCE_COMMIT =
OPENKORE_REFERENCE_SOURCE =
OPENKORE_REFERENCE_DATE =
PROJECT_LAST_GOOD_OPENKORE_CONFIG =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_SOURCE =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_VERSION =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_PROVENANCE =
OPENKORE_REFERENCE_INHERITED = YES / NO
REFERENCE_DOSSIER =
```

每個主要行為必須明確分類：

```text
REPRODUCE = 保留 OpenKore 成熟 semantics
ADAPT = 保留 semantics，改由 PA / SERVER_AGENT → rAthena 執行
REJECT_LEGACY = 明確記錄 OpenKore 行為不適用的理由
```

`GHOST_ISLAND_OPTIMIZATION_REVIEW` 必須先回答不可破壞 invariant、PA authority
邊界、可移除的 client／process／file transport、必須保留的 recovery／retry／edge
cases，以及玩家可見結果是否與 OpenKore Last-Good 等價或更好。優化可以判定為
`NO_NOT_NEEDED`，不得為了填欄位而強制改動成熟行為。完成 mapping 前，
禁止以「比較簡單」、「比較乾淨」或「最小版本」作為跳過 reference 的理由。

Web 只能呈現 authoritative state、收集 intent、呼叫 controller、呈現 command／
runtime result。Web 不得自行建立 gameplay semantics。

若 OpenKore 與成熟 rAthena reference 有差異，或 reference 與目前 server
authority 發生衝突：

```text
OPENKORE_BEHAVIOR =
RATHENA_BEHAVIOR =
CURRENT_ARCHITECTURE_CONSTRAINT =
PLAYER_VALUE_IMPACT =
REFERENCE_CONFLICT_RESOLVED = NO
PROJECT_CONTROL_DECISION_REQUIRED = YES
```

Worker 不得自行選擇其中一方。若找不到 reference：

```text
OPENKORE_REFERENCE_GATE = BLOCKED
REFERENCE_NOT_FOUND = YES
SOURCE_EDIT = PROHIBITED
```

任何故意偏離 OpenKore Last-Good behavior 的設計，都必須取得 Project Control
approval，並記錄：OpenKore behavior、Proposed Ghost Island behavior、原因、玩家
價值、architecture gain、new risk 與 rollback path。

Supply 反例固定記錄為：

```text
ANTI_PATTERN_EXAMPLE = PA_SUPPLY_WALKING_REIMPLEMENTATION
```

Supply restoration 必須先重建：

```text
SUPPLY_LOW → RETURN_HOME → BUY → RETURN_FARM → RESUME
```

不得先修 PA walking route，再事後猜測 OpenKore semantics。

相關 workline final report 必須包含：

```text
OPENKORE_REFERENCE_REQUIRED = YES / NO
OPENKORE_REFERENCE_TRIGGERED = YES / NO
OPENKORE_REFERENCE_GATE = PASS / FAIL / NOT_APPLICABLE
OPENKORE_CAPABILITY_EXISTS = YES / NO / UNKNOWN
OPENKORE_REFERENCE_FILES =
OPENKORE_REFERENCE_SYMBOLS =
OPENKORE_CONFIG_KEYS =
OPENKORE_LAST_GOOD_BEHAVIOR =
CURRENT_GHOST_ISLAND_BEHAVIOR =
OPENKORE_BEHAVIOR_COMPARED = YES / NO
BEHAVIOR_MAPPING =
REFERENCE_CONFLICT = YES / NO
REFERENCE_CONFLICT_RESOLVED = YES / NO
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES / NO
OPENKORE_DEVIATION = YES / NO
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES / NO
OPTIMIZATION_APPLIED = YES / NO_NOT_NEEDED
OPTIMIZATION_REASON =
OPTIMIZATION_DIMENSIONS =
OPENKORE_LAST_GOOD_PLAYER_RESULT =
GHOST_ISLAND_CURRENT_PLAYER_RESULT =
EQUIVALENCE_EVIDENCE =
BETTER_DIMENSIONS =
REGRESSED_DIMENSIONS = NONE
UNPROVEN_DIMENSIONS =
RESULT_EQUIVALENT_OR_BETTER = YES / NO
PLAYER_FLOW_EQUIVALENCE = PASS / FAIL / NOT_TESTED
OPENKORE_CORE_ALIGNMENT_VETO = PASS / FAIL
CHANGE_APPROVED = YES / NO
CHANGE_REJECTED = YES / NO
WORKLINE_DONE = YES / NO
```

缺少上述欄位時，`WORKLINE_DONE = NO`。

### 12B. OPENKORE_CORE_ALIGNMENT_VETO

任何 `OPENKORE_REFERENCE_REQUIRED = YES` 的 workline，都必須在 source edit
前與 Project Control acceptance 時完成六問：

```text
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
RESULT_EQUIVALENT_OR_BETTER = YES
```

任一欄位為 `NO`、`FAIL`、`UNKNOWN` 或 `NOT_PROVEN` 時，固定結果為：

```text
CHANGE_APPROVED = NO
CHANGE_REJECTED = YES
IMPLEMENTATION_ACCEPTANCE = FAIL
PRODUCTION_DEPLOY = BLOCKED
WORKLINE_DONE = NO
```

`OPTIMIZATION_APPLIED = NO_NOT_NEEDED` 在 `GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES`
時屬有效結果，不構成否決。`test pass`、`build pass`、`source pass`、較少程式碼、
較簡單實作或模型信心不得覆蓋否決結果。Project Control 必須自行核對 reference、
authority、objective equivalence 與玩家結果 evidence，不能只採用 Worker 自報。

Objective equivalence 必須逐項回報：

```text
PLAYER_VISIBLE_BEHAVIOR = PROVEN / UNPROVEN
SUCCESS_PATH = PROVEN / UNPROVEN
FAILURE_PATH = PROVEN / UNPROVEN
RECOVERY = PROVEN / UNPROVEN
RETRY = PROVEN / UNPROVEN
RESTART_SAFETY = PROVEN / UNPROVEN
RECONNECT_SAFETY = PROVEN / UNPROVEN
AUTHORITY_CORRECTNESS = PROVEN / UNPROVEN
STATE_CONSISTENCY = PROVEN / UNPROVEN
RELIABILITY = PROVEN / UNPROVEN
LATENCY = PROVEN / UNPROVEN
SCALABILITY = PROVEN / UNPROVEN
MAINTAINABILITY = PROVEN / UNPROVEN
```

`REGRESSED_DIMENSIONS` 不得為空值以外的內容。任何 regression 或 critical
dimension 未證明時，`RESULT_EQUIVALENT_OR_BETTER = NO`，並回到 Project Control
決策。第二次 acceptance 必須由 Project Control 獨立重做六問，不得沿用 Worker
結論。

同一 gameplay subsystem 若累計至少兩個 downstream blockers，Project Control
必須執行：

```text
UPSTREAM_ASSUMPTION_RECHECK = YES
DOWNSTREAM_BLOCKER_COUNT =
CURRENT_CONTRACT_REVALIDATED = YES / NO
OPENKORE_LAST_GOOD_RECHECKED = YES / NO
CONTINUE_CURRENT_DIRECTION = YES / NO
```

在 recheck 完成前不得進行第三個下游修補。Recheck 應分類目前實作為
`LEGITIMATE_ADAPTATION / REGRESSION / WRONG_REIMPLEMENTATION / HISTORICAL_WORKAROUND`。

Gate PASS 前只允許 read-only source/log/runtime/historical Git/OpenKore/rAthena
inspection、bounded diagnostic reproduction，以及不改變 gameplay semantics 的
isolated test-only instrumentation。禁止 gameplay source edit、state-machine
redesign、production deploy、runtime mutation、新 gameplay contract 或永久 route/
supply/combat/recovery implementation。

### 13. Mature rAthena Reference Policy

OpenKore 仍是 automation behavior 的主要成熟參考來源；成熟 rAthena
official／community implementation 是重要的 secondary reference，尤其適合
server-side behavior。對 PA 開發，若 rAthena ecosystem 已有成熟 server-side
實作，必須在重新設計前先研究。

Reference scope 包含：behavior、algorithm、state transitions、server-side API
usage、recovery logic、targeting rules、navigation logic、item／equipment
semantics、combat automation、supply automation、edge-case handling。

研究成熟方案 ≠ 直接安裝第三方插件。正式 Runtime Authority 不變：

```text
PA / SERVER_AGENT → rAthena
```

Reference reconstruction 優先考慮：

```text
A. OpenKore mature implementation
B. Mature rAthena official/community implementation
C. Project historical Last-Good / acceptance evidence
D. Current PA implementation
```

這不是「排名決定誰一定正確」。真正流程是 collect mature references → compare
proven behaviors → identify common semantics → map into PA architecture。若
OpenKore 與 rAthena implementation 有差異，不得自行選一邊，必須記錄：

```text
REFERENCE_CONFLICT = YES
OPENKORE_BEHAVIOR =
RATHENA_BEHAVIOR =
CURRENT_PA_CONSTRAINT =
```

再由 Project Control 決定。

License／Code Reuse 規則：允許研究 behavior、architecture、algorithm、state
machine、edge cases 與 data semantics；但直接複製第三方 source code 前必須確認
license。Mandatory：

```text
REFERENCE_LICENSE =
DIRECT_CODE_REUSE_ALLOWED = YES/NO/UNKNOWN
```

若 `LICENSE = UNKNOWN`，則 `DIRECT_CODE_REUSE_ALLOWED = NO`：可以研究行為，但不得
直接 copy source。OpenKore 亦同樣適用。

### 13A. Mature Capability Reuse First

所有 substantial implementation workline 在 SOURCE CHANGE 前必須完成
`MATURE_CAPABILITY_REUSE_FIRST` gate：先查 current project capability、historical
Last-Good、成熟 rAthena server-side capability、OpenKore mature capability 與
Project Control 指定 reference。成熟能力存在時，預設採 `REUSE / PORT / ADAPT`，
不得直接建立第二套核心 engine、planner、state machine、world data 或 recovery
logic。

```text
MATURE_CAPABILITY_REUSE_FIRST = YES
MATURE_REFERENCE_FIRST = REQUIRED
RESULT_EQUIVALENT_OR_BETTER_THAN_MATURE_REFERENCE = REQUIRED
CUSTOM_IMPLEMENTATION_APPROVAL_GATE = REQUIRED
CUSTOM_IMPLEMENTATION_ALLOWED = NO_UNTIL_PROJECT_CONTROL_APPROVES
NAVIGATION_ROUTE_ENGINE_COUNT = 1
PER_MAP_NAVIGATION_HARDCODE = FORBIDDEN
```

Navigation 必須使用 `OPENKORE_NAVIGATION_REUSE_FIRST = YES` 與
`OPENKORE_ROUTE_PARITY_REQUIRED = YES`。OpenKore 保持 runtime 0；
`RUNTIME_REUSE != CAPABILITY_REUSE`。完整 authority boundary、adapter seam、
custom planner migration status 與 adoption audit 見
`docs/architecture/local-hunting-hybrid-architecture.md`。

任何 dispatch 必須記錄：

```text
OPENKORE_EXISTING_CAPABILITY =
OPENKORE_REFERENCE =
OPENKORE_REUSE_SEAM =
CUSTOM_CODE_REQUIRED =
WHY =
```

若 `CUSTOM_IMPLEMENTATION_REQUIRED`，必須同時提供 reuse 不可行原因、架構衝突、
license 狀態、reference capability 缺口，並取得 Project Control 明確批准。

`MATURE_CAPABILITY_DELTA_GATE` 自動套用於新增／替換 capability、behavior、config
semantics、exposed mature-capability UI、exception/recovery 或 mature capability data
model 變更。`REUSE_GATE_INHERITED_FROM` 只有在下列三項均為 `YES` 時有效：

```text
SAME_CAPABILITY_SCOPE = YES
REFERENCE_COVERAGE_STILL_COMPLETE = YES
NO_NEW_CAPABILITY_SURFACE = YES
```

否則必須設定 `DELTA_REFERENCE_AUDIT_REQUIRED = YES`。Web、UI、presentation、
bug-fix、maintenance 或 `KNOWN_IMPLEMENTATION_TASK` 標籤不豁免 capability delta。
適用 workline source change 前必須依 `docs/pre-implementation-reuse-gate.md`
完成 mature reference matrix，且 `MATURE_CAPABILITY_LOSS = NONE`、
`RESULT_EQUIVALENT_OR_BETTER = PASS`；applicable 欄位含 `UNKNOWN` 時不得 PASS。

本節強化既有 `Single Runtime Policy`、`PC-DISPATCH-STANDARD`、
`LAST_GOOD → CURRENT → FIRST_BROKEN_TRANSITION`、Browser UI acceptance、
Git hygiene 與 OpenKore Exit 驗收規則；若文字與既有規則重複，保留原規則，本節只
引用與強化，不取代其中任何一條。

### 13B. RO Ecosystem Reuse First

任何 RO-domain substantial implementation 在 custom implementation 前，必須完成
`ECOSYSTEM_REFERENCE_SWEEP`。適用範圍包含 Navigation、Combat、NPC、Quest、Items、
Skills、Pathfinding、Warp、Kafra、AI、server automation、character lifecycle 與
map/world data。掃描必須先讀既有 project research、historical accepted implementation
與 reference atlas，再依適用性檢查 rAthena source、official docs/wiki、Forum、Issues/PR/
Discussions、mature scripts/config/DB patterns，以及 OpenKore source、tables/data、docs/wiki
與 community-established behavior。

```text
RO_ECOSYSTEM_REUSE_FIRST = YES
REFERENCE_SWEEP_REQUIRED = YES
ECOSYSTEM_REFERENCE_SWEEP_COMPLETED = YES / NO
MATURE_SOLUTION_FOUND = YES / NO / PARTIAL
REUSE_CLASSIFICATION = DIRECT_REUSE / PORT / ADAPTER / INTEGRATION_ONLY /
                        PROJECT_POLICY / CUSTOM_REQUIRED
CUSTOM_IMPLEMENTATION_APPROVED = YES / NO
```

來源層級為 `canonical source/runtime evidence`、`official maintained docs/data`、
`maintainer PR/Issue/technical discussion`、`rAthena Forum/OpenKore community proven
patterns`、`generic external articles`。低層級來源只能發現候選；採用前必須回驗目前
source、runtime authority、Project Last-Good 與 license。`FORUM_POST != CANONICAL_TRUTH`，
但找到成熟解法時不得忽略後自行建立簡化版本，必須追到可 reuse 的 implementation seam。

施工前 worker 必須回報：

```text
PROJECT_EXISTING_CAPABILITY =
RATHENA_SOURCE_CAPABILITY =
RATHENA_DOCS_CAPABILITY =
RATHENA_FORUM_CAPABILITY =
RATHENA_ISSUE_PR_CAPABILITY =
OPENKORE_SOURCE_CAPABILITY =
OPENKORE_DATA_CAPABILITY =
OPENKORE_COMMUNITY_CAPABILITY =
REFERENCE_SOURCE =
REUSE_SEAM =
```

若 `ECOSYSTEM_REFERENCE_SWEEP_COMPLETED != YES`，`IMPLEMENTATION_AUTHORIZATION = NO`。
若既有 research checkpoint 新鮮可用，worker 必須沿用其 provenance；只有 stale、version
mismatch 或缺少必要 evidence 時才能做 targeted incremental research，不得重跑同一問題的
全量搜尋。Navigation 額外要求 rAthena world/map/warp/NPC authority、已知 routing pattern、
OpenKore `MapRoute`/`CalcMapRoute`/`Route` 與成熟 map/portal/NPC/weight/recovery data 一起
納入 reuse evaluation。此規則補充 `MATURE_CAPABILITY_REUSE_FIRST`，不取代 Quest Flow
First、兩個 Reference Atlas、Single Runtime、Synthetic First、nearest legal state、
Browser acceptance 與 Git hygiene。

## rAthena Reference Atlas Lookup Gate

涉及 Quest、NPC、dialogue、OnTouch、hidden NPC、Warp、Map、Mapflag、
Navigation、Save Point、Respawn、Job Change、Item、Inventory、Shop、
Buy／Sell、Kafra、Storage、Combat、Monster／Spawn、Loot／Drop、Skill、
Status Effect、EXP／Job EXP、Party、Guild、Instance、Event／Timer、Script
Engine、Client／CLIF gameplay、Teleport、Fly Wing、Butterfly Wing 或其他
server-authoritative RO gameplay behavior 的 discussion、planning、dispatch、
debugging、implementation、refactor、migration、recovery 與 testing，必須
先使用：

`docs/rathena-reference/reference-index.yml`

```text
RATHENA_REFERENCE_ATLAS_TRIGGER = MANDATORY / BLOCKING
RATHENA_REFERENCE_ATLAS != SOURCE_OF_TRUTH
```

固定 lookup 順序：

```text
RATHENA_REFERENCE_ATLAS_LOOKUP
→ relevant Atlas topic / lookup-playbook
→ exact authoritative rAthena source path
→ Project Last-Good / OpenKore reference（如適用）
→ FIRST_BROKEN_TRANSITION
→ implementation
```

Atlas 是 index／lookup aid，不是 gameplay authority。若 Atlas 與 current
canonical rAthena source、project-specific server rule 或 authoritative config
衝突，記錄 `REFERENCE_ATLAS_STALE_OR_CONFLICTING = YES`，以 current
authoritative source 為準並安排 Atlas correction。只有在
`ATLAS_SEARCHED = YES`、`AUTHORITATIVE_SOURCE_CHECKED = YES`、
`PROJECT_LAST_GOOD_CHECKED = YES` 後，才能回報
`REFERENCE_GAP = CONFIRMED` 並提出 `NEW_IMPLEMENTATION`。

預設只讀 reference-index、相關 topic 與必要的 lookup-playbook，不要求
Worker 閱讀完整 Atlas。F 為 `REFERENCE_MINING_OWNER`，可處於
`ON_DEMAND`、`PROACTIVE_RESEARCH`、`REFERENCE_GAP` 或 `CLOSED_TOPIC`；
F 只做 research、indexing、source mapping、provenance 與 conflict review，
不直接修改 gameplay。優先類別為 P0 debugging／logging／packet／crash、
navigation／warp／portal／pathfinding、monster AI／combat／target／retarget、
item／loot／inventory／storage／weight；P1 reconnect／lifecycle、NPC／Quest、
performance／SQL／timers、client compatibility／PACKETVER；P2 extension、
security 與 exploit mitigation。具體排序以
`docs/reference-mining/research-backlog.yml` 為準。

## Quest Flow First Hard Gate

凡涉及 Quest、任務、NPC、OnTouch、hidden NPC、dialogue、quest state、
Quest Runtime、novice／onboarding、Eden、伊甸園、一轉、二轉、轉職、
event quest、quest navigation、quest recovery 或 automatic questing 的
discussion、planning、dispatch、debugging、implementation、refactor、
migration、recovery 與 testing，必須先讀取：

`.agents/skills/quest-flow-first/SKILL.md`

固定順序：

```text
RATHENA_REFERENCE_ATLAS_LOOKUP
→ QUEST_FLOW_FIRST_HARD_GATE（如 Quest）
→ OPENKORE_REFERENCE_ATLAS_LOOKUP（如適用）
→ OPENKORE_REFERENCE_GATE（如適用）
→ PROJECT_LAST_GOOD_MAPPING
→ CURRENT_QUEST_RUNTIME_MAPPING（如 Quest）
→ CURRENT_RUNTIME_MAPPING（非 Quest）
→ FIRST_BROKEN_TRANSITION
→ REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
→ implementation
```

Quest work 的完整順序為：

```text
RATHENA_REFERENCE_ATLAS_LOOKUP
→ QUEST_FLOW_FIRST_HARD_GATE
→ OPENKORE_REFERENCE_ATLAS_LOOKUP（如適用）
→ OPENKORE_REFERENCE_GATE（如適用）
→ PROJECT_LAST_GOOD_MAPPING
→ CURRENT_QUEST_RUNTIME_MAPPING
→ FIRST_BROKEN_TRANSITION
→ implementation
```

在正常玩家流程、rAthena server authority、互動類型、歷史 Last-Good、
現有 Quest Runtime 與 `FIRST_BROKEN_TRANSITION` 尚未證明前，
`GAMEPLAY_SEMANTIC_IMPLEMENTATION = BLOCKED`。此規則同時適用 Project
Control 與 Worker，且不把 Player Web 手動控制當成 Quest Runtime 執行前提。

每個 Quest dossier 必須標明：

```text
WEB_CONTROL_REQUIRED = YES / NO
SERVER_AGENT_AUTONOMY_ALLOWED = YES / NO
```

`WEB_CONTROL_REQUIRED = NO` 時，通過 Quest Flow First、server authority 與
automation contract 後，SERVER_AGENT 可執行合法的內部導航、搜尋、戰鬥、
對話與恢復步驟。兩個 downstream blocker 後，第三個 gameplay-semantic fix
前必須執行 upstream assumption recheck。

## RO 來源真實性

每項新增或修改的規則，依序查核鎖定版 rAthena `src`、`db/re`、`npc`、`doc`，再查鎖定版 OpenKore、Gravity 官方資料與可重現的 RO 遊戲內行為。每筆正式資料保存來源網址或本機來源、版本、日期、原始效果與實作對照。

UI 採現行重製設計，依使用者確認的功能與視覺需求驗收；原廠樣式還原不再是前置條件。引用既有圖片、音效或 Sprite 時仍須記錄實際來源與使用範圍。

凡涉及 RO 道具、裝備、技能、怪物、NPC、地圖、紙娃娃、繁中名稱或原廠圖片，或使用者要求「原廠」、「正確圖片」、「原廠圖示」、「繁中名稱」、「RO原版」時，必須先完整讀取 `.agents/skills/ro-asset-index/SKILL.md`，並透過集中索引與共用 resolver 取得名稱及資產。

使用者明確指定原廠素材時，須驗證素材來源；一般 UI 工作不要求原廠樣式或原廠資產優先。

來源資料至少保留以下欄位，欄位名稱可依資料格式映射：

```text
sourceGame: rAthena Renewal | OpenKore | Gravity RO
sourceUrl
sourceVersion
verifiedAt
sourceStatus: verified | inferred | user-approved
implementationNotes
```

資料不足時，正式內容保留 `【資料不足，無法確認】`，不把推導值寫成原作規則。需要調整數值時，記錄證據、假設與推導，並標記 `待使用者核准`。介面與文件清楚區分 `原作可確認`、`分析推導`、`使用者核准`。

新增職業、技能、物品、地圖、NPC、任務、掉落、轉職或掛機行為前，先查核來源是否已有原生能力，再決定重用或補接。來源與現行規格衝突時，先停下該項目並建立稽核紀錄。

### 13C. OPENKORE_CAPABILITY_LAYERING_POLICY_V1

```text
OPENKORE_CAPABILITY_LAYERING_POLICY_V1 = ACTIVE
DISABLED_AUTOMATION != DISABLED_OBSERVABILITY
DISABLED_AUTOMATION != DISABLED_TRIGGER_POLICY
DISABLED_AUTOMATION != DISABLED_MAINTENANCE
UNCLASSIFIED_LAYER = 0
NEW_MANUAL_APPROVAL_GATE = NO
```

每個成熟 OpenKore／reference capability family 必須逐層獨立分類：

| Layer | 問題 | 例子 |
|---|---|---|
| `STATE`（Observability） | 需要哪些 authoritative state | weight、max_weight、inventory_slots、inventory_max_slots、HP、SP、ammo legality、current target、route state |
| `TRIGGER`（Policy） | 哪些條件需要介入 | HP／SP 消耗品不足、overweight、inventory full、death、lost target、route stall |
| `ACTION`（Automation） | 授權哪些自動動作 | Supply、AutoStore、AutoSell、Recovery、Fly、Return to town |
| `MAINTENANCE` | 如何回到可運作狀態 | store、sell、purchase、repair／recover |
| `RESUME` | 如何回到原任務 | return to farm、resume parent intent |

每一層的分類只能是 `ALIGNED`、`PARTIAL`、`MISSING`、`GI_EXPLICIT_OVERRIDE`、
`NOT_APPLICABLE` 或 `NOT_IMPLEMENTED_PRODUCT`，並回報：

```text
STATE_AVAILABLE =
TRIGGER_POLICY_AVAILABLE =
ACTION_AVAILABLE =
MAINTENANCE_AVAILABLE =
RESUME_AVAILABLE =
```

禁止下列推論：`ACTION_DISABLED → STATE_NOT_NEEDED`、
`AUTOMATION_DISABLED → TRIGGER_NOT_NEEDED`、
`AUTOMATION_DISABLED → MAINTENANCE_NOT_NEEDED`。整個 family 只有在每一層都各自
成立時才可標 `NOT_APPLICABLE`。

GI explicit override 只作用於它明文指名的 semantic layer。`GLOBAL_AUTOSTORE = NO`
表示 `AUTOSTORE_ACTION = GI_EXPLICIT_OVERRIDE`；weight state、inventory slot state、
overweight trigger、inventory maintenance 與 return／resume 仍逐層分類。
`FLY_WING_CONSUMPTION = NO`、`BUTTERFLY_WING_CONSUMPTION = NO` 只覆寫消耗語意，
Fly state／trigger／action／resume 仍存在。`BULLET_CONSUMPTION = NO` 只覆寫消耗語意：
ammo legality 仍存在，缺少相容彈藥仍可阻擋戰鬥，消耗不足不自動成為 Supply trigger。
Project Control 要停用多個 layer 時，必須逐層寫明。

長時間運作的 capability 以 lifecycle chain 評估，例如
`Loot → Inventory state → Weight／slot threshold → Maintenance decision →
Store／Sell／Supply → Return → Resume`。任一 transition 缺失即
`CAPABILITY_LIFECYCLE_GAP = YES`；單一 action 存在不足以宣告 family `ALIGNED`。

既有 GI override、停用功能或歷史決策可能隱藏依附 layer 時，設
`DEPENDENCY_REAUDIT_REQUIRED = YES`，只做該 family 的 targeted re-audit，不自動重跑
全專案 census。此時 `SINGLE_FIELD_PATCH_WITHOUT_FAMILY_AUDIT = FORBIDDEN`，優先
`CAPABILITY_FAMILY_FIX`。本規則源自 `GLOBAL_AUTOSTORE = NO` 曾被擴大解讀為不需
weight／slot monitoring 與 maintenance，已分類為 `REPEATED_FRICTION = YES`。

下一輪 Weight／Inventory／Maintenance targeted re-audit 的最低範圍：

```text
WEIGHT / INVENTORY  current/max weight, current/max slots, overweight and inventory-full thresholds
ITEM POLICY         keep, sell, store, ignore, equipment protection, rare/valuable protection
AUTOSTORE           trigger, route, storage interaction, deposit policy, failure handling, return/resume
AUTOSELL            trigger, merchant selection, sell policy, unsellable handling, failure handling, return/resume
SUPPLY              HP/SP/required skill consumables, trigger, return, resume
LOOT                acquired item, inventory capacity, weight, maintenance escalation
AMMO / REQUIRED     legality, depletion, required consumable, nonconsumable GI overrides
RECOVERY            death, HP/SP recovery, maintenance ownership, resume
NAVIGATION          maintenance interrupt, parent intent preservation, return to origin/farm, resume
FLY / BUTTERFLY     state, trigger, action, GI nonconsumable override, resume
```

Maintenance capability 必須可被未來 `Life Director / Social Director → intent →
Persistent Agent → maintenance capability → rAthena authority → Event Ledger` 重用，
不得建立第二套 runtime engine。

成熟語意已知、authority 與 security boundary 不變、沒有新 gameplay engine，且目前
workline 已擁有該 capability family 時，Worker 在原視窗完成逐層分類與修正，不新增
Project Control 核准。只有真正的產品語意不明確才回 Project Control。
