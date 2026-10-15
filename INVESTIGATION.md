# G8L-259 首頁首次載入調查

時間：2026-10-15，台灣時間。來源基線：Web origin/main b0c1fc96。正式站只有匿名一般 GET，未部署或重啟。

## 範圍與基線

已讀 run/DECISIONS.md、Linear G8L-259、control-log 44fdc865、6b0d03a9。14:37 管家瀏覽器紀錄為 DOMContentLoaded 4.11 秒、load 7.75 秒、155 個資源；早先首次載入超過 20 秒。該次瀏覽器 waterfall 未隨卡片提供。

## 靜態路徑

- `ops/ro-stack/dashboard.mjs:handleDashboardRequest` 經 Discord/Google route handler 後，非 `/api/` 請求直接交 `serveFile`，先於玩家帳號解析。原生 `node:http.createServer`，無應用層靜態請求併發上限設定。
- `/ro/` 使用 publicRoot，其餘使用 dashboard webRoot，另保留 productionItemDropFile 對照；safeTarget 保護路徑，Admin 原有身分邊界先判定。
- `serveFile` 每次使用 `node:fs/promises.readFile`，屬非同步 I/O。普通靜態分支沒有 ETag、條件 304 或壓縮；`/ro/` 非 maps 預設 public max-age=3600，UI themes 86400，其餘 no-store。MP4 和服務媒體使用既有獨立 handler。
- 同檔 readFileSync 雜湊位於啟動時的 webExperienceFileHashes，未見位於每次靜態 GET。背景 reconciliation timers 與 handler 共用 event loop；沒有本次正式 event-loop 或 CPU trace，無法確認背景工作造成阻塞。

## 正式 GET

`curl.exe -q -sS --request GET --max-time 15 -H 'Accept-Encoding: gzip' -o NUL -D - -w ...`。工具 `scripts/measure-first-load.mjs` 固定六個路徑，最多三個同時請求、最多三輪，輸出只留計時與選定標頭。未用 cache-busting、未繞 Cloudflare、未取內網正式路徑。

| 資源 | 順序三輪 total 中位數 秒 | TTFB 中位數 秒 | 三併發一輪 total 秒 | 正式回應 |
| --- | ---: | ---: | ---: | --- |
| / | 0.875 | 0.750 | 1.285 | no-store、DYNAMIC、gzip |
| game-background.js?v=glass-v1 | 0.857 | 0.832 | 1.203 | no-store、BYPASS、gzip |
| mobile-nav.js?v=g108-v4 | 0.844 | 0.840 | 1.220 | no-store、BYPASS、gzip |
| 07-wide-poring-2-patch.png | 0.580 | 0.576 | 0.683 | public max-age=14400、HIT |
| 07-wide-poring-2.png | 0.576 | 0.575 | 0.773 | public max-age=14400、HIT |
| 07-wide-poring-1-patch.png | 0.593 | 0.591 | 0.698 | public max-age=14400、HIT |

另取 app.js：TTFB 1.000 秒、total 1.405 秒、gzip 122655 bytes、no-store、BYPASS。未帶 Accept-Encoding 的首頁回傳 77321 bytes，total 0.898 秒；此與 gzip 採樣條件不同，不作修前修後對照。

原始 JSON 位於 run/public-sequential.json、run/public-concurrent.json。樣本數小，p95、p99 均不作穩定分位估計。curl 版本 7.83.1 沒有 HTTP/2 支援，本次協商 HTTP/1.1，每個獨立 curl 新連一條連線；三併發只證明測試客戶端最多三條。正式瀏覽器協定、連線數、排隊時間與 Cloudflare 到 origin 的協定均為【資料不足，無法確認】。本次無 3.6 秒單檔重現，不能認定排隊為完整根因。

## 背景載入

`dashboard/app.js:setRandomLoginBackground` 從十個名稱選一個 CSS class，並未預抓全部十組。`game-background.js` 只在遊戲可見時 apply，設定面板可見才建立 lazy thumbnails。

`login-ambient.js:sync` 在初始化時立即 `preload()`，針對選中場景與直橫版發出背景及每隻 poring 的原圖、patch 圖；`start()` 隨即繪圖。這會把非互動必要的裝飾圖片加入首次 load 前的下載集合。07-wide 在此來源有兩隻 poring，即四張裝飾 PNG；各場景數目不同。主背景由既有 CSS 載入。

## 最小修正決定

NAVIGATION，玩家可見，無 OpenKore 依賴，NOW_FIXABLE。把玩家 JS/CSS/MJS 設成 public max-age=300 並附內容雜湊 ETag；過期後可 304，五分鐘內一般再訪可直接復用。HTML、Admin、maps、圖片與特殊媒體維持原策略。版本 query 已存在，但非內容雜湊，故採五分鐘並保留部署後最多五分鐘舊版復用的限制。

裝飾動畫及其預抓在 load 事件後啟動，主背景不變；不另加 idle 排程、重試、快取服務或 CDN 規則。正式站 gzip 已存在，這次不新增壓縮。CSP beacon 保持原政策，本卡不調整分析服務權限。

驗證從實際 serveFile 函式及 login-ambient 腳本的隔離元件起點進行，不啟動 Dashboard、DB 或第二套遊戲 runtime，不使用測試加速。修前測試先重現 no-store、無 ETag 與 load 前裝飾下載，再修正重播。量測可證明本機條件請求與下載時機，正式瀏覽器的完整首次載入需部署後由中控驗收。

本機同一個 Node 程序依序量測基線與候選實際 serveFile，僅使用 ephemeral loopback 靜態 fixture，讀取同一份 game-background.js，每組 30 次條件 GET：

| 元件量測 | 修前 | 修後 |
| --- | ---: | ---: |
| 條件 GET p50 毫秒 | 0.965 | 0.644 |
| p95 毫秒 | 2.186 | 1.022 |
| p99 / max 毫秒 | 2.954 | 1.643 |
| 每次狀態 / body bytes | 200 / 4034 | 304 / 0 |
| 07-wide load 前裝飾 PNG 數 | 4 | 0 |

量測輸出 run/local-test.txt。第一筆 GET 為 18.394 / 4.721 毫秒且兩者 body 均 4034 bytes；依序執行含 Node/HTTP 初始成本差異，不能把這一筆差值視為冷載入改善。候選未取消第一次 JS 下載，也未減少整頁最終資源總數。元件的 load gating 測試只證明下載延後，未證明正式頁面 load 降低幾秒。五分鐘快取命中由真瀏覽器依快取語意處理，本輪未以假瀏覽器快取代替量測。

尚未量測：候選正式站 DOMContentLoaded、load、FCP/LCP、long task/掉幀、登入後主要 API p50/p95、冷瀏覽器 waterfall、正式 event-loop 延遲、origin I/O 延遲。原始完整慢載入根因仍 OPEN。
