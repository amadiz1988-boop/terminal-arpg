# roBrowser 連線與資料同步研究，以及 terminal-arpg 的最佳解（唯讀研究）

（研究員：Claude Code 子代理 claude-opus-5-5，2026-10-17。研究員無法寫檔，由中控照其回覆原文存檔，僅略去重複的回覆前言。原始碼 clone 於本資料夾 src/，Native 副本於 clif.cpp.txt、socket.cpp.txt、status.cpp.txt、native/。）

## 白話摘要
1. roBrowser 本身只是「一個玩家的畫面」；真正撐住大量玩家的是後面的 rAthena 伺服器：狀態一變就在變的那一行程式直接送出、只送給看得到的人、沒有連線就連打包都不做、每個連線有固定上限的送出緩衝，滿了就只踢那一個人。
2. 我們的 Native（rAthena 改的）已經做到大部分，而且每次送出的工作量有固定上限；沒人看時 0 筆資料（壓測實測）。
3. 真正的問題在 Node 轉接層和網頁：轉接層會自己存資料、自己拼全量，指令完成後還要重讀整份資料。roBrowser 的轉接器（wsProxy）只負責搬位元組。
4. 保留 SSE，不改 WebSocket（SSE＋POST 剛好合用；改 WS 要重寫 #216 守門與所有測試工具，沒有量得到的好處）。
5. 保留 Node 轉接層，但變成「只搬資料、只管登入與分頁接手、每個瀏覽器的背壓、量測」的薄層；Native frame 開頭固定，可不解析原樣轉送，欄位翻譯移到前端。
6. 指令結果應跟 RO 的 ZC_*_ACK 一樣在同一條推送線回結果：Native 在指令狀態寫入匯流點 result_changed_command 送 t:"command"（先 expedite 欄位、再送結果）；網頁已預留接收格式；就不用重讀整份資料。
7. 正式機服務入口卡在這裡（另一份報告已證實 BROKEN）。
8. 重連＝重新進場；第一次立即（0～250 ms 隨機），之後退避；dashboard 關機前送 bye 帶分散的 retryMs；Native 重啟時瀏覽器不斷線，由 relay 重送 SUB；gone NOT_RESIDENT 當等待中。
9. 背景分頁：連線照開、資料照收、不重畫（需使用者確認是否算「正在看」）。
10. 今天先做：① 服務入口（Web 過渡版 W2＋Native 正式版 N3）；② W1；③ 定稿 t:"command" 格式與 N1 觀測同一次部署。

## 0. 依據與限制
- roBrowserLegacy @ 9f3281c0（GPL v3）、vthibault/roBrowser @ e4b5b53a、roBrowserLegacy-wsProxy @ b7c5d2b1（GPL v2）、herenow/wsProxy @ d5fba981。只讀、未執行；只學設計，不複製程式碼。
- Native fork origin/main = b6087199（#63 已合併；PLAN.md 寫 6bd533ae 已過時）。
- Web：E:/codex-task-data/g211-c1/wt ops/ro-stack 行號等於 origin/main 93eb87c35。
- 標記：FACT／INFERENCE／UNKNOWN。

## 1. roBrowser 的連線與同步
- 傳輸：WebSocket binary；proxy 一對一 WS⇄TCP，不解析、不快取、無背壓、無身分驗證（身分靠 rAthena AuthCode）。RBL src/Network/SocketHelpers/WebSocket.js:16-58；WSP src/proxy.js:10-73。
- 生命週期：login→char→map 每段開新連線；進 map 前先載完靜態資料；ZC_ACCEPT_ENTER→載圖→掛 UI→送 CZ_NOTIFY_ACTORINIT，伺服器此時才送全量（MapEngine.js:555-772，ACTORINIT L751）；換 map-server 重跑 init；**沒有自動重連**，斷線彈訊息回登入（NetworkManager.js:580-602、644）。
- 封包：送出不等回應、無 request id；每 id 一個結構、hookPacket 一個 handler；256KB 起的環形緩衝；PacketLength 表切包；長度表與 handler 分開，未知封包記 log 跳過不斷線；log 走預配置環形佇列＋requestIdleCallback（NetworkManager.js:58-574；PacketLength.js:71-108）。
- 伺服器送什麼：單欄位封包（ZC_PAR_CHANGE 帶 type,value 絕對值）；固定結構，協定裡沒有「缺欄位」；全量就是 ACTORINIT 後一串普通封包，同一批 handler。
- 心跳：client 10 秒 ping，沒回只 warn；rAthena stall_time 60 秒沒資料才斷（socket.cpp:237、1077-1084）。
- 背景分頁：不處理，rAF 自然停，WS 照收。
- 指令↔回應：用領域鍵（statusID、背包 index）對應，回應本身帶結果值，client 不重讀、不自動重送（clif.cpp:4298-4335、4475-4500）。

## 2. rAthena 怎麼推
- clif_send 打包一次、依目標 memcpy；AREA 只找附近格子；fd=0（autotrade、我們的常駐 agent）跳過，有些連打包都省（clif.cpp:394-700、4475-4483）。
- WFIFOSET 只入緩衝，主迴圈每輪送；每 client WFIFO 上限 1MB，超過只踢那一個（socket.cpp:265、883-948、917-930）。
- status_calc 先存舊值、重算後逐欄比對，有變才送（status.cpp:6579-6714）。
- LoadEndAck：資料沒好就延後、好了自動補；首次登入全送、換圖只補（clif.cpp:10756-11192）。
- 成本 ≈ Σ(事件數 × 附近人數)，推送不讀 DB。
- 我們 Native 已有：沒人看不打包、只送變的欄位、未常駐回 gone 後自動 full、每輪固定額度（更嚴格）。缺：指令結果 frame（N3）。不同且有風險：Native→relay 一條多工 TCP，溢位踢整個 node（tcp.hpp:24、109、192-199）。

## 3. 為什麼不用輪詢也撐得住
狀態只有一個主人（記憶體）；改值處即送出處；收件者是算出來的、沒連線就跳過；送出非阻塞、批次、有上限；全量只在 client 說好了之後；client 對看不懂的寬容；重連只有一條路。

## 4. 對照我們現況（✅有 ⚠️部分 ❌缺 ➖不適用）
1 轉接層不懂內容 ❌（W4：relay mirror/mergeFields、mirror 拼 full、位置另拼、push-read-model 雙來源）
2 推送時不讀 DB ❌（W5：state-sse.mjs:509-619 wake 重讀）
3 指令回應帶結果、同一條線回 ❌ 關鍵（Native 無 t:"command"；relay 已預留 pa-notify-relay.mjs:419-424；前端 bus state-delta.js:523-570；服務入口等 90 秒）
4 重連＝重新進場 ⚠️（W1／W3）
5 畫面就緒才要全量 ❌（W3）
6 延後、就緒後自動補 ⚠️（service-push.mjs:40 把 gone 當斷線）
7 一欄一個 handler ⚠️（W6）
8 全量與增量共用 handler ✅
9 未知只記錄 ⚠️（W7）
10 斷線只認 onclose ⚠️（W7／W8）
11 心跳只看活著 ⚠️（W7）
12 背景照開 ❌ 方向相反（W8）
13 重複登入新接手舊通知 ✅
14 靜態資料在 client ❌（W9）
15 沒人連線不打包 ✅
16 慢 client 固定上限 ⚠️（瀏覽器端 ✅；Native↔relay 溢位踢整個 node ⚠️）
17 log 不擋熱路徑 ⚠️
18 主動離開有上限 ✅
19–21 3D／加密、玩家在線＝角色在線、無自動重連 ➖

## 5. 最佳解
### 5.1 架構
Native（狀態唯一來源）：mark 欄位、100ms 一輪固定額度；首包與指令結果同輪立即送（N4）；指令狀態寫入點送 t:"command" 給 owner（N3）
→ 一條 loopback TCP 多工 → Node relay 薄層：驗 token 與分頁接手（#216）、依 cid 轉送不存狀態不拼 full 不讀 DB、每瀏覽器背壓（塞住停推、drain 後送 SNAP）、量測
→ SSE 每頁一條 → 瀏覽器：畫面就緒才開 SSE（＝ACTORINIT）、一欄一 handler、只有 full 能清欄位、背景照收不重畫、指令 POST 一次用 commandId 等 t:"command"。

### 5.2 保留 SSE（不改 WebSocket）
資料方向幾乎全是伺服器→網頁；HTTP 語意已有 409/422/429、冪等、#216；改 WS 成本高、無量到好處（mirror→SSE 0.7ms、寫出→client 0.4ms）。重評條件：要每秒多次即時操控，或量到 POST 來回吃掉 1 秒預算大半。注意 HTTP/1.1 6 連線上限（主頁＋服務頁各一條 SSE）；關機前送 bye。

### 5.3 保留 Node relay，改薄層
選 B：Native 永遠一條 TCP；Native 重啟時瀏覽器不斷線；登入、接手、背壓集中。轉送不解析：Native frame 開頭固定 {"v":1,"t":"<type>","cid":<n>,…}（hpp:1185-1188、1388），relay 只切 t 與 cid 原樣寫 SSE；欄位翻譯移前端 project()；用 T0 保護。

### 5.4 進場同步序列
登入讀一次（/api/state?view=entry）→ 畫面就緒 → 開 SSE（token, takeover=0|1）→ relay 驗證 → SUB → 常駐則 full、未常駐則 gone NOT_RESIDENT（等待中，常駐後自動 full）→ 套用 full 解鎖 → 之後只收 delta/command/combat。等待只看前端 30 秒；不再 degraded。full 超過 1200 bytes 被換 null 的欄位：Native 加 trunc:[欄位]（建議必做），前端保留舊值。

### 5.5 指令結果推送
1. Native N3 送：
   {"v":1,"t":"command","cid":150001,"epoch":"…","ts":…,"mt":…,"command":{"commandId":"…","charId":150001,"action":"service_enter","status":"CONFIRMED","reasonCode":null,"revision":…,"receipt":{…}}}
   對齊 relay 檢查（command 是物件、command.charId===cid、commandId 字串）與前端 bus。送出點：result_changed_command／notify_result_changed（persistent_agent_result_wake.inc；呼叫點 persistent_agent_state.cpp:1510、1612、1664、1846、2649），COMMIT 後、與 PA_RESULT 同點；沒 owner 不打包；先 expedite（persistent_agent.cpp:13761-13763）再送結果；不帶 seq；char-server 寫的指令（char.cpp:537）保留 V2 wake＋Web 只讀那一筆。
2. 服務內容：receipt 帶 ≤4KB；大清單在 CONFIRMED 後由服務窗讀一次（玩家明確動作觸發，非輪詢）。
3. 服務入口 snapshot／controller：改由已推進來的 map/x/y 與 mode 取，不需伺服器另組。
4. Web 過渡版（W2）：收到 PA_RESULT（V1/V2）時只讀「在途 commandId」那幾列，送 command 事件；N3 上線後刪除。
成本：現況每指令讀整份 state；過渡版 1 列；N3 後 0。與指令數成正比、與人數無關。風險：漏寫入點→畫面卡；用唯一匯流點＋T0 八種 action 保護。

### 5.6 重連
單瀏覽器閃斷：第一次立即＋0～250ms 隨機，之後 1s×2^n 全隨機，30 秒期限內。Native 重啟：瀏覽器不斷線、relay 重送 SUB、Native 用額度送 full。dashboard 重啟：關機前 bye 帶 0～3 秒分散 retryMs；忙時 503＋Retry-After。分頁接手：舊分頁不重連。N=1000：Native 首包 p95 3.0～3.2 秒（N=100 為 95ms），根因 full 與背包續傳共用 node 佇列（tcp.hpp:201-209）→ N4；1000 個 SSE 同時驗證各 80ms 的 CPU/DB 組成 UNKNOWN，要先量。

### 5.7 背壓
Native→relay：先量 relay event loop 延遲與 overflow_drops（tcp.hpp:186），有溢位才做 N7（接近上限停寫 delta、標 need_full，取代踢 node）。relay→瀏覽器：W4 後 drain 改送 SNAP cid（debounce 200ms）。relay event loop：dashboard.mjs 12099 行，量到常超 100ms 才拆 worker／獨立程序。

### 5.8 背景分頁
照常連線收資料、不重畫，回前景畫一次；看門狗用時間戳；手機被砍連線時回前景重新進場一次。r7 實測有訂閱但無變化 → 0 frames。需使用者確認（PLAN §5-b）。

### 5.9 靜態資料
推送只帶 id；物品名表採 B 案（不進 Git，啟動時從營運機 items.txt 產生帶 hash 靜態檔，同 roBrowser 由營運者提供 Remote Client），由使用者決定；靜態表平行載入不擋 SSE；地圖名用 map-names.json。

### 5.10 觀測
Native：SUB/RESUME/TAKEN/ignored/overflow/heartbeat 計數寫 log、mt、trunc。relay：各段延遲、event loop 延遲、驗證 CPU 與 DB 拆分、congested。瀏覽器：mt→套用端到端、最近 64 筆 frame 環形紀錄出錯才上傳。驗收：g211-measure 改用 mt；check-connection。

### 5.11 成本表
沒變化時 Native 送出：0／0／0（r7）。重連首包：W1 後約 0.1～0.2s（現 1.24～1.53s）／95ms p95／3.0～3.2s→N4 後目標 ≤1s。穩態：每輪 256 個 delta（2560/秒），1000 個都移動時位置延遲最大 600ms。指令 DB 讀取：整份→1 列→0。Native TCP：恆 1 條。

### 5.12 風險
relay 卡住→整個 node 被踢（先量）；N3 漏寫入點；不解析轉送後前端直接面對 Native 格式（T0）；背景照收與原則第 2 條字面衝突（使用者確認）；物品名表授權（使用者決定）。

## 6. 對 PLAN 13 個 PR 的修正
- 事實更新：Native main 已 b6087199，#63 已合併待部署。
- 新增：W2 指令結果過渡版（Web；跟 #216 共檔要排序）；N3 提前、格式定稿（與 N1 同次部署）；N7（選做，看 N1 數字）。
- 調整：W1 隨機 0～250ms、加關機前 bye、加 SSE 驗證段計時；N1 trunc 改必做、overflow/heartbeat drops 定期 log；W4 目標改不解析轉送、drain 送 SNAP、量 event loop；W7 刪掉 /api/state-stream/resync（gap 只記安全網、不重連）；W8 照 §5.8（需確認）；W9 採 B 案；W5 依賴改為 N3 部署（或 W2 穩定）。
- 刪除：PLAN「W5 與 N3 二選一」→ 兩個都做（W2 過渡、N3 正式）。
- 順序：今天：服務入口 W2 ∥ W1 ∥ N1＋N3 定稿實作 ∥ T0。接著：Native 部署（#63＋N1＋N3）→ RESUME 7 天計時；#216 合併 → W8 → W3 →（W4 ∥ W6）→ W7；N3 部署後 → W5 → 刪 W2；W9（使用者決定後）→ W10。Native：N4 → N5 → N7（看數字）→ N6（7 天後）。

## 7. UNKNOWN
SSE 驗證段 80ms 組成；relay event loop 延遲與正式機 overflow_drops；正式機 PA_RESULT V1/V2；獨立服務頁與主畫面是否互觸 TAKEN；手機背景多久砍連線；roBrowser handler 例外實際行為；fork 的 clif/socket 與官方是否一致。

## 8. 證據檔
src/{roBrowserLegacy, roBrowser, roBrowserLegacy-wsProxy, wsProxy}；clif.cpp.txt、socket.cpp.txt、status.cpp.txt、native/*.txt；docs/control/G211_ROBROWSER_{REPORT,SPEC}.md、G211_PUSH_PRINCIPLES.md；g211-robrowser-plan-20261017/PLAN.md；g211-reconnect-stress/{REPORT.md, REPORT-r7-gating.md, compare.md}；g211-native-bottleneck-opus-20261017/REPORT.md；g211-issues/ISSUES.md。研究結束後可刪 src/ 只留報告（AGENTS 磁碟規則第 6 條）。
