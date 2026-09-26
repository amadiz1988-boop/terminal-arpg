# M1 選圖直接傳送與自動掛機交接

WORKLINE_ID = M1_PLAYER_FARM_DIRECT_TELEPORT_AUTO_START_V1

## 決策與範圍

最新派工取代上一輪共同 Native Farm parent 的要求。保留 `world_map_teleport`，由現有 Dashboard 協調同一次玩家選圖，在權威抵達後呼叫既有 `start_farm`。內部兩指令合法，玩家不需第二次操作。本輪無 Native、Navigation engine、Recovery policy、地圖准入、角色設定或前端呈現修改。

LAST_GOOD = 270e2bbf2f1687c1d8041cce1c2d809b373707ee

CURRENT = SOURCE_CANDIDATE / BOUNDED_BROWSER_PASS / NOT_DEPLOYED

FIRST_BROKEN_TRANSITION = pending selection → arrival/retry/Stop 的 lifecycle 邊界缺乏完整取消及穩定 activation identity

ROOT_CAUSE = Stop 原本只 unlink durable file，已等待中的 memory callback 仍可送指令；啟動的重試／重啟恢復原本建立新 UUID，未固定同一次選圖的 activation。

## 修改前符號

HUNTING_SELECTION_SYMBOL = dashboard/app.js::selectWorldMap / submit.onclick

TELEPORT_REQUEST_SYMBOL = POST /api/grind-target → queuePlayerWorldMapTeleport → queueOwnershipCommand(world_map_teleport)

PENDING_FARM_STATE_SYMBOL = pendingRelocations / relocation-pending.json

ARRIVAL_OBSERVER_SYMBOL = reconcileRelocations / WAIT_WORLD_MAP_ARRIVAL

AUTO_FARM_ACTIVATION_SYMBOL = queueOwnershipCommand(start_farm)

CURRENT_POST_ARRIVAL_ACTIVATION_TRIGGER = CONFIRMED teleport + fresh actual map match + PERSISTENT_IDLE

CURRENT_DELAY_OR_POLLING_IF_ANY = 原有1000ms observation loop；非抵達證據，沒有新增人為等待

## 最小修正

- 新增 `dashboard/farm-operation-lifecycle.mjs`，只管理既有 Web 操作的角色內序列化與取消世代。它不判斷世界狀態、不規劃路線、不產生 gameplay action。
- 選圖先保存既有 canonical Farm rules/profile、目的地、character 與固定 activation command ID，才送出傳送。沒有改 Supply／potion／profile 的值或計算方式。
- `queueArrivedFarmActivation` 再讀 fresh authoritative live map，與目的地一致才啟動；使用同一 durable ID、revision 與 rules。SQL 回應遺失時重用既有 command idempotency，不建立新 start。
- `queueOwnershipCommand` 在非同步 policy resolution 之後、SQL insert 之前再次核對取消世代。Stop 先失效舊世代，待已發出的寫入完成後清除 memory pending／retry，並以取消標記取代待辦檔。標記含 characterId，重啟後阻止同角色舊 intent 恢復。
- Stop 會等已提交的 activation settle，再取最新 controller revision 停止。未 settle 明確回 `farm_activation_settling`，不偽報停止成功；原有 Native CAS 仍保留。只有待辦而角色已IDLE時取消待辦即可，不送無效 Native stop。
- Pending Stop UI availability 只在既有 canary、ownership、enabled、fresh resident gates 成立時開放，不放寬 ownership 或 rollout。
- Farm A 尚待抵達時，只有 B 通過既有目的地、availability、idle readiness、Supply preflight 與 Farm rules 建構才取代 A。忙碌、不合法或冷卻未通過仍拒絕，不建立等待佇列。已取代的 A 晚到不得啟動 A。
- 同圖不傳送；城鎮到站結束，不進 Farm activation。未改 `app.js`、minimap/LOG projection、設定 schema/editor 或原有 Navigation command semantics。

PLAYER_FARM_FLOW_BEFORE = one click → teleport → observer → separate un-fenced activation

PLAYER_FARM_FLOW_AFTER = one click → durable cancellable selection → direct teleport → fresh map match → same selection activation exactly once

## 驗證

所有 source/VM 中 Native、DB、world map變化均為明確隔離 test doubles，不是 Production evidence。Browser測試使用實際 `selectWorldMap`／`act` handler 與簡化DOM、隔離 transport；不是完整 Player Web layout、登入或 Native E2E。

| 測試 | 結果 |
| --- | --- |
| player-farm-direct-teleport | PASS：異圖、重複poll、Stop前／後、await中Stop、合法替換、非法替換、同圖、城鎮、stale live、遺失回應、實際enqueue SQL前fence、取消後重啟觀察器、恢復重用ID |
| player-farm-direct-teleport-browser | 1440×900 / 390×844 PASS；選圖確認request1、activation1、第二次玩家start0、Stop1 |
| auto-farm-same-map-start | 3 cases PASS |
| farm-map-supply-synthetic | 44 cases PASS |
| world-map-supply-cutover | 72 checks PASS；原有same-map檢查更新為指向activation helper及正式admitted分支 |
| world-map-teleport | 40 cases PASS，visible coverage PASS；未修改准入 |
| relocation policy/executor/command surface | 16/16、24/24、12/12 PASS |
| relocation coordinator | 5 組 PASS；fixture接入實際lifecycle helper，未改Navigation流程 |
| M1 config capability | 46 fields、16 editable、25 disabled、unsupportedEditable0 PASS；4 readonly、1 hidden契約保留 |
| numeric direct-save Browser | 1440×900 / 390×844 PASS，直接保存／reload／還原／非法值／鍵盤／清單數字 |
| config schema / Farm execution / HP potion / Native supply projection | PASS；schema8 profiles/31 mappings；supply14 cases |
| node syntax / git diff --check | PASS |

### 明確未通過的擴充檢查

1. 完整 `test-world-map-teleport-presentation`：10 PASS、1 FAIL，私人 `public/ro/client/sfx/official/ready_portal.wav` 在隔離checkout不存在。排除該binary驗證的10項source/presentation測試重跑全PASS。沒有偽造素材或把它加入Git。
2. `test-farm-map-availability-route`：既有測試硬編碼274 maps，目前catalog回281，該斷言FAIL；沒有改catalog、准入或該測試。本次patch不涉及來源catalog／availability投影。這是獨立待處理的fixture期待值差異，未宣稱整套existing tests全PASS。
3. 上述availability測試的Dashboard在隨機本機port、fake DB hooks執行；finally清除子程序。本輪結束確認無此worktree的Dashboard process殘留，未操作8788。

## Required fields（隔離證據）

DIRECT_AUTHORITATIVE_TELEPORT_PRESERVED = YES

NAVIGATION_CHANGE_COUNT = 0（engine／route semantics）

AUTO_FARM_START_REQUIRES_AUTHORITATIVE_ARRIVAL = YES

TIMER_IS_ARRIVAL_AUTHORITY = NO

AUTO_FARM_ACTIVATION_COUNT_PER_SELECTION = 1（正常成功路徑；不確定回應可重送同一command ID，非第二個activation）

PLAYER_SECOND_ACTION_REQUIRED = NO

TEST_HARNESS_SECOND_START_REQUIRED = NO

STOP_CANCELS_PENDING_AUTO_FARM = PASS

POST_STOP_AUTO_FARM_START_COUNT = 0

STALE_FARM_SELECTION_CAN_ACTIVATE = NO

SAME_MAP_REDUNDANT_TELEPORT = NO

SAME_MAP_AUTO_FARM_START = PASS

TOWN_TRAVEL_AUTO_FARM = NO

LOG_USES_AUTHORITATIVE_STATE = SOURCE_PASS（沿用原投影及原Browser等待條件，無新增成功文案）

MINIMAP_PROJECTION_SOURCE_CHANGED = NO

SETTINGS_SOURCE_CONTRACT_GATE = PASS

NUMERIC_DIRECT_SAVE_REGRESSION = PASS

SOURCE_CHANGE_REQUIRED = YES / IMPLEMENTED

FILES_CHANGED = dashboard.mjs、farm-operation-lifecycle.mjs、6個既有／新增test scripts、persistent-agent/test-relocation-coordinator.mjs、CURRENT_STATUS及本報告；exact列表見commit

PRODUCTION_TOUCHED = NO

PLAYER_STATE_MUTATED = NO

RUNTIME_RESTARTED = NO

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（既有PA與指令契約不變）

READY / DONE = SOURCE_CHECKPOINT_READY；指定lifecycle與bounded Browser通過，擴充檢查2項限制如上，Production/live未驗收。此報告不授權部署。

## F 單一代表場景

由中控安排來源／資產准入與授權部署後，F固定Web/Native SHA，使用既有合法TEST_PLAYER從resident PERSISTENT_IDLE開始。選一張合法遠端Farm（例如准入成立的ver_tunn）確認一次，之後不再操作：記錄exact request、teleport command、activation command ID、fresh destination map、AUTO_FARM→SCAN/TARGET。

同時觀察真實Player LOG、minimap目的地、落點座標與後續移動marker。最後Stop一次，確認PERSISTENT_IDLE且沒有延遲重新啟動。無第二次Start、無test harness補送start、無五圖重跑、無額外HIT要求。

LIVE_ACCEPTANCE = NOT_RUN / REQUIRES_F

GIT_CHECKPOINT、REMOTE_BRANCH、PUSHED、WORKTREE_CLEAN由本輪commit及最終receipt回報，不把自引用SHA寫入此檔。
