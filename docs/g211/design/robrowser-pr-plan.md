# G8L-211 roBrowser 連線重寫：現況差距與 PR 拆分計畫（唯讀規劃）

1. 00:58 驗收「重連首包 1.24／1.53 秒」的主因已找到：網頁斷線後一律先等 1.0～1.5 秒才重連（`state-delta.js:390-402`）；伺服器端從收到連線到送出全量只要約 0.05～0.12 秒。
2. 所以第一個 PR 只改一件事：重連的第一次立即接，第二次起才等待。預估首包會降到約 0.1～0.2 秒，改 2 個檔、風險低，可以馬上做、單獨上線。
3. S1（拆轉接層快取）、S3（READY）對速度幾乎沒有幫助（省不到 2 毫秒），價值在「不會再把畫面蓋成空值」，屬於正確性工作。
4. 規格 10 條：S7（分頁接手）大致完成；S5、S10 做了一半；S1、S2、S3、S4、S6、S8、S9 還沒開始。S8 目前反過來做：切到背景就主動斷線。
5. 00:58 其餘失敗（傳送卡住、世界樹 mode 沒推、戰鬥紀錄、寵物）不歸重寫處理，各自另案；多數已合併但還沒上線。
6. 規格 §5 的前置條件（指令延遲）只滿足一半：Native #62 已合併、非正式機 20 次 p50 為 61／40 毫秒，但還沒上正式機；200 個常駐角色時的排隊（O(N)）還沒修。只有「拿掉 wake 重讀」那個 PR 要等這項。
7. 拆成 13 個 PR（Web 9 個、Native 4 個）。Web 大多會改到 app.js、dashboard.mjs，依規則只能一個一個做；Native 線可以和 Web 線並行。
8. #216（伺服器指令守門）有 2 個 BLOCKER：單分頁玩家在服務窗會被誤擋 409，而且 g211-measure 會被擋，等於第三關跑不了。建議 #216 修好、能跑 g211-measure 之後再合併，然後才做會動到 state-sse／app.js 的重寫 PR。#63（mode 推送）只動 Native，不擋 Web，跟 Native main 一起上線。
9. 要請使用者決定的有 2 件：(a) 物品中文名表能不能放進公開 repo（AGENTS 規定授權素材不得進公開 Git）；(b) 開著但在背景的分頁算不算「正在看」，也就是要不要繼續收推送（規格 S8 寫要，但跟原則第 2 條字面衝突）。其他都屬技術決定，由中控決定。
10. 新發現兩個規格沒寫到的點：Native 對「還沒載入的角色」回的 SUB 是 `gone NOT_RESIDENT`，不是 full；full 超過 1200 bytes 時，欄位會被換成 null。重寫時這兩種都要當成「等待中」處理，不可以當成斷線或清空。

---

## 0. 依據、方法、限制

- 時間：2026-10-17 11:45（UTC+8）。執行者：Claude CLI claude-opus-5-5，唯讀。
- Web：terminal-arpg origin/main = `93eb87c35a89aa645f033c9688241010bc1f726d`（#230）。行號取自工作樹 `E:/codex-task-data/g211-c1/wt`：HEAD `135a14bed`，工作樹乾淨，是 #230 合併提交在 log 上的直接前一筆，main 在它之後只有這筆合併。
  - FACT：`git rev-parse origin/main` 與 log 在一開始已實查。
  - INFERENCE：內容等同 main。後來 git 指令被權限擋住，沒有跑到 `git diff`。
- Native：origin/main = `6bd533ae0eb431c3d2e6e21688ae3fd82cbcd105`（讀 `.git/refs/remotes/origin/main`）。
  - Native repo 的 git 指令需要授權，沒有執行。原本要用的 `g211-cmd-wake` 工作樹（abaa7723，前份報告證實它的 src 與 main 相同）在查核途中被移除。
  - 因此 Native 行號取自 `C:/Users/Administrator/.codex/worktrees/g211-svc-mode`（#63，head `5c87ca74`，等於「main＋#63」）。
  - INFERENCE：`persistent_agent_notify.hpp`、`persistent_agent_notify_tcp.hpp`、`persistent_agent_authority_read.inc` 沒有被 #63 改動，行號可以直接對 main；glue 與 `persistent_agent.cpp` 的服務呼叫點，在 main 上會差幾行。
- 證據檔：`E:/codex-task-data/g211-deploy/accept/connection-{390,1280}.json`、`g211-i18/REPORT.md`、`g211-native-bottleneck-opus-20261017/REPORT.md`、`g211-issues/ISSUES.md`、control-log 00:58 紀錄、`g211-cmd-wake/RCA.md`、`g211-fixture-wake/GATE5.md`、`g211-reconnect-stress/REPORT.md`、`rv-216-20261017/REPORT.md`、`g216-guard/integrate-20261017/STATUS.md`、`native-63-integrate-20261017/STATUS.md`、`g211-uiA2/tools/check-connection.mjs`。
- 沒有改任何產品檔，沒有 git 寫入、gh、curl，沒有連 8788、正式機或 DB，也沒有寫 Linear／CONTROL_LOG。
- 標記：FACT＝讀到程式或證據；INFERENCE＝從程式推論；UNKNOWN＝沒有證據。
- 下文的 Web 路徑都相對於 `ops/ro-stack/`；Native 路徑相對於 `src/map/`。

---

## 1. 規格 S1–S10 逐條：main 現況與差距

| # | 規則（白話） | 目前 main 做到哪（檔案:行） | 還差什麼 | 狀態 |
|---|---|---|---|---|
| S1 | 轉接層只翻譯、轉發，不快取、不合併、不補值 | ① 角色 mirror 還在：`pa-notify-relay.mjs:14-28` `mergeFields`，L470 使用；mirror 本體在 L297，含每欄位 changedAt／sentAt（L444-445、L469）。<br>② 用 mirror 拼 full：`state-sse.mjs:259`、L292（背壓 drain）、L310-325 `hotFull`；位置另外拼：`state-sse-helpers.mjs:43-56` `freshestPosition`（mirror 混 /api/state 座標）；`writeFull` 在 helpers L195-226。<br>③ wake 重讀整份再 diff：`state-sse.mjs:509-619`（loadState → diffBody → patch L572-599）、`recompute` L730-808；`dashboard.mjs:9962` `loadStateSsePayload`、L4223 `expectWake`、L481-483 result-wake 監聽。<br>④ 雙來源：`dashboard-push-read-model.mjs:13-17` 合併 service echo，L31-45 才讓 Native 覆蓋；L20／L60-62 另存位置。<br>⑤ live 覆蓋存檔：`dashboard.mjs:2538-2588` `applyLiveStatusToCharacter`（L11295 呼叫）；`pushedControllerStatus` 在 L2592-2603。<br>⑥ /api/state 依賴 mirror：L11123-11124。<br>⑦ OpenKore log projection：`refreshLogProjection` L5591（呼叫 L10609、11128、11225、11451）；`logProjectionSummary` L5614（L11157、11254）。 | 全部都還在。另外要注意：抓漏安全網目前拿 mirror 比對（`state-sse-helpers.mjs:97-98`），拆 mirror 時要保留一份「只給安全網用的影子」，不可以拿來輸出。 | 未開始 |
| S2 | 重連＝重新進場，永遠 resume:false | `state-delta.js:509-513` `connect()` 回傳 `resume = opened`；`app.js:5234-5236` 在網址加 `resume=1`、`lastEventId`、`lastCid`；`service-push.mjs:22` 也加 `resume=1`。<br>轉接層送到 Native 的一律是 SUB（`pa-notify-relay.mjs:99-101`，#219）。所以 FACT：**Web 目前已經不會在線上送 RESUME**。<br>ring replay 程式還在（`state-sse.mjs:246-256`、relay L366-374），但兩個 client 都帶 `full=1`（`app.js:5230/5237`、`service-push.mjs:21`），會讓 `last=null`（`state-sse.mjs:199`），實際上走不到。<br>`resume=1` 仍會觸發 `holderOf` 檢查（`state-sse.mjs:150`）：這是「自動重連不搶別人」的保護。<br>**重連前固定等 1.0～1.5 秒：`state-delta.js:390-402`（`createResubscriber`，baseMs=1000，第一次也等）；`service-push.mjs:12,14` 同樣做法。** | 第一次重連要立即；拿掉 lastEventId／lastCid、ring、replay；`resume` 改成明確的「是否接手」語意（見 PR W3）。Native RESUME 計數器（§6 第 4 項）還沒做，見 Native 欄。 | 未開始 |
| S3 | 網頁準備好才要全量；不用 1.5 秒倒數 | 沒有 READY（grep 0 筆）。SSE 一到伺服器就送 SUB（`state-sse.mjs:241`），沒有 mirror 時補一次 SNAP（L260）。<br>`fullWaitMs=1500`（L79）在 `requireFull` L267-271；degraded 由 `tick` 每 5 秒檢查（L417、L667-675），實際在 1.5～6.5 秒觸發。<br>前端：degraded → `stateStreamWaiting.start`（`app.js:5346-5351`），30 秒上限（`state-delta.js:475-492`），超過回登入（`app.js:5113-5116`）。<br>`service-push.mjs:40` 把 degraded 當斷線並重連，跟主畫面不一致。 | READY 機制、拿掉 fullWaitMs／degraded、統一成一種「等待中」。另外 Native FACT：SUB 不一定回 full，角色沒常駐時回 `gone r:"NOT_RESIDENT"`、`f:{}`（`persistent_agent_notify.hpp:1232`、`send_gone` L1133-1146；glue 40-64）。這要算「等待中」，不可以算斷線。 | 未開始 |
| S4 | 缺欄位保留舊值；每欄一個處理函式 | 每一筆都走整份合併再整頁重畫：`app.js:8934-8990` `applyStateBody`、`mergeDashboardState` L1738-1777、`mergeProjectedDerived` L1688-1718、`applyPushed` L8992-9006。<br>#218 的保留舊值：`state-delta.js:575-590`（`pushedValueOmitted`／`withoutOmittedFields`），在 `app.js:1710/1757/1761` 使用。<br>翻譯表 `project()`：`state-delta.js:8-91`。 | 每欄一個 handler；「只有 full 能清欄位」沒有強制，patch 的 `del` 現在可以刪欄位（`state-delta.js:202-218`）。Native FACT：full 上限 1200 bytes，超過的欄位值被換成 null（hpp L393、L1161-1181），背包品項另外走 delta（hpp 463-479）。所以「full 裡的 null」要分成「太大、稍後補」和「真的清空」兩種，需要在協定加標記。 | 一半（只有 #218 防呆） |
| S5 | 看不懂只記錄；斷線只認 onerror／TAKEN／gone | 已只記錄：解析錯誤 `app.js:5265-5268`、套用錯誤 L8999-9004 → `reportPushApplyFailure` L1177-1185 → `dashboard.mjs:10720`。<br>未知事件：沒人監聽，靜默丟掉、不記錄；relay 只加計數（L256、L429）。<br>規格以外會關掉或重開連線的地方：resync／gap／epoch／tail-gap（`state-delta.js:336/365/373/375`）、stale 看門狗（`app.js:5378-5385`）、戰鬥 gap 重開整條（`combat-log-push.mjs:53-56` → `app.js:4994-4998`）、背景切換（S8）。`service-push.mjs:31` 任何解析錯誤都當斷線。 | 未知欄位／事件要寫進安全網；gap 改成「同一條連線要一次 full」，不重連；service-push 對齊主畫面。 | 一半 |
| S6 | 靜態名稱表放網頁端，推送只帶 id | `localizedItemName` 在 `dashboard.mjs:754-759`，**12 個呼叫點**：L819、2172、2203、2523、6570、6575、6580、6617、6984、7009、7033、7092，都在 /api/state 與服務投影上；SSE frame 本身不補名。<br>`public/ro/data/map-names.json` 只有伺服器讀（L594-595），前端用寫死的 `mapNames`（`app.js:117`）。<br>沒有靜態物品表：前端名稱來自 `/api/ro-assets`（`ro-asset-resolver.js:38`）或存檔 body。 | 物品表做成靜態檔（放哪裡要決定，見 §5-a）；前端改讀 map-names.json；拿掉伺服器補名。 | 未開始 |
| S7 | 分頁接手：舊分頁停住，有「在這裡繼續」 | `taken` → `stateStreamTakenOver`（`app.js:5352-5354`、L5072-5082）：不重連、解鎖、顯示對話框；`index.html:1494-1499`；按鈕 `#stateStreamTakenContinue` → `continueHere`（L5083-5090）→ `takeOver()`（`state-delta.js:515`，換新 token）。伺服器 `state-sse-helpers.mjs:147-168`。Native 同 token 新舊連線防搶（N-03）已在 main：`persistent_agent_notify_tcp.hpp:389-393`。 | 只差文字：畫面寫「已在其他視窗開啟」，規格寫「分頁」。另外 #216 的 m3（409 一律觸發接手畫面，token 不一致時會把自己踢掉）會影響這裡。 | 大致完成 |
| S8 | 背景分頁不斷線 | **反向**：`visibilitychange`（`app.js:10479-10488`）→ `restartStatePolling`；HIDDEN 的 `statePollMs:0`（`app.js:532`、`web-observation.mjs:99`）→ `closeStateStream()`（`app.js:5375`）。`pagehide` 也會關（L10497-10502）。回前景重開（L10488、L5194-5212）。`service-push.mjs:44-48` 也是一隱藏就關。 | 背景保持 SSE；只有瀏覽器真的斷了，回前景才重新進場。 | 未開始（目前相反） |
| S9 | 登入讀一次，之後不讀 | 伺服器 wake 重讀還在（S1③）。前端登入後還有約 14 處 `refresh`／`/api/state`：`app.js` L5388、6811、7001、7003、7186、8698、9118、10444（切頁 full）、10490（回前景）、11093、11159、11173、11237、11433；`refreshOnce` 在 L8902-8906。/api/state handler 會讀 DB 和 log 檔（`dashboard.mjs:11126-11137`）。 | 拿掉登入後的讀取；指令回應只處理該指令。 | 未開始 |
| S10 | 心跳只判斷活著 | relay 每 5 秒 ping、靜默 15 秒斷（`pa-notify-relay.mjs:36`、L187-201）；SSE 心跳每 10 秒（#227，`state-sse.mjs:61-62`、L420-440）；前端 15 秒、30 秒內有資料就算健康（`app.js:5057`、L5104-5106）。Native 只回 PONG，靜默 15 秒斷 node（tcp L114、L224-228）。 | 心跳還帶 mirror `seq`，`seq > last` 會觸發 tail-gap 重連（`state-delta.js:363-366`；伺服器 L432）。要把 seq／epoch 拿掉。 | 大致完成，差一點 |

Native 欄（規格中 Native 要配合的部分）：

| 項目 | main 現況 | 差距 |
|---|---|---|
| SUB 一定回 full | SUB 排進 LANE_SUB（hpp 1003-1008）；角色沒常駐時回一次 `gone NOT_RESIDENT`，等常駐後才送 full（contract 115-117）；緩衝區滿時 full 延後（hpp 1117、1105-1108）。 | 規格寫錯前提。二選一：Native 改成「SUB 一定在 N 毫秒內回 full 或回明確狀態」，或 Web 把 NOT_RESIDENT 當等待中（建議後者，Native 不改）。 |
| full 帶位置 | 有：POSITION → map/x/y（glue 130-134），full 用 ALL_FIELDS（hpp 1218）。 | 無。轉接層另存位置可以直接拿掉。 |
| mode 欄位 | main 已有 `f.mode`，在 PHASE 裡（glue 56）。#63 補的是「只有 mode 變也推」以及服務開始／失敗／完成的推送點。 | #63 待審。 |
| RESUME 計數器 | 沒有（tcp 182-189 計數器裡沒有 resume；hub 計數器也沒有在 production log 輸出）。 | 要做（PR N1）。 |
| `mt` 時間欄位 | 沒有（grep 0）。frame 只有 `ts`＝送出時間（hpp 494-498）。 | 要做（PR N1）。 |
| 指令 CONFIRMED／REJECTED 推送 | 不推。`reject_command*`（cpp 8705-8720）只寫 SQL；`r` 欄是 mark 原因（START_FARM_CONFIRMED 等）。PA_RESULT V1 不帶 cid，V2 帶（`src/common/pa_result_wake.hpp` 8-37）。 | S1 拿掉 wake 重讀之前要決定由誰補（PR N3 或 Web 讀單筆，見 §5）。 |
| 首包優先 | 沒有真正的優先序：每個 node 連線只有一個 FIFO 緩衝區（hpp 317-339；tcp 109，786432 bytes），full 和背包續傳共用「半滿」門檻（tcp 204-209；hpp 1117、1289）。測試只到 N≤100（test-pa-notify.cpp 3553-3609）。 | N=1000 首包 3.0 秒（PR N4）。 |
| 指令前 O(N) 迴圈 | 還在：`persistent_agent_authority_read.inc` 139-286 逐角色 SQL，L287 才 `process_commands()`。沒有 CMD_TRACE。 | PR N5。 |

---

## 2. 00:58 驗收失敗與 ISSUES 未解項：誰解

### 2.1 00:58 驗收（control-log 00:58:51）

| 失敗 | 根因（FACT／INFERENCE） | 誰解 |
|---|---|---|
| 重連首包 390＝1237 ms、1280＝1525 ms | FACT：測試工具（`g211-uiA2/tools/check-connection.mjs:34,38`）只是關掉頁面自己的 stream，再呼叫 app 自己的 onerror，重開是 app 自己做的。<br>app 依 `state-delta.js:390-402` 先等 1000～1500 ms（隨機）。伺服器段約等於首次連線：同檔第一次 close→full 是 52 ms（390）、123 ms（1280）。1000～1500＋35～120 ≈ 實測值。 | **PR W1**（S2 的一部分）。單獨就能把這項翻成 PASS（INFERENCE，要實測）。 |
| stable=false（心跳 +15.0 秒，剛好超過 15 秒窗） | 舊心跳間隔。 | #227 已合併（10 秒），待部署。S10 的收尾在 W7。 |
| A 套件 390 FAIL 24／1280 FAIL 11 | 依 ISSUES C-1～C-6：C-1 傳送世界樹卡 7 分鐘＋遮罩卡住；C-4 搬遷 409 跟著 C-1；C-2 同一收據 128 重複確認；C-3 世界樹 mode 沒推；C-5 戰鬥 LOG；C-6 寵物。390 多出來的部分疑似 window-settings 逾時後的連鎖（未證實）。 | **不歸重寫。** C-1 遮罩 → #230 已合併；C-1／C-2 Native 端另案；C-3 → Native #63；C-5 → #222＋#61（都已合併、未部署）；C-6 另案。部署後用同一工具重跑。 |
| g211-measure 0 樣本 | 被動模式：角色 150124 閒置，selfChanges=0，伺服器端只有 updated_at 跳動；配對要 DOM 在 ±50 ms 內變且 HP／座標相同（`g211-measure/measure.mjs:230`）。推送模式下畫面只在真的有變化時才重畫，所以 0 筆（INFERENCE）。 | **工具問題，不歸 S。** 01:09 主動模式已取得 22/22。之後 Native `mt`（PR N1）讓量測改用 Native 時間，不再用 DB 寫入時間。注意：#216 目前會擋 g211-measure（M2）。 |

### 2.2 ISSUES.md 未解項

| 項目 | 現況 | 誰解 |
|---|---|---|
| I-01 背景／多頁被當斷線 | 00:58：degraded 0、CONNECTION_LOCK_VISIBLE 0（#219 解掉主因）。殘留：切背景主動關 SSE（S8）。 | W8（S8）、W3（拿掉 degraded） |
| I-02 等待中切背景取消 30 秒期限 | #219 round3 處理，已合併。 | 複測；W3 統一等待狀態後根本消失 |
| I-03 | 測試工具（角色共用）。 | 另案（已處理） |
| I-04 多頁時新頁也收到 taken | Native N-03 已修（tcp 389-393）。 | W3 確保「自動重連不搶別人」；S7 已有 |
| I-05 combat 409 重試／LOG 不更新 | #219（409 不重試）、#221、#222 已合併。 | 部署後複測，另案 |
| I-06 telemetry 413 | #219 分批（規格 §5 寫保留）。 | 複測，另案 |
| I-07 世界燈號一直確認中 | Native full 沒有 world 欄位（FACT，grep 0）；#221 後端改從 entry 帶。 | 另案（屬 S9 的登入讀一次） |
| I-08／I-09／I-10 掛機／補給啟動失敗、傳送鎖 | #221 已合併。 | 另案，複測 |
| I-11／I-15／I-16 鎖畫面連鎖 | 00:58 CONNECTION_LOCK_VISIBLE 0。 | 已解，複測 I-16 |
| I-12、T-01～T-04 | 測試工具。 | 另案 |
| I-13 切頁時背包一直載入中 | 切頁會重開 SSE、清空背包、等新 full。 | W8（不再因切頁／背景重開）＋W3 |
| I-14 voice-feed 401 | #221 PASS。 | 已解 |
| I-17 戰鬥紀錄推送 | #61（Native）、#222（Web）已合併、未部署；F2（沒人看的角色 ring 無上限）在 main 仍未修（hpp 669-694、991-1001），修正在 `fix/G8L-285-combat-ring-release`（政策待定）。 | 另案（G8L-285） |
| I-18 dashboard 重啟首包 15.7 秒 | 無法重現；隔離量測 p50 1125 ms，主要是 Node 啟動（evaluate→listen 689 ms）。 | 另案。重啟屬 30 秒預算，不在 1 秒路徑上 |
| N-01～N-04 | N-02（seq 溢位，tcp 364-370）、N-03（tcp 389-393）已在 main；測試在 test-pa-notify.cpp 1058、1076、1116、1146-1186。 | 已解 |
| N-05 首包沒量測 | 沒有 mt、沒有 hub 計數器 log。 | N1（觀測）＋N4（N=1000） |
| 指令→畫面 1.5 秒（01:09）／HP 6 秒漏推 | #62＋#225：非正式機 20 次 p50 61／40 ms，0 筆超過 1 秒，HP 12/12（GATE5）；F1 修正沒有在真環境重量。正式機還是 7b35c385。200 常駐時 POST→accepted p50 2161 ms（O(N)）。 | 部署 Native main＋N5。屬 W5 的前置 |

---

## 3. 首包 ≤1 秒的關鍵路徑

### 3.1 資料

| 情境 | 量到的分段 | 來源 |
|---|---|---|
| 正式機強制重連（00:58） | close → 等 1000～1500 ms（前端計時器）→ 伺服器約 35～120 ms → full。總計 1237／1525 ms。 | connection-*.json；`state-delta.js:390-402` |
| 正式機首次連線（同檔） | close→ready 17 ms→full 52 ms（390）；11 ms→123 ms（1280）。 | 同上 |
| 隔離環境、真 Native、逐段（20 次） | SSE 抵達→relay 發起 TCP **80 ms**（含既有驗證）；TCP 連線 1 ms；TCP→SUB 0.35 ms；SUB→Native full **58／123 ms**（p50／max）；full→mirror 0.8 ms；mirror→SSE 寫出 0.7 ms；寫出→client 0.4 ms。伺服器段合計約 140 ms（p50）。 | g211-i18/REPORT.md |
| dashboard 重啟 | p50 1125 ms，其中 evaluate→listen 689 ms。 | 同上 |
| N=1000 重連首包 | p50／p95 3041／3290 ms（修改後 d958545），FAIL。 | g211-reconnect-stress |
| Native 送出節奏 | flush 每 100 ms（glue 356）；coalesce 300 ms；SNAP debounce 200 ms（hpp 385-394）。 | Native |

### 3.2 瓶頸排名

1. **前端重連計時器 1000～1500 ms**：佔 1237 ms 的 80～95%。是唯一讓單角色情境超過 1 秒的原因。
2. N=1000 時 Native 共用送出緩衝區：full 排在背包續傳後面（約 3 秒）。只在大量觀看者時出現，屬原則第 3 條（負擔不隨人數增長），單角色驗收碰不到。
3. SSE 抵達→發起 TCP 的 80 ms（INFERENCE：session／token 驗證，可能有 DB 查詢；沒有細分）。
4. Native flush tick：SUB 後平均多等約 50 ms、最多 100 ms（SUB→full 58／123 ms 大部分是它）。
5. Web 啟動 689 ms：只在 dashboard 重啟時出現，受 30 秒規則保護，不在 1 秒路徑上。
6. 第一次進場（開頁面→app 初始化→`/api/state?view=entry`→開 SSE）：**UNKNOWN，沒有量測資料。** 規格的 PASS 條件是從 READY 起算，不含載入頁面。

### 3.3 S1–S3 能省多少

| 規則 | 省多少 | 說明 |
|---|---|---|
| S1 拆 mirror | 約 0～2 ms | mirror 相關分段合計 1.5 ms。價值在正確性：10/16 事故②「首包被蓋成空值」就出在這層。拆掉後一律等 Native full；目前「舊連線還沒關、新連線就到」時會直接用 mirror 立即回，這種情況會從約 1 ms 變成約 60～120 ms，仍在 1 秒內。 |
| S2 重連＝重新進場 | **1000～1500 ms** | 前提是「第一次重連立即」。這是重連路徑的全部改善。拿掉 ring／lastEventId 本身不影響速度（目前走不到）。 |
| S3 READY | 0，或多一個來回 | 如果把「網頁準備好才開 SSE」當成 READY，就沒有額外成本；如果另外 POST 一個 READY，會多一個 HTTP 來回（本機約 5～20 ms，經 Cloudflare 更多）。建議前者，見 W3。 |
| 額外（不在 S 內） | 約 50 ms | Native 收到 SUB 後立即 flush（類似 #62 的 expedite），省 flush tick 等待。可以放進 N4。 |
| 額外（不在 S 內） | 最多約 80 ms | SSE 驗證段細分後再看，目前沒有證據，不建議先改。 |

結論：只要 W1 上線，單角色重連首包預估約 100～200 ms（INFERENCE，要用 check-connection 實測）。S1／S3 是正確性工作，不要期待它們提速。

---

## 4. PR 序列

命名：W＝Web（terminal-arpg），N＝Native（ghost-island-rathena）。每個 PR 對應一張 G8L 卡；免費方案卡數已滿時，先記在 ISSUES.md，由中控開卡或併入 G8L-211 子項。規模是粗估的變更行數（不含測試）。

### 4.1 總覽與順序

```
Web 線（大多要依序：app.js／dashboard.mjs／state-sse.mjs 共檔）
  W1 重連第一次立即 ──────────────► 可立即做、單獨上線
  (#216 修好合併) ─► W8 背景不斷線 ─► W3 重連＝重新進場／等待中 ─┬─► W4 拆 mirror（伺服器檔）
                                                                    └─► W6 逐欄 handler（前端檔）   ← W4／W6 檔案不重疊，可並行
                                       ─► W7 未知只記錄、gap 不重連、心跳不帶 seq
                                       ─► W5 拿掉 wake 重讀（要等 Native 部署＋N3／決定）
                                       ─► W9 名稱表（等使用者決定 §5-a）
                                       ─► W10 登入後不讀、移除 OpenKore projection 與 live 覆蓋
Native 線（可與 Web 線並行）
  N1 觀測：RESUME 計數＋mt＋hub 計數 log ─┐
  #63 審查合併 ───────────────────────────┴─► Native 部署（main #61/#62/#63＋N1）─► N3 指令結果推送 ─► N4 首包優先 ─► N5 CMD_TRACE→M2
  N1 部署後連續 7 天 RESUME=0 ─► N6 移除 RESUME、改回 REJECT
測試線
  T0 協定一致性測試（真 Native vs 假 hub）── 可立即做，W3 之前要完成
```

可以並行的組合：W1 ∥ N1 ∥ T0 ∥ #63 審查 ∥ #216 修正；W4 ∥ W6；Native 線全程 ∥ Web 線。

### 4.2 各 PR 細節

**W1　重連第一次立即**（Web，S2 的一部分，對應 C-7）
- 目標：斷線後第一次重連 0 ms（加 0～100 ms 隨機，避免 dashboard 重啟時所有人同時湧入）；第二次起才用原本的 1 秒×2^n 退避。
- 檔案：`dashboard/state-delta.js`（`createResubscriber` L390-402）、`dashboard/service-push.mjs`（L12、L14）、對應測試。不動 app.js。
- 依賴：無。不受 #216 影響（#216 沒改 state-delta.js；service-push.mjs 只有 SSE，INFERENCE 不重疊）。
- 規模：S（約 20～40 行＋測試）。
- 驗收：單元測試（第 1 次 0～100 ms、第 2 次 ≥1000 ms、30 秒期限不變）；真 Native 重連；check-connection 390／1280 都 ≤1000 ms、closes=1、taken 0；g211-measure 雙向。
- 風險：低。dashboard 重啟時第一次會立即失敗，接著進入退避，總次數多 1 次（要確認重連次數判定能接受，或改成「失敗不計入」）。舊連線還沒關新連線就到時，暫時仍走 mirror（W4 後消失）。

**T0　協定一致性測試**（Web 測試，規格 §4 原則）
- 目標：同一組輸入（SUB、SUB 未常駐角色、RESUME、UNSUB、SNAP 非 owner、未知行、full 超過 1200 bytes）分別送給真 Native 與假 hub，回應逐字比對；不一致就 FAIL。
- 檔案：`scripts/test-g211-*` 新增一支，加上假 hub 修正。產品檔 0。
- 依賴：需要一套非正式 Native（PC 安排，不另起第二套正式 runtime）。
- 規模：S～M。
- 驗收：真 Native 與假 hub 一致；`gone NOT_RESIDENT`、null 欄位行為兩邊相同。
- 風險：低；要遵守單一 runtime 規則。

**W8　背景分頁不斷線**（Web，S8，對應 I-01 殘留、I-13）
- 目標：隱藏時不關 SSE；`pagehide`（persisted，bfcache）照關，回到 `pageshow` 時重新進場；回前景不再 `refresh()`。
- 檔案：`dashboard/app.js`（visibilitychange L10479-10502、`restartStatePolling`／L5375）、`dashboard/web-observation.mjs`（L99 HIDDEN 設定）、`dashboard/service-push.mjs`（L44-48）、測試。
- 依賴：W1；#216（同改 app.js，依規則要依序）。
- 規模：S～M（約 60～120 行）。
- 驗收：背景 10 分鐘回前景，0 次回登入、0 次重開（瀏覽器沒有主動斷的情況下）；工具 A 的背景項；check-connection。
- 風險：背景分頁也持續收推送，伺服器多一點負擔（要使用者確認，§5-b）。

**W3　重連＝重新進場、單一等待中狀態**（Web，S2＋S3）
- 目標：
  - 拿掉 lastEventId／lastCid／ring replay。
  - `resume` 改成明確的 `takeover=0|1`：自動重連＝0，不搶別人；新分頁／「在這裡繼續」＝1。保留目前 `holderOf`（`state-sse.mjs:150`）「自動重連不搶」的保護。
  - READY 採「畫面就緒才開 SSE」，確認進場流程在元件就緒後才呼叫 `openStateStream`。
  - 拿掉 `fullWaitMs`／degraded（`state-sse.mjs:79, 267-271, 667-675`），等待中只由前端 30 秒期限判斷。
  - `gone r:NOT_RESIDENT` 與「還沒到 full」都顯示「等待中」。
  - `service-push.mjs:40` 對齊主畫面。
- 檔案：`state-sse.mjs`、`state-sse-helpers.mjs`、`pa-notify-relay.mjs`（ring／replay L366-374）、`dashboard/state-delta.js`、`dashboard/service-push.mjs`、`dashboard/app.js`（degraded L5346-5351、網址 L5230-5237）、`dashboard.mjs`（state-stream handler L10628-10655）、測試。
- 依賴：W1、T0、#216 合併（共檔：state-sse、helpers、app.js、dashboard.mjs，且共用接手狀態）。
- 規模：M（約 300～500 行）。
- 驗收：真 Native 重連（首次、強制斷線、伺服器重啟、未常駐角色、分頁接手、斷線時另一分頁接手後舊分頁回來，必須不搶）；check-connection；g211-measure。
- 風險：中。接手語意跟 #216 的 write gate token 綁在一起，要在 #216 之上設計；I-04 類互搶要重測。

**W4　轉接層只轉發（拆 mirror）**（Web，S1 ①②④⑥）
- 目標：
  - relay 不再 `mergeFields`；只保留每角色 epoch／seq 給 gap 偵測，再加一份「只給安全網用」的影子。
  - 拿掉 `hotFull`／`freshestPosition`／`writeFull` 的拼湊，full 一律向 Native 要：通道已在就送 SNAP，否則送 SUB。
  - push-read-model 拿掉 service echo 第二來源和另存位置。
  - /api/state 不再依賴 mirror（L11123-11124）。
- 檔案：`pa-notify-relay.mjs`、`state-sse.mjs`、`state-sse-helpers.mjs`、`dashboard-push-read-model.mjs`、`dashboard.mjs`（L471-479、L11123 附近）、測試。不動 app.js。
- 依賴：W3。
- 規模：L（約 500～900 行，大多是刪除，測試要大改）。
- 驗收：T0；真 Native 重連（包含背壓 drain 情境，L292）；安全網 10 分鐘漏推 0；g211-measure。
- 風險：高。背壓恢復（#222）現在靠 mirror 補 full，要改成 SNAP，並確認 Native SNAP debounce 200 ms 之下仍在 1 秒內。

**W6　前端逐欄套用**（Web，S4）
- 目標：一張「Native 欄位 → 畫面欄位 → handler」的固定表（以 `state-delta.js project()` L8-91 為基礎），delta 只更新帶到的欄位；只有 full 能清欄位，拿掉 patch `del` 清欄位（L202-218）；full 裡「因為超過 1200 bytes 被換成 null」的欄位不清除（要和 Native 約定標記，INFERENCE：可以用 Native 現有的 null＋後續續傳判斷，但最好由 N1 加一個明確的 `trunc` 標記）；不再整頁重畫。
- 檔案：`dashboard/app.js`（`applyStateBody` L8934-8990、`mergeDashboardState` L1738-1777、`mergeProjectedDerived` L1688-1718、`applyPushed` L8992-9006）、`dashboard/state-delta.js`、測試。
- 依賴：W3（事件型別定案）。可以和 W4 並行（檔案不重疊）。
- 規模：L（app.js 約 500～800 行）。
- 驗收：只帶 1 欄的 delta 其他欄不變、0 錯誤；full 有 null 欄位的情境；工具 A 全項；long task／掉幀量測（DoD）。
- 風險：中高。app.js 很大，回歸面廣，要靠工具 A 全項。

**W7　看不懂只記錄、gap 不重連、心跳只看活著**（Web，S5＋S10）
- 目標：
  - 未知欄位和事件寫進安全網（取樣、限頻）。
  - seq gap／epoch 改用「同一條連線要一次 full」：新增 `POST /api/state-stream/resync`（帶 token），伺服器送 SNAP，不重開 SSE。
  - 戰鬥 gap 不重開整條（`combat-log-push.mjs:53-56`）。
  - 心跳拿掉 seq／epoch（`state-sse.mjs:432`、`state-delta.js:363-366`）；stale 看門狗只看活著。
  - `service-push.mjs:31` 解析錯誤不斷線。
- 檔案：`dashboard/state-delta.js`、`dashboard/app.js`、`dashboard/combat-log-push.mjs`、`dashboard/service-push.mjs`、`state-sse.mjs`、`dashboard.mjs`（新 resync 路由）、測試。
- 依賴：W3、W4（SNAP 路徑）；新路由會經過 #216 的 write gate。
- 規模：M（約 200～350 行）。
- 驗收：刻意送未知事件 → 安全網 1 筆、0 斷線；製造 gap → 0 重連、1 秒內 full；10 分鐘耐久重連 0。
- 風險：中。

**N3　指令結果走推送**（Native，S1③ 的前置；可選，§5 中控決定）
- 目標：指令 CONFIRMED／REJECTED＋原因，用新的 `t:"cmd"` frame 只推給 owner（帶 commandId、resulting_revision）；不改 SQL 寫入。
- 檔案：`persistent_agent.cpp`（`reject_command*` 8705-8720、各 confirm 點）、`persistent_agent_notify.hpp`、glue、`tools/pa-command-contract/PaNotifyNativeContract.md`、test-pa-notify.cpp。
- 依賴：N1（同檔，依序）。
- 規模：M（約 150～300 行）。
- 驗收：每種 action 送一次，收到 cmd frame；T0 擴充；非正式機延遲。
- 風險：中。新 frame 型別，Web 要能忽略（W7 之後安全）。

**W5　拿掉 wake 重讀**（Web，S1③＋S9 的伺服器部分）
- 目標：刪 `state-sse.mjs:509-619`、`recompute` L730-808、`dashboard.mjs` 的 `expectWake`／`loadStateSsePayload` 在推送路徑上的使用；指令結果改由 N3 的 cmd frame（或決定的替代方案：PA_RESULT_V2 到了只讀該 commandId 一筆）處理；沒有推送欄位的項目（NPC 對話、倉庫、拍賣／郵件、聊天、補給策略、存檔點、扭蛋、伺服器指令輸出，見規格 §6 第 2 項）保留各自的指令回應處理。
- 檔案：`state-sse.mjs`、`dashboard.mjs`、`command-wakeup.mjs`（若有）、`dashboard/app.js`（指令回應）、測試。
- 依賴：**Native main（#62）＋#63 部署到正式機**；N3 合併部署（或選擇替代方案）；W4。這就是規格 §5 的前置條件。
- 規模：M～L（約 300～500 行，多數是刪除）。
- 驗收：指令送出→畫面 p95 < 1 秒、全程 0 次整份重讀；8 種 action（start／stop_farm、world_map_teleport、use_item、equip、service_shop_buy、service_storage_deposit、allocate_stat_point）；g211-measure 雙向。
- 風險：中高。只要有一項沒推，畫面就會不更新。T0 加上逐 action 清單可以抓到。

**W9　靜態名稱表**（Web，S6）
- 目標：物品名稱表做成網頁靜態資料（位置依 §5-a 決定）；前端改讀 `map-names.json`，拿掉 `app.js:117` 寫死的表；拿掉推送相關路徑上的 `localizedItemName`（12 處中屬於推送／指令回應的部分；登入時一次性的可以保留）。
- 檔案：`dashboard/app.js`（`localizedItemDisplayName` L166-172）、`dashboard.mjs`、新資料檔或產生器、測試。
- 依賴：§5-a 使用者決定；app.js 共檔，要排在 W6／W7 之後或之間依序。
- 規模：M（約 200～300 行；資料檔約 400 KB，不算行數）。
- 驗收：背包、裝備、服務窗名稱正確；首頁載入時間不退化（DoD，要量大小與 gzip 後大小）。
- 風險：低～中；主要是授權問題。

**W10　登入後不讀、移除舊 projection**（Web，S9＋S1⑤⑦）
- 目標：拿掉登入後的 `refresh`／`/api/state`（app.js 約 14 處）；/api/state 只在進場用一次；移除 OpenKore log projection（`dashboard.mjs:5591/5614` 和 6 個呼叫點）、`applyLiveStatusToCharacter`／`pushedControllerStatus` 的 live 覆蓋。
- 檔案：`dashboard/app.js`、`dashboard.mjs`、測試、`scripts/check-no-state-polling.mjs`（把規則改成登入後 0）。
- 依賴：W5、W6。
- 規模：M～L。
- 驗收：進場後 0 次 /api/state（安全網除外）；工具 A 全項；no-state-polling PASS。
- 風險：中；可能有畫面靠 refresh 暗中補值，要靠工具 A 抓。

**N1　Native 觀測**（Native，§6 第 4 項＋§6.1 量測）
- 目標：
  - RESUME 計數器＋限頻 log（每分鐘最多 1 行，含 cid／連線）。
  - hub 計數器（SUB、RESUME、TAKEN、ignored、dropped）定期寫進 map log。
  - frame 加 `mt`（第一次 mark 的 UTC 毫秒）。
  - 可選：full 被截斷的欄位加 `trunc` 標記，給 W6 用。
- 檔案：`persistent_agent_notify_tcp.hpp`、`persistent_agent_notify.hpp`、glue、contract、test-pa-notify.cpp。
- 依賴：無（與 #63 在 glue 有小重疊，#63 先合）。
- 規模：S～M（約 100～200 行）。
- 驗收：單元測試；T0（Web 要能忽略新 envelope 鍵：要先確認 `state-delta.js project()` 對未知鍵的行為）；非正式機。
- 風險：低。

**N4　首包優先**（Native，N=1000 首包 3 秒）
- 目標：每條 node 連線保留 full 的緩衝空間，或另開 full 優先佇列，讓新 SUB 的 full 不會排在背包續傳後面；收到 SUB 後立即 flush（省約 50 ms）。
- 檔案：`persistent_agent_notify.hpp`（flush L845-876、`has_room`）、tcp（L204-209）、test-pa-notify.cpp（加 N=1000 測試）。
- 依賴：N1（同檔）。和 `fix/G8L-285-combat-ring-release` 同檔，依序。
- 規模：M（約 200～400 行）。
- 驗收：N=1000 首包 p95 ≤1 秒（g211-reconnect-stress）；N≤100 不退化。
- 風險：中高（送出排程是核心）。

**N5　指令前 O(N) 迴圈**（Native，前置條件的後半）
- 目標：先加 CMD_TRACE（測試才開），量 wake_rx、poll_start、迴圈三段、accepted；再依數據選方案 C（「本批指令涉及的 cid 先跑 authority 段」，見 bottleneck REPORT §3）。另外可順手做 M1（`persistent_agent.cpp:766-769` OFF 分支）。
- 檔案：`persistent_agent_authority_read.inc`、`persistent_agent.cpp`、`src/common/gi_trace.hpp` 使用點。
- 依賴：N1 之後；與 W 線無檔案依賴。
- 規模：trace S；修正 M。
- 驗收：200 常駐，POST→accepted p95 < 300 ms（門檻由中控定）；T-M2a～d。
- 風險：中高（權威順序，R1～R10）。

**N6　移除 RESUME**（Native，§6 第 4 項）
- 目標：N1 部署後連續 7 天計數為 0，移除 RESUME 分支，改回明確的 `REJECT <cid> <token>`。
- 依賴：N1 部署＋7 天。FACT：Web 自 #219 起已經只送 SUB，所以 7 天的計時不用等 W3，N1 上線就可以開始算。
- 規模：S。風險：低。

### 4.3 與規格 §5 順序的對照

- 規格要求「cmd-wake-latency 排在 S1 之前」。現況：
  - #62 已合併 Native main（6bd533ae），F1 也修了。非正式機 20 次 p50 61 ms（連續）／40 ms（隨機間隔），p95 428／59 ms，0 筆超過 1 秒；HP 12/12（`g211-fixture-wake/GATE5.md`）。
  - #225（Web wake）已合併。
  - **未滿足**：(1) 沒有部署（正式機 map 仍是 7b35c385）；(2) F1 修正後沒有在真環境重量；(3) 200 常駐的 O(N)（p50 2161 ms）沒修；(4) 指令確認／拒絕沒有推送。
- 判斷：**只有 W5（拿掉 wake 重讀）需要這個前置**；W1、W3、W4、W6、W7、W8 都不依賴指令推送，可以先做。W5 排在「Native 部署＋F1 真環境重量通過＋N3（或替代方案）」之後；N5 不擋 W5（INFERENCE：wake 重讀不會讓 Native 更快接到指令，拿掉它不會讓 O(N) 更慢），但 211 結案前要修。

---

## 5. 需要決定的地方

### 5.1 要問使用者（白話）

- **(a) 物品中文名表放哪裡（W9）。** 專案管家 01:14 決定把表「收進 repo」。但 terminal-arpg 是公開 repo，AGENTS 規定授權素材不得放進公開 Git。這張表來自 OpenKore twRO，內容是遊戲官方的物品名稱。三個選擇：
  - A. 放私有素材庫，網頁版本發佈時一起帶上（最安全，流程多一步）；
  - B. 不進 Git，由伺服器啟動時從現有檔案產生一個靜態檔給網頁下載（不用改授權狀態，推薦）；
  - C. 接受放公開 repo（地圖名稱表已經在公開 repo 裡，有先例）。
  - 「公開 repo 是否有授權疑慮」要由使用者判斷。
- **(b) 開著但在背景的分頁，要不要繼續收推送（W8）。** 規格 S8 寫「背景不斷線」；好處是切回來立刻是最新、不會被踢回登入。但原則第 2 條寫「只推給正在看的網頁」，背景分頁會多一點伺服器負擔（一個角色只有一條連線，所以上限是在線分頁數）。請確認「開著但在背景的分頁算正在看」。
- （可選）**(c) 重連時鎖畫面會閃一下。** W1 之後重連約 0.1～0.2 秒，鎖畫面會一閃就消失。要照原則「斷線先鎖」，還是 0.3 秒內接回就不顯示鎖？這是 UI 行為。沒有回覆就照原則「先鎖」。
- （可選）**(d) 接手訊息文字。** 現在寫「已在其他視窗開啟」，規格寫「分頁」。沒有回覆就維持現狀。

### 5.2 中控決定（技術，不問使用者）

| PR | 決定事項 | 建議 |
|---|---|---|
| W1 | 第一次重連是否加 0～100 ms 隨機；dashboard 重啟時「第一次失敗」算不算重連次數 | 加隨機；失敗的立即嘗試不計入重連次數 |
| W3 | READY 用「就緒才開 SSE」還是另外 POST；`resume` 改名為 `takeover` | 就緒才開 SSE（0 成本）；改名並保留不搶語意 |
| W3 | `gone NOT_RESIDENT` 怎麼處理 | Web 當作等待中，Native 不改 |
| W4 | 背壓恢復改用 SNAP 後的時間上限 | 量測後再定，Native SNAP debounce 200 ms |
| W5／N3 | 指令結果：Native 推 cmd frame（N3），還是 Web 收到 PA_RESULT_V2 後只讀該 commandId 一筆 | N3（跟 roBrowser 一樣，伺服器在同一條線回覆，0 次 DB 讀取）；如果 N3 排程太久，先用讀單筆過渡 |
| W6 | full 裡 null 的語意 | N1 加 `trunc` 標記，W6 依標記判斷 |
| 部署 | Native main（#61／#62／#63／N1）一次上還是逐項上 | 依單項部署規則，由中控判斷 exe 內含多個 PR 是否算一項；至少 #63 要有獨立審查 PASS |
| N4／N5 | 是否列入 211 結案條件 | 原則文件已把 N=1000 列為「上線後待辦」；N5 的指令延遲列為「結案前必修」（依 PUSH_PRINCIPLES §八） |
| F2 ring | combat ring 政策（G8L-285） | 另案，不在本計畫內 |

---

## 6. 跟 #216（守門）、#63（mode 推送）的關係與合併順序

### 6.1 #216（Web，fix/G8L-211-server-guard）

- 現況（FACT）：遠端 head `4bb648a7`（70929eae 合併 main 93eb87c35）。最新審查（`rv-216-20261017/REPORT.md`）有 BLOCKER 2、MAJOR 2、MINOR 3；修正輪 fix-r1 進行中，還沒有 STATUS／done。另外，第一輪審查的 MAJOR 修正（sg-fix1）只存在於 C: 工作樹，沒有進 4bb648a（INFERENCE：這是第二輪又被抓到的原因）。
- 內容：
  - 每個寫入先用 SSE token 判斷分頁所有權（409 `state_session_taken`）。
  - 指令要帶 commandId（422），同一 ID 只執行一次。
  - 每角色每秒最多 10 次寫入（429）。
  - 拒絕 client 自帶路徑。
- 跟重寫的關係：
  - **共檔**：`state-sse.mjs`（canWrite）、`state-sse-helpers.mjs`、`dashboard.mjs`、`app.js`（api()、409 處理）。這幾個正是 W3／W4／W7／W8 要改的檔案。
  - **共語意**：寫入權限綁在 SSE token 和接手狀態上。W3 改接手語意（takeover 旗標）、W7 新增 resync 路由，都要在 #216 的規則下成立。
  - **擋第三關**：M2，#216 會擋 g211-measure 這類 headless 工具。合併後所有重寫 PR 的第三關都跑不了。
  - **B1**：服務窗模組自己 fetch，沒帶 token，單分頁玩家也會被 409。這是會直接傷玩家的回歸。
  - **m3**：409 一律觸發接手畫面，會讓 S7 誤踢。
- 建議順序：
  1. W1 可以在 #216 之前或同時合併（檔案不重疊）。
  2. #216 合併條件除了重審 PASS，**再加「measure-active 在非正式機對 #216 能跑通」**，並先把 sg-fix1 的修正帶進來。
  3. #216 合併、部署後，才開始 W8、W3 等會改 state-sse／app.js 的 PR，並以 #216 之後的 main 為基底。
  4. 如果 #216 卡很久：中控可以決定讓 W8 先行（只動 app.js 的 visibility 區段），之後由 #216 整合；W3 以後不建議搶在 #216 前面，否則 #216 要再整合一次。

### 6.2 #63（Native，fix/G8L-211-service-mode-push，C-3）

- 現況（FACT）：head `5c87ca74`，已整合 Native main 6bd533ae（含 #62），解掉 1 個 glue 衝突，7 組測試 PASS、0 失敗，已推送。獨立審查 `rv-native-63-20261017` 只有 prompt，還沒有報告。未合併、未部署。
- 內容：不加新 bit。`f.mode` 本來就在 PHASE；#63 讓「只有 mode 變」也會推，並在服務開始、失敗和 4 個完成點呼叫 `notify_phase`。
- 跟重寫的關係：
  - Web 的 `dashboard-push-read-model.mjs:11,70` 已把 `f.mode` 對應到 `agentMode`。INFERENCE：伺服器讀模型不用改。
  - **UNKNOWN**：前端 SSE 路徑（`state-delta.js project()`）有沒有把 mode 對應到畫面；世界樹「等待伺服器確認」是靠 mode、phase 還是 result wake 解除。W6 的欄位表要把 mode 列進去，並確認這點。
  - 它是 W5 的前置之一：mode 必須有推，W5 拿掉 wake 重讀後服務窗才不會卡住。
- 建議順序：#63 獨立審查 PASS → 合併 Native main → 跟 N1 一起（或依中控判斷逐項）部署 Native → 部署後用工具 A 的世界樹服務項驗收 C-3。#63 不擋 W1／W3／W4／W6／W8。

### 6.3 建議的整體合併順序

1. W1（Web，立即做、單獨上線，用 check-connection 驗證 C-7）。同時並行：T0、N1、#63 審查、#216 fix-r1。
2. #63 合併 → N1 合併 → Native 部署（main＋#63＋N1；先通過真 Native 重連與 g211-measure）。部署後開始 RESUME 的 7 天計時；F1 在真環境重量。
3. #216 合併、部署（條件見 6.1）。
4. W8 → W3 → (W4 ∥ W6) → W7。
5. N3 → Native 部署 → W5。
6. W9（等 §5-a）→ W10。
7. Native 線同時進行 N4、N5；N6 在 7 天到期後。

每一步上線前三關：審查 PASS、真 Native 重連、g211-measure 雙向。部署一次一項，Native 先、Web 後。

---

## 7. UNKNOWN 清單

- main 93eb87c35 與工作樹 135a14bed 的內容是否完全相同（git diff 沒跑到；INFERENCE：相同）。
- Native main 6bd533ae 與 #63 工作樹在 #63 以外是否有差異（沒有 git；cmd-wake 工作樹已被移除）。
- 第一次進場（載入頁面到畫面就緒）的耗時：沒有量測。
- SSE 抵達→relay 發起 TCP 的 80 ms 由什麼組成。
- 前端 `project()` 對未知 envelope 鍵（`mt`、`trunc`）和 `mode` 的處理。
- `markTaken` 是否在舊持有者已斷線時也會標記 token（影響 W3 的「不搶」設計）。
- 正式機目前 Web 部署版本：01:09 交接寫 71fe7e64；之後是否部署 #221／#222／#225／#227／#230，本次沒有確認。
- 世界樹「等待伺服器確認」的解除條件。

## 8. 必要欄位

LAST_GOOD = 首次連線伺服器段 52／123 ms（正式機 00:58 同檔）；隔離環境 SUB→Native full p50 58 ms。
CURRENT = 正式機重連首包 1237／1525 ms；Web main 93eb87c35、Native main 6bd533ae。
FIRST_BROKEN_TRANSITION = 前端 onerror → `createResubscriber` 第一次重連前等 1000～1500 ms（`state-delta.js:390-402`）。
ROOT_CAUSE = 重連退避的第一次也套用 1 秒基數（FACT：程式碼與時間戳吻合）。
MINIMAL_FIX = PR W1（只改 `state-delta.js`、`service-push.mjs`）。
FILES_CHANGED = 0（產品）；只新增本目錄 PLAN.md、done.txt。
TESTS = NOT RUN（唯讀規劃）。
LIVE_ACCEPTANCE = NOT RUN。
GIT_CHECKPOINT = NONE（禁止 git 寫入）。
PRODUCTION_TOUCHED = NO。
READY / DONE = READY_PLAN_FOR_PC；PRODUCT_DONE = NO。
