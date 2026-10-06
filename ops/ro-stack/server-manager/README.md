# 鬼島傳說｜Server Control Center

Windows 伺服器管理工具（RO Server Manager V1）。所有啟停都交給既有的正式腳本：
`ro-stack.ps1`（MariaDB、login、char、map）、`dashboard-service.ps1`（Dashboard）與
Windows 服務 `GhostIslandROMariaDB`。

## 第一次安裝

用系統管理員 PowerShell 執行一次：

```powershell
powershell -ExecutionPolicy Bypass -File ops\ro-stack\server-manager\Install-RoServerManager.ps1 -Action InstallShortcut
```

桌面會出現「鬼島 Server Control Center」。

## 電腦重開後

1. 雙擊桌面的「鬼島 Server Control Center」，Windows 詢問權限時按「是」。
2. 在「A. 總覽」看狀態。
3. 切到「B. 控制」，按「全部啟動」。
4. 等全部變綠。
5. 按「開啟遊戲網頁」。

## 看到這些字時不要亂按

| 畫面 | 意思 | 怎麼做 |
|---|---|---|
| DEPLOYMENT ACTIVE | 正式部署交易進行中 | 啟停已鎖住，等部署負責人完成 |
| RECOVERY REQUIRED | 部署交易沒結束，伺服器又沒完整運作 | 交給部署負責人處理，不要自行啟停 |
| DUPLICATE RUNTIME | 同一種伺服器跑了兩份 | 先人工確認是哪一份，工具不會自動關閉 |
| OpenKore Count 不是 0 | 有 OpenKore 程序 | 依專案規則處理，工具只警告 |

伺服器掛掉時工具只會警告，不會自動重啟（AUTO_RECOVERY = OFF）。

## 登入後自動啟動（預設關閉）

```powershell
... Install-RoServerManager.ps1 -Action EnableAutoStart    # 開啟
... Install-RoServerManager.ps1 -Action DisableAutoStart   # 關閉
```

自動啟動執行同一個「全部啟動」，部署交易進行中時會被擋下並記錄在
`%LOCALAPPDATA%\GhostIslandRoServerManager\manager.log`。

## 監控

目前監控來源是 Basic Windows（程序、port、本機 HTTP）。G8L-31 部署後，「C. 監控」改由
G8L-31 / Prometheus 提供數據，控制按鈕不變。

## 部署監控（E 分頁）

「E. 部署監控」唯讀顯示目前部署交易、各階段、最後成功產品、部署 runner、阻擋與錯誤，以及證據檔的 hash。
資料來自 G104 的 `ops/ro-stack/dashboard/deployment-status-read-model.mjs`（來源 commit `2ed51e7b`，內容未修改），
由 `deployment-monitor.mjs` 在背景以隱藏的 node 讀取，只在此分頁開啟時每 15 秒更新一次。

- 畫面只呈現證據，不啟停、不改租約、journal 或 fence，也不判定部署成功。
- 讀不到或證據不一致時顯示 UNKNOWN。
- runner 顯示 RUNNING 只代表 15 秒內有心跳；runner 結束（exit 0）不等於產品成功。
- 關閉視窗不會停止部署 runner。

### 各任務進度

E 分頁的部署交易與六個階段各有進度條。交易百分比等於已核實完成的階段數除以六，
向下取整；例如准入與封存有完成證據時顯示 33%。這是等權階段完成比例，不是耗時或
檔案傳輸量預估。個別階段的 0% 表示尚無完成證據；100% 只表示該階段完成證據已核實。
交易顯示 100% 另需同交易的成功收據、FINALIZED、完整 terminal prefix，以及 lease/pending 已解除。
失敗與需復原的交易保留可確認比例及狀態。證據異常、分母不完整或觀察資料超過 30 秒時，
改顯示「無法估算」；即使背景讀取停滯，畫面也會清除過期百分比。

每個背景 runner 另列一條。現有心跳沒有提供步驟分母，執行中顯示「無法估算」與原因；
驗證過的 exit 0 顯示工作 100%，產品部署結果仍由交易欄呈現。失敗、中斷、未知不填猜測百分比。
未來若需要編譯、封存或測試工作內部的細粒度進度，需該 producer 提供可核實的完成數與總數；
本次只使用既有 read model，不改 runner、journal、bridge 或部署權限。

直接驗證：`powershell.exe -NoProfile -STA -File ops/ro-stack/tests/test-ro-server-manager-progress.ps1`。
測試使用隔離的資料及實際 WinForms 控制項，沒有啟動服務或讀取 Production。

## 備份（F 分頁，等待 G31 接線）

「F. 備份」分別列出資料庫 E／D／C 與伺服器 E／D 目的地，屬於 LOCAL 本機多磁碟。
畫面將最近成功備份、大小、完整性、資料庫交易一致性、錯誤與獨立目標的真實還原驗證分開呈現。
路徑仍待 PC 固化；沒有已驗證收據時顯示「未設定／未驗證」。複製或 hash 成功不代表還原成功。

G31 已回覆 `nativeBackup`、`databaseRestore`、`persistentJobStatus` 能力均為 false；
`ops/server-reliability/config/backup/backup-runner.mjs` 與 `backup-run-v1` 的呈現契約釘在
`dc939888e3c51a31654e4aeae1448995216b1852`，詳見同 SHA 的 `ops/server-reliability/backup-policy.md`。
現有收據僅屬 `FILE_FIXTURE_ONLY`。短 dry-run 為單一前景程序，沒有 poll／cancel／resume／daemon；
exit 0 只代表 dry-run 或 fixture 完整，關閉視窗不構成取消成功。實際執行准入前，三個手動動作維持停用。
指定 `-BackupRunId <exact-id>` 時，「重新讀取備份狀態」只讀五個固定目的地的 `<base>/<id>/manifest.json`，
每份上限 16 MiB，驗證 schema、型別、批次 ID 與目標 root；缺檔為 NOT_RUN，格式或讀取失敗為 UNKNOWN／READ_ERROR。
未指定批次時顯示未設定，不掃描或自行挑選目錄。FILE_FIXTURE_ONLY 明示為檔案 fixture；HASH_VERIFIED 只呈現收據資料，
最近成功備份、交易一致性與真實還原仍顯示未驗證。GUI 沒有呼叫 runner 或啟用 dry-run 按鈕。
這個版本不執行備份或還原，也沒有排程、清理或資料搬遷。
`ConvertTo-RsmBackupView` 的 Records 是內部呈現測試輸入，與 G31 receipt JSON 契約分開；
其測試資料只能證明 renderer，不能作為 BACKUP_EXECUTED 或 RESTORE_VERIFIED 證據。

## 無介面指令

```powershell
RoServerManager.ps1 -Headless -Action Status [-Json]
RoServerManager.ps1 -Headless -Action Health
RoServerManager.ps1 -Headless -Action Monitoring
RoServerManager.ps1 -Headless -Action Deployment [-Json]
RoServerManager.ps1 -Headless -Action BackupStatus [-Json] [-BackupRunId <exact-id>]
RoServerManager.ps1 -Headless -Action StartAll -DryRun
```
