# restart-group：重啟 map＋char（不換檔）與 hook 呼叫約定

工具：`ops/ro-stack/restart-group.ps1`（`-Action preflight|restart|resume`）＋ `ops/ro-stack/char-lifecycle.lib.ps1`。
流程：Stop-Map → Stop-Char → `while_stopped` hook → Start-Char（脫離執行）→ 上游閘門 → Start-Map。
不強制終止任何遊戲伺服器；login 不動；所有程序查找都比完整 exe 路徑。

## map 的啟動（I-41 E9，2026-10-19 中控裁定）

restart-group **不再自己觸發 `GhostIslandRO-CanonicalMap`**。V3 launcher 只認 restart-map 簽發的啟動票（lifecycle.lock 被 handle 持有時，持有者必須是執行 `restart-map.ps1` 的程序），所以 map 的啟動一律委派給 `restart-map.ps1 -Action start-map -GroupLockPid <本 worker 的 PID>`（子程序）：

| 項目 | 約定 |
|---|---|
| 鎖 | worker 全程持有 `lifecycle.lock`；start-map 不另拿鎖，改為驗證：鎖此刻確實被持有（`START_MAP_GROUP_LOCK_NOT_HELD`）、`-GroupLockPid` 就是自己的父程序且是本根目錄 `restart-group.ps1` 的 PowerShell（`START_MAP_GROUP_PARENT_MISMATCH`）。單獨執行 start-map（不帶 `-GroupLockPid`）則自己拿鎖。 |
| start-map 做的事 | 身分閘、item_db 前置檢查（已登記、S1–S7）、簽啟動票、觸發排程、等 launcher 用掉這張票、自己再判一次新 map 的載入 log、等 ready＋char 連線。不換 exe、不換資料（帶 `-CandidatePath`／`-CandidateDataManifest` 會 `START_MAP_NO_CANDIDATE`）。失敗時：沒通過 item_db 的 map 會被收掉（`UNQUALIFIED_MAP_KILLED`），通過但只是 char 連線晚到的 map 留著（`MAP_LEFT_RUNNING`）。 |
| preflight | `-Action preflight`／`restart` 的前置檢查多跑一次 `restart-map.ps1 -Action preflight`，restart-map 會拒絕的狀態（沒登記、檔案被動過、task 設定不符）在**還沒停任何東西之前**就失敗。 |
| 合約 | launcher／排程合約必須是 V3：V2 launcher 在 preflight 就 `MAP_LAUNCHER_VERSION_MISMATCH`（什麼都沒停）。所以 **IN-3（換 V3 launcher）前不得執行 restart-group 的 restart／resume**（見 ITEMDB-GUARD-RUNBOOK）。 |
| 執行方式 | restart／resume 的 worker 必須以**絕對路徑**執行本根目錄的 `restart-group.ps1`（預設的脫離式 worker 就是；`-Foreground` 要寫成 `powershell -File <絕對路徑> ...`，不能在互動 shell 裡 `& .\restart-group.ps1` 或用相對路徑）。start-map 靠父程序命令列確認鎖的持有者，所以 preflight／resume 一開始就檢查自己的命令列，不符 `GROUP_SELF_COMMAND_LINE_NOT_ABSOLUTE_FILE`（什麼都還沒停）。 |
| 子程序的等待 | 子程序是獨立隱藏程序、輸出存檔（不用 `2>`：Windows PowerShell 5.1 在 `$ErrorActionPreference='Stop'` 下會把原生程序的 stderr 轉成例外）。等待有上限（preflight 60 秒；start-map＝`4 x ReadyTimeoutSeconds + 30` 秒）；逾時**不殺子程序**（半途的 map 啟動不能從外面砍），丟 `MAP_START_CHILD_TIMEOUT:pid=<n>`，receipt 的 `error` 帶 pid，之後照「非 PASS」流程先看程序與 port。 |
| 已知取捨 | ①鎖持有者的證明是「鎖現在被持有」＋「父程序是本根目錄 restart-group.ps1 的 PowerShell」，沒有證明持有者就是那個父程序（鎖檔沒有寫 owner）：這是信任邊界，不是密碼學證明；能同時持有鎖並偽造父程序命令列的人本來就是管理員。②map 的查找改走 restart-map，**不再是 exe 全路徑限定**（`Name='map-server.exe'`），而且只接受受保護的槽（ISOLATED／DEV 需 opt-in policy）：同機另有別的 runtime 的 map-server.exe 在跑時，preflight／start-map 會 `MAP_IDENTITY_MISMATCH`／`MAP_ALREADY_RUNNING`／`DUPLICATE_MAP_PROCESS`。正式機只有一個 map，不受影響；整合預演要用隔離 runtime 跑 restart-group 時要先給該槽 policy。 |
| 錯誤碼 | 子程序的錯誤碼原樣成為 receipt 的 `error`（例如 `MAP_ITEMDB_LOAD_ERRORS`、`MAP_START_TIMEOUT`、`MAP_READY_TIMEOUT`、`ITEMDB_NOT_REGISTERED`）；讀不到才是 `MAP_START_CHILD_FAILED:exit=<n>`／`MAP_START_CHILD_RESULT_UNREADABLE`／`MAP_START_CHILD_NOT_READY`。子程序 receipt 路徑記在 group receipt 的 `map_start_receipt`，票號在 `map_start_ticket_id`。 |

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
