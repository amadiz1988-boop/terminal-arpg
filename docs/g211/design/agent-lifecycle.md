# G8L-211 常駐角色「在線／離線」狀態盤點

查證時間：2026-10-17 台灣時間下午（正式機資料取樣時間約 13:36）。全程唯讀。
Native 讀的是 `origin/main` @ `b6087199`（2026-10-17 11:58）；Web 讀的是 `main-ro/wt` @ `6a66b61d`（2026-10-17 13:15）。
正式機只做 SELECT 與讀 log；帳密只從正式機設定檔讀進程式用、沒有印出；真人角色只看彙總。

---

## 0. 白話摘要（給使用者）

1. 角色確實是伺服器 24 小時掛著的；正式機現在 79 隻角色**全部都在伺服器上（常駐 79／79）**，沒有任何一隻離線或被隔離，資料也都是 1 秒內剛更新的。
2. 你的記憶是對的：「持久層有設計可以離線」。角色會被伺服器**卸載**（從遊戲世界拿掉，但帳號與角色資料都還在）的情況只有幾種：**伺服器重啟、被系統隔離、被交還／停用**（另有只影響測試角色的「測試卸載」）。
3. 後台你看到的「很多種狀態」其實混了兩種東西：一種是「角色在做什麼」（待機、掛機、補給、移動…），另一種是「角色有沒有被伺服器掌握」（正常、隔離、離線、未啟用）。只有後者才會讓網頁收到 `gone NOT_RESIDENT`。
4. 近 7 天正式機：伺服器啟動約 46 次（大多是部署與測試），每次啟動都會把角色全部卸下再自動載回；**被隔離只發生過 1 次，一次 39 隻（其中真人帳號 15 隻），原因都是「連線授權中途掉了（AUTH_SESSION_LOST）」，29～76 分鐘後全部自動恢復**；沒有任何「交還／停用」。
5. 所以網頁看到 `gone NOT_RESIDENT`，最常見是「剛重啟、角色還在載入」（幾十秒），其次是「被隔離」（要等下次重啟或管理員解除，實測 0.5～1.3 小時），再其次是「被交還／停用」（不會自己回來）。
6. 網頁正確做法：顯示「等待中」，不要當成斷線、不要輪詢；Native 在角色回來時會**自己推一包完整資料**，網頁等著收就好。
7. 注意兩件容易搞混的事：伺服器重啟時「通知連線本身會斷」（這是連線斷，不是 `gone`）；而 `gone` 只會告訴你「那隻角色現在不在伺服器上」。兩種情況畫面文字要分開。
8. 還沒查清楚的一件事：10/16 凌晨那 39 隻為何同時授權掉線，log 沒有直接寫原因（見第 6 節「未確定事項」），建議交給 Native 那邊查。

---

## 1. 狀態表

### 1.1 Native 的幾組列舉（要分清楚是哪一組）

| 組別 | 欄位 / 位置 | 可能值 | 白話意思 | 出處 |
|---|---|---|---|---|
| **A. 誰控制** | DB `persistent_agent_state.control_owner` | `OPENKORE`／`SERVER_AGENT`／`CLIENT` | 誰在操控這隻角色：OpenKore 外掛、伺服器代理（常駐）、真人客戶端 | `src/map/persistent_agent.hpp:46-50` |
| **B. 擁有權階段** | DB `ownership_state` | `OPENKORE`→`CLAIMING_AGENT`→`SERVER_AGENT`→`RELEASING_AGENT`；以及 `QUARANTINED` | 常駐的「交接過程」。`QUARANTINED`＝被隔離 | `persistent_agent_state.cpp:776-797`（開機載入條件）、`persistent_agent.cpp:8110`（隔離）、`:8496`（交還） |
| **C. 伺服器行程階段** | DB `runtime_state` | `INACTIVE`／`ACTIVE`／`SHUTDOWN_PENDING`／`CLEAN_SHUTDOWN`／`QUARANTINED` | 這隻角色在**這一次**伺服器行程裡的狀態。`SHUTDOWN_PENDING→CLEAN_SHUTDOWN`＝正常關機時存檔卸載 | `persistent_agent.cpp:17638-17705`（關機）、`persistent_agent_authority_read.inc:36-45` |
| **D. 代理模式（在做什麼）** | DB `agent_mode`（C++ 列舉同名） | `PERSISTENT_IDLE`(持續待機)、`AUTO_FARM`(自動掛機)、`NAVIGATING`、`NPC_INTERACTION`、`SERVICE_INTERACTION`、`AUTO_QUEST`，以及失敗類 `ROUTE_FAILED`／`NPC_FAILED`／`SERVICE_FAILED`／`QUEST_FAILED`（C++ 另有 `DEAD`／`RESPAWNING`／`RECOVERING` 等只用於即時讀取） | 角色目前的工作。**全部都是「常駐中」的子狀態**，不代表離線 | DB 合法值 `persistent_agent_state.cpp:1926`；C++ `persistent_agent.hpp:58-80` |
| **E. 呈現階段 phase** | `live_runtime_phase()`，寫進 `persistent_agent_live_status.runtime_phase`、也由通知推給網頁 | `IDLE`、`AUTO_FARM`、`SUPPLY`、`RETURN_TO_FARM`、`NAVIGATING`、`RECOVERING`、`DEAD`、`RESPAWNING`、`RELEASING`、以及卡住原因型：`RECOVERY_BLOCKED`、`INVENTORY_CAPACITY_BLOCKED`、`SUPPLY_HOME_REQUIRED`、`INV_MAINT_BLOCKED`、`DEATH_RETURN_*`、`FREQUENT_DEATH_STANDBY`、`FARM_CHASE_NO_PROGRESS`、`DEATH_MAINTENANCE_SUPPLY_BLOCKED` 等 | 給畫面看的「現在狀況」。同樣都是常駐中 | `persistent_agent.cpp:16600-16660` |
| **F. 是否常駐** | `persistent_agent_live_status.resident`（0/1）；通知裡的 `resident` | true／false | **真正決定 `NOT_RESIDENT` 的就是這組**：伺服器記憶體裡有沒有一隻活的、已完成授權的角色實體 | `persistent_agent_notify_glue.inc:50-64` |

> `PERSISTENT_IDLE` 的意思是「常駐、沒被派工」，不是離線。`SERVICE_INTERACTION` 是「正在跟 NPC 做倉庫／商店之類的服務」，也不是離線。你在 Native 搜到的 `AUTO_FARM`、`PERSISTENT_IDLE`、`SERVICE_INTERACTION` 都屬於 D 組。

### 1.2 Web 管理後台（Server Ops「角色」頁）怎麼顯示

資料來源：`GET /api/admin/characters`（`ops/ro-stack/dashboard.mjs:10343`）讀 `persistent_agent_state`（擁有權、模式、錯誤碼）＋ `persistent_agent_live_status`（resident、phase、更新時間）＋ `char.online`。
判斷規則在 `ops/ro-stack/dashboard/admin/server-ops-sort.mjs:54-104`（`controlMode()`），**優先順序是：隔離 → 各種失敗 → 死亡 → 玩家控制 → 恢復 → 補給 → 返回 → 任務 → 服務 → 移動 → 待機 → 掛機 → 離線／未啟用 → 其他**；資料超過 15 秒沒更新另外標「資料過期」。

| 後台標籤 | 判斷條件（簡述） | 意思 | 是否「不常駐」 | 正式機現在人數* |
|---|---|---|---|---|
| 隔離 `QUARANTINED` | `ownership_state` 或 phase/runtime_state 含 QUARANTIN | 伺服器偵測到異常，已把角色從世界拿掉，需恢復才會再動 | **是**（實體已卸載） | 0 |
| 服務失敗／NPC 對話失敗／任務失敗／尋路失敗 | `agent_mode` 為 `*_FAILED` | 工作失敗、停在原地等「停止」指令釋放 | 否（仍常駐） | 0 |
| 死亡 `DEAD` | mode 或 phase 含 DEAD | 已死亡尚未回存檔點 | 否 | 0 |
| 玩家控制 `PLAYER` | owner 為 PLAYER/WEB | 玩家在網頁操作 | 否 | （見註） |
| 恢復中 `RECOVER` | phase/mode 含 RECOVER | 自動恢復（回血、回補）中 | 否 | 少量，混在下方 phase |
| 補給中／返回掛機地／任務中／服務互動中／移動中 | phase 或 mode 對應字串 | 各種進行中的工作 | 否 | 0～少量 |
| 待機 `IDLE` | mode 含 IDLE | 常駐、沒派工 | 否 | 68（mode=PERSISTENT_IDLE） |
| 指定掛機 `FARM` | mode 含 FARM | 自動打怪 | 否 | 11（mode=AUTO_FARM） |
| 離線 `OFFLINE` | 沒 resident、沒 mode、owner 是 SERVER_AGENT | 該常駐卻沒在伺服器上 | **是** | 0 |
| 未啟用自主代理 `NOT_ACTIVATED` | 沒 resident、沒 mode、owner 不是 SERVER_AGENT | 還沒交給伺服器代理，本來就不會自己動 | 是（但「本來就不常駐」） | 0（79 隻全是 SERVER_AGENT） |
| 資料過期 `STALE` | live 資料 >15 秒沒更新 | 畫面可能不是現況（多半是 map-server 或寫入端出問題） | 不一定 | 0 |
| 其他模式／未知 | 無法對應 | 顯示原始代碼 | 不一定 | 0 |

\* 人數來自 §3 正式機現況；`PLAYER` 未單獨統計。

後台救援動作（同檔 `RESCUE_PLAN`）：隔離→「解除隔離」(`recover_quarantined_to_idle`)、失敗類→「停止掛機」、未啟用→「啟用代理」。這些都是**管理員**工具，玩家看不到。

---

## 2. 卸載／載入情境表（Native）

「卸載」＝角色實體從 map-server 記憶體拿掉（`runtimes` 裡沒有該角色，或 `resident=false`／`sd=null`），這時 notify 的 provider 回 false，Core 送 `gone NOT_RESIDENT`。

| # | 情境 | 怎麼發生（程式） | 會自動回來嗎／多久 | 正式機近 7 天 | 出處 |
|---|---|---|---|---|---|
| 1 | **伺服器正常關閉／重啟** | `prepare_shutdown` 把每隻常駐角色標 `SHUTDOWN_PENDING`、`resident=false`、`sd=null`；`confirm_shutdown` 標 `CLEAN_SHUTDOWN` | **會**。新行程啟動、char-server 就緒後自動把所有 `agent_enabled=1 AND SERVER_AGENT` 的角色逐一 `request_load`→授權→`attach`→`RESIDENT`。伺服器重啟的空窗多在 1 分鐘內（由 log 檔起訖推算）；單隻角色載入約數秒到 1 分鐘（**推估**，log 無時間戳） | map-server 啟動約 46 次；正常關閉卸載 1456 隻次（`SHUTDOWN_PENDING` 1456 = `CLEAN_SHUTDOWN_CONFIRMED` 1456） | `persistent_agent.cpp:17638-17705`（關機）、`:17565-17590`（開機自動載入）、`persistent_agent_state.cpp:776-797` |
| 2 | **伺服器當機／被強制結束** | 沒機會標記；下次啟動時看到 `runtime_state=ACTIVE` 且角色不在線 → 視為「陳舊」並接手 | **會**，同 #1，記錄為 `STALE_RUNTIME_RECLAIMED` | 26 次（全在 10/15 凌晨的一次部署／重啟批） | `persistent_agent.cpp:8629-8650`（`allow_stale_active_reclaim`、`STALE_RUNTIME_RECLAIMED`） |
| 3 | **載入中（剛載入或重載、授權還沒完成）** | `request_load` 先建立 runtime 並設 `auth_pending=true`；`attach()` 成功才 `resident=true`＋`notify_full("RESIDENT")` | 會，授權完成即恢復；載入失敗會走 #4／#5 | 隨 #1 每次重啟都有 | `persistent_agent.cpp:8565-8665`（載入）、`:8231-8316`（attach/RESIDENT）、`persistent_agent_notify_glue.inc:50` |
| 4 | **隔離 `QUARANTINED`**（最需要注意） | `quarantine(runtime, 原因)` 寫 DB `ownership_state=runtime_state=QUARANTINED`、記 `last_error_code`，並**立刻 `map_quit` 把實體卸載**。之後角色離線時，poll 把殘留 runtime 清掉並通知 `RELEASED`（closing PHASE）＋`gone FORGET` | **不一定**。①原因 `AUTH_SESSION_LOST`：下次 map-server 啟動自動重新載入（`load_quarantine_recovery`），或管理員按「解除隔離」；②`RECOVERY_BLOCKED_SUPPLY_UNREACHABLE`：非測試帳號下次啟動自動重載；③其他原因（`DUPLICATE_OWNERSHIP`、各種 `*_CAS_FAILED`、`*_RESTORE_INVALID`…）：**只能管理員解除**。**沒有「定時自動重載」** | 39 隻、全部 `AUTH_SESSION_LOST`、同一瞬間（10/16 03:21 台灣時間，差 66 毫秒）；39 隻皆在 **29～76 分鐘**內恢復（下一次重啟）；0 隻未恢復；真人帳號 15、測試帳號 24 | 隔離：`persistent_agent.cpp:8110-8143`、`:8090-8143`（`release_quarantined_entity`）；授權掉線：`:17603-17616`；自動重載條件：`persistent_agent_state.cpp:799-830`；管理員復原：`persistent_agent.cpp:8782-8850`；清殘留：`persistent_agent_authority_read.inc:144-159` |
| 5 | **交還／停用（`release_agent`）** | 管理員／玩家指令把擁有權交回 OpenKore；`release()`→`RELEASING`→角色離線後 `complete_release`→通知 `RELEASED`＋`gone FORGET` | **不會自己回來**，需重新 `claim_agent`（重新啟用） | 0 次（DB 無 release_agent；log 無 `RELEASED`） | `persistent_agent.cpp:8496-8530`（release）、`:8856-8900`（process_release）、`persistent_agent_authority_read.inc:160-211` |
| 6 | **Rollout 撤銷／緊急停用** | 每秒 poll 發現不在 allowlist 或 `emergency_disabled` → `release()` | 不會自己回來（政策改回才能再 claim） | 0 次（無 `ROLLOUT_RELEASE`） | `persistent_agent_authority_read.inc:232-253` |
| 7 | **`agent_enabled=0` 或 `control_owner` 被改走** | poll 讀到後 `release()` | 不會自己回來 | 0 次 | `persistent_agent_authority_read.inc:265-268` |
| 8 | **真人客戶端／OpenKore 登入同一隻角色** | `live_session` 要求 `sd->fd==0`；`fd!=0` 或 `map_id2sd` 不一致即視為非常駐 | 取決於對方登出與重新 claim | 無統計 | `persistent_agent_notify_glue.inc:50-51` |
| 9 | **測試夾具 `fixture_unload`／`fixture_reload`** | 只對測試角色；卸載 `TEST_UNLOADED`、重載 `TEST_RELOADED` | 重載要下指令 | 測試指令事件很多，但只影響測試角色 | `persistent_agent.cpp:12140-12180` |
| 10 | **載入暫時失敗被延後** | rollout 政策讀 DB 暫時出錯 → `defer_load` 重試 3 次（5 秒、10 秒、20 秒）；仍失敗記 `LOAD_DEFERRED_EXHAUSTED`，要等下次重啟 | 前 3 次會；用盡後不會 | 0 次 | `persistent_agent.cpp:8539-8563`（`kDeferredLoadMaxAttempts=3`、`defer_load`）、`:8669-8703` |

**不會造成不常駐的情況（常被誤會）**：角色死亡（仍常駐，會自動重生 `persistent_agent_idle_death_policy.hpp`）、char-server 斷線（`CHAR_DISCONNECT_SAFE_PAUSED`，實體保留、只暫停動作，`persistent_agent.cpp:17618-17636`）、DB 暫時讀不到（`pause_authority_reads`，同樣只暫停）、各種「工作失敗」模式（`*_FAILED`）。

### 2.1 notify 四種訊號各在什麼時候發生

| 訊號 | 實際是什麼 | 發生時機 | 出處 |
|---|---|---|---|
| `NOT_RESIDENT` | `gone` 幀的 reason | 網頁剛訂閱（SUB）時角色不在；Core 要送 full 時 provider 回 false；網頁送 SNAP 時仍不在（每次 SNAP 都會再回一次 gone，但背景不會重複送）；續傳中途角色消失 | `persistent_agent_notify.hpp:1232`、`:1295`、`:482-483`、`:1011-1020`；provider：`persistent_agent_notify_glue.inc:39-64` |
| `RESIDENT` | **不是獨立幀**，是下一個 `full` 幀的 reason（`"r":"RESIDENT"`） | 角色 `attach` 成功且 `resident=true` 的當下；死後重生則是 `RESPAWNED` | `persistent_agent.cpp:8270`、`:8316`、`:4664` |
| `FORGET` | `gone` 幀的 reason | 角色**離開**這個 map-server（`forget()`/`retire`）：先送一個「最後 PHASE」差量幀（它的 reason 是 `RELEASED` 之類），再送 `gone FORGET` | `persistent_agent_notify.hpp:907-929`、`:1196-1206`；呼叫點：`persistent_agent_authority_read.inc:155,174,208`、`persistent_agent.cpp:8813` |
| `RELEASED` | ①通知用在「最後 PHASE」幀的 reason（角色被交還／隔離殘留被清）；②**另外** TCP 層有個內部事件 `RELEASED`＝**網頁這個觀看者**取消訂閱或斷線，跟角色無關 | ① 見 #4、#5；② 網頁 UNSUB／斷線 | ①`persistent_agent_authority_read.inc:155,174,208`；②`persistent_agent_notify_tcp.hpp:238,308,400` |

重點：`NOT_RESIDENT` 與 `FORGET` 的差別 ——
- `NOT_RESIDENT`＝「現在不在，但訂閱還在，回來時會自動推 full」。
- `FORGET`＝「這隻角色的 runtime 被清掉了」（隔離殘留被清、被交還、測試卸載）。若之後角色又被載入，只要訂閱還在，同樣會收到新的 `full`（`request_full` 會取消 retiring 狀態，`notify.hpp:887`）。
- 兩者網頁**都要先顯示「等待中」**；`FORGET` 比較可能是長時間，文字可以稍微不同。

---

## 3. 正式機現況（只讀 SELECT，彙總）

資料庫：正式機 `ragnarok`，`persistent_agent_*` 表；log：`.local/ro-stack/logs/*-map.out.log`。

### 3.1 現在（2026-10-17 約 13:36）

| 項目 | 數字 |
|---|---|
| 登記的常駐角色（`persistent_agent_state`） | **79**（真人帳號 15、測試帳號 64） |
| `agent_enabled=1`、`control_owner=SERVER_AGENT`、`ownership_state=SERVER_AGENT`、`runtime_state=ACTIVE` | 79／79 |
| 隔離中（`QUARANTINED`） | **0** |
| `last_error_code` 非空 | 0 |
| 常駐（`live_status.resident=1`）且 `char.online=1` | **79／79** |
| live 資料超過 15 秒沒更新 | 0 |
| agent_mode 分布 | `PERSISTENT_IDLE` 68、`AUTO_FARM` 11 |
| runtime_phase 分布 | `IDLE` 49、`FREQUENT_DEATH_STANDBY` 14、`RECOVERY_BLOCKED` 6、`AUTO_FARM` 3、`INVENTORY_CAPACITY_BLOCKED` 3、`FARM_CHASE_NO_PROGRESS` 3、`DEATH_MAINTENANCE_SUPPLY_BLOCKED` 1（全都是常駐的子狀態） |

### 3.2 過去 7 天（約 10/10～10/17）

| 項目 | 次數 | 說明 |
|---|---|---|
| map-server 啟動 | 約 **46** 次 | 由 log 檔數量；大多是部署／測試。最近一次 10/17 00:34 起，已連續跑約 13 小時 |
| 啟動時把角色載回 `RESTART_RECOVERY`（DB 事件） | 1479 筆／79 隻 | 以分鐘分群約 41 個批次，與啟動次數吻合 |
| 正常關閉卸載 `SHUTDOWN_PENDING`／`CLEAN_SHUTDOWN_CONFIRMED` | 各 1456 | 每次重啟每隻常駐角色一次 |
| 當機後陳舊接手 `STALE_RUNTIME_RECLAIMED` | 26 | 一批（10/15 凌晨） |
| 被隔離 `QUARANTINED` | **39**（39 隻） | 原因 100% `AUTH_SESSION_LOST`；全部發生在 10/16 03:21:33（同一瞬間）；真人帳號 15、測試帳號 24 |
| 隔離恢復 `QUARANTINE_RECOVERED` | 41 | 39 隻在隔離後 **29～76 分鐘**內恢復（對應下一輪重啟），0 隻沒恢復；另有 2 筆為較早的隔離 |
| 管理員「解除隔離」指令 | 成功 1、被拒 2 | 其餘靠重啟自動恢復 |
| 交還／停用 `release_agent`、Rollout 撤銷、載入重試耗盡 | **0** | log 與 DB 皆無 |
| 重新啟用 `claim_agent` | 54（全部成功） | 包含新建與測試夾具 |

歷史上其他隔離原因（全期，非 7 天）：`RECOVERY_BLOCKED_SUPPLY_UNREACHABLE` 129 筆／5 隻、`DUPLICATE_OWNERSHIP` 47／16、`AUTH_SESSION_LOST` 41、`RESPAWN_NAVIGATION_REQUIRED` 4、`AUTO_FARM_RESTORE_INVALID` 3、其餘各 1。

> 白話結論：在正式機上，「角色不在伺服器」的時間幾乎都是**重啟當下的幾十秒**；真正「卡住不動」的只有 10/16 那一次隔離（約 0.5～1.3 小時）。

---

## 4. 給 W3a：網頁收到 `gone NOT_RESIDENT` 時

### 4.1 最可能的幾種情況（由常見到少見）

| 排序 | 情況 | 網頁看得出來嗎 | 多久恢復 | 誰能處理 |
|---|---|---|---|---|
| 1 | 伺服器剛重啟，角色載入中（#1、#3） | 通常伴隨先前通知連線中斷（hub 斷線→重連→SUB→先收 `gone`） | 幾十秒～1 分鐘，**自動** | 不需要人 |
| 2 | 被隔離，等下次重啟或管理員（#4） | `gone` 本身看不出；`gone` 前若有「最後 PHASE」幀，其 `own`／`rstate` 會是 `QUARANTINED` | 實測 29～76 分鐘（要等下次重啟）；管理員解除則更快 | 管理員（後台「解除隔離」） |
| 3 | 被交還／停用（#5～7） | `gone` reason 為 `FORGET`，且前一幀 PHASE reason 為 `RELEASED`，`resident=false`、`own` 不是 `SERVER_AGENT` | **不會自己回來** | 重新啟用（有此功能時）或管理員 |
| 4 | 真人客戶端／OpenKore 接管（#8）、測試卸載（#9） | 一般看不出 | 看對方 | 通常是測試帳號 |

### 4.2 行為建議（不輪詢）

1. 收到 `gone`（`NOT_RESIDENT` 或 `FORGET`）→ **畫面進入「等待中」，不要當作斷線**，不要關閉通知連線、不要自己定時重抓。Native 在背景**不會重複送 gone**，角色回來時會**自己推一個 `full`**（`r:"RESIDENT"`）；現有 `state-delta.js:337` 已經是「`gone` 之後忽略差量、等 full」，W3a 只要別在 `app.js:5299-5301` 呼叫 `closeStateStream()`／`connectionDropped()`。
2. **不要把「通知連線斷線」與 `gone` 混為一談**：連線斷＝可能是 map-server 正在重啟，要走既有重連（重連後再 SUB，仍可能先收到 `gone` 再收到 full）；`gone`＝連線正常、只是角色不在。
3. 等待狀態由網頁自己用**一次性計時器**切換文字（不是查伺服器）：0～2 分鐘、2～10 分鐘、10 分鐘以上三段。
4. 收到 `full` 立即恢復一般畫面（現有程式已會）。
5. 可選：提供「重新確認」按鈕，點一次送一次 owner SNAP（Native 設計上**每個 SNAP 必回 full 或 gone**，且有去抖動）；**只限使用者手動點擊**，且需自行限流（例如 30 秒一次）。
6. 若 W3a 想區分隔離與載入中，可在收到 `gone` 時**單次**讀既有玩家端狀態 API 取 `ownershipState`／`runtimeState`（我沒有確認玩家端 API 是否已有這些欄位，需 W3a 查）；沒有就一律顯示通用文字，不要新增輪詢。

### 4.3 建議文字（繁體中文，可直接用，產品可微調）

**階段 1（0～2 分鐘，主標題＋副標）**
> 等待角色回來…
> 伺服器正在把你的角色接回來，通常不到一分鐘。畫面會自動更新，不用重新整理。

**階段 2（2～10 分鐘）**
> 角色還在等待伺服器接回
> 可能是伺服器正在維護，或角色需要管理員協助處理。你的角色與道具都還在，沒有被刪除。你可以先離開，回來時畫面會自動更新。

**階段 3（超過 10 分鐘）**
> 角色暫時無法回來
> 這通常需要管理員處理。請把角色名稱告訴管理員（Discord／客服），不需要一直開著這個畫面。
> （按鈕）重新確認　（限制：手動點、30 秒一次）

**收到 `FORGET` 且最後 PHASE 為 `RELEASED`（被交還／停用）**
> 角色目前沒有交給伺服器代理
> 這隻角色已停止自動掛機。如果你想繼續掛機，請重新啟用（若有此功能）；也可以聯絡管理員。

**不要用的字眼**：「斷線」「已離線」「連線失敗」（會讓人以為自己網路壞了或角色被刪）。

### 4.4 玩家能做什麼

| 狀況 | 玩家可以做的事 |
|---|---|
| 載入中／重啟 | 什麼都不用做，等 |
| 被隔離 | 等（常見 0.5～1.3 小時）；超過 10 分鐘可通知管理員。玩家端**沒有**解除隔離的功能（只有管理員後台有） |
| 被交還／停用 | 重新啟用（需產品確認玩家端是否有此入口）；否則找管理員 |
| 任何情況 | 不要反覆重新整理或登入同一隻角色（真人客戶端登入會讓 `fd!=0`，反而可能造成 `DUPLICATE_OWNERSHIP` 隔離，正式機歷史上有 47 筆） |

---

## 5. 主要出處清單（Native `origin/main`；行號為該版本）

- `src/map/persistent_agent.hpp:46-80`：控制者／模式列舉；`:119-143` 通知 hook
- `src/map/persistent_agent.cpp`：
  - `:8110-8143` quarantine；`:8090-8143` release_quarantined_entity
  - `:8231-8340` attach／RESIDENT 通知；`:8496-8530` release；`:8539-8563` defer_load；`:8565-8665` request_load
  - `:8669-8703` deferred_load_tick；`:8782-8850` 管理員隔離復原；`:8856-8900` release_agent 指令（process_release）
  - `:12140-12180` 測試夾具卸載／重載；`:16600-16660` live_runtime_phase；`:17389-17590` char-server 就緒／自動載入
  - `:17592-17636` 授權完成／連線掉線→`AUTH_SESSION_LOST`；`:17638-17705` 關機流程
- `src/map/persistent_agent_authority_read.inc:36-45,144-268`：poll 迴圈、隔離殘留清理、release 完成、rollout 撤銷
- `src/map/persistent_agent_notify_glue.inc:39-64,210-236,320-334`：provider（`live_session` 條件）、phase 同步、forget／retire
- `src/map/persistent_agent_notify.hpp:343-352,482-483,882-929,1011-1020,1196-1206,1232,1295`：`gone` 規則、forget、SNAP、NOT_RESIDENT／FORGET
- `src/map/persistent_agent_notify_tcp.hpp:238,300-310,394-402`：觀看者 OWNED／RELEASED／SNAP
- `src/map/persistent_agent_state.cpp:776-830,1144-1156,1926`：開機載入條件、隔離復原條件、mark_quarantined、agent_mode 合法值
- `src/map/persistent_agent_quarantine_recovery_policy.hpp`、`persistent_agent_idle_death_policy.hpp`

Web（`main-ro/wt`）：
- `ops/ro-stack/dashboard/admin/server-ops-sort.mjs:54-104,157-200`：狀態表與救援
- `ops/ro-stack/dashboard/admin/server-ops.js:20-48,161-162,233-249,292-295`：標籤與計數
- `ops/ro-stack/dashboard.mjs:10343`：`/api/admin/characters`
- `ops/ro-stack/dashboard/state-delta.js:326-337`、`ops/ro-stack/dashboard/app.js:5275-5301`：目前網頁對 `gone` 的處理（現況是關閉通知連線並標成斷線 → W3a 要改的地方）
- `ops/ro-stack/sql/006-persistent-agent-live-status.sql`、`ops/ro-stack/sql/reference/production-project-schema-20260929.sql:375-396`：資料表

---

## 6. 未確定事項與限制（照實寫）

1. **10/16 03:21 那 39 隻為何同時 `AUTH_SESSION_LOST`**：log 只顯示新 map-server 啟動後 `LOAD_REQUESTED` 39 隻、只有 1 隻 `AUTH_COMPLETE`，其餘在授權階段被刪除 session；char-server／map-server log 都沒有明確的拒絕訊息。我只確定「是新行程啟動當下、批次發生」，**不確定是 char-server 還沒清掉舊連線、還是授權逾時**。這是目前唯一在正式機真的造成「不常駐一個多小時」的事件，建議 Native 側追查；網頁側不用等結論就能照 §4 處理。
2. **載入需要幾秒**是推估：log 沒有時間戳，DB 事件也沒記載入完成時間。若 W3a 需要精準數字，需 Native 加時間戳或我們在下次重啟時用 DB `live_status.updated_at` 前後比對。
3. 「近 7 天」log 以檔名 ≥ 20261010 計算（約 6.5 天），DB 以 `NOW()-7 天` 計算，兩者有半天的差。
4. 玩家端 API 是否已有 `ownershipState`／`runtimeState` 欄位、玩家端是否有「重新啟用」入口，我只讀了管理後台，沒有逐一確認玩家端；§4.2-6、§4.4 已標明需 W3a／產品確認。
5. `PLAYER` 控制模式（Web 玩家操作）在正式機的人數沒有單獨統計；現在 79 隻全是 `SERVER_AGENT`。
6. 本次沒有查任何真人角色的名稱或個別資料；DB 查詢全以彙總計數與測試／真人旗標（`web_account_flags.is_test`）分組。
7. 未做事項（遵守禁止清單）：沒有改 repo、沒有 checkout、沒有 DB 寫入、沒有重啟程序、沒有呼叫外部服務。暫存查詢腳本放在本次工作階段的暫存目錄，報告以外沒有留下檔案。
