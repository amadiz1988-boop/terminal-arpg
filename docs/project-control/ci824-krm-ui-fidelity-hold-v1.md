# CI824 KRM UI Fidelity Hold V1

> 歷史 audit。本次後續使用者已授權 Kafra 新配置；Merchant / Refine source 恢復
> 與部署未解除限制，以 [UI Restoration V1](ci824-krm-ui-restoration-v1.md) 為最新狀態。

REPORT_TYPE = DECISION_REQUEST
WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
CURRENT_PHASE = BLOCKED / UI_FIDELITY_RECONCILIATION
PRODUCTION_DEPLOYMENT = HOLD_UNTIL_PROJECT_CONTROL_ACK
UI_FIDELITY_ACCEPTANCE = NOT_ACCEPTED

本紀錄 supersedes `ci824-krm-forward-port-v1.md` 中任何將隔離操作測試解讀為
封版 UI 完整驗收的結論。既有交易測試結果保留，但不證明視覺一致性。
本輪只讀取來源、歷史派工、交接報告與既有截圖，記錄 HOLD；未啟動新的
Browser 驗收、未改動產品 UI、後端、Native、SQL、素材或 Production。

## 精確來源根目錄

- RELEASE_ROOT: `C:\Users\Administrator\.codex\worktrees\ci824-krm-release-v1\terminal-arpg`
- PROTOTYPE_ROOT: `C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-v1\terminal-arpg`
- REFINE_WIRING_ROOT: `C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-server-wiring-v1\terminal-arpg`
- PRODUCTION_ROOT: `C:\Users\Administrator\ghost-island-production\ro-stack`
- CURRENT_RELEASE_UI: `2a45b004c0a51152c99c4d59d7ce06fc53d1f6e0`

下列相對檔名均相對於明列根目錄；來源未從 Production 複製。

## Merchant provenance

USER_APPROVED_UI_FROZEN = YES

USER_APPROVED_REFERENCE:
使用者貼入的歷史派工
`C:\Users\Administrator\.codex\attachments\ec4928a6-3f8f-4998-91aa-09d17d7799b2\貼上的文字.txt`
明列「保留已接受的桌機／手機設計、動畫、語音與素材呈現」，並指定
`C:\Users\Administrator\Pictures\ROIMG\商人\ro_style\商人UI設計與部署交接報告-20260927.md`
為交接來源。此 YES 依據使用者的保留指令，不是因檔名含 prototype/preview。
它不代表 Production 部署核准。

REFERENCE_COMMIT = NO_COMPLETE_FROZEN_COMMIT。
報告明載 base/HEAD `2aefa4caf0ccfc6557d93f28c7e7f61eaaeb638e` 不含全部成品。
REFERENCE_FILES = PROTOTYPE_ROOT 下 `ops/ro-stack/dashboard/town-service-ui.js`
的 Merchant renderer/media、`town-service.css` 的 Merchant/common rules。
兩檔目前為 mixed dirty source；不能將該 HEAD 或整檔直接當作 Merchant 封版。

REFERENCE_ASSETS = PROTOTYPE_ROOT 下
`ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/`：

| 檔案 | SHA-256 | 本輪核對 |
| --- | --- | --- |
| merchant-loop.mp4 | 53c10ee702ce0778d8e53213b30cb5ba27036b5a492daca1c7d7637f284a17d4 | 與交接 manifest 相符 |
| merchant-poster.jpg | 730388401eb4220eafb4debddf474bf407f4adb06092439643eb0aef06882690 | 相符 |
| merchant-voice.mp3 | 705d17b9933f8217fb10e540f245020e4bfd60a6ce6e758b298b7d400c8cd033 | 相符 |

三檔仍在原位置；release checkout 的對應路徑全數缺少。
`merchant-ui.mjs` 也沒有影片、語音或原呈現 renderer，因此不能只補檔案。
素材私有發行身分尚未成立；既有私有 repo 的 Merchant/Kafra 命名路徑未找到
tracked entries，此項不等於已窮盡所有私有封裝內容。

REFERENCE_BROWSER_EVIDENCE = 交接報告中的既有桌機 1280×900、手機 390×844
與 446×912 紀錄；本輪讀取
`C:\Users\Administrator\Pictures\ROIMG\商人\ro_style\preview_mobile_wide.png`。
同目錄還有報告列出的 `preview_mobile_impact.png`、
`merchant-mobile-with-123.mp4`；本輪未重新播放影片或驗收音訊。

CURRENT_RELEASE_FILES = RELEASE_ROOT 下
`ops/ro-stack/dashboard/merchant-ui.mjs`、`merchant-ui.css`、
`index.html` 的 Merchant panel/tab/module；共用 `styles.css` 來自 release base。
UI 模組及 CSS 與 Web integration `a81b39233a041b6a5b9d3e80f475957e31bd0e0a`
的 Git blob 完全相同。

| VISUAL_DIFF | 已確認差異 |
| --- | --- |
| layout | 原桌機 L 型、手機人物/清單/道具欄；現版為獨立 panel 的純文字交易清單 |
| sizing | 原手機場景 640px、影片 16:9；現版沒有該場景和影片元素 |
| spacing | 原稿有玻璃視窗與場景定位；現版 merchant-content 0.75rem padding、line 0.4rem padding |
| asset | 三件商人媒體未接入；原道具格與圖片呈現不在現 renderer |
| typography | 原稿金色價格與暖色玻璃字樣；現版純文字名稱/數字，實際逐像素字體差異 NOT_MEASURED |
| controls | 原買賣頁籤、數量、合計、確定、關閉、聲音；現版更新、逐列購買/販售 1 個與檢查結果 |
| mobile | 原全景人物在上、清單中、道具格下；現版直列文字，既有兩張截圖可直接辨識 |
| animation | 原 8 秒循環、4.9 秒近景、6.7 秒退回、每次開啟一次完整語音；現版無對應程式 |

WHY_CHANGED = Web transaction integration 新增 functional panel，未攜入交接指定
的已接受 renderer/media；本 release 原樣納入該候選，未核對 frozen UI。

## Refine provenance

USER_APPROVED_UI_FROZEN = YES

USER_APPROVED_REFERENCE:
歷史使用者派工
`C:\Users\Administrator\.codex\attachments\d17bc6b8-bf8b-421a-ad25-c48ed7b28d7a\貼上的文字.txt`
要求「保留已接受的桌機／手機 UI、成功／失敗畫面、原廠精煉音效與視覺配置」。
指定報告
`C:\Users\Administrator\Pictures\ROIMG\SindriandBrok\FORGE_BROTHERS_REFINE_V1_REPORT.md`
明載使用者視覺、音效審核通過，並列出三格位置、按鈕、可收合清單、成功/失敗
與手機配置。`RW｜Refine Web Integration` 的使用者後續問句也要求按之前 UI 部署；
worker 自述新增控制不構成使用者授權改版。

REFERENCE_COMMIT = NO_COMPLETE_FROZEN_COMMIT。
原報告 base `2aefa4caf0ccfc6557d93f28c7e7f61eaaeb638e` 加三個未提交檔案。
`1f18315e3be8da9d0f3ad7379a56b18957c7538d` 為後續權威接線衍生 checkpoint，
當時仍記錄 PARTIAL_ASSET_GAPS；不能提升為完整視覺封版。

REFERENCE_FILES = PROTOTYPE_ROOT 下
`ops/ro-stack/dashboard/town-service-ui.js`、`town-service.css`、`town-service-assets.json`。
REFERENCE_ASSETS = 原 `forge-loop.mp4`、`forge-poster.jpg`、
`forge-success.jpg`、`forge-fail.jpg`；原廠槽位、精煉/再次/返回按鈕、警示圖、
`bs_refine_1.wav`、`bs_refine_2.wav`、`bs_refine_success.wav`、`bs_refine_failed.wav`。
私有整合身分為 `54929c86afac7396bfd4bf182af20727f4301c01` 的 Refine 24 件清單，
release 的 `refine-assets.mjs` 指向其 content-hashed URLs。

REFERENCE_BROWSER_EVIDENCE = 原交接第 7 節；本輪讀取
`C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-server-wiring-v1\evidence\prototype-mobile.png`。
該圖是歷史原型截圖，不能取代完整封版 state matrix。
CURRENT_RELEASE_FILES = RELEASE_ROOT 下 `ops/ro-stack/dashboard/refine-ui.mjs`、
`refine-ui.css`、`refine-assets.mjs`、`index.html`；交易接線另在 `refine-session.mjs`。
UI/CSS 與 integration `c6f7e95e03f6d9fb933a79fd41f61c6456315527` blob 相同。

| VISUAL_DIFF | 已確認差異 |
| --- | --- |
| layout | 原小地圖服務 surface；現獨立精煉 panel，新增下方服務/材料/祝福及工具列 |
| sizing | 新規則覆寫 container-type:size 為 normal、min-height:680px，frame width:100%、max-height:none |
| spacing | 新 options padding:12px/gap:8px，toolbar padding:8px，notice padding:10px |
| asset | 保留鍛造影片、結果圖及 hashed 資產映射；原再次/返回按鈕有 CSS/資產，但現 DOM 未建立；風險警示元素未建立 |
| typography | 增加服務、精煉方式、原始背包格等文字；完整字體/字級視覺差 NOT_MEASURED |
| controls | 原清單 toggle 可收合、再次精煉/返回；現 toggle 為無 click handler 的 div，缺再次/返回，新增 select/checkbox |
| mobile | 保留部分 520px rules，但外層覆寫及新增 controls 改變整體高度/捲動與層級；歷史及 release 截圖不是相同狀態，不作像素 PASS |
| animation | 保留循環與重擊/結果圖特效；原三次敲擊、結果後再次/返回生命週期未完整保留，REFINE_SOUND 常數仍在但無播放呼叫；未重新做影音驗收 |

WHY_CHANGED = 為 authoritative options 建立新 mount DOM 與額外 CSS overrides。
後端欄位接線需求未授權變更 frozen composition；保留場景圖不等於保留整套 UI。

## Kafra provenance

USER_APPROVED_UI_FROZEN = UNKNOWN
USER_APPROVED_REFERENCE = 【資料不足，無法確認】精確的使用者核准紀錄及版本綁定。
使用者目前已明確指出與討論版本不一致；此訊息不自行綁定某個歷史提交。

REFERENCE_COMMIT = `6016b03cc4cd05a2b932f3445cf65092b3f3b5f1`
（標題 `checkpoint accepted town service UI preview`，僅為查核線索；commit 作者
使用 accepted 字樣不足以單獨證明使用者核准）。
REFERENCE_FILES = 該提交的 `ops/ro-stack/dashboard/town-service-ui.js`、
`town-service.css`、`kafra-themes.mjs`、`kafra-themes-manifest.json`、
`town-service-assets.json`；settings/入口另涉及 `index.html`、`town-service-zones.mjs`。

REFERENCE_ASSETS = PROTOTYPE_ROOT 下 `ops/ro-stack/dashboard/assets/kafra-themes/`，
ORIGINAL 10、COMIC 8、KID 10、MLF 9，共 37 張 PNG；本輪 37 檔均存在並計算
output SHA-256，release 對應路徑為 0/37。原 manifest 記錄 BMP source hashes；
本輪未重做 BMP 轉換來源鑑識。另有原倉庫分類 tab_item 圖及道具圖示。

REFERENCE_BROWSER_EVIDENCE = UNKNOWN，未找到可綁定此候選且具使用者核准的截圖。
CURRENT_RELEASE_FILES = RELEASE_ROOT 下 `ops/ro-stack/dashboard/kafra-ui.mjs`、
`kafra-ui.css`、`index.html`；UI/CSS 與 integration
`7cc06ff033d7977ab68f3a5451d0b904e88f6269` blob 相同。

以下為與歷史候選來源的差異，不標成與已核准封版的定量比對：

| VISUAL_DIFF | 已確認差異 |
| --- | --- |
| layout | 舊候選為背景人物、左倉庫與道具格；現桌機雙欄 inventory/storage 文字列表 |
| sizing | 舊 storage window 260px、手機 min(206px,54%)；現 repeat(2,minmax(0,1fr)) grid |
| spacing | 現 columns gap:16px、line gap:8px/padding:10px 0，取代舊場景定位與道具格 |
| asset | 主題 manifest/module、37 張圖、背景/人物 DOM 與原分類 tab 未整合 |
| typography | 現列出完整欄位/身分等資訊，與原短名稱/數量列表不同；像素字體差 NOT_MEASURED |
| controls | 原候選分類 tabs、道具格、數量 dialog、theme settings；現每列數量+存入/領出、更新/檢查 |
| mobile | 舊候選左上倉庫、右人物、下方道具欄；現 600px 以下單欄堆疊 |
| animation | 舊主題每次 open 才輪換下一圖，同次 session 不輪播；現沒有主題/輪換流程 |

WHY_CHANGED = Kafra Web integration 新建交易呈現模組，未帶入歷史倉庫呈現來源；
凍結參考版本的認定仍未完成。

## 原因分類及責任

| 原因選項 | Merchant | Refine | Kafra |
| --- | --- | --- | --- |
| A semantic forward-port | YES，integration 改用新 panel；release 照收 | YES，integration 重建 mount/controls；release 照收 | YES，integration 改用新 renderer；release 照收 |
| B Production CSS inheritance | 共用 window/button 基底繼承，但不足解釋影片 DOM 缺失 | 另有明確服務 CSS overrides；不能全歸因共用 CSS | 共用基底加新 kafra grid；不足解釋主題 DOM 缺失 |
| C missing asset | YES，3 個媒體未攜入 | 保留 24 件映射；本輪未驗證完整發行交付 | YES，37 張圖及主題依賴未攜入 |
| D prototype substituted for frozen UI | 未發現載入 preview fixture；替代品是 functional panel | 不以 prototype 候選等同封版 | 封版身分 UNKNOWN |
| E whole-file conflict resolution | 此 UI/CSS 無此證據，blob 原樣 | blob 原樣 | blob 原樣 |
| F intentional redesign | 動機 UNKNOWN；客觀 DOM/呈現替換成立 | 動機 UNKNOWN；明確新增視覺控制與外層覆寫 | 動機 UNKNOWN；客觀 renderer 替換成立 |
| G unknown | 封版完整 bytes/commit 綁定 | 封版完整 bytes/commit 綁定 | 核准紀錄、封版綁定、Browser reference |

ROOT_CAUSE = 功能交易候選被當作 UI 整合完成；release gate 只驗操作、無水平
溢出與頁面錯誤，缺少 approved-reference/完整 visual-state 比對。本 release
owner 沒有阻擋這個缺口。既有測試沒有證明影片、配音、原主題或完整控制保留。

六個 service UI/CSS blob 均與各自 integration SHA 相同，證明差異已存在於
輸入候選，release 未修復也未辨識；不能推論成 dirty shared root 覆蓋或
Production 部署工具造成丟圖。

## 本輪來源快照與 Production

2026-09-28T01:02:43+08:00 唯讀核對：

- PROTOTYPE `town-service-ui.js`: SHA256 `d10c4d067fe5a532d753aef01d6fb660967e9f576628d1cfd0b741113c0cfa92`
- PROTOTYPE `town-service.css`: SHA256 `b9662cf1c3977cb92d3f06bc93a7a66057e77c95481031231dd919a42bfd9e11`
- PROTOTYPE `town-service-assets.json`: SHA256 `bfbbfe6c01bab844f0f42f3b90c62ec1ae011a20ad819e48a0c0a99f697caff5`
- 上述是本輪觀察到的 dirty bytes，不能倒推成歷史核准時間的完整檔案。
- Production deployment-state Web `3b9a02c97befd301b72ecbbe48eb603106181ed6`，Native `ac00001cb53bb013e52712329bbfae4539739380`，drift `CLOSED`，lease absent。
- 本 KRM release `2a45b004` 未部署，Production 未由本工作線修改。
- 此輪未重新全面 hash Production，也未以 deployment-state 宣稱 Browser/health PASS。
- 原始核對 JSON: RELEASE_ROOT 下 `.local/krm-release/ui-fidelity-audit.json`。

## Decision request

SOURCE_CHANGE_REQUIRED = YES，UI presentation restoration + authoritative wiring only
SOURCE_CHANGED_THIS_HOLD = DOCUMENTATION_ONLY
BACKEND_TRANSACTION_ROLLBACK = NO
PRODUCTION_CURRENTLY_MUTATED = NO_BY_THIS_WORKLINE
ROLLBACK_REQUIRED = NO_FOR_THIS_KRM_RELEASE
PROJECT_CONTROL_DECISION_REQUIRED = YES
ARCHITECTURE_INCOMPATIBILITY = UNKNOWN，尚未證明不能共存

NEXT_MINIMAL_ACTION:

1. 將 Merchant/Refine 已核准交接的視覺 state 與 exact source hunks/assets 綁定，
   保留上述 mixed dirty source 原件。禁止把 base HEAD 或衍生 candidate 當成完整封版。
2. 補齊 Kafra 使用者核准紀錄與 exact reference。既有 6016b03c 只作待核對線索，
   不要求使用者重新設計，也不把現行 Production 當替代設計。
3. provenance 完整後，依 frozen composition 原樣恢復，僅接現有 controller、
   request、receipt/readback 與 loading/error；逐一列出需要改動的 frozen visual
   欄位。任一無法共存項須 PC 決策，不自行改版。
4. 修復後的對照需涵蓋 desktop/mobile、open/close/reopen、pending/reject/result、
   Merchant camera/voice、Kafra theme/rotation、Refine collapse/again/return；此表是
   後續驗收條件，本 HOLD 未宣告 Browser PASS。
5. Production 部署等待 Project Control ACK。原先 Native successor admission 阻擋
   同樣保留，不因本次 UI provenance 報告解除。

READY_FOR_DEPLOYMENT = NO
PRODUCT_DONE = NO
