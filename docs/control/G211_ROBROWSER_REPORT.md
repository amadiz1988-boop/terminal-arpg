# roBrowser 連線與資料更新機制拆解（給 G8L-211 參考）
研究時間：2026-10-17 01:00（台北）。版本：MrAntares/roBrowserLegacy @ 9f3281c0（活躍）；vthibault/roBrowser @ e4b5b53a（2016 後停更）。只研究，未改任何專案程式碼、未派工。
證據連結前綴：https://github.com/MrAntares/roBrowserLegacy/blob/9f3281c02fee66f8be949b7e58429dc49775a7be

## 1. 連線架構
- 瀏覽器開 WebSocket 連到 wsproxy，網址格式 `proxy/host:port`，二進位 arraybuffer：`src/Network/SocketHelpers/WebSocket.js` L16-58。
- wsproxy 是純「WebSocket ⇄ TCP」位元組管線，不解析封包、不補資料、不快取：`wsproxy.js` L40-80（`ws.on('message')→tcp.write`、`tcp.on('data')→ws.send`，setNoDelay）。
- 三段切換＝關掉舊 socket、開新 socket：LoginEngine `Network.connect`（`src/Engine/LoginEngine.js` L243）→ CharEngine（`src/Engine/CharEngine.js` L81）→ MapEngine.init（`src/Engine/MapEngine.js` L155-235，送 CZ_ENTER/ENTER2 帶 AID/GID/AuthCode）。換 map-server 時收 ZC_NPCACK_SERVERMOVE 直接重跑 MapEngine.init（L777-780）。
- 新 socket 連上後會清 ring buffer、清舊 ping、關掉其他舊 socket（`src/Network/NetworkManager.js` L221-247、L636-650）。

## 2. 封包收送與派發
- 每個封包 id 對應一個結構（Struct），`registerPacket`（NetworkManager.js L300-310）；各模組用 `hookPacket(PACKET.ZC.X, handler)` 註冊一個 handler（L317-327）。
- 接收：資料進 ring buffer，按 PacketLength 表取長度（負值＝變長，讀第 3-4 byte），不夠就等下一段，夠了切一包、new Struct 解析、呼叫 callback（L474-545）。未註冊封包只記錄並跳過（L126）。
- 推送更新畫面：伺服器每次只送「一個欄位變了」的小封包。例如 ZC_PAR_CHANGE / LONGPAR_CHANGE 只帶 (type, value)，handler 依 type switch 只改那一個值（`src/Engine/MapEngine/Main.js` L202-232、hook 在 L1005-1014）；移動 ZC_NOTIFY_PLAYERMOVE；周圍角色出現/消失 NOTIFY_STANDENTRY*/NOTIFY_VANISH（`src/Engine/MapEngine/Entity.js` L2876-2907）；背包 NORMAL_ITEMLIST*（`src/Engine/MapEngine/Item.js` L714-719）。
- 重點：**封包格式是固定結構**，每種封包本身就定義了「它帶哪些欄位」，handler 只動自己那一欄，其他值保留在 Session/Entity 物件上——「沒帶的欄位」這件事在協定層根本不存在。

## 3. 進場與換圖
- 進 map：CZ_ENTER → ZC_ACCEPT_ENTER（座標等）→ 前端重設 session 狀態（`MapEngine.js` L555-600）→ 載入地圖完成後才送 **CZ_NOTIFY_ACTORINIT**（L751），rAthena 收到才開始送全量：屬性、背包、技能、周圍實體等。
- 同 server 換圖：ZC_NPCACK_MAPMOVE（L625 起），載完地圖再送 ACTORINIT，再拿一次全量。之後一律差異封包。
- 沒有任何定時抓資料；全 Engine/Network 唯一的 setInterval 是 10 秒 ping（NetworkManager.js L644）。

## 4. 斷線、心跳、重連
- 心跳：setPing 每 10 秒送 CZ_REQUEST_TIME(2)（可加 HBT），伺服器回 ZC_NOTIFY_TIME 用來校時；上一次沒回只 console.warn，不斷線（MapEngine.js L203-232、L465-470）。伺服器主動 ZC_PING_LIVE → 回 CZ_PING_LIVE（L472-476）。
- 斷線偵測只靠 WebSocket onclose（WebSocket.js L52-58 → NetworkManager onClose L580-600）：顯示「Disconnected from Server」或交給當前 Engine 的 onDisconnect（登入階段回登入窗：LoginEngine.js L154-165）。
- **沒有自動重連、沒有 RESUME**。斷了就回登入，重走 login→char→map，每次都是一次乾淨的全量進場。

## 5. 對照我們（docs/control/G211_PUSH_PRINCIPLES.md）
值得學：
1. 轉接層「不懂內容」：wsproxy 只搬位元組。我們的 dashboard.mjs 有投影/合併（今晚首包被蓋空值就出在這層），應盡量變成透明轉接，狀態只由 Native 決定。
2. 「客戶端準備好才要全量」：ACTORINIT 模式＝前端畫面就緒後明確送一個「我要全量」，伺服器才送；比 1.5 秒等待/degraded 判斷可靠。
3. 每種推送固定欄位 + handler 只改自己那欄、其他保留。對應我們「部分推送缺欄位要保留舊值」，應寫成協定規則而非逐處防呆。
4. 未知/多餘封包只記錄跳過，不當斷線（對應單筆推送出錯不觸發重連）。
5. 心跳只量延遲、漏一次只警告，斷線只認傳輸層真正關閉。
6. 測試要對真伺服器：roBrowser 只有一種協定（rAthena 本身），沒有「假 hub」分歧問題。
我們已經做對的：只推有變欄位、換圖送全量、不輪詢、登入/重連讀一次 DB 不算輪詢、真的斷線才鎖畫面、抓漏只記錄。
不適合我們的：3D 渲染、地圖/精靈資源載入、PacketCrypt 封包加密、龐大的 PACKETVER 版本表、用 binary 封包直接給瀏覽器（我們文字面板用 JSON/SSE 即可）、「斷線直接彈錯誤框」（我們有 30 秒等待更友善）。
今晚三個事故 roBrowser 怎麼避開：
- RESUME 不被認：它根本沒有 RESUME，重連＝重新 ENTER，走跟首次完全同一條路徑，不存在第二條沒測過的協定。
- 首包缺欄位：全量由伺服器在 ACTORINIT 後直接送，轉接層不碰內容，沒有中間層蓋值的機會。
- 部分推送缺欄位拋錯：固定結構封包，每包只更新它定義的欄位，狀態物件保留其他值。
（註：roBrowser 是單人單連線；我們「只推給正在看的人」、多分頁/背景頁這種需求它沒處理，要自己設計。）

## 6. 授權
兩個 repo 都是 **GNU GPL v3**（`LICENSE`）。直接複製其程式碼進我們的網頁，整個衍生作品發布時就須以 GPLv3 開源，且網頁 JS 送到玩家瀏覽器即屬「散布」。建議：只參考設計、自己重寫，不複製程式碼（與先前「參考思路不照抄」方向一致）。
