# G8L-96 Final Source Closure / Handoff

日期：2026-10-01，Asia/Taipei。

```text
WORKLINE = G8L-96
WORKLINE_ID = SAFE_DEPLOYMENT_TOOLING_V2
RETURN_ID = G8L96_FINAL_SOURCE_CLOSURE_20261001
STATUS = CANONICAL_SOURCE_DONE / CERTIFICATION_WAIT
SOURCE_CUTOVER = DONE
ENGINEERING_DONE = YES
CANONICAL_SOURCE_AUTHORITY = YES
PRODUCTION_CERTIFICATION = PENDING_NEXT_LEGAL_RELEASE
CERTIFICATION_RELEASE = NEXT_LEGAL_RELEASE
CANONICAL_ADOPTION_DONE = NO
ACTIVE_EXECUTION = 0
READY / DONE = YES / NO
```

本紀錄依使用者 FINAL SOURCE CLOSURE / HANDOFF 指示結束日常工具施工。
DONE=NO 的剩餘條件只有首次正式 Production certification；沒有待完成的 source/tooling 工程。
不建立假 release、不重複部署、不接管 G95 或其他 release owner。

## 凍結 authority 與 source acceptance

```text
EXECUTOR_SCHEMA = krm-fixed-executor-v2
MANIFEST_SCHEMA = krm-release-data-v2
CANONICAL_TOOLING_REF = refs/heads/codex/canonical-deployment-tooling-v2
CANONICAL_TOOLING_SHA = 1dd1df6fe7c5a2c2adccd141d886e288defa367f
CANONICAL_AUTHORITY_REF = refs/heads/codex/canonical-deployment-authority-v2
CANONICAL_AUTHORITY_SHA = f89e11890139b1aaeb4805fd11f707be6d6534e4
```

本次以 `git ls-remote` 確認兩個 remote exact refs 相符；不符時 HARD STOP。
Closure 只發布文件 checkpoint，不移動這兩個 ref，不修改 executor、manifest schema、authority JSON 或 accepted validation report。

Source acceptance 證據為 [G8L-96 的 PC EXACT SOURCE ACK](https://linear.app/g8land/issue/G8L-96)，
comment ID `7658164a-e058-4da6-a3bf-a02bd45994ee`，2026-10-01 01:29:23 +08。
該 ACK 核准上述 exact SHA 的 canonical source authority，保留 Production adoption 待 certification。
本次使用者 closure 指示附件 SHA256：`98CD914D1CABD3E2574D7DBB3B2448C33B96FD222FBF998F33AD8F7D8F9C5948`。

既有 authority JSON 的 certification 區塊保留建立當時的狀態；本紀錄補上 source acceptance 與工程收尾。
此 source return 不宣告 task 整體 terminal、不轉移 Baton 或 Production lease，也不冒充 certification final receipt。

## 正式規則與文件入口

所有新的正式 Web-only、Native、Assets、SQL、Config release 必須由固定
`krm-fixed-executor-v2` 讀取 `krm-release-data-v2`，未經 V2 admission 即 NOT_DEPLOYABLE。
Dashboard payload script、手寫 close script、manual journal／lease／fence／final receipt、未准入 payload、force／bypass
不得直接作正式發布。底層能力只可由 canonical executor 在合法 admission 與 ownership 下呼叫。

既有文件已涵蓋下列十項；本次沿用其契約：

| 問題 | Canonical 答案與來源 |
| --- | --- |
| 唯一正式入口 | [唯一入口與權威](canonical-deployment-tooling-v2.md#唯一入口與權威)，`krm-release-executor.mjs` 的 `v2-*` |
| Release data 描述方式 | [固定工具與每次發布資料](canonical-deployment-tooling-v2.md#固定工具與每次發布資料)，immutable/hash-bound 完整 inventory、來源、owner、acceptance |
| Product 與 transaction 分離 | [產品版本、交易與 composite predecessor](canonical-deployment-tooling-v2.md#產品版本交易與-composite-predecessor)，成功產品與 journal pointer 分開 |
| Predecessor／overlay | 同節，FINALIZED KRM base、有序 accepted Web overlays、protected newer Web，保留 failed consumed fence |
| Fence／lease／journal 管理者 | 同一 canonical KRM authority；下一 fence 由 verified durable generation 單調增加，caller 不可指定 |
| Stale／crash／recovery | [Recovery 與相容 DB 策略](canonical-deployment-tooling-v2.md#recovery-與相容-db-策略)，保留歷史、核對 ownership／readback，禁止 blind resend |
| Legacy 禁止原因 | [唯讀檢查與舊入口](canonical-deployment-tooling-v2.md#唯讀檢查與舊入口)，直接路徑無法代替 exact-SHA admission 與 owned gate |
| 版本演進 | [Versioned / Controlled 演進](canonical-deployment-tooling-v2.md#versioned--controlled-演進)，以及下列凍結條件 |
| 歷史 receipt 驗證 | 同節保留舊 schema reader；下節列出欄位對照與 hash-chain 驗證方式 |
| Certification 缺項 | [Certification 與完成條件](canonical-deployment-tooling-v2.md#certification-與完成條件)，尚缺 NEXT_LEGAL_RELEASE 的真實 terminal evidence |

```text
EVOLUTION_MODEL = VERSIONED / CONTROLLED
SELF_MODIFYING_EXECUTOR = FORBIDDEN
```

新需求先判定 existing schema fit；可安全表達時採 release-data／validator／policy 範圍。
任何 validator／policy 程式位元組變更仍須 exact SHA 與既有驗收，不允許原地改動凍結工具。
無法安全表達時才做 bounded version bump → isolated tests → full regression → PC ACK → canonical cutover。
保留歷史 schema／receipt verifier，不建立第二套 deployment authority。

## 歷史 receipt 的永久身分

所有未來 Production release 的收據證據包須保存下列邏輯身分。既有 schema 採下列欄位及不可變引用；
不為本次 closure 重寫舊 receipt 或新增同層大小寫重複欄位。

| 永久身分 | 現行 V2 schema 對照 |
| --- | --- |
| EXECUTOR_SCHEMA | `receipt_identity.EXECUTOR_SCHEMA`，以及 `executor_schema` |
| EXECUTOR_SHA | `receipt_identity.EXECUTOR_SHA`，以及 `executor_sha` |
| MANIFEST_SCHEMA | `receipt_identity.MANIFEST_SCHEMA`，以及 `release_manifest_schema` |
| MANIFEST_DIGEST | `receipt_identity.MANIFEST_DIGEST`，以及 `release_manifest_digest`；維持 release-data digest 的意義 |
| PRODUCT_VERSION | `product_version`，綁定 sealed release-data 的 `cutover.product_version` |
| TRANSACTION_ID | `transaction_id`，綁定相同 journal／lease／release_id |
| PREDECESSOR | Web 的 `predecessor` 與 complete manifest 的 release-data；Native 的 hash-bound `bundle.predecessor`、handoff 及 sealed release-data |
| FENCE | `fencing_generation`，連同 lease／journal／consumed failure evidence |
| LEASE_ID | `lease_id`，連同完整 lifecycle 與 terminal release receipt |
| RESULT | `result` 與對應 stage／terminal journal；失敗不晉升成功產品 |

驗證時先辨識 receipt schema 與當時的 executor exact SHA，再驗 raw-byte references、release-data canonical digest、
owner／transaction／lease／fence、predecessor／overlay 及 terminal evidence 的一致性。
Web chain 沿用 `krm-executor-contract.mjs::verifyWebOverlayChain`；Native final receipt 沿用
`verifyKrmFinalReceipt`。讀取歷史 evidence 不授權 payload replay 或修改 journal。
更新版本須保留舊 reader；缺檔、hash 不符或未知 schema 均不得推定歷史驗證成功。

## 已接受的 source 證據

以下為已完成且經 PC ACK 的驗收；closure 未重跑部署或完整工程 suite。
本次只重新核對 refs、文件引用與原報告的 final debug checksum。

| 項目 | 已接受結果 |
| --- | --- |
| ACCEPTANCE_17 | 17/17 PASS |
| CUTOVER_TESTS | 41/41 PASS |
| KRM_REGRESSION | Node 797 PASS、PowerShell 45 PASS、Python 33 PASS |
| G95_GUARD／21 pinned MP4 semantics | PASS／PRESERVED |
| LEGACY_PATH_FAIL_CLOSED | PASS |
| COMPOSITE_PREDECESSOR | PASS |
| STALE_RECOVERY | PASS |
| READ_ONLY_PREFLIGHT | PASS |
| 原 source 報告 DEBUG_TOOL_CHECK | PASS sha256:1a446a2c04a8548c |
| EXTERNAL_DEPENDENCY_REQUIRED | NO |

完整測試、限制與原始 logs 索引見 [accepted source validation](g8l96-canonical-cutover-validation.md)。
上述 checksum 僅屬原 source 報告，不作本 closure 文件的 checksum。

## NEXT_LEGAL_RELEASE 續接

由下一筆真正需要發布、尚未 apply、已授權且具合法 owner 的 release 執行 certification。
不預先指定 release_id，不建立假版本、不重部署已完成版本，也不接管 G95。
接續者先核對當時正式 authority 及 source／owner，再依既有治理公布該筆 immutable release-data admission。
本次維持空 admission，不核准任何 payload。

```text
release data → read-only preflight → admission → seal → apply
→ health → required acceptance → finalize → terminal receipts
```

成功必須保存 executor exact SHA（上述 SHA 或經正式 versioned cutover 的 successor）、manifest schema／digest、
product version、transaction state、lease lifecycle、monotonic fence、exact mutation scope、rollback metadata、
health、必要 Browser／功能 acceptance、final receipt、lease RELEASED、pending null、drift CLOSED。
Web-only 同時證明 Native 未重啟。Synthetic/source PASS 不替代這些正式證據。
完整 certification 成功後，才可將 CANONICAL_ADOPTION_DONE 改為 YES。

```text
PRODUCTION_TOUCHED = NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
ACTIVE_EXECUTION = 0
NEXT_TRIGGER = 合法 certification release 暴露 V2 工具 defect，或 PC 明確啟動下一版 tooling evolution
```

本視窗不自動輪詢、不建立背景工作、不新增工程視窗。Certification 由該 release 的合法 owner 續接；
本視窗只有上述兩個 trigger 才恢復工具工程。Linear 投影為 certification wait／零活動施工，保留 DONE=NO。
