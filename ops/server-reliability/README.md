# 鬼島伺服器可靠性套件 V1

狀態：隔離設計套件。本目錄的檔案尚未安裝。

2026-10-01 續作：[正式導入準備方案](../../docs/project-control/g8l31-observability-adoption-plan.md)、[trigger/bundle/G8L-97/G8L-96 契約](incident-trigger-contract.md)、[隔離還原規格](restore-test-spec.json)。新版方案取代舊模板中過時的 ProcDump 與 prune 順序建議；Production activation 仍未授權。source/simulation 回歸 104/104 PASS，正式 restore NOT_RUN。

```text
PACKAGE_ID = CI824-SERVER-RELIABILITY-V1
SCOPE = PREVENTIVE_READINESS
HISTORICAL_ROOT_CAUSE = UNKNOWN
PRODUCTION_TOUCHED = NO
WINDOWS_SERVICE_CHANGED = NO
REGISTRY_CHANGED = NO
PROCESS_RESTARTED = NO
PHASE = 2A
PHASE2B_INSTALL = NOT_AUTHORIZED
GIT_CHECKPOINT = PHASE2A_EXACT_FILES
SCHEDULED_RESTART = DISABLED
```

下一次故障開始後，這套設計要留下十二項證據：哪個服務停止、停止時間、exit code、exception、stdout、stderr、Windows Event、crash dump、binary identity、有界自動重啟、重啟後健康檢查、重啟失敗告警。重啟與 crash 歷史要保留。資料庫與關鍵設定要定期備份。Admin Web 只讀這些狀態。

## 閱讀順序

1. [architecture.md](architecture.md)
2. [port-reconciliation.md](port-reconciliation.md)
3. [phase2b-install-manifest.md](phase2b-install-manifest.md)
4. [tool-version-lock.md](tool-version-lock.md)
5. [installation-plan.md](installation-plan.md)
6. [windows-service-plan.md](windows-service-plan.md)
7. [crash-capture-plan.md](crash-capture-plan.md)
8. [logging-plan.md](logging-plan.md)
9. [monitoring-plan.md](monitoring-plan.md)
10. [alerting-plan.md](alerting-plan.md)
11. [auto-recovery-policy.md](auto-recovery-policy.md)
12. [restart-storm-guard.md](restart-storm-guard.md)
13. [backup-policy.md](backup-policy.md)
14. [admin-web-integration-contract.md](admin-web-integration-contract.md)
15. [runbook.md](runbook.md)

config 目錄是 Phase 2 模板。腳本在環境變數 GI_RELIABILITY_APPLY 等於 YES 之前會直接退出。

## 邊界

程序監督、指標庫、日誌平台、備份引擎都使用既有成熟工具。本套件只放短的安裝、設定、備份與健康檢查接合腳本。

Dashboard 生命週期維持 ops/ro-stack/dashboard-service.ps1。本套件不新增第二個 Dashboard 啟動器。

秘密只放環境變數或 Windows 認證存放區。本目錄不放密碼、token、SMTP 認證、資料庫 dump、crash dump 或工具二進位檔。
