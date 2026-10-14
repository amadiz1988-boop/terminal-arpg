# G106 已選呈現整合與發布準備

範圍：在 20bec6c1afdc56a565bd297ed89b77bb8c632005 上語意整合已選 93dbeeb4b89bbe5c4445ecd8f6f6a6fc62a86161，完成直接測試、隔離 Browser、素材差異與本機發布候選。正確性等級；沒有 Production、Native、真實 DB、發布 ref、lease 或 sealed evidence 變更。

授權：PC_G106_SOURCE_PREP_COMMIT_20261007_V1，owner G106_PRESENTATION_INTEGRATION_20261007 epoch 1。帳號音量追加來源依 PC_G106_MASTER_VOLUME_SOURCE_DEPENDENCY_20261007。正式採用、私有素材發布及 Production 操作仍由 PC 處理。

## 實作與驗證

保留 G112 背包五分類與桌機 5 排／手機 3 排、G104 即時 loading 與確認回讀、轉職技能點阻擋與 readback 事件。加入已選卡片與 Valkyrie 影片、效果、共用喇叭與縮小控制；原 15 秒輪盤參數保持。帳號 masterVolume 預設 100，限制 0..100，省略保留目前值，沿用帳號 preferences 與 cache。

來源測試：`node --test scripts/test-master-volume-preferences.mjs scripts/test-card-synthesis-reveal.mjs scripts/test-card-synthesis-effects.mjs scripts/test-card-synthesis-web.mjs scripts/test-job-change-service.mjs scripts/test-world-tree-service-core.mjs scripts/test-merchant-web.mjs scripts/test-kafra-web.mjs scripts/test-refine-web.mjs`。BB_CARD_SYNTHESIS_ROOT 指向已接受的本機解包目錄。Node 摘要 72 PASS、0 FAIL；其中 preference source VM/SQL adapter 有 7 項檢查，無真實 DB 執行。

隔離 Edge Browser：`scripts/test-g106-presentation-browser.mjs` 使用既有 fixture，1440×900 與 390×844。job/shared/card 三組各 5/9/3 項 PASS，各組包含重用的素材 HTTP 檢查，數量不加總為獨立案例。涵蓋影片解碼、volume/mute、帳號重載、非相鄰重複影片、縮小、商人背包分類及排數、8 輪盤、loading、確認結果與 ducking。桌機等待完整結果，手機點擊略過。20 個素材 MIME 與 6 支 MP4 的 206 使用抽取的實際 Dashboard serveMediaRange，仍屬隔離 HTTP。

證據根目錄：`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a11573-8fe3-7531-af21-116fa5af67b0`。重播環境在 `run-browser.ps1`；結果為 `tests-final.log`、`browser-job-results.json`、`browser-shared-results.json`、`browser-card-results.json`。早期 FAIL 日誌保留，最終結果以這三份檔案為準。

## 素材與可執行準備包

素材基線 `0c85ee3543c89a894aced7578d2d120d7bf33510`，manifest SHA256 `10ed01ef9dd5fbaaf8baa2baabbbdcce28df93c439e58e6a44c4029dd9db3ac8`，metadata SHA256 `5e15ead058b2bb2542fa590f0bd50eb896f98b47217d516e901d364bee926596`。來源與 staged bytes 已比對；未修改基線 consumer。

729 項候選素材全部 hash 檢查，沿用 709 項，增加 20 項，替換及移除均 0。增加 34,069,830 bytes；其中包含選定 12 項新服務素材及卡片影片／效果直接相依。合併 manifest 6771 → 6791，SHA256 `94f786d9564fe218ee14b3683dbedad2551d799c00b533d089e096caa7c09272`，tree `13334a8e992b3867fd76dee170ffc4ca8ff11092506632c21dd666b639b2477e`。Pinned 90b1d4bcee4ea8c6696a1170b3b0a2c2fff6f191 materializer validateManifest/inspectAssets 通過；候選契約非正式准入。

證據根的 `prepare-release.mjs` 是可執行的本機候選組裝程式，執行 `node <evidence-root>/prepare-release.mjs`。要求 clean source，從目前正式 Web 基線 4259c5ff2e9ff3bdf026f1a26c2c4ad1cc0d11ea 計算精確 Web 差異，包含 20bec 背包修正；先執行容量 guard，再複製精確 Web 差異與 20 項素材至 `release-candidate`。既有輸出會拒絕覆寫。`candidate.json` 保存 source SHA、路徑、大小與 hash；`release-candidate-check.json` 保存 readback。它不呼叫部署或服務管理。所有二進位素材只留私有候選，不進 public Git。

既有 729 項 materializer temporary tree 已 finally 清理，回收邏輯大小 131,171,194 bytes。發布候選只保留交付成品、receipt/source identity/test evidence，沒有 build intermediates、整份 runtime 或 predecessor 複製。容量計畫與結果留在證據根。

## 帳號資料庫相依與正式發布順序

來源 SQL：`ALTER TABLE web_preferences ADD COLUMN IF NOT EXISTS master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100;`。新表宣告 InnoDB；現行真實 engine、MariaDB 版本、資料列數、metadata lock、DDL 演算法與時間成本均 NOT MEASURED。欄位對既有表追加在尾端，查詢／寫入使用明列欄名；舊程式忽略新欄位，既有偏好與角色資料保持。

正式採用前由 release owner 唯讀確認 engine/version/schema、表大小、長交易與 lock，以及 staging/rollback 空間。未確認時不得假設 instant DDL。執行 schema 變更需另有 DB/Production 授權與適用維護時段；本次沒有執行 SQL。既有啟動流程含冪等 schema upgrade，新服務啟動前需已核准這項直接相依。

PC 正式採用順序：

1. 核對本 checkpoint、candidate 精確清單及現行正式基線，發布 authorized GitHub ref；語意追加 candidate registry，保留共用 registry 原內容。
2. 對私有素材發布新 SHA，產生正式 metadata 與 consumer contract，保留全部 6771 項基線與新增 20 項；現行 authority/tooling 由 owner 採用，禁止拿 candidate-only contract 當正式批准。
3. 依目前基線做 manifest-driven 唯讀 precheck，確認 source/drift、容量、單一 owner lease、精確 rollback preimage 與 schema 相依。
4. 經授權後由 `deploy-dashboard-manifest.ps1` 與 `dashboard-service.ps1` 完成 Web 發布；本包沒有直接 copy Production 或 Native restart 指令。
5. 驗證真實帳號 preferences 讀寫及重登入、五個服務控制項、桌機／手機、卡片真實確認結果與完整動畫、轉職 readback、背包分類與排數。保存 live receipt 與 exact SHA。

回復：使用正式 manifest runner 的精確 Web preimage；新增素材無替換前像，可保留為無引用檔案，若清理由 owner 的精確清單處理。保留 additive master_volume，舊 Web 可讀其已知欄位；不 DROP、不還原整份 DB、不變更 Native。新 schema DDL 的鎖成本及實際回復時間待真實 precheck。

## Review 處置與交付邊界

| 發現 | 處置 | 證據／理由 |
| --- | --- | --- |
| 已選 master volume 只有本機值 | FIX_MINIMAL | PC 明確批准既有帳號 preferences 追加來源，7 項隔離測試 |
| soundEnabled 未控制服務影片、Kafra gain 未更新、商人人聲略過播放中音量 | FIX_MINIMAL | Browser 先重現後驗證 mute/gain；只改共用音訊接線 |
| Browser fixture reload 重複點擊與量測 JSON 溢出 | FIX_MINIMAL | 等待實際可見入口，fixture output 換行；產品版型未改 |
| 虛構 cache 外部 mutation 測試假設 | NO_FIX | 無產品呼叫證據；保留既有 cache 語意，撤掉不適用斷言 |
| 正式素材發布、DB lock/cost、live 玩家驗收 | RETURN_TO_USER | 交回 PC 的 release authority，未授 Production scope |

SOURCE_PASS = YES
ISOLATED_BROWSER_PASS = YES
LIVE_ACCEPTANCE = NOT RUN
PRODUCTION_TOUCHED = NO
PRODUCT_DONE = NO
RETURN_STATE = FINAL_RETURN_PENDING_PC_ACK

G112 product/Browser/human 驗收、516/52/413 准入、150039 補給資金及 35 角色驗收保持 OPEN；本工作不繼承其技術結案作為玩家 PASS。
