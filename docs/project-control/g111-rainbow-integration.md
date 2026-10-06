# G8L-111 彩虹橋來源整合候選

WORKLINE_ID = RAINBOW_WORLD_MAP_UI_INTEGRATION_V1
LAST_GOOD = preview efdb1635539b1fd75a20acedf32285a3adc8c2fb
CURRENT = isolated source integration on Web ccfaa8b64b7516739f0d08984ed819cdddffa00a
FIRST_BROKEN_TRANSITION = preview presentation -> current app selection handlers
ROOT_CAUSE = preview had no gameplay transport and retained the historical mixed data snapshot
MINIMAL_FIX = port presentation/relationships only; reuse existing farm/town command, receipts, waiter and film
PRODUCTION_TOUCHED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; existing high-level intent -> PA -> rAthena retained

## 範圍與來源

原 G107 owner 隔離目錄重用，分支 `codex/g111-rainbow-world-map-integration`。
原 G107 分支及 preview checkpoint 保留；shared canonical、G108 工作目錄及 pins 均未修改。
base 的 GitHub candidate ref 已以 ls-remote 核對 exact SHA。
本候選不改 canonical ref、Native、DB、lease、fence、Production 或服務。
預估 6–10 個來源／metadata 檔、2–4 個受影響測試群組；不增加玩法或交易權威。

## 改動

- 固定 10×8 方格與可愛版底圖，沒有地圖拖曳、縮放或重疊 hitbox。
- 58 組關係移植自已接受 preview；12 個未知獨立區域與 1 個 metadata 樓層保留，不重建拓撲。
- helper 只接受現行伺服器投影；被移除的父區域不會令前端重新加入未准入地圖。
- 格子與下方列表保留完整名稱、一般怪物 MIN～MAX、搜尋及等級排序。
- 隱藏 jor_*、icecastle、prt_mk；正式可見數量取決於伺服器投影，不以 preview 的 349 張當正式開放數。
- 野外設定掛機目標，沿 `/api/grind-target`；城鎮沿原 town 入口。補給、回 Hub、返程、AUTO_FARM／PERSISTENT_IDLE 全部由原流程處理。
- 共用 game-glass 樣式變數及背景偏好，桌機側欄、手機彈出內容。小螢幕地圖字體較小，可改用下方清單；目視接受仍待使用者確認。
- 傳送演出、BGM、服務 identity restore 及後端原始碼與指定 base 一致。

## 灰狼原野，舊缺口已由 current base 修正

`scripts/build-ro-map-info.mjs` 在基底已支援省略座標。此輪沒有再改寫產生器或覆蓋資料。
以 Native `0695955e2f1f532ab45dbf4f153fdebea13e436f:npc/re/mobs/fields/gw_fild.txt` 的 8 筆出生列重播實際解析式：
gw_fild01 = 155 / Lv.185～187；gw_fild02 = 170 / Lv.185～188，均與已追蹤資料相符。
此為來源設定數量，非線上怪物即時數量。

## 測試與分層證據

1. `node --test scripts/test-rainbow-world-map.mjs scripts/test-world-map-map-only-intent.mjs scripts/test-world-map-teleport-presentation.mjs scripts/test-service-entry-context.mjs`：27/27 PASS。
2. `node scripts/test-farm-map-supply-synthetic.mjs`：44 個模擬權威案例 PASS。
3. `node scripts/test-world-map-teleport.mjs`：40 source cases PASS。
4. `node scripts/test-player-world-map-projection.mjs`：PASS，281 farm maps、27 town nodes、3 dual-role maps；此為該唯讀測試資料結果。
5. 實際 index/app 的隔離 Browser，1440×1000、390×844：DIRECT／SUPPLY／BLOCKED／REJECTED／TOWN 共 10 項 PASS；每次送出一個 mapId intent；重開／重新整理／identity ready／清單／搜尋通過。
6. 隔離影片 Browser：桌機橫版、手機直版實際播放；音軌解碼 bytes 大於零、未靜音。等待抵達期間再次觸發確認未新增請求。這不代表已由人耳驗收音效。
7. 隔離偏好操作：系統介面選擇背景 01，彩虹橋繼承且重新整理後保留；依斯魯得 → 主區域選單 → 海底洞穴 → 六樓 → 掛機動作通過。證據 `g111-acceptance/final-ui-preferences.json`。
8. `verify-heimdall-private-assets.mjs --root C:/Users/Administrator/Pictures/ROIMG/ELON`：9/9 hash PASS，私有發布准入仍 pending。

證據根目錄：`C:/Users/Administrator/.codex/visualizations/2026/10/04/worldmap-candidates/`。
`g111-acceptance/attempt3/browser-results.json`、同目錄桌機／手機截圖；`g111-media-acceptance/browser-results.json`。
初次測試 module 載入方式修正後 5/5；Browser attempt1／2 的 fixture 未先關閉詳細頁、未清除搜尋導致 timeout，修正測試操作後 attempt3 通過。失敗紀錄保留。
容量 preflight：重用目錄 326022187 bytes、Browser 134217728 bytes 上限計畫 PASS；沒有複製 runtime。計畫及結果保留於原 preview 的 g111-*plan/result 檔。

## 素材及發布增量

新素材 metadata：`g111-rainbow-private-assets.json`。選定圖的實際尺寸 1402×1122，2763866 bytes。
SHA256 = 117e9f41a86f2f59b3626f7a27ba52334212bb2a8928f0cc6aa357ede83a4f9f
目標 public-relative path = ro/client/world-map/rainbow-world-map.png。
binary 未納入公開 Git；來源為選定的 candidate-A。私有包授權分類及發布准入由 release owner 核對。
Runtime source delta = app.js、index.html、game-glass.css、world-map-grid.js、world-map-grid-config.js。
G108 後續批次須將五個 runtime source 檔與一個私有素材增量併入一份完整 manifest；本文件不是可執行部署 manifest。
完整 manifest/preimage/rollback/asset admission 留待 G108 批次結束後，由唯一 Production owner 建立。

## 限制與後續

Browser fixture 使用真實 app 和本機素材，HTTP 回應為合成資料，沒有 Native／DB 執行或正式玩家操作。
真實補給往返、正式城鎮 idle、費用／容量／資格、正式偏好繼承、實機觸控、Production latency、完整服務 restore Browser 矩陣仍未驗。
G24 原始碼未改，相關 12 個 context 測試通過；不宣稱 G24 Production acceptance 已完成。
既有 Native124／Web29／音樂等歷史證據不因本次候選重標為新 PASS。
SOURCE_INTEGRATION = CANDIDATE
BROWSER_UI = PASS_FOR_RECORDED_ISOLATED_SYNTHETIC_CONTROLS
LATEST_UI_USER_ACCEPTANCE = PENDING
PRIVATE_ASSET_ADMISSION = PENDING_RELEASE_OWNER
GLOBAL_INTEGRATION = DEFERRED_SHARED_FREEZE
LIVE_ACCEPTANCE = NOT_RUN
DEPLOYMENT = NOT_RUN
READY / DONE = SOURCE_CANDIDATE_WITH_LISTED_GAPS / NO

## Review 處置

FIX_MINIMAL：移除重疊座標點擊，使用固定格子與階層選單；沿用服務端投影分類，避免三種 dual-role map 被前端 town 清單優先覆蓋。
FIX_MINIMAL：玻璃變數原只在 #game 定義，將同一宣告共用至世界地圖／確認窗，消除 overlay 的變數缺失。
NO_FIX：灰狼解析 current 已修正，以回歸證據閉合舊診斷。
RETURN_TO_USER：素材准入、正式發布／TEST_PLAYER 及最終目視接受留在 PC/G108 邊界；此來源步驟不部署。

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = BROWSER_ONLY_PRESENTATION
DEBUG_TOOL_EVIDENCE = g111-acceptance/validation.txt; actual app synthetic HTTP Browser records
DEBUG_TOOL_CHECK = PASS sha256:bb8758f6dd0d5de6
此 hash 對應 evidence 根目錄下已用 canonical checker --final 通過的 validation.txt。
