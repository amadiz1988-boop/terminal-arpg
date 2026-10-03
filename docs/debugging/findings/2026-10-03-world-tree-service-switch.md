# CI-824-TW World Tree Hub service switch source return

日期：2026-10-03。WORKLINE = WORLD_TREE_HUB_SERVICE_SWITCH_V1。
本報告涵蓋 source、offline Native 與隔離 Browser fixture，等待 Project Control ACK。

CURRENT_PHASE = SOURCE_VALIDATED_RETURN_PENDING
ROOT_CAUSE = A PA_MOVE_TO_NPC + B NPC_RANGE_GATE; existing 8000ms entry cooldown; C fixed 1000ms Web command polling
FIRST_BROKEN_TRANSITION = tick_service_entry -> unconditional service_approach_ready -> quest_walk_toward; after Native fix, pending command -> Web wait(1000)
EXACT_CALL_CHAIN = service-entry.mjs enter -> ServiceEntrySession.enter -> ownership/controller -> POST ownership/commands -> queueServiceEntryCommand -> queueOwnershipCommand -> process_service_enter -> persistent_agent_state_start_service -> service_entry_admission -> tick_service_entry -> persistent_agent_state_complete_service -> export_runtime_live_status -> command receipt + service snapshot/controller readback -> serviceEntryReady -> READY -> mount
DISTANCE_REQUIRED_BEFORE = YES; distance_bl <= 4; otherwise bounded quest_walk_toward
HUB_FAST_PATH_IMPLEMENTED = YES; service_enter readiness only
FAST_PATH_MAP = g8l_hub
FAST_PATH_ALLOWED_NPCS = MERCHANT/G8L_HubMerchant; REFINE/G8L_HubRefine; KAFRA/#G8L_HubStorage; exact pre-existing Native admission required
COOLDOWN_MS = 750
COOLDOWN_AUTHORITY_LAYER = Native state-row CAS transaction + DB accepted_at/requested_at history; Dashboard durable pre-admission check retained
SERVICE_SWITCH_BEFORE_MS = ISOLATED_BROWSER: Merchant/Refine/Storage 1025.4..1036.6; Native offline fixture clock 500
SERVICE_SWITCH_AFTER_MS = ISOLATED_BROWSER: Merchant/Refine/Storage 273.9..287.3; Native offline fixture clock 250
CHARACTER_MOVED_DURING_SWITCH = AFTER NO; compiled Native walks=0, warps=0; coordinates remain (10,10)
MERCHANT = SOURCE + EXTRACTED_NATIVE + BROWSER_FIXTURE PASS
REFINE = SOURCE + EXTRACTED_NATIVE + BROWSER_FIXTURE PASS
STORAGE = SOURCE + EXTRACTED_NATIVE + BROWSER_FIXTURE PASS
CARD_SYNTHESIS = WEB_SOURCE_SEAM PASS; Web transactions/pending readback regression PASS; formal Native/Hub integration remains G104 dependency
OUTSIDE_HUB_BEHAVIOR = PRESERVED; cross-map teleport + bounded NPC approach + full Web film; no Hub direct receipt from outside origin
NON_ALLOWLIST_NPC = REJECTED; exact NPC/map admission, subtype, position and current lifecycle checks retained
EXACTLY_ONCE_PRESERVED = PASS_IN_SOURCE_AND_OFFLINE_TESTS; command ID replay, queued-only entry rejection and transaction receipt code retained
PENDING_VERIFICATION_PRESERVED = PASS_IN_SOURCE_AND_OFFLINE_TESTS; failed completion remains ACCEPTED/ready=false; card ambiguous submit/readback tests pass
TESTS = Web node tests 173/173 (plus Card Synthesis custom 15/15); Native entry 78/78; Native admission C++ 63/63 + SQL predicates 67/67
BROWSER_FIXTURE = PASS; 1440x900 and 390x844, 16 service controls + 6 burst scenarios; x1/x5/x10 each produces one entry POST
FILES_CHANGED = Native 5 files; Web code/tooling 10 files; this evidence report
SOURCE_SHA = WEB_CODE 3f5ce73e8005c5829518da77e895ffd3cf3d1eea; NATIVE 18e7572ba0b2bfe7263193a043fb30bde0af2206
REMOTE_EXACT = BOTH CODE COMMITS VERIFIED BY NON_FORCE_PUSH + FRESH_FETCH + LS_REMOTE_EXACT
PRODUCTION_TOUCHED = NO
CANONICAL_REFS_MOVED = NO; only new codex candidate branches advanced; prior Web and Native branch commits retained
READY / DONE = SOURCE_READY_FOR_PC_ACK / NO
NEXT_ACTION = Project Control review and durable ACK; G104 owns Card Synthesis formal admission; no deployment authorization in this workline

LAST_GOOD = Web a6390f40 template candidate; Native 2c111748 canonical source. Existing offline entry suite 67/67 documents SAME_MAP WALK_FALLBACK.
MINIMAL_FIX = Reuse exact Hub admission; skip entry-only approach; 750ms existing durable cooldown; four 250ms local polls followed by 1000ms with original 90000ms wait budget.
LIVE_ACCEPTANCE = NOT_RUN; no MariaDB locking, game runtime, public path, or real Player Web acceptance
SOURCE_PASS = PASS
BACKEND_PASS = EXTRACTED_NATIVE_OFFLINE_ONLY
BROWSER_UI_PASS = ISOLATED_ENTRY_PRESENTATION_FIXTURE_ONLY
PRODUCTION_PASS = NOT_PROVEN
SYNTHETIC_FIRST_TRIGGERED = YES; extracted current Native functions + SQL predicates before Browser
ACTION_TRACE = Fixture command ID -> compiled entry probe receipt -> fresh fixture controller/service snapshot -> visible READY
SCENARIO = Hub Merchant -> Refine -> Storage; Card Synthesis isolated Web source seam; no gameplay --execute
SCENARIO_RESULT = PASS_ISOLATED_ONLY
TRACE_PROPAGATION_GAP = LIVE_NOT_MEASURED
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; same PA executor, state CAS and rAthena authority; no second runtime
LINEAR_SYNC = DEFERRED; no Linear connector available
PROJECT_CONTROL_ACK_RECEIVED = NO

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = world-tree-service-switch
DEBUG_TOOL_COMMAND = node scripts/diagnose-world-tree-service-switch.mjs --entry-evidence C:\Users\Administrator\.codex\visualizations\2026\10\03\01a0ffd8-b1cf-7172-bc8d-77a605e1fe82\hub-service-switch\probe-sequence-after\result.json
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:\Users\Administrator\.codex\visualizations\2026\10\03\01a0ffd8-b1cf-7172-bc8d-77a605e1fe82\hub-service-switch; diagnostic-before.json, diagnostic-after.json, probe-sequence-before/result.json, probe-sequence-after/result.json, native-after/result.json, cooldown-after/result.json, web-final.log, browser-final/result.json, browser-bursts/result.json
DEBUG_TOOL_GAP_ID = GAP-WORLD-TREE-SERVICE-SWITCH

## Exact source pointers

- Native `src/map/persistent_agent.cpp`: `service_entry_npc_valid`, `process_service_enter`, `tick_service_entry`, `service_approach_ready`, `service_entry_receipt`; `src/map/persistent_agent_state.cpp`: `service_entry_admission`, `persistent_agent_state_start_service`.
- Web `ops/ro-stack/dashboard.mjs`: `queueServiceEntryCommand`, `queueOwnershipCommand`; `ops/ro-stack/service-entry-admission.mjs`: `ENTRY_COOLDOWN_MS`; `dashboard/service-entry-session.mjs`: `ServiceEntrySession.enter`; `dashboard/service-entry-contract.mjs`: `parseServiceEntryReceipt`, `serviceEntryReady`.
- No `npc_checknear`, Merchant BUY/SELL, refine execution, Kafra storage execution, transaction exactly-once implementation, or G104 `krm-rollover-admission.mjs` changes.
- Card Synthesis exists in the Web baseline; current canonical Native `service_entry_kind_valid` / fixed Hub endpoint table contains only three kinds. The exact existing `CARD_SYNTHESIS_SERVICE` is used only inside the isolated fixture. This workline does not claim formal Card Native direct activation.

## Measurements and interpretation

The Native probe compiles actual before/after functions with world/SQL doubles. Its clock uses the source 250ms service-tick interval. Before, the walk double advances to a legal NPC approach cell at the second tick; after, no walk callback runs and the first tick completes at the unchanged position. These 500/250ms values describe the deterministic fixture clock, not real walking speed.

Browser uses actual source `service-entry.mjs`, `ServiceEntrySession`, receipt parsing and fresh readback gating, with a small readiness renderer. It replays those three compiled probes through isolated HTTP transport. It verifies entry presentation and control wiring; full Merchant/Refine/Storage/Card product surfaces and real rAthena authority are outside this fixture.

| Service | Desktop before ms | Desktop after ms | Mobile before ms | Mobile after ms |
| --- | ---: | ---: | ---: | ---: |
| MERCHANT | 1030.6 | 279.0 | 1036.6 | 281.0 |
| REFINE | 1035.0 | 285.3 | 1030.1 | 287.3 |
| KAFRA | 1025.4 | 278.3 | 1033.7 | 273.9 |

Card Synthesis fixture is a pre-ready source seam: about 20ms before/after. It does not measure a Native activation or prove G104 admission. No performance threshold was asserted.

Latency heatmap: all four controls are INTERACTIVE/player-visible, OPENKORE dependency NO. Bottlenecks A/B plus C FIXED_DELAY_REFRESH were NOW_FIXABLE and fixed in this candidate. Production T2..T5, clickToAuthority, cold/warm p50/p95/p99, public-network latency and live read-model freshness are NOT_MEASURED. The table has one observation per service/device/version and does not establish a latency distribution. LATER: controlled live acceptance only after release authorization. AFTER_OPENKORE_EXIT: N/A, no runtime dependency added.

The local hint only changes polling cadence. Native receipt, identity, current owner, map, revision, generation, freshness and matching service descriptor still grant readiness. 93 bounded local polls retain the same 90000ms waiting budget as the original 90 polls; Hub-external polling is unchanged. Native remains the cooldown authority; Web request quota remains bounded, transactions do not enter the activation-history check.

## Reference and test starting state

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_ATLAS_TOPIC = NPC_INTERACTION, SHOP_BUY, SHOP_SELL, STORAGE
OPENKORE_ATLAS_SEARCHED = YES
RATHENA_ATLAS_SEARCHED = YES
AUTHORITATIVE_SOURCE_CHECKED = YES
PROJECT_LAST_GOOD_CHECKED = YES
OPENKORE_MATURE_BEHAVIOR_CHECKED = YES
RATHENA_AUTHORITY_CHECKED = YES
CURRENT_PA_CHECKED = YES
OPENKORE_REFERENCE_VERSION = locked OpenKore 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_REFERENCE_FILES = shared docs/openkore-reference/reference-index.yml; npc-dialogue.md; supply.md; locked src/Task/TalkNPC.pm
OPENKORE_REFERENCE_SYMBOLS = TalkNPC ownership/timeout/response/cancel; Native npc_checknear, npc_buylist, npc_selllist, persistent_agent_state_start_service
OPENKORE_CONFIG_KEYS = autoTalkCont, ai_npc_talk_wait_to_answer, storageAuto_npc, sellAuto_distance
OPENKORE_LAST_GOOD_BEHAVIOR = known NPC -> bounded approach -> exclusive interaction -> transaction -> authoritative readback; stale dialogue cancels to parent
CURRENT_GHOST_ISLAND_BEHAVIOR = Hub exact admitted entry intent -> Native readiness -> readback -> Web mount; transactions continue original proximity/permission/item checks
BEHAVIOR_MAPPING = IMPROVE Hub service-entry latency under explicit user map/NPC constraint; REUSE transaction result/readback/ownership/cancel; outside-Hub approach unchanged
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES_IN_SOURCE_AND_OFFLINE_TESTS
REFERENCE_CONFLICT_RESOLVED = YES; user explicitly authorizes this fixed Hub entry deviation
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = YES; Hub approach eliminated and fixed polling wait reduced
RESULT_EQUIVALENT_OR_BETTER = YES_FOR_SOURCE_AND_ISOLATED_ENTRY_SCOPE
OPENKORE_REFERENCE_GATE = PASS_FOR_SOURCE_SCOPE; live player equivalence NOT_TESTED
REFERENCE_MINING_GAP = NO; existing exact Atlas and locked source reused

Renewal decision: current canonical Native PA Hub endpoint table and controlled custom Renewal service entry are source authority; `npc/custom/g8l_service_hub.txt` remains a candidate script with its documented integration gate. Generic rAthena NPC proximity and transaction authority remain active. No script load or configuration change occurred.

Test function: service entry only. Unit/integration starting state: resident SERVER_AGENT owner in g8l_hub with fresh matching revision and admitted NPC descriptors; reject cases exercise stale owner/revision, missing/moved/wrong subtype NPC, map restrictions and legal-cell failure. Browser uses the corresponding isolated read models. TEST_ACCELERATION = NO; no progression, DB or live character setup. Full E2E = NOT_RUN.

## Scope and review disposition

| Finding | Evidence | Disposition | Reason |
| --- | --- | --- | --- |
| Same-Hub service still walks | compiled before probe emits WALK_FALLBACK/walks=1 | FIX_MINIMAL | original latency cause |
| Existing 8-second cooldown | both Native SQL and Web constant | FIX_MINIMAL | explicit user 750ms requirement; reuse existing gate |
| Direct Native readiness still renders at about 1 second | initial Browser 16 controls | FIX_MINIMAL | source fixed polling wait hides faster readiness |
| Card pool hash fails under CRLF checkout | existing 7062d0 vs recorded 84a13e hash | NO_FIX | original tracked LF bytes used for isolated regression; checkout bytes restored; no Card source patch |
| G104 / canonical Native Card admission | exact current endpoint table lacks Card | RETURN_TO_USER | preserve named owner dependency; fixture-only compatibility delivered |
| Fixture readiness text contrast | screenshot inspection | FIX_MINIMAL | fixture-only renderer color; product styling untouched |

Storage preflight: worktree 157972090 bytes and test 209715200 bytes projected; both PASS. Exact generated test .obj/.exe/.cmd files clean in finally; previous runner's three exact intermediates removed after completion. Logs, extracted source, receipts and screenshots preserved. No extra game runtime, OpenKore, lease, reload, restart or deployment was started. Shared canonical Web dirty changes and original worktree template dirty changes were preserved.

The isolated baseline had no debug registry/checker. The added checker is byte-identical Git blob `0d0b88fd39db533abfed8da7fef330607c3f1a2a` from shared canonical HEAD. Its registry is candidate-local; Project Control should add the single tool/gap rows to the shared registry when integrating this patch, preserving all existing rows.
DEBUG_TOOL_CHECK = PASS sha256:5cb946f2766084e9
