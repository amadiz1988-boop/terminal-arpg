# G8L-169 單一交易派送前關閉

原始需求：依 gacha-recover-run/PROMPT.md，關閉 `PC10_G8L169_WEBCD9E_FORWARD_20261014` 的 fence 42。PR-A 僅處理此交易的工具與證據驗證；參數、Dashboard lifecycle 與新交易屬 PR-B。

驗收：固定 producer、owner、lease、fence、九份原始文件 hash、Web/Native/product receipt 與 runtime 身分；既有 payload preimage 和 ABSENT 檔案保持原狀。讀取 health 與 SQL。任何派送、run root、receipt、活躍 executor、未知文件或 drift 均停止。

問題等級與最小解：恢復阻擋。新增單一交易的 precheck/close admission，重用既有九步 CAS 前綴、terminal 與 packet 驗證。預估七個檔案，獨立模組約 160 行。驗收成立且 review finding 已處置即停止 PR-A。

## 權威與執行

`v2-predispatch-precheck` 與 `v2-close-predispatch` 只接受上述交易及 `HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1`。close 另需 `--execute true`、絕對路徑 `--proof` 與 `--proof-sha256`。

Canonical authority 保留原 `a33b9c11b0fd5c6ef054c9aca7d40c61b53d1cfe` 文件，只在此 release admission 新增 `recovery_continuation`。該欄位固定 verifier SHA、fingerprint、`refs/heads/pin/gacha-predispatch-close` 與 producer 至 verifier 的 diff hash。權威僅允許上述兩個 action。

九步為 intent、receipt、terminal、journal、state、pending、release-intent、lease、lease-released。每步均驗證相同 CAS 前綴。關閉後 journal 為 `FAILED_CLOSED` revision 2、drift `CLOSED`、fence 保留 42、lease/pending 移除。原始 Web intent/attempt 與 payload 不變，保留 predecessor product 身分。packet 的 terminal 驗證計入一個已消耗 fence，供後續 fence 43 admission 使用。

## 驗證界線

`node --test ops/ro-stack/tests/test-krm-gacha-predispatch.mjs` 執行隔離 fixture，finally 清理自身 temporary tree。涵蓋九步中斷續接、未派送、hash/preimage/ABSENT、runtime/SQL 身分、receipt/lock、exact tuple、proof 與只允許兩個 action 的 authority。

Production 執行前須完成同 head LOCAL_CI_PASS、Opus CLEAN、CONTROL_LOG/Linear MERGE START、合併、單一交易 recovery authority 與再次唯讀 precheck。Production 關閉前另記錄 CONTROL_LOG/Linear START；執行後唯讀驗證及 durable receipt。此文件的 source/fixture 結果不代表 live PASS。

不做：payload apply/resume/rollback/finalize、原交易重試、Dashboard 或 Native restart、lease takeover、參數修復、遊戲內容或價格變更、證據改寫。
