# G8L-211 彩虹橋與玩家主流程盤點（唯讀）

查證日 2026-10-17｜執行者 Claude CLI claude-sonnet-5-5 high｜全程唯讀（只讀檔與 `git show`／`git grep`，沒改檔、沒碰正式機與 DB、沒開瀏覽器、沒跑任何測試）
程式基準：Web = `E:/codex-task-data/main-ro/wt`（6a66b61d）；Native = `origin/main` b608719（2026-10-17 11:58，含 #62、#63）。
判定用語：**FACT** = 讀程式直接看到；**INFERENCE** = 由程式推論，沒實跑；**UNKNOWN** = 查不到。

## 白話摘要（10 行）
1. 玩家畫面上的三種狀態（掛機中／補給中／待機中）完全靠 Native 推來的 state（map、phase、supply）決定，**不依賴 command 推送**，這部分 OK。
2. 彩虹橋「設定掛機地圖」（野外圖）在現行 main **後半段是斷的**：#211 把網頁伺服器負責「抵達後送 start_farm、寫入掛機目標」的接力程式（`reconcileRelocations`）整支刪掉，Native 沒有接手。結果（不需補給時）角色被傳到目標圖後停在**待機中**，不會開始掛機。（FACT：程式；INFERENCE：正式機實況）
3. 此時網頁還在等「地圖＝目標且 phase＝AUTO_FARM」，永遠等不到，彩虹橋被鎖在等待狀態，重新整理頁面才解除；而且新的掛機地圖根本沒被寫入。
4. 正在掛機時按彩虹橋或「回世界樹」：伺服器會先送 stop_farm，**停完之後直接回 409 `MANUAL_TRAVEL_SETTLEMENT_TIMEOUT`，不傳送**（#211 把等待迴圈改成單次檢查）。玩家要再按第二次才會走。
5. 「被拒絕／失敗」的回報全靠 `command` 推送，而 Native 從不送這種事件，所以彩虹橋被拒、開始掛機被拒、回世界樹等都**看不到結果**；「回世界樹」就算已抵達，網頁也會等滿 75 秒顯示「伺服器尚未確認抵達」。轉蛋從野外進入要先回世界樹，同樣受影響。
6. 服務用完之後：網頁關窗**什麼指令都不送**；Native 在「進服務」完成那一刻就已把角色改回 PERSISTENT_IDLE 並清掉掛機意圖，所以**不會自動恢復掛機**，留在世界樹待機中——**與產品前提一致（OK）**。
7. 轉蛋不走 service_enter；Native 與網頁都要求「已經在世界樹」（`GACHA_WORLD_TREE_REQUIRED`），不在就先用「回世界樹」（見第 5 點的問題）。
8. 玩家沒有「停止掛機」按鈕（`#stop` 被 `SHOW_CHARACTER_AUTONOMY_BUTTON=false` 隱藏）；停止只會發生在彩虹橋、回世界樹、進服務時。
9. 設計文件自己寫明「Web 背景接力已斷開，必須由 Native 接手，Native #55 就緒前不得 promotion」（`docs/g211/notify-wire-protocol.md:209-211,237,239`）；但正式機已上 #211，所以這些缺口現在是**活的**。
10. 與服務入口同病（等不到 command 推送）的流程共 7 條，另有 3 條不是推送問題而是「接力被刪／迴圈被刪」造成的功能缺口，見第 3、5 節。

---

## 1. 文字流程圖

### 1-A 彩虹橋「設定掛機地圖」（野外圖，kind=farm）
```
玩家：開彩虹橋 → 選野外地圖 → 按「設定掛機地圖」→ 確認窗（文案：「需要補給時，先前往世界樹，完成後自動前往此地掛機」）  app.js:6976-6990
  │
  ▼ 瀏覽器 POST /api/grind-target {mapId, requestId=新UUID}                                           app.js:6997 → dashboard.mjs:11804-11822
  │   （presentation 進入 PREFLIGHT_PENDING，介面暫時鎖住，3 秒後自動解鎖畫面但狀態不變）             app.js:7170-7203
  ▼ 伺服器 queueManualRainbowIntent → …Prepared                                                      dashboard.mjs:3108 / 3157
  │  ① 檢查地圖可選                                                                                   3160-3164
  │  ② 寫 relocation-pending.json（「舊意圖已取消」標記 + manualIntent）                              3239
  │  ③ 讀角色狀態（controller + live）                                                                3252-3263
  │      ├ 已待機(IDLE) ───────────────────────────────────────────────→ 往 ④
  │      └ 掛機中／補給／死亡維護 ─→ 送 stop_farm（command_id 由 requestId 衍生） 3302
  │             伺服器內等 Native 結果(PA_RESULT UDP wake，最多 12 秒) 3187 → 3306
  │             ✗ 接著直接 throw 409 MANUAL_TRAVEL_SETTLEMENT_TIMEOUT                                 3310   ← 玩家要再按一次
  ▼ ④ queuePlayerWorldMapTeleport                                                                      3329
  │   a. 角色已在目標圖且待機 → 寫 grind-target.json(3386) + 送 start_farm(3389) → 回 WORLD_MAP_FARM_START_QUEUED
  │   b. 旗標 PA_NATIVE_SUPPLY_POLICY_ENABLED=1 且 Native 判定需補給 → 送 prepare_farm_switch(3427)
  │        → Native 自己跑：去世界樹商人/卡普拉補給 → 傳送 → 開始掛機（m1_switch，含 farmRules；Native persistent_agent.cpp:11515-11735）
  │        → 回 WORLD_MAP_SUPPLY_QUEUED
  │   c. 其他（不需補給）→ [若角色 target_rules 尚無 supplyPolicy：先送 configure_supply_policy 並單次讀回 3072-3102/3407-3408]
  │        → 送 world_map_teleport(kind=farm)(3470) → 回 WORLD_MAP_TELEPORT_QUEUED
  │        → pendingRelocations 記一筆 WAIT_WORLD_MAP_ARRIVAL(3478) ← 沒有任何程式讀它去送 start_farm
  ▼ 202 + command（此時狀態一定是 QUEUED）
Native：process_world_map_teleport(11807) 驗證 → chrif 原子存檔 prepare → persistent_agent_teleport_prepared(17790) 傳送/扣費
        → 存檔確認後 persistent_agent_teleport_confirmed(17859) 把 command 標 CONFIRMED。
        角色狀態仍是 PERSISTENT_IDLE（17859 註解：不投影任何 controller 狀態）。Native 不會自己 start_farm（grep 全無）。
網頁等結果：waitForWorldMapAuthority(app.js:8612-8653)
        成功條件 = 推送的 state：map == 目標 且 phase == AUTO_FARM（app.js:7016-7019）  ← c 路徑永遠達不到
        失敗條件 = StateDelta.commands 推到 REJECTED/FAILED（app.js:8631-8640）          ← Native 不送，永遠收不到
        「等待時間上限」參數被忽略（`_timeoutMs`，8612），只有重新整理頁面（pagehide 會 abort，11304）能脫離。
```
玩家看到的狀態：掛機中 →（stop）待機中 →（傳送後）待機中；c 路徑**不會回到掛機中**。

### 1-B 彩虹橋「前往城鎮」（kind=town，含「回世界樹」按鈕走同一支）
```
彩虹橋選城鎮 → 「前往城鎮」(app.js:8662-8735)；或 [回世界樹] 按鈕／任務分頁(world-tree-return.mjs:63-94,176-184)
  → POST /api/world-map-teleport {mapId, requestId}   dashboard.mjs:11843-11855
  → 同 1-A ①②③（掛機中同樣在 3310 被 409）→ 送 world_map_teleport(kind=town, 費用0)
Native：同上傳送流程；到達後 PERSISTENT_IDLE（待機中）。
網頁等結果：
  · 彩虹橋介面：推送 state 的 map == 城鎮 → 成功（OK，app.js:8719）；被拒只能靠 command 推送（不會來）
  · 回世界樹：必須拿到「command 且附 controller（fresh、g8l_hub、PERSISTENT_IDLE）」才算抵達（world-tree-return.mjs:75-77）
              POST 回應的 command 是 QUEUED 且沒有 controller（getOwnershipCommand dashboard.mjs:3805-3852）→ 轉去等推送 75 秒 → HUB_RETURN_TIMEOUT
```

### 1-C 服務入口（商人／卡普拉／精煉／卡片合成／轉職／拍賣）
```
玩家點世界樹服務 → service-entry-session.mjs:enter
  （若上次留下 SERVICE_FAILED：先 POST /api/automation stop，再等 command 推送 12 秒 :56-79）
  → POST /api/ro/agents/:id/ownership/commands {service_enter, serviceKind, expectedRevision}  :94-105
Native process_service_enter(persistent_agent.cpp:9438)：
  允許 PERSISTENT_IDLE／AUTO_FARM／NAVIGATING → 立即中斷掛機與補給（interrupt_hub_activity 9410）
  → persistent_agent_state_start_service 把 target_rules 換成服務規則、mode=SERVICE_INTERACTION（state.cpp:2260）
  → 走/傳送到世界樹 NPC → 到位後 persistent_agent_state_complete_service：mode=PERSISTENT_IDLE、target_rules=NULL、command=CONFIRMED（state.cpp:2611-2655；Native 14884-14925）
網頁：POST 回應 = QUEUED，之後等 command 推送(含 snapshot＋controller) 90 秒 :135-136 → 前一份報告已證實 BROKEN
```

### 1-D 玩家「開始掛機」（按鈕「玩家狩獵」#start）
```
POST /api/automation {action:'start'}（app.js:9568）→ dashboard.mjs:12016 → queueCanaryAutomation(2692)
  目標圖 = 掛機目標（grind-target.json／預設 prt_fild08）
  · 角色就在目標圖 → 送 start_farm → Native process_start_farm(8898) → AUTO_FARM（掛機中）
  · 角色不在目標圖（例如在世界樹）→ queuePlayerWorldMapTeleport(farm)(dashboard.mjs:2761-2762) → 同 1-A 的 a/b/c
      c 路徑：只傳送，不開始掛機
網頁：state 推送決定標籤；另外 settleAutomationCommand 等 command 推送 60 秒(state-delta.js:625-638)，等不到就顯示「尚未收到遊戲伺服器確認，指令狀態未定」(app.js:9578-9588)
```

### 1-E 補給
```
自動補給：Native 在掛機中依設定（負重、藥水）自動 AUTO_FARM → SUPPLY → RETURN_TO_FARM → AUTO_FARM；網頁只讀 state（phase／supply）
補給設定儲存：瀏覽器 PUT /api/config 或 POST /api/supply-cycle → savePlayerConfig(dashboard.mjs:8685) → configure_supply_policy
              伺服器內用 PA_RESULT wake 等 ≤12 秒（8646、stat-command-queue.mjs:3-22）→ 回應帶 execution.applied（hunt-settings.js:304）
手動補給：沒有按鈕（grep「立即補給／手動補給」為 0）；唯一的玩家觸發是彩虹橋遇到「需補給」→ prepare_farm_switch（1-A 的 b）
```

### 1-F 服務用完（關窗）
```
玩家按服務視窗「關閉」或「返回」→ ServiceEntryContext.close()／back（service-entry.mjs:179、149-154）
  → session.leave()：只清瀏覽器 sessionStorage 與 callback（service-entry-session.mjs:190-195）
  → 畫面顯示「服務視窗已關閉，角色保留在目前位置。」（service-entry.mjs:90）
  不送任何指令。伺服器端在「進服務完成」那刻已是 PERSISTENT_IDLE（待機中），沒有任何程式把它改回掛機。
```

---

## 2. 玩家主流程表

「網頁如何得知」欄：**S** = Native 推送的 state（full／delta）；**W** = 命令入列後伺服器讀一次 DB 的 wake patch（state-sse.mjs:510-603，每個入列指令一次）；**C** = `command` 推送（Native 從不送，Web 唯一來源是 pa-notify-relay.mjs:419-422）；**Q** = 伺服器在請求內用 PA_RESULT wake 等 ≤12 秒（stat-command-queue.mjs:3-22）；**R** = POST/GET 回應。

| # | 流程 | 玩家動作 | 送出的指令 | 伺服器（Native）狀態 | 玩家看到 | 網頁如何得知結果 |
|---|---|---|---|---|---|---|
| 1 | 開始掛機（同圖） | 按「玩家狩獵」 | `start_farm`（`/api/automation`） | PERSISTENT_IDLE → AUTO_FARM（Native 8898） | 待機中 → 掛機中 | 標籤：S/W。提示文字：等 C 60 秒，等不到 → 「指令狀態未定」 |
| 2 | 開始掛機（不在目標圖，如世界樹） | 同上 | `world_map_teleport`(farm)（無補給）或 `prepare_farm_switch`（需補給） | 前者：傳到目標圖後停在 IDLE；後者：Native 補給→傳送→自己開始掛機 | 前者：一直待機中；後者：補給中 → 掛機中 | S；失敗：只有 C（收不到） |
| 3 | 停止掛機 | 沒有按鈕（隱藏）；API 仍在 | `stop_farm` | AUTO_FARM → IDLE（process_stop_farm 13215） | 待機中 | R 附 controller；仍會等 C 60 秒 |
| 4 | 彩虹橋設定掛機地圖 | 見 1-A | `stop_farm`(若在掛機) → [`configure_supply_policy`] → `world_map_teleport`／`prepare_farm_switch`／`start_farm`(已在該圖) | 見 1-A | 見 1-A | stop 步驟：Q；傳送後：S；失敗：C（收不到） |
| 5 | 彩虹橋飛城鎮 | 見 1-B | `stop_farm`(若在掛機) → `world_map_teleport`(town) | 抵達 → PERSISTENT_IDLE | 待機中 | 成功：S；失敗：C（收不到） |
| 6 | 回世界樹 | 按「回世界樹」或任務分頁 | 同 5（地圖 g8l_hub） | 抵達 hub → PERSISTENT_IDLE | 待機中 | 只認 C 附 controller；等 75 秒後報「尚未確認抵達」 |
| 7 | 用世界樹服務（6 種） | 點服務 | `service_enter` | →SERVICE_INTERACTION→（到位）PERSISTENT_IDLE | 待機中 | 只認 C 附 snapshot＋controller（90 秒）→ 前報告 BROKEN |
| 8 | 服務內操作（買賣、存取、精煉、合成、轉職、拍賣） | 各服務按鈕 | `service_shop_*`、`service_storage_*`、`service_refine_item`、`service_card_synthesis`、`service_job_change`、`service_auction_*` | PERSISTENT_IDLE 下執行 | 待機中 | R 讀一次 + 等 C 12–20 秒 → 「未確定」，要玩家按「檢查結果」再讀一次 |
| 9 | 服務結束 | 關窗／返回 | **無** | 已是 PERSISTENT_IDLE，不恢復掛機 | 待機中 | 不需要 |
| 10 | 轉蛋 | 世界樹點轉蛋 | 在世界樹內：`service_gacha_draw/redeem`；不在：先走 6 | Native 要求在 g8l_hub（`GACHA_WORLD_TREE_REQUIRED`） | 待機中 | 入口：GET `/api/gacha`；抽卡結果：等 C 15 秒 → 「回覆尚未確認，可查詢」 |
| 11 | 自動補給（Native 自動） | 無 | （設定時 `configure_supply_policy`） | AUTO_FARM→SUPPLY→RETURN_TO_FARM→AUTO_FARM | 補給中 → 掛機中 | S |
| 12 | 補給設定儲存 | 儲存設定 | `configure_supply_policy` | 只更新策略 | （狀態不變） | Q + R（execution.applied） |
| 13 | 死亡／卡住 | 無 | 無（Native 自理） | DEATH_*／RECOVERY_BLOCKED／FREQUENT_DEATH_STANDBY… | 待機中（`afkStatusLabel` 對非 AUTO_FARM／IDLE／補給 phase 一律待機中，app.js:6433） | S |
| 14 | 死亡／待機時按彩虹橋 | 同 4／5 | 視情況 `stop_farm` | 死亡中 hp≤0 直接 409 | 錯誤訊息 | 同 4 |

三種狀態的決定規則（FACT，app.js:6425-6437 + state-delta.js:51-67）：`running` 為假 → 待機中；phase 屬 SUPPLY／INVENTORY_MAINTENANCE／RETURN_TO_FARM 或 supplyPhase≠IDLE → 補給中（supplyPhase 含 DEATH／STUCK 等字樣 → 待機中）；phase＝AUTO_FARM → 掛機中；其餘 → 待機中。進服務時 mode 是 SERVICE_INTERACTION 但 phase 維持 IDLE（Native 5654 註解），所以顯示待機中。

---

## 3. 對照「command 推送」問題：逐流程判定

共同事實（FACT）：Native `persistent_agent_notify.hpp` 只有 `full`／`delta`／`gone`（+`combat`）四種 frame（grep 1143/1166/1243/1529），`origin/main` b608719 也是；全 Web repo 只有 `app.js:5340/5358`、`service-push.mjs:41/43` 呼叫 `commands.deliver`，來源只有 relay 轉發的 Native `t:'command'/'service'`（pa-notify-relay.mjs:419-422）。因此 **C 永遠不會到**。「命令完成」唯一會到網頁的路徑是 W（命令結束後 DB 讀一次，以 patch 套 state，不進 commandBus，state-sse.mjs:600、state-delta.js:547-593）。

| 流程 | 判定 | 證據與說明 |
|---|---|---|
| 三種狀態標籤 | **OK** | 只吃 S（app.js:9016-9030 applyPushed、6425） |
| 彩虹橋→城鎮，成功抵達 | **OK** | 條件只看推送 state 的 map（app.js:8719、8626）。前提：Native 會推 map 變化（PR #63 之後有） |
| 彩虹橋→城鎮，被 Native 拒絕（cooldown、invalid_transition、STORAGE_NOT_ADMITTED…） | **可能卡住** | 只在「POST 回應當下已是終態」或收到 C 時才失敗（app.js:8631-8640）；其餘永遠停在「等待伺服器確認抵達」，且 `presentation.state` 不回到 MAP_PORTAL_OPEN，`openWorldMap()` 之後直接 return（app.js:7287、`cancel()` 在 active 時回 false），**重新整理才恢復**。Web 預檢（冷卻、Zeny）擋掉大部分常見拒絕，所以實際機率較低 |
| 彩虹橋→野外「設定掛機地圖」（不需補給，路徑 c） | **壞（非推送問題）** | 傳送成功後沒人送 start_farm：Web 接力已刪（`git show 095a75d56 -- ops/ro-stack/dashboard.mjs`，刪除段含 WAIT_WORLD_MAP_ARRIVAL→`queueArrivedFarmActivation`），Native 全檔無接續（`process_world_map_teleport`、`persistent_agent_teleport_confirmed` 都不開始農場）。網頁等 AUTO_FARM 永遠等不到，卡到重新整理；掛機目標檔 grind-target.json 也只在「已在該圖」那條寫（dashboard.mjs:3386），傳送路徑沒寫 → 下次「玩家狩獵」又會被送回舊目標圖。**正式機實況 UNKNOWN**（沒查 DB），但 prod 就是 #211 之後的版本 |
| 彩虹橋→野外（需補給，路徑 b `prepare_farm_switch`） | **成功 OK／被擋時可能卡住** | 成功：Native 自己補給、傳送、開始掛機，網頁看 S（OK）。Native 把意圖標 BLOCKED（負重、Zeny 不足等）時狀態不會到 AUTO_FARM，網頁無錯誤提示，等待同上 |
| 彩虹橋→野外（已在該圖，路徑 a） | **OK／被拒時可能卡住** | start_farm 成功→S；被拒→C（收不到） |
| 掛機中按彩虹橋或回世界樹 | **壞（非推送問題）** | 單次檢查後直接 409（dashboard.mjs:3297-3310）；#211 把 25 秒 40 次的等待迴圈（`git show 095a75d56` 的 `-const deadline…-for…-sleep(250)`）改成單次。使用者要按第二次。對應測試 `scripts/test-world-tree-hub-destination.mjs:426,473-480`、`scripts/test-g112-manual-rainbow-intent.mjs:104` 仍以「迴圈／sleep 次數」為前提 → INFERENCE：這些測試與現行程式不符（沒跑） |
| 首次彩虹橋／玩家狩獵（角色 target_rules 沒有 supplyPolicy，例如剛用完服務；旗標開啟時） | **可能第一次失敗** | `ensureIdleFarmSupplyPolicy`：送 configure_supply_policy 後只讀一次 live status（dashboard.mjs:3090-3101；原本 60×250ms 迴圈被刪），讀不到「新鮮且 revision 相同」就 503 `SUPPLY_PREFLIGHT_UNAVAILABLE`。complete_service 會把 target_rules 清成 NULL（Native state.cpp:2634），所以**用完服務後的第一次**最容易碰到。旗標在正式機是否開：UNKNOWN（但真人有 configure_supply_policy 紀錄，前報告 2a，推測為開） |
| 開始掛機（#start）的提示文字 | **可能卡住（只影響提示）** | state-delta.js:625-638 等 C 60 秒；等不到丟「尚未收到遊戲伺服器確認，指令狀態未定」；標籤仍由 S 正確更新 |
| 開始掛機（不在目標圖） | **壞（非推送問題）** | 同「設定掛機地圖」路徑 c |
| 回世界樹 | **可能卡住（高）** | world-tree-return.mjs:75-89：`ready()` 要 `command.controller`；POST 回應沒有 controller（3805-3852 的 command 只是 DB 一列）→ 等 C 75 秒 → `HUB_RETURN_TIMEOUT`（不是 refused，所以 pending id 被保留，重按也一樣）。遊戲裡角色其實已到世界樹、標籤也變待機中，但提示是失敗，且期間世界樹全部入口被 teleportLock 鎖住 |
| 服務入口 6 種 | **壞** | 前報告 `g211-service-entry-prod-20261017/REPORT.md` |
| 服務內交易（Kafra、商人、精煉、卡片、轉職、拍賣、World Tree core） | **可能卡住（需手動檢查）** | 都是「讀一次＋等 C」：kafra-ui.mjs:71-73、merchant-ui.mjs:237-244、refine-session.mjs:77、card-synthesis-session.mjs:73、job-change-session.mjs:42、auction-client.mjs:96、world-tree/core.mjs:201。Native 通常 1 秒內完成，第一次讀到 QUEUED，等不到 C，12–20 秒後變「未確定」，玩家按「檢查結果」才會再讀一次（INFERENCE，前報告同） |
| 轉蛋（已在世界樹） | **入口 OK；結果可能卡住** | 入口 GET `/api/gacha`（gacha-shell.mjs:10-17）；抽卡後等 C 15 秒（poc/gacha-v1/app.js:308），逾時顯示「回覆尚未確認，可查詢或重試原指令」，要手動查收據 |
| 轉蛋（在野外） | **可能卡住（高）** | 先 `worldTreeReturn.run()`（gacha-shell.mjs:19），同「回世界樹」 |
| 補給設定儲存 | **OK** | 伺服器內 Q 等待（dashboard.mjs:8646、8902-8904、stat-command-queue.mjs:3-22），回應帶 applied |
| 自動補給與死亡／卡住的顯示 | **OK** | 只看 S |
| 聊天、配點、技能、重置（非本次主流程） | **可能卡住（提示）** | 等 C：app.js:10316、10647、11041、11103 |
| 地圖重啟後恢復掛機（off-target 延後恢復） | **UNKNOWN** | Web 背景恢復已斷開（notify-wire-protocol.md:209-211、dashboard.mjs:3025-3034 只剩宣告）；Native 端 AUTO_FARM_RESTORE_DEFERRED 沒有逐行查 |

---

## 4. 服務用完後現況（回答第 4 題）
- **網頁關服務窗送什麼：無。** `close()` → `session.leave()` 只清 sessionStorage 與 callback（service-entry.mjs:179、service-entry-session.mjs:190-195）；程式註解自己寫「Closing the view invalidates callbacks only. It never cancels a Native command.」（:15）。`restoreFarm()`（service-entry.mjs:43）只是把被藏起來的「狩獵」分頁 DOM 放回去，不是遊戲指令。
- **伺服器會不會自動恢復掛機：不會。** `process_service_enter` 以 `persistent_agent_state_start_service` 把 `target_rules` 換成服務規則，並 `interrupt_hub_activity` 清掉補給／農場意圖（Native 9410-9436、9483-9503；state.cpp:2260）；到位後 `persistent_agent_state_complete_service` 設 `agent_mode='PERSISTENT_IDLE'`、`target_rules=NULL`（state.cpp:2634-2655）。沒有任何「服務結束 → 回掛機」的程式。
- **與產品前提：一致。** 角色留在世界樹、待機中，由玩家再決定開始掛機或用彩虹橋。
- **例外與提醒**：(1) 「補給」的回程是另一條路（Native 的 m1_switch 會自動返回掛機地圖），彩虹橋確認窗文案「需要補給時，先前往世界樹，完成後自動前往此地掛機」講的是這條，不是服務；兩者行為不同，文案容易讓人誤解。(2) 因為 complete_service 清空 target_rules，用完服務後的第一次「開始掛機」可能先撞到上面的 `SUPPLY_PREFLIGHT_UNAVAILABLE`。
- **轉蛋是否要求回世界樹：要。** Native `process_gacha` → `pa_gacha::rejection`：不在 g8l_hub 回 `GACHA_WORLD_TREE_REQUIRED`（persistent_agent_gacha.hpp:85-93、persistent_agent.cpp:13587-13620）；Web `admitGachaIntent` 先擋 409（gacha-transaction.mjs:63-65）。轉蛋**不走 service_enter**，不在世界樹時由網頁先呼叫「回世界樹」（gacha-shell.mjs:19）。注意 Native 轉蛋只要求「在 hub＋常駐＋revision 符合」，沒有要求 PERSISTENT_IDLE（INFERENCE：補給途經 hub 時理論上可交易，屬邊角）。

---

## 5. 與產品前提不一致處清單

產品前提：角色伺服器常駐；玩家只看三種狀態；用世界樹服務前回世界樹並待機；服務用完留在世界樹待機、不自動恢復；由玩家決定開始掛機或用彩虹橋設定掛機地圖。

| # | 不一致 | 嚴重度 | 證據 |
|---|---|---|---|
| 1 | 彩虹橋「設定掛機地圖」（不需補給）傳送後不開始掛機、不寫入新目標，網頁卡在等待 | 高 | 1-A；dashboard.mjs:3470-3483、3386；`git show 095a75d56` 刪除 reconcileRelocations；Native 無接續 |
| 2 | 從世界樹按「玩家狩獵」（目標圖≠目前圖）同樣只傳送不開始 | 高 | dashboard.mjs:2761-2762 |
| 3 | 掛機中按彩虹橋或「回世界樹」：第一次只停不走（409），角色停在原地待機 | 高 | dashboard.mjs:3297-3310 |
| 4 | 「回世界樹」就算抵達，網頁仍報「尚未確認抵達世界樹」，並鎖住世界樹入口 75 秒 | 高 | world-tree-return.mjs:75-89 |
| 5 | 轉蛋從野外進入依賴第 4 點 | 中 | gacha-shell.mjs:19 |
| 6 | 服務入口全壞（前報告），服務內交易需手動檢查 | 高 | 前報告；第 3 節 |
| 7 | 任何「被拒絕」都不會顯示給玩家（彩虹橋、開始掛機、停止） | 中 | 第 3 節 |
| 8 | 玩家沒有「停止掛機」控制（#stop 隱藏）；停止只發生在副作用中 | 待確認 | app.js:11270-11272 |
| 9 | 用完服務後第一次開始掛機可能先失敗（`SUPPLY_PREFLIGHT_UNAVAILABLE`） | 中 | dashboard.mjs:3072-3102；state.cpp:2634 |
| 10 | 彩虹橋確認窗文案「完成後自動前往此地掛機」只在補給路徑成立，一般路徑做不到 | 中 | app.js:6979 |
| 11 | 重啟後「延後恢復掛機」Web 端已斷、Native 端是否接手未查 | UNKNOWN | notify-wire-protocol.md:209-211 |

**一致的部分**：三種狀態來源、進服務後待機、服務用完不自動恢復、轉蛋需在世界樹。

## 6. 補充與限制
- 沒有連正式機、沒查 DB、沒開瀏覽器、沒跑測試；所有「壞／可能卡住」都是**靜態程式推論**。真人 10/16 19:00 後的 DB 指令只有 world_map_teleport 2、configure_supply_policy 2、start_farm 1（前報告 2a），無法判斷是否就是第 1、2 點的受害者，**需要用測試角色實測才能確認**。
- 正式機 Native 為 7b35c385、本報告 Native 只看 origin/main b608719。「沒有 command／service frame」兩版都成立（前報告已證實 7b35c385，我重查 b608719）；「Native 沒有傳送後接續開始農場」我只驗證了 b608719，7b35c385 未逐行比對（INFERENCE：較舊版本不會比較新）。
- 設計文件 `notify-wire-protocol.md:239` 寫「Promotion remains blocked until Native #55 is live」，但前報告顯示 #211 已於 10/16 19:01 上線；可能需要中控確認這個閘門的現況。
- 修法方向（意見，非本次範圍）：(1) 服務入口報告的方案 (c)「dashboard 在 wake 時自己推 command 事件」一次修好第 3 節大部分「等 C」問題；(2) 彩虹橋後半段需要有人接力——短期可在 wake／state 推送時由 Web 補送 start_farm 並寫 grind-target.json，長期照設計文件由 Native 做；(3) 把 3310 的單次檢查改成「停止確認後再讀一次並續走」。
