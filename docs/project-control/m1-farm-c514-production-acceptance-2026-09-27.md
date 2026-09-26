# F 選圖自動掛機部署與驗收前置阻擋

## 501 授權續行檢查（2026-09-27 03:38 +08:00）

最新指示 `5ef19dce-68c2-4ae1-a974-3e2598c718cd` 已授權 TEST_PLAYER 的暫時 501 準備，同時明定「既有授權 fixture 路徑無法提供 501 即 STOP」及「不得修改應用程式」。本輪唯讀核對後觸發該停止條件，沒有提交 fixture mutation、Farm、Stop 或部署。

已部署 `2eae2309:src/map/test_fixture_atcommand.hpp:test_fixture_atcommand_self_scoped` 明定自用 command set；Web transport 以 fixtureRole 決定 actor，無另一個 target player 參數。固定 M1 profile 僅含 601/602 與 502/503。`scripts/m1-v15-combat-fixture.mjs` 固定 13438/15185、Lv170/JOB4190、舊 Web SHA，透過停服與離線 DB 準備裝備；它沒有任意 501 數量介面，未執行或改造。

```text
FIRST_BROKEN_TRANSITION = authorized fixture request -> existing 501 provision/restore capability
ROOT_CAUSE = existing bounded helpers have no 501 provision/restore interface for group-0 TEST_PLAYER
MINIMAL_FIX = NONE; application source modification forbidden
PRODUCTION_WEB_SHA = c514feca8042157393060c054631ab7f1c440221 (existing candidate receipt)
PRODUCTION_NATIVE_SHA = 2eae230904970c7368e1d1f8752bf4b1033cb2cd (existing accepted binary binding; no replacement)
ITEM_501_TEST_QUANTITY = NOT_FINALIZED; stopped at provisioning capability gate
ACTIVE_NATIVE_SUPPLY_PREDICATE = 2eae2309 persistent_agent_m1_supply_policy.hpp:m1_buy_due => current <= minimum && current < maximum; legacy supply_replenishment_required => current < supply_min_count
ITEM_501_TEST_QUANTITY_REASON = no quantity will be guessed or injected through a new path
WEIGHT_MAINTENANCE_DUE_AFTER_501 = NOT_MEASURED
STORE_DUE_AFTER_501 = NOT_MEASURED
SELL_DUE_AFTER_501 = NOT_MEASURED
FIXTURE_ITEM_501_PROVISION = BLOCKED_EXISTING_PATH_UNAVAILABLE
INVENTORY_GENERATION_AFTER_PROVISION = NOT_APPLICABLE
INVENTORY_GENERATION_MONOTONIC = NOT_TESTED; no mutation
SUPPLY_PREFLIGHT_EXPECTED_REQUIRED = NOT_PROVEN_NO
PLAYER_FARM_CLICK_COUNT = 0
PLAYER_SECOND_ACTION_COUNT = 0
TEST_HARNESS_START_FARM_COUNT = 0
PLAYER_STOP_CLICK_COUNT = 0
DIRECT_TELEPORT_ARRIVAL_AUTO_START_SCAN_TARGET = NOT_RUN
PLAYER_LOG_FARM_HANDOFF = NOT_RUN
MINIMAP_DESTINATION_ARRIVAL_MOVEMENT = NOT_RUN
POST_STOP_RESTART_REQUEST_CALLBACK_COUNTS = NOT_MEASURED
FIXTURE_ITEM_501_RESTORED = NOT_APPLICABLE; no provision
TEST_PLAYER_RESTORED = NO_MUTATION; current idle confirmed
ZENY_BEFORE = 10000
ZENY_AFTER = 10000 (read-only snapshot; no mutation)
BLOCKED_BY_CURRENT_NATIVE_PREFLIGHT_DESPITE_SATISFIED_FIXTURE = NOT_TESTED
FINAL_RUNTIME_HEALTH = PASS at 2026-09-26T19:38:10Z
PRODUCTION_TOUCHED = NO in this continuation
PLAYER_STATE_MUTATED = NO in this continuation
RUNTIME_RESTARTED = NO in this continuation
READY / DONE = BLOCKED / NO
NEXT_REQUIRED_ACTION = supply an exact existing authorized 501 provision/restore helper, or separately authorize its implementation and delivery; F then resumes the same single Browser scenario
```

唯讀快照：candidate checkout `.local/m1-farm-501-authorization-observation.json`。150105 / 2000163、Lv7 初心者、Morocc(156,46)、HP71/71、SP17/17、PERSISTENT_IDLE、farmTarget 空、pending relocation 不存在、weight2520/max20300、inventory slots20/100。login10752、char34708、map38252、Dashboard38068，與上一輪相同。未宣稱本輪完成完整 mutation preimage、最小 quantity 計算或 Browser 驗收。既有 promotion receipt 尚為 CANDIDATE_ACTIVE，developer console 的最終 receipt 查詢回 NOT_FOUND / last_deploy_receipt_unresolved，未補造最終推廣收據。

WORKLINE_ID = M1_FARM_DIRECT_TELEPORT_AUTO_START_PRODUCTION_ACCEPTANCE_V1

## 結果

2026-09-27（Asia/Taipei）。來源整合、回歸與受控 Web 部署完成。Production Browser Farm / Stop 驗收尚未執行。固定角色的客觀補給前置未成立；保留 idle，不繞過 Native，不修改 Supply、商店或 fixture authority。

```text
LAST_GOOD = Web e4db1238fb76c34156deb155cdc41d03b3d695f3; Native 2eae230904970c7368e1d1f8752bf4b1033cb2cd
CURRENT = Web c514feca8042157393060c054631ab7f1c440221 CANDIDATE_ACTIVE
FIRST_BROKEN_TRANSITION = acceptance.fixture -> objectively satisfied supply precondition
ROOT_CAUSE = TEST_PLAYER 150105 supplyItemId=501 supplyItemAmount=0; available fixed fixture profiles do not grant 501
MINIMAL_FIX = exact A lifecycle integration plus bounded candidate/governance admission; no live fixture bypass
A_CHECKPOINT = 278bc7dc5b20b99041d14a2d77c20136cc1e611a
A_DIFF_SCOPE = exact 11-file intended patch; CURRENT_STATUS conflict preserved both histories
NO_NAVIGATION_CHANGE = YES
NO_SETTINGS_SEMANTIC_CHANGE = YES
NO_UNRELATED_WEB_RIDE_ALONG = YES
FARM_HANDOFF_INTEGRATED = PASS
TARGET_WEB_SHA = c514feca8042157393060c054631ab7f1c440221
PRODUCTION_WEB_SHA = c514feca8042157393060c054631ab7f1c440221
FARM_HANDOFF_WEB_DEPLOY = PASS
TEST_LIMITATION_READY_PORTAL_CLASSIFICATION = TEST_ENVIRONMENT_PRIVATE_ASSET_MISSING
AVAILABILITY_281_CLASSIFICATION = STALE_TEST_EXPECTATION; retained canonical 281
SUPPLY_PREFLIGHT_EXPECTED_REQUIRED = NOT_PROVEN_NO; legacy inventory threshold unsatisfied
CURRENT_INVENTORY_SATISFIES_EXISTING_PREFLIGHT = NO
PER_CHARACTER_SUPPLY_POLICY_NOT_DUE = YES; existing supply.enabled=false preserved; live projection supplyRequired=false
BLOCKED_BY_KNOWN_D_SUPPLY_DEFECT = NOT_RETESTED; objective prerequisite was not met
PLAYER_FARM_CLICK_COUNT = 0
PLAYER_SECOND_ACTION_COUNT = 0
TEST_HARNESS_START_FARM_COUNT = 0
REQUESTED_FARM_MAP = NONE
DIRECT_AUTHORITATIVE_TELEPORT = NOT_RUN
NAVIGATION_ROUTE_CREATED_FOR_FARM_SELECTION = NOT_RUN
AUTHORITATIVE_ARRIVAL = NOT_RUN
AUTHORITATIVE_ARRIVAL_MAP = NOT_RUN
AUTO_FARM_BEFORE_AUTHORITATIVE_ARRIVAL_COUNT = NOT_MEASURED
AUTO_FARM_STARTED_AUTOMATICALLY = NOT_RUN
AUTO_FARM_START_COUNT = NOT_MEASURED
SCAN = NOT_RUN
TARGET = NOT_RUN
PLAYER_LOG_FARM_HANDOFF = NOT_RUN
MINIMAP_DESTINATION_SYNC = NOT_RUN
MINIMAP_ARRIVAL_MARKER = NOT_RUN
MINIMAP_MOVING_MARKER = NOT_RUN
PLAYER_STOP_CLICK_COUNT = 0
PERSISTENT_IDLE_AFTER_STOP = NOT_RUN; current PERSISTENT_IDLE confirmed
POST_STOP_AUTO_FARM_RESTART_COUNT = NOT_MEASURED
POST_STOP_START_FARM_REQUEST_COUNT = NOT_MEASURED
POST_STOP_STALE_CALLBACK_ACTIVATION_COUNT = NOT_MEASURED
TEST_PLAYER_RESTORED = NO_GAMEPLAY_MUTATION_IN_THIS_ACCEPTANCE_ATTEMPT; current idle, no farmTarget, no pending relocation file
FINAL_RUNTIME_HEALTH = PASS at 2026-09-26T19:29:26Z
OPENKORE_RUNTIME_COUNT = 0
NEW_CRASH_DUMP_COUNT = 0 in current canonical map capture directory; only two ProcDump log files present
GIT_CHECKPOINT = source c514feca; governance 65ee0886 and 3693409a233fedb906a95d4a7709c2af9d80a719; report commit contains this file
PRODUCTION_TOUCHED = YES; controlled Web deployment and same-lease governance
PLAYER_STATE_MUTATED = NO_GAMEPLAY_MUTATION_IN_THIS_ACCEPTANCE_ATTEMPT; authenticated session activity occurred
RUNTIME_RESTARTED = Dashboard only, 20332 -> 38068; Native NO
READY = SOURCE_AND_DEPLOY_YES; LIVE_ACCEPTANCE_BLOCKED
DONE = NO
EXPECTED = objectively satisfied inventory plus non-due policy before the sole Browser Farm click
ACTUAL = item 501 count 0; full HP/SP and idle established, inventory prerequisite absent
OWNER = D for Native fixture/preflight capability; F retains Browser acceptance; no cross-owner edits made
NEXT_REQUIRED_ACTION = Project Control authorize/identify an existing legal 501 provisioning and preimage-restoration path, or D deliver an approved fixed fixture; then F resumes one Browser scenario
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; existing PA authority and reusable lifecycle preserved
```

## 來源及部署證據

A 並非直接從 e4db 分支衍生；比較其 parent Dashboard 與 e4db 無差異後，僅整合指定 patch。整合後 Dashboard 與 lifecycle 檔案對 A 無差異。排除 Heimdall、Merchant、Refine、Kafra。Settings 16/16 歷史驗收沿用；本次只讀回確認原設定值未變，未重新執行設定測試。

Manifest `C:\Users\Administrator\AppData\Local\Temp\m1-web-c514feca-farm-manifest.json`，SHA-256 `76C1807DE76CDAFB2C13D007C5878AB1AC1ED99651DD47E5269CEC3B224EC57B`。5747 項：5745 不變、Dashboard 1 項修改、lifecycle 1 項新增、0 刪除。沒有將完整 source tree 替換為 A branch。

同一 lease `869f1725-dbd0-452d-b9dd-37ee79cc3f9a`、owner `F｜M1 最終整合`。Precheck PASS；部署工具 exit 0 / DEPLOY_PASS。收據：
`C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\dashboard\deploy-receipts\manifest-dfac18d1e7fe421cbf7001de15c71f70\deploy-receipt.json`。

收據仍為 CANDIDATE_ACTIVE / final_promotion_receipt_required=true，native_git_sha 欄仍為 UNRESOLVED_LEGACY。這是尚未完成的首次 promotion 基線狀態；不可改寫為最終推廣完成。Native 實際候選對帳維持 2eae2309，三程序 PID login10752 / char34708 / map38252 不变；ProcDump attachedPid38252。

治理修正只准 exact c514feca 的 Farm 新增模組，保留既有 lineage、immutable amendment history、manifest、Native binary/config、rollback gates。歷史契約測試改用原收據指向且仍受原始 hash 約束的 immutable image，避免 D 正在編輯的 Native working config 污染歷史測試。未修改 D 的 source/config。

## 測試

Farm lifecycle regression PASS（arrival、duplicate polling、Stop before/after/inflight、selection replacement、invalid replacement、same-map、town、stale authority、corrupt activation、uncertain response、SQL fence、durable restart）。same-map 3、supply synthetic 44、cutover 72、coordinator 5 groups、world teleport 40、idle contract 69、config census 46 均 PASS。canonical visible farm catalog 281。隔離 Browser 1440x900 與 390x844 PASS；不計為 Production Player acceptance。node --check 與 git diff --check PASS。

治理測試 Native contract 28、Web amendment 55、Native promotion 48、歷史 command-contract 28 PASS。候選 precheck 內含現行 Farm / Settings / profile / schema / migration regression。

## 前置阻擋的精確範圍

2026-09-26T19:29:59Z 正常 Player `/api/state?view=full`：150105、morocc(156,46)、HP71/71、SP17/17、supplyItemId501、supplyItemAmount0、Zeny10000。Admin authoritative read model 同時顯示 PERSISTENT_IDLE、farmTarget 空、沒有 pending relocation 檔。既有 live projection supplyRequired=false 不能代替本任務要求的客觀 inventory satisfied 證明。

鎖定已部署 Native `2eae2309:src/map/m1_acceptance_fixture.hpp` / `process_prepare_m1_acceptance_fixture`：Fly/Supply 固定準備 601/602、Zeny floor、HP/SP；Economy 固定 502/503。Web `ops/ro-stack/test-fixture-command.mjs:createM1AcceptanceFixtureTransport` 拒絕其他 profile 與任意 item/target 參數。一般 fixture atcommand 仍為 self-scoped 並由 rAthena GM 權限裁定，不能用 TEST_SUPERUSER 的自用 grant 冒充目標玩家資源。

現行 `dashboard.mjs` service payload 的 npcName 僅接受 `^[A-Za-z0-9_]{1,31}$`，已配置的 Tool Dealer shop 名稱含空格／#，故既有 service_shop_buy 入口無法接受這些 exact shop identity。此為 source inspection，未提交新的商店 command；本任務明定不開 Merchant/Kafra，未擴修。

最新 command ledger 的歷史 SUPPLY_REQUIRED / stale_revision 記錄早於本次 c514 部署，不計為本次 Farm click 或 A 修正失敗。沒有第二次 start、沒有直接 SQL 改狀態、沒有新 Native 部署或重啟。

本機唯讀觀察證據保留於 candidate checkout `.local/m1-farm-c514-postdeploy-observation.json`、`.local/m1-farm-c514-settings-final.json`；前者採樣19:29:26Z，後者19:30:19Z，設定差異為空（忽略歷史 revision）。檔案屬本機驗收資料，未提交 Git。
