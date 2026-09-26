# M1 Player Farm Coordinator 與 Recovery Settings 映射

WORKLINE_ID = M1_PLAYER_FARM_COORDINATOR_AND_RECOVERY_SETTINGS_MAPPING_V1

## 範圍與證據

- Web 受測來源：`c5942b4fa1a9cdd38f6e03ba56464715c6fdaee8`，承接 Web 基線 `1346bd0561194da63de5132f9ea11ec820f703e7` 與兩輪設定修正。本報告不宣稱這是目前 Production SHA。
- Native 證據：本輪派工提供 D checkpoint `2eae230904970c7368e1d1f8752bf4b1033cb2cd` 的分類結論。受 Canonical Web only 範圍限制，本輪未讀取或修改 Native；Native 內部 consumer 精確符號仍交 D 引用該 SHA。
- SYNTHETIC_FIRST_TRIGGERED = YES。測試使用實際 Dashboard 函式與記憶體依賴，沒有登入、HTTP gameplay 請求、SQL 或 Production 操作。
- OpenKore 參考沿用 `docs/openkore-reference/reference-index.yml` 的 AI_ACTION_QUEUE、TASK_SYSTEM、SUPPLY 與 Recovery 記錄：保留 parent intent、在 ownership boundary 清理 action、由 authority 決定抵達。未啟動 OpenKore。
- 下列來源定位均相對於受測 Web checkout。PASS 僅代表來源特徵／既有測試，已知缺口仍標記 OPEN。

## 選圖與抵達

| 項目 | 精確來源與行為 |
| --- | --- |
| UI | `dashboard/app.js:6850` 的 `selectWorldMap(mapId)`；確認按鈕 `submit.onclick` 於 6957 行起 |
| Request | 6963 行 `POST /api/grind-target`，JSON `{mapId}`；一次確認只送一個 intent request；後續 state polling 不計入這個數字 |
| Endpoint | `dashboard.mjs:12124`，account 已選角色、controller=SERVER_AGENT 後，以 HTTP 202 呼叫 `queuePlayerWorldMapTeleport(..., 'farm')` |
| Controller | `dashboard.mjs:3436` 的 `queuePlayerWorldMapTeleport` |
| Durable marker | `writePersistedRelocation`，`relocation-pending.json` 保存 targetMap/kind/parentFarmMap 等欄位；以 account 目錄持久化；`parentFarmMap` 是地圖字串，沒有 Farm parent ID |
| 一般異圖 IDLE | 3549 行起送 `world_map_teleport`；3558 行建立 charId-keyed pending，stage=WAIT_WORLD_MAP_ARRIVAL |
| 抵達 | `reconcileRelocations:3221` 要求傳送 CONFIRMED、權威 currentMap=targetMap、mode=PERSISTENT_IDLE |
| 啟動 | 3242 行起獨立 `queueOwnershipCommand(start_farm)`；stage 改 WAIT_FARM；AUTO_FARM+目標圖後清除 marker |
| 指令 ID | `queueOwnershipCommand:3877` 預設每次 randomUUID；4113 行 command row 有 command_id/char_id/action/payload/hash/revision，沒有共同 parent 欄位 |
| 呼叫來源 | Dashboard 每 1000ms 執行 persisted recovery → relocation reconcile；Browser 只等待權威 AUTO_FARM，未從選圖 handler 發送第二個 start |

一般異圖 idle 分類：`TRAVEL_THEN_SEPARATE_START_FARM`。Browser payload 表示帶目的地的 Farm 需求，Controller 執行的是兩個獨立指令；不得將 `{mapId}` 說成 Browser 發了兩次操作。

`FARM_PARENT_CREATED_AT = NOT_CREATED_BEFORE_TRAVEL`。既有 Web marker 不等於 Native Farm parent。D 證據說 generic idle Travel 不建立 Farm parent，`world_map_teleport` 只確認 relocation。Native Farm runtime 的建立時間在後續 start_farm，具體內部 ID 欄位本輪未驗證。

`TRAVEL_PARENT_ID = NONE_IN_WEB_PAYLOAD`；`START_FARM_PARENT_ID = NONE_IN_WEB_PAYLOAD`。現有 targetMap/charId/revision 可以追蹤目的地與角色，不能證明同一父任務。

分支必須分開：

| 前置狀態 | 現行 source 指令模型 |
| --- | --- |
| IDLE、異圖、供給足夠 | world_map_teleport ×1，抵達後 start_farm ×1；start_navigation ×0 |
| IDLE、同圖 | start_farm ×1；傳送 ×0 |
| AUTO_FARM、同圖 | ALREADY_ON_TARGET_MAP；不送指令 |
| AUTO_FARM、異圖、供給足夠 | stop_farm → world_map_teleport → start_farm |
| Native supply gate 開啟、異圖且需補給 | prepare_farm_switch，IDLE 時帶 buildCanonicalFarmRules 的 farmRules；WAIT_PREPARED_FARM；不套用一般兩指令計數 |
| 已付款補給抵達恢復 | 既有 receipt.commandId + resume_paid_farm_switch 一次性分支；不代表一般選圖已有共用 Farm parent |

`SECOND_START_FARM_COMMAND_REQUIRED_BY_CURRENT_WEB = YES` 表示傳送後需要另一個 start_farm 指令，並非需要第二次玩家動作，也非一般流程送兩個 start_farm。

## Stop 與取消缺口

- `app.js:10831`：`#stop.onclick → act('stop')`；`act:9386` 向 `POST /api/automation` 發送 `{action:'stop'}`。stale_revision 時最多重送同一 stop 一次；500ms refresh 只讀取狀態。
- `dashboard.mjs:12354` endpoint → `queueCanaryAutomation:2672` → `queueOwnershipCommand(stop_farm)`。
- `web-canary.mjs:42` 允許 NAVIGATING 等 active modes 停止。PERSISTENT_IDLE 本身回 nothing_to_stop；待辦存在並未自動讓該狀態可停止。
- `queueCanaryAutomation:2716` 只呼叫 `clearPersistedRelocation`。後者於 2813 行只 unlink 檔案，不刪 `pendingRelocations`、不取消 `deferredFarmResume`，亦無 cancellation generation fence。
- `reconcileRelocations` 在 await 後繼續使用已取得 pending；WAIT_ARRIVAL 對 map+idle 成立即發 start_farm，不重新檢查玩家是否取消。
- 測試以既有 WAIT_ARRIVAL/NAVIGATING nearest source state 重現：stop 清除磁碟 marker，memory pending 仍為 1，之後 map=target、mode=idle 時送出 start_farm。此項為來源層合成重現，**不證明目前一般 world_map_teleport live 曾進該狀態，也不證明 Native 接受這個 late start**。
- 歷史第二指令 exact command ID/requested_at/trace 未提供，本輪不存取 Production。其實際 submitter = UNKNOWN。

其他精確可產生 start 的 Web 來源：`reconcilePersistedRelocations` 的目標圖恢復、`reconcileDeferredFarmRestores` 的 target_map/target_rules PERSISTENT_IDLE 恢復、`reconcileRelocations` 的 WAIT_WORLD_MAP_ARRIVAL / WAIT_START_FARM / WAIT_ARRIVAL / RELOCATION。deferred timer=5000ms。Native 已清除 target_map 時 deferred query 自身會排除角色，但不能取代 memory pending 的取消。

WEB_STOP_CLEARS_PENDING_FARM = PARTIAL_DISK_ONLY

WEB_STOP_CANCELS_DELAYED_START = NO

WEB_STOP_PREVENTS_POST_STOP_RESTART = NOT_GUARANTEED_SOURCE_GAP

## Settings 完整映射

Persistence 統一為 `config-storage.mjs:50`：`instancesRoot/player_<accountId>/config/character_<charId>.json`，以下 key 均以原路徑保存。`savePlayerConfig` 的 admission 在不支援時拒絕新值，migration 保留舊值不代表 executor 支援。

| Player key / UI label | Persisted field | Runtime projection / Native target | Consumer / 支援 |
| --- | --- | --- | --- |
| HP low threshold：無對應可編輯 key | 無 | 沒有投影到 PERSISTENT_AGENT_HP_THRESHOLD_PCT | D 報告 Native global recovery，default30%；Player configurable=NO |
| HP safe/resume：無對應 key | 無 | 沒有投影到 PERSISTENT_AGENT_HP_SAFE_PCT | D 報告 Native global recovery，default60%；Player configurable=NO |
| combat.travel.teleport.hp / 低 HP 傳送條件 | 同 key，legacy schema default10% | 無 runtime projection；僅 canonicalToOpenKorePreview 的 historical adapter | M1 capability 無此 key，新寫入拒絕；SUPPORTED=NO。不得解讀成30%或60%的控制項 |
| combat.itemUse[].item / 道具名稱／ID；conditions.hp / HP 條件；conditions.timeout / 施放間隔（秒） | combat.itemUse | hpPotionRules[].itemId / belowPercent / timeoutMs | resolveHpPotionProfile → resolveFarmExecutionProfile → buildCanonicalFarmRules → start_farm；SUPPORTED=YES，0..8 active rules、數字 item、嚴格 `< N%`、seconds×1000；Native consumer 為 D 所報 hpPotionRules 路徑 |
| combat.travel.flyWing.enabled / 允許蒼蠅翅膀 | 同 key | huntRelocationEnabled | resolveFarmExecutionProfile → start_farm；SUPPORTED=YES。只證明 hunt relocation 的布林投影，不代表全部低HP escape 分支都受此欄位控制 |
| supply.tools.butterflyWing.required / 蝴蝶翅膀需存在 | 同 key，fixed=true | 固定道具政策602；nativeSupplyPolicy 不送此可變欄位 | readonly固定，PLAYER_EDITABLE=NO；不暴露可修改的回城門檻 |
| supply.enabled / 啟用自動補給 | 同 key | supplyPolicy.enabled | nativeSupplyPolicy → start_farm/configure_supply_policy；SUPPORTED=YES，需 PA_NATIVE_SUPPLY_POLICY_ENABLED=1 與 ready controller |
| supply.services.buy.enabled / 採購 | 同 key | supplyPolicy.buyEnabled | 同上，SUPPORTED=YES（同 gate） |
| supply.services.buy.rules / 採購道具 | 同 key | supplyPolicy.buyRules[].itemId/minAmount/maxAmount | disabled rows 排除；Native M1 executor（依 D 證據）；SUPPORTED=YES（同 gate） |
| supply.services.storage.enabled / 存倉；supply.itemRules / 道具保護與拾取規則 | 同 keys | supplyPolicy.storageEnabled；itemRules[].itemId/keepAmount/storage | nativeSupplyPolicy，SUPPORTED=YES（此來源版本 capability gate）；不等於 immediate loot autoStore，也非 Production storage 驗收 |
| supply.services.sell.enabled / 販售；supply.itemRules | 同 keys | supplyPolicy.sellEnabled；itemRules[].itemId/keepAmount/sell | nativeSupplyPolicy，SUPPORTED=YES（同 gate）；Native consumer 內部符號未在本輪重驗 |

額外界線：weightTriggerPercent / inventorySlotTrigger 亦投影到 supplyPolicy；NPC 手填、storage.keepOpen、withdraw 與其他未 attested predicates 不因上述支援而開放。`supply.loot.autoStore=false` 固定，與 service storage 分開。

保存時 `savePlayerConfig → configureSavedNativeSupplyPolicy → configure_supply_policy` **只送 supplyPolicy**。combat.itemUse/Fly/attack 設定在下一次 start_farm 由 buildCanonicalFarmRules 採用，不能宣稱保存即改變正在執行的 recovery。execution.applied 的比較亦只比較供給政策。

## Recovery policy split

RECOVERY_SUPPLY_PRECHECK_SETTING_SOURCE = Native global single-item path（D 本次派工證據；其精確內部 key/consumer 未附，資料不足，無法確認）

M1_SUPPLY_EXECUTOR_SETTING_SOURCE = character-scoped config → nativeSupplyPolicy → supplyPolicy

SAME_SOURCE_OF_TRUTH = NO（依 D global precheck 證據與本輪 Web projection 交叉比對）

SETTINGS_NATIVE_POLICY_SPLIT = YES

Web 未寫入 global HP/recovery environment，也不能用 per-character 設定冒充 global mutation。建議由 D 令 recovery eligibility 消費同一角色已被 Native 接受的 supplyPolicy，保留 disabled/invalid/missing policy 的 fail-closed；缺省與legacy策略須在 Native contract 明定，本輪不新增字段或修改全域值。

## Owner 與最小後續介面

TRAVEL_HANDOFF_OWNER = SHARED

POST_STOP_SECOND_COMMAND_OWNER = WEB（取消缺口）；HISTORICAL_COMMAND_SUBMITTER = UNKNOWN

RECOVERY_SETTINGS_OWNER = NATIVE（global precheck / per-character executor 的來源分裂）；Web potion/Fly/supply projection 有 bounded PASS，HP global 尚非 Player capability。

1. A/D travel：先確認已存在的 Native Farm parent primitive 能否合法從 off-map IDLE 建立、攜帶 destination 與現有 farmRules，再令現有 travel 成為同 parent 的子任務。回應需可追溯 root intent ID 與 child correlation，抵達由同 parent resume。不能直接把 off-map request 改送現行 start_farm，既有來源註解明定只在 target map 接受。
2. A cancellation：現有 owner 中加入同角色取消邊界，Stop 同時取消 durable/memory/retry intent，所有 await 後與 command enqueue 前檢查同一取消代數；先定義已入 Native queue 的 travel/start 如何與 stop serialization/CAS 配合。只刪 Map 無法處理已被 callback 捕捉的 pending。與 parent contract 協調後在同能力範圍修復，不建立第二套 coordinator。
3. D recovery：提供 global single-item precheck 與 M1 policy consumer 的 exact SHA/symbol，統一 eligibility 來源或明定邊界。Web 不加入猜測的 Native 欄位。

MINIMAL_FIX = 本輪完成分類、可重現測試與介面報告；無 gameplay patch。

SOURCE_CHANGE_REQUIRED = YES，下一輪 Web cancellation 與共享 Farm parent 契約；Native precheck 歸 D。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（保留單一 PA authority，沒有新引擎）。

## Bounded 結果

- `scripts/test-player-farm-coordinator-classification.mjs`：characterization PASS；一般跨圖1 travel+1 start、重複 poll額外start0；Stop memory cancellation KNOWN_GAP_REPRODUCED；productAcceptance BLOCKED。
- `test-auto-farm-same-map-start`：3 cases PASS。
- `test-farm-execution-profile`、`test-m1-hp-potion-profile`：PASS。
- `test-native-supply-policy`：14 cases PASS。
- `test-m1-config-capability-gate`：46 fields、16 editable、25 disabled、unsupportedEditable0，PASS。
- `test-openkore-config-schema`：8 profiles、31 mappings，PASS。
- `test-combat-attack-mode-readonly`：1440×900／390×844 direct numeric save、reload、restore、invalid、keyboard、arrayNumeric PASS，隔離 HTTP/in-memory fixture，非 Production。
- `persistent-agent/test-relocation-policy`：16/16；executor：24/24；command-surface：12/12；coordinator：5 個結果群 PASS。
- `scripts/test-persistent-agent-web-canary.mjs`：本 checkout 無此路徑，未計 PASS；現行 web-canary 由上述實際 import 與 bounded coordinator 測試覆蓋部分契約，沒有宣稱完整替代原測試。

## F 最小 live recipe（本輪不執行）

1. 固定 Web/Native SHA，沿用合法 TEST_PLAYER，SERVER_AGENT resident、PERSISTENT_IDLE、非目標圖、合法目的地、Supply ready。選圖確認一次；記錄 POST /api/grind-target request/response/trace、character/account、revision。
2. 在**現行來源**的普通跨圖分支，預期 world_map_teleport=1、start_navigation=0、start_farm=1，由 Dashboard arrival poll發出後者。這是來源分類對照，不能通過要求 SAME_PARENT_INTENT=YES 的新產品 gate。
3. 共享介面修正後，以 D/A 確定的 exact command contract 凍結計數再執行正式驗收。必須一個 Farm root、一個 travel child、第二個無關 start=0；若主流程以 start_farm 建根，該指令預期1且不得再由 arrival timer補送。具體 accepted action 名稱尚未確立，不能預填 PASS。
4. 證明權威 travel→arrival→同root AUTO_FARM→TARGET；同步錄 Browser LOG、minimap destination、移動 marker。API成功不替代 Browser。
5. 第二個 bounded scenario：在允許 Stop 的 travel/recovery 階段操作一次Stop，等 Stop CONFIRMED；涵蓋到站 callback、下一輪poll與retry窗口。後續 start/restore 必須0；讀取pending disk/memory/correlation evidence。不要從另一個fixture推定本角色結果。
6. Recovery scenario另排：同角色明確HP item規則與buy rules，核對被接受payload及實際消費；global HP30/60不標為玩家設定驗收。D未完成precheck統一前該項 BLOCKED。

## 結案狀態

SOURCE_CLASSIFICATION = COMPLETE

SOURCE_REGRESSION = PASS（上列成功項目；缺檔測試另列）

PRODUCT_GATE = BLOCKED_SHARED_PARENT_AND_WEB_CANCELLATION

READY_FOR_PRODUCTION_DEPLOY = NO

PRODUCTION_TOUCHED = NO

PLAYER_STATE_MUTATED = NO

RUNTIME_RESTARTED = NO

本輪僅新增本報告與 source characterization script。GIT_CHECKPOINT 由提交 receipt／最終回報提供，避免文件自引用 commit SHA。
