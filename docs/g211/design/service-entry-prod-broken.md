VERDICT = BROKEN

# G8L-211 正式機服務入口（卡普拉／商人／精煉等）查證報告

查證時間 2026-10-17 11:45–12:10（台灣時間）｜執行者 Claude CLI claude-opus-5-5 high｜全程唯讀（DB 只 SELECT，且在 READ ONLY transaction 內執行；沒有改檔、重啟、部署或開瀏覽器）

## 白話 5 行
1. 從 10/16 19:01 部署 G8L211-211-095a75d 之後，網頁只能靠推送的 `command`／`service` 事件得知服務已就緒。但正式機 Native（7b35c385）根本不送這兩種事件，dashboard 本身也不產生，所以網頁永遠等不到。
2. Native 其實都有完成：10/16 19:00 之後 DB 裡的 12 筆 service_enter 全部是 CONFIRMED（平均 1.1 秒），map log 也有 12 組 STARTED/READY，數量對得上。
3. 網頁那端，驗收時點下商人後，DB 1.5 秒就 CONFIRMED，但 15 秒後畫面還停在「正在前往商人，等待伺服器確認。」，同一段時間內 SSE 收到的 command／service 事件是 0。依程式碼，等到 90 秒會顯示「等待伺服器確認逾時，請重試核對。」
4. 受影響的是全部 6 個服務入口：商人、卡普拉、精煉、卡片合成、轉職、拍賣。等待期間其他服務按鈕和分頁切換都被鎖住，逾時後換別的服務會顯示「前一次服務仍在核對」。
5. 真人角色：10/16 19:00 之後 DB 裡沒有任何一筆真人的 service_enter，所以目前沒有真人「已被傳送或打斷掛機，畫面卻逾時」的不一致紀錄。服務入口本身沒有看到扣 zeny 的程式；現在也沒有角色卡在 SERVICE_INTERACTION。

---

## 1. 程式事實核對（FACT，附檔案:行）

正式機 Web 根目錄：`C:/Users/Administrator/ghost-island-production/ro-stack/ops/ro-stack/`（以下省略）

| # | 中控說法 | 核對結果 | 證據 |
|---|---|---|---|
| 1 | service-entry 只靠 waitForCommand(commandResults()) 等 READY | **屬實** | `dashboard/service-entry-session.mjs:129-135`：`ready(command)` 要求 `command.snapshot` 與 `command.controller`；不 ready 就 `waitForCommand(commandResults(), …, {timeoutMs: 90000})` |
| 2 | 等不到 90 秒後 SERVICE_ENTRY_WAIT_TIMEOUT | **屬實** | 同檔 `:134-135`（90000ms）、`:171-177` throw `SERVICE_ENTRY_WAIT_TIMEOUT`；文字 `dashboard/service-entry-messages.mjs:57`「等待伺服器確認逾時，請重試核對。」 |
| 3 | ready 判定需要 snapshot＋controller | **屬實** | `dashboard/service-entry-contract.mjs:42-60` `serviceEntryReady` 要求 `snapshot.consistent/available/revision/map/services` 與 `controller.liveStatus.fresh/resident/revision/map` |
| 4 | POST／GET 只回 `{command}` | **屬實** | `dashboard.mjs:10789-10794`（POST → `{command: queueOwnershipCommand()}`）、`:10799-10807`（GET → `{command: getOwnershipCommand()}`）；`getOwnershipCommand` `:3792-3840` 只組 row（`parseOwnershipCommandRow` `:1892-1906`）＋`receipt`，沒有 snapshot／controller。前端 `:131-133` 雖然會讀 `result.snapshot ?? result.command.snapshot`，但兩者都是 undefined |
| 5 | POST 時 Native 尚未處理 | **屬實** | `dashboard.mjs:4212-4215` INSERT 後立刻 `getOwnershipCommand`，此時為 QUEUED（DB 實測 Native 處理需要 0.15–1.9 秒） |
| 6 | 前端只在 `command`／`service` 事件 deliver | **屬實** | 全 repo 只有 4 處呼叫 `commands.deliver`：`dashboard/app.js:5515`（'command'）、`:5533`（'service'）、`dashboard/service-push.mjs:37`、`:39`。`state-delta.js:526-536` 的 commandBus 不讀網路 |
| 7 | 這些事件只來自 relay 轉發 Native t:'command'/'service' | **屬實** | `pa-notify-relay.mjs:406-411` 是唯一來源，經 `state-sse.mjs:99`（relay.onEvent → publish）→ `:339-340` 寫給該角色的 viewer。全 repo grep 不到 dashboard 自己 emit／write `command` 或 `service` 事件 |
| 8 | Native frame 只有 full/delta/gone（+combat） | **屬實，且最新 main 也一樣** | 7b35c385 `src/map/persistent_agent_notify.hpp:997`（frame()）、只有 "full"/"delta"/"gone"；6bd533ae 多 `:1388` "combat"。**origin/main b608719（10/17 11:58，含 #62、#63）同樣只有 full/delta/gone/combat**，grep `"t":"command|service"` 為 0 |
| 9 | 正式機 map 是 7b35c385 | **屬實** | 執行中的 pid 41312（10/17 00:34:12 起）`rathena/map-server.exe` SHA256 = `16C933F5…6BEFB00`，與 `E:/codex-task-data/g211-deploy/map2res.md` 的 stamp `git_7b35c385…` 相同 |

### 有沒有其他路徑能拿到 snapshot＋controller？（逐條排除，FACT）
- **wake reload patch**：`state-sse.mjs:528-594` 讀 DB 後送 `patchFrame(…,'wake',changed)`，這是 state body，由 stateDeltaClient 套用，**不會進 commandBus**。
- **GET 回應**：只有 `{command}`（見上方 #4）。重新整理後走 restore（`service-entry-session.mjs:119-120`）讀一次 GET，還是缺 snapshot／controller，接著再等 90 秒。
- **service-push 獨立頁**：`service-push.mjs:37-39` 一樣只聽 relay 的 'command'/'service'。
- **/api/state、/controller**：沒有 commands 欄位會餵給 commandBus（`deliver` 只有上面 4 個呼叫點）。
- **dashboard-push-read-model.mjs:13/125/164** 處理 `type==='service'`，來源一樣是 relay。
- **#62／#63 Native**（未部署）：只把「命令完成後的欄位」和 agent_mode 用 delta 推出去，沒有 command row、receipt、snapshot，對 commandBus 沒有幫助。

### 破壞點（LAST_GOOD → FIRST_BROKEN，FACT）
- 部署前版本（`deploy-backups/G8L211-211-095a75d-20261016-1910/prev/ops/ro-stack/dashboard/service-entry-session.mjs`）：對同一個 commandId 最多 GET 90 次，CONFIRMED 後再 GET `/api/<service>` 與 `/controller` 讀回，**不依賴推送**。
- 現行版本把上述做法改成 waitForCommand（diff 已核對）。dashboard 在 10/16 19:01:58 重啟上線（log `dashboard/20261016-190158-*.err.log`）。之後的 HF1／HF2／HF3（19:49／19:55／20:15）、#219（00:35）、#227（01:31，只改 state-sse.mjs）都沒有動 service-entry-session.mjs 或 command-wait.mjs。

## 2. 正式機證據

### 2a. DB（SELECT only；真人只看彙總）
| 查詢 | 結果 |
|---|---|
| 10/16 19:00 後 service_enter（全部） | **12 筆，全部 is_test=1、全部 CONFIRMED、reason 空、confirmed_at 12/12、平均 1106 ms** |
| 同上，真人 | **0 筆**。真人最後一次 service_enter 是 2026-10-16 01:16:05 |
| 目前未結束（QUEUED/ACCEPTED）的 service_enter | 0 |
| 目前 agent_mode | 真人 PERSISTENT_IDLE 15；測試 PERSISTENT_IDLE 53、AUTO_FARM 11；**沒有 SERVICE_INTERACTION／SERVICE_FAILED 殘留** |
| 19:00 後其他 service_* | 只有 service_gacha_draw 1 筆（測試，CONFIRMED） |
| 19:00 後真人的所有指令 | world_map_teleport 2、configure_supply_policy 2、start_farm 1（沒有服務類） |

測試角色明細（10/16 19:00 後，全部 travel=HUB_DIRECT、entry=SAME_MAP、origin=g8l_hub、ready=true）：

| char | cmd | kind | requested | confirmed | 對應網頁結果 |
|---|---|---|---|---|---|
| 150111 | 2400b8a2 | MERCHANT | 10/16 21:22:11.362 | 21:22:12.782 | 未知（找不到對應工具紀錄） |
| 150111 | c1fa12ee | AUCTION | 21:24:26.068 | 21:24:26.572 | 未知 |
| 150111 | 96ef6d26 | MERCHANT | 21:30:50.959 | 21:30:52.544 | 未知 |
| 150111 | 4c822117 | AUCTION | 21:31:34.081 | 21:31:34.417 | 未知 |
| 150111 | afc03d74 | MERCHANT | 21:36:24.790 | 21:36:25.769 | 未知 |
| 150111 | 0056c760 | AUCTION | 21:38:29.166 | 21:38:31.101 | 未知 |
| 150153 | e594ca60 | MERCHANT | 21:55:53.170 | 21:55:55.075 | 未知 |
| 150153 | a3c305f9 | MERCHANT | 21:57:48.290 | 21:57:48.444 | 未知 |
| 150153 | 142656be | MERCHANT | 22:06:12.901 | 22:06:14.298 | **g211-uiA2 390 點擊 14:06:12.780Z → FAIL DOM_ASSERT_DEADLINE** |
| 150153 | 85d313c5 | MERCHANT | 22:08:58.953 | 22:08:59.134 | **g211-uiA2 1280 點擊 14:08:58.860Z → FAIL DOM_ASSERT_DEADLINE** |
| 150153 | 3489a288 | MERCHANT | 10/17 00:52:12.118 | 00:52:13.439 | g211-deploy run-1280x900（00:52:05–00:54:35）service-merchant FAIL 15259 ms |
| 150153 | 5859cbde | MERCHANT | 00:55:26.601 | 00:55:28.151 | **g211-deploy 1280 點擊 16:55:25.924Z → FAIL DOM_ASSERT_DEADLINE；00:55:41 截圖仍是「正在前往商人，等待伺服器確認。」** |

### 2b. Map log（FACT）
- `logs/20261016-184720-*-map.out.log`：SERVICE_ENTRY_STARTED 10、READY 10。`logs/20261017-003412-*-map.out.log`：STARTED 2、READY 2。合計 12，revision 與 DB 一致（例如 150153 rev 64→66、67→69）。log 行沒有時間戳，時間以 DB 為準。

### 2c. 驗收輸出（FACT）
- `E:/codex-task-data/g211-deploy/accept/ui/ui-1280.json`：6 個服務項全部 FAIL，merchant/kafra/refine/card_synthesis/job_change 是 `DOM_ASSERT_DEADLINE`、auction 是 `UI_ACTION_TIMEOUT`，各約 15.2 秒。**沒有出現 SERVICE_ENTRY_WAIT_TIMEOUT**，因為工具的斷言上限是 15 秒，早於 90 秒逾時。
- `ui-390.json`：6 項都是 `UI_ACTION_TIMEOUT`（約 3 秒）。390 這輪在 00:50 前後 **DB 沒有任何 service_enter**，是被世界樹傳送遮罩擋住（causes.md 的 C-1），**與本缺陷無關**。
- `network-1280.json` SSE 事件統計：ready 1、full 15、delta 6、patch 1、heartbeat 11，**command 0、service 0**。390 與 g211-uiA2 所有 network JSON 同樣是 command／service 0。
- 截圖 `1280-09-service-merchant.png`：畫面是「正在前往商人，等待伺服器確認。」，對應 `service-entry.mjs:75` 的 TRANSITION／WAITING_ARRIVAL 文字。
- 後 5 個服務項沒有產生 DB 指令：`service-entry.mjs:116` `if (session.busy) return;`（所有服務共用一個 transition），第一個商人還在 busy（90 秒）。這是 FACT（程式）＋ INFERENCE（對應驗收現象）。
- 備註：network JSON 的 endpoint 統計沒有記到 POST `/ownership/commands`（DB 卻有對應指令），這個工具的 POST 統計不可靠，所以本報告的時間對照以 DB 為準。

### 2d. Dashboard log／telemetry
- 10/16 19:01 之後的 dashboard err log 只有 STATE_SSE_SAFETY_MISS、combat_sse_unavailable、413 等，**沒有服務相關錯誤**。原因是 SERVICE_ENTRY_WAIT_TIMEOUT 在前端產生，不會寫進伺服器 log（FACT：dashboard 只記錄失敗的請求）。
- `dashboard/web-experience-telemetry-2026-10-17.ndjson` 只有 5 筆（minimap/automation_start），**沒有服務 telemetry**；10-16 沒有這個檔。
- state-sse metrics（published/dropped）與 relay metrics 只存在記憶體，沒有寫進 log。不能 curl，所以 **UNKNOWN**。

## 3. 結論

**BROKEN：正式機服務入口現在不能在網頁上完成。**
- **從什麼時候開始**：2026-10-16 19:01:58，dashboard 重啟上線 G8L211-211-095a75d（#211）。有實測證據的最早一次是 21:22 之後的測試點擊；直接對照到網頁失敗的最早一次是 22:06:12。
- **影響哪些服務**：SERVICE_KINDS 全部，也就是 MERCHANT、KAFRA、REFINE、CARD_SYNTHESIS、JOB_CHANGE、AUCTION（`service-entry-contract.mjs:4`；WORLD_TREE_ENTRY_KINDS 目前是空的）。轉蛋不走 service_enter（window-gacha PASS）。
  - INFERENCE：進入服務後的交易（kafra-ui.mjs:69-95、merchant-ui、refine-session、card-synthesis-session、job-change-session、auction-client、world-tree/core）同樣是「讀一次＋等推送」，第一次讀到 QUEUED 時會等推送 12 秒然後變成「未確定」。不過入口已經進不去，這部分沒有實測。SERVICE_FAILED 的 stop 路徑（`service-entry-session.mjs:64-78`）也需要 'command' 推送才能完成。
- **玩家實際看到什麼**（FACT 來自程式＋截圖；90 秒後的畫面是 INFERENCE，驗收只等了 15 秒）：
  1. 點服務後看到「正在前往 X，等待伺服器確認。」。角色不在大廳時會先播傳送影片（`:98` startMedia）。
  2. 等待期間其他服務按鈕無效（`service-entry.mjs:116`），切分頁被擋（`:173` navigate 在 busy 時回 false），返回／關閉也無效（`:150`、`:179`）。
  3. 約 90 秒後顯示「等待伺服器確認逾時，請重試核對。」。
  4. 這次的 pending 會留在 sessionStorage（`service-entry-session.mjs:176` 只有在看到 CONFIRMED 時才清除）。改點別的服務會得到「前一次服務仍在核對，請返回該服務重試。」（`:45`、`service-entry-messages.mjs:60`）。重試同一個服務會再讀一次 GET，此時是 CONFIRMED 但缺 snapshot，又要等 90 秒，之後才清除。
- **Native 是否已扣費／傳送（遊戲狀態一致性）**：
  - FACT：Native 一律執行並 CONFIRMED（12/12），會打斷 AUTO_FARM／補給（`persistent_agent.cpp:9481-9485` interrupt），角色不在大廳時會 `pc_setpos` 傳送到大廳 NPC（`:14856-14868`）。
  - FACT：service_enter 的處理路徑（`:9426-9500`、`:14845-14885`）沒有 `pc_payzeny`。INFERENCE：服務入口本身不扣 zeny。
  - 所以不一致的情況是：伺服器上角色已停止掛機、可能已傳到大廳、處於服務狀態，網頁卻顯示逾時。
  - 實際發生情況（FACT）：19:00 之後只有測試角色，而且全部是 HUB_DIRECT（沒有傳送）。真人 0 筆。目前沒有角色殘留在 SERVICE_INTERACTION。
  - UNKNOWN：如果真人點了但在 POST 之前就失敗（例如 owner 檢查），DB 不會留下任何紀錄。

## 4. 修法選項（只描述，未修改）

| 選項 | 內容 | 規模 | 風險 | 今天能上線？ | 是否符合 G211_PUSH_PRINCIPLES |
|---|---|---|---|---|---|
| **(a) Native 補 t:'command'（或 'service'）frame** | Native 在命令進入終態時，對有訂閱的角色送 `{v:1,t:'command',cid,epoch,command:{…row,receipt}}`；relay（`pa-notify-relay.mjs:406-410`）和前端都已經能接收 | 大：C++ notify＋各服務完成點。**難點**：serviceEntryReady 需要的 snapshot（shops/services/consistent）與 controller（liveStatus）是 dashboard 的投影形狀，Native 要嘛自己組，要嘛由 dashboard 補，又會回到 (c) | 高：map-server 重啟（上次離線 11.9 秒）、frame 大小限制、要用假 hub 同步實作，還要過三關（審查、真 Native 重連、g211-measure） | **不實際** | 最符合「世界變化由伺服器推送」；但只推 row 不夠，仍需要 snapshot 來源 |
| **(b) dashboard 在 POST／GET 回應附 snapshot＋controller** | GET（重試或重整時那一次讀取）若 CONFIRMED，附上 `snapshot`（`readMerchantSnapshot` 等現有讀取）和 `controller`（`readCharacterControllerStatus`）。POST 改成在伺服器端等該角色的 PA_RESULT_V2 wake（不輪詢，上限要小於前端 12 秒 abort，`service-entry-session.mjs:6`），終態後連同 snapshot／controller 一次回傳 | 中小：只改 dashboard.mjs；前端 `:131-133` **已經會讀** `result.snapshot`／`result.controller`，不用改 | 中：HUB_DIRECT 和 TELEPORT（DB 實測 0.15–1.9 秒）可以涵蓋；**WALK_FALLBACK 可能超過 12 秒**，超過時仍回 QUEUED，還是會壞；同時要擋同一帳號的長連線數 | **可能**（只重啟 Web 約 6 秒），但必須過三關，原則第六條也說「不為趕上線隨便處理」 | 大致符合：一次 POST、沒有客戶端輪詢；GET 只在玩家明確重試時讀一次（原則 5-37「逾時不自動重送、不 GET」仍然遵守）。伺服器端掛住請求屬於偏離 RO 的做法，要說明理由 |
| **(c) dashboard 自己推 'command' 事件（建議）** | 現有的 `stateSseBroker.expectWake(charId, commandId)`（`dashboard.mjs:4213`）加上 PA_RESULT_V2 wake（`:481-483`）。wake 時對有人觀看的該角色讀一次命令 row＋snapshot＋controller，透過 `state-sse` 只寫給該角色的 viewer 一個 `event: command` | 中：dashboard.mjs＋state-sse.mjs（新增 write 路徑）。前端不用改（`app.js:5509-5517` 已在監聽，`deliver` 會合併 data.controller/data.snapshot） | 中：每次命令完成每個角色讀一次 DB（不是每個 viewer 各讀一次），0 人觀看時不讀。PA_RESULT_V1（不帶 id）只能靠 hint。可以涵蓋 WALK_FALLBACK 等長流程，也一併修好店內交易、stop 路徑 | **可能**（只改 Web），一樣要過三關 | 符合第 2、3 條（只推給觀看者、0 人不跑）。wake reload（`state-sse.mjs:528-594`）已有同樣的「wake 時讀一次」先例。偏離「Native 直接推」，但可以說明是過渡，日後由 (a) 取代 |
| (d) 回滾 service-entry-session.mjs 到 19:10 前的輪詢版 | 換回舊檔 | 小 | 違反輪詢政策（原則第四節：任何靠輪詢的項目驗收不通過）。而且同一批改動還有 command-wait、kafra/merchant/refine 等多個檔案，部分回滾的相容性未驗證 | 技術上可以 | **不符合**，只能當使用者明確同意的緊急止血 |

建議：做 (c)；(b) 的 GET 附 snapshot 可以一起做，作為「重試／重整」那一次讀取的保險；(a) 列為長期方向。真人在 19:00 之後還沒有用過服務入口，但功能等於完全不能用，修好之前可以考慮在 UI 暫時標示服務維護中（需要使用者決定）。

## 附：未能取得的資料（UNKNOWN）
- state-sse／relay metrics（published、dropped）：只存在記憶體，又禁止 curl。
- 等滿 90 秒後的實際畫面：沒有工具紀錄，報告中的描述是依程式推論。
- 150111 在 21:22–21:38 的 6 筆、150153 在 21:55／21:57 的 2 筆：找不到對應的網頁端紀錄。
