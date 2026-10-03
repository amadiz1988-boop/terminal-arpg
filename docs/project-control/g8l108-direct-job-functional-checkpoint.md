# G8L-108 功能來源交接點

使用者要求先實作功能，進入 UI 階段時停下來切模型。本交接點停在該界線。
附件沒有正式一轉／二轉 Base Lv、Job Lv 數值；Native 表格維持未啟用。

```text
CURRENT_PHASE = FUNCTION_SOURCE_CHECKPOINT / WAITING_UI_MODEL_AND_LEVEL_DECISION
REBASE_BASE_WEB = 999819fd4ffd69d844f8d353f032e8a3f27806ce
REBASE_BASE_NATIVE = 10572b3f01db90cbffe35b14f024608a684bab9f
FAST_PATH_PORTED = YES; minimal semantic port, no wholesale merge/cherry-pick
HUB_DIRECT = SOURCE / EXTRACTED_COMPONENT_PASS
COOLDOWN_MS = 750; Web history admission and Native durable CAS
MERCHANT = ENTRY_COMPONENT_PASS / WEB_TRANSACTION_COMPONENT_PASS
STORAGE = ENTRY_COMPONENT_PASS / WEB_TRANSACTION_COMPONENT_PASS
REFINE = ENTRY_COMPONENT_PASS / WEB_TRANSACTION_COMPONENT_PASS
CARD_SYNTHESIS = EXACT_ENTRY_COMPONENT_PASS; formal Native/KRM admission remains G104
JOB_CHANGE = FUNCTIONAL_SOURCE_AND_COMPONENT_PASS; product threshold table disabled
CROSS_MAP_PRESERVED = SOURCE / EXTRACTED_COMPONENT_PASS
NPC_DISTANCE_REQUIRED_IN_HUB = NO
CHARACTER_MOVED = NO in extracted Hub switch checks; LIVE_NOT_MEASURED
DESKTOP_BROWSER = NOT_RUN; user requested stop before UI
MOBILE_BROWSER = NOT_RUN; user requested stop before UI
WEB_SOURCE_SHA = 60502b2e0c815d7d2c731b5ab9d6117025c72358
NATIVE_SOURCE_SHA = 745504b9f0c0981299fdd31339cb24a3f53b8cb5
REMOTE_EXACT = PASS for both pushed source commits; report head is recorded by final remote receipt
TESTS = Web 159 component PASS; Native 36 job / 85 entry / 58 CPP / 56 SQL PASS; two actual translation-unit syntax PASS
FILES_CHANGED = Web 14 / Native 19 exact tracked source, test and documentation files
GIT_CHECKPOINT = YES; isolated feature branches on accepted G107 bases
G106_GAP_TOUCHED = NO
G104_TOUCHED = NO
PRODUCTION_TOUCHED = NO
READY / DONE = NO / NO
PROJECT_CONTROL_ACK_RECEIVED = NO for this new checkpoint
```

```text
JOB_CHANGE_MODEL = SIMPLE_WORLD_TREE_NPC_DIRECT_CHANGE
JOB_CHANGE_NPC = G8L_HubJobChange
JOB_CHANGE_RULE_AUTHORITY = rAthena; conf/world_tree_job_change.json
ELIGIBILITY_FIELDS = CURRENT_JOB + BASE_LEVEL + JOB_LEVEL
SKILL_POINT_REQUIRED = NO
QUEST_REQUIRED = NO
MATERIAL_REQUIRED = NO
EXAM_REQUIRED = NO
MAZE_REQUIRED = NO
FIRST_JOB = SIX_ORDINARY_JOB_ROWS_DRAFT; levels pending user decision
SECOND_JOB = TWELVE_BRANCH_ROWS_DRAFT; levels pending user decision
FUTURE_JOB_EXTENSIBLE = YES; add approved rule rows without another controller
DIRECT_JOB_CHANGE = EXISTING_pc_jobchange; actual executor not run live
EXACTLY_ONCE = COMPONENT_PASS; persistent command CAS, no ambiguous replay; live durability not measured
READBACK = SOURCE_AND_COMPONENT_PASS; receipt + resulting job + fresh revision
SAME_MAP_FAST_PATH = SHARED_HUB_DIRECT; no separate job navigation
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS at source architecture layer; existing PA/rAthena executor
```

## 實作與保留範圍

Native 新增 server 規則表、policy／runtime adapter、headless dispatcher、單一
Hub NPC 與 script builtins。Web 新增 Native 選項投影、intent／收據／讀回契約
與防重複送出的交易 session，沿用 ownership transport 與 command ledger。
正式授權清單仍要明列 exact NPC；此交接點沒有更改 runtime 環境或擴權。
擴充職業未列入本次草稿；只列附件明列的六種普通一轉及其普通二轉分支。

G107 generator、shared Web core、Native generated registry 與 World Tree Skill
保留。已由 generator 更新三個非 UI 產物，檢查全部 NOOP；HTML 的 tabs／panels／scripts
三個產生區塊仍待 UI 階段。`index.html`、`app.js`、CSS 未修改。
跨地圖流程的既有 animation／teleport／arrival authority 保留。
750ms 只作用於 `service_enter`，BUY／SELL／storage／refine／card／job 確認交易不套用。
Hub 同圖遠距離使用同一條服務路徑；仍驗證 exact NPC、位置、地圖與 formal allowlist。
legacy Quest、Assassin／Rogue／Knight scripts 與歷史 vertical slice 未刪除。

本次尚未施工世界樹 Web 入口、頁籤改名、轉職選擇／確認畫面、桌面／手機 Browser；
新角色南門出生與直接 Auto Farm 的 G108 決策保持，未在本交接點新增其施工。
NPC 的同步 script 回傳與 headless durable command receipt 是不同證據層，詳見 Native contract。

## 驗證

| 範圍 | 結果 | 證據層 |
| --- | --- | --- |
| Web job-change contract/session/readers | 20 PASS | component，無 Browser／network runtime |
| Web service-entry admission／session | 19 + 45 PASS | component |
| G107 shared service core | 19 PASS | component |
| Web Merchant／Kafra／Refine | 9 + 15 + 32 PASS | component |
| Native job policy／adapter／dispatcher | 36 PASS | 真實 source 抽取，world／SQL／pc_jobchange doubles |
| Native shared service entry | 85 PASS | 真實 source 抽取，world／SQL doubles；五服務測試 allowlist |
| Native durable entry admission | 58 C++ + 56 SQL PASS | source 抽取與記憶體 SQLite predicate；非 MariaDB locking |
| script.cpp、persistent_agent.cpp | PASS | 實際 Release\|x64 include／define，MSVC 語法檢查；非 binary link |
| 非 UI generator 產物 | 3 NOOP，0 error | source check；3 UI blocks UPDATE deferred |
| Card pool bytes/provenance | FAIL at current Windows checkout | Git baseline blob 符合 provenance，工作樹 CRLF bytes 不符；兩檔 diff 空白 |
| 真實 Native／MariaDB／TEST_PLAYER／Browser | NOT_RUN | 未啟動 runtime、未取得玩家流程 PASS |

Web 合計 159 項 PASS。Native 分開記錄 36、85、58、56，不將 doubles 計入 live proof。
A～F 的職業／門檻選項與拒絕、K 的重複確認、L 的共享同圖路徑均有 component 檢查。
G～J 只證明 policy inputs 與 dispatcher 沒有 skill／Quest／material／舊任務條件；
真實 `pc_jobchange` 與 unspent skills 的玩家流程尚未量測。
fixture 的 10/10、40/40 是 TEST_ONLY 數值，沒有設定到正式 rule table。
TEST_ACCELERATION = NO；無真實角色狀態加速，僅 component doubles。

測試命令：`node scripts/test-job-change-service.mjs`、`node scripts/test-service-entry-admission.mjs`、
`node scripts/test-service-entry-web.mjs`、`node scripts/test-world-tree-service-core.mjs`、
`node scripts/test-merchant-web.mjs`、`node scripts/test-kafra-web.mjs`、`node scripts/test-refine-web.mjs`。
Native Python runners：`tools/pa-command-contract/test-job-change.py`、`test-service-entry.py`、
`test-service-entry-abuse.py`，皆以 `--output <fresh evidence dir>` 執行。
fixture 預算 20MiB、最多三次；已保存 guard，成功後清除本工作自有 exe／obj／cmd。

LOCAL_EVIDENCE = C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change

## Review 處置

| finding | 證據 | 處置 | 理由 |
| --- | --- | --- | --- |
| Native snapshot uint32 初始化 int 造成實際編譯失敗 | native-syntax-2 compiler errors | FIX_MINIMAL | 明確轉型後 native-syntax-3 PASS |
| 舊 entry fixture reset 後引用失效 | entry-component-2 failed check | FIX_MINIMAL | 重新綁定 reset 回傳；85 checks PASS |
| 舊 8 秒 admission fixture 時間仍殘留 | admission-component-1 failure | FIX_MINIMAL | 調整 749／750ms 邊界與延遲 accepted_at；58+56 PASS |
| read-model 不可用仍能執行新交易 | dispatcher source review | FIX_MINIMAL | mutation 前沿用既有 read-model availability guard；36 checks PASS |
| 草稿含未由附件明列的 expanded 初職 | rule table review | FIX_MINIMAL | 收斂到六個普通初職，expanded 留待正式資料決策 |
| Card synthesis raw bytes hash 與 provenance 不符 | card-provenance-evidence.json | RETURN_TO_USER | G107 已存在的 checkout 差異，G104 准入與 bytes 保持 |
| 現行 debug registry 兩支未 tracked 工具及未登記的 G106 admission gap | debug-registry-check.json、debug-final-check.json | RETURN_TO_USER | 保持 current full registry 與 G104-owned admission；不將此錯誤當作 PASS |
| 缺正式 level 數值與 UI model | 兩份附件與使用者停止線 | RETURN_TO_USER | rule table 未啟用，等待使用者決定 |
| character save／restart durable reconciliation 未測量 | chrif_save 為既有非同步保存路徑 | NO_FIX | 保留既有 authority；本輪無 live 授權或部署，不宣稱 durability PASS |

## 偵錯與復用記錄

```text
LAST_GOOD = accepted G107 baselines plus PC-accepted Hub semantics
CURRENT = isolated functional source checkpoint; thresholds/UI/admission/live pending
FIRST_BROKEN_TRANSITION = PC accepted PA approach/proximity, 8000ms entry cooldown, 1000ms Web polling
ROOT_CAUSE = existing service-entry-only gates and polling delay, as accepted by PC attachment
MINIMAL_FIX = shared Hub direct port + Native policy wrapper + existing command ledger/readback
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = command-contract-parity
DEBUG_TOOL_COMMAND = node scripts/diagnose-command-contract-parity.mjs --action service_job_change --native-contract C:/Users/Administrator/.codex/worktrees/g8l108-direct-job-native/conf/persistent_agent_commands.json --dashboard C:/Users/Administrator/.codex/worktrees/g8l108-direct-job-web/ops/ro-stack/dashboard.mjs --json
DEBUG_TOOL_RESULT = BLOCKED; static analyzer INCONCLUSIVE on helper-built payload, no live scenario run
DEBUG_TOOL_EVIDENCE = LOCAL_EVIDENCE/command-contract-parity.json; debug-registry-check.json; component receipts
DEBUG_TOOL_CHECK = FAIL; two untracked tool paths and referenced G106 admission gap absent from current debug registry; no final PASS digest claimed
PRE_IMPLEMENTATION_REUSE_GATE = NOT_RECORDED_BEFORE_PATCH; bounded source review recorded below without retroactive PASS claim
REFERENCE_GATE = BLOCKED for full runtime/UI equivalence; existing primitive/source references reused
```

施工前曾查 existing project／rAthena `pc_jobchange`、原有 `jobchange` builtin、
`ra-npc-dialog` registry、OpenKore NPC/dialog reference；未產出 evaluator 的正式 gate receipt。
此缺漏留在交接點，未回填成施工前 PASS。未新增 dependency 或第二套 job engine。
Native 內部 GPL core 沿用同一授權範圍；current source 高於 historical reference。
Card／Quest 舊能力維持 source，產品 eligibility 的刪減有使用者 FINAL OVERRIDE 為來源。

續作：確認一轉／二轉四個等級值，切 UI 模型，在此 Web／Native worktree 繼續；
處理 Web 入口與 generated UI blocks，補真正 Browser／headless Player／durable readback 驗收。
部署、restart、reload、lease、canonical ref move、第二套 map-server、OpenKore 均維持禁止。
G104 HOLD 與 `GAP-G8L106-KRM-HUB-CARD-SYNTH` 保持。
