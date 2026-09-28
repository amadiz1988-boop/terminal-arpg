# Runbook

PHASE1_APPLY = NO。下列步驟在 Phase 2B 授權後才可執行。本 runbook 不追過去一次停止的原因。生效埠是 login 6901、char 6122、map 5122、MariaDB 3307、Dashboard 8788。

## 每天

1. 看 Admin「伺服器可靠性」或本機 Grafana。
2. 確認 BackupStale 沒有觸發。
3. 確認 OFFSITE_BACKUP_TARGET。缺口仍在時，只記錄，不把它當成當日故障。

## 告警：某一遊戲服務不健康

1. 記錄告警時間與服務名。
2. 看 SCM 狀態、probe_success、process 是否存在、最後啟動時間。
3. 從 Loki 讀該服務的 wrapper log、stdout、stderr。確認 exit code 字串。字串尚未 PHASE2_CONFIRM 時，原樣保存該列。
4. 讀 Application 與 Service Control Manager Event，時間範圍是告警前後 10 分鐘。
5. 看 dump 目錄有沒有新檔。有則記錄檔名、大小、時間。不在例行步驟開啟 dump。
6. 讀 identity 最新一列，確認 exe 路徑與 SHA256。
7. 執行 single-runtime-precheck.ps1 -Mode PostStart。數量不是 1 就停止人工啟動。

## exit code 0

WinSW 不會重啟。視為有意或乾淨停止。先確認是不是人為 SCM 停止。無人為紀錄時，保持停止並 page。不把 exit 0 改成自動拉起。

## 非零 exit 且尚未用盡兩次 restart

等待 WinSW 的 10 秒或 20 秒動作。60 秒健康檢查通過則結案為自動恢復，並保留該次日誌。不通過則進入下一動作。不手動插隊重啟。

## 第三次失敗或 RestartStorm

1. 確認服務保持停止。
2. 收齊上一節的六項證據。
3. 原因可以維持 UNKNOWN。
4. 同日不連續人工啟動超過一次。
5. 人工啟動前跑 PreStart。埠被其他程序占用時，不結束那個程序，改回報 PORT_OWNED_BY_OTHER。

## Hang

只在當次授權、程序仍在、且 TCP 探針持續失敗時使用。ProcDump 路徑未定位前，不執行。

Phase 2 放好官方 procdump64.exe 之後，命令形式是：

```text
procdump64.exe -ma -accepteula PID C:\ProgramData\GhostIsland\reliability\dumps\SERVICE\hang.dmp
```

PID 必須來自單例檢查的那一個程序。命令不使用 -t。

## 備份失敗

1. 讀備份腳本的當次紀錄，不印出密碼。
2. 確認 C: 可用空間。
3. 修正後只重跑備份。不重啟遊戲服務。
4. restic check 失敗時，停止 forget 的後續刪除直到 repository 狀態被確認。腳本把 check 放在 forget 之後。check 失敗的那一次要在紀錄標成 RETENTION_APPLIED_CHECK_FAILED，下一次成功前不再 forget。

## 還原

1. 確認目標目錄不是 production data directory。
2. restic restore 到獨立目錄。
3. 用 mariadb 用戶端做讀取驗證。
4. 覆蓋 production 資料庫屬於另一個不可逆決定，本 runbook 不授權。

## 本輪禁止

- 安裝服務
- 寫入登錄檔
- 啟動或停止 login、char、map、MariaDB、Dashboard
- 讀取或推進 KRM transaction
- 建立 Git commit
