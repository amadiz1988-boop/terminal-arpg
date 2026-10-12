# CI824 final Web UI and Refine risk integration

REPORT_TYPE = FINAL_RETURN / RETURN_PENDING
WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
CURRENT_PHASE = USER_VISUAL_APPROVAL_PREP / WAITING
KRM_INPUT_SHA = ca626aa060b1599f58a1a01a6a6574c91ee64188
FORGOTTEN_UI_INPUT_SHA = ef495af24cea3a2b814795ef4e397ac296f30571
FORGOTTEN_UI_BASE_SHA = 94604916a769909d0bd36ee9962748f3a8e3e206
NATIVE_INPUT_SHA = 8382039d762786ede1cbfef4a46297c2042aaf60
FINAL_WEB_RELEASE_CANDIDATE_SHA = 本報告首次加入的 release/ci824-m1-krm-services-v1 commit；圖集 evidence-manifest.json 記錄完整 SHA。

本報告取代 ca626aa0 的 BLOCKED_NATIVE_RISK_PROJECTION 狀態。
本對話附件 b685e784 的 FINAL UI + RISK INTEGRATION 為本次授權。
未啟動 Production 部署、SQL、Native promotion、runtime restart、deployment transaction 或 lease。

## 逐段整合

使用 94604916 → ef495af 的精確 diff，先檢查，再逐段套用；沒有 merge 或 cherry-pick。
index.html 的 UI 主題區與 Kafra 區相鄰，改以一行 context 套用原差異，並將 Kafra 設定
加入 interface group。沒有以任何舊版本整檔覆寫 app.js、styles.css、index.html 或 dashboard.mjs。

| overlapping UI hunk | CURRENT_KRM_BEHAVIOR | FORGOTTEN_UI_BEHAVIOR | FINAL_REQUIRED_BEHAVIOR |
| --- | --- | --- | --- |
| index: 掛機 | 原單頁、服務掛在 minimap surface | 五項同列，LOG → 統計／掉落 → 小地圖，設定另頁 | 採核准 IA，保留 KRM 三入口、空 panel、CSS 與 module 引用 |
| index: 系統 | Kafra 四造型在系統設定 | 聲音／戰鬥顯示／介面主題／寵物／帳號／伺服器 | 六分類；Kafra 歸介面／主題，storage 無設定列 |
| app.js | 現有 Controller、LOG、minimap、World Map | LOG 地圖／座標、目標簡稱、既有 action 標籤 | 只套用核准 15 行差異，無 gameplay handler 改寫 |
| config-editor.js | readonly 與 numeric persistence 修正 | 八分類與保存旁回饋 | 原 patch，capability/schema/儲存契約不變 |
| styles.css | 既有 base；KRM styles 在獨立檔案 | 核准 toolbar、統計與分類樣式 | IA 原 patch；KRM scoped rules 與影片／視窗幾何保留 |
| krm-frozen-shared.mjs | 開啟時避開手機固定導航 | minimap 成為 monitor 最後一塊 | 開啟期間在 hunt 補足導航高度的捲動空間，關閉復原，Task 不受影響 |

app.js、config-editor.js、config-setting-tabs.mjs、panel-subtabs.js、styles.css
整合後與 ef495af 對應檔案逐字一致（LF 正規化），是核准差異套用後的結果。
dashboard.mjs、Merchant controller/surface、Kafra controller/surface/CSS、krm-frozen.css、
config capability/schema、原 floor/theme 功能相對 ca626aa0 無修改。
Task HTML SHA256 保持 `e26bb9d39f1d8e3fe7a03fe5ea458d791ab1447ffc3607f1d20989abfdc1fccc`。
兩個尺寸另實際切換 ca626aa0 與整合 CSS，比對 Task 視窗、標題、分類與內容矩形／字體／padding 一致。

## Refine risk consumer

接受 Native `tools/pa-command-contract/RefineNativeContract.md` 的 additive schemaVersion 1：
每 option 有兩筆 `risks`，依 `useBlessing` 區分，包含 riskKnown、mayBreak、mayDowngrade、riskReason。

- 缺失、格式錯誤、重複 variant、unknown/null 均 fail closed，不推算安全值或成功率。
- 已知無破壞／降級，沿用選項對話框的「確定精煉」，無額外風險確認。
- 有風險時，同一既有對話框顯示適用警告，按鈕為「確認風險並精煉」。取消零 POST，
  一次明確確認後才送出。兩者皆有即並列文字；改祝福即改用 Native blessing variant。
- Controller 保存與確認對應的帳號／角色、revision、inventoryGeneration、精確 slot/item、
  currentRefine、完整 identity、option 與 useBlessing；送出前重讀並比對，任何變化都拒絕。
- updated_at 經既有 SQL ageMs → snapshot expiresInMs 檢查，加上選取 TTL 與刷新後有效期限；
  沒有增加 risk endpoint 或 command 欄位。Native 仍再次裁定執行。
- 原 commandId、先保存 pending、單次 POST、receipt、inventory／Zeny readback 與 GET resume 保留。
  未更動 Native source、資料庫、成本、RNG 或交易 receipt 格式。

## 測試與證據範圍

TEST_LEVEL = SOURCE / COMPONENT / ISOLATED_BROWSER
TEST_ACCELERATION = NO
TEST_PLAYER_LIVE = NOT_RUN
PRODUCTION_ACCEPTANCE = NOT_RUN

來源合併執行 110/110：IA、config capability/schema、gameplay LOG、World Map presentation、
UI theme、Merchant、Refine、Refine risk、Kafra。風險測試 24 項包含 unknown/malformed、
BREAK、DOWNGRADE、both、safe、祝福、過期／更換 identity／option／risk、雙擊與零 POST。
另通過：entrypoint；shared supply route 33 checks；farm-map availability 的 auth/session 隔離路由；
player-world-map projection；8 個 runtime JS/MJS syntax；git diff --check。

共用 route 測試原留舊 counts 274/125/149/295/298，與本工作前已存在的 b926868c
Native-aligned projection 不符。依既有 test-player-world-map-projection 及唯讀 catalog 驗證，
更新為 281/128/153/302/305；正式 endpoint、地圖資料與 admission 程式未修改。

Browser：

- IA：5 同列、監控預設、LOG/座標/latency、8 統計、桌機 8 欄、手機 4 欄兩排、掉落 3 欄、
  minimap 順序、8 設定分類、6 系統分類、Task 原樣，無 overflow 或 pageerror。
- readonly/numeric：兩尺寸均拒絕 unsupported 寫入；數字 blur 後單擊保存、reload、invalid、
  keyboard、array numeric 通過。僅 fixture config 寫入。
- Merchant：多商品、單列、數量、精確 SELL slot、雙擊單 POST、價格不進 intent，音訊／影片與封版比對保留。
- Refine：所有 options、每一風險警告、safe 無額外確認、祝福、未知阻擋、取消零 POST、
  雙擊單 POST、receipt/readback、返回與再次開對話框、stale age／changed risk 零 POST。
- Kafra：deposit/withdraw exact identity、dual readback、拒絕／不確定結果、同 commandId resume，
  四造型僅在系統分類出現，換造型無交易，非預設造型重整後保存。
- 封版比對：Merchant／Refine 1440×900 與 390×844 四組 geometry/font/spacing/color 一致，
  selected/result 控制位置一致。結果動畫注入明列為 synthetic，不當作真實 Native outcome。

## 素材與重建條件

畫面使用現有接受的素材 bytes，二進位均未加入 public Git：

- runtime v1.2.0 私有 immutable release 396406644，package SHA256
  `3d756f09a31bd0f254b6a1296b6850848bf96918fe1c416c48cd63b1aadf3f34`；5139 檔 hash 一致。
- KRM UI reference manifest：48 檔 hash 一致。
- Refine private SHA `54929c86afac7396bfd4bf182af20727f4301c01`：24 檔 hash 一致。

本機初缺 32 張 heroine theme panel/thumb，已由驗證私有包精確補入並重拍設定頁。
通用單包 materializer 因現存 72 個另有 manifest 的 KRM 素材拒絕整合 checkout；
沒有刪除 KRM 素材或修改驗證器。只複製上述 32 個已核對 hash 的缺檔，既有檔案衝突即停止。
這是本機 presentation evidence，不宣稱 unified Production asset admission 已完成。
目前 Production asset pin、release authority、Native/Web promotion metadata 均未修改；
正式部署仍須 PC 的 manifest、來源准入、素材 union、precheck 與授權程序。

## 回傳欄位

AUTO_FARM_UI_IA_PASS = YES (ISOLATED_BROWSER)
SYSTEM_SETTINGS_UI_IA_PASS = YES (ISOLATED_BROWSER)
TASK_PAGE_UNCHANGED = YES (SOURCE_HASH_AND_BROWSER_GEOMETRY)
MERCHANT_FUNCTIONAL_PASS = YES (SOURCE_AND_ISOLATED_BROWSER)
MERCHANT_UI_FIDELITY_PASS = YES (BOUNDED_FROZEN_REFERENCE)
REFINE_FUNCTIONAL_PASS = YES (SOURCE_AND_ISOLATED_BROWSER)
REFINE_UI_FIDELITY_PASS = YES (BOUNDED_FROZEN_REFERENCE_AND_ACCEPTED_DIALOG)
REFINE_RISK_CONFIRMATION_PASS = YES (SOURCE_AND_ISOLATED_BROWSER)
REFINE_UNKNOWN_RISK_FAIL_CLOSED = YES
KAFRA_FUNCTIONAL_PASS = YES (SOURCE_AND_ISOLATED_BROWSER)
KAFRA_UI_FIDELITY_PASS = YES (ca626aa0_PRESENTATION_PRESERVED)
KAFRA_APPEARANCE_SETTINGS_PASS = YES (INCLUDING_RELOAD)
NEWER_WEB_CAPABILITIES_PRESERVED = YES (BOUNDED_SOURCE_AND_REGRESSION_CHECKS)
SOURCE_TESTS = PASS_110_PLUS_ROUTE_ENTRYPOINT_SYNTAX
DESKTOP_1440x900_BROWSER = PASS_ISOLATED
MOBILE_390x844_BROWSER = PASS_ISOLATED
FINAL_VISUAL_REVIEW_ARTIFACT = .local/krm-final-integration/review.html
GIT_CHECKPOINT = 本報告首次加入的單一 Web checkpoint
PRODUCTION_TOUCHED = NO
USER_VISUAL_APPROVAL_REQUIRED = YES
USER_VISUAL_APPROVAL = NOT_RECEIVED
READY_FOR_PRODUCTION_AFTER_USER_APPROVAL = NO (PRODUCTION_ADMISSION_NOT_RUN)
READY_FOR_PC_DEPLOYMENT_PREPARATION_AFTER_USER_APPROVAL = YES

來源與隔離 UI gate 已完成，現在等待使用者目視核准。此回傳不授權部署。
待 PC 提供 USER_VISUAL_APPROVAL = YES 後，才可進入其正式 deployment 准入階段。

## 檔案與重跑

FILES_CHANGED：dashboard 下 app.js、index.html、styles.css、config-editor.js、
config-setting-tabs.mjs、panel-subtabs.js、krm-frozen-shared.mjs、refine-contract.mjs、
refine-session.mjs、refine-frozen-ui.mjs；scripts 下 fixtures/refine.mjs、refine-browser-fixture.mjs、
test-refine-risk-web.mjs、test-auto-farm-monitor-settings-ia.mjs、test-auto-farm-monitor-settings-browser.mjs、
test-combat-attack-mode-readonly.mjs、test-farm-map-availability-route.mjs、test-krm-frozen-browser.mjs、
test-krm-release-browser.mjs；docs/CURRENT_STATUS.md 與本報告。

所有本機證據位於 release worktree 的 `.local/krm-final-integration/`：
`ia/report.json`、`integrated/results.json`、`fidelity/comparison.json`、`source-tests.txt`、
`source-superset.json`、`theme-materialization.json`、`evidence-manifest.json` 與三個目錄的 PNG。
重跑 Browser 使用 PLAYWRIGHT_MODULE 指向已安裝 Playwright、KRM_BROWSER_CHANNEL=msedge；
fidelity 比對另須 KRM_FROZEN_REFERENCE_ROOT 指向原封版來源。三份測試 script 各自記錄輸出位置。
