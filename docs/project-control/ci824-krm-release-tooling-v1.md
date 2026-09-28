# CI824 KRM 發布工具准入與停止紀錄

WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1

REPORT_TYPE = DECISION_REQUEST

CURRENT_PHASE = NATIVE_REGRESSION_OWNER_RECONCILIATION

PRODUCTION_TOUCHED = NO

READY_FOR_PRODUCTION = NO

## 本次來源範圍

在獨立 `codex/krm-release-tooling-v1` 修正發布工具及治理契約。
玩家 Web 仍為 `edd0972f98dd4588b4e5cbd68171331624f94eff`；
Native 仍為 `8382039d762786ede1cbfef4a46297c2042aaf60`。
沒有改動這兩份 checkout 的來源、UI、影片、音訊、圖像或交易邏輯。
工具 checkpoint 以此文件所在 Git commit 與受控工具 ref 追溯，
不可當作新的玩家 Web release SHA。

既有可驗證 Production 為 Web `3b9a02c97befd301b72ecbbe48eb603106181ed6`、
Native `ac00001cb53bb013e52712329bbfae4539739380`，
`baseline_mode=GITHUB_FIRST`、`production_drift=CLOSED`。
新的唯讀入口接受已關閉首次升級的這個精確基線，不重用歷史 lease，
不清除 `first_promotion_phase`，也不改寫歷史收據。

## 已修復的准入

- `ci824-krm-release-contract.json` 固定 Web、Native、私有素材、
  舊 Production 收據及三份 additive SQL 的 Git blob 雜湊。
- 完整清單沿用 `web-complete-v1`、既有相對路徑與逐檔 SHA 契約。
  僅固定 KRM 組合能納入核准的 72 個 Refine／Merchant／Kafra overlay 路徑。
  兩支 MP4 另受精確路徑、大小及雜湊檢查；沒有新增通用 MP4 白名單。
- 素材身分為「immutable private v1.2.0 base + pinned private Git components」。
  `asset_package_sha256` 在此 composite 模式指向私有
  `krm/v1/asset-package.json` 原始位元組，其內綁定整體 manifest、tree 與各 component；
  舊單一 immutable archive 模式的 package digest 定義保持原樣。
- 素材驗證核對私有遠端、固定 ref/commit、clean checkout、immutable base
  release、base package digest、base 每筆 metadata、overlay 原始位元組，
  以及全部 staged 檔案。沒有以本機孤立檔案取代 Git 來源。
- Native builder 支援固定 KRM private release ref，保留 Release x64、
  原有離線回歸及七個 KRM 測試程式。回歸失敗不產生 PASS build receipt。
- `deploy-native-candidate.mjs --action krm-precheck` 及既有
  `production-promotion-gate.mjs --mode precheck` 可執行 KRM 唯讀准入。
  檢查包含來源、完整素材、目前收據／檔案、25 項能力、SQL 前置、
  單一 runtime、ProcDump 與 OpenKore 0。

## 私有 metadata 同範圍修正

父線正式驗證發現原 `3e12a8f` 的 asset_count 為 5211，但
package_required_asset_count 與 source_class_counts 仍為 base 的 5139。
沿用使用者已授權的 ASSET 工作線完成 metadata-only 修正。
歷史 ref 保留；沒有 amend 或 force-push。

ASSET_RELEASE_SHA = `389dc9f9c37d62f76eacfdbba83a8d3a9bff1fad`

ASSET_REMOTE_REF = `refs/heads/release/ci824-m1-krm-assets-v1-metadata`

MANIFEST_SHA256 = `42317aafbe9e93e3196a15ae065d8950d21f37d2ef9e01c22c0c83c21fecd609`

PACKAGE_METADATA_SHA256 = `9432a0b70e7e7ec4e51229608062f81e8cee53a277ce85c17e6e510c243ded06`

UNCHANGED_ASSET_TREE_SHA256 = `8a7171cf83f508a14fb83a132220774fdea8059780bdd3edfae78a952f85a78b`

父線獨立驗證全新 fetch 5211 個素材，缺件 0、大小／雜湊差異 0。
私有檔案數與樹保持原值；metadata 統計改為 791 + 4420 = 5211。

## 回復契約與執行邊界

准入建立完整 rollback plan，綁定目前受控收據與 preimage：

1. Native 三個 executable 與 command contract 一起還原。
2. Web 全部覆寫路徑還原原始檔；原先不存在的路徑只移除該次新增檔案。
3. additive SQL 欄位與資料表保留，保留交易與 readback 資料，禁止 DROP 回復。
4. 實際 mutation 前仍須建立且驗證完整 backups；目前只產生計畫，
   `rollback_backups_created=false`，沒有宣告實際 rollback 完成。
5. Native、Web、SQL 須共用一個新 owner lease／transaction；
   rollback 驗證或最終玩家驗收完成才可釋放 lease。

**目前只完成 KRM 唯讀准入入口與回復契約。**
KRM 新交易的 mutation／resume／finalize adapter 尚未接入；
`acquire`、`deploy` 明確拒絕 `KRM_MUTATION_ENTRY_NOT_ADMITTED`。
沒有把首次升級或特定歷史 post-debt executor 當成 KRM 執行入口。
待下述 Native owner 阻擋解除後，F 須續接受控執行器及隔離中斷／回復驗證，
才可進入新 lease、SQL、Native、Web 與玩家驗收。

## 驗證

| 範圍 | 結果 |
|---|---|
| 新 KRM 路徑、身分、successor、rollback 契約 | 46/46 PASS |
| Native builder 固定模式／SHA 選擇 | 4/4 PASS |
| 既有完整 Web manifest，含 5108 檔隔離部署及回復 | 48/48 PASS |
| 既有 Native promotion 隔離流程 | 48/48 PASS |
| 既有 Production promotion governance | 31/31 PASS |
| 既有 asset materialization／theme private release | 5/5 + 5/5 PASS |
| 實際 KRM Web manifest | 5874 檔，663 source + 5211 private，缺件／雜湊差異／未涵蓋回復路徑皆 0 |
| Native fresh private fetch，固定 8382039d，Release x64 | 編譯 PASS，0 errors、143 warnings |
| Native 原有離線回歸 | 12/13 程式 PASS，1 程式 FAIL |
| KRM 七個離線程式 | 7/7 PASS，未啟動另一套 runtime |
| SQL | 三份來源雜湊與 live 前置唯讀 PASS；未套用 |
| Production runtime | 單一 login/char/map/Dashboard/MariaDB；OpenKore 0 |
| Player Browser / live KRM transactions | 本次未執行，不宣告 Production PASS |

工具測試合計 187 項 PASS。Native 的全量回歸失敗另列，不能併入 PASS。

## 必須回到 Native owner 的證據

FIRST_BROKEN_TRANSITION = fresh Native build → canonical offline regression

OWNER = D / canonical Native

FAILED_SUITE = `tools/pa-restart-restore/Test-PaRestartRestore.ps1`

FAILED_ASSERTION = `stopped_farm_clears_target_intent`

RESULT = 38/39 checks PASS，1 FAIL

測試第 87 行要求 SQL 原文 `target_map=NULL,target_rules=NULL`。
同一固定 SHA 的 `src/map/persistent_agent_state.cpp:1504` 函式已有
`cancelled_rules` 參數，於第 1514 行使用 `target_rules=%s`。
這是可定位的 source/test 契約差異。此處沒有把字串測試失敗直接推論為玩家功能失敗，
也沒有略過測試、改寫 Native、虛構 build receipt 或自行核准替代回歸。

PROJECT_CONTROL_DECISION_REQUIRED = YES

NEXT_MINIMAL_ACTION = Native owner 核對停止／取消後的持久化契約及回歸測試，
回傳受控來源／測試修正或明確採納的等價驗證。F 保留工作線，
在准入證據更新後續作 KRM mutation adapter，保持 frozen UI。

## 本機可重現證據

- Web manifest：
  `C:/Users/Administrator/.codex/artifacts/ci824-krm-complete-manifest-20260928-01.json`
- Private fresh fetch：
  `C:/Users/Administrator/.codex/artifacts/ci824-krm-private-ref-fresh-20260928-03`
- Private complete stage：
  `C:/Users/Administrator/.codex/artifacts/ci824-krm-private-stage-20260928-01`
- Native build / regression：
  `C:/Users/Administrator/.codex/artifacts/ci824-krm-native-governed-build-20260928-01/build.log`、
  `tests/results.json`、`tests/Test-PaRestartRestore.ps1.log`、
  `tests/krm-results.json`
- 工具提交後的唯讀准入：
  `C:/Users/Administrator/.codex/artifacts/ci824-krm-successor-precheck-final-20260928-01.json`

CLI 來源為本工具 checkpoint；完整參數由上述 contract 與 manifest 指定。
Git 預設 main 的舊 authority JSON 沒有被覆蓋。
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A，runtime／控制語意未修改。
