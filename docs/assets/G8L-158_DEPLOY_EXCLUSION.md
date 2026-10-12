# G8L-158 部署排除與驗證

## 隔離邊界

使用者方案 B：211 筆位於 `private-assets/local-ingest/<original_path>`，18 筆 runtime 引用維持原 URL 與 bytes，列為 runtime-pending G8L-161。本次不部署，不合併 PR，不推 main。

JavaScript guard：`ops/ro-stack/local-ingest-policy.mjs`。路徑按斜線與大小寫正規化，辨識完整目錄區段；寫入與來源檢查同時檢查最近存在的父目錄 realpath，防止 junction 指入隔離區。Python 對應為 `scripts/local_ingest_policy.py`。PowerShell 既有 reparse/root 檢查保留，新增目錄明確拒絕。

## 檔案選取點盤點

| 選取入口 | 排除／拒絕機制 |
| --- | --- |
| web-complete-manifest.mjs expectedPayload、safeRelative、webPath | tracked 路徑先排除，外部素材與 closure 路徑明確拒絕，手動 manifest 無法加入 |
| web-runtime-source-policy.mjs webRuntimeSourceClass | 隔離路徑回傳 null，18 筆正常路徑沿用原政策 |
| krm-release-data.mjs safePath | release inventory、changes、source closure 路徑明確拒絕 |
| legacy-production-baseline.mjs boundedPath | source root 與 relative path 雙重檢查；涵蓋 deploy-native-candidate、prepare-native-candidate、private-asset gate 及 KRM executor at |
| krm-release-bundle.mjs copyVerified | 來源與目標在 hash、mkdir、copy 前明確拒絕 |
| krm-finite-archive.mjs FiniteArchiveSeal、verifyFiniteArchive | 選取名稱、來源檔、封存輸出與 plan.files 全部拒絕 |
| krm-scoped-native-build.mjs、krm-g138-build.mjs、krm-recovery-build.mjs | 既有 safe／sourceFile 檢查拒絕隔離輸入；recovery 輸出亦檢查 |
| materialize-web-runtime-assets.mjs validateManifest、materializePackage | manifest relative_path 與來源／checkout root 明確拒絕 |
| build-web-runtime-private-asset-package.mjs | source、client、destination roots 拒絕；逐筆 manifest 經共用驗證 |
| build-web-runtime-asset-package-v1.2.0.mjs | base／destination 拒絕；manifest 共用驗證；recursive cp filter 明確排除隔離目錄 |
| fetch-web-runtime-private-release.py | checkout、destination、素材 relative_path、ZIP entry 明確拒絕 |
| build-native-candidate.py | 外部 build output 與 artifact digest 輸入拒絕；Native source 保留既有 Git pin |
| package-exact-native-replacement.mjs | donor、output、committed report 路徑拒絕；只選既有精確 artifacts |
| g95-corrective-package.mjs | 各 root 與逐筆 manifest path 拒絕 |
| deploy-dashboard-manifest.ps1 Assert-WithinRoot、Copy-Validated | root、relative path、copy source／target 在 I/O 前拒絕 |
| build-gacha-private-asset-record.mjs | source 與 staging roots 拒絕，既有 gods／exchange 精確選取保留 |
| build-ro-original-minimaps.mjs | client、library、repo、output roots 拒絕，既有 GRF 授權來源保留 |
| npm build、legacy Web publish | legacy-web-disabled.mjs 原有停用入口；本次沒有新增可執行發布路徑 |
| deploy-dashboard-checkpoint.ps1; deploy-web-journey-atomic.ps1 | deploy-dashboard-checkpoint.ps1 已由 AGENTS 禁止作正式部署，但檔案仍可執行；Normalize-AuthorizedPath 與來源／staging／production root 新增隔離路徑明確拒絕。deploy-web-journey-atomic.ps1 在此 W 不存在，沒有可修改的選取點。 |
| 其他素材生成／匯入工具 | 固定 client／GRF／既有來源與 public/ro 或 Dashboard 輸出；沒有選取本隔離目錄或將整個 repo 發布的入口 |
| authority／release ref publish | 只發布 Git ref 或治理 JSON，無素材檔案選取；Git 保存包含隔離區是本任務明確要求，不能混同 runtime publish |

repo 無 .github 發布 workflow；package.json 的 private=true。本次 guard 管制部署工具的檔案選取，GitHub 私有分支保存與 LFS push 依使用者授權正常進行。

## 測試

`tests/local-ingest-exclusion.test.ts` 已納入 npm test：

- local-ingest release exclusion：路徑變體、選取過濾、Web／KRM manifest 注入、bounded source、bundle copy、finite archive、materializer、兩個 package builder、Python 與 PowerShell。
- G8L-158 asset isolation evidence：211／18 精確分流、229 payload hash／size／LFS attributes、18 Dashboard 引用與原始 bytes、3 寵物 manifest 的 28 個相對路徑。
- Python 測試只 import 模組並測試拒絕，沒有網路或 build；PowerShell 只用 AST 取出純檢查函式，沒有載入部署 script 的主流程。

本輪測試數字在 PR #15 與 CONTROL_LOG 的完成紀錄列出。Browser／Production 未執行，18 筆 source 引用解析不代表 live 驗收。

額外 Native promotion 離線回歸已通過前 47 項，其後在未修改的 test-native-start-adapter.mjs:102 停止：測試預期污染 PSModulePath 後 Get-FileHash 不可用（exit 7），本機實測為可用（exit 0）。這是既有環境重現前提不成立，未改測試或 launcher；本輪不將該完整套件標成 PASS。
