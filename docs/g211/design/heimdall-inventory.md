# 海姆達爾（Heimdall）傳送動畫：使用時機與現況盤點

查證日期 2026-10-17（台灣時間）｜執行者 Claude CLI claude-sonnet-5-5 high｜全程唯讀（只讀檔案；Native 用 `git grep`／`git show origin/main`（b608719）唯讀查看；沒有改檔、碰正式機、DB、瀏覽器或 curl）
程式版本：E:/codex-task-data/main-ro/wt，HEAD 已用 worktree HEAD 檔確認 = `6a66b61d200ada7abab0f31bc91a1c008b25cbf3`。以下檔案路徑省略前綴 `ops/ro-stack/dashboard/`（`dashboard.mjs` 在 `ops/ro-stack/`）。

## 白話摘要（8 行）
1. 專案裡其實有「兩套」海姆達爾動畫：①彩虹橋（世界地圖傳送／設定掛機地圖）；②服務入口（商人、卡普拉、精煉、卡片合成、轉職、拍賣）。兩套播放時機、結束方式都不一樣。**轉蛋和單獨的「回世界樹」按鈕不播動畫**，只顯示文字遮罩。
2. 彩虹橋：伺服器「接受傳送」後才播，約 7.3 秒；但**畫面最多只鎖 3 秒**（從按下確認算起）。3 秒內伺服器還沒確認抵達，動畫就被切掉，改成右下角小面板「等待伺服器確認抵達」，這時按鈕可以按。只有 3 秒內就抵達，才會播完整支。
3. 服務入口：正式程式裡**動畫不是在點擊後立刻播**，而是等伺服器回「已到達」之後才播，而且只有「從別的地圖傳送過來（CROSS_MAP）」才播；本來就在世界樹（HUB_DIRECT／SAME_MAP）完全不播。
4. 服務入口的動畫播完才會打開服務畫面；動畫載入或播放失敗（最久約 12＋12 秒）會**擋住服務**並顯示「傳送動畫未能完整播放，請重試播放」（彩虹橋則不擋，失敗只轉黑幕＋文字）。播放期間全螢幕黑幕蓋住整頁，其他按鈕、分頁都按不到。
5. 與「正式機服務入口壞掉」的關係：正式機因為網頁等不到 Native 從不送的 command 推送，**動畫第一次根本不會開始**；畫面只會卡在文字「正在前往X，等待伺服器確認。」約 90 秒後顯示逾時。不會無限播放或循環。但玩家按「重試」時，若這個角色當時是被傳送過來的，會**再多等 90 秒後才播一次動畫**，播完仍然顯示逾時（見第 3 節）。
6. 文件：只有 A2 報告（2026-09-27）完整記錄彩虹橋影片規格；服務入口動畫散見 G8L-42 與 CURRENT_STATUS 的短段落；後來的「3 秒上限」「三種結尾＋橫版影片」「傳送鎖」「服務入口只在已到達後才播」都沒有同步更新到文件，A2 報告與現在的程式已不一致。
7. 與產品前提的主要出入：服務入口的動畫是「角色早已被傳送完才播」，不是傳送過程的動畫；「用服務要先回世界樹」對六個服務其實是 Native 自己傳（不需要先按回世界樹），只有轉蛋要先回世界樹；彩虹橋的動畫「不是只在不在世界樹時」，任何被接受的傳送都播。
8. 先前 G8L-211 服務入口報告裡「角色不在大廳時會先播傳送影片（:98 startMedia）」這句，依 main 程式看**不成立**（正式程式從未傳入位置提示，所以點擊當下一定不播），建議該報告更正；詳見問題 P1。

---

## 1. 動畫什麼時候播、什麼時候不播（時機表）

「播不播」欄中的 **film** = 全螢幕海姆達爾影片（隨機三種結尾 stern／wave／salute；桌機橫版 16:9、手機直版；片長約 7.3 秒）。

### 1A 彩虹橋（世界地圖）— `createHeimdallMedia` ＋ `world-map-teleport-presentation.mjs`

| 情境 | 播不播 | 怎麼結束 | 依據 |
|---|---|---|---|
| 城鎮傳送（點城鎮→「前往城鎮」），角色不在該城鎮，伺服器接受（回 WORLD_MAP_TELEPORT_QUEUED） | **播**（接受後才顯示；確認鈕按下時只做靜音預備，不顯示） | ①3 秒內伺服器確認抵達→影片播到 `ended`（~7.3 秒）→回地圖＋「已抵達」；②3 秒內沒抵達→**第 3 秒強制停影片**，改小面板等推送 | `app.js:8699-8725`、`app.js:7216-7218`、`dashboard.mjs:3484`、`world-map-teleport-presentation.mjs:59-91` |
| 城鎮傳送，已在該城鎮（ALREADY_ON_TARGET_MAP） | **不播**，顯示「已在此城鎮」 | 即時 | `dashboard.mjs:3373-3375`、`app.js:8709-8714` |
| 設定掛機地圖（野外／洞穴），要傳送過去（WORLD_MAP_TELEPORT_QUEUED） | **播** | 同上（3 秒規則，等「抵達＋AUTO_FARM」） | `app.js:6997-7031`、`dashboard.mjs:3463-3485` |
| 設定掛機地圖，需要先補給（WORLD_MAP_SUPPLY_QUEUED，先去世界樹補給再去目的地） | **播**（只要不是 FARM_START_QUEUED 都叫 `preflightAccepted`）；3 秒後切成小面板，最多等 300 秒（推送） | 抵達並進入 AUTO_FARM 才收尾 | `app.js:7010-7020`、`dashboard.mjs:3439-3440` |
| 設定掛機地圖，角色就在該圖（待機中）→只是啟動掛機（WORLD_MAP_FARM_START_QUEUED） | **不播**（不傳送，`preflightRejected` 還原） | 關閉地圖 | `app.js:7010,7021-7025`、`dashboard.mjs:3376-3406`、`scripts/test-world-map-supply-cutover.mjs:94-95` |
| 設定掛機地圖，已在該圖且正在掛機 | **不播**，「已在該地圖掛機」 | 即時 | `dashboard.mjs:3373-3375`、`app.js:7003-7008` |
| 伺服器拒絕（冷卻、Zeny 不足、忙碌等） | **不播**（未進入 TELEPORT_CONFIRMED）；若在播放中才被推送拒絕→影片停、顯示原因 | 即時／推送 | `app.js:7033-7053`、`world-map-teleport-presentation.mjs:25-35,92-96` |
| 影片載入失敗／404／無法播放／autoplay 被擋 | 轉**黑幕＋「正在前往X」文字**，**不擋傳送**，抵達後照常收尾 | 抵達推送 | `heimdall-media.mjs:156-161,175-179,197,201`；A2 報告「MEDIA_FAILURE_BLOCKS_TRAVEL = NO」 |

> 彩虹橋「走路／直接／傳送」三種模式的區別在這條路不存在：網頁**不看** HUB_DIRECT／TELEPORT／WALK_FALLBACK，只看伺服器回的 `reason`，且只要「被接受的傳送」就播，**與角色原本是否在世界樹無關**（例如從野外傳回城鎮也播）。

### 1B 服務入口（商人／卡普拉／精煉／卡片合成／轉職／拍賣）— `createServiceMedia` ＋ `service-entry-session.mjs`

動畫何時開始取決於 Native 回的收據 `entryMode`（不是 travelMode）：`SAME_MAP`＝原本就在世界樹地圖；`CROSS_MAP`＝從別的地圖來。Native main 只會產出 `HUB_DIRECT`（同圖）與 `TELEPORT`（跨圖）（`src/map/persistent_agent.cpp:14873,14884`；`entryMode` 由 `persistent_agent_service_hub.hpp:70-72` 依出發地圖算出，寫入收據 `persistent_agent.cpp:5519`）。

| 情境（收據） | 播不播 | 怎麼結束 | 依據 |
|---|---|---|---|
| **HUB_DIRECT**（已在世界樹，SAME_MAP） | **不播**；伺服器確認後直接開服務畫面（`mediaResult='local'`） | 立即進 READY | `service-entry-session.mjs:145,153,157`；`service-entry-contract.mjs:30-31,37` |
| **TELEPORT**（從別圖傳來，CROSS_MAP） | **播**，但是**在伺服器已確認「到達且就緒」之後**才開始（Native 此時已完成傳送） | 影片 `ended` → READY；失敗→ERROR「傳送動畫未能完整播放」 | `service-entry-session.mjs:143-158` |
| **WALK_FALLBACK／ALREADY_NEAR** | 網頁允許這兩種收據（SAME_MAP→不播；若標 CROSS_MAP→播）；**Native main 目前根本不會產出這兩種**（grep src 為 0；只剩契約文件還在描述） | — | `service-entry-contract.mjs:28,34-38`；Native `git grep` origin/main：只在 `ServiceEntryNativeContract.md` |
| 舊格式收據（沒有 entryMode） | 視為「不是 SAME_MAP」→**播** | 同 TELEPORT | `service-entry-session.mjs:145,152` |
| 重新整理後還原「已就緒」的服務 | **不播**（`mediaResult='restored'`），只重新核對收據與即時狀態 | 立即 | `service-entry-session.mjs:40,152-157,165` |
| 重新整理後還原「未完成」的舊式 FULL 紀錄 | 播（保留播放義務） | 同上 | `service-entry-session.mjs:47-51`；g8l42 文件第 9 行 |
| 點擊瞬間（還沒有任何伺服器回應） | **不播**。`session.enter` 沒有收到 `controllerHint`（production 呼叫端 `service-entry.mjs:144` 不傳），所以呈現模式永遠是 DEFERRED，`startMedia()`（:99）只在 `FULL` 才會預先觸發，實務上到不了 | 畫面只有文字「正在前往X，等待伺服器確認。」 | `service-entry-session.mjs:25,54,95,99`；`service-entry.mjs:73-75`；全 repo 只有測試傳 controllerHint（`test-g211-snapback-r14e5.mjs:70`、`test-world-tree-entry-points.mjs:115`） |
| 伺服器拒絕（REJECTED／FAILED） | 若動畫已開始就先等它播完才顯示錯誤；沒開始就直接顯示錯誤 | — | `service-entry-session.mjs:140-142,180-185` |
| 動畫載入失敗／404／被擋 | **擋住服務**：ERROR「傳送動畫未能完整播放，請重試播放；角色狀態將重新核對。」；重試會重新核對同一個命令並重播（最多 3 次失敗） | 重試 | `service-entry-session.mjs:116,157-158,184-185`；`service-entry-messages.mjs:65`；`service-entry.mjs:9,79-86` |
| autoplay 有聲被拒 | 自動改靜音再試一次，再失敗才算失敗 | — | `service-entry-heimdall.mjs:63-69` |

### 1C 完全不播動畫的世界樹入口

| 情境 | 播不播 | 做什麼 | 依據 |
|---|---|---|---|
| 按「回世界樹」按鈕／點世界樹分頁（角色不在世界樹） | **不播**，只有文字遮罩「正在傳送到世界樹…」（最久等 75 秒） | POST `/api/world-map-teleport`（mapId=g8l_hub）；已在世界樹就只跳提示「角色已在世界樹」 | `world-tree-return.mjs:15,106,112-113,121,160-161,184`（檔內無任何影片程式） |
| 轉蛋（不在世界樹） | **不播**：先跑上面的「回世界樹」，抵達後才開轉蛋頁；已在世界樹就直接開 | 同上 | `gacha-shell.mjs:3-22` |
| 登入／進主畫面 | 只做**預載**（約 2.5 秒後背景載入影片；省流量／2G-3G 延後），不顯示 | — | `app.js:772-776`；`heimdall-media.mjs:51-53,207-210` |

---

## 2. 動畫怎麼結束、播放期間能不能按別的鈕

| 問題 | 彩虹橋 | 服務入口 |
|---|---|---|
| 正常結束 | 影片 `ended`，**且**伺服器已確認抵達（兩者都要）才收尾；先播完但沒抵達→黑幕＋「正在前往X」 | 影片 `ended` → 才驗證收據＋快照＋即時狀態 → READY 開服務 |
| 是「固定時間」嗎 | 影片本身約 7.3 秒；**但外層 3 秒上限（從按確認算起）會切掉影片**（`app.js:7173`、`releaseWorldMapTravelBlock` `:7264-7278`，測試 `scripts/test-g211-c1-overlay-cap.mjs:87-96`） | 沒有外層上限；只靠影片 `ended` |
| 等伺服器確認？ | 影片不等伺服器；**抵達確認走推送**（`waitForWorldMapAuthority`，`app.js:8612-8653`），沒有輪詢；掛機補給最久等 300 秒、一般 30 秒的參數**只是名義值**（`_timeoutMs` 沒被使用，推送永遠等） | **動畫的開始**要等伺服器收據（推送）；影片本身不等 |
| 逾時怎麼辦 | 載入逾時 12 秒／播放停滯 12 秒→轉黑幕文字、不擋傳送（`heimdall-media.mjs:39,143,201`）；備援只等 800 毫秒讓影片就緒（:176） | 載入 12 秒、播放 12 秒（`service-entry-heimdall.mjs:18,33,62`）逾時算失敗→擋服務、可重試。命令等待另有 90 秒（`service-entry-session.mjs:135-136`）→ SERVICE_ENTRY_WAIT_TIMEOUT |
| 先到達 vs 影片 | 3 秒內先抵達→清掉 3 秒計時、**影片播完才收尾**（A2 的 ARRIVAL_DURING_VIDEO_POLICY=A）；3 秒後才抵達→影片早被切掉 | 到達在先，動畫之後才開始，所以一定是「到達→再播完才開」 |
| 播放期間其他按鈕 | 全螢幕黑幕（fixed、z-index 1250、`touch-action:none`、body 禁捲）蓋住整頁（`styles.css:2575-2583,5510-5512`）；地圖面板 `inert`、關閉／取消鈕 disabled（`app.js:7181-7187`）；世界樹所有入口被「傳送鎖」停用（`world-tree-teleport-lock.mjs:1-8,46-50`）。**3 秒上限放行後**：小面板（右下 320px）＋地圖可操作，但再次按「確認」仍被擋（`beginSubmission` 回 false，測試 :95） | 全螢幕黑幕 z-index 1250（`service-entry.css:13-15`）；所有服務按鈕 disabled、分頁切換被擋（`navigate` busy 時回 false，`service-entry.mjs:173`）、返回／重試鈕隱藏直到 ERROR／CLOSED（`:60-61`）、「關閉」無效（`:179`）；傳送鎖同時鎖世界樹所有入口（`:47-55`） |
| 被切斷會怎樣 | 切影片不會取消傳送；抵達推送仍會收尾（A2 doc 與 C-1 測試） | 關閉頁面／離開只讓回呼失效，**不取消 Native 命令**（`service-entry-session.mjs:15`） |

---

## 3. 與「服務入口在正式機壞掉」的關係（g211-service-entry-prod REPORT）

已讀 `E:/codex-task-data/g211-service-entry-prod-20261017/REPORT.md`。壞的點：網頁只靠 relay 推送的 `command`／`service` 事件拿到「已就緒（含快照＋controller）」，Native 從不送（REPORT 第 1 節 #6-#8）。

對動畫的影響（依程式推演；**不是**從正式機實測得到——我沒碰正式機）：

1. **第一次點擊：動畫完全不會開始**。理由：動畫在收據 `CONFIRMED` 且 entryMode≠SAME_MAP 才啟動（`service-entry-session.mjs:143-145`），但網頁等不到推送，POST 回的是 QUEUED；`waitForCommand` 90 秒逾時回 null，退回 QUEUED 命令，走 `:172` WAITING_ARRIVAL → `:178` 丟 SERVICE_ENTRY_WAIT_TIMEOUT。畫面始終是文字「正在前往X，等待伺服器確認。」，約 90 秒後出現「等待伺服器確認逾時，請重試核對。」。與 REPORT 的截圖／DB 對得上（驗收只等 15 秒）。
2. **不會卡死、不會循環**：沒有任何無限等待；90 秒後 `finally` 清掉 `busy`（`:187`）。
3. **「重試」會多出一次動畫**（REPORT 沒提到，屬新發現，依程式推演）：重試時 pending 還在 → 只做一次 GET（`:120-121`）→ Native 已 CONFIRMED，但 GET 沒有快照／controller → 又等 90 秒（`:135-136`，逾時回 null 後用 GET 結果）→ 進入 CONFIRMED 分支，**若收據是 TELEPORT（CROSS_MAP）就在這時開始播動畫**（`:145`，載入≤12 秒＋播放≤12 秒，約 7.3 秒），播完仍因缺快照而 SERVICE_ENTRY_WAIT_TIMEOUT（`:177-178`，此時才清掉 pending）。HUB_DIRECT 角色（REPORT 實測的 12 筆全是 HUB_DIRECT）則完全不會看到動畫。
4. 所以真人從野外點服務、被傳到世界樹之後的畫面是：①90 秒文字 → 逾時錯誤；②重試 → 再 90 秒文字 → 傳送動畫播一次 → 又逾時錯誤。動畫被擺在最不合理的位置（人早就到了，卻看起來像傳送剛開始）。這段期間（約 90～200 秒）所有服務按鈕、分頁都被鎖（第 2 節）。
5. 修好推送（REPORT 選項 c／b）後，動畫行為會恢復為設計值：點擊 → 文字 → 收據推送到 → 若 CROSS_MAP 才播一次 → 開服務。**但**第 1 節的 P1（點擊當下不播）仍存在。
6. 正式機是否真的有影片檔：repo 內沒有影片（私有素材包，`ci824-krm-release-contract.json:575-600` 列了 hash）；正式機部署與否我無法查（禁止碰正式機）→ **UNKNOWN**。若 404：彩虹橋退化為黑幕文字（不擋）；服務入口則會 `SERVICE_ANIMATION_INCOMPLETE` 擋住服務。

---

## 4. 文件現況與對照

| 文件 | 記錄什麼 | 與程式是否一致 | 缺／過期 |
|---|---|---|---|
| `docs/project-control/a2-heimdall-final-source-integration-v1.md`（2026-09-27） | 彩虹橋影片：接受後才播、確認手勢靜音解鎖、800ms 容忍、12 秒預載／播放看門狗、失敗轉黑幕＋「正在前往X」、先抵達則播完影片再返回（Policy A）、素材 hash 與快取責任 | **部分過期**：素材已換成 Heim-Musk-dall 三結尾＋橫版（`heimdall-media.mjs:3-35`，文件仍寫單一 `heimdall-transfer.1fe0ba29ba67.mp4`，現在只當「舊快取相容」`service-entry-heimdall.mjs:5-8`）；Policy A 被 3 秒上限部分覆蓋；沒寫傳送鎖 | 3 秒上限（G8L-211 C-1）、傳送鎖（G8L-197）、三結尾＋橫版／直版切換、背景同步（backdropSync）、服務入口版本 |
| `docs/CURRENT_STATUS.md:467-470`（2026-09-26）彩虹橋海姆達爾主題 | 「全螢幕播 7.33 秒；影片無法載入時改播原本 warp＋fly_wing 兩段音效」 | **不一致**：A2 最終版已移除舊音效依賴（LEGACY_TELEPORT_AUDIO_SEQUENCE_USED=NO），失敗改黑幕文字 | 該段沒標示被後續報告取代 |
| `docs/CURRENT_STATUS.md:460-465`（A2 最終）、`:302-315`（G8L-24 服務入口） | 簡述 A2 整合；服務入口「動畫完成或有界媒體 fallback 後，仍須核對收據才掛載」「入口手勢解鎖與有聲拒絕後靜音重試」 | 大致一致；但「有界媒體 fallback 後」與程式「失敗就擋服務」不同（`service-entry-session.mjs:157-158`） | 沒寫「何時播／不播」的矩陣 |
| `docs/project-control/g8l42-world-tree-web-integration.md:8-9`（2026-10） | SAME_MAP＋非 TELEPORT＋就緒讀回才可免影片；跨圖入口必須完整播放；**「新鮮的原生位置只是呈現提示，過期提示不能免影片」** | 規則本身一致（`service-entry-contract.mjs:30-38`、`service-entry-session.mjs:143-158`）；但文件暗示有「位置提示」流程，**production 並沒有傳入提示**（P1） | 沒有說明點擊當下是否播；沒有 WALK_FALLBACK／HUB_DIRECT 說明 |
| `docs/project-control/g111-rainbow-integration.md:45,47` | 隔離瀏覽器實測影片播放、音軌 bytes>0；`verify-heimdall-private-assets` 9/9 hash | 屬舊證據（ROIMG/ELON 素材），素材已更新 | 沒寫 UX 規則 |
| `docs/control/GROK_MEMORY_INDEX.md:62,165-172,194,199` | 指到 A2 報告、素材目錄、檔案清單；註明舊 private heimdall 根已不存在，接手要用 SHA／manifest 找素材 | 一致（這是索引） | 索引未連到服務入口動畫、3 秒上限；素材位置待確認 |
| `docs/project-control/ci824-krm-release-contract.json:435-440,575-600` | 兩組素材路徑與 hash（舊單檔＋新 Heim-Musk-dall 8 個檔） | 與 `heimdall-media.mjs`／`service-entry-heimdall.mjs` 的 id、檔名一致 | — |
| `scripts/test-heimdall-media.mjs`、`test-world-map-teleport-presentation.mjs`、`test-g211-c1-overlay-cap.mjs`、`test-service-entry-web.mjs`（測試） | **實際上的規格書**：3 秒上限、先到達／後到達、失敗不擋傳送、服務入口影片/重試 | 與程式一致 | 沒有對外白話說明 |
| `ops/ro-stack/dashboard/auction-shell.mjs:3-6`（註解） | 「Native service_enter 停止掛機並移動角色，**帶 Heimdall 傳送影片**」 | 大致對，但實際只有 CROSS_MAP 才播 | — |
| Native `tools/pa-command-contract/ServiceEntryNativeContract.md:13-17,85` | 同圖 `travelMode=WALK_FALLBACK／ALREADY_NEAR`；收據 `travelMode: TELEPORT｜WALK_FALLBACK｜ALREADY_NEAR` | **過期**：Native main 實作改成 `HUB_DIRECT`（同圖）／`TELEPORT`（跨圖），沒有 WALK_FALLBACK（`persistent_agent.cpp:14873,14884`） | 文件需補 HUB_DIRECT |
| `HANDOFF.md:29` | 「影片結束保留 waiting overlay，等待選定地圖且 AUTO_FARM 才解除…實際黑畫面持續時間仍 NOT_RUN」 | 被 G8L-211 C-1 的 3 秒上限取代 | 過期 |

**缺的文件**：沒有一份白話「何時播／何時不播／怎麼結束」的產品規格（本報告 1～2 節可當草稿）；沒有記錄「服務入口的動畫只在跨地圖且已到達後才播」的產品決策；沒有記錄 3 秒上限為什麼存在（只有測試名稱 C-1）。

---

## 5. 問題清單（含與產品前提不一致處）

產品前提：角色伺服器常駐、網頁只觀看＋遙控；玩家只看到掛機中／補給中／待機中；用世界樹服務要先回世界樹；服務用完留在世界樹待機、不自動掛機；彩虹橋設定掛機地圖有自己的流程。

| # | 問題 | 影響 | 證據 | 與前提 |
|---|---|---|---|---|
| P1 | **服務入口點擊當下不會播動畫**，要等伺服器確認後才播。`controllerHint` 只有測試會傳；production 呼叫端不傳，導致 `LOCAL_PENDING`／`FULL` 預播路徑變成死碼。文件（g8l42）與先前 G8L-211 報告都以為「不在大廳會先播」 | 玩家體驗是「先看一段文字等待，傳送完才播傳送動畫」；在正式機壞掉時整段只剩文字 | `service-entry.mjs:144`、`service-entry-session.mjs:54,95,99`、`service-entry-contract.mjs:7-15` | 動畫變成事後裝飾；與「動畫代表傳送中」的直覺不符 |
| P2 | 彩虹橋 3 秒上限讓影片長度取決於伺服器速度：3 秒內抵達播完 7.3 秒；否則被切在約 2 秒處（扣掉 POST 時間）。A2 文件仍寫「先到達則播完影片」 | 玩家有時看到完整動畫，有時看到一半；鎖定畫面時間與影片長度不一致 | `app.js:7173,7264-7278`；`test-g211-c1-overlay-cap.mjs:87-96`；A2 doc 第 11 行 | 與「動畫穩定好看」的 A2 設計目標不一致（G8L-211 為避免鎖死所做的取捨） |
| P3 | 服務入口動畫失敗會**擋服務**（SERVICE_ANIMATION_INCOMPLETE），彩虹橋失敗不擋——兩套策略相反。影片 404／autoplay 失敗／網路慢（12 秒載入逾時）都會讓玩家打不開商人 | 一個純裝飾的動畫可阻止核心功能；網頁「只是觀看＋遙控」的前提被打破 | `service-entry-session.mjs:116,157-158,184-185` vs `heimdall-media.mjs:179,197` | 網頁不該因為動畫失敗而讓玩家無法使用服務 |
| P4 | 正式機壞掉期間，重試 TELEPORT 角色會「多等 90 秒才播一次動畫，然後仍逾時」 | 玩家看到怪異順序，並多鎖按鈕約 100+ 秒 | 本報告第 3 節；`service-entry-session.mjs:120-121,135-136,143-145,177-178` | — |
| P5 | 「用世界樹服務要先回世界樹」：六個服務由 Native 的 `service_enter` 自己從任何地圖傳到世界樹（G8L-42 決策取代舊城鎮選擇），網頁並沒有要求「先按回世界樹」；只有轉蛋、世界樹分頁需要走「回世界樹」（且無影片） | 若產品原意是「先回世界樹、再用服務」，現況是「點服務就一次完成」，動畫也只在跨圖時播 | `service-entry-contract.mjs:1`、`g8l42-world-tree-web-integration.md:7,22`、`world-tree-return.mjs:112-121`、`gacha-shell.mjs:17-22` | 與前提字面不同（流程合併）；請產品確認是否為預期 |
| P6 | 「回世界樹」與轉蛋沒有動畫，只有文字遮罩（最久 75 秒），與服務入口／彩虹橋視覺不統一 | 玩家對同一件事（回世界樹）有三種不同呈現 | `world-tree-return.mjs:106,121,139-153` | — |
| P7 | 彩虹橋動畫「不是只在不在世界樹時才播」：任何被接受的城鎮／掛機地圖傳送都播，包括從世界樹出發去掛機地圖 | 若期望只在「離開／回世界樹」時播，行為不同 | `app.js:7010-7011,8716`、`world-map-teleport-presentation.mjs:59-67` | 前提中「不在世界樹才播」只對服務入口部分成立（且是 CROSS_MAP 才播） |
| P8 | 服務入口完成後「服務用完留在世界樹待機、不自動掛機」：網頁端關閉服務只顯示「角色保留在目前位置」，不送任何指令；網頁沒有任何自動掛機行為。**符合前提**；但 Native 端結束後的狀態（PERSISTENT_IDLE）本報告未查（超出範圍） | — | `service-entry.mjs:88-93`、g8l42 文件第 11 行 | 符合（網頁端） |
| P9 | `waitForWorldMapAuthority` 的逾時參數（30 秒／300 秒）沒有被使用（參數名 `_timeoutMs`），註解也說「超過上限只靠推送」；UI 上限其實是 3 秒。程式／測試一致，但參數造成誤導 | 維護者誤以為有 30／300 秒逾時 | `app.js:8612,8629`、`:7018` | — |
| P10 | WALK_FALLBACK／ALREADY_NEAR 在 Web 允許、Native main 不產生，契約文件仍描述它們 | 文件與實作不一致；使用者提到的三種模式（HUB_DIRECT／TELEPORT／WALK_FALLBACK）實際只有前兩種在跑 | 見 1B；Native `git grep origin/main` | — |
| P11 | 先前 g211-service-entry-prod 報告第 3 節第 1 點「角色不在大廳時會先播傳送影片（`:98` startMedia）」與 P1 矛盾 | 報告讀者會誤以為正式機點擊後立刻有動畫 | 同 P1 | 建議更正該報告 |

## 6. 未能確認（UNKNOWN）
- 正式機實際版本與影片檔是否已部署、實際瀏覽器上看到的動畫表現：未碰正式機、未開瀏覽器。第 3 節是依 main 程式（`6a66b61d`）推演，先前報告引用的正式機檔案（095a75d）行號僅差 1 行，邏輯相同，但沒有逐檔比對。
- 3 秒上限是否剛好使影片只播約 2 秒：依程式計時（從按確認算起），真實時間受 POST 延遲影響，未實測。
- Native 在服務入口完成後角色留在世界樹的 agent_mode：未查。

## 7. 動畫相關檔案索引
`heimdall-media.mjs`（彩虹橋播放器）｜`service-entry-heimdall.mjs`（服務入口播放器、素材清單）｜`service-entry-media-http.mjs`（影片伺服、Range／immutable 快取）｜`service-entry.mjs`（畫面與鎖）｜`service-entry-session.mjs`（流程）｜`service-entry-contract.mjs`（收據驗證）｜`world-map-teleport-presentation.mjs`（彩虹橋狀態機）｜`world-tree-teleport-lock.mjs`、`world-tree-return.mjs`、`gacha-shell.mjs`（傳送鎖與回世界樹）｜`app.js:7154-7278,8612-8735,6879-7062`｜`styles.css:2385-2646,5510-5512`｜`service-entry.css:9-15`｜測試 `scripts/test-heimdall-media.mjs`、`test-g211-c1-overlay-cap.mjs`、`test-world-map-teleport-presentation.mjs`、`test-service-entry-web.mjs`。
