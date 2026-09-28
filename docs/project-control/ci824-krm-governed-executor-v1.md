# KRM 受控發布 Executor V1

WORKLINE_ID = CI824_KRM_GOVERNED_RELEASE_EXECUTOR_V1
PARENT = F｜M1 KRM Service Release
TOOLING_BASE = eb750ca075eac2ecc0a80a8b1cee89821a432c08

## 範圍與固定版本

沿用既有部署交易、全域租約、deployment state、Native lifecycle adapter 與
manifest-driven Dashboard 部署器，補入 APPLY／UPGRADE、RESUME、FINALIZE。
本次僅修改部署與治理工具。

| 身分 | 固定 commit |
| --- | --- |
| Web | edd0972f98dd4588b4e5cbd68171331624f94eff |
| Native 產品 | 8382039d762786ede1cbfef4a46297c2042aaf60 |
| 私有素材 metadata | 389dc9f9c37d62f76eacfdbba83a8d3a9bff1fad |
| Native restart 測試契約 | 2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d |

測試契約僅修改 `tools/pa-restart-restore/Test-PaRestartRestore.ps1`，parent 為
核准 Native。工具內保存 exact blob `3d7bfc8faa2afaf640891734a6727294594eed25`，
SHA-256 為 `c161414a281c843458885c3b3dcc544a87806ba6dcbb8a8249c5a9374cf610ad`。
`.gitattributes` 固定 LF，維持 fresh checkout 位元組一致。

原始 restart 結果 38/39 與失敗日誌完整保留。僅限已確認的 stale assertion，
以獨立 41/41 測試契約核對正常 Stop 清除規則及 supply cancellation 的重啟保存。
其他失敗、測試缺漏或證據變動仍阻擋准入。收據分開記錄 `native_git_sha`、
`build_tooling`、`test_contract`、`original_regression`。沿用前版工具建置須驗證
已發布的 Git ancestry，以及四個建置輸入的 exact blob 與 SHA-256。
原始 PowerShell 結果允許 UTF-8 BOM，先驗 hash 再嚴格解碼；治理 JSON 維持禁止 BOM。

## 入口與 immutable bundle

`krm-release-executor.mjs --action seal` 執行既有唯讀 KRM precheck，將准入 manifest、
Native build receipt、SQL Git blobs、全部 payload 與 baseline 原始位元組封裝至外部目錄。
manifest 保持不變，bundle SHA-256 作為准入身分，並固定 executor tooling hashes。
seal 僅建立外部封裝，Production 不變。

seal 必填：`--manifest`、`--native-root`、`--build-receipt`、`--production-root`、
`--owner`、`--output`。Native root 必須是核准 SHA 的全新建置來源。
沿用既有 Node/acorn 依賴。

既有 `production-deployment-state.mjs` 與 `deploy-native-candidate.mjs` 支援
`--action krm-apply`、`krm-upgrade`、`krm-resume`、`krm-finalize`，全部導向同一 executor。
直接呼叫 executor 時省略 `krm-` 前綴。異動入口要求 `--execute true`、canonical
`--production-root`、`--owner "F｜M1 KRM Service Release"` 與固定 `--transaction`。
首次 apply 另需 `--bundle`、`--bundle-sha256`。resume 讀取持久交易，無產品來源探索。
Production CLI 沒有 fixture 注入入口；測試 adapter 僅允許驗證過的 OS 暫存根目錄。

## 持久交易與恢復

共用租約：`.local/ro-stack/production-deployment-lease/lease.json`。
待完成交易：`.local/ro-stack/krm-successor.pending.json`。
歷史證據：`.local/ro-stack/krm-transactions/<transaction>/`。

1. 先發布 initialization 身分，再以 Windows 原子目錄發布取得完整租約。
   同一交易可恢復中斷的 bundle staging。每份正式紀錄先完成寫入與 flush，殘片保留為證據。
2. 驗證 baseline hashes、SQL 前置狀態及唯一 runtime。備份並驗證四個 Native 檔案與
   所有 manifest preimages，新路徑明列 REMOVE_CREATED_PATH，保留前次部署收據。
3. 開啟 drift，依序執行 `sql-0`、`sql-1`、`sql-2`、`native`、`assets`、`web`。
   SQL 內容及次序固定核准版本，各階段先 intent、再異動、再 authoritative readback 與 receipt。
   SQL readback 核對完整欄位、主鍵、engine 及 ALTER 結果。
4. Native 經既有唯一 lifecycle adapter，確認舊 process identity，停止並證明 Native 數量為零，
   僅替換准入四檔，啟動一次，再驗 process identity、資料庫與 ProcDump attachment。
5. assets／Web 是同一 manifest 的互斥集合，經 `deploy-dashboard-manifest.ps1 -Deploy
   -KrmPhase assets|web -KrmTransaction ...` 沿用 atomic replacement、backup/restore、watchdog
   及唯一 `dashboard-service.ps1`。兩階段各有 child receipt，並確認 Native PID 未改變。
6. resume 驗證 receipt 與實際狀態後跳過已完成異動。child receipt 可補齊 parent 中斷造成的
   紀錄缺口。僅有 intent、缺乏 authoritative completion 時進入 `STOP_RECOVER`，保留租約、
   OPEN drift、preimages 及失敗紀錄。

完成階段發生 drift、bundle/tooling 改變、外來租約、schema 不完整或替換狀態不明時，
均停止。死亡 executor 的執行鎖可由同一交易接手，durable intent 仍禁止模糊重播。
執行者存活或 ownership 無法確認時維持阻擋。

## Finalize 與 rollback 契約

apply 完成停在 `APPLIED_AWAITING_ACCEPTANCE`，保留租約與 OPEN drift。
finalize 另需 `--acceptance`、`--acceptance-sha256`。`krm-acceptance-v1` 必須包含 exact
transaction、lease、bundle hash、release tuple，以及 `functional`、`browser`、`user_visual`
三個 gate。每個 gate 要求 `pass:true` 與相對 acceptance 檔案的 `{path,sha256}` 證據。
證據本身需 `pass:true` 與同一 release tuple；functional／browser 另需同一 transaction。
fixture 證據僅證明隔離流程。歷史目視核准僅可用於完全相同的 release identities。

finalize 驗證所有階段、檔案、rollback 備份、runtime 與驗收證據，封存 terminal receipt，
提交 exact release identities、關閉 pending／drift，再釋放原租約。全部共享狀態寫入
在釋放前完成。中斷時由 durable terminal receipt 繼續；重複 finalize 唯讀回傳同一結果。
租約已交由後續交易持有時，原交易僅能完成自身歷史紀錄。保留所有歷史失敗與首次 promotion metadata。

rollback 固定前版 Web／Native baseline：恢復 preimages、移除新建路徑，保留 additive SQL
schema 與交易資料。payload 例外在 ownership 有效時執行既有 scoped rollback。
Native／SQL 模糊狀態要求明確 recovery，沒有 destructive SQL rollback 或 force replay。

## 驗證結果與證據邊界

隔離測試採 sealed fixture bundle 與暫存 deployment state，實際寫入檔案、收據與 rollback，
並執行 canonical PowerShell payload 入口。SQL transport、Native process lifecycle 使用模擬，
全程未啟動第二套 Native server 或資料庫，未執行 Production／Browser 驗收。

涵蓋 clean apply、異動前失敗、各 SQL／Native／assets／Web 階段後中斷、receipt/journal 缺口、
初始化恢復、重複 resume/finalize、finalize 中斷、租約與後續交易競爭、drift closure、
驗收證據缺漏、rollback hashes、路徑／來源竄改及 single-runtime 拒絕條件。

| 驗證 | 結果 |
| --- | --- |
| Executor 狀態、持久化、恢復 | 47/47 PASS |
| Native／SQL adapter，含 parent engine 與四檔實際複製 | 44/44 PASS |
| 既有 KRM 准入與 rollback | 46/46 PASS |
| PowerShell payload／rollback／path／ownership | 38/38 PASS |
| parent gate 與 canonical PowerShell 整合 | 3/3 PASS |
| Native builder | 20/20 PASS，含 22 個 inspector 案例 |
| 既有 Native promotion | 48/48 PASS |
| 既有 manifest deploy | 28/28 PASS |
| 既有 Native runtime adapter | 12/12 PASS |
| 既有 promotion governance | 31/31 PASS |
| 核准 Native 上的 pinned restart 契約 | 41/41 PASS |
| 全新 Native Release x64 | 0 errors，143 warnings |
| 全新 Native 回歸程式 | 20/20 PASS |
| 實際 build receipt 與 clean exact source 准入 | PASS |

隔離證據：`C:/Users/Administrator/.codex/artifacts/ci824-krm-executor-validation-20260928-01/`。
測試契約證據：`C:/Users/Administrator/.codex/artifacts/ci824-krm-test-contract-integration-20260928T032013Z/`。

第一次建置 `ci824-krm-native-executor-build-20260928-01` 在編譯、restart 與 KRM 測試通過後，
因五個 harness 產生的未追蹤 `.inc` 檔停止。工具已加入精確五路徑的 hash 紀錄與清理，
tracked／未知檔案維持原狀。該失敗嘗試完整保留。

第二次全新建置與 PASS 收據位於
`C:/Users/Administrator/.codex/artifacts/ci824-krm-native-executor-build-20260928-02/build-receipt.json`。
收據 SHA-256：`b422d183411051259213e1e29bcb19a45e9f9a55c5b5178b6fca87cadb34d99a`。
建置 tooling：`11e706bda68d663c55316fe39e287ecfcc46a081`；Native：核准 `8382039d`。
實際 inspector 結果保存為隔離證據目錄中的 `native-build-inspection.json`。
原始 stale failure 仍保留於此成功建置的 `original_regression`。

PRODUCTION_TOUCHED = NO
WEB_PRODUCT_SOURCE_CHANGED = NO
NATIVE_PRODUCT_SOURCE_CHANGED = NO
PRIVATE_ASSET_BYTES_CHANGED = NO
SQL_CONTENT_CHANGED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A
READY_FOR_PARENT_RESUME = YES

父線可使用已發布 tooling 與新建置收據繼續唯讀准入、封裝及原發布流程。
Production mutation 仍須既有明確授權、租約與全部准入條件。本工作線停止於隔離驗證與工具交付。
