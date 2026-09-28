# 日誌

PHASE1_APPLY = NO。

## 來源

| 來源 | 保存位置 | 收集者 |
| --- | --- | --- |
| 遊戲程序 stdout | WinSW .out.log | Alloy loki.source.file |
| 遊戲程序 stderr | WinSW .err.log | Alloy loki.source.file |
| WinSW wrapper log | 同目錄 .wrapper.log | Alloy loki.source.file |
| Application Event Log | Windows Event Log | Alloy loki.source.windowsevent |
| System 裡的 Service Control Manager | Windows Event Log | Alloy，XPath 限縮 Provider |
| Dashboard | 既有 dashboard-service.ps1 日誌 | 本輪不改收集方式 |

Alloy 模板是 config/alloy/config.alloy。Phase 2 要用該版 alloy 的設定檢查通過後才啟動。元件名稱若與 v1.20.0 實際文件不同，以官方文件更正模板，不另寫收集器。

## 輪轉與保留

WinSW 本地輪轉：10240 KB 乘 keepFiles 8，每個服務的 stdout 與 stderr 各自計算。wrapper log 的輪轉行為以 v2.12.0 實際檔案為準，Phase 2 第一次啟動後核對。

Loki 本地保留提案是 168 小時。這是 PHASE2_TUNABLE，不是已測量的容量標準。C: 可用空間在設計日讀到 285.67 GB。Phase 2 要先用一天的實際日誌量估算 168 小時磁碟，再決定保留時間。

## 不得進入日誌的內容

- 資料庫密碼、inter-server 密碼、玩家密碼
- SMTP、Telegram、Discord token
- restic 密碼
- Windows 服務帳號密碼

windows_exporter 關閉 process cmdline 標籤，避免命令列進到 Prometheus。

Alloy 的靜態標籤只含 job、service、host。不把 conf 檔內容送進 Loki。

## exit code 與 exception

WinSW 文件與既有 issue 顯示，子程序結束時 wrapper log 會留下 finished with 與 exit code。v2.12.0 的精確字串標成 PHASE2_CONFIRM。Phase 2 在非生產演練或第一次授權啟動的 wrapper.log 鎖定字串後，才把 Loki 告警改成那個字串。

exception 文字以 stderr 與 Application Event Log 為準。WER full dump 保留當下記憶體。三份證據用服務名與 UTC 時間對在一起，不另做一套事故資料庫。

## 歷史日誌

本套件不讀取舊 Windows Event Log、舊 crash 目錄或舊程序歷史來回答過去為什麼停止。新的收集從 Phase 2 啟動之後開始。
