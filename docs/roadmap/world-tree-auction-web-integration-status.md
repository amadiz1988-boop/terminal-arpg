# 世界樹拍賣場 T4/T5 來源接線

2026-10-08，G8L-112 原視窗續作。基線 Native `505ff6a`、Web `1dbc1903`。本批沒有修改 Native，沒有套用 SQL、啟動 Dashboard／Native runtime、部署或發布 ref。

## 範圍卡

- 原始需求：延續已接受的拍賣場 UI 與交棒契約，完成 T4/T5 可獨立施工的來源接線。
- 驗收：Dashboard 使用既有身分／指令佇列；UI 僅以 Native 收據及讀回顯示成功；追蹤／文字信／主選單與私有素材有可驗證 consumer。
- 問題等級：正確。最小解：既有 SQL pool、PA command queue、中央道具索引及原型畫面共用。
- 明確不做：五個 session 交易順序、Native 新 action、Production、migration 套用、權限放寬、世界樹 generator 重建、影音重製。
- 預估 10 至 14 檔，完整來源、測試與文件共 20 檔；包含新增隔離測試及既有 CSP 相容修正。沒有擴張 gameplay scope。

## 已接妥的來源

| 範圍 | 精確 consumer／行為 |
| --- | --- |
| Dashboard | `dashboard.mjs` import service／contract／media；新增 authenticated `/api/auction/snapshot`、`mail/summary`、`watch`、`mail/meta`、`mail/text`、`assets/*`，位於既有登入、Discord access、support mutation gate 之後 |
| Native 指令 | 七個 action 加入原 ownership／rollout allowlist；payload 經 auctionCommandRequest，再走原 queue、revision、dedupe。沒有另建佇列。JSON 寫入保留 SQL escaping |
| 收據 | result_json 綁定 commandId／action／account／char；取消另查原單及 ledger。UI 保留 pending UUID；斷線只 GET 原指令。CONFIRMED 需角色 revision／generation／Zeny 讀回；UNCERTAIN 不自動重送 |
| 角色資料 | 只讀現有 PA live tables；前後 revision sandwich、generation、resident、freshness、slots 核對。itemIdentity 原樣保留，uint64 uniqueId 仍為字串 |
| 市場與收購 | 分類、次分類、精煉、洞數、空洞、插卡、排序及分頁進 SELECT。插卡選項取全市場有效寄售。追蹤另取原單，換頁／篩選不會誤判下架 |
| 追蹤 | 每角色／每類 10 筆；Web mutex row 與寫入同一 transaction。市場、收購分開計數，伺服器拒絕超額 |
| 郵件 | 同一份收件匣、已讀、星號、禁止刪未領附件信、90／100 提醒。全部領取需附件完整載入且不超過 Native 20 筆；UI 不拆批假裝一次准入。Native 做完整格數／重量／堆疊／Zeny admission |
| 玩家文字信 | 嚴格純文字、控制字元／UTF-8 bytes、每日 100、公會長 3 次、1 秒間隔、request UUID replay、收件者隔離。實際 route 因缺 Native prune transport 回 503，UI 提示待開放，未偷偷建立第二套清理 authority |
| 原型共用 | `poc/auction-v1/live.html` 僅載入 live-bootstrap 與共用 app，沒有 fixtures。原 `index.html` 繼續作隔離示範。實際指令分支先 return，沒有 localStorage 扣款／發物 |
| 主選單 | 現有 index 的排行榜後加入郵件入口；滿箱 !、未讀紅點。開啟採同站完整頁面，關閉回 `/`；保留原 CSP／X-Frame-Options DENY。世界樹目前只提供 `world-tree:auction` 接點 |
| 音量 | 沿用 `/api/preferences` 及 `ro-audio`，只改音樂／靜音欄位，保存原其他偏好。實際播放音量沿用主頁音樂百分比除以 200，再乘曲目 gain |
| 私有素材 | 必須明確設定 `G8L_AUCTION_ASSET_ROOT`；authenticated delivery 僅接受既有 22 檔登記，realpath、大小、SHA256 核對，支援 GET／HEAD／Range／m4a。沒有預設讀個人目錄，沒有上傳或複製素材 |

新增 `auction-web-schema.sql` 只有三張 Web bookkeeping 表，必須經正式 migration 流程；Dashboard startup 不執行 DDL。

## 驗證

- `node --test scripts/test-auction-web-contract.mjs scripts/test-auction-web-integration.mjs`：18 tests PASS。前者需 `G8L_AUCTION_NATIVE_ROOT=C:/Users/Administrator/.codex/worktrees/g8l-auction-native`。
- 真正 Web store SQL 在 memory SQLite 執行，shim 僅處理 MySQL dialect／測試時鐘。驗證 sender／recipient 隔離、同 UUID 只寄一次、文字限制、附件保護、每類追蹤 10 筆。單連線 mutex 測試不等同 MariaDB 多連線證據。
- 真正 client 模組使用注入 HTTP：遺失 POST 回應仍只送一次；讀回過期保持 pending；UNCERTAIN 保留已確認的個別 op；權屬及 uint64 保真。
- `node scripts/test-auction-isolated-browser.mjs`：Edge headless，1280×720、390×844，32 controls PASS，每尺寸 7 個 command action。使用真正 live HTML／app／client，HTTP 是 fixture，套用 Dashboard 現行 CSP 與 DENY。測試包含音量保存、卡片文字、精煉／洞數、七個 action、不可執行的玩家信 HTML、文字信停用、視窗最小化及水平範圍。
- 原型版面未重做；測試無影音輸入，七支影片逐日視覺／decode、BGM 實際聽感沿用原檢查待最終 Browser 驗收，不能計入此次 PASS。
- Node syntax、限定檔案 diff check PASS。Native 549／187／Release 舊基線沿用，本批未改 Native，未重跑建置。
- 容量 guard `%TEMP%/g8l-auction-web-test-plan.json`、`g8l-auction-web-csp-test-plan.json` PASS；Node DB fixture 僅記憶體，Browser context／browser 在 finally 關閉。

## 仍需處理的具體缺口

1. **世界樹 consumer 及進入指令**：目前 checkout 沒有產品文件所指 G108 世界樹 service generator／mobile-nav.js。Native `persistent_agent.cpp::service_entry_kind_valid` 及 service hub endpoint 只列 MERCHANT／REFINE／KAFRA，未列 AUCTION。禁止以 MERCHANT 代替拍賣場傳送。需對齊實際 generator 所屬 source checkpoint，再由 Native owner 補既有 service entry contract。
2. **信箱清理傳輸**：`g8l_auction_state::prune_mailbox` 只有 Native 函式，沒有受認證 PA／Web 呼叫路徑。`createAuctionWebStore` 支援注入該受信任 callback；Dashboard 保持未注入及 fail closed。玩家文字信來源測試完成，實際功能尚未開放。
3. **Admin 獎勵傳輸**：`admin_mail_send` 已有 Native 持久化函式，尚無受認證 Admin transport；本批不接 Browser item_json、不直接寫附件／ledger。
4. **郵件任意地圖的領取**：產品希望郵件可隨處操作；現行 Native claim admission 要求 g8l_hub。本批保留此 gate，只讓郵件查閱／星號／已讀跨地圖。放寬需要 Native owner 處理契約。
5. **正式素材／來源閉包**：中央 items／equipment 仍依賴本機既有 untracked 索引與其他工作線的素材變更。私有音影片僅登記 hash，授權發布及 manifest delivery 尚未完成。此 checkpoint 不代表 clean checkout asset closure。
6. **正式驗收**：SQL migration、MariaDB 競爭、真實 map-server 重啟、TEST_PLAYER、正式桌機／手機 Browser、Production 全部 NOT RUN。未取得正式部署授權。

## Review 處置及停止線

| Finding | 處置 | 證據與理由 |
| --- | --- | --- |
| shared command payload 未 escape | FIX_MINIMAL | 新 itemIdentity JSON 進原 SQL 路徑，補既有 escapeSql，保持原 dedupe hash |
| 篩選／換頁會把追蹤商品標下架 | FIX_MINIMAL | 追蹤從獨立原單投影讀取，沒有使用當頁缺席當成下架 |
| 素材 404 當 manifest 引發 find 例外 | FIX_MINIMAL | 隔離 Browser 重現，改先判 HTTP 狀態；修後零 pageerror |
| iframe 與既有 DENY 衝突 | FIX_MINIMAL | 使用完整頁面切換；沒有改 security headers；Browser 套同 CSP 通過 |
| 同頁 inline style 不符合 CSP | FIX_MINIMAL | 固定 padding 移到原 stylesheet；收購進度以 DOM style property 設定，畫面值不變 |
| Native／generator／Admin source gap | RETURN_TO_USER | 上述缺少的 authority／consumer 不屬於本批 Web 接線；相關操作保持停用，其餘完成來源與隔離驗證 |
| 全服零 bug 保證 | NO_FIX | 本批 evidence 沒有涵蓋真實部署與跨程序競爭，不作此宣稱 |

LAST_GOOD = Native 505ff6a; Web 1dbc1903 contracts and sealed preview
CURRENT = T4 source consumers and T5 authenticated media delivery; authority gaps explicitly disabled
FIRST_BROKEN_TRANSITION = Contract modules and accepted UI had no Dashboard consumer
ROOT_CAUSE = T4/T5 stopped at preparation modules
MINIMAL_FIX = Existing queue/read models plus shared UI live branch and metadata transactions
FILES_CHANGED = Auction modules/tests/docs and exact Dashboard/index/registry hunks only
TESTS = 18 node tests; 32 isolated Browser controls across desktop/mobile
LIVE_ACCEPTANCE = NOT_RUN
PRODUCTION_TOUCHED = NO
CURRENT_BATON_OWNER = ORIGINAL_G8L112_WINDOW
PROJECT_CONTROL_ACK = NOT_RECEIVED_FOR_PRODUCT_COMPLETION
READY = YES_FOR_SOURCE_CHECKPOINT_ONLY
DONE = NO_FOR_WORLD_TREE_ENTRY_TEXT_MAIL_ADMIN_AND_LIVE_ACCEPTANCE
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = auction-web-integration-v1
DEBUG_TOOL_GAP_ID = GAP-AUCTION-WEB-INTEGRATION
DEBUG_TOOL_COMMAND = node --test scripts/test-auction-web-integration.mjs; node scripts/test-auction-isolated-browser.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = 9 integration tests plus 9 contract tests; ISOLATED_BROWSER_PASS 1280x720 and 390x844; checks=32

既有 Native build 中間檔清理保持 HOLD。上一批自動核准審查以 `blocked by policy` 拒絕批次刪除，本批沒有重試或繞過。該 HOLD 不等同本輪 Web fixture cleanup。

DEBUG_TOOL_CHECK = PASS sha256:1fa694c50d3358c3
