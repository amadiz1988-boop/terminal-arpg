# G8L-154 第三段驗證紀錄

## 第 3 項

正式封裝順序：提供已核定的 archive limits JSON（三個正整數 objects、references、physical_bytes）→ bind-finite-limits-v2.mjs --limits <檔案> → seal-once-v2.mjs。容量上限必須來自 release 輸入，缺少即拒絕，工具不替使用者猜上限。

binder 不再讀 archive-plan-only-result.json；concentrate-review 不再要求該結果。archive-plan-only.mjs 保留診斷用途，須明示 --diagnostic，預設拒絕。原 FiniteArchiveSeal.finish/assertArchiveCaps 與正式寫入前驗證保持不變，包括 CAP_PLAN_UNRELATED。完整 carry 預算以保守總額保留，未改成低估的容量預測。

語法檢查、缺少上限拒絕、預設 plan-only 拒絕通過。只測拒絕入口，未執行任何 Production seal。修改前既有 test-krm-release-tooling.mjs 為 66/66 通過；初次離線組裝缺少 v1.2.0 manifest，補入同一來源原始檔後通過。

## 第 4 項

verifyBundle 每次先計算 bundle 檔案 SHA256；同 process 以 SHA256 為 key，僅同一路徑、production root、testMode、binding 物件及 inputs 才重用成功結果。失敗不保存；其他情境完整重驗。不同 process 各有自己的記憶體 Map，不寫跨程序快取。依需求，重用時不重讀 payload/history；若其他程序修改 payload 而 bundle 本身未變，本程序不會重新檢出，apply 新程序仍完整驗證。

新增快取測試 3/3 通過，涵蓋成功重用、hash/context/binding 變更、失敗重試及新 cache 隔離。

## 第 5 項

新增 krm-timing.mjs，以 process monotonic clock 記錄 started_at、ended_at、duration_ms。程序退出時 stderr 輸出 KRM_TIMING_SUMMARY JSON 與 tab 分隔總表，stdout 保留業務 JSON。包裝腳本的既有 stderr 收集可保留子程序總表。摘要以区間聯集計算，列出啟動、步驟間與結尾 UNMEASURED_GAP，巢狀耗時不可直接相加。跨程序各自出表，不把未觀測的程序間等待偽裝成已量測。

涵蓋活動中的 12 支包裝腳本、verifyBundle／完整驗證、verifyFiniteArchive、finiteBaselineRefs、既有 PRECHECK／CONSTRUCT 等 phase、executeKrm 的 apply／health、readback 與 history.map(sealRef)。history 遍歷邏輯未改。封存兩支 v1 維持原始位元組。

2 個計時測試通過，確認 gap 算法、重疊不重計及同步／非同步值和原始例外保持一致。語法檢查通過。這是 source 計時接線，原本寫死的 S 工具路徑仍保留；正式使用新工具須依既有發布流程採用新 commit，並未修改既有工作窗或 Production。

## 第 6 項：離線對照完成

- 修改前：既有 release-tooling 測試 66/66。
- 修改後：同一套 66/66；快取 3、計時 2、真實 bundle／容量回歸 4，總計 75/75，0 失敗、0 跳過。
- 真實 fixture 驗證成功回傳內容與原版 deepEqual；錯誤 bundle hash 及改動 payload 的拒絕錯誤碼相同。
- 同程序重複呼叫重用成功結果；另啟 Node process 對已改動 payload 完整重驗並拒絕。
- 正式 finite finish 在無外部 plan-only 執行下接受合法上限，仍拒絕容量不足、objects 不一致及 metadata 預算不相干。測試中的 planOnly 僅用來建立小型 fixture 的預期值，沒有存取 Production。
- 計時總表實際產生，包含重疊區間與啟動／步驟間／結束空白。未量測完整 Production 部署耗時或程序間人為等待。

測試位置：C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12b4d-544b-7b93-bfc8-b377e045cb89\g8l154-offline

完整輸出：final-offline-tests.txt，SHA256 039e4dd59f1b6bc0b1a4a579d96e3cd69d9f8b19d60e28688b9cf73862f97fc0。原版 bundle 為 git show 56ba8214:ops/ro-stack/krm-release-bundle.mjs 的原始位元組，另存離線測試目录，不部署。

重現方式：設定 G8L154_BASELINE_MODULE 為原版 bundle 模組的 file URL，同目錄保有原版相對依賴；執行 node --test ops/ro-stack/tests/test-krm-release-tooling.mjs ops/ro-stack/tests/test-krm-bundle-verification-cache.mjs ops/ro-stack/tests/test-krm-timing.mjs ops/ro-stack/tests/test-g8l154-offline-regression.mjs。未設定 baseline 時，兩個前後對照案例明示 skipped，不當作對照通過。

既有 fixture 與 release-tooling 測試原樣來自 56ba8214，blob 如下：
- ops/ro-stack/tests/krm-executor-fixture.mjs: b2ab901428d1764dc0ccbaac5fdfbc560448e0f8
- ops/ro-stack/tests/test-krm-release-tooling.mjs: ded46db7950b2e4efd5755b1f59d9f09516daba5

先前禁止刪除的要求繼續遵守；本輪小型隔離 fixture 保留，路徑列於測試輸出的 G8L154_ISOLATED_FIXTURES_RETAINED。容量計畫的 finallyCleanup 欄位並未在本輪實際執行，不宣稱已清理。測試輸出、容量計畫及離線組裝只留本機，未當成部署工具的執行輸入。沒有新 worktree／分支、沒有 Production mutation、沒有 main merge。

範圍內檢查：快取 context 混用 FIX_MINIMAL（加入路徑／目標／binding 分隔）；原 shell stdout JSON 保留 FIX_MINIMAL（計時只輸出 stderr）；history 展開 NO_FIX（明示延後）；正式 source authority 採用仍須下一次發布時依既有流程核定，不能用本輪離線 PASS 替代。

## 收尾：外部入口唯讀盤點與計時另存

2026-10-12：檢查 252 個 Windows 排程動作、337 個 .lnk 捷徑，沒有 seal-once.mjs 或 bind-finite-limits.mjs 的直接引用，讀取錯誤為零。捷徑範圍為使用者／公用 Desktop、使用者／全機 Start Menu、Quick Launch、Documents、Downloads。

其他腳本以 rg --hidden --no-ignore 搜尋 .codex/worktrees、.chatgpt-projects、visualizations、Documents/Codex-Research、source、ghost-island-production/ro-stack；副檔名 ps1/psm1/cmd/bat/mjs/js/cjs/py/sh/vbs/wsf，排除 node_modules、.git、target，零命中、零錯誤。僅檢查文字引用與捷徑目標／參數，未證明動態拼接命令、其他磁碟或未列入目錄均不存在呼叫。排程、捷徑及外部腳本均未修改。完整範圍見 G8L-154_V1_EXTERNAL_AUDIT.json、G8L-154_V1_SCRIPT_AUDIT.json。

計時落檔：預設 <process.cwd()>/.local/ro-stack/deployment-records/timings/；可設定 KRM_TIMING_DIR 為本批部署紀錄目錄，子程序沿用環境變數。每個 Node process 退出時新增 KRM_TIMING_SUMMARY-<UTC ISO時間>-<PID>-<UUID>.json，使用 wx 防覆寫，內容與 stderr 的 KRM_TIMING_SUMMARY 相同。總表 steps 含時間戳、耗時；gaps 列出空白區間。目錄位於 sealed bundle 之外，不修改 manifest、journal、receipt 或 lease。

寫入失敗會在 stderr 輸出 KRM_TIMING_PERSIST_FAILED，既有業務退出碼保持不變；stderr 無法寫入時仍先嘗試存檔。硬終止程序不保證執行 exit hook。

收尾測試 77/77，零失敗、零跳過。新增兩個測試涵蓋時間檔名、獨立檔案、內容一致、預設／指定目錄、process exit 自動寫入、寫入失敗仍保留退出碼和 stderr 摘要。closeout-tests.txt SHA256：74b9cc9e62c24e2d8bae0c98091394fc823d5f1b5deedfe4030a2a8d4c2eaba7。

下一次正式部署必須取得使用者明示確認；部署後回報本批 KRM_TIMING_SUMMARY。本輪只開 main PR，不合併、不部署。
