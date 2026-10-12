# MAINLINE INTEGRATION PLAN

> 本文保留原規劃調查快照；「未 commit／未執行」描述當時調查狀態。B01 的核准、整合差異與驗證以 G8L-156 PR、CONTROL_LOG 及條款異動清單為準，其餘批次尚未由本任務執行。

日期：2026-10-12。狀態：只讀分析與整合建議，等待使用者決定；本文件未 commit。

## 結論與範圍

建議以目前 `origin/main` 為起點，保留其既有能力，再逐項引入 backup 與 A/D 分支仍有價值的差異。禁止以 backup 整樹替換 main，也不建議一次 merge 84 個分支。來源分支是取材範圍，不等於全分支均核准合入。

本次只執行 Git 讀取、ls-remote、提交/檔案/祖先及部分 patch 等價比對，唯一產出是本文件。未 fetch、merge、rebase、commit、push、刪除、建立分支/worktree，未測試或部署。

## 1. 固定比較基準

- origin/main：`94604916a769909d0bd36ee9962748f3a8e3e206`。
- origin/backup/post-exit-web-auto-20261012：`50df8f4b4577cb46c939801c9213f65dc1f31f5c`。
- 本機 main / merge-base：`265c1f7b8f08601cd68517d64c36aacf57aa6e9d`；本機 main 落後 origin/main 218 個提交，沒有自己的額外提交。
- 84 個 A/D 來源 ref 的 ls-remote SHA 與本機 origin refs 本次核對全部一致。原始 A37/D47 是 worktree 分類，並非功能完成度或整合資格。
- main 相對共同基準改動 1588 個路徑，backup 改動 2616 個路徑，交集 861 個。main-only 218、backup-only 373 指提交祖先差異，不能當成 591 個獨有功能。
- Native repo 獨立於 Web：`C:/Users/Administrator/source/ghost-island-rathena`，目前 `codex/g8l108-direct-job-native` / `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`。Native 合約需配對審查，不能將 Web 內舊 C++ 副本當 canonical。

### 各側需保留的修改

| 側別 | 提交證據 | 有價值的差異與處置 |
| --- | --- | --- |
| main | 3b9a02c9、511a47ee、94604916 | Player-safe gameplay lifecycle log 與 owned Web-only successor gate；整合新 log/tool 時保留現行行為 |
| main | c514feca、b926868c、8d2d4ca3 | farm teleport lifecycle、地圖 admission、攜帶 supply policy；不可被較舊 planner 覆寫 |
| main | c5942b4f、31ce4910、ae2b8c36 | Settings Save blur、唯讀 attack strategy、舊 threshold 遷移；HUNT V3 接入仍須回歸 |
| main | 0311d6ee、829e59dd、a943c3f5 | PS5 相容 stop/resume 與 applied receipt reconciliation；exact CI824 身分是歷史證據，不泛化成新批准 |
| main | 53b57800、e5f0f466、aea9b036 | MariaDB nullable default、inventory maintenance schema/settings；保留資料相容性 |
| main | 3c1ff5b6、89d6821a、5f9a54cd | 已存在 UI theme 與私有素材發布契約；新 UI 決策解除原廠樣式，不代表刪除這些功能 |
| backup | ef822386、eb59b111、50df8f4b | AGENTS 拆分、結構預算、原廠 UI 規則退休；優先取最小文件差異 |
| backup | 65dfc175、cb54ed4e、e1a1fef0 | Action Trace、synthetic scenario、debug registry；先提供後續整合驗收工具 |
| backup | 218d1d2a、791d51bd | Discord OAuth linking、DB pool/lean session；與後續 G104/G129 比對 |
| backup | 7f96d6ad、024b4436、d7f2ab0a、62dcf641 | multimodal planner、relocation、canonical route/parity；與 main 的後期 farm lifecycle 有重疊，保留語意所需差異 |
| backup | d00c4b3b、2614fb15、cb8c9fd1 | mandatory supply、settings 與 skill516；需和 HUNT/Native 最近 source 配對，避免回退 |
| backup | b6b90b7a、b090fdee、1dbc1903 | 拍賣/mail guarded receipt 與持久化準備，尚須分層驗收，不能推定已可正式交易 |
| backup | ab36869c、6d814e37、02847d0e、c97942be | backup prototype、server-manager 呈現與 capacity plan；按功能分拆，不直接引入整包工具 |
| backup | b5a5378c、9300cf98、9a21f414 | Life director/social sandbox/proximity shadow；預設保留研究/隔離功能，產品啟用待確認 |

兩側功能名稱相同不代表內容相同；此表以提交與檔案證據定位保留對象，沒有把未實測功能寫成已驗收。backup 的 f1534c11/44a360ac 曾涉及第二測試 runtime，與目前 single-runtime 規則衝突，明確不帶入現行政策。

### 主要衝突與缺檔風險

- `ops/ro-stack/dashboard.mjs`、`dashboard/app.js`、`index.html`、`package.json` 為跨批熱點。採同一整合 owner 串行處理，每批驗收後才進下一批。
- `AGENTS.md` 主題拆分不能以 main 舊全文覆蓋；原廠 UI 限制已取消，ro-asset-index 恢復仍待確認。
- backup 相較 main 缺少 `docs/ro-asset-index/items.json`、`equipment.json`、`maps.json` 及兩版大型 runtime assets manifest。報告把缺檔視為整合風險，不授權刪除 main 內容。
- 861 個同時改動路徑是衝突候選集合，未執行 merge 或 merge-tree，沒有宣稱已知精確文字衝突數。
- 目前 canonical 工作樹仍有其他 dirty/untracked 内容，均不在已推送 SHA 中。307 個排除素材仍只留本機；來源不可重建的部分不可假設 main 已完整。

## 2. 批次規則與退回方式

每批只承載一項可觀察行為，目標 1–3 個功能提交、最多 12 個非生成程式/測試檔；超過時先按 contract → implementation → presentation 拆子批。大型索引/manifest 單獨批次，不用刪檔壓小。實際功能仍跨過上限時，該列只是批次家族，不可整列一次合入：B04 按 archive cap／retirement 分開，B05 按 adopt／savepoint restore 分開，B18 按 Kafra／Refine／特效分開，B24 按 mail store／receipt service／entry UI 分開，B26 按一轉／洞窟／二轉分開，B28 按 types+identity／needs+permissions／behavior+simulation 分開，B29 按 ledger／model migration 分開，B30 按 intent／affect 分開。每個子批需獨立測試與可退回提交，未就緒 consumer 維持未接線。下表的多個來源 ref 代表候選來源集合，只取列明的功能，禁止把來源分支全部歷史一次合入。

建議後續經授權在現有適合的 worktree，以 origin/main 為整合目標：對無重疊的原子提交考慮 cherry-pick；重疊或混雜 snapshot 則按 hunk 做最小語意移植。這是未執行的方案，並非本次操作。每批記 source SHA、整合 SHA、測試證據與保留/不帶入差異。

每批完成後建立單獨可 revert 的普通提交或單一功能 merge commit，再推 main；退回使用新增 revert commit，不 force/reset/rebase。DB migration 採相容 additive/expand-contract，獨立資料復原計畫；含 destructive schema 或不可逆交易的候選，在復原方式未確認前不合入。Production rollback 與 source revert 分開處理。

所有批次共通：檢查 diff、lint/型別及受影響測試；node .mjs、PowerShell .ps1、專案 runner 的 .test.ts 依各來源既有命令執行。Browser/live 測試在合法 fixture 與既有 canonical runtime 執行；本報告列出的測試尚未執行。

## 3. 整合順序與各批驗收

### B01 規則與主線工作契約
- 來源：R00；依賴：無；風險：低。
- 範圍：僅移入已確認的精簡規則、原廠 UI 退休與結構預算，排除已取消 Cursor 指令及第二 runtime 舊授權。
- 衝突候選：`AGENTS.md、docs/project-control/agents-*.md、package.json、.githooks/pre-commit`。
- 測試：`scripts/check-structure-budget.mjs`。
- 驗收：規則與連結檢查，現行 single-runtime 條款保留。

### B02 測試診斷底座
- 來源：R00、R39；依賴：01；風險：中。
- 範圍：選 Action Trace 與 synthetic runner 的必要差異；舊 Native C++ 副本只作比對。
- 衝突候選：`docs/debugging/debug-tool-registry.json、scripts/lib/player-scenario/*、package.json`。
- 測試：`scripts/test-player-action-trace-foundation.mjs`；`scripts/test-service-scenarios.mjs`。
- 驗收：最近合法 fixture 可建置及清理，無第二 runtime。

### B03 私有素材與生成資料契約
- 來源：R00、R67、R68；依賴：01；風險：高。
- 範圍：.gitignore 與私有 materialization 分開審核；保留 main 已有資料，禁止把 backup 的缺檔當刪除需求。
- 衝突候選：`public/ro/client/manifest.json、docs/ro-asset-index/*.json、docs/project-control/web-runtime-assets-manifest-v1.json`。
- 測試：`scripts/test-ro-skill-icons.mjs`。
- 驗收：從既有合法來源重建，逐檔 hash 及缺失清單；307 本機素材不自動納入。

### B04 發布封存容量與 predecessor
- 來源：R81、R55、R57；依賴：01,03；風險：高。
- 範圍：只取 bounded predecessor/cap/retirement 修正；不攜帶已過期 exact candidate allowlist。
- 衝突候選：`ops/ro-stack/krm-release-bundle.mjs、krm-private-asset-gate.mjs、krm-executor-contract.mjs`。
- 測試：`ops/ro-stack/tests/test-krm-seal-binding.mjs`；`ops/ro-stack/tests/test-krm-retirement-admission.mjs`。
- 驗收：兩代封存大小有界、保留舊證據引用，失敗 fixture 不遺留副本。

### B05 Native adopt、savepoint 與 recovery
- 來源：R81、R53、R54、R60；依賴：02,04；風險：高。
- 範圍：獨立整合 adopt/restore receipt 契約；既有 lease、source、drift 保持，不重播歷史 Production 命令。
- 衝突候選：`ops/ro-stack/krm-release-executor.mjs、krm-release-precheck.mjs、krm-v2-authority.mjs、krm-recovery-build.mjs`。
- 測試：`ops/ro-stack/tests/test-krm-g112-release-consumers.mjs`；`ops/ro-stack/tests/test-krm-recovery-build.mjs`。
- 驗收：mock/scoped regression 驗證失敗復原、truthful partial acceptance；發布另行驗收。

### B06 Windows launcher 與啟動證據
- 來源：R51、R17、R08；依賴：02,05；風險：高。
- 範圍：保留 main PS5 相容 stop/start；提取 started-at 格式與 canonical map-only lifecycle。
- 衝突候選：`ops/ro-stack/deploy-dashboard-manifest.ps1、job-breakaway-launch.ps1、ro-stack.ps1`。
- 測試：`ops/ro-stack/tests/test-dashboard-started-at.mjs`；`scripts/test-ro-stack-map-lifecycle.mjs`。
- 驗收：先隔離程序模擬；真重啟須另外核准與既有唯一 runtime 流程。

### B07 Admin ingress 與身分安全
- 來源：R74、R44、R47、R70、R73、R75、R76、R77、R78；依賴：02；風險：高。
- 範圍：以現行 Access 邊界整合，舊 public boundary patch 比對後僅保留缺失斷言。
- 衝突候選：`ops/ro-stack/dashboard.mjs、support-session.mjs、ops-control-plane.mjs`。
- 測試：`scripts/test-public-admin-boundary.mjs`；`scripts/test-player-web-plane-isolation.mjs`。
- 驗收：Player/support 禁讀 Admin，無憑證 loopback probe 403，合法 Admin 能用。

### B08 Player OAuth 與 session
- 來源：R50、R52、R83、R00；依賴：07；風險：高。
- 範圍：保留 linking/registration 與 token throttle；排除其他 HUNT/UI 差異。
- 衝突候選：`ops/ro-stack/dashboard.mjs、dashboard/app.js、認證 session 模組`。
- 測試：`scripts/test-player-oauth-flows.mjs`；`scripts/test-web-auth-session.mjs`；`scripts/test-web-auth-throttle.mjs`。
- 驗收：合法登入、錯誤 session、連結流程及 Browser 重整。

### B09 read model 與 DB 診斷
- 來源：R05、R07、R35、R19；依賴：07,08；風險：高。
- 範圍：只取 authoritative read model/ownership 缺口，拒絕恢復 OpenKore runtime adapter。
- 衝突候選：`ops/ro-stack/dashboard-db.mjs、dashboard.mjs、ops-agent/operator-ownership.mjs`。
- 測試：`scripts/test-dashboard-db-metrics.mjs`；`scripts/test-ops-agent-ownership.mjs`。
- 驗收：DB 斷線與 ownership 不混淆，fixture/readback 一致。

### B10 Observatory telemetry
- 來源：R18、R37、R05；依賴：09；風險：中。
- 範圍：先 telemetry producer/aggregator，再獨立 Admin 呈現，不整包覆蓋 dashboard。
- 衝突候選：`ops/ro-stack/web-experience/*、dashboard/admin/observatory.js、dashboard-service.ps1`。
- 測試：`ops/ro-stack/web-experience/test-production-telemetry.mjs`；`ops/ro-stack/web-experience/test-telemetry-aggregator.mjs`。
- 驗收：驗證事件去重、保留期限、Admin 看板；Producer 與 UI 分開小提交。

### B11 導航 authority 與地圖資料
- 來源：R71、R40、R41、R42、R00；依賴：03,09；風險：高。
- 範圍：保留 main 原生路由邊界，僅補 multimodal/weighted route 缺口；stage4 snapshot 逐 hunk 比對。
- 衝突候選：`ops/ro-stack/persistent-agent/relocation-policy.mjs、relocation-command-surface.mjs、canonical-route-*.mjs`。
- 測試：`ops/ro-stack/persistent-agent/test-relocation-policy.mjs`；`ops/ro-stack/persistent-agent/test-canonical-route-capability-filter.mjs`。
- 驗收：同圖、跨圖、不可达、無進度停止；舊 planner 不建立第二權威。

### B12 世界樹 service 與回復契約
- 來源：R59、R58；依賴：09,11；風險：高。
- 範圍：以 G112 source 差異核對 saved hub/manual intent，保留 main 現有 farm supply policy。
- 衝突候選：`ops/ro-stack/dashboard.mjs、dashboard/service-entry-session.mjs、kafra-surface.mjs`。
- 測試：`scripts/test-g112-supply-hub.mjs`；`scripts/test-g112-manual-rainbow-intent.mjs`。
- 驗收：設定目標、手動切換與供給回復意圖保持一致。

### B13 HUNT safety、WEIGHT 與補給恢復
- 來源：R16、R52、R43、R56、R06；依賴：11,12；風險：高。
- 範圍：提取 deferred restore、重量投影、同圖啟動；Native 行為須對照獨立 Native repo，Web PASS 不代表修好 combat 卡態。
- 衝突候選：`ops/ro-stack/dashboard.mjs、dashboard/hunt-settings*、persistent-agent/web-canary.mjs`。
- 測試：`scripts/test-hunt-deferred-restore.mjs`；`scripts/test-hunt-live-weight-projection.mjs`；`scripts/test-native-supply-config-execution.mjs`。
- 驗收：TEST_PLAYER 待機→設定地圖→觸發補給→世界樹→補給完成→回設定地圖 combat；確認提示文字及動畫後無長黑畫面。

### B14 CR 合法 fixture 入口
- 來源：R52；依賴：02,07,13；風險：高。
- 範圍：只整合具名測試身分的 setup/restore 與 Native item counts，保留 production 身分隔離。
- 衝突候選：`ops/ro-stack/cr-supply-config-test.mjs、dashboard.mjs`。
- 測試：`scripts/test-cr-supply-config-test.mjs`；`scripts/test-test-fixture-command.mjs`。
- 驗收：直接配置補給條件；前後快照及 restore；CR1 賴清德、CR2 蕭美琴先工具再 Browser。

### B15 玩家 Log 新鮮度與戰鬥權威
- 來源：R16、R52、R83；依賴：09,13；風險：中。
- 範圍：在 main lifecycle log 上取 bounded history catch-up 與 G126 presentation 差異。
- 衝突候選：`ops/ro-stack/player-gameplay-log.mjs、dashboard/app.js`。
- 測試：`scripts/test-player-gameplay-log.mjs`；`scripts/test-player-combat-authority.mjs`。
- 驗收：歷史追補不壓住即時事件，map/PA phase 呈現一致。

### B16 Merchant 分類與查詢
- 來源：R63、R59；依賴：12,13；風險：中。
- 範圍：以 f35 分類為候選，比對舊 G112 bag 類別，保留 Native 商品交易 authority。
- 衝突候選：`ops/ro-stack/merchant-category-projection.mjs、dashboard/merchant-ui.mjs、dashboard.mjs`。
- 測試：`scripts/test-merchant-category-cache.mjs`；`scripts/test-merchant-category-integration.mjs`。
- 驗收：分類、快取失效、背包刷新與正式交易 delta。

### B17 精煉材料掉落與 Zeny 記錄
- 來源：R61；依賴：09；風險：高。
- 範圍：只取材料 drop preservation 與索引 overlay；Native inline Zeny 設計列跨 repo 依賴，不在 Web 端補帳。
- 衝突候選：`scripts/mob-zeny-drop/rules.v1.json、docs/ro-asset-index/*`。
- 測試：`node scripts/test-mob-zeny-drop.mjs`，來源 522dad44 同時修改規則及此測試。
- 驗收：經濟守恆與精煉材料記錄；對同卡 indexed overlay 另按 5f2170d5 的實際測試範圍補驗。

### B18 Kafra/精煉既有服務 UI
- 來源：R79、R45、R48；依賴：12,16,17；風險：高。
- 範圍：先服務契約，再手機物品呈現；forge film 與 BBOnline 特效為下一個獨立純呈現小提交。
- 衝突候選：`ops/ro-stack/dashboard/card-synthesis-ui.mjs、kafra-ui.mjs、refine 視窗`。
- 測試：`scripts/test-kafra-web.mjs`；`scripts/test-refine-web.mjs`；`scripts/test-card-synthesis-web.mjs`。
- 驗收：精確物品身分、欄位/slot、Native receipt、desktop/mobile Browser。

### B19 玩家服務延遲修正
- 來源：R49；依賴：18；風險：中。
- 範圍：提取早顯示視窗與重用 readback；保留 authoritative transaction 成功判定。
- 衝突候選：`ops/ro-stack/dashboard/merchant-ui.mjs、card-synthesis-ui.mjs、kafra-surface.mjs`。
- 測試：`scripts/test-card-synthesis-web.mjs`；`scripts/test-merchant-web.mjs`。
- 驗收：量測 click→可見回饋、完成 receipt；相較整合前同條件測量。

### B20 登入與角色選擇
- 來源：R65、R38；依賴：03,08；風險：中。
- 範圍：以已確認 lo-fi/角色陰影為候選；review branch 的資產 byte snapshot 只作比對。
- 衝突候選：`ops/ro-stack/dashboard/app.js、index.html、ro-ui-kit.css、styles.css`。
- 測試：`scripts/test-login-ui.mjs`。
- 驗收：desktop/mobile 登入、角色選擇、比例、來源 manifest；無原廠 UI 樣式要求。

### B21 世界地圖提示與繁中顯示
- 來源：R58、R31、R32、R30；依賴：11,13；風險：中。
- 範圍：保留最新 cooldown/rejection/labels，早期 header/minimap 只取仍缺的功能，外觀不回退。
- 衝突候選：`ops/ro-stack/dashboard/world-map-grid.js、attack-skill-profile.mjs、app.js`。
- 測試：`scripts/test-rainbow-world-map.mjs`；`scripts/test-m1-attack-skill-profile.mjs`。
- 驗收：開啟期間 cooldown 刷新、繁中名稱、可達性、Browser。

### B22 Odin server timeline
- 來源：R69；依賴：03,15；風險：中。
- 範圍：獨立整合 server-time 動畫與 lifecycle，保持未授權部分 inert。
- 衝突候選：`ops/ro-stack/dashboard/poc/rift-viewer/*、dashboard/app.js`。
- 測試：`scripts/test-odin-eye-lifecycle.mjs`；`scripts/test-odin-eye-dashboard.mjs`。
- 驗收：重新連線、畫面切換、server event 時序；Browser 實際觀看。

### B23 已接受五首 BGM
- 來源：R62、R80；依賴：03,20；風險：低。
- 範圍：以 f33 已接受五首來源為主；旧三首自訂錄音只作歷史來源，MP3 不自動推送。
- 衝突候選：`ops/ro-stack/dashboard/app.js、BGM manifest`。
- 測試：`scripts/test-map-bgm.mjs`；`scripts/test-bgm-playlist.mjs`。
- 驗收：頁面切换、mute 持久化、播放順序與真 Browser 音訊。

### B24 拍賣/mail 契約
- 來源：R00；依賴：07,09,17；風險：高。
- 範圍：backup 中 b6b90b7a/b090fdee 等為候選；先 receipt/mail cleanup 契約再 UI，Native escrow 不完整時保持關閉。
- 衝突候選：`ops/ro-stack/dashboard.mjs、auction-service.mjs、auction-web-store.mjs、dashboard/auction-client.mjs`。
- 測試：`scripts/test-auction-entry-registration.mjs`、`scripts/test-auction-web-integration.mjs`、`scripts/test-auction-isolated-browser.mjs`。
- 驗收：對照現有 auction 測試逐項：重複請求、escrow、取消、mail claim、重啟；缺測試先列 gap。

### B25 Quest dialogue 純契約
- 來源：R28；依賴：09,11；風險：中。
- 範圍：先 typed dialogue runtime，暫不啟用新的任務自動化。
- 衝突候選：`ops/ro-stack/quest-runtime/dialogue-runtime.mjs、runtime.mjs、service.mjs`。
- 測試：`scripts/test-quest-dialogue-runtime.mjs`。
- 驗收：合法轉移、逾時、取消、重放；玩家任務順序不變。

### B26 Quest/一轉/洞窟差異
- 來源：R25、R15、R33、R34、R21、R23、R24；依賴：25；風險：高。
- 範圍：CLOSED_TEST/NO_KILL 明確保留待確認。洞窟與一轉各自拆小批，先取測試，再決定 source 差異。
- 衝突候選：`ops/ro-stack/quest-runtime/assassin-adapter.mjs、persistent-agent/quest-sequences/*、dashboard.mjs`。
- 測試：`scripts/test-p2i-no-kill-orchestration.mjs`；`scripts/test-haunted-cave-phase2.mjs`。
- 驗收：不可把 first-job 與二轉/洞窟當同次驗收；來源 Native patch 必須對照 canonical。

### B27 研究文件保留
- 來源：R20、R36；依賴：01；風險：低。
- 範圍：只整合現行可追溯研究，保留來源日期，不轉成強制新 runtime/產品需求。
- 衝突候選：`docs/reference-mining/*、docs/rathena-reference/*、ops/research/external-reuse-registry.json`。
- 測試：先核定該功能既有測試清單。
- 驗收：索引連結、JSON/YAML、來源版本與現行決策一致。

### B28 Life 純核心
- 來源：R01、R03、R09、R10、R11、R12、R14；依賴：01,27；風險：中。
- 範圍：保留候選，但未確認要啟用；只取 AC1 pure core 與必要規格，GOV2-7 不覆蓋現行 AGENTS。
- 衝突候選：`game/autonomous-character/*、tests/autonomous-character/*、治理主題文件`。
- 測試：`tests/autonomous-character/autonomy.test.ts`。
- 驗收：純 reducer deterministic、permissions、anti-thrash；與正式 PA 隔離。

### B29 Life persistence
- 來源：R02、R03；依賴：28；風險：高。
- 範圍：AC2 持久化獨立批；任何既有 DB 變更單獨 migration，禁止以程式 revert 假稱還原資料。
- 衝突候選：`autonomous-character persistence/ledger/model migration`。
- 測試：`tests/autonomous-character/persistence/ledger-reducer-idempotency.test.ts`；`tests/autonomous-character/persistence/restart-equivalence-30d.test.ts`。
- 驗收：重放冪等、重啟等價與模型遷移；不上線可合入 inert 契約。

### B30 Life intent 與 affect
- 來源：R03、R04、R13、R14；依賴：29；風險：中。
- 範圍：AC3 intent adapter 與 AC2A affect 分兩次小提交/驗收；產品啟用待確認。
- 衝突候選：`autonomous-character intent/affect、tests/autonomous-character/intent/*`。
- 測試：`tests/autonomous-character/affect/appraisal-context.test.ts`。
- 驗收：玩家 directive 優先、既有 PA ownership 不被替代、trace 可解釋。

### B31 可選呈現待確認
- 來源：R64、R72、R82、R55；依賴：03,18,21；風險：中。
- 範圍：抽卡入口、十款地板、town service preview、minimap pilot 各自候選；未確認採用前不排入必合清單。
- 衝突候選：`gacha-shell.mjs、ro-floor-theme.js、town-service-ui.js、original-minimap.js`。
- 測試：`scripts/test-gacha-web.mjs`；`scripts/test-original-minimap.mjs`。
- 驗收：每項單独產品確認與 Browser；fail-closed gacha 不能當抽卡功能已完成。

### B32 Server Manager 備份唯讀呈現
- 來源：R00 的 6d814e37、02847d0e、ab36869c、c97942be；依賴：04、07；風險：中。
- 範圍：capacity plan、receipt reader、呈現分三個小提交；任何實際 backup/delete executor 不隨 UI 自動開啟。
- 衝突候選：`ops/ro-stack/server-manager/RoServerManager.Observability.psm1`、`RoServerManager.ps1`、storage budget guard、backup reader。
- 測試：`ops/ro-stack/tests/test-ro-server-manager.ps1` 與 `scripts/test-storage-budget-guard.mjs`；錯誤 receipt 與容量不足須拒絕，Browser 顯示只讀狀態。

## 4. 全部 84 個 A/D 來源分支

R 編號供批次引用。未入 main / backup 數字是提交祖先差異。祖先包含證明提交已保存於後續 ref，不證明其功能在後續 tree 仍生效。含有 WIP 的分支一律需逐 hunk 驗收。

| ID | 原類 | origin ref @ SHA | 未入 main / backup | 建議與依據 |
| --- | --- | --- | ---: | --- |
| R00 | A | `backup/post-exit-web-auto-20261012` @ `50df8f4b` | 373 / 0 | 候選 B01,B02,B03,B08,B11,B24,B32；50df8f4b docs: retire original UI restoration requirement |
| R01 | D | `feature/ac1-autonomous-character-core-v1` @ `9fa4f61f` | 43 / 1 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；9fa4f61f feat(autonomous-character): add pure AC1 core with AC1R review calibration |
| R02 | D | `feature/ac2-persistent-life-state-v1` @ `71fe834c` | 50 / 8 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；71fe834c feat(autonomous-character): implement AC2 persistent life state on GOV5 |
| R03 | A | `feature/ac2a-affect-player-life-reducer-v1` @ `097e71a8` | 53 / 11 | 候選 B28,B29,B30；097e71a8 wip: snapshot |
| R04 | D | `feature/ac3-life-intent-adapter-v1` @ `2a5f8d56` | 51 / 9 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；2a5f8d56 feat(autonomous-character): implement AC3 isolated life intent adapter on AC2 |
| R05 | D | `feat/admin-web-diagnostic-report-v1` @ `74a22590` | 104 / 3 | 候選 B09,B10；74a22590 feat: add admin web diagnostic report |
| R06 | D | `archive/-tmp-auto-farm-start-clean-candidate-v1-5cfdca2` @ `5cfdca2c` | 104 / 3 | 候選 B13；5cfdca2c fix: allow same-map auto farm start without supply route |
| R07 | D | `fix/character-admin-observability-superset-v1` @ `68e7ce3b` | 103 / 2 | 停止單獨整合，提交已包含於 `feat/admin-web-diagnostic-report-v1`；由後續批次保留其必要能力；68e7ce3b fix: promote character admin with observability superset |
| R08 | D | `closure/game-stack-lifecycle-v1` @ `18431acf` | 32 / 1 | 停止單獨整合，提交已包含於 `feat/canonical-map-only-lifecycle-v1`；由後續批次保留其必要能力；18431acf ops: harden canonical game stack lifecycle |
| R09 | D | `governance/gov2-legacy-terminal-archive` @ `e1def191` | 43 / 1 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；e1def191 governance: archive pre-rathena terminal-arpg generation and bound legacy reuse scope |
| R10 | D | `governance/gov3-test-efficiency-policy` @ `4a362e10` | 44 / 2 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；4a362e10 governance: add mandatory test execution efficiency policy (GOV3) |
| R11 | D | `governance/gov4-autonomous-architecture-guardrails` @ `b2628dde` | 47 / 5 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；b2628dde governance: add autonomous architecture guardrails (GOV4) |
| R12 | D | `governance/gov5-consolidation` @ `cf8367ab` | 48 / 6 | 停止單獨整合，提交已包含於 `feature/ac2a-affect-player-life-reducer-v1`；由後續批次保留其必要能力；cf8367ab governance: consolidate GOV4 autonomous architecture guardrails into canonical governance (GOV5) |
| R13 | D | `governance/gov6-autonomous-player-observability` @ `86bfb3a2` | 49 / 7 | 停止單獨整合，提交已包含於 `governance/gov7-player-life-influence-affect`；由後續批次保留其必要能力；86bfb3a2 governance: add autonomous player observability specification (GOV6) |
| R14 | D | `governance/gov7-player-life-influence-affect` @ `c5c8d513` | 50 / 8 | 候選 B28,B30；c5c8d513 governance: add player life influence and affect specification (GOV7) |
| R15 | A | `integration/haunted-cave-post-pr14-phase2` @ `92ae65bc` | 15 / 4 | 候選 B26；92ae65bc wip: snapshot |
| R16 | A | `codex/hunt-r2-forwardfix-20261009` @ `9fa83399` | 99 / 315 | 候選 B13,B15；9fa83399 fix(log): bound history catch-up and preserve live event freshness |
| R17 | D | `feat/canonical-map-only-lifecycle-v1` @ `ae6a30ec` | 33 / 2 | 候選 B06；ae6a30ec ops: add canonical map-server-only lifecycle |
| R18 | D | `closure/observatory-telemetry-v1` @ `72002797` | 31 / 1 | 候選 B10；72002797 web: complete Observatory telemetry pipeline |
| R19 | D | `p2a/operator-ownership-recovery` @ `53522623` | 22 / 13 | 候選 B09；53522623 ops-agent: add canonical operator ownership command recovery |
| R20 | D | `codex/oss-autonomy-reference-mining-v1` @ `0e39e65f` | 289 / 2 | 候選 B27；0e39e65f docs: map mined character AI contracts to M1 stabilization rows |
| R21 | D | `feature/p2-openkore-exit-mainline-v1` @ `f0d037a0` | 87 / 74 | 候選 B26；f0d037a0 docs(exit): final rollout preparation manifest, rollback plan, RAM baseline, provenance blocker |
| R22 | D | `integration/p2-openkore-exit-webops-deploy-v1` @ `044e38d7` | 43 / 1 | 建議保留歷史 baseline，不整包合入；其中舊 runtime/UI 與現行架構不同，需缺口證據才取差異；044e38d7 chore(exit): freeze current production ops baseline |
| R23 | D | `feature/p2g-core-player-mutations` @ `82b17c9f` | 46 / 33 | 停止單獨整合，提交已包含於 `feature/p2-openkore-exit-mainline-v1`；由後續批次保留其必要能力；82b17c9f web: route SERVER_AGENT stat/skill/item/card mutations to persistent_agent_command |
| R24 | D | `feature/p2h-native-npc-web-bridge` @ `70bf5516` | 48 / 35 | 停止單獨整合，提交已包含於 `feature/p2-openkore-exit-mainline-v1`；由後續批次保留其必要能力；70bf5516 feat: precheck Reset Girl Zeny before starting navigation (P2H follow-up) |
| R25 | A | `feature/p2i-native-quest-runtime` @ `b3d66a61` | 64 / 51 | 候選 B26；b3d66a61 wip: snapshot |
| R26 | D | `fix/pr14-1-quarantine-safe-release` @ `b39a3897` | 13 / 2 | 保留待確認，無足夠證據判斷替代；b39a3897 docs(persistent-agent): record PR14.1 rollout gate |
| R27 | D | `archive/-tmp-pr14-1-formal-compare-dd48a8a` @ `dd48a8a1` | 12 / 1 | 停止單獨整合，提交已包含於 `fix/pr14-1-quarantine-safe-release`；由後續批次保留其必要能力；dd48a8a1 fix(persistent-agent): allow safe release from quarantine |
| R28 | D | `feat/quest-dialogue-runtime-v1-canonical` @ `16648143` | 118 / 1 | 候選 B25；16648143 feat: add typed quest dialogue runtime |
| R29 | D | `feature/ro-item-tooltip-original-art-v1` @ `e179a996` | 38 / 25 | 停止單獨整合，提交已包含於 `feature/p2-openkore-exit-mainline-v1`；由後續批次保留其必要能力；e179a996 ui: harden RO item detail and paperdoll pose provenance |
| R30 | D | `feature/ui3-header-controls` @ `bab7c85c` | 47 / 34 | 停止單獨整合，提交已包含於 `feature/ui5-minimap-realtime-presence`；由後續批次保留其必要能力；bab7c85c fix(ui): hide unresolved automation strip and reorder header controls |
| R31 | D | `feature/ui4-skill-map-zhtw` @ `ac6f2d49` | 45 / 32 | 候選 B21；ac6f2d49 fix(ui): resolve player skill and map logs through canonical zh-TW names |
| R32 | D | `feature/ui5-minimap-realtime-presence` @ `053a5d65` | 48 / 35 | 候選 B21；053a5d65 feat(ui): add minimap state freshness and nearby player names |
| R33 | D | `integration/web-first-job-canonical-v1` @ `c656db23` | 61 / 48 | 停止單獨整合，提交已包含於 `feature/p2-openkore-exit-mainline-v1`；由後續批次保留其必要能力；c656db23 e2e(web): canonical project onboarding transport to iz_ac01 |
| R34 | D | `e2e/web-first-job-matrix-v1` @ `5c614daf` | 56 / 43 | 候選 B26；5c614daf e2e(web): canonical project onboarding transport to iz_ac01 |
| R35 | A | `feature/p2f-headless-web-read-model` @ `f6e09c73` | 46 / 33 | 候選 B09；f6e09c73 wip: snapshot |
| R36 | D | `codex/rathena-autocombat-reference-v1` @ `961ac3c5` | 123 / 1 | 候選 B27；961ac3c5 docs: add rAthena server-side autocombat reference |
| R37 | A | `feature/admin-observatory-v1` @ `096773c5` | 37 / 24 | 候選 B10；096773c5 wip: snapshot |
| R38 | A | `codex/ci824-g8l89-92-pc-review-v1` @ `a76e1874` | 45 / 261 | 候選 B20；a76e1874 wip: snapshot |
| R39 | A | `test/persistent-agent-runtime-preconditions` @ `2351d30c` | 15 / 4 | 候選 B02；2351d30c wip: snapshot |
| R40 | A | `archive/stage4-immutable-candidate-20260922` @ `2713cdba` | 161 / 1 | 候選 B11；2713cdba wip: snapshot |
| R41 | D | `archive/stage4-navigation-adapter-v1-20260922` @ `356fcf9d` | 162 / 2 | 停止單獨整合，提交已包含於 `codex/player-web-hot-path-observability-v1`；由後續批次保留其必要能力；356fcf9d docs: finalize navigation adapter provenance hashes |
| R42 | D | `archive/stage5-navigation-authority-binding-v1-20260922` @ `35802c08` | 166 / 6 | 停止單獨整合，提交已包含於 `codex/player-web-hot-path-observability-v1`；由後續批次保留其必要能力；35802c08 feat(web): project standard farm map availability |
| R43 | A | `archive/refine-web-source-0b5` @ `0b5eedd6` | 92 / 308 | 停止單獨整合，提交已包含於 `codex/hunt-r2-forwardfix-20261009`；由後續批次保留其必要能力；0b5eedd6 feat(hunt-settings): expose per-character hunt safety behind PA_HUNT_SAFETY_V1_ENABLED |
| R44 | D | `codex/admin-security-probe-contract-v1` @ `fbe97457` | 179 / 5 | 停止單獨整合，提交已包含於 `archive/terminal-arpg-be9ddb3`；由後續批次保留其必要能力；fbe97457 Restore Access-protected Admin browser route in security candidate |
| R45 | A | `codex/ci824-bbonline-card-effects` @ `a4ff50ee` | 102 / 318 | 候選 B18；a4ff50ee Report the finalized World Tree service presentation for Project Control |
| R46 | A | `archive/terminal-arpg-9460491` @ `94604916` | 0 / 218 | 直接封存用途：HEAD 已等於 main，無需再整合；94604916 fix: route Web-only successor through owned deployment gate |
| R47 | D | `archive/terminal-arpg-be9ddb3` @ `be9ddb39` | 204 / 30 | 候選 B07；be9ddb39 feat(admin): wire bounded fleet quarantine recovery |
| R48 | A | `codex/forge-brothers-refine-v1` @ `462433c4` | 8 / 104 | 候選 B18；462433c4 wip: snapshot |
| R49 | A | `codex/g104-player-latency-20261007` @ `b115b115` | 89 / 305 | 候選 B19；b115b115 fix(web): remove town save-point action from Rainbow Bridge |
| R50 | A | `codex/g104-player-oauth-20261007` @ `bd46d4a0` | 86 / 302 | 候選 B08；bd46d4a0 docs(auth): record live player OAuth link entry diagnosis |
| R51 | A | `codex/g104-preseal-identity-20261006` @ `51d6bdc4` | 174 / 390 | 候選 B06；51d6bdc4 wip: snapshot |
| R52 | A | `codex/g106-cr-supply-test-entry-20261012` @ `2060ac96` | 115 / 331 | 候選 B08,B13,B14,B15；2060ac96 wip: handoff before cursor migration |
| R53 | A | `codex/g106-recovery-consumers-v1` @ `4eaddc27` | 247 / 463 | 停止單獨整合，提交已包含於 `codex/struct-w1-bounded-release-baseline`；由後續批次保留其必要能力；4eaddc27 fix(release): admit exact selected app icon source paths |
| R54 | A | `codex/g108-terminal-native-adopt-20261006` @ `7316e323` | 163 / 379 | 停止單獨整合，提交已包含於 `codex/struct-w1-bounded-release-baseline`；由後續批次保留其必要能力；7316e323 fix(deploy): resolve accepted-baseline adopted web ownership reference |
| R55 | A | `codex/g104-flat-predecessor-history-v1-20261005` @ `8efd5781` | 117 / 333 | 候選 B04,B31；8efd5781 Add isolated World Tree minimap pilot and deployment rehearsal |
| R56 | A | `archive/terminal-arpg-78dc7cc` @ `78dc7ccb` | 79 / 295 | 停止單獨整合，提交已包含於 `codex/hunt-r2-forwardfix-20261009`；由後續批次保留其必要能力；78dc7ccb fix(job-change): preserve authoritative account identity in live reader |
| R57 | A | `codex/g111-krm-producer-bound-predecessor` @ `34f1f374` | 170 / 386 | 停止單獨整合，提交已包含於 `codex/struct-w1-bounded-release-baseline`；由後續批次保留其必要能力；34f1f374 Preserve G111B partial acceptance during technical closure |
| R58 | A | `codex/g111b-world-map-followup` @ `3316c7e3` | 84 / 300 | 停止單獨整合，提交已包含於 `codex/hunt-r2-forwardfix-20261009`；由後續批次保留其必要能力；3316c7e3 fix(world-map): refresh town cooldown notice while open |
| R59 | A | `codex/g112-integrated-release` @ `20bec6c1` | 86 / 302 | 停止單獨整合，提交已包含於 `codex/hunt-r2-forwardfix-20261009`；由後續批次保留其必要能力；20bec6c1 Add merchant bag categories and expand visible rows |
| R60 | A | `codex/g112-savepoint-tool` @ `90b1d4bc` | 174 / 390 | 停止單獨整合，提交已包含於 `codex/struct-w1-bounded-release-baseline`；由後續批次保留其必要能力；90b1d4bc Admit exact G112 truthful technical closure continuation |
| R61 | A | `codex/refine-drop-preservation-20261008` @ `522dad44` | 321 / 6 | 候選 B17；522dad44 fix(loot): preserve recorded refining material drops |
| R62 | A | `codex/g121-world-tree-five-tracks-f33-20261010` @ `52d73cd2` | 99 / 315 | 停止單獨整合，提交已包含於 `codex/g106-cr-supply-test-entry-20261012`；由後續批次保留其必要能力；52d73cd2 feat(bgm): apply accepted five-track playlist to f33 baseline |
| R63 | A | `codex/g90-merchant-category-f35-20261010` @ `0fccd808` | 100 / 316 | 候選 B16；0fccd808 Prepare merchant categories on accepted f35 baseline |
| R64 | A | `codex/gacha-world-tree-entry-v1` @ `77d438be` | 96 / 312 | 候選 B31；77d438be feat(gacha): add World Tree gacha entry with fail-closed live page |
| R65 | A | `codex/login-lofi-integrated` @ `8d2b0f28` | 44 / 260 | 候選 B20；8d2b0f28 wip: snapshot |
| R66 | D | `codex/m1-admin-entrypoint-manifest-v14` @ `03eb9dbe` | 2 / 36 | 舊 M1 v14/v15 設定 gate，建議保留歷史；HUNT V3 取代方向需逐條回歸後退休；03eb9dbe test: gate M1 config writes by attested executors |
| R67 | D | `archive/terminal-arpg-6aab887` @ `6aab887d` | 270 / 3 | 候選 B03；6aab887d Record Web runtime asset provenance and private materialization contract |
| R68 | D | `archive/terminal-arpg-3ccf988` @ `3ccf988f` | 270 / 3 | 與 R67 tree 僅差 provenance 文件 4 行，保留 R67 作參考；不重複整合程式；3ccf988f Record Web runtime asset provenance and private materialization contract |
| R69 | A | `codex/odin-eye-server-timeline` @ `e4902ed2` | 46 / 262 | 候選 B22；e4902ed2 Play Odin's Eye combat on the server time axis |
| R70 | D | `codex/player-web-hot-path-observability-v1` @ `8c742f1c` | 169 / 9 | 候選 B07；8c742f1c Gate admin surface by host and add scoped hot-path query diagnostics |
| R71 | D | `codex/production-web-final-superset-v1` @ `eaa30c1c` | 184 / 10 | 候選 B11；eaa30c1c Align standard farm map copy with weighted portal routing |
| R72 | D | `codex/prontera-floor-10-preview` @ `35646733` | 210 / 36 | 原廠地板 preview 非當前 UI 必需，建議歷史封存；是否選用待確認；35646733 Add ten original Prontera floor themes and preview |
| R73 | D | `codex/public-admin-data-hotfix-v1` @ `424d7a2d` | 169 / 9 | 停止單獨整合，提交已包含於 `codex/public-admin-observability-successor-v1`；由後續批次保留其必要能力；424d7a2d Block public Player ingress from Admin data routes |
| R74 | D | `codex/public-admin-observability-successor-v1` @ `1ef66ac3` | 170 / 10 | 候選 B07；1ef66ac3 Gate admin surface by host and add scoped hot-path query diagnostics |
| R75 | D | `archive/terminal-arpg-06b3d4f` @ `06b3d4f2` | 177 / 3 | 停止單獨整合，提交已包含於 `archive/terminal-arpg-be9ddb3`；由後續批次保留其必要能力；06b3d4f2 Block public Admin data routes on recovered Production baseline |
| R76 | D | `codex/recovered-production-security-hotfix-v1` @ `06b3d4f2` | 177 / 3 | 停止單獨整合，提交已包含於 `archive/terminal-arpg-be9ddb3`；由後續批次保留其必要能力；06b3d4f2 Block public Admin data routes on recovered Production baseline |
| R77 | D | `codex/recovered-production-web-baseline-v1` @ `9decb424` | 176 / 2 | 候選 B07；9decb424 Block public Admin data routes on recovered Production baseline |
| R78 | D | `codex/recovered-production-web-closure-v1` @ `c60c7f0a` | 176 / 2 | 停止單獨整合，提交已包含於 `archive/terminal-arpg-be9ddb3`；由後續批次保留其必要能力；c60c7f0a Complete byte-exact recovered Production Web closure |
| R79 | A | `codex/g91-635-integration-20261008` @ `f5b04282` | 94 / 310 | 候選 B18；f5b04282 Integrate G91 refine material UI onto G106 source |
| R80 | A | `codex/ro-style-bgm-playlist-v1` @ `b8f6b80f` | 50 / 266 | 候選 B23；b8f6b80f fix(web): trim the quiet talk from the Homura playlist song |
| R81 | A | `codex/struct-w1-bounded-release-baseline` @ `d0e0ecc7` | 275 / 491 | 候選 B04,B05；d0e0ecc7 wip: handoff before cursor migration |
| R82 | A | `codex/town-service-ui-v1` @ `557f456f` | 7 / 103 | 候選 B31；557f456f wip: snapshot |
| R83 | A | `codex/G129` @ `081159d8` | 108 / 324 | 停止單獨整合，提交已包含於 `codex/g106-cr-supply-test-entry-20261012`；由後續批次保留其必要能力；081159d8 fix(web): throttle local admin token checks |

## 5. 建議封存與重複差異

- **確定無需單獨整合**：R46 的 HEAD 與 origin/main 一致；R75/R76 完全同 SHA。33 個祖先包含來源的後續 ref 已逐列列於上表，可停止這些舊分支的獨立整合排程，但其仍有價值的提交須透過後續來源處理，不能等同全部已進 main。
- **程式 tree 重複**：R67/R68 差異只在 `docs/project-control/web-runtime-asset-reproducibility-v1.md` 的 4 行；擇 R67 保留 provenance 作參考即可。
- **近似但不完全重複**：R70 與 R74 的 tree 只差 `scripts/test-public-admin-boundary.mjs` 72 行，優先保留 R74 的額外測試，再核對當前 security contract。
- **建議歴史封存，保留 ref**：R22 舊 ops baseline、R66 舊 config gate、R72 原廠地板預覽；不合入整枝，具體缺口可從保存的 SHA 取材。R66 是否完全被 HUNT V3 語意取代仍待驗收確認。
- **暫緩而非判定無價值**：R64 gacha、R82 town preview、R03/14 Life/affect，以及 R25 NO_KILL/CLOSED_TEST 內容。缺少功能採用或完整驗收證據，不能因已推送就列必合。
- `git cherry backup <ref>` 的抽查結果：R05 新 patch 3、等價 0；R06 新 patch 3、等價 0；R18 新 patch 1、等價 0；R19 新 patch 13、等價 0；R22 新 patch 1、等價 0；R26 新 patch 2、等價 0；R28 新 patch 1、等價 0；R31 新 patch 31、等價 1；R34 新 patch 42、等價 1；R35 新 patch 32、等價 1；R40 新 patch 1、等價 0；R57 新 patch 373、等價 1；R58 新 patch 285、等價 1；R61 新 patch 6、等價 0；R66 新 patch 36、等價 0；R67 新 patch 3、等價 0；R68 新 patch 3、等價 0；R70 新 patch 9、等價 0；R71 新 patch 10、等價 0；R74 新 patch 10、等價 0；R77 新 patch 2、等價 0。僅是 patch-ID 等價，不證明其他未抽查分支沒有重複。

## 6. 執行前待確認與停止線

1. 確認 main 以 origin/main 94604916 為起點，而非落後 218 提交的本機 main。
2. 確認採最小功能差異整合，不把 84 個 snapshot 分支依序整枝 merge。
3. B13/B14 必須補真實補給回狩獵驗收；目前 Git 分析不能判定世界樹/combat 不一致已修好。
4. 拍賣、抽卡、Life、二轉/洞窟自動化與 preview 的啟用範圍仍待確認；先保留分支和測試資產。
5. ro-asset-index 歷史 skill 的還原仍待確認；原廠 UI skill 已退休，不因合併舊分支恢復。
6. 已有工作樹 dirty 修改與 307 素材另列盤點，不得以本次已推 refs 分析宣稱所有本機內容已納入。
7. 合入 main、部署成功、玩家驗收是三個獨立狀態；各批適用證據齊備才關閉，不用 commit 數量推估功能完成。

## 補充：延後送達的 archive 命名答覆

使用者補答要求六個同名 terminal-arpg detached 目錄改用上一層唯一名稱；`.tmp-auto-farm-start-clean-candidate-v1` 移除前導點。現有 refs 已在前一輪依當時 `<folder>-<SHA7>` 規則推送。本報告保留實際存在的 origin ref 作證據；新命名需求列後續整理，本次不建立 alias、不改名、不推送、不刪舊 ref。

## 7. 證據與重現命令

- 分類來源：`C:/Users/Administrator/Documents/Codex-Research/project-cleanup-20261012-results.json`。
- 補推 ref 對應：`C:/Users/Administrator/Documents/Codex-Research/project-cleanup-followup-20261012-push.json`；backup 最新 SHA 以本次 ls-remote 及 rev-parse 為準。
- 素材明細：`C:/Users/Administrator/Documents/Codex-Research/project-cleanup-assets-20261012-classification.json`。
- 可讀取重現：`git ls-remote --heads origin`、`git rev-list --left-right --count origin/main...origin/backup/post-exit-web-auto-20261012`、`git merge-base <mainSHA> <sourceSHA>`、`git diff --name-only <baseSHA> <sourceSHA>`、`git log <sourceSHA> --not <mainSHA> <backupSHA>`、`git cherry <backupSHA> <sourceSHA>`。
- 本次沒有執行測試，沒有做 merge 預演，衝突位置為同路徑改動/差異內容分析。執行時需對每個新 main HEAD 重新核對當批差異，舊報告不取代 fresh 判斷。
