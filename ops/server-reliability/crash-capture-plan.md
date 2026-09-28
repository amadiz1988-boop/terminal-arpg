# Crash capture

PHASE1_APPLY = NO。REGISTRY_CHANGED = NO。

## 當機

使用 Windows Error Reporting LocalDumps。設定文字在 config/wer/localdumps-proposal.txt。那個檔案不是 .reg，本輪不匯入。

提案只建立三個程序自己的機碼：

```text
HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\login-server.exe
HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\char-server.exe
HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\map-server.exe
```

每個機碼：

| 值 | 提案 |
| --- | --- |
| DumpType | 2，REG_DWORD，Full dump |
| DumpCount | 3，REG_DWORD |
| DumpFolder | 各程序獨立目錄 |

不寫 LocalDumps 根機碼，避免改到其他程式的全域 dump 設定。

Microsoft Learn 記載 DumpType 0 是 Custom dump，1 是 Mini dump，2 是 Full dump。DumpFolder 必須讓 crash 當下的服務帳號可以寫入。Phase 2 寫入登錄檔前要先建立目錄並設定 ACL。

DumpCount 3 會覆蓋最舊的 dump。這是磁碟上限，不是無限保存。

WER 收集的是未處理例外造成的使用者模式 crash。它不代替 stdout、stderr、exit code 0 的正常停止，也不代替 hang。

## Hang

ProcDump 只寫在 runbook，供人工判斷程序無回應時使用。

本輪在有限路徑沒有找到 procdump64.exe。Phase 2 要從 Microsoft Sysinternals 取得官方 procdump64.exe，記錄檔案版本與 SHA256，放到 bin 目錄，不進 Git。

不使用 procdump -t 常駐。常駐 dump 工具會變成第二個監督程序。

runbook 的人工命令只在當次事故授權下執行。命令必須指定 PID，避免同名程序抓錯。完整命令見 runbook.md。

## 不使用 lodctr

windows_exporter v0.31.8 process collector 文件記載，Windows Server 2022 的 Process counter set 預設停用，文件列出的啟用命令是 lodctr。lodctr 會改系統計數器設定。Phase 2 若 process 指標是空的，狀態記為 PROCESS_COUNTERS = UNAVAILABLE，停止並請 Project Control 決定。本套件不授權執行 lodctr。

## Dump 與告警

新 dump 檔出現時，Admin Web 讀取檔名、大小、最後寫入時間。不把 dump 內容預設送進瀏覽器。

Alloy 不讀 dump 二進位檔。dump 目錄排除在 Loki 與 restic 的一般日誌路徑之外。restic 只在 Phase 2 另案決定後才收 dump，避免一次 full dump 灌滿 C:。
