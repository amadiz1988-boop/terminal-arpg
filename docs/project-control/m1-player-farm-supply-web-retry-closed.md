# M1 Web 補給重送缺陷閉合

WORKLINE_ID = M1_PLAYER_FARM_SUPPLY_RETRY_CLOSURE_V1

## 結果與邊界

本輪依中控新指示，將 Web retry 修復與 Native cancellation 分開。來源沿用 `80891fc9be403e7564ba8c6e16fe3853f30c7314`，保留 `278bc7dc` 的單擊直接傳送、抵達啟動與 Stop fence。Web/controller 隔離驗證通過；尚未部署、未驗真實補給與玩家流程。

原診斷同一選圖、同 revision、兩次恢復掃描，teleport=3、maintenance=0。本輪相同回應條件下，原始 teleport=1、maintenance=1，之後掃描不再提交指令。

## 最小來源修正

- `reconcileRelocations` 的 `WAIT_WORLD_MAP_IDLE`／`WAIT_WORLD_MAP_ARRIVAL` 收到 Supply 結果後，保存同一 pending operation，透過 `queueFarmMaintenance` 交接，不再刪 memory pending 讓磁碟 intent 回到一般傳送重試。
- 沿用 `relocation-pending.json`，增加既有 coordinator 階段與 maintenance command 觀察資料：`REQUIRED / WAITING / BLOCKED`、revision、command ID、既有 payload。取消仍使用既有 cancelled marker。普通傳送、等待抵達、等待 Farm 也記錄 stage。
- `submitFarmMaintenance` 沿用 `prepare_farm_switch`、`farmSelectionActivation`、`loadNativeSupplyPolicy`、`nativeSupplyServicePlan`。目的地與 Farm rules 來自既有選圖快照；policy/service 由既有角色 config 與 authoritative Save Point loader 取得。未補造路線、落點、服務商或預設政策。
- command ID 及等待狀態先持久化，再提交一次。回應不確定時只依該 ID 觀察，沒有自動重送。若寫前紀錄後、實際提交前程序中止，現有證據無法確認是否提交，保持等待而不猜測成功或重新提交；這項 fail-closed 取捨不構成完整 crash-delivery 保證。
- `reconcilePersistedRelocations` 恢復補給等待 entry；`reconcileDeferredFarmRestores` 不得繞過該 durable entry。`mayRetryFarmSwitch` 拒絕同／較舊 revision，並禁止 maintenance entry 回到一般 teleport retry。
- `observeFarmMaintenance` 只讀取 authoritative ownership、live state、既有 command 與 `_pendingFarmSwitch` receipt。`SUPPLY_IN_PROGRESS` 等待；`BLOCKED` 或 terminal rejection 保存原 reason，後續不重試。
- pinned Native `dd62c0d` 的 `prepare_farm_switch` 自己完成 Verify、direct return、Farm activation。Web 只在 command CONFIRMED、revision 前進、fresh resident live revision 一致、目的地吻合且 AUTO_FARM 時關閉同一 operation。不得再發第二筆 teleport/start。更新既有 grind target 的 PLAYER_OVERRIDE 投影一次。
- 補給進行中選 B 維持既有 busy admission，拒絕取代 A。明確 Stop 後新合法 intent 可建立；舊 A 抵達不得啟動新 intent。此處未建立 Native 中途換目的地功能。

## Context 與 Native 限制

缺少 authored destination landing 時，保留 `WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE`；缺少 SavePoint/service 時保留既有 `SUPPLY_HOME_REQUIRED` 等 reason，進入 stable BLOCKED，不補造 context。

Native candidate `dd62c0d274c695e599e0757db55d817b96126e6c` 的補給期間 Stop 回 `SUPPLY_IN_PROGRESS`，補給完成仍由 Native continuation 返回並啟動。此缺口未修，未模擬成成功。Web cancellation 只保證後續 Web teleport/maintenance/activation 不再提交，顯式 Stop 本身不計為後續 continuation。

## Bounded 測試

`scripts/test-player-farm-supply-retry-classification.mjs` 從歷史重現轉成正向回歸，使用真實 Dashboard coordinator、serializer／reader 與 recovery function，DB/Native 為明確隔離 doubles：

1. 原始 SUPPLY_REQUIRED 同 revision 重送案例：teleport 1、maintenance 1，重送 0。
2. 重複掃描與 WAITING durable 重建：不再進入 maintenance。
3. SUPPLY_IN_PROGRESS 重複結果與 Native receipt：純觀察、無新提交。
4. receipt BLOCKED 與 command REJECTED：精確 reason 保留，重建後不重試，deferred restore 不繞過。
5. command confirmed 但未抵達：不完成；fresh authoritative target/AUTO_FARM/revision 一致後投影完成一次，無第二次 teleport/start。
6. context await 中 Stop：maintenance 提交 0。
7. 補給已提交後 Stop：後續 Web continuation 0；新 lifecycle context 重建也不恢復取消 intent。Native resume count 不作斷言。
8. busy B 拒絕；Stop 後新 B intent 不會被舊 A 抵達啟動。
9. preflight 已知 Supply due：直接使用同一入口一次，原始 teleport 0。
10. context 缺落點／service fail-closed；enqueue 回應遺失只觀察同一 ID。

其他通過：direct Farm lifecycle；隔離 Browser 1440×900／390×844；same-map 3 cases；Supply preflight 11；Supply synthetic（更新舊的「同 revision 到時間即可重試」期待值及 helper source assertions）；World Map Supply cutover 72 checks；World Map teleport 40；relocation policy 16/16、executor 24/24、command wiring 12/12、coordinator 5 組；Settings capability 與 readonly／numeric direct-save desktop/mobile；syntax、diff check。

Settings／app.js／web-observation／Navigation engine sources 相對 `80891fc9` 無差異。46 total、16 editable、4 readonly、25 disabled、1 hidden 保留。此處未重驗 Production 16/16 persistence，沒有將隔離測試替代 live evidence。

## 固定回報

LAST_GOOD = 278bc7dc lifecycle / 80891fc9 diagnosis
CURRENT = WEB_SOURCE_PARTIAL_READY / WAIT_NATIVE_CANCEL_CONTRACT
FIRST_BROKEN_TRANSITION = SUPPLY_REQUIRED -> memory pending 刪除 -> durable replay
ROOT_CAUSE = 缺 maintenance wait 與 revision gate
MINIMAL_FIX = 持久化補給等待、單次既有 prepare adapter、結果／revision 防重
ORIGINAL_REPRO_TELEPORT_COUNT_BEFORE = 3
ORIGINAL_REPRO_MAINTENANCE_ENTRY_BEFORE = 0
SUPPLY_REQUIRED_WEB_HANDLER = reconcileRelocations -> queueFarmMaintenance
RETRY_SYMBOL = reconcilePersistedRelocations / mayRetryFarmSwitch
RETRY_REVISION_GUARD_AFTER = same/older revision DENY; maintenance ordinary retry DENY
SUPPLY_REQUIRED_MARKED_AS_RETRYABLE_TELEPORT_FAILURE = NO
SUPPLY_REQUIRED_MAINTENANCE_ENTRY_COUNT = 1
DUPLICATE_MAINTENANCE_ENTRY_COUNT = 0
SAME_REVISION_TELEPORT_RETRY_COUNT = 0
TELEPORT_RETRY_WHILE_SUPPLY_IN_PROGRESS = 0
SUPPLY_REENTRY_WHILE_SUPPLY_IN_PROGRESS = 0
TELEPORT_RETRY_WHILE_BLOCKED = 0
MAINTENANCE_RETRY_WHILE_BLOCKED = 0
BLOCKED_REASON_PRESERVED = YES
POST_MAINTENANCE_FARM_CONTINUATION_COUNT = 1 isolated authoritative-completion fixture; Web adds 0 duplicate commands
WEB_POST_STOP_COMMAND_SUBMISSION_COUNT = 0 continuation commands
WEB_STOP_CANCELLATION = PASS
NATIVE_STOP_DURING_SUPPLY_CANCELLATION = BLOCKED_PENDING_D
DIRECT_AUTHORITATIVE_TELEPORT_PRESERVED = YES
NAVIGATION_CHANGE_COUNT = 0
SETTINGS_SOURCE_CONTRACT_GATE = PASS
NUMERIC_DIRECT_SAVE_REGRESSION = PASS
WEB_RETRY_STORM_CLOSED = YES / SOURCE_AND_ISOLATED_TEST_ONLY
SOURCE_CHANGE_REQUIRED = YES / IMPLEMENTED
FILES_CHANGED = dashboard.mjs, farm-map-supply-preflight.mjs, 2 test scripts, CURRENT_STATUS, this report
TESTS = bounded suite above PASS
GIT_CHECKPOINT = final Git receipt
REMOTE_BRANCH = codex/m1-farm-coordinator-mapping
F_INTEGRATION_STATUS = WAIT_NATIVE_CANCEL_CONTRACT
PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
READY / DONE = SOURCE PARTIAL READY / WAIT D

## D 與 F 後續

D_PENDING_NATIVE_REQUIREMENT = 顯式 Player Stop 必須取消補給中的 Farm continuation；Supply 可安全完成，但完成後不得返回 Farm／啟動 AUTO_FARM。保留正常 Supply completion、Death Return maintenance 與 explicit Stop 的語意區分；不使用 Web 重複 Stop 補救。

F 必須等待未來 Native cancellation candidate 與此 Web candidate 合併驗收。來源測試可標記 Web retry storm closed；不得宣稱完整 Production Supply closure。授權部署後只驗一個無補給及一個需補給情境，各選圖一次，量 command counts、authority arrival、AUTO_FARM/TARGET 與 Stop 後零 Native resume；還原原設定、inventory fixture、Farm state，不重跑五圖或額外 HIT。

OPENKORE_REFERENCE_INHERITED = YES（既有 Supply Atlas 與前輪 pinned Native evidence）
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（既有 PA maintenance/command 能力重用，未建立第二套 engine）
