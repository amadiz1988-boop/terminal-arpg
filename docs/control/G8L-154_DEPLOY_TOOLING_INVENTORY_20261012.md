# 部署工具盤點與量測

日期：2026-10-12。範圍：第一階段，只讀分析及本報告；未部署、未執行驗證流程、未修改工具或規則、未 commit／push。沒有新增分支或 worktree。

## 1. 結論

1. 三個 KRM 核心檔案已在 origin 的工具分支，但不在 main 或 backup/post-exit-web-auto-20261012。問題是主線與執行工具來源分離，不能描述成「KRM 全部只存在本機」。
2. 最新可讀取的 10 月 12 日紀錄中，封存 89.619 秒、讀回 15.749 秒、准入 18.815 秒、apply 416.783 秒、health 59.915 秒，合計 10 分 0.881 秒。封存起點至 health 終點牆鐘時間為 38 分 55.799 秒。該份成果收件仍標示玩家驗收及 finalize 待完成，不能當作完整部署驗收耗時。
3. G108 的 57 至 74 分鐘是歷史批次部署前檢查問題。新版本已實作有限封存，不能把舊問題直接當成新版現況；仍須處理重複靜態驗證、本機包裝腳本及缺少階段計時。
4. 建議以較新的 deployment-scope-stop-rules.md 管理流程，保留 main 中的 GitHub commit、Native 權威、rollback 與單一 runtime 要求。KRM 與 deploy-native-candidate 是上層執行器和下層 adapter 的關係，不宜選成互斥的兩套部署路徑。

## 2. 證據位置與判讀範圍

以下代號均為本機完整路徑；表內相對檔名接在對應根目錄之後。

| 代號 | 完整路徑 |
| --- | --- |
| C，主資料夾 | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg` |
| S，現行工具來源副本 | `C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline` |
| G，較舊執行工具副本 | `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep` |
| Q，10/12 本機執行包 | `C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/hunt-cycle-e783-web427-release-20261012/web742-skill516` |
| E，10/9 紀錄 | `C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/hunt-r2-readiness-20261009/native-funds-resume-build` |
| P，10/12 transaction stages | `C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/krm-transactions/PC10_NATIVE_E783_WEB742_RECOVERY_20261012/stages` |
| J，G108 歷史紀錄 | `C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-live-browser-20261005` |
| R，成本分析文件 | `C:/Users/Administrator/Documents/Codex-Research/g104-current-window-20261006` |

方法：讀取 Git tree、Git tracked 清單、worktree 清單、原始執行 JSON、stdout 與程式碼；用 `git ls-remote origin` 核對指定遠端 ref。未 fetch，未掃描其他 GitHub repository。遠端物件覆蓋判斷限於本 repository 已知遠端歷史。

本次核對的 origin refs：

| ref | SHA |
| --- | --- |
| main | `94604916a769909d0bd36ee9962748f3a8e3e206` |
| backup/post-exit-web-auto-20261012 | `80457695b7673768d9d75e310d9fc70c47fc6ef1` |
| codex/canonical-deployment-tooling-v2 | `56ba8214de58dd246f2a3d32bb91408fd9ae148e` |
| codex/canonical-deployment-authority-v2 | `ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc` |
| codex/struct-w1-bounded-release-baseline | `d0e0ecc7568bc52a891749c14e692d6ae89dad0e` |

## 3. 工具實際位置與 Git 覆蓋

### 3.1 核心檔案

| 實際路徑 | 所屬 repo | 本機 tracked | origin main | origin backup | origin tooling-v2 |
| --- | --- | --- | --- | --- | --- |
| S/ops/ro-stack/krm-release-executor.mjs | terminal-arpg | 是 | 無 | 無 | 有 |
| S/ops/ro-stack/krm-release-bundle.mjs | terminal-arpg | 是 | 無 | 無 | 有 |
| S/ops/ro-stack/krm-executor-contract.mjs | terminal-arpg | 是 | 無 | 無 | 有 |
| ops/ro-stack/deploy-native-candidate.mjs | terminal-arpg，各 ref | 依 checkout | 有 | 無 | 有 |
| C/ops/ro-stack/deploy-dashboard-checkpoint.ps1 | terminal-arpg | 是 | 有 | 有 | 有 |
| C/ops/ro-stack/deploy-web-journey-atomic.ps1 | terminal-arpg | 是 | 無 | 有 | 無 |

主資料夾 C 實體上沒有上述三個 KRM 核心檔案。S 與 G 都有副本，但 executor 檔案大小分別為 138,018 與 137,412 bytes，不能只看檔名就視為相同版本。10/12 的 Q/live-apply-attempt1 執行資料指向 S 的 executor；工具身份為 `56ba8214...`，authority 為 `ac6c9d0...`。

在已登記 worktree 中找到 29 個含 executor 的目錄。這是登記範圍的盤點，沒有宣稱整台機器只有 29 份。建議後續固定從 Git SHA 解析唯一工具入口，避免人工選擇同名副本；本階段不移動或刪除副本。

### 3.2 Git 外的部署包裝程式

Q 不是 Git 工作樹。下列 14 個 `.mjs` 的內容 blob，未出現在本 repo 已知 remote history 物件清單中。這證明本次查核範圍未收錄，不能推論其他 repository 也沒有。

| Q 下檔案 | 用途／證據 |
| --- | --- |
| archive-plan-only.mjs | 封存計畫 |
| bind-finite-limits.mjs、bind-finite-limits-v2.mjs | 封存上限 binding；包含歷史版本 |
| concentrate-review.mjs | 集中覆核 |
| prepare-apply-capacity.mjs | apply 容量準備 |
| prepare-named-admission.mjs | 指名准入準備 |
| publish-named-authority-once.mjs | authority 發布 |
| qualify-preapply.mjs | apply 前資格檢查 |
| seal-once.mjs、seal-once-v2.mjs | 封存；v2 有本次 execution receipt |
| read-seal-and-cutover.mjs | 封存讀回與 cutover binding；有 receipt |
| formal-admit-once.mjs | 准入；有 execution receipt |
| formal-apply-once.mjs | apply；有 execution receipt |
| formal-health-once.mjs | health；有 execution receipt |

這些檔案存在不代表每個版本都在最新一輪執行。封存 v2 與 reader 寫死 S、Q 和集中 package 路徑，並 import S 的 identity／bundle 模組；因此僅 checkout main 不能重建此次部署入口。

另有本機 `C:/Program Files/nodejs/node.exe` 與 Production `node_modules` 依賴。應將版本及安裝方式納入可重建工具契約，不把安裝目錄或 binary 全部提交 Git。這次未做完整套件版本或工具鏈盤點，其他外部依賴完整性為【資料不足，無法確認】。

## 4. 兩套規則比較

比較來源：`origin/main:AGENTS.md` 與 `origin/backup/post-exit-web-auto-20261012:docs/project-control/deployment-scope-stop-rules.md`。

| 面向 | main AGENTS | backup scope-stop rules | 建議 |
| --- | --- | --- | --- |
| Native 入口 | prepare-native-candidate，再由 deploy-native-candidate 的受控 execute／owner lease 發布 | 最新基線、差異、依賴及 recovery 組成完整部署鏈 | KRM 統一編排，沿用 Native adapter |
| Web 入口 | deploy-dashboard-manifest、web-complete-v1 manifest 安全契約 | 依 scope 控制發布、health、最後 Browser 驗收 | 保留 manifest 契約，統一上層入口 |
| 來源 | GitHub exact SHA、canonical source | 沿用有效來源與證據，必要 fresh check | 都保留，工具本身也須可追溯 |
| 驗證成本 | 較完整的發布要求，未提供同等細緻的重用條件 | 相同 binding／validator 的 verified context 重用，只重驗失效項 | 採較新重用與失效規則 |
| 停服 | Native 先、Web 後，單一 runtime、rollback、receipt | 昂貴檢查停服前做，僅停受影響服務 | 合併成一條順序 |
| 批次停損 | 沒有這份較新演進紀錄 | 10/6 已取消半小時硬停；10/10 既定 scope 的受控停機授權 | 不重新引入逐步 ACK 或硬性 30 分鐘阻擋 |
| 驗收 | exact hashes、能力 superset、linked receipts | health、功能、Browser、acceptance/finalize | 不以工具成功替代玩家驗收 |

程式碼佐證：S/ops/ro-stack/krm-authority-adapter.mjs 約第 381 行載入 `deploy-native-candidate.mjs` 的 `runtimeAdapter`。因此不能直接改回舊入口以跳過 KRM 的 authority／lease／journal。

推薦以 backup 的較新流程作規則基底，再納入 main 的必要安全契約。main 作為唯一主線，不代表目前 main 上的工具已包含最新能力。後續整合應遵循 MAINLINE_INTEGRATION_PLAN.md；本報告不授權任何合併或部署。

## 5. 實測時間

### 5.1 G108 歷史部署前檢查

來源：J/service-index-split-plan-20261006.json。

紀錄指出 predecessor references 為 117,959，entry verifyBundle 約 20 分鐘，rolloverBegin lock 約 57 分鐘，HANDOFF 約 74 分鐘，pre-lease 約 3,400,000 至 4,440,000 ms。這些是不同 run／里程碑紀錄，不能相加成單一部署總時長。該次未取得 post-lease 完整數據。

紀錄明指 verifyBundle 重複執行與 rollover precheck 的歷史集合成本主導；把同一工作拆成多批會倍增共用 gate 成本。SQL 四步對 211,992 rows 的耗時未量測，不能歸因為 DB 太慢。

### 5.2 10/9 55F5 已完成執行鏈

來源：E/seal-5671-stage-review.json、seal-5671-exit.json，以及 E/forward-live-execution/55f5-*-exit.json。

| 步驟 | 實測時間 | 解讀 |
| --- | ---: | --- |
| Seal 內 PRECHECK | 10 分 18.198 秒 | 包含在封存總時間 |
| Seal 內 CONSTRUCT | 3 分 47.913 秒 | 包含在封存總時間 |
| 封存 wrapper 總時間 | 14 分 8.478 秒 | 不能再加上前兩行 |
| 正式 precheck | 4 分 8.739 秒 | exit 0 |
| admit | 3 分 49.191 秒 | exit 0 |
| apply | 55 分 32.177 秒 | 包含多階段，無完整內部切分 |
| health | 33 分 3.128 秒 | 命令總時間，不能等同服務探測時間 |
| acceptance | 28 分 37.266 秒 | 執行器階段名稱，不泛化為所有玩家功能通過 |
| finalize | 63 分 56.743 秒 | exit 0，FINALIZED，lease released |
| 正式六步合计，不含封存 | 189 分 7.244 秒 | precheck 至 finalize 各命令 elapsed 相加 |
| 上列六步加封存 | 203 分 15.722 秒 | 不含命令間隔及其他準備 |

該封存重用 Native build／symbols。stop、實體套用與 start 沒有可獨立相加的量測；apply 中直到 map 啟動約 50 分 42 秒，不能把這段全部標成停服時間。

同日較早 FFBE 嘗試：precheck 669.980 秒、admit 691.138 秒、apply 1011.874 秒後 exit 1。依各 attempt／exit UTC 相減，與 55F5 分開，不併算成一次成功部署。

### 5.3 10/12 最新部署到 health

| 步驟 | UTC 開始至結束 | 實測時間 | 原始證據 Q 下檔案 |
| --- | --- | ---: | --- |
| 封存 v2 | 05:01:46.027 至 05:03:15.646 | 89.619 秒 | seal-execution-v2.json |
| 封存讀回／binding | 05:04:19.782 至 05:04:35.531 | 15.749 秒 | seal-reader-receipt.json |
| 正式 admit | 05:26:44.871 至 05:27:03.686 | 18.815 秒 | formal-admit-attempt1.execution.json |
| apply | 05:30:13.326 至 05:37:10.109 | 416.783 秒 | live-apply-attempt1.execution.json |
| health | 05:39:41.911 至 05:40:41.826 | 59.915 秒 | live-health-attempt1.execution.json |

封存內部 PRECHECK 44.041 秒、CONSTRUCT 43.185 秒、SEAL_TOTAL 89.117 秒；外層 wrapper 為 89.619 秒，不重複相加。讀回記錄為 7,615 objects、7,655 refs、521,308,356 bytes，上限 521,335,454 bytes。

P 的 Native intent 至 completed 為 05:33:13.244 至 05:35:04.799，111.555 秒；Web 為 05:35:26.133 至 05:37:06.837，100.704 秒。兩者都包含在 apply，不能再加到總時間。Native runtime 的 login／char／map 啟動時間有紀錄，但沒有對應完整 stop span，無法算出真實停服秒數。

五項計時合計 600.881 秒；整段牆鐘 2335.799 秒，差額 1734.918 秒包含未獨立計時的準備、authority 處理或間隔。不能把這 28 分 54.918 秒直接稱為無效等待。

Q/deployed-health-concentrated.json 於 05:46:19 記載 `DEPLOYED_HEALTH_PASS_CR_OWNER_ACCEPTANCE_READY`、APPLIED revision 12、lease ACTIVE；CR1／CR2 新批工具測試未跑、Browser 登入待處理、acceptance/finalize PENDING。這是歷史 receipt，本次未查即時服務健康。

### 5.4 最慢三項及原因

| 比較集合 | 前三名 | 可確認原因及限制 |
| --- | --- | --- |
| 10/9 同一成功鏈 | finalize 63.946 分、apply 55.536 分、health 33.052 分 | 命令總耗時。程式碼存在靜態 bundle／predecessor 重驗路徑；缺少子階段 span，不能精確分攤每項花在 hash、I/O、服務或等待的比例 |
| 10/12 到 health 的計時步驟 | apply 416.783 秒、seal 89.619 秒、health 59.915 秒 | apply 包含 Native、Web 等多階段；seal precheck 與 construct 各約 44 秒；health 子成本未細分 |
| G108 歷史部署前瓶頸 | 57 至 74 分鐘級的 pre-lease 路徑 | 歷史引用集合 117,959 refs 與重複驗證，屬歷史版證據 |

不同批次的輸入、版本與證據集合不同，不能宣稱固定加速倍率。獨立打包、stop、bytes-copy、start、最新 Browser 與 finalize 的耗時為 NOT_MEASURED；沒有完整最新端到端驗收時間。

## 6. 可精簡項目與不能刪的項目

| 項目 | 現有證據 | 建議處置，尚未執行 |
| --- | --- | --- |
| deploy-dashboard-checkpoint.ps1、deploy-web-journey-atomic.ps1 | C 的 dispatch 規則禁止正式部署；檔案仍有可執行的變更流程 | 從正式入口與操作文件退役，保留 Git 歷史；目前不能稱為技術上已禁用 |
| 重複 bundle 驗證 | S/executor 約 1650 行 precheck／admit／seal 先 verifyBundle 再 assertBundleRelease；contract 約 672、684、704 行在缺 verified context 時重驗 predecessor | 同次呼叫傳遞已核驗 immutable context；跨階段只能依明定失效條件重用 |
| 全歷史展開 | 舊 G108 高成本；S/bundle 已引入 finite archive，約 286 行依 ACCEPTED_BASELINE_CLOSURE 選 finite seal | 將已實作的有限路徑收斂為正常新發布入口；舊 reader／rollback 相容仍保留 |
| 重新 build、完整 tests、fullreader、seal | 較新規則允許 exact binding 重用；10/12 已有限封存讀回證據 | 相同 SHA、設定與依賴才重用；差異只跑受影響測試 |
| Q 的一次性 wrappers | 寫死本機路徑，14 份未進已知 remote history | 後續把必要操作納入既有 tracked CLI，參數化輸入；不要逐批新增同類工具 |
| 單步 ACK／人工串接 | 規則要求整段接續；此次沒有完整間隔原因 trace | 一次編排直到適用驗收，真失敗才停；不能宣稱所有間隔可消除 |
| 純規則宣告 | 舊 scope 文件仍有 SOURCE_FIX_PENDING／LIVE_SPEEDUP_NOT_MEASURED；新有限封存已實作 | 後續更新規則狀態與版本證據，避免把歷史缺口當現況 |
| 自動適用範圍 | latest-superset、phase feedback 及 drain/persistence 的全面自動執行未由本次證據證明 | 列 coverage 缺口；不宣稱全接線，也不重建框架阻擋既定部署 |

重要限制：Web-only action 在 executor 另行 dispatch 到 web-only executor，不能直接把 Native 路徑的重複檢查結論套用到所有 Web 發布。證據重用也不能接受呼叫者自行宣稱 verified。

必須保留：GitHub exact source/tool SHA、authority、owner lease/fence/journal、新鮮 drift／preimage／容量／PID、資料保存與 rollback、必要 hashes、單一 runtime、health、玩家功能及真 Browser 驗收。不得為縮短時間改 sealed bytes、刪除回復資料或省略失敗檢查。

## 7. 最短安全流程建議

### Web

1. 解析 GitHub 上的 Web／工具 exact SHA、受影響檔案與 private asset manifest；核對有效 build／test 證據。
2. 一次完成差異、有限封存及讀回，綁定 rollback preimage。先做全部可離線完成的檢查。
3. 取得或核對同一 owner lease；fresh 檢查 authority、drift、容量與服務狀態，失效項才重驗。
4. 經既有受控 adapter 套用，只重啟確實受影響的服務。
5. health → targeted synthetic／TEST_PLAYER → 真 Browser 桌面／手機適用流程 → acceptance/finalize，釋放 lease 並保存 Git SHA receipt。

### Native

1. GitHub Native／工具 exact SHA；核對 build、symbols、能力 superset 及 source identity。build 有效即重用。
2. 停服前完成有限封存、設定／DB migration 差異、資料保存、rollback 與靜態驗證。
3. 同 owner fresh authority／lease／drift／PID／容量核對；使用既有 KRM Native adapter 受控停機、套用、啟動，保持唯一 runtime。
4. Native health／PA 恢復及資料驗證；有 Web 差異才接 Web 套用。
5. targeted synthetic／TEST_PLAYER → 真 Browser 玩家旅程 → acceptance/finalize。補給流程須證明補給後回設定地圖狩獵，不能只看服務啟動。

兩條流程均沿用有效證據，不要求每步人工 ACK；需要產品決策或安全拒絕時保留當前狀態。這是後續設計建議，不是本輪部署授權。

### 時間預算與驗收方法

| 範圍 | 建議工程目標預算 | 實測可信界線 |
| --- | --- | --- |
| Web，來源／build 已就緒，無額外 migration | 10 至 20 分鐘，含適用驗收 | 尚無本次純 Web 完整鏈樣本；這是目標，不是實測預測 |
| Native，重用有效 build，受控重啟，含適用驗收 | 15 至 30 分鐘 | 最新混合批次計時工作到 health 約 10 分鐘、牆鐘約 39 分鐘；最新 finalize 尚無完成耗時 |
| 新 Native build、大型 migration、額外人類確認 | 不納入上述預算 | NOT_MEASURED，須另列，不能承諾總時長 |

以上目標由最新已計時工作成本，加上 targeted 玩家驗收與收尾的預留時間設定；驗收及 finalize 預留尚未用完整新批次校準。不能將目標當硬性逾時終止線。

下一階段先在既有入口加有限 stage 計時，分開記錄 active／wait、cold／reused、bytes／objects、stop／start、health、Browser、finalize，再以相同 binding 比較優化前後。不需為此重跑舊完整部署。本輪未實作 instrumentation。

## 8. 後續順序與交付狀態

1. 先決定唯一 tracked KRM CLI 及工具 SHA，收攏 Q 中必要操作；依主線整合計畫處理，不新增工作樹。
2. 確認有限封存與 verified context 的實際接線，補子階段計時；保留 fresh gate。
3. 以一批已授部署驗證完整鏈，尤其補足 Browser 與 finalize 成本，之後再決定哪些歷史入口正式退役。

本次僅新增 DEPLOY_TOOLING_REVIEW.md。未動任何分支內容之外的工具、runtime、資料或歷史封存；未提交、未推送。無新增 Linear 任務或分支。全專案 active 分支數未重新盤點，不能由本報告推定。
