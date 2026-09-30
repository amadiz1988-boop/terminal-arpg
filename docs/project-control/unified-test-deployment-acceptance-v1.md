# Unified Test Receipt 與部署驗收資料介面 V1

STATUS = SOURCE_CONTRACT_READY / G96_ADOPTION_NOT_RUN
CANONICAL_TESTING_CUTOVER = NOT_ADMITTED
DEPLOYMENT_AUTHORITY = G96 canonical executor and its independently admitted release
G97_DEPLOYMENT_AUTHORITY = NONE

本介面供 G96 在原有驗收 gate 讀取測試證據。它不 acquire lease、不 promotion、不 finalize、不 rollback，也不變更部署 state。G96 的權威仍為 `canonical-deployment-tooling-v2-authority.json`；本輪核對 authority checkpoint `f89e11890139b1aaeb4805fd11f707be6d6534e4`、tool checkpoint `1dd1df6fe7c5a2c2adccd141d886e288defa367f`。本文件不宣稱 G96 已呼叫此介面。

## 讀取契約

固定 reader：`scripts/unified-test-acceptance-gate.mjs`。執行範例：

```text
node scripts/unified-test-acceptance-gate.mjs --receipt <run>/test-receipt.json --requirements <independently-approved-requirements.json>
```

`requirements` 必須由 release owner 的准入資料提供，不能從待驗 receipt 自動抄回：

| 欄位 | 契約 |
| --- | --- |
| executorSha / specDigest | 已核准工具與 spec 的 64 位 SHA256 |
| productWebSha / nativeSha / assetSha | 此次候選產品的完整 40 位 Git SHA |
| testIdentity | 精確比對完整身分物件，含 role 與該流程所需 accountId / charId |
| caseIds | 完整、無重複案例集合，避免只回傳通過的子集 |
| layers / evidence | 非空必要層級及證據 key，例如 L5、L6、RECEIPT、NATIVE_EVENT、DB_READBACK、SCREENSHOT |
| residualZero | 有 fixture mutation 的 release acceptance 設為 true |
| cleanupIds | residualZero 為 true 時必填，逐一核對實際 fixture cleanup 的 ID 與 residual 0；Browser adapter 清理不計入 |
| allowExpectedReject | 僅在核准案例本來就是 rejection 時設為 true |
| maxAgeMs | 正整數，預設 300000；由 release 定義適用時效 |

Reader 核對 receipt schema、receipt digest、全部證據檔案雜湊、report 綁定與案例摘要，再核對獨立 expectations、canonical environment、時間、各案例結果、layer、evidence 與 cleanup。`NOT_RUN`、`BLOCKED`、`BASELINE_FAIL`、`FLAKY` 均不通過。UNIT、LOCAL_HTTP_FIXTURE、HISTORICAL_REPLAY、CANONICAL_ADMISSION_READ_ONLY 均不能成為 live acceptance。

PASS 只輸出資料：`TEST_RUN_ID`、`TEST_EXECUTOR_SHA`、`TEST_SPEC_DIGEST`、`TEST_RECEIPT_DIGEST`、產品三 SHA、`DEPLOYMENT_AUTHORITY=false`。拒絕時回傳 `RESULT=BLOCKED`、精確 reason，exit 1。

雜湊用來驗證一致性與位元組完整性，不是數位簽章。G96 仍需從信任的執行環境與 release 准入取得 receipt 及 expectations，維持原有 source、lease、rollback、live acceptance 與 PC ACK 規則。

## Schema 與相容性

Executor `1.1.0`；spec/report/receipt/replay/evidence 均有 `schemas/unified-test/` 中的固定 JSON 契約。每次執行的 source closure 包含這些 schema。`TEST_SPEC_SHA` 與 `TEST_SPEC_DIGEST` 都是解析後 spec 的 SHA256；`TEST_EXECUTOR_SHA` 為 manifest 加完整靜態 import closure 的位元組雜湊。產品 SHA 與 source checkout SHA 分開記錄。

receipt 綁定 report、attempt、replay 及每一步截圖。attempt 保存觀測事實，即使該 action 失敗；沒有證據的 layer 保留 NOT_RUN。replay 1.1.0 同時驗證 events 與 envelope digest，包含 seed、actions、command IDs、receipts、events、Browser actions、expected/actual、first broken transition、minimal reproduction。`CAPTURED_NOT_SHRUNK` 明確表示尚未縮減。

1.0.0 replay 仍依原 digest 讀取，限制於 HISTORICAL_REPLAY / L3，不能重送 live command。legacy runners、source adapters 與舊路徑保留。legacy runtime data 維持 `LEGACY_MANAGED_NOT_FULLY_HASHED`。

## 待完成的產品證據

目前所有完整 gameplay migrations、三種不同類型 migration、遷移後 Equipment／Chat 等 generic proof、產品視覺 baseline、G96 真實接線及 canonical cutover 均未完成。三寬度工具 Browser 自測與既有 navigation fixture 僅驗證工具，不計入這些產品條件。

正式 cutover 必須另有遠端 exact checkpoint、三種完整 migration、遷移後新 feature spec、真實 Browser/authority chain、capture/replay、legacy compatibility 與 PC 接受證據。在此之前保持既有 canonical testing 規則。
