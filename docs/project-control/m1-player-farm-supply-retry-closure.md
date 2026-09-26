# M1 SUPPLY_REQUIRED Web retry closure: interface blocked

WORKLINE_ID = M1_PLAYER_FARM_DIRECT_TELEPORT_AUTO_START_V1
CURRENT_PHASE = WEB_SUPPLY_REQUIRED_RETRY_CLOSURE / NATIVE_CONTRACT_BLOCKED

## Evidence and authority boundary

Web baseline: `278bc7dc5b20b99041d14a2d77c20136cc1e611a`.
Native reference: immutable dispatched commit `dd62c0d274c695e599e0757db55d817b96126e6c`, `src/map/persistent_agent.cpp`. No live runtime or DB was read or changed.

The actual Web coordinator and persisted recovery functions were executed in the existing isolated VM fixture. One selection, a Native `SUPPLY_REQUIRED` test response, unchanged revision 7, and two recovery cycles produced **three teleport submissions, zero maintenance entries**. This is a reproduced defect, not a successful feature test. The fixture deliberately models the preflight/result disagreement that exposes the retry path; it does not claim the current Production exporter remains stale after D deployment.

`reconcileRelocations` deletes memory pending on rejected teleport but leaves `relocation-pending.json` for `SUPPLY_REQUIRED`. `reconcilePersistedRelocations` subsequently re-enters `queuePlayerWorldMapTeleport`. `mayRetryFarmSwitch` ignores its revision argument and allows attempts=0/retryAfter=0. The 1000ms relocation observer can therefore repeatedly submit on the same revision when Web preflight allows while Native rejects.

The existing maintenance entry is `queuePlayerWorldMapTeleport`'s preflight branch -> `queueOwnershipCommand(prepare_farm_switch)`. Context is available through `buildCanonicalFarmRules`, `loadNativeSupplyPolicy`, `nativeSupplyServicePlan`, authoritative character Save Point and the authored destination landing. No fabricated shop, policy or route is needed for a destination with a valid authored landing. Native still requires positive `anchorX/anchorY`; a destination lacking that context must retain `WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE`, not use invented coordinates.

## Blocking contract conflict

The dispatched Native candidate explicitly implements:

1. `process_prepare_farm_switch`: accepts the complete Farm context, then sets `m1_switch_active=true` and owns the pending destination.
2. `process_stop_farm`: when `m1_switch_active`, immediately rejects with `SUPPLY_IN_PROGRESS`.
3. `m1_switch_finish_services`: verifies Supply, sets `target_map` from `m1_switch_target_map`, and sets `supply_return_pending=true`.
4. `process_supply_return_pending`: executes authoritative `pc_setpos`, then `activate_farm_runtime(runtime, farm_rules, true)` without a Web resume command.

Therefore a Web-only tombstone cannot prevent this Native-owned return/activation. Waiting for Native to activate and stopping afterward violates the requested zero post-Stop activation contract. Automatically routing more requests into this path before its cancellation contract is ready cannot satisfy CASE 6. Do not mask this with an isolated mock that pretends Native accepts Stop during Supply.

The repeated teleport defect remains **OWNER=A**. The newly demonstrated cancellation/resume interface prerequisite is **OWNER=D**. This workline stops gameplay implementation at the canonical owner boundary. No Native patch, second engine, new command contract or Product-policy relaxation was introduced.

## Result fields

LAST_GOOD = 278bc7dc5b20b99041d14a2d77c20136cc1e611a
CURRENT = RETRY_REPRODUCED / MAINTENANCE_CANCELLATION_CONTRACT_BLOCKED
FIRST_BROKEN_TRANSITION = Native SUPPLY_REQUIRED -> delete memory pending / retain durable intent -> replay original teleport
ROOT_CAUSE = rejected-command handler does not enter maintenance; persisted retry is not revision/result fenced
MINIMAL_FIX = NOT_APPLIED; cancellation/resume interface prerequisite requires D
SUPPLY_REQUIRED_WEB_HANDLER = reconcileRelocations::WAIT_WORLD_MAP_ARRIVAL / WAIT_WORLD_MAP_IDLE
ORIGINAL_TELEPORT_RETRY_SYMBOL = reconcilePersistedRelocations -> queuePlayerWorldMapTeleport
RETRY_TRIGGER = durable intent survives rejected command while memory pending is absent
RETRY_INTERVAL_IF_ANY = existing 1000ms observer; not guaranteed real request latency
RETRY_STATE_KEY = relocation-pending.json + pendingRelocations
RETRY_REVISION_GUARD = ABSENT in mayRetryFarmSwitch
CURRENT_NO_PROGRESS_RETRY_BEHAVIOR = REPRODUCED: 1 selection / 3 submissions / 1 revision
WEB_MAINTENANCE_ENTRY_SYMBOL = queuePlayerWorldMapTeleport preflight branch
COMMAND_CONTRACT = prepare_farm_switch
AVAILABLE_CONTEXT_FIELDS = targetMap, kind, anchorX/Y, farmRules, supplyPolicy, shop/storage NPC and service routes
FARM_DESTINATION_PRESERVED = EXISTING_ENTRY_SOURCE_YES / new handoff NOT_IMPLEMENTED
FARM_RULES_AVAILABLE = YES via canonical builder and existing selection activation
SUPPLY_POLICY_AVAILABLE = YES via existing character config loader; Native confirmed policy remains authority
SHOP_SERVICE_CONTEXT_AVAILABLE = existing SavePoint/service planner, fail-closed if unavailable
FARM_CONTEXT_CONTRACT_GAP = destination authored anchor required when missing; Native-owned continuation cancellation conflicts with locked Stop contract
ORIGINAL_TELEPORT_RETRY_AFTER_SUPPLY_REQUIRED = 2 observed in 2 isolated recovery cycles, required 0 not met
MAINTENANCE_ENTRY_COUNT = 0 in reproduced result-driven path, required 1 not met
TELEPORT_RETRY_WHILE_SUPPLY_IN_PROGRESS = NOT_ACCEPTED / NOT_TESTED
DUPLICATE_SUPPLY_START_COUNT = NOT_ACCEPTED / NOT_TESTED
TELEPORT_RETRY_WHILE_SUPPLY_BLOCKED = NOT_ACCEPTED / NOT_TESTED
BLOCKED_REASON_PRESERVED = NOT_ACCEPTED / NOT_TESTED
POST_SUPPLY_FARM_RESUME_COUNT = NOT_ACCEPTED / NOT_TESTED
NEW_PLAYER_ACTION_REQUIRED = required NO, closure BLOCKED
STOP_DURING_SUPPLY_CANCELS_FARM_RESUME = FAIL_SOURCE_CONTRACT at pinned Native candidate
POST_STOP_SUPPLY_COMPLETION_FARM_START_COUNT = NOT_MEASURED; zero cannot be guaranteed by Web-only cancellation
STALE_SUPPLY_COMPLETION_CAN_RESUME_OLD_FARM = NOT_ACCEPTED / NOT_TESTED
SAME_REVISION_SUPPLY_REQUIRED_REACTION_COUNT = no maintenance reaction in reproduced path
SAME_REVISION_TELEPORT_RETRY_COUNT = 2 observed
DIRECT_AUTHORITATIVE_TELEPORT_PRESERVED = YES / SOURCE_UNCHANGED
NAVIGATION_CHANGE_COUNT = 0
SETTINGS_SOURCE_CONTRACT_GATE = PASS / 46 fields, 16 editable, 4 readonly, 25 disabled, 1 hidden preserved
NUMERIC_DIRECT_SAVE_REGRESSION = PASS / isolated desktop and mobile
SOURCE_CHANGE_REQUIRED = YES / runtime fix blocked; this checkpoint contains diagnostic test and docs only
FILES_CHANGED = this report, docs/CURRENT_STATUS.md, scripts/test-player-farm-supply-retry-classification.mjs
TESTS = retry characterization REPRODUCED; existing direct Farm lifecycle PASS; settings capability PASS; readonly/numeric direct-save desktop/mobile PASS; syntax and diff checks PASS
SOURCE_PASS = NOT_ESTABLISHED_FOR_SUPPLY_CLOSURE
GIT_CHECKPOINT = final Git receipt
REMOTE_BRANCH = codex/m1-farm-coordinator-mapping
D_NATIVE_CHECKPOINT = dd62c0d274c695e599e0757db55d817b96126e6c
PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
READY / DONE = BLOCKED_FOR_INTEGRATED_ACCEPTANCE / DIAGNOSTIC_CHECKPOINT_ONLY

## Next action and deferred F acceptance

Project Control/D must confirm or repair the existing command interface so that Stop can cancel the pending Farm continuation during maintenance without requiring Native source changes by A. A then resumes this exact Web retry/handoff closure, reusing the existing entry and the original Farm context. No new parent engine is requested. No request to weaken Stop semantics is made.

F live acceptance stays blocked. After both candidates meet the contract and authorized deployment: one no-Supply scenario (saved policy, inventory >= min) and one Supply-required scenario (legal controlled inventory < min), each with exactly one Player selection. Observe authoritative Supply completion/return/Farm/TARGET and Stop with no restart. Record command counts and same-revision duplicates; restore settings/inventory/Farm preimage. No five-map or extra HIT run.

Reference gate: inherited Supply Atlas (`docs/openkore-reference/reference-index.yml`, `supply.md`) provides preservation-of-intent baseline. Current pinned Native source decides the interface behavior. No Supply evaluator or threshold semantics were changed. Character-life compatibility is unchanged. No full gameplay equivalence or live PASS is claimed.
