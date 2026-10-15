# DEBUG_TOOLING_MANDATORY_V1 偵錯工具強制使用規則

本文件是偵錯工具使用的操作契約。AGENTS.md 為 policy authority。
工具登記表：`docs/debugging/debug-tool-registry.json`。
檢查程式：`scripts/check-debug-tool-evidence.mjs`。

## 1. 規則

```text
DEBUG_TOOL_REQUIRED = YES
DEBUG_TOOL_NOT_USED_REQUIRES_REASON = YES
NO_TOOL_IS_NOT_A_REASON = YES
MISSING_TOOL_MUST_BE_BUILT_OR_ROUTED = YES
NEW_TOOL_MUST_BE_REGISTERED = YES
CHECKER_FAIL_BLOCKS_READY = YES
```

1. 每一次偵錯（bug、regression、測試失敗、runtime 行為錯誤、跨層斷點）都先查登記表，使用涵蓋該 capability 與 layer 的工具定位問題。
2. 不使用工具時，報告必須填寫合法理由代碼與具體說明。
3. 登記表沒有涵蓋的工具時，先把缺口登記進 `gaps`，再製作工具並登記進 `tools`，用新工具完成偵錯。
4. 製作工具需要其他 owner 或未授權範圍時，依 owner routing 轉交，報告填 `GAP_ROUTED`。
5. 最終報告交回前執行檢查程式。檢查 FAIL 時 `READY / DONE` 只能填 NO。
6. 唯讀任務也必須執行檢查，報告以 stdin 傳入：`node scripts/check-debug-tool-evidence.mjs --report -`。「唯讀不能寫檔」不是略過檢查的理由。
7. `DEBUG_TOOL_*` 每個欄位獨立一行；同一行串接多個欄位會被判定不合格。
8. 唯讀任務發現缺口但無法寫入登記表時，在報告列出建議的 GAP 內容（id、capability、layers、owner、requiredTool），`READY / DONE = NO`，由 owner 登記後重跑檢查。
9. 檢查 PASS 時，檢查程式輸出 `DEBUG_TOOL_CHECK = PASS sha256:…`，原樣貼入最終報告。Project Control 驗收以 `--final` 重跑：缺少此行、只寫 PASS、或報告在檢查後被修改（摘要不符）皆判定不合格。空白報告回報 `REPORT_EMPTY`（exit 2），不會判為 PASS。

判定為偵錯報告的條件：報告含 `DEBUG_TOOL_GATE`，或 `ROOT_CAUSE`、`FIRST_BROKEN_TRANSITION`、`MINIMAL_FIX` 任一欄有實際內容。

## 2. 執行位置

```text
LAST_GOOD / CURRENT
→ DEBUG_TOOL_LOOKUP（查 registry）
→ DEBUG_TOOL_RUN 或 GAP_BUILD
→ FIRST_BROKEN_TRANSITION
→ MINIMAL_FIX
→ BOUNDED_TEST（同一工具重跑作為 regression）
→ DEBUG_TOOL_CHECK（check-debug-tool-evidence.mjs）
→ GIT_CHECKPOINT
```

本規則補強 `SYNTHETIC_FIRST_DEBUGGING_GATE_V1`，順序與 owner routing 沿用該 gate。

## 3. 報告欄位

```text
DEBUG_TOOL_GATE = USED / NOT_USED / GAP_BUILT / GAP_ROUTED
DEBUG_TOOL_IDS =
DEBUG_TOOL_COMMAND =
DEBUG_TOOL_RESULT = PASS / FAIL / BLOCKED
DEBUG_TOOL_EVIDENCE =
DEBUG_TOOL_NOT_USED_REASON =
DEBUG_TOOL_NOT_USED_DETAIL =
DEBUG_TOOL_GAP_ID =
DEBUG_TOOL_GAP_OWNER =
DEBUG_TOOL_CHECK = PASS / FAIL
```

| GATE | 必填 |
| --- | --- |
| USED | IDS（皆在登記表）、COMMAND、RESULT、EVIDENCE |
| GAP_BUILT | USED 全部欄位，加上 GAP_ID；登記表中該 gap 為 CLOSED，closedBy 含所用工具 |
| GAP_ROUTED | GAP_ID（登記表中為 OPEN 或 IN_PROGRESS）、GAP_OWNER、NOT_USED_DETAIL |
| NOT_USED | NOT_USED_REASON（合法代碼）、NOT_USED_DETAIL |

N/A、UNKNOWN、TBD、`<placeholder>` 與未選擇的模板選項一律視為未填。

## 4. 合法的不使用理由

| 代碼 | 適用 | 附加要求 |
| --- | --- | --- |
| NON_RUNTIME_CHANGE | 純文件、設計、CSS／layout、asset review、static content、reference research | 說明未觸及 runtime／control-flow |
| BROWSER_ONLY_PRESENTATION | 純 Browser presentation defect | EVIDENCE 附 Browser 截圖、console 或 DOM 證據 |
| TOOL_BLOCKED_BY_RUNTIME | 工具已登記，canonical runtime 或 fixture 無法使用 | IDS 列出被阻擋工具，EVIDENCE 附阻擋證據 |

「沒有工具」「來不及」「手動比較快」都不是合法理由。沒有工具時走第 5 節。
`TOOL_BLOCKED_BY_RUNTIME` 只適用於登記工具涵蓋該能力、但 runtime 暫時不可用的情況。登記表沒有涵蓋的能力一律走缺口流程；報告提到未登記的 `GAP-*` 或以「沒有工具／情境」說明不使用時，檢查程式判定不合格。

## 5. 缺口處理

1. 在登記表 `gaps` 新增 `GAP-*` 項目：capability、layers、owner、requiredTool、status = IN_PROGRESS。
2. 缺口屬本工作線 owner 且在授權範圍內：製作工具（可派 bounded child），在 `tools` 登記，把 gap 改為 CLOSED 並填 closedBy，報告填 `GAP_BUILT`。
3. 缺口需要其他 owner、Native 變更、Production 或未授權 scope：gap 保持 OPEN，報告填 `GAP_ROUTED` 與 owner，偵錯改用現有最接近的工具並在 EVIDENCE 記錄限制。

## 6. 新工具最低標準

- 優先擴充既有工具，例如在 `player-scenario-runner.mjs` 新增 scenario，避免建立第二套 engine。
- Headless 執行，預設唯讀或 dry-run；gameplay mutation 需要明確 `--execute`。
- 使用 canonical auth、endpoint、controller 與唯一 canonical runtime；禁止 bypass auth、手動改 DB、偽造 success。
- 輸出 JSON，至少含 result（PASS／FAIL／BLOCKED）與第一個失敗的 layer。
- 有 timeout 與輸出上限；移除 password、token、secret、cookie、authorization、credential。
- 附一支 bounded test，登記表 `test` 欄填入其命令。
- 登記表項目含 id、status、path、layers、covers、command、test、limits。
- 相對路徑必須已納入 Git；只存在本機的檔案不得登記，檢查程式會以 \`path not tracked in Git\` 擋下。

## 7. 指令

```text
node scripts/check-debug-tool-evidence.mjs --registry-only
node scripts/check-debug-tool-evidence.mjs --report <report-file> [--require] [--json]
node scripts/test-check-debug-tool-evidence.mjs
```

`--report -` 從 stdin 讀取報告。exit code：0 PASS 或非偵錯報告、1 FAIL、2 用法錯誤。

`diagnose-command-contract-parity.mjs`（目前 main 沒有此檔及其 `scripts/lib/player-scenario/command-contract-parity.mjs`，只存在於未合併分支，見 `G8L-192-path-audit.md`）為靜態比對。payload 由輔助函式組成或分支條件無法解析時回報 `INCONCLUSIVE`（exit 3），這時改用 live scenario 驗證，不得視為 PASS 或 FAIL。

## 8. 登記表現況（2026-09-29）

工具：player-scenario-runner、player-action-trace、command-contract-parity、scenario-trace-correlation、web-latency-trace、web-experience-health、native-gi-trace-probe、ro-stack-health、paperdoll-sync-probe、monster-name-identity-audit。

開放缺口：GAP-TRACE-EVENT-LEDGER（owner D）。以登記表為準。

偵錯發現記錄於 `docs/debugging/findings/`，檔名 `<日期>-<主題>.md`，並附第 3 節欄位。
