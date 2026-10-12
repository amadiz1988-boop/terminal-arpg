# 核定方案 B 與容量來源（2026-10-12）

使用者已核定容量方案 B：objects、references、physical_bytes 的實際用量小於等於核定上限即通過。

- assertArchiveCaps 保留三項上限檢查，移除 CAP_PLAN_UNRELATED 精確貼合要求；來源 hash、有限引用集合、實際 totals、metadata reserve 自洽與額外實體檔案拒絕仍保留。
- 舊 sealed schema 與 bytes 未改寫。新最大上限須搭配本版工具，舊精確貼合讀取器會拒絕新上限；正式發布仍須核准的 Git SHA 與既有部署權威。
- bind-finite-limits-v2.mjs 預設讀取 archive-limits.json，仍支援 --limits 指定核定設定；carry budget 交叉檢查保留，上限不會自動調高。
- 來源為 canonical Production 最近實際有限封存 PC10_NATIVE_E783_WEB742_RECOVERY_20261012，sealed_at 2026-10-12T05:02:42.467Z，journal 狀態 APPLIED；此為用量來源，沒有提供 finalize 證明。
- bundle SHA256：936f5544b767fb886b1dbefebffcc180559a50b90cd4162dfde9d2027cf796a6，與 journal 一致。列入的檔案大小與 totals 已核對；來源選取未重讀全部 payload hash，正式驗證與讀取器仍保留 hash 檢查。

| 項目 | 最近實際值 | 核定上限 ceil(actual * 6 / 5) |
| --- | ---: | ---: |
| objects | 7615 | 9138 |
| references | 7655 | 9186 |
| physical_bytes | 521308356 | 625570028 |

設定及來源檔：ops/ro-stack/deployment-wrappers/web742-skill516/archive-limits.json、archive-limits-source.json；來源檔包含公式、時間、完整路徑，以及 bundle／journal SHA256。

上輪驗證為 95/95 通過、0 失敗、0 跳過、exit 0，wrapper node --check 通過。新增 9 項容量驗證，涵蓋 20% 計算、seal/readback 等於上限及有餘裕通過、三項逐一超限拒絕、hash／totals／有限引用集合／額外檔案拒絕；原 86 項回歸保留。此段為上輪結果，本輪測試另行回報。

上輪測試包含既有 6 支測試與 ops/ro-stack/tests/test-krm-archive-maxima.mjs；G8L154_BASELINE_MODULE 指向 56ba8214 原始 bundle 模組。capacity-b-tests.txt SHA256：83CE795E0E7F34F03B35C4452EC197DC76B5A3A350A232256E20522C98346CA2。

未部署、未合併到 main。正式部署仍待使用者確認，部署後提供實測 KRM_TIMING_SUMMARY。以下章節保留方案 B 核定前的歷史分析與驗證。

---

# G8L-154 PR #3 核對修正

## 1. 容量數字來源：RETURN_TO_USER

現行 bind-finite-limits-v2.mjs 僅讀取 --limits JSON，沒有產生三個數字。原先來源是 archive-plan-only-result.json，即 FiniteArchiveSeal.finish 的 planOnly 結果。移除自動呼叫並未消除此依賴；尚無實測可支持節省時間。

krm-finite-archive.mjs assertArchiveCaps 第 18–21 行：三項均須 plan <= limits；objects 與 references 還須完全相等；physical_bytes 須不超出實際 bytes + metadata_reserve_bytes。physical_bytes 並非完全相等，但也不是任意寬鬆上限。

方案 A：保留精確契約，將同次 construct 得到的記憶體計畫傳入後續 seal，避免第二次 precheck/history/construct。需要解決 archive_limits 寫入 producer contract 後的 hash／metadata 自我關聯，且輸出前仍需容量核准與來源重驗；跨模組流程改動較大，這輪不實作。

方案 B（建議）：明確將 archive_limits 定義為人類核定的最大 objects／references／physical_bytes，三項維持 plan <= limits，取消 CAP_PLAN_UNRELATED 的精確貼合要求。數字來源改為本批核定預算，與 carry budget 交叉檢查。仍保留有限封存直接引用集合、UNRELATED_HISTORY、來源 hash、實際 totals、自洽計畫與写出前上限檢查。此方案改核心契約及拒絕語義，需版本與測試明確標示，等使用者確認後才施工。

方案 C：先保留現狀，明確承認仍需診斷產生精確數字，不宣稱已節省 plan-only 成本。

本輪未修改容量契約、未產生或猜測正式上限檔。請使用者選 A、B 或 C。

## 4. 八個 main 既有檔案原樣確認：NO_FIX

逐檔比較 56ba8214、7edb27b8 與本輪任務 HEAD 的 Git blob ID，8/8 完全相等，包含換行位元組。無須改動檔案內容。

| 檔案 | 三者共同 Git blob SHA | 結果 |
| --- | --- | --- |
| ops/ro-stack/deploy-native-candidate.mjs | aa78da3124210ec06ace8609067bd65efe3f44f4 | 相同 |
| ops/ro-stack/manifest-runtime-closure.mjs | ce5a6242e73a0afaa2da8f0602ed015c2488dcd8 | 相同 |
| ops/ro-stack/native-amendment-chain.mjs | 2e7016af355a6562bb3113a29038c1a3a04cc434 | 相同 |
| ops/ro-stack/native-command-contract-amendment.mjs | abeb43c72fc1dbf356e65356121d956b8d621faa | 相同 |
| ops/ro-stack/native-runtime-contract-artifact.mjs | 5dced0a4242afebb7bc008271bf443bcfb2ba376 | 相同 |
| ops/ro-stack/private-asset-release-gate.mjs | 300d599de038941570605d7b08d942ee3765cdfc | 相同 |
| ops/ro-stack/web-complete-manifest.mjs | 95985744a0f2c72f4a7955f26df7a06c3454ae5c | 相同 |
| scripts/materialize-web-runtime-assets.mjs | e20e51a0251976b861057bcaed3565afbab81e6d | 相同 |

## 2、3、5. 處置與驗證

| 項目 | 處置 | 結果 |
| --- | --- | --- |
| apply 前完整重驗 | FIX_MINIMAL | verifyBundle 新增 forceFull，begin、rolloverBegin 及 apply/upgrade/rollover/resume 的 context 完整重驗。快取命中不影響這些寫入入口。 |
| 快取可變結果 | FIX_MINIMAL | 快取儲存值及強制完整驗證結果均深層 Object.freeze，包含巢狀陣列與欄位。 |
| seal 失敗計時 | NO_FIX，新增回歸測試 | 原 PR 已以 process.exitCode 決定 FAILED/COMPLETED；執行原 wrapper 原碼，隔離模組依賴，驗證 seal 拋錯及錯誤記錄寫入失敗均 FAILED，成功 COMPLETED。無需重改既有邏輯。 |

測試層級：unit／isolated executor fixture。沒有正式服務、資料庫或 Production 存取，沒有 gameplay 加速。既有 small fixture 保留本機，不建立 runtime 副本。

最終 86/86 通過、0 失敗、0 跳過，node 退出碼 0。包含原 release-tooling 66 項、cache 4 項、timing 2 項、offline regression 9 項、timing persistence 2 項、seal wrapper 3 項。

新增覆蓋：同 process 第二次強制驗證拒絕已改引用 payload；apply 在初始化／adapter 呼叫前拒絕；resume 在寫入 journal 前拒絕；正常 fixture apply 可達 APPLIED_AWAITING_ACCEPTANCE；深層 frozen 回傳不可污染。

首次新增正常 apply 測試將預期值誤寫為 APPLIED，實際既有契約為 APPLIED_AWAITING_ACCEPTANCE。修正測試預期後全通過，未修改正式返回行為。

測試命令（離線組裝目錄，G8L154_BASELINE_MODULE 指向 56ba8214 的原始 bundle 模組）：
```text
node --test ops/ro-stack/tests/test-krm-release-tooling.mjs ops/ro-stack/tests/test-krm-bundle-verification-cache.mjs ops/ro-stack/tests/test-krm-timing.mjs ops/ro-stack/tests/test-g8l154-offline-regression.mjs ops/ro-stack/tests/test-krm-timing-persistence.mjs ops/ro-stack/tests/test-seal-once-v2-timing.mjs
```
輸出 review-final-tests.txt SHA256：B203A41B26626CF8A16CD2810C44DB0890A44E80AD35BF68721B6550D9A8CBFA。

提交紀錄：容量提案 35c5d651；強制重驗 8f014315；LF 換行修復 be71e346（保留已推歷史，未 rebase/force push）；深層凍結 64d754b9；8 檔 blob 核對 6b47a9c6；seal 狀態回歸 d444099b。後續只補本報告與 apply/resume 驗證。

未部署、未合併。第 1 項待使用者核定方案，不能宣稱 plan-only 成本已消除。
