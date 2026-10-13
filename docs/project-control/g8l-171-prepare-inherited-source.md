# G8L-171 PR56 delta 修正（2026-10-14）

model=gpt-6.1-sol effort=ultra service_tier=null Fast=OFF；session `01a13654-a84c-7e43-8ea1-27f60ffa606f` 已核對。
Refs G8L-171；分支 `fix/G8L-171-overlay-chain-inherit`；delta 基準 `222a412b8a90ccb1bbd1540a1047fa70be126802`，HEAD／origin／PR56 三者已核對。
來源：[PR56 審查留言](https://github.com/amadiz1988-boop/terminal-arpg/pull/56#issuecomment-6151402141)，本輪只處理指定兩項修正。

LAST_GOOD = 已驗證 overlay layers 與 sealed admission 的 product source pin。
CURRENT = 舊 receipt 的 rows 只有 path／sha256；舊 admission 未封存 source_layers，仍須保留有效 product Git SHA。
FIRST_BROKEN_TRANSITION = 舊 layer 列轉 candidate bytes 誤報 MISMATCH；sealed Web product baseline 重建時選到 bundle 原始 SHA。
ROOT_CAUSE = source_class 缺值被當作 class 不符；未封存 layers 的分支沒有覆寫 baseRelease.web_sha。
MINIMAL_FIX = layer row source_class 缺值時沿用 baseline class，保留 hash 比對；legacy sealed admission 的 base layer 使用 live_canonical_sha ?? product.web_sha ?? release.web_sha。
FILES_CHANGED = krm-web-candidate-sources.mjs、krm-rollover-admission.mjs、test-krm-web-candidate-source.mjs、test-krm-web-only-inputs.mjs、本報告；G8L-184 檔案交集0。
TESTS = 修正前3個預期 FAIL／2個對照 PASS；相關 suites 63 PASS／0 FAIL；完整 KRM 488 PASS／0 FAIL／1既有 SKIP，46097.9245ms；structure、syntax、diff、offline matrix、debug registry（42 tools／26 gaps）PASS。
測試命令 = node --test ops/ro-stack/tests/test-krm-web-candidate-source.mjs ops/ro-stack/tests/test-krm-web-candidate-stage.mjs ops/ro-stack/tests/test-krm-web-only-inputs.mjs；完整 KRM 用 node --test --test-reporter=tap 執行全部29個 test-krm*.mjs。
測試層級 = SOURCE／COMPONENT／INTEGRATION；重用 temporary Git／receipt fixture，sealed admission 三個優先序案例走實際 hash、manifest、journal、plan、overlay gates；fixture 清理由 t.after 執行，capacity guard PASS，無 Test Acceleration。
LIVE_ACCEPTANCE = NOT_RUN；正式 prepare、部署與玩家驗收未執行。
PLAYER_EXPERIENCE = 首頁、API p50/p95、操作反應、long task/FPS NOT_MEASURED；本輪為 candidate source 工具修正。
GIT_CHECKPOINT = 本輪待正常提交／推送到同一PR；exact head CI 結果在PR留言與CONTROL_LOG同步。
PRODUCTION_TOUCHED = NO；Production prepare／deploy／freeze／writes、DB writes、restart、merge、push main 均未執行。

| # | PR56 finding | 處置 | 理由 |
| --- | --- | --- | --- |
| 1 | 舊 receipt 缺 source_class | FIX_MINIMAL | 真實 verifier／Git materialization 回歸先紅後綠 |
| 2 | 舊 admission 選到 bundle 原始 SHA | FIX_MINIMAL | 實際 sealed reader 三個來源優先序，live／web 先紅後綠，release 對照通過 |
| 3 | 多層 privateRoot 來源 | NO_FIX | 超出指定兩項 delta，保留原審查供中控後續判定 |
| 4 | 其他測試缺口 | NO_FIX | 本輪只補指定 legacy 兩項回歸；其他情境保留原審查 |
| 5 | 既有逗號運算式 | NO_FIX | 既有程式風格，超出指定修復 |
| 6 | 非 governed overlay 未更新 size | NO_FIX | 審查記載目前無影響，超出指定修復 |

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l171-inherited-candidate-source
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-web-candidate-source.mjs ops/ro-stack/tests/test-krm-web-candidate-stage.mjs ops/ro-stack/tests/test-krm-web-only-inputs.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = gb-gacha7-run/regression-red.txt、related-pass.txt、full-krm-stdout.txt、registry-check.json、fixture-capacity-result.json。
DEBUG_TOOL_CHECK = PASS sha256:658d83e6415efd0b
READY / DONE = SOURCE_READY；等待同一PR的新HEAD CI GREEN與delta review，完成日誌／Linear同步後停止。

# G8L-171 多層 overlay 繼承來源修復（2026-10-14）

model=gpt-6.1-sol effort=ultra service_tier=null Fast=OFF；session `01a13639-ad75-7a91-b0cf-037a4b8f510a`，已核對 UTF-8 session 與 gb-gacha6-run/launch.ps1。派工來源為同 run 的 PROMPT.md。
基準 origin/main `f4149d772a3c41905672fd91d2211ee13a79eaf8`（PR55），分支 `fix/G8L-171-overlay-chain-inherit`；Refs G8L-171。

LAST_GOOD = 已驗證 base bundle、逐段 overlay、live amendment 的累積 baseline 與 pinned Git/private package 契約。
CURRENT = PR55 的 payload helper 僅使用 chain.last，舊 layer 的 Git 檔被拒絕；現行私有 Git package 只有增量 bytes，缺少 immutable base release 的來源選擇。
FIRST_BROKEN_TRANSITION = baseline 繼承列轉 candidate bytes；舊 layer 檔案在最新 commit 不同或缺失，紅燈回歸分別重現 MISMATCH 與 SOURCE_REQUIRED。
ROOT_CAUSE = overlay verifier 未保留逐層來源資訊；prepare 僅選最後 product commit，私有 reader 未消費已被 package identity 雜湊固定的 existing_runtime_release component pin。
MINIMAL_FIX = verifier 保留 base、overlay delta 與 live amendment 的 source_layers；baseline 傳遞並保留已封存 Web admission 的來源 layers。逐列逆序選最後擁有該列的 layer，使用該層 exact Git commit 或 private package pin，再核對 baseline SHA-256。擁有層 pin 或 bytes 不符即拒絕，不向舊層尋找相符 bytes。私有增量缺 bytes 時，只按 pinned component 的 manifest/package 身分讀 immutable base package，核對列、大小與實際 bytes；來源及 staging 根仍拒絕 Production 與 reparse。
FILES_CHANGED = krm-executor-contract.mjs、krm-rollover-admission.mjs、krm-web-only-executor.mjs、krm-web-candidate-sources.mjs、test-krm-web-candidate-source.mjs、本報告。既有 debug registry 重用，G8L-184 檔案無變更。
TESTS = 原 main 紅燈 3/3 expected FAIL，測試提交 c55a81e99371feaaf1ca608ba88eed78856e2745 已正常推送；source suite 29 PASS（完整 KRM 中），相關 suite 58 PASS 加新增 receipt-to-source integration 1 PASS；最終完整 KRM 484 PASS / 0 FAIL / 1 既有 SKIP，45632.3848ms。structure、syntax、diff、registry paths/tracked PASS。
SUPPLEMENTAL_TEST = test-web-full-manifest.mjs NOT_RUN：已重用現存 pwsh，執行在測試前因本 worktree 缺 acorn 結束；未安裝依賴或變更其他工作樹。此 suite 不在本 PR 的 CI 清單，完整 KRM 及指定 source suites 均已通過。
READONLY_BASELINE = 使用 readWebPredecessorBaseline 與實際 prepareWebCandidateFiles 對現行 FINALIZED Native product 的 complete baseline 執行 source resolution；baseline 7535 列，inherited 7492 列，candidate changes/additions 49 列，輸出 7541 列，source_required=0、mismatch=0，259428.9873ms，production_touched:false、production_payload_used:false、state_unchanged:true。formal prepare authority/admission 未執行。

| 來源層 | Git 繼承列 | 私有繼承列 | 本批列 |
| --- | ---: | ---: | ---: |
| PC10_G8L162_HP60_NATIVE_FORWARD_20261012（已封存完整 product） | 690 | 6802 | 0 |
| candidate 6b18929200250339f9e32c60787006377b5fc0cb | 0 | 0 | 49 |

現行 product 的 read-only chain 為一個已封存完整 layer；多段 subset 與 live amendment 由真實 temporary Git、hash-verified receipt 與實際 overlay verifier/source helper 的隔離案例驗證。私有來源由 asset commit 9db78ab0fe3dc974835494c14167578526c538a1 固定 metadata；base bytes 由 component 所固定的 web-runtime-assets-v1.2.0 package 供應。候選 7541 檔再次逐檔讀回大小及 SHA-256，448382756 bytes，0 mismatch。
測試層級 = SOURCE/COMPONENT/INTEGRATION；沿用最近合法 predecessor/package fixture，fixture 以 t.after 清理，capacity guard PASS；無 gameplay acceleration、無第二套 runtime。
LIVE_ACCEPTANCE = READ_ONLY_SOURCE_RESOLUTION_PASS；正式 Player Browser/runtime acceptance NOT_RUN。
PLAYER_EXPERIENCE = 首頁/API p50/p95/操作反應/long task/FPS NOT_MEASURED；玩家執行路徑無修改。
GIT_CHECKPOINT = 紅燈 c55a81e99371feaaf1ca608ba88eed78856e2745 已推送；修復與本報告在同一正常後續提交。
PRODUCTION_TOUCHED = NO；Production prepare/deploy/freeze、DB writes、restart、merge 均未執行。
ARTIFACT_RETENTION = 本 run 的 readonly-candidate 最終診斷成品保留，448382756 bytes。自動核准審查拒絕精確路徑刪除，理由 blocked by policy；未重試刪除或繞過，完整 hashes/receipt 保存於 gb-gacha6-run。

| # | PR55 Opus finding | 處置 | 依據 |
| --- | --- | --- | --- |
| 1 | chain.last 無法代表多層檔案來源 | FIX_MINIMAL | 先紅後綠；逐層來源、last-owner mismatch 拒絕、receipt/live amendment 與現行 baseline 全列驗證 |
| 2 | changed row 缺 expected 時 helper 不查 hash | NO_FIX | changed scope/header/inventory 上游 gate 保留；本輪 inherited layer pin 必須有效且等於 baseline |
| 3 | 缺 commit 與缺檔共用 SOURCE_REQUIRED | NO_FIX | 保留既有錯誤代碼；錯誤分類改善超出本輪來源選擇修復 |
| 4 | 每列 git process 與 inventory.find 的成本 | NO_FIX | 批次 Git/效能改造超出指定修復，保留實測 259.429 秒 |
| 5 | 失敗後保留 partial candidate | NO_FIX | 原 staging 行為維持；本輪成功診斷成品保留 exact readback evidence |
| 6 | executor formal prepare 分支的整合測試缺口 | NO_FIX | 本輪執行實際共同 baseline/payload helper；formal authority/admission 未執行，保留此限制 |
| 7 | 8.3/別名路徑假設 | NO_FIX | 無本輪重現；已驗證已知來源實體路徑與 Production/reparse 拒絕 |
| 8 | model 派工及 Refs 未核對 | FIX_MINIMAL | session/launch/PROMPT 已核對，單一 PR 明列 Refs G8L-171 |

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l171-inherited-candidate-source
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-web-candidate-source.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = gb-gacha6-run/regression-red.txt、related-pass.txt、full-krm-final.txt、readonly-result.json、readonly-staged-readback.json、registry-check.json。
DEBUG_TOOL_CHECK = PASS sha256:a6d8d56d474c92e4
READY / DONE = SOURCE_READY；PR 保留等待 CI GREEN 與 Claude Opus review，不合併、不部署。

以下保留 PR55 的歷史修復證據。


# G8L-171 prepare 繼承來源修復

model=gpt-6.1-sol effort=ultra Fast=OFF，session `01a135e4-135a-7f32-a3a0-25a2786d42f5`。
基準 `origin/main=2230f44fa25ee6a0354ab84894a435e0c4f3b55d`，修復 PR #52 的 Claude review blocker，採 FIX_FORWARD。

LAST_GOOD = 前代完整 manifest 與既有 Git/private-package candidate staging 契約。
CURRENT = PR52 的 prepare 只接受本批 paths/private additions，完整 baseline 的繼承列被拒絕。
FIRST_BROKEN_TRANSITION = 完整 baseline 轉 candidate payload 時，unchanged.js 被拒絕。
ROOT_CAUSE = releaseProfile.paths 僅列 changes，prepare 卻遍歷完整 inventory；原測試固定此失敗行為。
MINIMAL_FIX = prepare 呼叫共同 payload 函式；繼承 Git 從已驗證 product 的 exact commit 取 blob，核對前代 sha256；沿用既有固定行尾轉換並以 exact hash 選取。私有檔案由固定 package 或 pinned private Git 取得，先核對 manifest/package identity，再核對列與 bytes。
FILES_CHANGED = krm-web-only-executor.mjs、krm-web-candidate-sources.mjs、test-krm-web-candidate-source.mjs、debug-tool-registry.json、本報告。

`--private-root`：正常 WEB_ONLY 可指定 immutable package 根目錄，包含 manifest.json、asset-package.json、assets/；base package digest 另涵蓋 provenance.json。私有 Git store 使用前代 asset SHA 的 krm/v1 metadata、assets 或 manifest 宣告的 private_path。來源缺失明確回 G95_CANDIDATE_SOURCE_REQUIRED，hash 不符直接拒絕。WEB_PRIVATE_ADD 維持原本 pinned read-contract 與新增 payload gate。

TESTS = 原始 main 紅燈回歸 1 FAIL/4 PASS，錯誤 G95_CANDIDATE_SOURCE_REQUIRED:unchanged.js；測試提交 d5ebc3c9 已推送。修復後實際來源函式 20/20 PASS；相關 source/stage/web-only-inputs 50/50 PASS，9.482 秒；完整 KRM 475 PASS/0 FAIL/1 既有 SKIP，48.639 秒；structure、syntax、diff、registry 路徑與 tracked 檢查 PASS。
額外 test-web-full-manifest.mjs 啟動失敗：本機缺少 pwsh，尚未進入其測試；保留失敗證據 related-tests.txt。完整 KRM 與上述三個相關 suite 已執行並通過。
測試層級 = SOURCE/COMPONENT；真實 temporary Git 與 package fixture，baseline authority 為隔離 rows；無 gameplay acceleration、無第二套 runtime，fixture 以 t.after 清理；容量 guard PASS。
LIVE_ACCEPTANCE = NOT_RUN，任務停在待審 PR。
PLAYER_EXPERIENCE = 首頁/API p50/p95/操作反應/long task/FPS NOT_MEASURED；玩家 Web 執行路徑未變更。
PRODUCTION_TOUCHED = NO；Production prepare/deploy/freeze、DB writes、merge 均未執行。
候選檔案 bytes 皆由 Git/private source 供應；baseline、state 與 inherited proof 的 Production metadata 讀取維持原契約。

| # | Claude finding | 處置 | 依據 |
| --- | --- | --- | --- |
| 1 | 繼承檔全部在 prepare 失敗 | FIX_MINIMAL | 紅燈重現；完整混合 inventory、exact 前代與 hash 拒絕測試通過 |
| 2 | 測試固定錯誤行為 | FIX_MINIMAL | 改為繼承檔成功，真正缺檔才拒絕 |
| 3 | VM 切片與假路徑邊界 | FIX_MINIMAL | 移除 VM；直接測實際 payload 函式、真實 Git、檔案與 reparse/path guards；上游 admission/私有新增 gate 維持原契約 |
| 4 | prepare 仍讀 Production metadata | NO_FIX | 保留權威後設資料驗證，說明 candidate bytes 的來源邊界 |
| 5 | PR52 Refs 行未驗證 | FIX_MINIMAL | 本次 PR 明列 Refs G8L-171；歷史 PR 保留 |

重疊 = PR51 NONE；G8L-184 共用 debug-tool-registry.json 必要追加一項工具與 CLOSED gap，來源為 AGENTS DEBUG_TOOLING_MANDATORY_V1。既有 entry 原文保留，gb-184 worktree 未操作。
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g8l171-inherited-candidate-source
DEBUG_TOOL_GAP_ID = GAP-G8L171-INHERITED-CANDIDATE-SOURCE
DEBUG_TOOL_GAP_OWNER = G8L-171 KRM tooling
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-web-candidate-source.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = gb-gacha4-run/regression-red.txt、related-pass.txt、krm-full-stdout.txt；Git d5ebc3c9 保存紅燈案例。
DEBUG_TOOL_GAP_RESOLUTION = 擴充既有 suite，登記實際 payload fixture；共用 checker 從既有 g106-release-consumer-prep/scripts/check-debug-tool-evidence.mjs 唯讀重用，validateRegistry 指定本 worktree root，checkReport 與 verifyCheckDigest 核對本報告。
READY / DONE = SOURCE_READY；等待 CI GREEN 與管家安排 Claude Opus 審查；未合併。
DEBUG_TOOL_CHECK = PASS sha256:8ca95133826e8585
