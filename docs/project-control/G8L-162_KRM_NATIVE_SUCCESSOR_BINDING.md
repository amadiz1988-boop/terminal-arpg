# G8L-162 KRM Native successor 綁定修正

本 PR 讓既有 KRM importer 接受指定 HP60 Release build，並修正 collector 對 Native receipt 誤讀 Web-only 欄位的錯誤。交付停在 PR，正式機、canonical authority、lease、state、journal 均未修改。

來源為 terminal-arpg main f47b1ad34b86bcff4e74cfd86fa3e5080775d077。Native 固定 208b9d6a707b12015e4f155e7a628b782a25b94b，tree a067ef0e4dff9e2561ca28445149a065da55a33c，parent e783ec59ec552f70e7fe1f99b7734810302aec56。

## 契約與安全

| 項目 | 本次處理 |
| --- | --- |
| build contract | 新增 HUNT_HP60_208B_RELEASE_BUILD_V1；固定 SHA、tree、parent、Native repository/ref、原 HUNT owner、兩個 runtime 檔及三個測試檔。五個 config path 與既有 e783 payload 保持一致。舊 e783／ci824 contract 原樣保留。 |
| import binding | 沿用 krm-scoped-native-build-input-v1 與 importExistingNativeBuild。八筆原始 evidence 的 SHA256 固定在程式中，逐筆檢查 bytes/hash、來源乾淨程度、Git delta、三個 x64 PE binary 及 config blob 不變。原始 PowerShell log 在 hash 驗證後解碼 UTF-16LE。 |
| receipt | 沿用 native-build-v1、ACCEPTED_EXISTING_BUILD_REFERENCES_V1。記錄 input_identity、metadata_producer、原始 build/log/invocation refs、四組測試來源與 accepted_baseline_artifacts；inspectExistingNativeBuild 重建並逐欄比較。原始 DEPLOYABLE=false receipt 不改寫；canonical_builder_executed=false 保留事實。新 receipt 僅 READY_FOR_SEAL_NOT_ADMITTED。 |
| seal / admission | 原有 binding.manifest_sha256、native_build_sha256、release_manifest_digest、predecessor，以及 canonical authority 的 release_admissions[release_id] 精確比對保持不變。新增測試驗證 exact digest 可通過，錯誤／缺漏／wildcard admission 被拒絕。 |
| lease / rollback | 不新增接管或回滾路徑。既有 APPLIED forward 同 owner、lease、journal revision/hash、fence 與 rollback gate 保持強制；測試覆蓋 owner、lease 缺漏、revision、hash、fence、rollback 變更。 |
| collector | 依 receipt schema 選擇 Web complete_manifest 或 Native bundle.manifest。APPLIED Native 以現行 journal/lease/pending 綁定的 bundle 量測，另列最後 PROMOTED product；驗證 stages、rollback、全 payload hash、Dashboard caller/current identity。沿用 Web 時使用既有 verifyAdoption。輸出只保留 bundle reference，避免再內嵌歷史 bundle。 |

主線的 Python builder 尚無 canonical tooling branch 的 KRM CLI import 入口，本 PR 接回既有 Node importer；不把舊 builder 的單一 SHA 改成任意 SHA。原始 Release rebuild 的三個 binary 都採固定原件，這一輪沒有重新編譯 Native。

## 下輪使用方式

中控合併後，先依既有流程發布／採用 exact tooling SHA 與 executor fingerprint。HP60 profile 的 Native ref 為 refs/heads/fix/G8L-162-hp-rules-after-supply，必須保留其 exact source 可追溯性。工具合併本身不構成正式准入。

建立外部 UTF-8 input JSON，沿用 krm-scoped-native-build-input-v1：owner_task_id 使用原 HUNT owner；contract.native、native_build 採上述 exact profile；roots 指向原 Native build source 與本次已採用 tooling checkout；evidence 必須提供 HP60_EVIDENCE 八筆原件的 absolute path、bytes、sha256。合約的 rollover、SQL、rollback 與完整 Web/assets inventory 仍須由既有 successor producer 依當次前代生成。

```powershell
$inputHash = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash.ToLower()
python scripts/build-native-candidate.py --sha 208b9d6a707b12015e4f155e7a628b782a25b94b --promotion-mode CI824_KRM_GOVERNED_SUCCESSOR_V1 --import-existing-build $inputFile --import-existing-build-sha256 $inputHash --owner HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1 --output $newReceiptFile
```

input hash 或任一原件不符即停止。此 import 是本機證據驗證，不能併用 --verify-remote-only；正式 remote source authority 仍由原 seal/precheck 檢查。沿用既有 NATIVE_SUCCESSOR producer，以新 receipt 的 SHA256 填 binding.native_build_sha256；封存後使用實際完整 release digest 建立 exact admission。不得預填未生成 digest、修改舊交易、替換原件或複用這輪開發中的 receipt 作正式 admission。

這輪只驗證此路徑，沒有執行 materialize、precheck、apply、acceptance、finalize 或發布 admission。正式 HP60、補給循環、Browser 與體驗數值仍留給下一輪已授部署驗收。

## 驗證與 finding 處置

- npm test：8 suites、133 tests PASS。
- structure-budget：PASS，399 行 AGENTS；規則自身測試 10/10 PASS。
- KRM 測試：148/148 PASS。主線全部 test-krm-*.mjs 加 seal-once-v2 timing，包含本次 Native artifact reinspection。其中本次回歸 62 項，全數執行，沒有 skip。
- Python CLI：以原始 HP60 build 證據成功產生 READY_FOR_SEAL_NOT_ADMITTED；原始原件沒有改寫。
- collector 完整隔離 fixture：current caller proof PASS；程序替換、無證據沿用、缺漏與竄改均 BLOCK。只代表隔離 fixture，不代表正式機 PASS。
- 玩家體驗：首頁、API p50/p95、操作反應、long task、掉幀均 NOT MEASURED。本 PR 僅修改離線部署工具，本輪禁止接觸正式機。

| Finding | 處置 | 證據與理由 |
| --- | --- | --- |
| HP60 SHA 無 builder/import profile | FIX_MINIMAL | 指定來源與完整原件可核對；新增限定 profile 並接回既有 importer。 |
| collector undefined.path | FIX_MINIMAL | Native receipt 沒有 complete_manifest；補上 Native/APPLIED 分流與完整隔離回歸。 |
| main 缺少部分歷史 KRM 測試及 debug checker | NO_FIX | 登記表仍含 canonical tooling branch 的歷史檔名；本 PR 驗證 main 實有 KRM 測試及新增回歸，不搬入整套歷史 tooling。debug 報告以既有 checker 驗證本任務登記項。 |

LAST_GOOD = e783 exact scoped build and canonical KRM hash-bound import mechanism.
CURRENT = Exact HP60 import and Native receipt collector supported in source; deployment not executed.
FIRST_BROKEN_TRANSITION = HP60 source had no scoped build profile; collector dereferenced absent complete_manifest.path.
ROOT_CAUSE = Source-specific builder contract lacked HP60 identity; collector assumed Web-only final receipt shape.
MINIMAL_FIX = Add exact HP60 profile and Python import bridge; verify current Native bundle with existing receipt/ownership readers.
FILES_CHANGED = HP60 profile, scoped dispatch, Python entry, collector, focused tests, debug registry and this report.
TESTS = npm 133 PASS; structure-budget PASS and 10 self-tests PASS; KRM 148/148 and original artifact reinspection PASS.
LIVE_ACCEPTANCE = NOT_RUN; no live Player, Browser, runtime or performance evidence claimed.
GIT_CHECKPOINT = fix/G8L-162-krm-native-successor-binding; exact commit is the PR head.
PRODUCTION_TOUCHED = NO
READY = YES_FOR_PR_REVIEW
DONE = YES_FOR_SOURCE_TASK_ONLY
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l162-hp60-krm-binding
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-hp60-build.mjs ops/ro-stack/tests/test-krm-hp60-binding.mjs ops/ro-stack/tests/test-krm-collector-native.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = Isolated fixture cases and original HP60 artifact reinspection recorded in this report; local logs retained for the owner.
DEBUG_TOOL_CHECK = PASS sha256:a62a29518e23e376
