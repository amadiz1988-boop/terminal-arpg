# G8L-24 Service Restore Identity V1

本輪依使用者重新開窗指示續作，來源基線為 PC 已接受的 G107 Web `999819fd4ffd69d844f8d353f032e8a3f27806ce`。只修共同 Service Entry，保留 G108 產品 scope 與 G104 Production HOLD。

```text
WORKLINE_ID = G8L-24 / KRM SERVICE ENTRY V2
RETURN_ID = G8L24-RESTORE-IDENTITY-20261003-v1
CURRENT_PHASE = SOURCE_FIX_PUBLISHED / SHARED_DEBUG_GATE_BLOCKED / PC_REVIEW_PENDING
CURRENT_BATON_OWNER = UNKNOWN; 原有 durable state 未改動，未推定 ownership transfer
PROJECT_CONTROL_ACK_RECEIVED = NO
LAST_GOOD = G107 accepted source999819fd; existing Service Entry tests; unchanged restore lineage from b54bdedf
CURRENT = source correction eb29e0b7; bounded source76 PASS; isolated actual app Browser16 PASS
ROOT_CAUSE = bootstrap header carries charId before lastState/controller identity; queued tab click rereads invalid getter and consumes one-time restore marker
FIRST_BROKEN_TRANSITION = applyGameEntryBootstrap -> setCharacterHeader -> ServiceEntryContext.restore -> queued click -> enter reads invalid identity -> SERVICE_CHARACTER_UNAVAILABLE
CHARACTER_IDENTITY_READY_SEAM = existing setCharacterHeader render notifications after authoritative lean/full state assigns lastState; getServiceEntryIdentity must match exact restore charId
RESTORE_TRIGGER_BEFORE = first bootstrap header immediately schedules persisted service tab click
RESTORE_TRIGGER_AFTER = existing restore(charId) retains pending view; matching authoritative getter schedules one callback with a second identity check
FIX = existing render-driven readiness gate; bounded failure deadline; settled view lookup by original commandId; current receipt/controller/service readback validation
MINIMAL_FIX = two shared Service Entry modules; extend existing context/session and actual app fixture tests
FIXED_TIMEOUT_USED = NO for readiness; 12000ms failure deadline only, which never dispatches a service command
DUPLICATE_COMMAND = NO in bounded source and isolated Browser evidence; live Native NOT_RUN
RESTORE_EXACTLY_ONCE = PASS in bounded source and isolated Browser evidence
SAME_MAP_NO_ANIMATION = PASS for validated SAME_MAP receipt in source/isolated actual app fixture
CROSS_MAP_PRESERVED = PASS in source tests; pending original ID retains full transition and authoritative arrival/readback checks
DESKTOP_REAL_APP = ISOLATED_PASS 8 steps at1440x900; actual app.js and generated actual index shell
MOBILE_REAL_APP = ISOLATED_PASS 8 steps at390x844; actual app.js and generated actual index shell
CONSOLE_ERRORS = 0 in final isolated Browser fixture
HORIZONTAL_OVERFLOW = NO in final desktop/mobile assertions
BF_CACHE = PASS for persisted-event branch in component and actual app event replay; browser cache eligibility NOT_MEASURED
TESTS = source76/76 PASS; isolated actual app Browser16/16 PASS; baseline reproduction1/1 expected FAIL with SERVICE_CHARACTER_UNAVAILABLE
SOURCE_PASS = PASS
BACKEND_PATH = SYNTHETIC_TRANSPORT_ONLY
LIVE_ACCEPTANCE = NOT_RUN; Production HOLD; no Native/gameplay claim
PRODUCTION_PASS = NOT_PROVEN
FILES_CHANGED = service-entry.mjs; service-entry-session.mjs; test-service-entry-context.mjs; test-service-entry-web.mjs; test-world-tree-real-app-browser.mjs; world-tree-browser-fixture.mjs; registry delta; this report
WEB_SOURCE_SHA = eb29e0b7a741c43000e45dac61cba2e38377634f
NATIVE_SOURCE_SHA = 18e7572ba0b2bfe7263193a043fb30bde0af2206 observed canonical checkout HEAD; read-only; PC accepted G107 reference10572b3f01db90cbffe35b14f024608a684bab9f retained
GIT_CHECKPOINT = codex/g8l24-service-restore-identity-v1 / eb29e0b7a741c43000e45dac61cba2e38377634f; report commit published separately
REMOTE_EXACT = PASS for source checkpoint: non-force push; fresh fetch; local/remote-tracking/ls-remote same full SHA; final report head recorded in Linear return event
G108_FILES_TOUCHED = NO for product files; actual app.js/index.html and Native untouched
G104_TOUCHED = NO; admission/executor/authority/lease/ref unchanged
PRODUCTION_TOUCHED = NO
OPENKORE_STARTED = NO
CANONICAL_REFS_MOVED = NO; dedicated candidate branch only
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; same PA/rAthena entry authority
BOUNDED_BLOCKERS_RESOLVED_IN_PLACE = bootstrap identity race; READY view reactivation; fixture local public asset root; missing skill fixture index
PROJECT_CONTROL_STOP_TRIGGERED = YES for final acceptance only; shared checker baseline has two unrelated untracked registered tools
PROJECT_CONTROL_STOP_REASON = shared registry checkpoint is mixed; storage-budget-guard and unified-incident-bundle source ownership outside G24
USER_MANUAL_ACTION_REQUIRED = NO for source/tests; PC source review and shared registry correction required before READY
READY = NO
DONE = NO
READY / DONE = NO / NO; SOURCE_FIX_PASS_AND_PUBLISHED, shared mandatory checker remains FAIL
NEXT_ACTION = PC review exact source checkpoint; integrate registry delta without replacing existing table; resolve its two pre-existing untracked-path failures; rerun checker --final; G108 semantically integrates this seam; G104 HOLD preserved
SYNTHETIC_FIRST_TRIGGERED = YES
DIAGNOSTIC_SOURCE = accepted G107 real-app failure; exact bootstrap call chain; original source replay in existing DOM diagnostic
ACTION_TRACE = deterministic Browser identity gate plus fixture entryPosts/pollIds/executions; live cross-layer trace NOT_RUN
SCENARIO = existing Service Entry context/session and actual app fixture; current runner --help has no restore scenario
SCENARIO_RESULT = PASS for isolated restore coverage
TRACE_PROPAGATION_GAP = UNKNOWN for live Native; no fabricated correlation
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = service-entry-restore-v1
DEBUG_TOOL_COMMAND = node --test C:/Users/Administrator/.codex/worktrees/g8l24-service-restore/terminal-arpg/scripts/test-service-entry-context.mjs C:/Users/Administrator/.codex/worktrees/g8l24-service-restore/terminal-arpg/scripts/test-service-entry-web.mjs C:/Users/Administrator/.codex/worktrees/g8l24-service-restore/terminal-arpg/scripts/test-world-tree-entry.mjs
DEBUG_TOOL_RESULT = PASS source76 and isolated actual app16; full registry validation FAIL separately
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/.codex/visualizations/2026/10/03/01a10013-6127-7372-b3fb-e94b222f3c2e/g8l24-restore/source-tests.txt; browser/final/evidence.json; baseline-reproduction.txt; shared-registry-registration.json
DEBUG_TOOL_GAP_ID = GAP-G8L107-SERVICE-RESTORE-IDENTITY-TIMING
DEBUG_TOOL_GAP_RESOLUTION = existing bounded tools extended; exact tool/gap rows added to shared registry with previous rows byte-semantically preserved; portable candidate delta committed
DEBUG_TOOL_REGISTRY = FAIL; storage-budget-guard-v1 scripts/storage-budget-guard.mjs and unified-incident-bundle-v1 ops/server-reliability/incident-bundle.mjs are untracked in shared checkout
DEBUG_TOOLING_MANDATORY_V1 = FAIL; fragment is a delta, never a substitute full registry
DEBUG_TOOL_CHECK = PASS sha256:8c6793f3f9e6d6a2
```

7 個 source/test/registry-delta 檔案共 235 additions／34 deletions，另加本報告。共用 canonical registry 只增加本線兩筆列；原有 mixed changes 未 stage／commit，其完整性證據保存在本機。工具缺口 CLOSED 只表示診斷覆蓋已建立，G8L-24 completion 與 PC ACK 保持未完成。

驗收對照：

| 使用者項目 | 本輪證據與層級 |
| --- | --- |
| 1 fresh load | Component 與 actual app shell 無 persisted view，activation=0 |
| 2 Merchant | Component delayed identity，單次 restore |
| 3 Storage | Component KAFRA，同一 seam |
| 4 Refine | Component REFINE，同一 seam |
| 5 Card Synthesis | Component CARD_SYNTHESIS，共同 entry seam；Native admission 維持 G104 gap |
| 6 identity never ready | Component 觸發原 12000ms failure-deadline callback，無 command；未縮短正式 timer |
| 7 character switch | Component queued callback 前後 exact-char checks，舊 view 保留，無新角色 activation |
| 8 pending command | Session／pagehide 舊測試沿同 ID 查詢，無新 POST；actual app transaction pending refresh 亦保留原 ID |
| 9 READY persisted view | Session 與 actual app refresh 重讀原 receipt/current readback，entryPosts 不增加 |
| 10 pagehide/pageshow | Component 與 actual app event replay |
| 11 BFCache | persisted-event branch 單次 restore，無 duplicate surface；原生 cache eligibility 未量測 |
| 12 desktop shell | actual app 1440x900，8 steps |
| 13 mobile shell | actual app 390x844，8 steps |
| 14 console | 最終 fixture console error=0 |
| 15 overflow | 兩個 viewport 的 document.scrollWidth <= innerWidth |
| 16 same-map Hub | Source與 actual app fixture 的 Native-shaped SAME_MAP receipt，無 Heimdall presentation |
| 17 cross-map pending | Source 使用原 intent/ID，FULL film＋authoritative receipt/readback gates |

Browser 使用既有 runner 的 `--restore-only`，既有 generator 只在自己的 temporary tree 產生測試服務 A。實際 app.js 未修改；index 的正式 source 未修改；零新產品核心。fixture 使用本機 canonical `public` 為唯讀資產來源，未複製 runtime。缺少的私有圖片／影片仍列在 evidence.missingAssets；技能圖檔使用明列的空 fixture index。資產完整性、真實世界 cooldown／teleport、Native exactly-once 與 Production 效能均未宣稱 PASS。

重播命令與環境：

```text
PLAYWRIGHT_MODULE = C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright
WORLD_TREE_FIXTURE_PUBLIC_ROOT = C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/public
node scripts/test-world-tree-real-app-browser.mjs --restore-only --output <non-production-evidence>
```

容量 preflight 分別通過 worktree 128MiB 與 Browser output/temp 64MiB 預估。測試 finally 關閉各自 browser/server 並清理 temporary tree；final evidence.tempCleanup=true。沒有 Native build、第二套遊戲 runtime 或 gameplay acceleration。

Review 處置：

| # | Finding／證據 | 處置 | 理由 |
| --- | --- | --- | --- |
| 1 | baseline replay 重現 SERVICE_CHARACTER_UNAVAILABLE | FIX_MINIMAL | 重用既有 render readiness seam |
| 2 | 原 READY 清掉 lookup identity，refresh 再 activation | FIX_MINIMAL | 保存查詢 ID，重讀 receipt/readback，無新 activation |
| 3 | restore controller 不可用仍可送新 entry | FIX_MINIMAL | 限 restoration path 的 current controller gate |
| 4 | 第一個 Browser attempt 缺 paperdoll bytes，selection 失敗 | FIX_MINIMAL | fixture 改用既有本機唯讀 public root；產品素材未改 |
| 5 | full G107 A+B 的 B confirmation disabled | RETURN_TO_USER | 超出 G24；attempt2 FAIL 保存，未調查或修正 B 產品／資料規則 |
| 6 | shared checker 兩支已登記工具未 tracked | RETURN_TO_USER | 既存 mixed/source-owner 邊界；未 stage 其他工作線 |
| 7 | private media/artwork 與原生 BFCache eligibility 未量測 | NO_FIX | 來源與 scope 明列，fixture PASS 只涵蓋 restore UI wiring |

OpenKore gate 重用 `docs/openkore-reference/reference-index.yml` topic40 與 `docs/reference-mining/topics/reconnect-session-character-lifecycle.md`：ADAPT authoritative state loaded before owned-phase restore，REUSE exact commandId reconciliation，保留 PA/rAthena authority。locked reference51de1ddfc4449ae5217f6886de702f87ca934030 屬歷史參考；本輪依 current local `process_service_enter` 與 `serviceEntryReady` 檢查權威契約。完整施工前 gate 記錄位於本機 evidence/reference-gate.txt。

G108 接線：沿用 `ServiceEntryContext.restore(charId)` 和 generated kind/binding；新 Job Change 的正式 admission／kind 由 G108／Native owner 提供。HUB_DIRECT parser、750ms server activation cooldown、250ms polling 的正式 semantic port 維持 G108 owner；本線不合併舊 candidate，也不改 BUY／SELL／storage／refine／card／job transactions。
