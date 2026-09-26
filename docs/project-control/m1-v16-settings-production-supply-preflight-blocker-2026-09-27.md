# V16 Settings Production acceptance and Supply preflight stop

Workline: `M1_SETTINGS_PRODUCTION_FINAL_ACCEPTANCE_V16`, F｜M1 最終整合.
Evidence window: 2026-09-26 18:16–18:45 UTC (2026-09-27 Taipei).
This is a bounded acceptance record, not a final promotion receipt.

## Governance admission and controlled deployment

Historical Native command-contract receipt subject remains
`1346bd0561194da63de5132f9ea11ec820f703e7`. Its contents were not changed.
Current Web candidate is `e4db1238fb76c34156deb155cdc41d03b3d695f3`.
Governance fix `3e7a396267acad3a00b82a332d23576c40f7a096` independently
checks the historical subject/artifacts and the current Settings candidate.
It verifies hash-bound lease amendment history, ancestor lineage, clean exact
candidate HEAD, sealed manifests, unchanged Native/config artifacts, no added
or removed runtime files, only the three admitted Settings runtime paths, and
current candidate tests. It introduces no optional SHA bypass. Historical
receipt validity does not attest arbitrary descendants.

The original failure was reproduced before the fix. The unchanged manifest
passed real Production precheck after the fix, then controlled deployment.
Native command-contract tests: 24 PASS; Web amendment regression: 54 PASS;
Native promotion regression: 48 PASS. Candidate config capability, schema,
Farm profile, legacy item migration and command-contract tests passed admission.
Syntax checks and `git diff --check` passed.

Same lease: `869f1725-dbd0-452d-b9dd-37ee79cc3f9a`.
Sealed manifest SHA-256:
`C77485D5C9327C8AAD944C86CFC4D00DDBD3E5B76AB7E5E7181B59084850F1C6`.
Manifest has 5,746 files; content comparison admitted three modified Settings
files, 5,743 unchanged, zero additions/removals.
Deploy receipt, relative to Production:
`.local/ro-stack/dashboard/deploy-receipts/manifest-821760387cb34852b4160663d4b0ab72/deploy-receipt.json`.
Receipt timestamp `2026-09-26T18:22:17.6603584+00:00`, result `CANDIDATE_ACTIVE`;
deployment command returned `DEPLOY_PASS`. Web SHA equals the candidate.
Receipt retains `native_git_sha=UNRESOLVED_LEGACY` and requires the final
promotion receipt; it does not close the legacy baseline or drift.
The separately admitted Native candidate remains
`2eae230904970c7368e1d1f8752bf4b1033cb2cd`. Native was not replaced/restarted.
Dashboard restarted from PID 37196 to 20332 through controlled deployment.
Login/char/map PIDs remain 10752/34708/38252.

## Production Player Settings persistence

Normal Player Browser identity: TEST_PLAYER character 150105/account 2000163,
group 0, E2EThiefV3_260919. Complete authenticated preimage was captured at
`2026-09-26T18:16:52.757Z`, revision 20. Settings mutations used the actual
Player form and Save button. Independent authenticated GET reads verified the
authoritative config; no API POST substituted for a Browser settings mutation.
Full reload and character re-entry verified changed/restored form values.

| Canonical editable path | Actual preimage | Different legal saved value | Changed/restored revision |
| --- | --- | --- | --- |
| supply.weightTriggerPercent | 75 | 74 | 21 / 22 |
| supply.enabled | false | true | 23 / 24 |
| supply.inventorySlotTrigger | 99 | 98 | 25 / 26 |
| supply.services.storage.enabled | true | false | 27 / 28 |
| supply.services.sell.enabled | true | false | 27 / 28 |
| supply.services.buy.enabled | true | false | 27 / 28 |
| combat.profile | MELEE_DAMAGE | HYBRID_DAMAGE | 27 / 28 |
| combat.attack.useWeapon | true | false | 27 / 28 |
| combat.attack.distance | 1 | 2 | 27 / 28 |
| combat.attack.maxDistance | 1 | 2 | 27 / 28 |
| combat.travel.flyWing.enabled | true | false | 27 / 28 |
| supply.services.buy.rules | 501, min20/max100; complete row retained | min19 | 29 / 30 |
| supply.itemRules | all keep0/store; 501 keep100; wings keep1 | all keep1 | 29 / 30 |
| combat.skills.attackSlots | [] | disabled skill5 level1 row | 29 / 30 |
| combat.skills.selfSkills | [] | disabled skill28 level1 row | 29 / 30 |
| combat.itemUse | [] | item501, HP <50% row | 29 / 30 |

Grouped saves above changed each listed field and checked each field after
reload; unchanged fields were compared against the complete preimage. Disabled
skill rows prove array persistence only, not execution of unlearned skills.
Desktop numeric edit went directly to Save without Tab. Mobile 390×844 did
the same for 75→73 (revision31), then restored75 (revision32), with reload.
Each observed Save produced one revision increment and one accepted policy
command. Total Browser HTTP request count was not captured by the available
Browser observation API. Therefore `DIRECT_SAVE_REQUEST_COUNT=NOT_MEASURED`;
accepted-write evidence must not be advertised as wire-level request count.

Deployed field census remains 46 = 16 editable + 4 read-only + 25 disabled +
1 hidden. `combat.attack.mode` is an OUTPUT displaying 主動攻擊, with no Player
input; fixed loot/Butterfly policies remain disabled. Disabled advanced
fields remain disabled. `VISIBLE_EDITABLE_SINGLE_OPTION_COUNT=0`.
All sixteen persistence transitions and exact complete preimage restoration
passed. The stricter numeric request-count gate remains unproven.

## Runtime-effect first broken transition

Existing `M1_ECONOMY_SETUP_V1` fixture command
`dafdc250-d43f-45a2-9f91-0c5ae0d66e83` was CONFIRMED with
`PREREQUISITES_READY`. It provisioned only the established 502/503 test items
and temporary Basic Skill prerequisites. Fixture setup is not Player PASS.
Preimage: morocc(156,46), idle, Zeny10000, inventory/storage 502=0 and503=0,
20 occupied slots, weight2520/max20300, HP71/SP17, Base7 Novice.

Normal Settings UI saved revision33: supply enabled; buy501 min1/max1;
implicit all storage=false; explicit502 storage=true; explicit503 sell=true;
all other items retained. Policy command
`00694fef-8614-44cf-80b7-7c00cee587c1` CONFIRMED, config execution reported
`SAVED_FOR_NEXT_FARM`. One normal World Map farm selection for prt_fild08 was
confirmed. No separate Start or harness start_farm was issued.

Expected: the current saved policy and actual 501 shortage select the existing
Supply preparation/service path before Farm travel. Actual: repeated
`world_map_teleport` commands were REJECTED with `SUPPLY_REQUIRED`, while the
character remained PERSISTENT_IDLE in morocc. Native log gives the exact
reason `SUPPLY_ITEM_LOW`, before fee/cooldown/teleport, revision595.
First observed command `bdc853d4-523e-4098-961f-bfb4e50d568f` at
1790447968.731 Unix seconds; subsequent command IDs changed about every two
seconds. The final bounded map-log sample alone contains 39 such rejections;
this is not asserted as the full run count. No Store/Sell/purchase occurred.

Source evidence at deployed checkpoints:

- Native `persistent_agent.cpp::process_configure_supply_policy` lines8645ff
  persists target_rules.supplyPolicy only for AUTO_FARM. Idle confirms the
  command without changing the active target_rules policy.
- Native `supply_preflight_reason(PersistentAgentRuntime&)` at3441 reads
  runtime.record.target_rules; live export at11904 excludes unavailable-policy
  reasons from supply_required, yielding false rather than current saved-policy
  shortage information.
- Web `dashboard.mjs` at3491 uses that live preflight to choose
  prepare_farm_switch versus ordinary world_map_teleport. The ordinary command
  carries the newly saved supplyPolicy; Native at8951 independently evaluates
  this payload and correctly rejects the shortage.
- Web WAIT_WORLD_MAP_ARRIVAL at3222 deletes in-memory pending state but retains
  persisted intent on SUPPLY_REQUIRED without incrementing attempts/backoff.
  `reconcilePersistedRelocations` at2963 requeues the same target; the attempted
  farm-switch retry limit does not accumulate on this rejection path.

`FIRST_BROKEN_TRANSITION = saved idle Supply policy -> current-policy Supply
preflight -> prepare_farm_switch`. Secondary defect: `SUPPLY_REQUIRED rejection
-> bounded blocked/recovery state`, currently reissued. Owner: A/Web controller
with D/Native idle projection contract review. No gameplay/source fix was
attempted under V16's explicit stop-on-defect condition. This newly observed
initiator does not retroactively prove the older post-stop incident's cause.

## Cleanup and final bounds

UI restored the complete settings preimage at revision34. During restoration,
policy command `6810c984-3277-4e50-be59-0886c684194d` confirmed; concurrent
teleport `5d86f915-03f1-4f45-b42b-ea4a27bfd7c3` was rejected stale_revision.
That non-SUPPLY_REQUIRED branch cleared the persisted intent. This coincident
cleanup is not a reliable product cancellation fix. A normal town-selection
cleanup attempt had failed before this, and did not move the character.
Final exact pending-intent path is absent; no new travel command was observed
through 18:45 UTC. No second start_farm was issued and no arrival occurred.

Existing cleanup fixture `c3bcd5e7-6b0d-4b85-8df9-fa47980c7c4c` confirmed
`CLEANED` at18:43:30 UTC. Inventory/storage502 and503 returned0; Zeny10000,
Basic Skill fixture restored by Native cleanup; original map/coordinates,
HP/SP, job/level,20slots and2520weight retained. Final health PASS at18:45 UTC.
Settings full-value equality excludes only the expected revision increment.

Raw private evidence remains ignored in the candidate checkout `.local/`:
`m1-v16-resume-settings-preimage.json`, `m1-v16-step01.json` through the named
step14 files, `m1-v16-runtime-settings.json`, economy setup/cleanup JSON,
`m1-v16-final-observation.json`, and `m1-v16-settings-restored.png`.
No runtime logs, secrets, binaries or DB snapshots are committed.

```text
HISTORICAL_RECEIPT_IMMUTABILITY = PASS
CANDIDATE_COMPATIBILITY_STILL_REQUIRED = PASS
COMMAND_CONTRACT_RELEVANT_PATHS_CHANGED_SINCE_RECEIPT = NO (runtime manifest scope)
SHA_BYPASS_INTRODUCED = NO
VALIDATION_WEAKENED = NO
OLD_BLOCKER_REPRODUCED_BEFORE_FIX = YES
OLD_BLOCKER_CLEARED_AFTER_FIX = YES
DEPLOY_PRECHECK = PASS
SETTINGS_WEB_DEPLOY = PASS
VISIBLE_EDITABLE_PERSISTENCE_PROVEN = 16 / 16
PERSISTENCE_FAILED_FIELD_COUNT = 0
SETTINGS_BROWSER_PERSISTENCE_GATE = PASS
PRODUCTION_DESKTOP_NUMERIC_DIRECT_SAVE = VALUE_PERSISTENCE_PASS; REQUEST_COUNT_UNPROVEN
PRODUCTION_MOBILE_NUMERIC_DIRECT_SAVE = VALUE_PERSISTENCE_PASS; REQUEST_COUNT_UNPROVEN
DIRECT_SAVE_REQUIRES_TAB = NO
DIRECT_SAVE_REQUEST_COUNT = NOT_MEASURED
READONLY_MUTATION_PATH_EXPOSED = NO
DISABLED_SETTING_EDITABLE_REGRESSION = NO
SUPPLY_SETTING_PERSISTENCE = PASS
SUPPLY_SETTING_RUNTIME_PROJECTION = FAIL (idle current-policy preflight)
SUPPLY_SETTING_RUNTIME_EFFECT = BLOCKED
STORE_SETTING_PERSISTENCE = PASS
STORE_SETTING_RUNTIME_PROJECTION = NOT_PROVEN
STORE_SETTING_RUNTIME_EFFECT = NOT_REACHED
SELL_SETTING_PERSISTENCE = PASS
SELL_SETTING_RUNTIME_PROJECTION = NOT_PROVEN
SELL_SETTING_RUNTIME_EFFECT = NOT_REACHED
SUPPLY_SETTING_E2E = BLOCKED
STORE_SETTING_E2E = BLOCKED
SELL_SETTING_E2E = BLOCKED
SETTINGS_PREIMAGE_RESTORED = PASS
SUPPLY_SETTING_PREIMAGE_RESTORED = PASS
STORE_SETTING_PREIMAGE_RESTORED = PASS
SELL_SETTING_PREIMAGE_RESTORED = PASS
FIXTURE_PREIMAGE_RESTORED = PASS
SETTINGS_RUNTIME_EFFECT_GATE = BLOCKED
SETTINGS_FINAL_GATE = BLOCKED
CURRENT_CANONICAL_CAPABILITY_TOTAL = 40
CAPABILITY_FINAL_RECONCILIATION = NOT_STARTED (Settings gate not passed)
CAPABILITIES_PASS / PARTIAL / MISSING / UNCLASSIFIED = NOT_RECALCULATED
LOW_HP_WITH_POTION / WITHOUT_POTION = NOT_REASSESSED
DEATH_RETURN = PRESERVED_CLOSED_GATE; NOT_RERUN
POST_STOP_UNEXPECTED_RESTART_ROOT_CAUSE = PREVIOUS_INCIDENT_UNKNOWN
WEB_EQUIPMENT_CLASSIFICATION_CAPABILITY_IMPACT = NOT_REASSESSED
TRAVEL_TO_AUTOFARM_HANDOFF = BLOCKED_BEFORE_ARRIVAL
FARM_PARENT_INTENT_ID = NOT_ESTABLISHED_BY_THIS_RUN
SECOND_START_FARM_COMMAND_COUNT = 0
PLAYER_LOG_HANDOFF / MINIMAP_DESTINATION_SYNC / MINIMAP_MOVING_MARKER = NOT_REACHED
CAPABILITY_FINAL_GATE = BLOCKED
FUNCTIONAL_GATES_READY_WAIT_HEIMDALL = NO
PRODUCTION_TOUCHED = YES (controlled Web deployment)
PLAYER_STATE_MUTATED = YES; SETTINGS_AND_FIXTURE_RESTORED
RUNTIME_RESTARTED = DASHBOARD_ONLY
NATIVE_RESTARTED = NO
DB_SCHEMA_TOUCHED = NO
GAMEPLAY_SEMANTICS_CHANGED = NO
FINAL_RECEIPT = NO
FIRST_PROMOTION_COMPLETE = NO
LEASE_RELEASED = NO
READY / DONE = BLOCKED / NO
NEXT_REQUIRED_ACTION = current-policy idle preflight and bounded rejection handling source amendment; then resume runtime-effect gates
```
