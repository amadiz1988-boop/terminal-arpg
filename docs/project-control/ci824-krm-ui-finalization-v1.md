# CI824 KRM frozen UI finalization candidate

REPORT_TYPE = DECISION_REQUEST
WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
CURRENT_PHASE = UI_FIDELITY_FINALIZATION / BLOCKED_NATIVE_RISK_PROJECTION
BASELINE = e641eb62da61b1c280fa2c7c339a60dd4fbc64bf
PRODUCTION_TOUCHED = NO
USER_VISUAL_APPROVAL_REQUIRED = YES
USER_VISUAL_APPROVAL = NOT_RECEIVED
READY_FOR_PRODUCTION_AFTER_USER_APPROVAL = NO

## 本次產品決策與實作

本對話的 KRM FROZEN UI FINALIZATION 指示已解除舊報告中的 Merchant 多品項、
Refine 多選項與祝福呈現決策缺口。保留一列、一 commandId、一 Native transaction。
本報告取代 restoration 報告的待決產品問題；歷史 provenance 保留。

- Merchant：同時呈現原權威目錄的多項商品。輸入另一列數量會清除前一列，購買與
  販賣均維持單列提交，沒有購物車、批次交易或送出前端價格。合計僅用投影單價展示。
- Refine：精確 inventoryIndex 選取的裝備，所有投影 options 均列於既有對話框外觀。
  顯示 currentRefine、材料與數量、Zeny、costType、祝福支援／資格／數量。
  多選項必須明確選取；外層影片、三格、按鈕、清單配置維持封版。
- Refine 風險契約仍缺失：所有提交入口目前阻擋，包括再次精煉、祝福與表單 Enter。
  這是待契約補齊的候選，尚未完成風險確認或可用的完整精煉玩家流程。
- Kafra：維持 e641eb62 的配置與四個裝置保存造型，只在系統設定出現。
- 開啟手機服務畫面時，捲動到固定導覽列上方，避免商店道具欄底端被遮擋。
  只改捲動位置，服務內部尺寸與配置保持原樣。

## 第一個未完成契約與 owner 邊界

NATIVE_SOURCE = C:\Users\Administrator\source\ghost-island-rathena
NATIVE_SOURCE_HEAD = 20f2cb41e92e1ae6c24ff87afeb754e48daf66cd
NATIVE_SOURCE_MODIFIED = NO
OWNER = D / Native
PROJECT_CONTROL_DECISION_REQUIRED = YES

本次唯讀查證：

| 來源 | 確認事實 |
| --- | --- |
| src/map/clif.hpp:1168, RefineOption | 僅有成本、材料、祝福與 eligibility；沒有失敗風險欄位 |
| src/map/clif.cpp:22730, clif_refineui_options | 從 Native 準備路徑投影目前 options，未投影 BREAK／DOWNGRADE |
| src/map/persistent_agent.cpp:12672, export_refine_options | schemaVersion 1 export 未提供風險資訊，也沒有數字成功率 |
| src/map/clif.cpp:22800, clif_refineui_attempt | 結果裁定在 Native，包含 SUCCESS、PRESERVED、BREAK、DOWNGRADE、FAILURE |

FIRST_BROKEN_TRANSITION = Native risk semantics → accepted option projection。
不能根據 currentRefine、costType、blessingAllowed、材料名稱或歷史預覽推算風險。
也不能用事後 receipt 推斷提交前可產生的結果。

NEXT_MINIMAL_ACTION：由 Project Control 安排 Native owner 補足接受契約。
契約須綁定現有精確裝備／revision／inventoryGeneration／costType，明列不使用祝福、
使用祝福兩種選項的 BREAK 與 DOWNGRADE 可能性，區分已知無風險與未知。
欄位命名／版本由 Native owner 提出並接受，本次未建立推測 schema 或旁路端點。
F 隨後只接風險提示與一次確認，確認與送出前重新核對必須同一選項／裝備／風險。
若已知兩種風險皆無，不增加風險確認；未知繼續阻擋。
補齊後覆測 BREAK、DOWNGRADE、兩者、無風險、祝福、取消、連點及過期選取。

## 驗證結果與限制

以下 PASS 全部是來源與隔離 Browser fixture 範圍，不是 TEST_PLAYER 或 Production PASS。

MERCHANT_FUNCTIONAL_PASS = PASS_SOURCE_AND_ISOLATED_BROWSER
MERCHANT_UI_FIDELITY_PASS = PASS_BOUNDED_REFERENCE_COMPARISON
MERCHANT_MULTI_ITEM_CATALOG = YES
REFINE_FUNCTIONAL_PASS = BLOCKED_NATIVE_RISK_PROJECTION
REFINE_UI_FIDELITY_PASS = PARTIAL_BASE_COMPOSITION_PASS_NEW_DIALOG_REVIEW_PENDING
REFINE_OPTIONS_PASS = PASS_DISPLAY_ONLY
REFINE_RISK_CONFIRMATION_PASS = BLOCKED_NATIVE_RISK_PROJECTION
KAFRA_FUNCTIONAL_PASS = PASS_SOURCE_AND_ISOLATED_BROWSER
KAFRA_UI_FIDELITY_PASS = PASS_CANDIDATE_REGRESSION_USER_REVIEW_PENDING
KAFRA_APPEARANCE_SETTINGS_PASS = PASS_ISOLATED_BROWSER
UI_LIVE_ACCEPTANCE = NOT_RUN
FINAL_UI_GATE = NOT_REACHED

- node --test scripts/test-merchant-web.mjs scripts/test-refine-web.mjs scripts/test-kafra-web.mjs：54/54。
- test-krm-frozen-browser.mjs：1440×900 與 390×844，Merchant／Refine 共 4 組
  初始幾何／字體／間距／顏色比對一致；Refine selected／result 控制位置一致。
  result 動畫透過明列的 synthetic controller 注入，不能證明目前玩家能送出精煉。
- test-krm-release-browser.mjs：1440×1000 與 390×844，實際 index/app/CSS/模組。
  Merchant 多項列選取切換、數量 2、精確 SELL index 8、連點單 POST、沒有價格欄位；
  Refine 全 options 與祝福展示、風險未知 表單提交零 POST；Kafra 精確雙向移動、
  不確定結果追原 commandId、四造型設定與裝置保存、頁面無造型列；均符合本次斷言。
- Kafra presentation、index、Merchant controller、Refine contract/session 相對 e641eb62 無修改。
- materialize-krm-ui-reference-assets.mjs --check：48 個檔案 bytes/hash 檢查通過。
- 沒有啟動第二套遊戲 runtime，沒有部署、資料庫修改或 Native binary/source 修改。

## 本次候選視覺證據

EVIDENCE_ROOT = C:\Users\Administrator\.codex\worktrees\ci824-krm-release-v1\terminal-arpg\.local\krm-ui-finalization

DESKTOP_FINAL_VISUALS = integrated/1440-{merchant,refine,kafra}.png
MOBILE_FINAL_VISUALS = integrated/390-{merchant,refine,kafra}.png (390×844)
OPTIONS_VISUALS = integrated/{1440,390}-refine-options.png
SETTINGS_VISUALS = integrated/{1440,390}-kafra-settings.png
VISUAL_SCOPE = CURRENT_CANDIDATE_RENDER_WITH_SYNTHETIC_DATA

這些是本次實際候選產圖，非歷史預覽，也非完成所有 gate 的正式最終核准版。
同目錄 review.html 提供圖集；evidence-manifest.json 保存候選 SHA、來源 hash 與圖片 hash。
comparison.json 與 results.json 分別位於 browser/、integrated/。
原 .local/krm-ui-restoration 證據保持原狀。

## Checkpoint 範圍

FILES_CHANGED：
ops/ro-stack/dashboard/{merchant-frozen-ui.mjs,refine-frozen-ui.mjs,krm-frozen-shared.mjs,krm-frozen.css}；
scripts/{merchant-browser-fixture.mjs,test-krm-frozen-browser.mjs,test-krm-release-browser.mjs}；
docs/CURRENT_STATUS.md；本報告。

GIT_CHECKPOINT = 本報告首次加入的 release/ci824-m1-krm-services-v1 commit。
只 checkpoint 可獨立審查的選項呈現與 fail-closed 候選，整體精煉功能仍 BLOCKED。
截圖、runtime 媒體與測試輸出留在 ignored .local/assets，未加入公開 source commit。
Production 仍須使用者明確視覺核准及 Project Control 後續部署准入。
任何隔離 PASS 或本次 checkpoint 都不解除 deployment HOLD。
