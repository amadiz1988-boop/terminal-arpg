# World Tree 轉蛋 V1｜交付報告（Project Control）

WORKLINE_ID = G8L_WORLD_TREE_GACHA_V1
OWNER = 本聊天（Codex，2026-10-08～09）
PARENT_WORKLINE = CI-824-TW 卡片經濟
SOURCE_SHA_OR_CHECKPOINT = branch codex/gacha-world-tree-entry-v1（base b8e28b26 = 目前 Production Web 基線）
PRODUCTION_TOUCHED = NO
DEPLOYMENT = NOT_RUN（待 Project Control 指派部署 owner）
READY / DONE = WEB_SOURCE_READY_FOR_DEPLOY / NOT DONE（Native 交易契約未實作）

## 1. 一句話

世界樹選單新增「轉蛋」按鈕。角色在世界樹地圖時直接開啟全頁轉蛋（無視距離），內含 7 台機台（精鍊材料＋6 台時裝）與卡片兌換頁，背景為七福神／零福・波旬影片，音樂與世界樹共用，具喇叭、最小化、關閉。**抽獎與兌換按鈕在正式環境一律停用**，直到 Native 交易契約完成；本批可單獨部署，玩家看得到 UI，不會發生任何價值移動。

## 2. 產品決策（使用者已確認）

完整規則：docs/research/card-gacha-currency-design-v1.md、docs/research/refine-rules-and-materials-v1.md。

| 項目 | 決定 |
|---|---|
| 入口 | 世界樹選單一顆「轉蛋」；卡片兌換為轉蛋內分頁；不另設「無限狩獵」 |
| 開啟條件 | 角色位於 g8l_hub 即可，無視距離 |
| 轉蛋貨幣 | 名稱「轉蛋貨幣」；重量 0、不可賣 NPC、不可丟棄、可交易／寄售／收購；圖示採 3 號三重臉孔（AI 生成，使用者核准的 Original Asset First 例外） |
| 兌換 | NORMAL 卡 1、BOSS 10、MVP 50；單向，不可換回卡片 |
| 精鍊材料機台 | 每週第 1～70 次 5 個、71～140 次 10 個、之後 20 個（帳號計）；獎池 7 種素材＋祝福，機率表見設計文件；乙太系列不放 |
| 時裝機台 | 6 台（頭上 A／B 以固定種子隨機分、頭中、頭下、多部位、披風）；每抽 5 個；不直購 |
| 共用大獎 | 有能力時裝 29 件依評分分 A/B/C 賞，所有機台共用；A 1%、B 2%、C 4%、D（各台特效時裝）6%、E 87% |
| 公開資訊 | 時裝機台「!」只顯示共用獎池與 A～E 機率；精鍊機台「!」顯示內容物與機率 |
| 聖誕帽 19982 | 改永久生效（Native db/import/item_db.yml 覆寫，見 §6） |
| 卡片掉率 | 卡片合成開放後採 CI-824 的 0.5％／3％ |

## 3. 本批變更（Web only）

| 檔案 | 內容 |
|---|---|
| ops/ro-stack/dashboard/index.html | 世界樹選單新增「轉蛋」按鈕（無 data-tab，不進 panel router）；載入 /gacha-shell.mjs |
| ops/ro-stack/dashboard/gacha-shell.mjs | 點擊時 GET /api/gacha；onHub=true 才導向 /poc/gacha-v1/live.html，否則顯示「請先前往世界樹再開啟」 |
| ops/ro-stack/gacha-media.mjs | readGachaEntry（只讀 live status：fresh 且 map=g8l_hub 才 onHub；available 永遠 false）；serveGachaMedia（只送 hash 記錄內檔案，每次核對 size＋SHA-256，drift 回 503，支援 Range） |
| ops/ro-stack/dashboard.mjs | 兩條需登入的 GET 路由：/api/gacha、/api/gacha/assets/*；沒有任何交易路由 |
| ops/ro-stack/dashboard/poc/gacha-v1/* | 轉蛋頁（live.html＝正式、index.html＋preview-server.mjs＝本機示範）；拉霸沿用 CI-824 card-synthesis-reveal 的時間軸與五種停法 |
| docs/project-control/world-tree-gacha-v1-private-assets.json | 私有素材 hash 記錄：2,145 檔、26,478,018 bytes |
| scripts/build-gacha-private-asset-record.mjs | 由 ROIMG 原始素材產生 hash 記錄；--stage 複製到非 Production 暫存目錄 |
| scripts/test-gacha-web.mjs | 6 項 bounded test |
| .gitignore | 排除 ops/ro-stack/gacha-private-assets/ |
| docs/research/*.md | 設計與精鍊規則紀錄 |

Live 模式行為：錢包顯示「—」；抽 1／抽 10／兌換按鈕 disabled，提示「轉蛋開放準備中，暫時無法抽取與兌換」；關閉回 /?tab=quests。背景音樂播放 dashboard app.js mapMusicPlaylists.g8l_hub 同一份清單（test 會核對兩者一致）。

## 4. 測試

| 測試 | 結果 |
|---|---|
| scripts/test-gacha-web.mjs | PASS 6/6（按鈕、shell gate、live fail-closed＋共用 BGM、entry projection、hash／Range／drift／路徑、無交易路由） |
| test-world-tree-entry / card-synthesis-web / refine-web / g112-supply-hub / persistent-life-diary-surface-removed | PASS |
| test-service-entry-web / game-glass-contract / krm-release-preservation | FAIL，但在乾淨基線 b8e28b26 上同樣 FAIL（同一斷言），非本批造成 |
| Browser（Codex 內建瀏覽器，隔離預覽 127.0.0.1:8798） | 網頁 1280×720 與手機 390×844：7 機台切換、拉霸 ×1／×10、結果點空白關閉、兩種「!」說明、兌換流程、喇叭音量條、最小化（手機縮到底部、震撼段改對焦兩人臉部）、關閉 |
| Dashboard 內 live.html 真實登入 Browser | NOT RUN（需部署或本機帶登入的 Dashboard） |

DEBUG_TOOL_GATE = NON_RUNTIME_CHANGE（新功能，非除錯）

## 5. G8L-171 私有素材發布路徑（2026-10-14）

PR #59 本批補齊 gacha 專用 `WEB_PRIVATE_ADD`。固定 record 的 2145 檔皆為 ADD，每檔 size／SHA-256 必須相符；完整 manifest 保留前代 private inventory。非 gacha runtime closure 的 `WEB_ONLY` 沿用前代套件，source tree 中未使用的 record 不產生抽獎素材依賴。Native 與 SQL 維持原身分，抽獎與兌換維持 LOCKED。

審查通過後由部署 owner 依序執行：

1. 合併後取得 clean exact main tooling，核 fingerprint，完成容量計畫、source tests／Browser、完整 rehearsal 與 debug checks。
2. 沿既有 producer 執行 `node ops/ro-stack/krm-web-only-inputs.mjs gacha-assets`，輸入 `--previous-root`、`--previous-sha`、`--previous-manifest-sha256`、`--previous-package-sha256`、`--originals-root`、`--output`、`--capacity-plan`。output 為非 Production 的新空目錄；plan 的 exact files 清單包含 `krm/v1/assets/` 前綴與全部 record rows，extraBytes 至少 64 MiB。此步驗原始 bytes、產生 private Git candidate、manifest、package、read contract 與 private-pin，remote push 尚未執行。
3. 以 read-contract 的 processEnvironment 存取 candidate store，正常 `git push` 到固定私有 repository 的 `pin.sources.sha:pin.sources.ref`，核 `ls-remote` exact SHA。前代物件以 alternates 讀取，保留其原存放目錄；licensed bytes 留在 private repository。
4. 原 `release` producer 附加 `--private-pin`、`--private-pin-sha256`、`--private-manifest`、`--private-package`、`--private-read-contract`，產生真實 release digest。`krm-web-authority-publication.mjs` 的 prepare／publish 附加 `--private-root` 與 `--private-read-contract`；publisher 再核 remote pin、2145 檔實際 bytes、完整 Web delta、前代與 rollback，沿既有 isolated index 正常 push authority。
5. 依 canonical admission 凍結 main、取得單一 owner lease／fence，完整 Web manifest 同時交付素材。prepare 使用同一 `--private-root`、`--private-read-contract` 與既有 base package，完成 closure／prestage／preimage 後 apply。
6. APPLIED 身分綁定使用同一 private-add release；沿 `plans/G8L-171-web-browser-scenario.json` 執行 TEST_PLAYER desktop／mobile，驗世界樹入口、poster、抽獎與兌換 disabled、關閉回頁及既有玩家功能。補齊首頁、API p50/p95、操作反應、long task／FPS，再產生 acceptance、finalize receipt、釋放 lease 並關閉 drift。

引用完整發布契約：[GitHub First Production](github-first-production-promotion-protocol-v1.md)、[完整 Web manifest](web-atomic-full-manifest-delivery-v1.md)。本節取代舊部署步驟，後續正式操作等待 Opus delta review。

本輪證據：gacha admit／SHA mismatch／非 gacha WEB_ONLY 與 publisher 邊界測試；2145 個原始檔共 26,478,018 bytes 的非正式隔離 pipeline 通過 candidate 雜湊讀回、APPLIED private-add 身分與 drift 拒絕，fixture 已清理。隔離權威為 synthetic，canonical private release／正式部署／LIVE Browser 驗收均 NOT_RUN，玩家體驗量測 NOT_MEASURED。七項 prerequisite engineering gaps 已修正；引用檔案核對無缺失，verbatim restoration 不適用。

## 6. 未完成與後續（需要排程）

| 項目 | 狀態／owner |
|---|---|
| Native 交易契約：轉蛋貨幣道具、卡片兌換、抽獎（含每週遞增成本與帳號計數）、收據與讀回 | NOT STARTED，owner D（Native）。完成前 Web 維持 fail-closed |
| 轉蛋貨幣道具 ID 與 Client 圖示（iteminfo／GRF）| NOT STARTED |
| 聖誕帽 19982 永久生效 | Native 工作目錄 db/import/item_db.yml 已改、未提交；該目錄目前在 codex/g8l108-direct-job-native 且有他線未提交檔案，需另開分支提交並建置 |
| 拍賣場是否讀取 NoAuction 等旗標 | 未查證，接 Native 時一併確認 |
| 精鍊 UI 素材類型與鐵匠祝福選項 | Native 已支援，Dashboard 精鍊頁未見對應欄位，UNKNOWN |
| 卡片掉率 0.5％／3％ 合併 | 依 CI-824 進度 |
| 拉霸外框光效與音效（g114 BBOnline effects） | 使用者表示目前版本可接受，選用 |

## 7. 素材來源

私有、不進公開 Git：C:\Users\Administrator\Pictures\ROIMG\gacha-lucky-gods（七福神 21 畫格、7 影片、manifest、pools.json、item-icons）、hunt-exchange-zerofuku（零福・波旬 3 畫格、影片）。畫格與影片為內建 image_gen 生成並經使用者逐張核准；道具與時裝圖示來自授權 Client data.grf；時裝名稱來自 OpenKore twRO 表。
