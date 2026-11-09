# restart-group：重啟 map＋char（不換檔）與 hook 呼叫約定

工具：`ops/ro-stack/restart-group.ps1`（`-Action preflight|restart|resume`）＋ `ops/ro-stack/char-lifecycle.lib.ps1`。
流程：Stop-Map → Stop-Char → `while_stopped` hook → Start-Char（排程 `GhostIslandRO-CanonicalChar`，工作階段 0）→ 上游閘門 → Start-Map。
G8L-211 起 login、char 跟 map 一樣由開機排程帶起：preflight 要求 char、map 都在工作階段 0（`CHAR_SESSION_NOT_ZERO`／`MAP_SESSION_NOT_ZERO`），呼叫者在哪個工作階段都能跑，訊號走一次性排程。切換：`cutover-login-char-boot-tasks.ps1`（預設 DRY-RUN；`-Execute` 失敗就停在該步，不自動回退，可重跑；`-Rollback` 由部署班決定）。

切換後要知道的三件事：
- map 排程動作帶 `-UpstreamWaitSeconds 300`，`restart-map.ps1` 也會過這個閘門。正常時立刻放行；char、login 斷線時 launcher 會卡著等到上限，這段期間 IgnoreNew 會吞掉 recovery 的再次啟動。
- `ro-stack.ps1 start -LegacyCallerSession`（破窗）的程序會繼承呼叫者的「忽略 CTRL_C」旗標。從工具 shell（例如 Git Bash）底下起服，之後會停不掉，`-ProbeOnly` 也測不出來，所以破窗一律從 CIM 帶起的程序跑。
- 檔案鎖只擋 restart-group、restart-map 和切換腳本；`ro-stack.ps1` 的鎖是寫完就關檔的 JSON 標記，擋不住它們。切換或 restart-group 進行中不要按 dashboard 的起停。
不強制終止任何遊戲伺服器；login 不動；所有程序查找都比完整 exe 路徑。

## Hook 呼叫約定（給 PR #284 rotate-interserver 的轉接 hook 對齊）

`-HookScript <path>` 是唯一的接口，本 PR 不再改它。

| 項目 | 約定 |
|---|---|
| 呼叫方式 | `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "<hook>" -Stage <stage> -RunId "<id>" -ReceiptPath "<receipt.json>" [-Result <result>]` |
| 參數 | `-Stage`（必有）= `before_stop`／`while_stopped`／`char_gate_failed`／`after_ready`／`finished`；`-RunId`；`-ReceiptPath`（本次 receipt 的絕對路徑，可讀不可寫）；`-Result` 只在 `finished` 帶（`PASS`／`HOOK_FAILED`／`FAILED_RECOVERED`／`FAIL`） |
| 呼叫端環境 | 工作目錄沿用 worker 的（預設脫離執行時為 `ops/ro-stack`）；跟 restart-group worker 同一使用者、同一 session；無視窗；stdin 不接 |
| 結束碼 | `0`＝成功；`while_stopped`／`char_gate_failed` 回 **`4`＝維持停機（hold）**：hook 沒辦法把舊狀態放回去（例：輪換的 restore 也失敗，四處帳密可能不一致），不准再起 char；其他非 0 一律視為一般失敗 |
| 輸出 | stdout／stderr 讀進記憶體後丟棄，不進 receipt、不進 log（輪換值不外洩）。要回報請寫自己的檔案 |
| 逾時 | `-HookTimeoutSeconds`（預設 300，範圍 1～3600）。**逾時不殺 hook**：receipt 記 `status=HOOK_TIMEOUT`、`left_running=true`、`pid`，hook 繼續跑到自己結束（避免輪換寫到一半被砍、留下 abandoned mutex）。需要的話 hook 自己要有內部時限，且自己處理 abandoned mutex |
| 呼叫順序 | 每個階段最多一次；`char_gate_failed` 只會在「有 hook 且第 1 次閘門失敗」時呼叫；`finished` 一定呼叫（成敗都會） |

### 各階段失敗（非 0）或逾時時，restart-group 的行為

| 階段 | 非 0 | 逾時（HOOK_TIMEOUT） |
|---|---|---|
| `before_stop` | 什麼都還沒停：`result=FAIL`、error `HOOK_BEFORE_STOP_FAILED` | 同左（hook 仍在跑，`left_running=true`） |
| `while_stopped`（map、char 都已停） | 回 1 等：記 `hook_failed=while_stopped`，**照樣啟動 char 與 map**；結果 `HOOK_FAILED`（若途中有復原動作則 `FAILED_RECOVERED`）。**回 4：不啟動 char，維持停機**：`result=FAIL`、error `HOOK_WHILE_STOPPED_HOLD`、`hook_hold=while_stopped`、`map_left_stopped=true` | **不啟動 char，維持停機**：`result=FAIL`、error `HOOK_WHILE_STOPPED_TIMEOUT`、`map_left_stopped=true` |
| `char_gate_failed`（新 char 閘門沒過、已停掉新 char） | **不再重試，維持停機**：`result=FAIL`、`map_left_stopped=true`、error＝閘門錯誤；回 4 另記 `hook_hold=char_gate_failed` | 同左（hook 仍在跑） |
| `char_gate_failed` 回 0 | 允許**僅此一次**重啟 char＋閘門；第 2 次仍失敗＝`FAIL`、`map_left_stopped=true` | — |
| `after_ready` | 服務已起來；記 `hook_failed=after_ready`，結果 `HOOK_FAILED`（已有復原動作則 `FAILED_RECOVERED`） | 同左，`left_running=true` |
| `finished` | 不影響 `result`（只記入 `hooks[]`） | 同左 |

沒有 `-HookScript` 時：閘門失敗不重試，新 char 被停掉，**map 與 char 都不在**（維持停機，`map_left_stopped=true`），需人工 `-Action resume`（沒換任何檔，風險低）。

> hold（回 4）之後 map、char 都停、hook 的備份不刪。**不要直接 resume**（resume 不呼叫 hook，會用可能不一致的值起服務）：先交中控，手動把 hook 的改動還原並確認一致（例：`rotate-interserver.ps1 -Action restore` 用本次備份），再 `-Action resume`。

### Receipt 與結束碼

- receipt：`<RunRoot>/<RunId>.json`（預設 `.local/ro-stack/logs/restart-group/`）。`hooks[]` 每筆 `stage`、`pid`、`exit_code`、`status`（`PASS`／`FAIL`／`HOOK_TIMEOUT`）、`seconds`，逾時者另有 `left_running=true`。
- 工具結束碼：`result=PASS` 為 0，其餘為 1。

## 非 PASS 之後怎麼辦（receipt 的 `next_step`）

**任何非 PASS 都要先再看一次程序與 port**（`recheck_required=true`）：已送出的停止訊號逾時後仍可能自行完成，receipt 只是當時的快照。

先跑 `-Action preflight` 看現況（preflight 要求 map、char 都在且正常，不在就會失敗，這本身就是現況訊息），缺什麼再 `-Action resume`（resume 只補啟動缺的、不停任何東西，已在跑的 map／char 也會重新核對連線）。

| result | 情況 | `next_step` | 做什麼 |
|---|---|---|---|
| `PASS` | — | `NONE` | 無 |
| `HOOK_FAILED` | 服務已起，hook 失敗 | `SERVICE_UP_CHECK_HOOK_EFFECT` | 檢查 hook 該做的事有沒有做完；服務不用動 |
| `FAILED_RECOVERED` | 途中失敗但已復原（例：停 char 逾時但 char 仍在，map 已接回舊 char） | `RECHECK_PROCESSES_AND_PORTS` | 確認 map、char 都在且連線；有缺就 resume |
| `FAIL`，`hook_hold` 有值（hook 回 4） | hook 還原也失敗，map、char 都停 | `STOPPED_HOOK_HOLD_ESCALATE` | **停在這裡交中控**：備份保留；手動還原並確認一致後才 resume |
| `FAIL`，`map_left_stopped=true`，有 hook | 閘門失敗／hook 逾時，維持停機 | `UNDO_HOOK_CHANGE_THEN_RESUME`（若 hook 仍在跑則是 `WAIT_HOOK_EXIT_CHECK_ITS_EFFECT_THEN_RESUME`） | 先確認 hook 的改動已還原（例：輪換 restore）、hook 程序已結束，再 resume |
| `FAIL`，`map_left_stopped=true`，無 hook | 閘門失敗，沒換任何檔 | `RESUME_AFTER_RECHECK` | 看過現況後 `-Action resume` |
| `FAIL`，其他 | 例：停 map 逾時而 map 仍在、啟動 map 逾時、前置檢查失敗 | `RECHECK_PROCESSES_AND_PORTS_THEN_PREFLIGHT_RESUME_IF_MISSING` | 看程序與 port → preflight → 缺什麼 resume |
| `FAIL`，前置檢查就失敗 | 什麼都沒停 | `NOTHING_STOPPED_FIX_ERROR_AND_RERUN_PREFLIGHT` | 修掉 error 後重跑 preflight |

## 連線鐵律評估

部署端維運腳本，非 Web 流程：不新增路由／SSE／前端 fetch／Web 計時器／Native frame，0 句 SQL；N=1000 時與在線人數無關（每次維運手動 1 次）。不需登記 flow-registry。
