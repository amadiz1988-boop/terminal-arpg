# G8L-104 Post-G95 deployment accelerator

## 通用部署工具的開發目的與取捨（2026-10-06 使用者明示）

### 目前工作線的具體交付條件

- 可由 published exact checkpoint 重建本輪 patch，逐項列出整合檔案與必要依賴；保留原 W2 dirty，不以本機修改代表已發布來源。
- 直接驗證同次重驗去除、連續未變 Web 的合法沿用、失敗／來源不符拒絕、CLI 成本輸出與真實進度顯示。沒有既有授權契約的路徑明列限制，不靜默新增 release schema。
- 以既有小型隔離 fixture 量測可執行的完整流程及失敗成本，清楚區分 setup、seal、apply、health、finalize；缺少的階段維持未量測。結果只證明隔離程式路徑，正式 SQL／停機時間與全程效益需 Production 證據。
- Acorn 缺件與歷史 raw pin fixture 限制分列；先前遭拒命令不改包裝重試。G104 持續完成其餘合法獨立步驟，不以該環境缺口作為整條工作線待命理由。
- 最終集中交付直接測試、已知限制、來源 checkpoint 與最小語意移植清單，G108 主線獨立推進。

目標：以本批必要的最少工作，選擇可驗收、可回復且總成本最低的部署路徑。工具服務於發布；封存、證明、派工與報告皆須有本批用途。下列方向優先於本文件較舊的工作順序及階段待命敘述；正式來源、權限、資料保存與唯一部署 owner 規則沿用。

- 必要工作集合＝已接受目前基線＋本批差異＋直接相依＋必要回復＋即時權限與狀態。祖先歷史供稽核，不自動遞迴納入發布。
- 優化順序：刪除無必要工作 → 沿用仍有效的結果 → 提前拒絕已知不相容輸入 → 平行化獨立準備 → 優化剩餘單步。拆批須能獨立驗收與回復，且計入每批重付的固定成本。
- 採用既有 executor、開源元件與已驗收能力。新依賴僅在現有能力無法滿足具體缺口且整體成本較低時提出；不新增第二套部署引擎。
- 一次只修有實測或可重現證據的瓶頸。記錄實際觸發、成本、最小修改及直接驗收；未知數值標示未量測。功能與測試完成後交付，不因補完報告而重跑已有效的昂貴作業。
- 版本、來源、contract 與已知必要檔案相容性先於大量 I/O 和停機。相同輸入重試須有已修正原因；結果重用必須符合原依賴及失效條件，fresh drift、lease、權限檢查保留。
- 計算完整發布成本，包含必要準備、失敗、重試、部署、驗收與收尾；階段拆名不扣除成本。巢狀或平行量測的 inclusive 時間不能相加冒充總耗時；僅量測部分階段時明列範圍。
- 管理介面需呈現本批各任務的真實進度、目前階段、耗時及阻擋原因。百分比依可知完成量計算；分母未知時顯示未定進度，不以時間推算假百分比。
- G104 獨立改善不自動成為 G108 的部署前置。每個交付分列規則已固化、程式已實作、直接測試通過、真實部署已驗證。source milestone 不等於工具整體完成。

本輪實作：既有 `profileValidation` 補記同步／非同步驗證的讀取、雜湊及解析失敗耗時，保留原錯誤；`report()` 增加依耗時排序的操作摘要、失敗成本及重用次數。每次重用仍讀取並驗證 bytes，失敗不寫入成功快取。摘要只涵蓋本次 profiler 已包覆的呼叫，不代表完整部署、跨程序成本或安全准入。
直接測試：`node --test ops/ro-stack/tests/test-krm-validation-cost.mjs`。實際部署效益仍待量測。此輪成本測試使用記憶體資料，不建立 runtime／封存副本、不新增依賴。

後續接線：原 CLI 使用 `--validation-profile true` 時，成功與 `STOP_RECOVER` 都輸出同一 profiler 的 `validation_profile`，包含原入口、已包覆階段及 `executor_total`。預設 stdout／退出碼維持；profile 不授權重試或跳過 gate。入口仍在執行的時間及未包覆的 Native／SQL 內部細節不偽造為已量測，強制終止不保證取得最終 JSON。使用既有 `--phase-evidence true` 可另觀察階段 ENTER／COMPLETE／ERROR。

進度顯示：既有發布監督頁與 API 增加 `progress`。KRM 從本批 journal 綁定的 bundle 推導 `stagesFor`，只讀本批各階段收據確認 hash、transaction、owner、lease、bundle 與必要 fence/config；不展開歷史。Web-only 使用既有 plan 已核實的六個流程階段。總百分比表示等權階段完成數，逐階段完成顯示 100%，未完成／未知分母顯示未定進度。套用 100% 不代表發布成功，健康、玩家驗收與結案仍由正式契約裁定。Browser fixture 使用隔離 API 資料；正式管理介面部署與 live 驗收另列。

SQL 檢查處置：`inspectKrmSqlAdmission` 與 rollover precheck 已在建包前驗來源內容；construct 寫入前的再核對保留以偵測途中變動。此項 NO_FIX，避免重複新增檢查。本候選不覆蓋 G108 已整合的 `krmSqlSourceSha` 來源策略。

同次驗證去重：正常 V2 的 release binding、動態 owner 與 state fence 檢查，由 `context`／`begin`／`rolloverBegin` 原有完整 `verifyBundle` 完成後立即同步執行，位於 lock、await 及寫入前；取消 executor 入口先完整開包一次的重工。特殊 abort／failed closure／cancel 入口及 staging 後 fresh 檢查保留。未加入快取、可外部注入的 opened bundle 或跨操作驗證重用。直接 V2 fixture 外部 preflight 讀取由 3 次降至 2 次（一回驗證＋一回複製來源 hash）；這個次數不代表完整部署速度提升比例。

### 2026-10-07 直接路徑修正與整合界線

- 連續 Web ADOPT：保存已驗證的原始 start proof bytes，另以本代 transaction／bundle／lease／fence／config 綁定 ADOPT observation。下一代只讀目前證據，沿用時仍驗即時 Dashboard identity。缺少合法 proof 的舊收據繼續 APPLY，不回填或改寫歷史。16 項直接回歸通過，含連續兩次 ADOPT、來源／fence／收據錯誤與 live drift 拒絕；隔離 fixture 36 refs、零 Web payload replay。完整 fixture 測試約 13.65 秒，包含建立、seal、apply、health、finalize；seal 單獨耗時未量測，不能當 Production 成效。
- 缺件提前拒絕：既有 TOOLING_DEPENDENCIES 從 manifest-runtime-closure.mjs 的實際解析位置確認 Acorn 可解析。缺件時在 manifest、WEB／BASELINE 與輸出前回傳 KRM_TOOLING_DEPENDENCY_MISSING。5 項純記憶體測試通過；真實缺件 probe 在 PRECHECK_TOTAL 1.464ms 失敗。此檢查不取代 runner 既有依賴 hash 准入，也不安裝套件。
- 執行成本：沿用 --validation-profile true，新增 prepare、apply:sql-*／config／native／assets／web、verify:*、finalize 的成功與失敗記錄。預設不增加 profiler 工作。CLI 錯誤保留既有 precheck／seal phase timings。2 項隔離執行回歸通過，6 項既有成本／CLI 回歸通過。已建 fixture 的 apply→health→finalize 實測 454.3573ms，模擬 Native 失敗流程 228.4897ms；不含真實 SQL／停機／服務啟動，不與其他 fixture 相加。
- 整合最小集合：contract 的 Web proof context／validator、admission 的目前 proof 收集、executor 的 ADOPT materialization 與成本量測、precheck 的 dependency resolve、三份直接測試。保留 G108 的 krmSqlSourceSha、Native ADOPT 與現有 release pins，逐段語意移植，不整支覆蓋。
- NO_FIX：Web-only 現有 releaseData／cutover 沒有 hash-bound accepted-baseline 輸入，--seal-contract 僅適用 NATIVE_SUCCESSOR；本輪保留舊路徑，不能靠 closure flag 跳過證據。歷史 raw pin mismatch 保留；缺 Acorn 的 PowerShell 路徑仍未通過，先前遭拒安裝命令未重試。此兩項不能宣稱全套綠燈。
- 2026-10-07 封存成本補證：既有兩個 fixture 定向 2 PASS。雙次 ADOPT 隔離流程 10862.8996ms；前代物件 seal 分別 163.7126／133.5910ms（已含於 prepare，不能重複相加）。第二次 prepare 391.7700ms、apply 1336.6773ms、health 593.5263ms、finalize 1520.2354ms。模擬 copy interrupt 的 seal FAIL 6.2097ms，未發布 bundle／final receipt。此量測為 sealPredecessorObjects 與既有隔離 executor，完整 release producer 仍受 Acorn 缺件阻擋，不能改稱完整正式封存驗收。
- 最小驗收入口：`node --test --test-name-pattern="interrupted object sealing|consecutive Web adoption" ops/ro-stack/tests/test-krm-rollover-binary-history.mjs`；先執行既有 storage-budget-guard 合法 fixture 計畫。沿用上一輪 progress／CLI／adoption 回歸，不重跑全套。原始數據：外部 G104 evidence 的 seal-cost.tap。
- 交付層級：source candidate 與隔離測試；正式部署、管理頁 live Browser、真實分段／總成本仍待 G108 原 owner 的合法流程驗證。本輪不取得其 lease、不變更 Production。

### 2026-10-07 Content-first 與 runner 耦合界線

| 必須保護的事實 | 比對順序與重用條件 | 拒絕條件 |
| --- | --- | --- |
| 產品 payload／來源 | 已授 exact source 與已綁定實體 bytes 相同，沿用既有 provenance | 真實內容、來源或 required capability 改變 |
| 工具語意／可用性 | 相同 graph bytes 沿用；真正內容改動才驗差異與直接相依 | 用檔名或任意兩份相同檔案冒充 authority |
| 實體表示 | 先比 Git exact source blob、worktree、expected graph hash；全同直接沿用 | 不同時限定追查 EOL、filter、encoding、ident；未知轉換仍拒絕 |
| 可變 preimage／lease | 每次仍驗當前 operation authority、lease、fence、Production 前像 | 舊 lease／fence／drift 結果取代當前事實 |

- 使用者最新校正：實際內容完全相同，不能因假設 checkout-filtered 的表示不同而拒絕。materializationIdentity 的 sourceSha 與 executor 由既有 caller authority 綁定；本 helper 仍不授權部署。先讀該 source blob 與實際 bytes，並確認 expected graph hash；完全相同不執行 hypothetical cat-file --filters，保留 clean tree 與 caller exact source／remote／operation gates。有真差異才走原 transform／EOL 驗證。不增加版本 pin、不變更舊封存、不改 checkout policy。
- checkout_filtered_equal 在未執行假設轉換時為 null，comparison 為 BOUND_SOURCE_BYTES_EXACT；執行 identity 使用本次真正比對的 bytes。這不宣稱同一 source 的所有可能 checkout 表示相同。
- runner 真正 bytes 變更另行處理：validateToolingAuthority 綁 exact source/head/remote/FP；assertBundleRelease core 僅排除 digest/cutover，仍含 executor。只改 Git commit／cutover 且 core、FP 相同，producer core 比對可沿用；其餘正式准入仍保留。改 runner 內容會變 FP，既有 service-index 契約不允許直接改原 sealed producer。
- 可沿用產品 artifact 與仍有效的直接測試；重用原 sealed bundle 且更換真實 runner 內容需要 PC 裁定新 authority 差異。最小提案是現有 operation authority 明確綁原 producer digest／bundle hash、新 runner source／FP、exact changed graph paths、直接驗收與允許 actions；僅這個精確分支容許 producer／executor 分離，payload／preimage／lease仍原規則。本輪不實作新准入契約。G108 原 reseal 流程獨立。
- retained consumer 同步採用本次已驗相同 bytes：只對仍有實際差異的 pinned rows 驗例外，不把已相同的 row 再當成 EOL 例外失敗。整合時一併移植 materializationIdentity 與 validateRetainedRepresentation 的此小段；保留108其他task/source/FP/pins與所有差異分支。
- 直接 materialization 測試 8 PASS：raw LF 在 autocrlf=true 下可沿用、改本機 EOL 設定 identity 不變、未執行會失敗的 hypothetical smudge、綁定hash不符拒絕、內容drift拒絕、真差異下未知filter拒絕、缺檔拒絕、原CRLF合法路徑與policy-only行為。fixture起初未刷新Git index造成clean_tree=false，已在fixture精確git add原兩檔刷新，無放寬clean gate；smudge fixture另設合法clean filter供既有status使用。既有歷史raw pin案例仍保留原FAIL，未改其預期或偽造Production證據。
- Git 原生表示與轉換定義參照 [Git gitattributes](https://git-scm.com/docs/gitattributes)。本輪只調整現有比對順序，不新增依賴、checkout normalization 或 trust framework。

### Changed-runner reuse 隔離候選範圍（2026-10-07）

- 授權範圍：既有 operation authority 與 producer-consumer 的候選驗證；不修改 canonical authority、安全權限、G108 source／在途封存或 Production。預設 production_admission=false，正式入口維持原准入。
- 必要輸入：舊 producer release digest／bundle hash／source／FP、新 runner exact SHA／FP、前後實際 graph bytes、精確變更清單、允許 actions 與直接相容驗收的 hash binding。只有被明確授權且直接驗證的 runner 差異可供候選消費；產品 core 與原 sealed bytes 保持相同。
- 驗收：同一小型合法 fixture 的舊 bundle 原地只讀、新 runner 候選可完成既有 payload／predecessor／rollback 消費檢查；缺 binding、錯 source、內容竄改、額外 graph 差異與未授 action 拒絕；記錄省掉的實際寫入／重封存步驟與失敗成本，正式速度維持未量測。
- 候選介面：evaluateRunnerReuseCandidate 作純資料檢查；consumeIsolatedRunnerReuseCandidate 限 mode=ISOLATED_CANDIDATE、OS temporary root 與 test_mode bundle，先呼叫原 verifyBundle，再經私有內部 token 呼叫 assertBundleRelease。既有正式 caller 取得不到該 token，預設 producer mismatch 仍拒絕。
- Producer→operation 接縫：producer release 在封存前存在，最後 bundle hash 由封存後決定；候選容許這個既有派生欄位及 executor_exact_sha 更新，其餘 cutover 身分逐欄相同。原 producer digest／bytes hash 不變，授權另綁最終實體 bundle hash，operation release 也必須指向該 hash；不能要求封存內producer自我預知包含自己的bundle hash。
- 動作最小化：candidate actions 僅 inspect，結果為 ISOLATED_CANDIDATE_PASS／production_admission=false。相容 evidence 的內容與 hash 均由該 release admission 明確綁定；候選驗證接受資料及實際 graph 差異，不自行宣稱執行過新 runner 的 runtime 行為。沒有 sealed producer_binding 的歷史 fixture 明標 AUTHORITY_BOUND_FIXTURE_BYTES，與真正 sealed binding 分列。
- 隔離驗收：候選 direct 26/26 PASS，原 V2 Native 定向 3/3 PASS；兩次 candidate consume 耗時 47.5648ms／43.3173ms，zero new seal calls／zero output writes，前後 sealed tree 與 STATE hash 相同。每次仍執行 verifyBundle，未宣稱省掉必要 bytes 驗證。23 個負例失敗 inclusive 成本 700.9515ms；25 次呼叫 inclusive 791.8336ms，不能相加，也不能拿此前完整封存時間直接相減計算 Production 效益。
- 驗收入口：`node --test ops/ro-stack/tests/test-krm-runner-reuse-candidate.mjs`；既有回歸 `node --test --test-name-pattern="V2 Native SQL Config" ops/ro-stack/tests/test-krm-v2-cutover.mjs`。先容量 guard，沿用合法 rolloverFixture、finally 清理自己的 temp；未複製完整 runtime。原始輸出位於 G104 evidence 的 runner-reuse-candidate-placeholder-direct-test.log 與 runner-reuse-candidate-native-regression.log。
- 負例涵蓋：無明確候選binding、舊／新來源錯誤、FP不符、release bytes／graph bytes／相容資料竄改、缺列／重複列、額外非runner變更、產品inventory／cutover變更、未授action、未指定隔離模式、fixture外路徑及payload竄改。正式預設assertBundleRelease與任意外來Symbol仍拒絕舊producer／新FP差異。沒有改canonical authority或讓108重跑。
- 已知正式接縫：verifyBundle 非 testMode 另驗 sealed tooling.git_sha 與 executor_tooling bytes；executeKrm 正式入口尚未使用候選授權。隔離 producer-consumer PASS 不代表上述正式入口已准入，也不取得 lease 或執行新 runner。正式採用由 PC 依實際操作處理，當前 G108 不等待。

### Changed-runner 真實隔離執行驗收範圍（2026-10-07）

- 延續既有候選，補「實際新 runner 執行」缺口：在合法 temporary source closure 執行 Node child，透過既有 test_mode inspect consumer 讀取同一舊 bundle。明確的小幅輸出行為差異須由實際 runner 程式產生，不能只填相容 PASS 聲明。
- 驗收界線：核對 child 執行身分、來源／runtime／輸入／結果綁定與預期輸出，原 bundle／STATE 不變，沒有重封存；錯來源、缺 binding 或錯結果不得標成功。只複製必要 tooling closure，不搬 runtime、不啟動另一套遊戲服務。
- 正式 Production 准入、canonical authority 與G108不變；既有時效性lease／前像／玩家驗收不可用此fixture替代。完成實際隔離結果後集中交付，不因仍缺正式採用而自行擴張安全契約。

- 已實作：既有 runner module 新增隔離 child inspect 接縫，父程序先驗明確candidate/source，再啟動綁定Node；child實際載入該runner、呼叫原consume／verifyBundle，父程序核對child PID、Node／runner hash與結果。fixture contract只暫時套用KRM.rollover並finally恢復；補齊原模組必要的ci824-krm-release-contract.json動態輸入並綁hash。
- 真實行為：同一份runner函式的inventory摘要由升序改為降序，兩個child PID 25368／29688均回傳原bundle的8個payload與預期降序paths；這是實際執行結果，非靜態PASS聲明。57檔工具graph與一份policy僅materialize一次；未複製runtime。
- 最新驗收：原intake 26 PASS＋actual execution 12 PASS，共38 PASS。涵蓋缺執行binding、Node bytes pin、錯source tuple、錯預期結果、fixture contract變動、未授action、Production/default模式、runner實體竄改及原payload竄改拒絕。原bundle／STATE hash保持相同，追加seal=0。
- 成本：兩次實際child執行815.2032／771.7164ms；10個預期失敗合計1804.5867ms；原fixture metadata-only reseal 1.7424ms，單次tooling graph＋policy準備35.1339ms。metadata rewrite只涵蓋小fixture JSON，不能當完整producer封存基準；保留原驗證，這裡證明免重封存的可執行路徑，Production加速仍NOT_MEASURED。
- 證據：G104 evidence 的 runner-actual-execution-test-20261007.txt、runner-actual-execution-capacity-20261007.json；入口 `node --test ops/ro-stack/tests/test-krm-runner-reuse-candidate.mjs`。SHA f...是OFFLINE_AUTHORITY_TUPLE_NOT_PUBLISHED_GIT_PROOF，實際執行來源由materialized graph FP、runner及Node bytes核對。正式scheduler／canonical authority／Production執行未接此候選，沿用先前正式採用邊界。

### 正式唯讀 consumer 採用準備（2026-10-07）

範圍卡：接續實際runner里程碑，完成既有`v2-precheck`的明確准入候選、直接正反測試與真實published-source證據。問題等級為正確性；最小解沿用immutable producer release、原bundle verifier與state freshness，另記實際executing identity。PC選A，full mutation／bootstrap契約不在本輪。預估核心與測試4至6檔、約250行；不操作canonical authority、不碰G108交易、不新建執行框架。

已發布來源證據：GitHub `refs/heads/codex/g104-preseal-identity-20261006`在查核時指向`8ad3cb030feaed8f0cb4928cb1ca85b87e547d08`。`4658f4e45402e39758d92924be7268f68d2acda1`與`f50a413fbf169db521024530d10cbf92835b91b8`皆為其祖先；從兩個commit的Git blob各自重建57檔static graph，只有`ops/ro-stack/krm-session-runner.mjs`改變。前後FP為`A14B9BD2917711E7DB4B520E30C9A438B997D785BAED543043A7C3961EE32623`及`5716AB0D4436EEFE208FF3F783A830E45208CEF497CB6E1E84C7D31681E9F191`。證據及可重跑腳本位於G104外部evidence的`published-runner-source-20261007.json`、`verify-published-runner-source.mjs`。這證明真實published graph關係，不把前輪offline SHA tuple或修改中的worktree宣稱為正式來源驗收。

採用基線限制：本輪正式接線會改authority／bundle／executor等graph成員，因此既有封存producer到接線後consumer的差異超過runner-only。舊bundle不能靠此候選直接放行。最小後續路徑是由PC正式採用接線後工具作producer基線，後續只改runner時沿用同一基線下封存；如要直接續用較舊封存，必須另有明確bootstrap契約，不能把runner-only規則放寬為任意工具差異。G108現行修復續作獨立。

已實作的consumer差異：`krm-v2-authority.mjs`從canonical authority、published producer ref祖先、當前tooling ref與兩端Git blob驗runner-only差異；`krm-release-bundle.mjs`在歷史展開前取得一次fresh authority，僅替代checkpoint HEAD相等條件，18份sealed executor、2份abort及Dashboard helper hash照常驗；`krm-release-executor.mjs`只把此路徑接至Native `v2-precheck`。無准入時維持原exact producer條件；未接入apply／resume／health／finalize。原release、lease與producer receipt identity不變，回傳`runner_precheck_adoption`另列producer、executing、authority SHA、差異及compatibility hash。

PC採用包的authority差異僅為既有`release_admissions[release_id].runner_precheck_adoption`，保留原status、owner、manifest digest、product version准入。該欄位需以下實際值，不能用展示值正式採用：

- `schema_version: krm-runner-precheck-adoption-v1`、`status: ACTIVE`、`actions: [precheck]`。
- `producer: {release_digest, source_sha, fingerprint, bundle_sha256}`全數等於原immutable release；`executing: {source_sha, fingerprint}`等於新canonical tooling及實體graph。
- `producer_ref`為同repository已發布heads／tags ref；producer source可為其祖先，無需每版本新建ref。所需Git objects預先fetch，consumer不隱式fetch。
- `producer_graph`為原完整排序`{path,sha256}`列；`changed_runner_rows`為精確`{path,before_sha256,after_sha256}`，限runner.mjs／ps1。
- `compatibility: {path,sha256}`指向**同一authority commit**中的JSON：`{schema_version: krm-runner-precheck-compatibility-v1, result: PASS, producer, executing, changed_runner_rows, actions: [precheck]}`。這是PC綁定直接驗收結果的准入資料，沒有取代實測。

可用操作入口為既有CLI。以下變數由原release owner提供核准實值，在已採用且clean的tooling checkout執行；本輪未執行此Production唯讀命令，沒有active adoption可宣稱通過：

```powershell
node ops/ro-stack/krm-release-executor.mjs --action v2-precheck --release $releaseFile --release-sha256 $releaseSha256 --bundle $bundleFile --bundle-sha256 $bundleSha256 --production-root $productionRoot --transaction $transactionId --owner $ownerTaskId --validation-profile true
```

最小後續採用順序：PC接受本source → 以相同接線工具形成後續producer基線 → 下次runner-only差異完成直接相容驗收 → PC在原canonical authority准入上述tuple → 原owner執行唯讀precheck。現有session runner只收mutation操作，本輪直接用CLI，不增加scheduler模式。完整mutation與legacy bootstrap仍未授權，唯讀結果不提供部署權限。

直接驗收：`node --test ops/ro-stack/tests/test-krm-runner-precheck-adoption.mjs` 48 PASS；既有authority定向7 PASS，source syntax及diff check PASS。直接案例呼叫真正authority／sealed-tooling判定，輸入為component facts；public CLI、Production完整bundle與正式adoption均未執行。原sealed executor／abort／helper逐一變造拒絕，錯owner、source、graph、action、dirty、缺准入及非runner差異拒絕。發布來源證據另由上述真實Git pair確認，兩者不混稱正式E2E。

Review處置：FIX_MINIMAL，同次precheck原先兩次fresh graph讀取合併到bundle consumer早期；FIX_MINIMAL，producer發布驗證接受合法祖先，避免分支前進後誤拒；NO_FIX，完整mutation／bootstrap超過PC選A範圍。兩份既有W2 dirty保留；無新增fixture、runtime或封存，未重跑fullsuite／歷史。

### 公開CLI實際驗證與下一批輸入（2026-10-07）

- 從08fbf908續作，實際執行`node ops/ro-stack/krm-release-executor.mjs --action v2-precheck --test-mode true`，exit1／`STOP_RECOVER`／`KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY`；這是公開CLI負例，公開CLI相容正例仍未執行。直接呼叫正式`assertRoot`對本隔離source root亦回`CANONICAL_PRODUCTION_REQUIRED`。
- 既有契約：CLI拒絕test-mode；formal root僅canonical Production；bundle precheck強制`canonicalLiveAuthority`。因此clean published來源本身不能讓隔離root取得正式唯讀准入。此輪沒有新增fixture、複製checkout、更動authority或Production；不為通過測試加入live authority注入。
- 後續可填交接包：外部G104 evidence的`next-batch-precheck-inputs.json`集中列固定source／canonical refs／root及待PC提供的exact release、bundle、owner、transaction、producer ref、executing SHA／FP、authority commit與相容證據。未取得的值逐欄標`PENDING_PC_BATCH_SELECTION`，整包標`PENDING_PC_NEXT_BATCH_SELECTION_NOT_EXECUTABLE`，不能當有效admission。authority欄位契約及既有CLI命令見上節。
- PC已決定由PC選定共享已採wiring基線的下一批producer／consumer，審核exact runner-only差異及相容證據後，授權原owner的canonical唯讀precheck。相容結果需同時有`eligible:true`、預期producer receipt identity、獨立executing／authority identity，且原bundle／STATE不變；錯bundle hash／未授action／來源變更應拒絕。當前G108交易不納入此包。PC不核准新增隔離authority/root契約；正式正例是PC下一批採用待辦，非104來源實作缺陷。
- 輸入取得位置：operation release由PC下一批派工提供，bundle及hash取該producer seal receipt；owner／transaction取release JSON並對canonical admission；producer SHA／FP取原release與Git graph，executing SHA／FP取clean已採tooling；compatibility取同一PC authority commit。完整欄位對照及一次正例exit0／eligible／身分／STATE不變驗收條件亦在輸入包。
- 證據：`public-precheck-boundary-evidence.json`；原48＋7直接測試及真published pair沿用。REVIEW處置為RETURN_TO_USER／PC：缺少下一批合法authority/root與exact batch輸入，屬正式採用決策；沒有同scope程式缺陷待修，不重試相同隔離正例。

### 同一部署內驗證重用候選（2026-10-07，PC核准）

目的：同一lease內，readonly Native gate不再重算executor剛完成的整份封存驗證。G108實測executor准入約18分鐘，gate在stop與start各重做一次。

- 寫入：`context()`完整verifyBundle後標記FULL；adapter在Native stop／start前呼叫`recordBundleVerification`，於`bundle-verification/<journal SHA256>.json`以writeNew寫入不可變receipt。內容：transaction、bundle hash、bundle.json實際bytes hash、lease id、fence、journal hash、lease executor SHA、目前工具fingerprint、驗證時間與耗時、reusable，以及自身digest。含G108／S16／Web recovery或runner precheck例外工具的開啟結果不可重用。
- 使用：`executorGate`以目前journal hash尋找receipt；全部綁定吻合時呼叫`openVerifiedBundle`，重開已綁定seal binding、manifest、baseline，並重算staged Native payload hash。其後的owner、lease、rollback、intent、executor claim、Production Native bytes檢查不變。綁定不符或缺少receipt時退回完整verifyBundle；digest不符拒絕`KRM_VERIFY_RECEIPT_TAMPERED`。gate回傳`bundle_verification.mode`與耗時。
- 直接測試`test-krm-bundle-verification-reuse.mjs`：在既有fixture的Native intent呼叫真實executorGate；無receipt為FULL、有receipt為REUSED、receipt寫入idempotent；bundle hash、bundle.json bytes、lease、fence、journal、executor FP／SHA、reusable、transaction任一改變都退回FULL；未重算digest的竄改拒絕；staged Native bytes改變拒絕；他人lease拒絕。
- 回歸：9份相關測試360項，336 PASS／21 FAIL；同一組在HEAD為359項、335 PASS／21 FAIL，兩邊失敗名稱逐項相同，多為既有Acorn缺件，沒有新增失敗。
- 耗時限制：fixture只有少數staged檔案，gate完整29.408ms、重用50.749ms，重用路徑的固定成本是計算57檔工具fingerprint，約20ms。這個fixture無法呈現規模效益，Production省時NOT_MEASURED；為量測規模另建大型封存違反容量規則，所以沒有做。

### 已知未解項逐項重核（2026-10-07）

| 項目 | 當前直接證據 | 處置與合法下一步 |
| --- | --- | --- |
| 歷史raw pin fixture | 原1FAIL根因是test把current checkout當歷史mixed-EOL資料。PC提供已接受G108 materialization，唯讀完整SHA256在測試前後均為3213CAA…50BF4D | `FIXTURE_SOURCE_FIXED / DIRECT_PASS`：使用明確G104_RETAINED_MANIFEST_FIXTURE檔案輸入，先驗原完整pin，graph列依該實際bytes計算；直接1PASS，錯檔案輸入預期拒絕，normalized blob與原有反例保留。未改pin／runtime，未寫入108或複製fixture；無此合法外部資料時明確HISTORICAL_FIXTURE_REQUIRED，不能宣稱任意checkout自足 |
| Acorn PowerShell fixture／完整producer | 原log斷在manifest-runtime-closure.mjs的require(acorn)；預設環境下own與canonical同一anchor都MODULE_NOT_FOUND，lockfile要求8.18.0 | `RESOLVED_WITH_EXISTING_CONTEXT`：PC確認並指定先前已核准的EXISTING_ACORN_EXECUTION_CONTEXT（%TEMP%\g8l96-existing-deps\node_modules，8.18.0，G108與G111同樣經NODE_PATH沿用）。只在單次命令設process-scoped NODE_PATH：原anchor解析成功，版本8.18.0；「two V2 overlays delete then re-add a path through canonical PowerShell and preserve the newer composite」1 PASS，5069.8453ms。輸出：外部G104 evidence的acorn-existing-context-anchor.txt、acorn-existing-context-overlay-test.txt。未安裝、restore、複製cache，也未改wrapper或全域設定 |
| 正式工具schema | 指定範圍的precheck、authority-adapter連線與schema查詢均為ragnarok，符合stack.config.psd1；rathena目錄及rathena_local帳號未混作schema | `NO_FIX`，沒有已重現的共用錯schema缺陷。G108臨時launcher事件保留原紀錄，不重做其修補或另建框架 |
| 公開CLI正例 | 沒有已准入共同基線bundle；PC已明確承擔下一批選擇 | `PENDING_PC_BATCH_SELECTION`，沿用前節交接包，不重試不合法隔離入口 |

已修正本分支共用缺陷：`rolloverBegin`在staging前用effective config，但staging後誤回historical config；最小語意沿用38dfd3aa的一行修正。新增兩項測試執行實際post-staging source statement、正式assertFiles及既有tinyHistory fixture；修前接受corrected bytes案例FAIL，修後2PASS，188.7034ms。這是component證據，未宣稱完整correction admission／rollover integration或Production PASS；容量guard及fixture清理沿用，無新框架。

歷史fixture新證據修復：PC明確授權唯讀單檔`C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005/ops/ro-stack/web-complete-manifest.mjs`；完整hash `3213CAA8942843A95045088CB93F825342F7215B6A055ED2D9F025B81750BF4D`前後一致。只讀入記憶體，不產生fixture／source副本。直接入口如下，1PASS（256.8782ms）；指定G104目前檔案的負例明確拒絕，沿用所有authority／byte反例並新增normalized blob拒絕。證據`historical-raw-fixture-repair-evidence.json`。這次更新取代先前raw資料不可用結論；Acorn與PC batch selection仍未解除。

```powershell
$env:G104_RETAINED_MANIFEST_FIXTURE = 'C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005/ops/ro-stack/web-complete-manifest.mjs'
node --test --test-name-pattern="G108 service index runner" ops/ro-stack/tests/test-krm-release-executor.mjs
```

證據集中於外部G104 evidence的`remaining-baseline-current-facts.json`、`remaining-baseline-audit.json`及原`v2-node-loader-trace.log`。這次schema查核只读指定tracked來源，未連DB；原兩W2dirty保留。

### G108 已確認問題的去重追蹤（2026-10-07）

處理方式：由 PC 的集中回件接收 G108 新確認事實，在本表按根因更新同列，沿用既有證據。每列記本批目的、失敗機制／證據、影響或成本、根因、現有修正、避免再犯的最小共用改動／直接驗收及狀態／未知。沒有具體部署結果影響者記沿用或延後理由。優先修共用判定，避免追加每版本pin、重複證明或新框架；記錄不等於新scope授權。真權限／架構變更交PC；不主動輪詢108、不催中途報告、不碰其來源／封存／Production，不新增其部署前置。

| 根因鍵與目的 | 已確認機制／證據及影響 | 現有修正與避免再犯的直接驗收 | 狀態／未知 |
| --- | --- | --- | --- |
| HISTORY_CLOSURE：本批必要功能盡快送達 | 祖先引用反覆成為發布前置；既有117959 refs、完整驗證1264057ms。CURRENT_BASELINE的SHA去重copy不等於消除每ref驗證 | 既有ACCEPTED_BASELINE_V1以已授目前基線／具名receipt與直接adoption／rollback閉包截止，保留離線解析、fresh drift／lease。29161322與先前closure fixture沿用 | 特定opt-in來源已驗；不把CURRENT_BASELINE舊路徑宣稱修復。正式總耗時未量測 |
| DUPLICATE_OPEN：保留必要來源驗證並減少重工 | V2入口與context/begin重複完整開包；既有外部preflight讀取3次 | 314d2e67共用原完整開包後同步binding判定，必要staging後驗證保留；直接fixture讀取降2次及錯release mutation前拒絕 | SOURCE_VERIFIED；整體加速比例未知 |
| CONTENT_ORDER：相同已授內容直接續作 | G108 raw LF與Git blob相同，假設filtered CRLF卻阻擋；證據g108-raw-git-runner-source-report.txt／runner-raw-git-binding-conflict.json | 0ecb3ce9先比blob／實體／bound hash，相同沿用，真差異才驗transform；8項直接正反案例。沒有新增EOL版本pin | SOURCE_VERIFIED；正式採用狀態另由PC/G108回件，不推測 |
| RUNNER_PRODUCER_COUPLING：工具小幅變更不重做未變產品 | 新runner FP與原producer core不同，既有V2_EXECUTOR_EXACT_SHA_MISMATCH／V2_PRODUCER_RELEASE_CHANGED拒絕；舊報告seal+verify502.101s只是該次觀察 | 4658f4e4隔離明確binding重用原bundle；f50a413f實際child執行不同排序行為，38PASS、追加seal0、bundle／STATE不變。保留必要verifyBundle | ISOLATED_EXECUTION_PASS；正式authority／executor採用未完成，不能把fixture時間當Production收益 |
| LATE_DEPENDENCY：已知缺件先拒絕 | 既有PowerShell fixture走到parser才MODULE_NOT_FOUND；Acorn缺件仍存在 | dd50ca1e在第一個precheck phase以實際helper anchor解析依賴，5項測試，1.464ms缺件拒絕；失敗phase成本保留 | SOURCE_VERIFIED；完整producer仍缺合法依賴環境。先前遭拒安裝命令不繞過 |
| INHERITED_WEB_PROOF：未變Web保持服務 | 首次ADOPT後缺本代可直接引用的ownership，下一批退回APPLY | dd50ca1e保存原proof bytes＋本代observation，36refs隔離雙ADOPT零Web重播，保留fresh identity／drift拒絕 | SOURCE_VERIFIED；正式部署效果未驗證 |
| COST_VISIBILITY：依真實耗時決定優化順序 | profiler漏掉失敗，SQL／停機等分段原先未知 | aeacf517／314d2e67／dd50ca1e記失敗與apply/verify成本；9b2efa2c補object seal分段，f50a413f補actual child成本。巢狀時間不重複相加 | SOURCE_VERIFIED；正式SQL／停機／啟動／玩家驗收總成本仍未知 |
| G108_NATIVE_ROLLBACK_DUPLICATE_PREIMAGE_20261007：每個目標保留完整回復bytes | PC確認runner在820.922s於HANDOFF失敗；8列實際6個唯一路徑，同hash重複被raw列數判為缺失；來源為g108-rollback-coverage-incident.txt及b7dc577f032de881658bf9b0de465302e5f14bc5 | 重用108共用去重修補：producer唯一path，consumer僅合併同hash RESTORE_PREIMAGE覆蓋，仍驗每份backup，異hash／缺hash／remove／unknown拒絕。直接6 PASS及staged verifier紅轉綠為owner evidence；完整runner未重試 | SOURCE_FIX_READY；Production已staging／handoff／failure，owner回報未SQL4 apply或Native重啟；該次錯schema index0證據已撤回，DB證據狀態見下列schema根因；舊bundle與handoff保持immutable；PC後續回件：108已完成exact retained-handoff續作，tool8dd0bcb4／authorityd6df314b正式採用；此為PC確認摘要，G104未重驗現場，玩家驗收結果未提供。既有runner-reuse涵蓋更版重封存成本，不新增framework或108前置 批次結案：RESOLVED_ADOPTED，108修補b7dc577f已採用，G108_SERVICE_INDEX交易FINALIZED。 |
| G108_LAUNCHER_DB_SCHEMA_20261007：手寫launcher檢查與工具語意不一致（含索引欄數事件） | PC轉送owner回報兩次同根因：①臨時launcher兩處唯讀SELECT硬編碼rathena，canonical stack.config.psd1及原2efb證據為ragnarok；ERROR1142在prepare前停止，無runner／Production writes。②native launcher r1以information_schema.STATISTICS計數===1判斷索引存在，但每個索引欄位一列，5欄索引應為5，前置檢查擋下，未執行 | 108分別修正：兩處SELECT改ragnarok（launcher hash 3D5D59CCFEA022A7593B13710D9EC34A7A20CDBD0AF90A9846E0FA241621394C），r2一行修正索引計數。預防方向：launcher直接呼叫工具既有判定函式（例如krm-authority-adapter的classify、canonical配置），避免另寫一套語意。G104工具查核：classify逐欄讀STATISTICS並依SEQ_IN_INDEX核對每欄名稱、順序與型別；schema皆ragnarok；NO_FIX | OWNER_REPORTED，PC未重跑；前一事故錯schema的index0證據撤回，fresh證據B/service-index-preapply-db-8dd0bcb4.json，原有效2efb ragnarok證據保留；不以錯誤檢查結果推論SQL實際狀態。launcher改呼叫既有函式尚未實作，不改108現場 批次結案：RESOLVED，108 launcher已修正並完成部署；改由launcher呼叫工具既有判定函式的預防仍未實作。 |
| G108_EFFECTIVE_CONFIG_FALSE_DRIFT_20261007：fresh drift依已接受有效基線 | PC確認runner139c472e約814秒EXIT1；staging後用oldBundle.config比現行stack.config誤報KRM_FILE_STATE_CHANGED，相同actualbytes對effective.config通過；HANDOFF revision0 stages空，owner回報未SQL4／Native替換／重啟 | 38dfd3aa一行改effective.config，PC已讀diff，owner直接驗收24PASS；G104已重用該一行修補；component紅測1PASS／1FAIL，修後2PASS：已接受effective bytes通過，真正byte drift仍拒絕 | PC回報正式tool38df／authority8a471已供108採用續作；舊bundle5950449B不改。G104不重做108現場修補，不追加其前置 批次結案：RESOLVED_ADOPTED，38dfd3aa已採用；G104同語意修補6cd4b331為候選。 |
| G108_SERVICE_INDEX_SQL4_APPLY_FAILURE_20261007：外部命令失敗須保留結構化證據 | 使用者轉述且PC讀108 final：handoff通過，SQL0–3完成並保留既有ADOPT／沿用語意，不宣稱重做DDL；SQL4新增索引失敗，唯讀index absent；Native未替換／重啟，原TX／backup保留未重送。108確認可證根因為觀測缺陷：sqlTransport的spawnSync exit／error／stderr被need()及applySql catch兩層吞掉；原runner stderr空、general_log／performance_schema OFF、errorlog無SQL4錯誤；同client／argv唯讀SELECT exit0、index absent。原run 1431.022秒，每次恢復另需重新驗證 | 108修補f2f6bc17保留綁TX／lease／bundle／SQL hash的紅遮transport failure receipt，6／6 PASS為owner proof，PC讀報告checker PASS 01957d0d。G104自身adapter與測試和f2f6bc17前一版完全相同，同型吞錯成立；原樣移植兩檔修補（不含108專屬authority清單）。修前新測試因缺krmSqlTransportError載入失敗；修後直接6 PASS，整份adapter測試76 PASS。precheck唯讀SELECT亦只回固定碼，但在寫入前失敗關閉且無成本證據，NO_FIX | RECOVERED（owner reported，PC讀108報告與diff）：PC授權的單次恢復成功，SQL4 receipt完成，索引五欄readback與封存一致，config stage完成，journal READY rev7。根因仍為錯誤訊息被吞；MariaDB原始拒絕原因UNKNOWN，不可標為metadata lock或timeout。G104不碰108、不新增其前置 批次結案：RECOVERED，單次恢復成功並完成部署；G104結構化錯誤證據fd65c72c為候選。 |
| G108_NATIVE_GATE_TIMEOUT_20261007：gate上限依實際工作量，同一部署避免重複完整驗證 | owner reported，PC讀108報告與diff：Native stop前的唯讀native-gate重驗整份封存，被預設300秒上限強殺（KRM_NATIVE_GATE_TIMEOUT）；lifecycle stop未呼叫，Native原PID未變、bytes未換。executor准入同等工作約18分鐘；先前只有G108_NATIVE TX有1200秒例外。成本：stop嘗試約5分鐘失敗，start也會再跑一次gate | 108修補03726d09只對本TX加長gate 1800秒／caller 2100秒並加單次重送claim，已正式採用。G104同型成立：gate固定300秒、caller固定600秒，只有G108_NATIVE寫死1500／1200秒。G104最小修正：context()量測同一程序完整verifyBundle耗時；adapter把gate上限設為實測×2＋60秒（300秒至60分鐘），只傳給stop／start，caller預算同步為gate＋300秒；PowerShell驗範圍，只延長、不縮短既有pin，未提供時維持300秒。直接5 PASS，adapter 76 PASS，V2 Native定向3 PASS | RECOVERED（owner reported，PC讀報告）：108 Native單次續作成功，停機約4分鐘，新PID啟動，journal READY rev9。(a)SOURCE_FIX_READY，未進正式採用；正式效益未量測。(b)PC核准後已在G104分支實作驗證重用候選：executor完整verifyBundle後，於Native stop／start前寫入以journal hash命名的不可變receipt，綁bundle hash、bundle.json bytes hash、lease id、fence、journal hash、executor SHA／FP與驗證時間及自身digest；gate吻合時只重開已綁定manifest／baseline並重算staged Native payload，lease、rollback、Production Native bytes照驗；不符或缺少退回完整驗證，digest不符拒絕。SOURCE_CANDIDATE，未正式採用；正式效益未量測。不碰108、不新增其前置 批次結案：RECOVERED，單次續作成功並完成部署；G104量測式上限c102f0f8與驗證重用8b95e1dc為候選，PC將在下一適用批次實測採用。 |
| G108_BASELINE_WEB_OWNERSHIP_SHAPE_20261007：同一函式只回一種形狀，新路徑上線前有直接測試 | owner reported，PC讀diff：Native續作後web stage（ADOPT只驗證、無intent無寫入）TypeError；ACCEPTED_BASELINE_V1路徑adoption回傳predecessorEvidence {value,ref}，舊路徑回傳{value,file}，executor固定讀.file；這是基線路徑web分支首次在正式環境執行。成本：一次完整runner前置（含約18分鐘封存驗證）白費 | 108修正7316e323以adoptedWebOwnershipReference統一兩種格式，已正式採用。G104查核：本分支predecessorEvidence兩路徑都回{value,ref,file}，不會TypeError；但executor第401行live Dashboard檢查只在正式模式執行，隔離測試從未經過，與事故同型的覆蓋缺口成立。最小修正：移植同名helper並用於該行（有file時結果與原行相同），在既有基線連續Web ADOPT測試的g3（首次基線ADOPT）以真實verifyAdoption結果驗證helper解析出的proof hash一致且含Dashboard PID，並驗缺值／路徑逃逸拒絕；直接1 PASS，binary-history＋executor 89 PASS | Web分支覆蓋已補；基線路徑的assets增量ADOPT（asset_delta）當時沒有fixture覆蓋並記為缺口，後於正式環境首次被走到，見G111_ASSETS_ADOPTION_CONTRACT_20261007，已補fixture與修正。不碰108、不新增其前置 批次結案：RESOLVED_ADOPTED，7316e323已採用；G104覆蓋與統一解析cf35f03a為候選。 |
| G111_PRODUCER_BOUND_PREDECESSOR_20261007：前代驗證讀前代自己的封存合約，不寫死特定交易；併入G111_ADDITIVE_ASSET_RETIREMENT_INHERITANCE_20261007 | PC轉送G111紀錄：現行正式工具7316在G108之後任何下一批都會卡住，三個根因：前一筆交易擁有者驗證綁死G108 hub特定bundle hash；前代SQL比對用目前KRM的4段合約而非前代自己的5段合約；退役素材來源只往回查一層。另一小事：G111 owner在重跑前刪了第一次失敗的結果檔（錯誤內容保留在報告）。新增同型事件：彩虹圖片additive successor因verifier在asset_delta停止，遺失finalized Native前代的`public/ro/client/ui/original/login/t_login.jpg`退役繼承；首次封存約104秒失敗，seal output不存在、Production writes=0（PC轉送owner evidence） | 857ed13c已成為canonical tooling。G104三項同型皆成立，另缺canonical 28fb9686（ACCEPTED_BASELINE_V1下前代封存退役被丟棄，已確認事故84b726），兩者語意移植：owner改由前代自己的sealed binding證明，legacy不變；SQL比對改用傳入合約；退役紀錄在ACCEPTED_BASELINE_V1也帶入，並經未改素材的繼承者往回查（最多4層）。退役測試5 PASS；producer-bound讀真實前代的2項需G111_PRODUCER_PREDECESSOR_ROOT，依設計略過、未讀G108／G111現場。8份相關回歸359項335 PASS／21 FAIL，與HEAD失敗名稱逐項相同。新增SOURCE_FIX：G111 owner以`cc7f6f66b9e95b1e9ed1e8505b650e50c0bd5888`修正`ops/ro-stack/krm-private-asset-gate.mjs`及`ops/ro-stack/tests/test-krm-retirement-admission.mjs`，直接finalized Native predecessor與asset-adopting finalized successor兩案2/2 PASS（PC轉送）。已讀既有實際chain唯讀證據`C:/Users/Administrator/.codex/visualizations/2026/10/06/01a11300-a06b-7822-b331-3ee3c2443b52/g111/g111b/retirement-chain-regression.json`：PASS、保留上述退役path及hash、53226.8706ms、Production writes=0。既有inheritance規則涵蓋additive assets；僅補該路徑的直接驗收，沿用既有chain證據 | G104原修正SOURCE_FIX_READY，未正式採用。新增事件為G111 SOURCE_FIX＋EXISTING_CHAIN_PASS；G111b已APPLIED，acceptance尚未final，不能標FINALIZED。失敗結果檔被刪屬人工操作；工具的failure receipt以writeNew不可覆寫保存，NO_FIX，記為共通規則：保留失敗證據後再重跑。本次只補同列證據，未重跑全歷史、未另做parallel tooling修正，不作任何人前置 |
| G111_ASSETS_ADOPTION_CONTRACT_20261007：同一函式所有呼叫點一致傳合約，新路徑上正式環境前有直接測試 | PC轉送G111紀錄：apply在assets階段STOP_RECOVER（KRM_ACCEPTED_BASELINE_NOT_BOUND），玩家可見內容未變。根因：krm-release-executor.mjs在asset_delta路徑三處呼叫verifyAdoption沒傳ctx.contract，退回舊合約而不認得ACCEPTED_BASELINE_V1。成本：一次apply的完整前置驗證白費，另需單次重發路徑與authority amendment。這正是G108_BASELINE_WEB_OWNERSHIP_SHAPE列記下、未擴修的asset_delta覆蓋缺口 | G111 owner修正並補fixture中。G104同三處同型成立（第389、1276、1481行）。fixture修正：consumerFixture在ACCEPTED_BASELINE_V1模式先把基線與前代設定綁進封存合約再讀歷史，reverseFixture轉傳evidenceClosure。新測試以producer封存合約＋ACCEPTED_BASELINE_V1＋private asset_delta走正向assets ADOPT：修前在executeKrm第1276行重現KRM_ACCEPTED_BASELINE_NOT_BOUND，三處補傳ctx.contract||historicalKrm後1 PASS（5.18秒）。另加來源一致性測試，要求executor所有verifyAdoption呼叫都傳合約 | SOURCE_FIX_READY，未正式採用。在既有Acorn環境下10份相關測試367項：363 PASS、3 SKIP、1 FAIL；該失敗「realPayload TestMode recover-web」在HEAD同環境以相同錯誤失敗（PowerShell rollback的LiteralPath為空字串），屬Acorn解除後新暴露的既有問題，已於KRM_FORWARD_ROLLBACK_EMPTY_BACKUP_20261007判定並修正。不碰G111 |
| KRM_FORWARD_ROLLBACK_EMPTY_BACKUP_20261007：KRM正向phase中途失敗的自動回復要能找到備份 | PC授權有界診斷。recover-web測試在Acorn解除後失敗：PowerShell自動回復回報ROLLBACK_FAILED，LiteralPath收到空字串，HEAD同樣失敗。判定為真實canonical缺陷，不是fixture：krm-dashboard-phase.ps1的KRM正向phase設定$script:krmRestoreGate，但正向entry沒有Backup欄位；Restore-All只要krmRestoreGate存在就讀$entry.Backup，得到$null並傳給Get-Sha256。只有governed abort的entry設定Backup。由f3c2758d（governed abort回復）引入；canonical 857ed13c有相同程式碼 | 最小修正（deploy-dashboard-manifest.ps1一行）：只有entry實際帶Backup欄位時才使用它；正向entry改用本次RunRoot\backup，與正向payload receipt記錄的backup_path相同；備份hash核對不變。原失敗測試轉綠1 PASS；Acorn既有環境下4份回歸247項243 PASS、3 SKIP、1 FAIL，失敗為未設歷史fixture環境變數的raw pin案例；5個真實PowerShell abort反向群組全部通過 | SOURCE_FIX_READY，未正式採用。G111現行rollback受影響：唯讀檢查G111_RAINBOW_WORLD_MAP_20261007_b0a7938，journal READY rev8，已完成SQL／config／Native，assets與Web尚未開始；若接下來assets或Web在停Dashboard後的檔案替換中途失敗，PowerShell自動回復會以ROLLBACK_FAILED停在STOP_RECOVER（fail closed）。executor的governed abort使用rollback.json，Native 6、Web 7479、config 10筆preimage的backup_path全有值，不受影響、可回復。未修改G111任何檔案、未執行rollback |
| G111_DASHBOARD_STOP_GENERATION_20261007：寫入者與檢查者共用同一時間格式，專用繞過不掩蓋通用路徑 | PC轉送G111紀錄：resume第二次停在assets，deploy-dashboard-manifest.ps1第535行DASHBOARD_STOP_GENERATION_CHANGED。dashboard-service.ps1第105行把startedAt寫成Unix毫秒數字，停止gate直接[DateTime]轉型當ticks，又要求與程序建立時間完全相等（實際差約8ms），凡由dashboard-service啟動的Dashboard都過不了；G108走專用g108_dashboard證明繞過而未發現。成本：又一次完整resume前置白費，第一次單次claim已耗用 | PC選有界比對（0~5000ms、PID相等、既有執行檔身分照舊），G111部署窗處理中。G104同型成立（同兩行）。最小修正：job-breakaway-launch.ps1新增共用ConvertFrom-UnixMillisecondsUtc與Test-LaunchStartedWithin，只接受dashboard-service的Unix毫秒格式，state寫入時間須晚於程序建立0~5000ms；停止gate改呼叫它，PID相等與Assert-DashboardProcessIdentity不變；寫入端格式不變（dashboard.mjs也讀此欄位）。TestMode在此行前返回，既有回歸走不到，因此新增直接測試：取dashboard-service實際寫入運算式並經JSON往返，在Windows PowerShell 5.1與pwsh 7驗8／0／5000ms通過、5001ms與早於程序建立拒絕、缺值與格式錯誤拒絕，並以同資料重現舊比對失敗；另驗gate改用共用函式。3 PASS；相關回歸736 PASS | SOURCE_FIX_READY，未正式採用；canonical cf67ee7f尚無此修正。不碰G111 |
| G111_PLAYER_TELEPORT_ERROR_MASKING_20261007：驗收矩陣含連續操作、冷卻到期與真實錯誤設定的可行動原因 | PC轉送G111窗診斷（使用者回報傳送失敗）：①世界地圖開啟時只讀一次冷卻，按鈕停在「43秒後可再次傳送」不更新，看似野外到野外不能傳；②伺服器把ATTACK_SKILL_CONDITION_UNSUPPORTED、SUPPLY_HOME_REQUIRED等可行動錯誤遮成「伺服器操作失敗」，玩家無法自行修正；③城鎮清單混入野外存檔點與室內服務點；④同名地圖與「含延伸區域」網格標籤造成名稱對不上。①②③為78dc基線既有，工具與瀏覽器驗收當時都沒抓到 | 只記錄。G111窗負責產品診斷與修正；G104無對應部署工具程式缺陷，未改程式 | 根因在驗收範圍：當時只測單次傳送，沒有測連續傳送、冷卻到期後的畫面更新，也沒有用真實玩家錯誤設定確認畫面顯示可行動原因。預防方向：玩家Web驗收矩陣加入連續操作與冷卻到期、以真實錯誤設定驗證錯誤訊息可行動。不碰G111，不作G111前置 |

G108批次結案（PC最終交接，去重鍵G108_FINAL_LESSONS_HANDOFF_20261007）：G108_SERVICE_INDEX_20261006_bfd4c1a已FINALIZED、lease released、drift CLOSED；final receipt 692731F2DC520509A6F0FA4695D78D03E1A8D40FA766F9E83BB89B81D062D895，PC親核hash、journal FINALIZED rev12、closed.json存在、新Native PID存活；finalize約33分鐘。報告`C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-live-browser-20261005/g108-finalize-report.txt`（PC checker PASS a0266b930c5e7d21）。上表六列已收斂為已恢復或已採用修補；G104未獨立重驗現場。

本批最主要的時間成本是每個gate都重驗整份封存，每次15～20分鐘，apply、Native stop／start、finalize各自重驗。對應的G104候選為c102f0f8量測式逾時上限與8b95e1dc同一部署驗證重用，由PC在下一適用批次實測採用；實際省時待該批次量測。

既有歷史raw pin fixture不符單列為 BASELINE_TEST_LIMIT，保留舊FAIL及原因，沒有重現本批正式產品失敗時不把修歷史測試變成發布前置。SQL寫入前再驗防止途中來源變動，屬有具體用途的保留檢查，NO_FIX；不以減少檢查數為目標。

查閱日期：2026-10-02，Asia/Taipei。
PC_RESUME_AUTH：ef4710a1-53e9-472f-adac-9c6539fb64a4。
G95_FINAL_ACK：167e07da-7064-4110-8b68-adc045a13a9e。
tooling 基線：6f3253c0d8071b3468f9fbe21d9c1ca7ad38f933。
authority 基線：c9d6a415538f00520aa18477202f310ce3f3a821。
候選分支：codex/g8l104-post-g95-integration-v1。

沿用 canonical KRM executor、admission、seal、lease、fence、journal、apply、
acceptance 與 terminal recovery。44e244b 是已接受的來源輸入，整合前以
8f458a49、44e244b、6f3253c0 做逐 capability 三方比較，沒有整支覆蓋或盲目 cherry-pick。
矩陣、測試、materialization、exact SHA、量測及認證結果保存在外部
C:/Users/Administrator/Documents/Codex-Research/g8l104-post-g95-integration-v1/。

G95 已結案。來源、Browser fixture、唯讀 live certification、paired candidate 與
canonical adoption 分別報告。source PASS 不構成新產品發布或 PC 接受。
監督介面的 source patch 尚未部署到正式 Dashboard。

## 固定工具與資料界線

krm-release-executor.mjs 是唯一部署入口。release data 保留 immutable manifest、
owner、transaction、source pins、composite predecessor 與驗收契約。
krm-accelerator-evidence.mjs 提供純驗證及共用 evidence helpers，不取得部署權威。
原 executor 的 stale-lock commit 與 immutable terminal resume 呼叫共用驗證。
歷史 G95 raw admission、sealed plan、receipt 與 producer identity 保留。
新增 phase evidence 只是 evidence chain，正式狀態仍由原 KRM journal 決定。

krm-failure-signatures-v2 有 16 個 immutable 規則，各保存 error code、斷點、cause、
paths、remediation、evidence、tests、safe continuation 與 hard stop。
未知規則 BLOCK 並要求 bounded diagnosis。safe_auto_continue 只指原 owner 在原授權內
窄修、affected test 及續作，沒有自動 mutation、改權威或降 gate。
runtime 不得寫 catalog；新規則走 source commit、tests、review、versioned adoption。

## Deterministic read-only plan

v2-deploy-plan 的 release、authority、snapshot、planning 四份輸入均要求 raw SHA256。
plan 不 fetch、不 claim lease、不開交易、不寫 Production。
產品模式驗 source／manifest、current finalized product、canonical authority、
materialization、protected live paths、semantic delta、predecessor／overlay、next fence、
逐檔 rollback preimage／absence、secret key presence、OAuth／schema、runtime／ownership、
Browser controls／desktop mobile、dependency-bound evidence 與 resume capability。
DB 不可逆變更保留 blocking contract，不假設 SQL 能回復。

舊 base 與 current finalized Web SHA 不同，即使沒有路徑重疊也拒絕整支覆蓋。
輸出 PASS／BLOCK、FIRST_BROKEN_TRANSITION、REMEDIATION_ID、REUSE_TESTS、
RERUN_TESTS、INVALIDATED_RECEIPTS、ROLLBACK_COVERAGE、base／delta／protected paths、
overlay 與 next fence。resolved:true 不足以消除已觀察 failure。

TOOLING_CERTIFICATION 使用 krm-tooling-certification-scope-v1，驗原 G95 finalized
receipt、fresh collector raw evidence、完整 payload／刪除項目及 state anchors。
候選工具與歷史產品 executor 分開記錄，不製造 release／admission。
next_fence 是唯讀衍生值，沒有寫入或取得 fence。

## Materialization 與增量證據

SOURCE_IDENTITY = Git commit、tree、blobs。
EXECUTION_IDENTITY = canonical checkout-filtered bytes 與 materialized fingerprint。
逐 executor 檔記錄 attributes、core.autocrlf／eol config origin、blob／filtered／worktree
hashes 與 EOL。filtered 必須等於 worktree 及 fingerprint inputs。
缺檔、非 EOL transform、未接受 filter／encoding／ident 或 dirty source FAIL CLOSED。
raw blob 與 CRLF worktree 不同可通過 exact EOL-only 證明。

krm-validation-evidence-v2 綁 actual PASS receipt bytes、test id、宣告且完整的 dependency
closure、fixture version、適用 executor／authority semantic／environment／materialization
identity。source SHA 保存 provenance；跨 SHA 重用依 dependencies 決定。
未知 graph、缺 identity、receipt 漂移或 dependency 改變均 RERUN。
CSS-only 保留無關 Native proof，Native-only 使宣告 Native dependency 的 proof 失效；
authority metadata 只使宣告該 dependency 的 proof 失效。
checkout policy 改變且改動 materialized bytes 使證據失效；只有 policy metadata 改變、
bytes 相同時保留 execution identity。

## Resume、reboot 與恢復

phase projection 驗原 admission／manifest／journal／child receipt／final receipt，
只重用 hash-bound prefix；依賴失效從第一個斷點續作。
phase evidence 使用 wx／fsync、previous SHA，不能改寫既有 journal。

HOST_REBOOT_IDENTITY_RECONCILIATION_V1 驗 unchanged transaction／owner／lease／fence／
pending／journal／Web／Native／config／SQL／assets／manifest 與 single runtime。
PID／start drift 與 product drift 分開。原固定流程只做所需 identity／ownership／sentinel
reconciliation，不 reapply payload、不開 release／lease。
本候選沒有執行 Production lifecycle。
86400 秒只限制 process started_at 距 boot，沒有操作授權到期的含义。
Dashboard／MariaDB 重開後 hash 只作 supplemental observation，缺少重開前 identity
時明列 NO_PRE_REBOOT_EQUALITY_PROOF。ProcDump 驗目前 map identity，旧 PID 不作永久權威。

stale executor 分 LIVE、UNKNOWN、DEAD_PRE_MUTATION、DEAD_PRE_TERMINAL、
DEAD_WITH_TERMINAL_PREFIX。UNKNOWN 不接受為 DEAD。
原 canonical caller 驗 exact lock bytes／hash、positive tuple、PID dead、no competitor、
anchors、prefix、single use；先保存 archive 與 durable recovery receipt，
逐 boundary 再驗後才移除 lock。generic eligibility 不授權移除 lock。
terminal intent immutable；historical producer／authority／fingerprint 與 current
resumer／authority分開驗，精確 plan hash／tuple／prefix／CAS／stale lock 必須相符。
不重算替代 plan、不改寫 frozen intent。G95 identity／caller-job／history contract 保留。

## Windows runner

採 Windows 內建 Task Scheduler COM one-shot，current interactive user token。
不使用 SYSTEM、保存密碼、S4U、安裝服務或第三方 stack。
SCM 需要 service program 與安裝；S4U 對 network／encrypted files 有限制。
既有 detached primitive 與 G8L-69 caller-end survival 保留。

啟動與 worker 驗 exact SHA／clean tree／materialization、published source、canonical
authority、node／script hashes、SID、bounded task、run-id 與 single-use execution claim。
Product operation 還需原 canonical admission。adoption 前候選只接受 harmless
SOURCE_CERTIFICATION_ONLY。Task Hidden／IgnoreNew，PowerShell hidden，輸出寫 artifacts。
沿用既有 Acorn，descriptor 綁 entry／package.json hashes 與套件位置；wrapper
先驗 bytes 再提供 NODE_PATH，worker 再驗 resolution，無須安裝。預設證據目錄為
`C:/Users/Administrator/.local/ghost-island-deployment-runs`。Admin 監督只讀該目錄
最多 256 份 execution claim，逐一驗 run-id／path／descriptor hash；異常拒絕。
claim 保存 PID／start／path／hash、heartbeat 保存 stage；reconnect 讀 durable evidence。
final result 綁 stdout／stderr hashes／exit code，EXITED 不代表 product success。
timeout 只終止 own child並記 INTERRUPTED；wrapper finally 清除 own task registration。
OS 強制終止 wrapper 或 cleanup failure 時保留 evidence，已完成 run 可 exact
remove-completed。不清其他 task、不刪 journal／lease／fence，舊 claim 不自動重派送。

Task Scheduler 分離 caller／terminal 與 worker lifetime；本契約沒有承諾 Windows
logout、OS crash 或 power loss 後仍完成。Scheduler 權限／token 缺失則阻擋。
實際 harmless certification／session-loss proof 以外部交件結果為準，fixture 不代替實證。

一手來源，查閱 2026-10-02：

- https://learn.microsoft.com/en-us/windows/win32/taskschd/security-contexts-for-running-tasks
- https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-hidden
- https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-multipleinstances
- https://learn.microsoft.com/en-us/windows/win32/taskschd/taskfolder-registertaskdefinition
- https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags
- https://learn.microsoft.com/en-us/windows/win32/services/service-programs

## Browser、監督介面與 collector

Browser Doctor 保留 full Runtime.exceptionDetails、description／line／column／stack、
null-safe selector、rect、hit stack、computed styles、visual viewport、fixed／sticky
overlay 與 safe scroll。7 類 failure 由真實 Chromium fixture 重播。
Admin server-ops 的發布監督顯示 last successful product、current transaction、phase、
owner／fence、freshness、error、receipt、recovery 與 runner 狀態。
GET 沿用既有 Admin identity／origin，Player／Support 與 POST 拒絕。
UI 不裁定交易成功、不提供 mutation；關閉頁面不擁有 executor lifetime。
桌機／手機 Browser fixture 不等於 Production Browser acceptance。

collector 只允許 exact canonical Production 或隔離 fixture root，拒絕 reparse path／
live reader injection，驗 before／after anchors 與完整 payload。
收集 boot、journal／lease／fence／pending／state、counts、PID／start／path／hash、
ports、OpenKore、current ProcDump、Dashboard caller ownership、DB、manifest、locks、
terminal prefix及 runner。single-runtime／job／identity 未證明 BLOCK，source PASS 不降 gate。
runtime observation 唯讀。

## 量測、驗收及交件

profile 實際量測 file hashing、history、ownership、Git／materialization、acceptance
hashing、manifest、runtime、authority reload。immutable reuse 每個 boundary仍驗 bytes，
只重用解析結果且 clone 返回值；equivalence fixture 驗依賴改變仍拒絕。
fixture／live timings 分開，Production speedup與停機未量測，不保證倍速或零停機。

適用 KRM Node／PowerShell、Browser、runner command／crash、terminal、reboot、
failure replay、materialization及 cache invalidation 回歸保留。
實際私有 MP4 fixture source 缺失時獨立列 SKIP；pinned manifest／path／hash 拒絕測試
仍须 PASS，不宣稱完整素材 bytes PASS。新增 fixture finally 清 own temp，
不複製完整 runtime。

交件需 normal push、fresh fetch、local／remote／ls-remote exact、clean tree、fingerprint、
paired authority 與 debug final PASS。canonical refs 在 PC exact pair ACK 前保留原值。
本工作不發布產品、不修改 G95、不取 Product lease、不 apply／restart／recover／
reconcile／finalize／rollback。來源交件後等待 PC certification 與 adoption 接受。
