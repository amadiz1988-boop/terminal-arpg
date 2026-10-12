# A2 海姆達爾最終來源整合交接

日期：2026-09-27。Workline：RAINBOW_BRIDGE_HEIMDALL_FINAL_SOURCE_INTEGRATION_V1。
本報告為 source candidate／isolated Browser 驗收。正式玩家與 Production 未測、未部署。

## 接受來源與結果

- A2 base：34293a84a24f027c1a04fe443a37328501ffdae9。
- 私有素材 checkpoint：a0937d618522d673395eb2ce761054d20f59f02f，已唯讀確認 HEAD、乾淨狀態與兩個 binary SHA256。
- 私有 handoff.md 內仍記載較早的 b9cbee2a150fa90b0e316afb65b1fd450b334a0f；本次以使用者指定且實際存在的 a0937d6 與該提交 manifest 為準，兩者部署映射無歧義。未修改私有資料庫。
- ARRIVAL_DURING_VIDEO_POLICY = A：權威先抵達時保留當前影片，影片完成才返回。依接受基線 presentation test 的 arrival-first 行為沿用。
- 媒體只有呈現權責。原城鎮／掛機／儲存 API、費用、座標、Farm resume 與權威輪詢條件均保留。

## 最小修改

1. 新增 heimdall-media.mjs，集中兩個 manifest asset ID、雜湊 URL 及媒體生命週期。
2. 預載狀態為 NOT_REQUESTED／LOADING／READY／FAILED。保留單一 video 與 preload promise；換頁籤、再次開啟不重設 src 或重複 load。
3. Player UI 顯示後約 2500ms 背景預載，屆時確認 UI 仍可見。Save-Data、slow-2g／2g／3g 延後至開彩虹橋；開確認窗設 high 優先提示。fetchpriority 是瀏覽器提示，不宣稱能強制網路排程。
4. 確認手勢只做隱藏、靜音 play/pause 準備。直到既有 HTTP 接受路徑呼叫 preflightAccepted 才顯示及播放影片。
5. ACCEPT 後最多容忍 800ms 等待 READY；未就緒走黑幕。預載 timeout 12000ms；播放停滯或 play promise 不結束也以 12000ms watchdog 進黑幕。所有媒體錯誤只影響呈現，不呼叫 gameplay fail。
6. 影片播完、404、decode error、play rejection 或 timeout 都進黑幕與「正在前往{目的地名稱}」。不重播；晚到的 canplay 不補播。
7. 只有既有 waitForWorldMapAuthority 的 predicate 通過才送 authoritativeArrival，使用該回應的 currentMap 及同回應地圖名稱。已抵達提示保留原有 3 秒上限。
8. 桌機與手機影片 object-fit: contain。手機 fixed 全螢幕，body scroll lock、touch-action:none；原彩虹橋地圖／清單／玻璃布局保留。
9. 移除彩虹橋 readyPortal／portal／warp／flyWing 舊序列與 fallback 相依。既有一般物品 Fly Wing 路徑保持不變。影片內嵌音軌是海姆達爾唯一音效來源。

## 精確素材映射

ART_ASSET_ID = heimdall.primary_illustration.v1
ART_PRIVATE_PATH = C:/Users/Administrator/source/ghost-island-assets/heimdall/v1/art/heimdall-idle.06cd03910777.webp
ART_DEPLOY_TARGET = C:/Users/Administrator/ghost-island-production/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp
ART_BROWSER_URL = /assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp
ART_SHA256 = 06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0

VIDEO_ASSET_ID = heimdall.transfer_video.v1
VIDEO_PRIVATE_PATH = C:/Users/Administrator/source/ghost-island-assets/heimdall/v1/video/heimdall-transfer.1fe0ba29ba67.mp4
VIDEO_DEPLOY_TARGET = C:/Users/Administrator/ghost-island-production/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4
VIDEO_BROWSER_URL = /assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4
VIDEO_SHA256 = 1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1

F 私有 staging 位置：
- C:/Users/Administrator/source/ghost-island-assets/deploy-staging/heimdall-v1/dashboard/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp
- C:/Users/Administrator/source/ghost-island-assets/deploy-staging/heimdall-v1/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4

本次不建立上述 staging，不複製 binary 至公開來源，也不修改私有 asset repo。

## 快取責任

CONTENT_HASHED_ASSET_PATHS = YES。
CACHE_HEADER_OWNER = F / 既有 Web 媒體服務及部署層。
F 對這兩個 content-hashed URL 套用 Cache-Control: public, max-age=31536000, immutable；保留 image/webp、video/mp4、Content-Length 與 MP4 Range／206。
A2 既有 dashboard.mjs 仍是 max-age=86400，本次未擴修服務層。F 必須於整合／部署時套用並驗收 immutable header，不得把本次 fixture header 視為 Production 已生效。

## 測試起點與方法

適用 nearest-valid-test-state：被測為 Web 呈現與來源接線，從已開 Player UI 的隔離頁開始。未啟動遊戲 runtime、未使用玩家帳號、未加速遊戲規則。
隔離 fixture 直接擷取本候選 app.js 世界地圖 handlers、使用原 index.html 世界地圖 DOM、原 head 樣式與主題腳本，實際載入 production presentation/media 模組。
fixture 在 loopback 接收原 API 路徑並產生隔離 ACCEPT／arrival responses；不轉送 Production。這是 Browser integration evidence，不是 rAthena 真實抵達驗收。
私有素材由 manifest 精確映射讀取，沒有放進公開 Git。

重現：
```powershell
node scripts/verify-heimdall-private-assets.mjs --root C:/Users/Administrator/source/ghost-island-assets/heimdall/v1
node --test scripts/test-heimdall-media.mjs scripts/test-world-map-teleport-presentation.mjs
node scripts/test-world-map-teleport.mjs
node scripts/test-world-map-supply-cutover.mjs
node scripts/test-player-world-map-projection.mjs
node scripts/heimdall-browser-fixture.mjs --port 8803 --assets C:/Users/Administrator/source/ghost-island-assets/heimdall/v1
```
Browser cases：/?scenario=early、late、404、slow、reject。
404 使用未快取的 localhost origin；slow 在該 origin 404 後測試，保證影片為真實延遲回應。reject 是 fixture-only play() rejection 注入。全程經 UI 按鈕操作，未透過 browser evaluate 改寫應用狀態。

## 驗收證據

| 項目 | 結果與範圍 |
| --- | --- |
| Unit／component | 18/18 PASS；含 preload、重複請求、靜音 unlock、load error、play rejection、stall、dispose、authority-before/after-film |
| World Map source | 40 cases PASS、274 掛機圖；visible coverage PASS |
| Supply cutover source | 72 tests PASS，7 towns／7 routes |
| World Map projection | PASS：26 Kafra maps／39 save destinations／274 farm maps |
| Desktop 1440×900 | 原主題／確認、ACCEPT 前隱藏及靜音、ACCEPT 後實際播放、contain 直幅、影片先結束後黑幕、權威到達返回均 PASS |
| Desktop early arrival | fixture currentMap 已為 geffen 時仍 TELEPORT_CONFIRMED／playing；片末才返回 PASS |
| Desktop play rejection | FAILED + WAIT_FOR_ARRIVAL；到達後返回 PASS |
| Mobile 390×844 | 原布局／可操作確認、fixed 390×844、contain、body overflow hidden、無水平溢出 PASS |
| Mobile delayed arrival | 影片結束黑幕＋目的地文字，權威回應後返回 PASS |
| Mobile early arrival | 先到達仍播完當前影片再返回 PASS |
| Mobile 404 | 真實媒體 HTTP 404，FAILED，黑幕等待，抵達正常返回 PASS |
| Mobile slow | 確認時 LOADING；800ms tolerance 後等待；到達返回；延遲媒體仍 paused PASS |
| Mobile play rejection | FAILED，黑幕文字與無水平溢出 PASS；source component 驗證同一返回路徑 |
| Warm/cached element | 同次頁面再次開啟及城鎮／野外／洞穴切換，READY，影片 MEDIA_REQUEST 保持一次 PASS |
| 保留操作 | 野外與洞穴確認、取消；儲存點 /api/saved-town；掛機 /api/grind-target 隔離成功返回 PASS |
| Private integrity | Manifest ID／URL／SHA256 2/2 PASS |
| Public binary audit | Candidate tracked/staged Heimdall licensed binary count = 0 |

本機截圖位置（不入公開 Git）：
C:/Users/Administrator/Pictures/ROIMG/海姆達爾_驗收/
包含 desktop-map.png、desktop-playing.png、desktop-waiting.png、desktop-arrived.png、desktop-play-rejection.png、mobile-map.png、mobile-confirm.png、mobile-playing.png、mobile-early-arrival-playing.png、mobile-waiting.png、mobile-arrived.png、mobile-404-fallback.png、mobile-not-ready-fallback.png、mobile-play-rejection.png。

手機為真實瀏覽器的 390×844 viewport 驗收。實體 iOS Safari／Android、Production 網路與 final player smoke 屬 F 部署後門檻，本輪未宣稱通過。聲音以 canonical AAC 音軌、未靜音播放路徑驗證，未做裝置錄音量測。

## F 最小整合清單

執行時 source：
- ops/ro-stack/dashboard/app.js
- ops/ro-stack/dashboard/styles.css
- ops/ro-stack/dashboard/world-map-teleport-presentation.mjs
- ops/ro-stack/dashboard/heimdall-media.mjs

測試與紀錄，同步進 source，毋須作玩家靜態資產部署：
- scripts/test-world-map-teleport-presentation.mjs
- scripts/test-world-map-supply-cutover.mjs
- scripts/test-heimdall-media.mjs
- scripts/verify-heimdall-private-assets.mjs
- scripts/heimdall-browser-fixture.mjs
- docs/CURRENT_STATUS.md
- docs/project-control/a2-heimdall-final-source-integration-v1.md

依賴 A2 接受基線 34293a84 的 index.html 既有 cinematic DOM。F 若尚未整合基線，先核對 worldMapTravelCinematic／worldMapTravelVideo／worldMapTravelCinematicStatus，不能只移植本次增量而漏掉基線。
不整檔覆蓋並行變更；依上列 capability／hunk 與 canonical source 比對。兩個 binary 從 a0937d6 私有套件交付，不透過 Git merge。

## 最終狀態

```text
LAST_GOOD = 34293a84 accepted layout and arrival-first policy
CURRENT = canonical private assets + bounded media preload + nonblocking presentation
FIRST_BROKEN_TRANSITION = legacy media paths and media-failure audio dependency
ROOT_CAUSE = prototype coupled two legacy cues to film without bounded readiness
MINIMAL_FIX = dedicated media controller and single presentation completion gate
A2_BASE_CHECKPOINT = 34293a84a24f027c1a04fe443a37328501ffdae9
PRIVATE_ASSET_CHECKPOINT = a0937d618522d673395eb2ce761054d20f59f02f
CONTENT_HASHED_ASSET_PATHS = YES
PRELOAD_TRIGGER_LOGIN = 2500ms after game show, visibility recheck, normal network
PRELOAD_TRIGGER_RAINBOW_BRIDGE = ensure same preload promise
PRELOAD_TRIGGER_CONFIRM = high hint + confirmation gesture silent unlock
ARRIVAL_DURING_VIDEO_POLICY = finish current film then return after authoritative arrival
VIDEO_START_REQUIRES_SERVER_ACCEPT = PASS
MEDIA_END_IS_ARRIVAL_AUTHORITY = NO
SERVER_ARRIVAL_IS_AUTHORITY = YES
MEDIA_FAILURE_BLOCKS_TRAVEL = NO
MEDIA_FAILURE_FALLBACK = PASS
MOBILE_MEDIA_UNLOCK = PASS (isolated Chromium; real Safari deferred to F)
LEGACY_TELEPORT_AUDIO_SEQUENCE_USED = NO
LEGACY_TELEPORT_AUDIO_ACCEPTANCE_GATE = REMOVED
DESKTOP_HEIMDALL_BROWSER = PASS (isolated)
MOBILE_HEIMDALL_BROWSER = PASS (isolated)
DESKTOP_VIDEO_OBJECT_FIT = contain
DESKTOP_PORTRAIT_CROP = NO
MOBILE_FULLSCREEN_TRANSFER = PASS
DUPLICATE_PRELOAD_REQUEST_LOOP = NO
PUBLIC_HEIMDALL_LICENSED_BINARY_COUNT = 0
WORLD_MAP_REGRESSION = PASS (source + bounded isolated UI)
REMOTE_BRANCH = codex/rainbow-bridge-heimdall-theme-v1
A2_SOURCE_CHECKPOINT = commit containing this report; exact SHA resolved in final handoff
F_FINAL_BROWSER_SMOKE_REQUIRED = YES
PRODUCTION_TOUCHED = NO
PRIVATE_ASSET_REPO_MUTATED = NO
NATIVE_SOURCE_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO (only loopback presentation fixture processes used)
READY / DONE = A2 source candidate ready for F integration; Production not deployed
```
