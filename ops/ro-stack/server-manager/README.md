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

## 無介面指令

```powershell
RoServerManager.ps1 -Headless -Action Status [-Json]
RoServerManager.ps1 -Headless -Action Health
RoServerManager.ps1 -Headless -Action Monitoring
RoServerManager.ps1 -Headless -Action StartAll -DryRun
```
