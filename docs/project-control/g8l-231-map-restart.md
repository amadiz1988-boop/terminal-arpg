# G8L-231 map 換 exe 重啟工具

不確定事項：真實 Administrator／S4U session 0 console 投遞、正式排程延遲、Native 載入及正式停機秒數均為 NOT_RUN／NOT_MEASURED。本批只交付來源及 mock 證據。

本工具配合 [單項部署 v2](single-item-deploy-v2.md)，相依檔為 restart-map.ps1、restart-map.lib.ps1、map-launcher.ps1、map-console.lib.ps1、graceful-console-signal.ps1。正式採用、實機測量與重啟另需授權。本 run 沒有執行任何服務操作。

## 操作契約

- canonical task 保持既有 principal、IgnoreNew 及唯一指向 map-launcher.ps1 的 PowerShell action。preflight 接受 Administrator／S4U 及既有 ServiceAccount，核對非空 UserId、無密碼非互動 LogonType 與內嵌 MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2；互動／Password、缺失 principal 與舊 supervisor launcher 在停止前被拒絕。帳號名稱或 SID 保留原值，SYSTEM 非必要。
- launcher 一次擁有一個 map，子程序退出後 launcher 退出，restart 等 task Ready 才啟動。這是 G8L-231 卡片明載的替代方案；launcher 迴圈與 stop-file 未採用，刻意停機沿用單一子程序退出。map 以 CREATE_NEW_CONSOLE 建立獨立隱藏 console，繼承 PA 環境，stdout／stderr 保留在本次唯一新 log。寫 state 前重讀最新 state，保留啟動期間更新的 login／char 及其他欄位。
- restart 持有 lifecycle.lock，核對唯一 canonical 路徑、舊 PID、session 0、CreationDate 與 5122 擁有者。候選 SHA256 在原檔、停機前 staged copy，以及 Replace 前各核對一次。
- 停止前，一次性 GUID helper 排程沿用 canonical task 當下完整 principal（UserId、LogonType、RunLevel），以 NonInteractive／Hidden 執行 ProbeOnly，實際 AttachConsole 與 GetConsoleProcessList 驗證該主機當下權限及 console 隔離。只註冊新 helper，canonical task 不重新註冊或修改；不建新 principal、不提供 User／Password。S4U 無儲存密碼與網路認證，所有 helper 路徑與檔案均使用本機磁碟。此 probe 不發送信號，拒絕在停機前完成。這個 runtime gate 尚未在實機執行，mock 成功不代表實機成功。
- helper 每次附加後只接受 console 成員為目標 map 與 helper 自身；含 launcher、login、char 或任何額外成員時回報 GRACEFUL_SIGNAL_CONSOLE_SHARED，並保持零投遞。再次核對 PID 世代與絕對 deadline 後才送 Ctrl+C。
- helper 成功及失敗皆發布原子 receipt；主程式也輪詢 LastTaskResult，非 scheduler 正常狀態碼即早期失敗。絕對 deadline 阻止超時後才完成編譯的 helper 遲送信號。復原先等待本次 helper 任務終止，保持零強殺。
- 舊 PID 退出、5122 釋放、canonical task Ready 與零 map 再核對成立後，File.Replace 使用唯一 .bak 備份路徑保存舊 exe。備份路徑及舊 SHA256 保存在 receipt；成功後保留本次備份，並把 `map-server.exe.<guid>.bak` 修剪到只剩最新 2 份（依備份時間，失敗的重啟不修剪，receipt 記 `bak_removed`）。
- 新 PID／世代、唯一新 log、char 登入成功、ready 字樣、5122 owner，以及同一 map PID 當下連向本機 char 的 Established TCP 連線全部成立才回報 ready:true。char_connected 里程碑也需要成功登入字樣與當下連線。char 埠預設6122，launcher沿用stack.config的CharacterPort；遠端位址限127.0.0.1、::1或::ffff:127.0.0.1。每個階段獨立計時及期限；超時或例外進入自動復原。整體目標超過 30 秒但各階段成功時，回報 ready:true、budget_exceeded:true。
- 復原在停止前失敗且舊 PID 仍存活時，先等其已發起的優雅退出；若仍存活，保留舊版並記 OLD_PROCESS_RETAINED。舊 PID 已退出時，重新等待 vacancy／Ready，再使用原 exe 啟動。
- 新版啟動或 ready 失敗時，只對本次啟動時間之後、canonical 路徑、session 0、核對世代的單一 map 發送同樣受隔離檢查的優雅停止。退出後驗證 .bak SHA，還原舊版，保留 .bak 與 .failed 候選，再經 canonical task 啟動並驗證舊版 ready。成功記 OLD_VERSION_READY；原始操作仍拋出原始錯誤，另以 recovery_ready 表示復原健康。
- 遇身分不符、共享 console、程序不優雅退出、未知 listener 或 task 未 Ready，復原停止於明確 recovery_error，保存可回復的 bytes。每個復原階段也有期限。工具不使用 Stop-Process、Stop-ScheduledTask 或強制終止。
- 同步 Windows／檔案 API 的返回時間尚無實機證據；阶段期限在輪詢及呼叫返回時檢查，並非任意 OS 阻塞的強制中斷保證。來源與 mock 不建立正式停機小於 30 秒的保證。

## 可選 conf 成組換檔（G8L-211）

`-CandidateConfManifest <json>` 可與 exe 候選共用，亦可只換 conf。不給此參數時不讀取、stage 或修改 conf，不新增 conf receipt 欄位；原 exe-only 流程不變。新增部署相依檔 `restart-map-conf.lib.ps1`，與入口放在同一目錄。

manifest 格式（下列 SHA 為佔位，不可用於部署）：

~~~json
{
  "files": [
    {
      "target": ".local/ro-stack/rathena/conf/persistent_agent_commands.json",
      "staged": "persistent_agent_commands.json",
      "sha256": "<64 hex SHA256>"
    }
  ]
}
~~~

- `target` 相對於 `ProductionRoot`，只接受實際 map working directory 的 `.local/ro-stack/rathena/conf/` 下既有檔案。`staged` 相對於 manifest 所在目錄；來源可在 production 外的候選資料夾，不可用絕對路徑或 `..` 指到任意位置。兩種欄位均拒絕 dot segments、空段、磁碟／UNC／root-relative／ADS、尾端點或空白及 Windows device 名；正反斜線與大小寫均支援。重複 target（含大小寫別名）被拒絕。
- manifest、來源、目標及其全部祖先均拒絕 symlink／junction／其他 reparse point；pending／backup／restore 路徑也檢查。conf 只計算 SHA256、複製或原子換檔，不解析或印出內容。操作目錄仍須由可信任的部署者控制；這不是針對具相同寫入權限者的跨 API 目錄替換競態沙箱。
- preflight 先驗候選 SHA，複製至 target 同目錄唯一 `.pending` 再驗 SHA，記下舊 SHA。`-Action preflight` 使用同樣 conf stage 檢查，但不停止／啟動 map，返回後清除 pending；此新增選項的 preflight 不是零寫入檢查。不帶選項的唯讀 preflight 保持原樣。
- restart 在停止前完成 stage；`replace` 階段沿用 `Wait-MapVacant`，舊 map 退出、5122 釋放、task Ready 後才換 exe 及逐檔 `[IO.File]::Replace`。每檔留唯一 `.bak`；第二檔失敗時，在拋錯進既有 recovery 前先反序還原已換 conf。沒有另開熱換路徑或第二個停機區間。
- start／ready 失敗仍走既有 graceful-stop → recovery vacancy → restore → old start。conf restore 嘗試所有已換檔，即使一檔失敗也嘗試其他檔及 exe；全部 conf（含未換及已回退檔）與 exe 舊 hash 相符才允許 recovery start，否則 `recovery=FAILED` 並保留備份，不啟動混合組。`.bak` 不消耗，回退後保留 `.failed`；conf 備份不跟 exe 的 newest-2 自動修剪，以免破壞整組證據。
- owned pending 清除 ReadOnly 位元，不改候選來源屬性；回退重用已在 preflight 成功建立的 staging 路徑，避免回退才需要更長檔名。每次回退複製前及嘗試結束均安全清理自己的暫存檔，使前次清理被鎖阻擋、其後釋鎖時仍可重試；清理一檔失敗仍嘗試其餘 conf 與 exe pending，最後以 cleanup_error 回報，不把無法清理偽裝成功。
- receipt 僅在提供此參數時新增 `conf_files` 陣列，每檔有 `target_path`、`old_sha256`、`new_sha256`、`backup_path`、`staged_path`、`replaced`、`restored`，以及回退時的 `restore_pending`／`failed_candidate_path`。完成 staging 後、停止前先發布整組計畫（含 exe backup 路徑），finally 再更新；使用同目錄暫存、Flush(true) 及原子換檔，避免更新途中破壞先前 receipt。未帶參數的 receipt 寫法與流程不變。原始失敗仍以非零結束，不能把 `OLD_VERSION_READY` 當成候選部署成功。
- Windows ReplaceFile 的 1177（ERROR_UNABLE_TO_MOVE_REPLACEMENT_2）可能已把 target 改名為 backup，尚未搬入 staged。回退除 `replaced` 旗標外也檢查 backup；核對舊 SHA 後，target 缺失則以已驗 hash 的自有 pending Move 回原位，target 存在則 Replace，保留 backup。inline 回退也失敗時，`error` 與 `phases.replace.error` 同時保留原始原因及 `INLINE_RESTORE_FAILED` 原因。

### 硬殺／斷電後的人工收斂（不自動恢復）

多檔不是跨檔原子交易。PowerShell 被硬殺、Ctrl+C 或斷電可能留下新 exe／混合 conf；沒有常駐修復或開機自動收斂。下列步驟必須由另獲正式操作授權的部署者執行，本包未實際操作：

1. 先防止 canonical task／開機觸發器自動啟動，依 runtime-guard 盤點。若 map 已啟動，走既有核對身分的優雅停止；等 PID 全退、5122 釋放、task Ready，持有 lifecycle.lock 後才換任何 bytes。停不下來或身分不符就停止，不能強殺。
2. 從本次 `.local/ro-stack/logs/<EvidenceName>-<GUID>.json` 取得計畫，依任務／時間／target 清單確認是本次操作。只解析 receipt，不讀 conf 內容。exe 使用 `native_path`、`old_sha256`、`backup_path`；逐個 conf 使用 `conf_files[].target_path`、`old_sha256`、`backup_path`。硬殺前的旗標可能尚未更新，**以磁碟存在性和 hash 為準，不能用 .bak mtime 猜世代**。
3. 在相同路徑／reparse 守門下逐檔核 hash：target 已等於 old SHA 就保留（即使 backup 尚未建立）；否則 backup 必須存在且等於 old SHA。任何 backup 缺失、hash 不符、receipt 遺失／無法解析，均停下交中控，不猜其他備份、不啟動混合組。conf-only 沒有 exe backup 時，exe 必須仍等於 receipt 的 old SHA。
4. 對需要還原的檔，把 receipt 指定的 backup 複製到同目錄唯一 `.manual.pending`，只清除這個副本的 ReadOnly 位元，驗副本 SHA 等於 old SHA。target 存在時用 `[IO.File]::Replace(pending,target,唯一.failed)`；1177 留下 target 缺失時用 `[IO.File]::Move(pending,target)`。保留原 backup，不直接消耗它。每檔動作後再核 old SHA；失敗就保持停機，保留證據。
5. **整組 conf 和 exe 全部再次符合各自 old SHA** 才清理本次自有 pending，依既有 canonical task 啟動／ready 契約核對新 PID、路徑、世代、5122、char 連線及 item total；保存人工操作 log 與原 receipt，再恢復原觸發器設定。map 已停時不能直接重跑 restart-map（入口要求舊 map 存活）。

receipt 的先行發布減少計畫只存在記憶體的風險，但不是硬體斷電持久性或跨檔原子性的保證；儲存裝置損壞仍按第 3 步停報。Windows 檔案狀態依據：[ReplaceFileW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)。

原廠對照：rAthena `athena-start:88–104` 的 restart 是 stop → 等 PID 全退 → start；換 bytes 必須放在同一停止空檔，本包不做熱換。親查唯讀 Native 快照 `588ac1b44ba5fe6d688c4111377c33b260c27e82`，腳本 blob `346fefdb797abad98aae60077f897cd60bf32f99`；此腳本沒有候選 hash／多檔交易或自動回退，Windows canonical task、安全條件及 conf 群組交易沿用本專案官方入口補齊。部署班已證明 commands 在 char 自動重連 ready 可重讀，另三檔為 lazy static，不能在舊 map 存活時預先覆寫。

新增離線入口：`node --max-old-space-size=512 --test --test-timeout=60000 scripts/test-restart-map-conf.mjs`。fixture 真正執行 restart、hash／Copy／Replace／receipt；只替換 OS 程序／排程／TCP 邊界，真實鎖檔注入第二檔失敗。變異僅在記憶體 ScriptBlock 中移除行為，須命中行為斷言；未做正式機部署、重啟或停機時間量測。

## 命令及 receipt

唯讀檢查不建排程，也不發送 probe：

~~~powershell
powershell -NoProfile -File ops/ro-stack/restart-map.ps1 -Action preflight
~~~

另獲正式採用及重啟授權，五個相依來源檔已採用後：

~~~powershell
powershell -NoProfile -File ops/ro-stack/restart-map.ps1 -Action restart -CandidatePath '<本項候選map-server.exe>' -CandidateSha256 '<SHA256>'
~~~

ReadyTimeoutSeconds 預設 30，上限 30，套用於各主流程與復原階段。調低供負向 mock 使用。ProductionRoot 供 fixture 路徑使用。不帶候選時只重啟目前 exe。

receipt 置於 .local/ro-stack/logs/<EvidenceName>-<GUID>.json，成功與失敗皆包含 phases 各階段 UTC 起訖、期限、狀態及 elapsed_seconds；milestones 包含 signal_sent、old_exit、port_released、task_ready、replaced、new_started、listener_up、char_connected。失敗點以後未發生的里程碑保持缺值。elapsed_seconds 是停止請求至收尾，offline_seconds 以觀測到的 old_exit 至新版／復原版 ready 計算；尚未 ready 時 offline_interval_complete=false，數值為觀測下界。

old_exit 是 polling 觀測時間，精度受 100ms 輪詢及 OS 呼叫時間影響，不能當成精準 listener 下線時刻。正式停機仍為 NOT_MEASURED。清理失敗會將 ready 改為 false 並另寫 cleanup_error，與 Low 4 既有行為一致。

## mock 驗證

~~~powershell
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ops/ro-stack/tests/test-restart-map.ps1
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ops/ro-stack/tests/test-map-console-mock.ps1
npx vitest run tests/mapRestart.test.ts
~~~

fixture 只有 GUID Temp 下的假 exe、state、log；程序、排程、network、console API 全部 mock。真實 launcher C# interop只編譯，不呼叫 Start。測試不建 OS 任務、不開 socket、不啟遊戲或碰 DB，finally 清理本次 fixture。

測試涵蓋 Administrator／S4U 實際入口與復原、helper 原 principal／RunLevel 與隱藏視窗、零密碼及 canonical task 零修改、既有 ServiceAccount 相容，以及原有 readiness／PID／log／IgnoreNew 回歸、候選備份、啟動失敗及 ready 超時的自動復原、Replace 鎖定、換檔前 SHA tamper、helper 非零早報、console probe 拒絕、逐階段逾時、總目標超時但健康、launcher 啟動期間並發 state 更新，以及 shared console／過期 helper 零投遞。另以成功字樣仍在但char已斷線、錯誤連線owner／state／埠／位址、IPv6 loopback與設定埠驗證當下連線；同時執行真實restart及launcher入口的mock負向案例，確認零MAP_READY及零強殺。

## main 盤點與部署待驗

成功readiness fixture使用1秒期限，涵蓋新增連線probe的初次PowerShell執行成本；斷線等負向案例維持60ms，正式30秒設定維持原值。測試不將fixture執行速度當成正式停機證據。

#97 已完成無強殺、IgnoreNew等Ready後Start、候選備份及復原；#108保留Administrator／S4U principal。本次補當下char連線，維持既有替代方案。2026-10-15 08:04 Linear留言所載15.4秒為未換exe的歷史重啟，未覆蓋換exe驗收。

待正式部署授權後，由專案管家執行換exe，保存舊PID退出至新map登入char的offline_seconds、完整milestones及receipt，核對新exe SHA、新PID／世代／連線、IgnoreNew等Ready順序與整體30秒目標。實機換exe停機秒數本run為NOT_MEASURED，未操作正式程序、排程、埠或DB。

連線查詢語義：[Microsoft Get-NetTCPConnection](https://learn.microsoft.com/en-us/powershell/module/nettcpip/get-nettcpconnection?view=windowsserver2025-ps)，以State、OwningProcess與RemotePort取目前TCP連線；fixture只證明判定邏輯，實機查詢延遲與停機需另驗。

## G8L-231 重啟探測效能修正

交接實測停止指令至 ready 30.7056101 秒、舊 PID 結束至 launcher MAP_READY
32.715064 秒；receipt 的 offline_seconds 27.9805668 秒使用另一段區間。
來源：`E:/codex-task-data/g231-live-accept-run/acceptance-summary.json`、
`restart-receipt.json`、`tcp-timeline.jsonl` 與 `deploy-restart.log`。

預設路徑以 `map-tcp-table.cs` 的 `GetExtendedTcpTable` 取代 NetTCPIP CIM provider。
每輪只取一次 IPv4／IPv6 PID TCP 快照，同時檢查 listener 與當下 Established；
保留 log、PID、路徑、世代、deadline、IgnoreNew 與 graceful-stop 檢查。
API 讀取或編譯失敗直接拋錯，空缺不得視為埠已釋放；不使用固定 sleep 延後 ready。
restart preflight 與 launcher 建立子程序前載入 helper，冷編譯仍計入 launcher 啟動成本。

本機證據 `E:/codex-task-data/g231-perf-run/`：

| 驗證 | 結果 |
| --- | --- |
| restart mock | 71 項 PASS；5 次 stop-request→ready 0.444 至 0.476 秒，全部 OS 邊界均為 mock |
| TCP fixture | IPv4、IPv6、雙模式 socket 與 PID／port 核對 PASS |
| 已連線 ready A/B，3 次中位數 | c51ba1cc 1961.193 ms；候選 12.3071 ms |
| 冷編譯及首次 TCP 快照 | 2580.1248 ms，與已連線探測分列 |
| 正式換 exe、停止指令至 ready、舊 PID 結束至 MAP_READY | 本批 NOT_MEASURED，待合併後單次正式驗收 |

部署相依組合為 `restart-map.ps1`、`restart-map.lib.ps1`、`map-launcher.ps1`、
`map-tcp-table.cs` 四檔；C# 來源由 PowerShell Add-Type 編譯，沒有修改 rAthena Native。
合併後遵循 `single-item-deploy-v2.md`，Native 驗收建置使用 production base
`7fa090c9` 加已接受增量並排 `E:/codex-task-data/native-build.lock`。
僅記錄超過 30 秒的效能失敗，服務起不來才恢復。

API 與資料配置來源：[GetExtendedTcpTable](https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getextendedtcptable)、
[IPv4 PID row](https://learn.microsoft.com/en-us/windows/win32/api/tcpmib/ns-tcpmib-mib_tcprow_owner_pid)、
[IPv6 PID row](https://learn.microsoft.com/en-us/windows/win32/api/tcpmib/ns-tcpmib-mib_tcp6row_owner_pid)。

## REPORT.md 逐項處置

| 項目 | 處置 | 證據與界線 |
| --- | --- | --- |
| H1 失敗回換 | FIX_MINIMAL | 唯一 .bak、自動復原與原版 ready mock；復原失敗如實記錄 |
| H2 console 廣播 | FIX_MINIMAL | 獨立 console、嚴格成員核對及零投遞 mock |
| H3 計時／逾時 | FIX_MINIMAL | 逐階段 deadline、UTC 里程碑、成功與失敗時間、復原；正式秒數 NOT_MEASURED |
| M1 helper 早報 | FIX_MINIMAL | 失敗 receipt 與 LastTaskResult；非零 exit mock |
| M2 launcher 版本 | FIX_MINIMAL | 內嵌 contract 核對，舊版停止前拒絕 |
| M3 state 並發 | FIX_MINIMAL | publication 前重讀，並发更新 mock |
| M4 既有排程身分投遞驗證 | FIX_MINIMAL | 停止前 runtime AttachConsole probe；Administrator／S4U mock，實機驗證 NOT_RUN |
| M5 最後 SHA | FIX_MINIMAL | Replace 前 staged SHA 再驗與 tamper mock |
| L1 Attach TOCTOU | NO_FIX | 使用者指定保留；兩次核對間仍有微小窗口 |
| L2 config 缺值移除 env | NO_FIX | 使用者指定保留 |
| L3 launcher Ctrl+C telemetry 缺漏 | NO_FIX | 使用者指定保留；新版獨立 console 降低此觸發 |
| L4 cleanup 改 ready=false | NO_FIX | 使用者指定保留，已記操作界線 |

Windows 語義來源：[GenerateConsoleCtrlEvent](https://learn.microsoft.com/en-us/windows/console/generateconsolectrlevent)、[GetConsoleProcessList](https://learn.microsoft.com/en-us/windows/console/getconsoleprocesslist)、[Process Creation Flags](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags)。文件只能支持 API 語義，實機投遞與停機須以後續授權證據確認。
S4U 與排程 principal 來源：[TASK_LOGON_TYPE](https://learn.microsoft.com/en-us/windows/win32/api/taskschd/ne-taskschd-task_logon_type)、[Register-ScheduledTask](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/register-scheduledtask)。
