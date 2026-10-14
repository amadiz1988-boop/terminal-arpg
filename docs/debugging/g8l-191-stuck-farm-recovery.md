# G8L-191 根因與來源比較

範圍：G8L-191 切圖停止、恢復與隔離回歸，Web PR #64 保留 Opus review。依12:23裁示，G8L-193掛機循環、持久化deferred計數與Native交易讀回等待已拆至獨立本機分支；本PR不交付其來源。Production寫入、部署及合併未執行。

## 施工前來源閘門

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_REFERENCE_ATLAS_TRIGGERED = YES
OPENKORE_ATLAS_SEARCHED = YES
RATHENA_ATLAS_SEARCHED = YES
OPENKORE_ATLAS_TOPIC = STORAGE／SUPPLY_AUTOMATION／WEIGHT_THRESHOLDS／RECOVERY
OPENKORE_ATLAS_FILES = docs/openkore-reference/reference-index.yml；docs/openkore-reference/supply.md；docs/openkore-reference/m1-supply-storage-sell-reuse-gate.json
OPENKORE_CAPABILITY_EXISTS = YES
OPENKORE_REFERENCE_VERSION = pinned 51de1dd
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_REFERENCE_SOURCE = 既有 supply dossier 與 reuse gate 的 pinned source reconstruction
OPENKORE_REFERENCE_DATE = 本輪 2026-10-14 核讀；上游內容沿用既有 dossier
OPENKORE_REFERENCE_INHERITED = YES
REFERENCE_DOSSIER = docs/openkore-reference/m1-supply-storage-sell-preflight-gate.md
OPENKORE_REFERENCE_FILES = src/AI.pm；src/AI/CoreLogic.pm；src/Commands.pm；control/config.txt（pinned pointers）
OPENKORE_REFERENCE_SYMBOLS = shouldStartAutoStorage／shouldStartAutoSell／storageAuto／buyAuto
OPENKORE_CONFIG_KEYS = storageAuto／sellAuto／buyAuto／itemsMaxWeight_sellOrStore／itemsMaxNum_sellOrStore
PROJECT_LAST_GOOD_OPENKORE_CONFIG = player_2000034 config.txt 與 items_control.txt，沿用 dossier 的既有重建
PROJECT_LAST_GOOD_OPENKORE_CONFIG_SOURCE = 上述 preflight dossier；未把單一角色門檻硬編碼
PROJECT_LAST_GOOD_OPENKORE_CONFIG_VERSION = pinned source dossier
PROJECT_LAST_GOOD_OPENKORE_CONFIG_PROVENANCE = inherited dossier；本輪未讀取正式玩家檔案
OPENKORE_LAST_GOOD_BEHAVIOR = 壓力觸發存倉，明確政策才賣，買藥後返回掛機；服務失敗有界退出
OPENKORE_TRIGGER_CONDITION = 權威重量／格數及低補給
OPENKORE_STATE_MACHINE = need storage → route → open → deposit → close → sell／buy → return
OPENKORE_SUCCESS_PATH = 權威存倉及購買讀回、回原圖、恢復戰鬥
OPENKORE_FAILURE_PATH = 倉庫滿／不可賣／資金不足保持失敗原因
OPENKORE_RECOVERY_PATH = 關閉舊 NPC context、有界重試、保留玩家停止入口
OPENKORE_RETRY_POLICY = 現行內部至多三次；新 revision 綁定的玩家意圖可替換終止意圖
OPENKORE_EDGE_CASES = 裝備／favorite／bound／keepAmount／倉庫容量／殘留對話
OPENKORE_AUTHORITY_BOUNDARY = PA／SERVER_AGENT → rAthena，OpenKore runtime 0
PROJECT_LAST_GOOD_CHECKED = YES，Native ba33f11b 與 4d805113 的 diff／正常補給現行 source
RATHENA_AUTHORITY_CHECKED = YES，storage.cpp::storage_storageadd／storage_storageclose；persistent_agent.cpp 原交易與讀回
CURRENT_PA_CHECKED = YES，Native main 953340a867b90d0f19de301ba146a70225e059b3
CURRENT_GHOST_ISLAND_BEHAVIOR = 正常補給計算存倉／出售；切圖仍固定 false；BLOCKED 後 Web 停止與新意圖遭拒
BEHAVIOR_DIFFERENCES = 切圖漏走已恢復的存倉；失敗意圖被當作仍在執行的互斥鎖
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES，沿用政策、服務、權限、revision CAS、交易讀回與冷卻
REFERENCE_CONFLICT_RESOLVED = YES，附錄 3 明示修復已確認 bug；玩家自行關閉倉庫依然尊重
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED
OPTIMIZATION_REASON = 重用現有服務狀態機，恢復切圖與一般補給一致的需求計算
REUSE_CLASSIFICATION = ADAPT／REGRESSION_RESTORE
OPENKORE_REFERENCE_GATE = PASS（候選技術修正）；免費費用政策為另列新玩法

## 修正前證據

Web 原函式隔離回歸：6 項，4 FAIL、2 PASS。Native 原函式編譯後隔離回歸：12 項，7 FAIL、5 PASS。證據保存於指定 run 目錄 web-before.log 與 native-before/result.json。這些結果的 layer 為 source／offline doubles，真實角色、MariaDB durability 與 Browser 尚未驗收。

## 來源決策

現行 Renewal 與 Hub 服務為 active baseline。切圖使用與 handle_m1_farm_supply 相同的 needStorage／needSell 計算，存倉先於商店；存倉與出售仍由玩家政策及 rAthena 物品保護裁定。原 ba33f11b 的切圖硬編碼已由任務附錄 3 明確退休。沿用 storage_storageadd、npc_selllist、npc_buylist、pc_setpos、pc_payzeny；沒有新增交易權威或導航引擎。

## 現行費用與補藥決策

2026-10-14 10:45 附錄要求完整移除免費傳送候選，包含旗標、執行路徑與測試。保留既有等級、傳送費與冷卻。部分購藥及零購入返場由 G8L-194 接續；HP 80% 門檻由 G8L-196 owner 處理。G8L-193後續證據保留於獨立本機分支。

## 驗收界線

本輪明示禁止 Production 寫入；AGENTS.md 禁止第二套 rAthena runtime。隔離函式 fixture 可執行，真實測試角色的兩輪補給閉環須在已核准部署後使用唯一 canonical runtime。完成數與各步事件只依實際證據填寫。部署後重現步驟及尚未完成的驗收列於 PROPOSAL 與 RESULT.md。

## 同類狀態處置

| 發現 | 目前來源 file:line | 處置 | 根因／最小解或保留原因 |
| --- | --- | --- | --- |
| F1 | src/map/persistent_agent.cpp:10468；src/map/persistent_agent.cpp:10726；ops/ro-stack/persistent-agent/web-canary.mjs:220 | FIX_MINIMAL | 終止意圖鎖住新目標及 Stop。新 command/revision 取代終止父意圖，Rainbow 先取得 Stop 最終狀態與 revision 再重讀。 |
| F2 | src/map/persistent_agent.cpp:10561 | FIX_MINIMAL | 切圖漏存倉。與一般補給相同計算 needStorage/needSell，驗證 Kafra 腳本、menu、路線，先存再賣買。 |
| F3 | src/map/persistent_agent.cpp::m1_switch_sell_and_buy | FIX_MINIMAL | 最新附錄已授權部分購藥與零購入返場，G8L-194 接續；免費傳送候選依10:45完整移除。 |
| F4 | ops/ro-stack/dashboard.mjs::reconcilePersistedRelocations/reconcileRelocations | FIX_MINIMAL | 同一玩家設定 revision 保存五分鐘 backoff 與三次上限；玩家儲存新設定時歸零次數、清除等待並立即評估一次。Native CAS revision 不重置額度；deferred 六次持久化上限由 G8L-193 交付。 |
| F5 | src/map/persistent_agent.cpp:10228；src/map/persistent_agent.cpp:11984 | NO_FIX | 內部補給三次耗盡停止自動重試屬現行安全界線。Stop 已可取消，F1 允許新明示選圖；自動加次數、倉庫滿仍重試改列 PROPOSAL。 |
| F6 | src/map/persistent_agent.cpp:14038 | NO_FIX | 離開掛機圖後記憶體停 farm；AUTO_FARM 仍可 Stop。read model 與自動回圖另案核對，預設自動回圖會代替玩家新移動意圖，本批保留原停止行為。 |
| F7 | src/map/persistent_agent.cpp:13804 | RETURN_TO_USER | HP=1 與負重阻止自然回復。治療／復活／閒置自動買藥屬玩法，列 PROPOSAL；本輪未授權修改 HP 或自然回復。 |
| F8 | ops/ro-stack/persistent-agent/farm-map-supply-preflight.mjs:17；src/map/persistent_agent.cpp:10800 | FIX_MINIMAL | 超過 maxWeight 是可觀測狀態。Web 改交給補給，Native 對同一超重條件在 CAS、費用與 warp 前拒絕普通進場。負值、過期、錯誤身份仍拒絕。 |
| F9 | src/map/persistent_agent.cpp:5216；src/map/persistent_agent.cpp:12036 | NO_FIX | SERVICE_FAILED 保留 Stop 出口，Web/Native 支援停止。自動重跑 NPC 會重複交易，維持明示操作。 |
| F10 | src/map/persistent_agent.cpp:15232 | RETURN_TO_USER | 認證 session 消失後隔離，claim 終態結算另案交 Native owner。候選方向為只取消匹配 command/epoch 的舊 claim，保留 quarantine；本批沒有合法 auth-loss fixture，保留 OPEN，不宣稱已修。 |
| F11 | src/map/persistent_agent.cpp:10468 | NO_FIX | SUPPLY_POLICY_UNAVAILABLE 掩蓋路線細節屬診斷品質，無獨立永久鎖；F1 恢復新意圖出口。後續可拆明確 reason，保留現有 contract。 |
| F12 | src/map/persistent_agent.cpp:7903 | NO_FIX | 重啟後無合法 farm context 的隔離保持安全。恢復僅由既有受控 quarantine 工具重新裁定，保留 owner/identity/lease 檢查。 |
| PERSIST_BLOCK | src/map/persistent_agent.cpp:6127；ops/ro-stack/persistent-agent/web-canary.mjs:225 | FIX_MINIMAL | BLOCKED 寫入失敗會留下舊 stage。Web Stop 與 Native m1_pending_farm 對齊；Rainbow 只在 coherent living idle 的失敗 phase 取消殘留 object。 |
| PAID_ARRIVAL | src/map/persistent_agent.cpp:10674 | NO_FIX | 已付費抵達的恢復採現有一次性 Native receipt，不自動重付。新玩家意圖取消舊父意圖，再獨立裁定新交易。 |

## 前輪G8L-191離線驗證

`npm test -- --maxWorkers=1`：9 檔 148/148 PASS，包括本任務 15 項。新測試 targeted oxlint PASS；dashboard node --check PASS；pretest structure budget PASS。獨立 preflight 12、synthetic 44、coordinator source VM PASS。

Native actual-function offline 21/21 PASS；原 baseline 953340a 的同組命令 source 11 FAIL/10 PASS，policy header 為現候選，非完整舊二進位。PA_COMMAND_CONTRACT 741 PASS；M1SupplyAlignment source 20 與 policy assertions PASS。Web 初版全 baseline 4 FAIL/2 PASS；最終 dashboard-only baseline 比較 8 FAIL/7 PASS，imported helpers 保持現候選，明示比較層級。

完整 lint 有 9 個既有錯誤，tsc 有 4 個既有 nullable 錯誤，皆在未修改的 local-ingest-exclusion/native-combat-log 測試。Native Test-M1StopContinuation 在既有 fixture identity 字串 assertion 失敗，該 fixture 函式與 main 完全相同；沒有執行到編譯測試，不宣稱完整 Native 測試全綠。沒有建置整個 map-server。

Browser 最後嘗試隱藏 IAB 得 Browser is not available: iab，Chrome visible=false 得 Capability is not available: visibility；依隱藏視窗要求保留 BROWSER=BLOCKED，fixture Node 已停止。Production、Native runtime 與真實測試角色寫入 0；真實兩輪完成數 0，所有正式 latency 值 NOT_MEASURED。兩輪在啟動前受禁止正式寫入及禁止第二套 runtime 阻擋；未產生虛構事件時間。

部署後程序見 [postdeploy acceptance](g8l-191-postdeploy-acceptance.md)，剩餘玩法見 [PROPOSAL](../proposals/G8L-191-supply-policy-PROPOSAL.md)。SOURCE_READY=YES；PRODUCT_DONE=NO，需 Opus review、合法 runtime fixture、兩輪及 Browser live acceptance。

## 12:23 分拆與 FIX2 邊界

Refs G8L-191。重試額度依玩家設定 revision 裁定，只有 BLOCKED stage 可自動停止舊切圖；超重 SUPPLY_REQUIRED 保留 Native 能力閘門、既有費用與冷卻。G8L-193 文件、Native 離線 runner、deferred 持久化及其測試移至本機 fix/G8L-193-afk-loop，未推送。歷史測試數僅對原先 SHA 有效；本輪最終 SHA 完整 CI 由 CONTROL_LOG 及 PR 評論記錄。真實 Browser、Production 與延遲量測未執行。

完整本機CI於d59325f8首跑534項，531 PASS、2 FAIL、1 SKIP。FIRST_BROKEN_TRANSITION為兩個KRM測試把目前checkout的pin..HEAD固定斷言為TOOLING_ONLY，實際gameplay變更被正確拒絕。FIX_MINIMAL：HP60正例透過既有seam讀取自身隔離Git fixture，要求真正TOOLING_ONLY並比對pin；原checkout正例改為隔離Git的五個實際gameplay path拒絕測試。發布工具、allowlist與預設rehearsal拒絕條件維持原值。最終head全套結果另記CONTROL_LOG與PR64。

## PR #64 Opus findings 本輪最小修正

HIGH、CI、M2、H2 皆依 PROMPT.md 裁示 FIX_MINIMAL。重試的 `attemptRevision` 使用角色 canonical config revision，並保存 `attemptRevisionSource=player-config`；舊 Native marker 首次讀取只遷移來源，保存既有次數與等待。背景 recovery 以 `persistMigration=false` 讀取設定，沿用玩家保存路徑 `savePlayerConfig`／`saveCanonicalConfig`，不產生設定 revision。Native authority revision 繼續供 CAS、freshness 與 command receipt 使用。

玩家設定 revision 增加時，先持久化 attempts=0、retryAfter=0 與新 revision，再立即評估一次。相同 revision 保留三次上限與五分鐘等待；過期 revision 拒絕。離線測試實際使用 config-storage 的讀寫，證明系統 Native revision 增加及重複 recovery 都不產生玩家 revision，玩家保存設定才重置；另測保存後立即呼叫一次 recovery。

M2 能力閘門：超過 maxWeight 時，必須由新 Native 的同身份、同 Native revision、同地圖且新鮮的 live status 回報 `supply_required=true` 與 `supply_reason=SUPPLY_REQUIRED`。這是 G8L-191 Native 在 policy parse 前輸出的超重判定。舊 Native 的無理由／SUPPLY_ITEM_LOW 讀回回傳 `NATIVE_FARM_SWITCH_CAPABILITY_UNAVAILABLE`，Web 不排入 prepare、stop 或 teleport；資料過期與 schema 缺失維持 unavailable。正常重量的既有補給契約保留。

LOCAL_CI_PASS 固定使用 `npm run test:local-ci -- --baseline <main-offline-summary.json> --output <nonproduction-run-folder>`。每次包含完整 16 程式 canonical offline suite、synthetic、KRM、structure、Vitest、變更檔 lint、preflight、active entrypoint、scenario dry-run、語法及 diff check；必須與 exact origin/main 的完整 suite 比對失敗數及名稱。五項已知 main failure 只作基線相等驗收，完整 offline suite 本身仍為 FAIL／exit 1，不宣稱全綠。其餘檢查須成功；沒有完整 suite 或多出 synthetic failure 不得標示 LOCAL_CI_PASS。

H2：Native G8L-191 只在本機，不推送、不開 PR、不占開啟 PR 名額；Native PR 只在 gacha fence43 finalize 後開啟。Native 先部署，再部署 Web #64。本輪只交來源與離線 CI，發布、合併、Production、Browser、兩輪補給及所有玩家延遲量測均 NOT_RUN／NOT_MEASURED。Native compatibility 檢查與最終 SHA 保存於指定 run 的 NATIVE_PUSH_READY.md、RESULT.md，CONTROL_LOG 保存當下紀錄。
