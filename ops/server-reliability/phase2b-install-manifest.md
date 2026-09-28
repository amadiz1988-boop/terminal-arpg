# Phase 2B install manifest

PHASE2B_INSTALL = NOT_AUTHORIZED。

本文件只列安裝與回滾。G8L-32 的 Native runtime recovery 到達 stable/reconciled 之前，不執行本清單。本輪不下載、不安裝、不註冊服務、不寫登錄檔、不建 repository、不啟用告警發送。

共通根目錄於 Phase 2B 才建立：`C:\ProgramData\GhostIsland\reliability\`。

二進位檔放 `bin\`。Git 不收二進位檔。每個下載先核對官方 SHA256，再記錄到 tool-version-lock.md。WinSW、Prometheus、Alloy、blackbox_exporter 的 LICENSE 檔在下載前讀取。

## 啟動順序

1. GhostIslandROMariaDB，既有服務，本清單不重裝。
2. GhostIslandWindowsExporter
3. GhostIslandLoki
4. GhostIslandPrometheus
5. GhostIslandBlackbox
6. GhostIslandAlloy
7. Grafana，官方安裝器服務
8. GhostIslandLogin
9. GhostIslandChar
10. GhostIslandMap

8 到 10 仍受 G8L-32 gate 約束。觀測服務可以在遊戲服務維持現有 launcher 的情況下先安裝。安裝觀測服務也屬於 Phase 2B，本輪不做。

## WinSW v2.12.0

| 欄位 | 值 |
| --- | --- |
| VERSION | v2.12.0，GitHub Latest |
| DOWNLOAD SOURCE | https://github.com/winsw/winsw/releases/tag/v2.12.0 的 Windows x64 exe |
| INSTALL PATH | bin\WinSW-x64.exe，再複製改名到每個服務目錄 |
| SERVICE NAME | 見各服務。XML 與 exe 同名 |
| PORT | 包裝對象自己的埠 |
| DATA PATH | 各服務 logpath |
| LOG PATH | logs\服務名 |
| RETENTION | roll-by-size，10240 KB，keepFiles 8 |
| DEPENDENCY | .NET，依所選官方 exe 的 release 說明 |
| START ORDER | 各服務段 |
| ROLLBACK | 在服務目錄執行 `uninstall`，保留 logs |
| UNINSTALL | `服務名.exe uninstall`，不刪資料目錄 |

v2.12.0 以 exe 檔名尋找同名 XML。不使用會忽略外部 XML 路徑的安裝寫法。

## WER LocalDumps

| 欄位 | 值 |
| --- | --- |
| VERSION | Windows 內建 |
| DOWNLOAD SOURCE | 無 |
| INSTALL PATH | 登錄檔提案 config/wer/localdumps-proposal.txt |
| SERVICE NAME | 無 |
| PORT | 無 |
| DATA PATH | dumps\login、dumps\char、dumps\map |
| LOG PATH | 無。dump 不進 Loki |
| RETENTION | DumpCount 3，DumpType 2 |
| DEPENDENCY | 服務帳號對 dump 目錄可寫 |
| START ORDER | 遊戲 WinSW 註冊之前 |
| ROLLBACK | 刪除三個程序子機碼。不改 LocalDumps 根機碼 |
| UNINSTALL | 刪除這三個子機碼與提案目錄 |

## windows_exporter v0.31.8

| 欄位 | 值 |
| --- | --- |
| VERSION | v0.31.8 |
| DOWNLOAD SOURCE | https://github.com/prometheus-community/windows_exporter/releases/tag/v0.31.8 |
| INSTALL PATH | bin\windows_exporter.exe 或官方 MSI |
| SERVICE NAME | GhostIslandWindowsExporter。若用 MSI，沿用安裝器服務名，不再包第二層 WinSW |
| PORT | 127.0.0.1:9182 |
| DATA PATH | textfile\ |
| LOG PATH | logs\windows-exporter |
| RETENTION | 指標留在 Prometheus |
| DEPENDENCY | 無 lodctr。Process counter 若是空的，記 PROCESS_COUNTERS = UNAVAILABLE 並停止 |
| START ORDER | 2 |
| ROLLBACK | 停用服務。保留 textfile |
| UNINSTALL | 官方解除安裝或 WinSW uninstall |

旗標使用 config/windows-exporter/flags.txt。process include 含 login-server、char-server、map-server、mysqld。關閉 cmdline。

## Prometheus 3.15.0

| 欄位 | 值 |
| --- | --- |
| VERSION | 3.15.0，2026-09-24 |
| DOWNLOAD SOURCE | https://github.com/prometheus/prometheus/releases/tag/v3.15.0 |
| INSTALL PATH | bin\prometheus.exe |
| SERVICE NAME | GhostIslandPrometheus |
| PORT | 127.0.0.1:9090 |
| DATA PATH | prometheus\data |
| LOG PATH | logs\prometheus |
| RETENTION | 15 天，PHASE2_TUNABLE |
| DEPENDENCY | windows_exporter、blackbox_exporter |
| START ORDER | 4 |
| ROLLBACK | WinSW uninstall。保留 data 直到另案決定 |
| UNINSTALL | 解除服務後刪除 bin 複本。data 目錄另案 |

windows amd64 zip SHA256：

`5d333b385557d9adc2ff015d13da9809baccc52fb800a82d1e5c94b79258f87e`

規則檔 config/prometheus/rules.yml 在遊戲服務被預期保持運行之後才取消註解。alertmanagers 維持空清單。

探針目標：127.0.0.1:6901、6122、5122，以及 http://127.0.0.1:8788/api/internal/health。

## Grafana 13.2.2

| 欄位 | 值 |
| --- | --- |
| VERSION | 13.2.2，2026-09-15 |
| DOWNLOAD SOURCE | https://github.com/grafana/grafana/releases/tag/v13.2.2 的 Windows 安裝檔 |
| INSTALL PATH | 官方安裝器目錄 |
| SERVICE NAME | 安裝器註冊的 Grafana 服務 |
| PORT | 127.0.0.1:3000 |
| DATA PATH | 安裝器 data |
| LOG PATH | 安裝器 logs |
| RETENTION | Grafana 本機狀態，不另設 |
| DEPENDENCY | Prometheus、Loki 已聽 |
| START ORDER | 7 |
| ROLLBACK | 停用服務。不開放 3000 |
| UNINSTALL | 官方解除安裝 |

授權 AGPL-3.0-only。使用未修改官方二進位。contact-points.example.yaml 不放進 provisioning。ALERT_DELIVERY 維持 UNCONFIGURED。

## Grafana Alloy v1.20.0

| 欄位 | 值 |
| --- | --- |
| VERSION | v1.20.0，2026-09-25 |
| DOWNLOAD SOURCE | https://github.com/grafana/alloy/releases/tag/v1.20.0 |
| INSTALL PATH | bin\alloy.exe |
| SERVICE NAME | GhostIslandAlloy |
| PORT | 127.0.0.1:12345 |
| DATA PATH | alloy\ |
| LOG PATH | logs\alloy |
| RETENTION | 轉送，不自存長期日誌 |
| DEPENDENCY | Loki |
| START ORDER | 6 |
| ROLLBACK | WinSW uninstall |
| UNINSTALL | 解除服務。不刪 WinSW 遊戲日誌 |

設定檔 config/alloy/config.alloy。Phase 2B 先用該版設定檢查。不啟用內建 windows exporter。

## Loki v3.7.8

| 欄位 | 值 |
| --- | --- |
| VERSION | v3.7.8，2026-09-17 |
| DOWNLOAD SOURCE | https://github.com/grafana/loki/releases/tag/v3.7.8 |
| INSTALL PATH | bin\loki.exe |
| SERVICE NAME | GhostIslandLoki |
| PORT | 127.0.0.1:3100，grpc 127.0.0.1:9096 |
| DATA PATH | loki\ |
| LOG PATH | logs\loki |
| RETENTION | 168 小時，PHASE2_TUNABLE |
| DEPENDENCY | 資料目錄 |
| START ORDER | 3 |
| ROLLBACK | WinSW uninstall。保留 loki 資料直到另案 |
| UNINSTALL | 解除服務 |

授權 AGPL-3.0。未修改官方二進位。設定檔 config/loki/loki-local.yaml，啟動前做官方設定檢查。

## blackbox_exporter 0.28.0

| 欄位 | 值 |
| --- | --- |
| VERSION | 0.28.0，2025-12-04 |
| DOWNLOAD SOURCE | https://github.com/prometheus/blackbox_exporter/releases/tag/v0.28.0 |
| INSTALL PATH | bin\blackbox_exporter.exe |
| SERVICE NAME | GhostIslandBlackbox |
| PORT | 127.0.0.1:9115 |
| DATA PATH | 無本地時序 |
| LOG PATH | logs\blackbox |
| RETENTION | 探針結果留在 Prometheus |
| DEPENDENCY | 目標埠已由現有程序聽 |
| START ORDER | 5 |
| ROLLBACK | WinSW uninstall |
| UNINSTALL | 解除服務 |

windows amd64 zip SHA256：

`f79af4599679d05a4976e78596c8bfed6a088eeef3baced100128921fdee3ac5`

設定檔 config/blackbox/blackbox.yml。

## restic 0.19.1

| 欄位 | 值 |
| --- | --- |
| VERSION | 0.19.1 |
| DOWNLOAD SOURCE | https://github.com/restic/restic/releases/tag/v0.19.1 |
| INSTALL PATH | bin\restic.exe |
| SERVICE NAME | 無常駐服務。由 Phase 2B 排程呼叫 backup-daily.ps1 |
| PORT | 無 |
| DATA PATH | RESTIC_REPOSITORY。本機 C: 只在 GI_LOCAL_REPOSITORY_ACK=YES 時允許 |
| LOG PATH | backup\ |
| RETENTION | --keep-daily 7 --keep-weekly 5 --keep-monthly 12 |
| DEPENDENCY | mariadb-dump、RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE |
| START ORDER | 觀測 textfile 目錄存在之後。不依遊戲 WinSW |
| ROLLBACK | 不刪已存在的 snapshot |
| UNINSTALL | 移除排程與 bin 複本。repository 另案 |

OFFSITE_BACKUP_TARGET = MISSING。本輪不建 repository。

## MariaDB backup

| 欄位 | 值 |
| --- | --- |
| VERSION | mariadb-dump.exe 12.3.3.0，已安裝 |
| DOWNLOAD SOURCE | 不重新下載 |
| INSTALL PATH | C:\Program Files\MariaDB 12.3\bin\mariadb-dump.exe |
| SERVICE NAME | 無。沿用 GhostIslandROMariaDB |
| PORT | 127.0.0.1:3307 |
| DATA PATH | backup\staging\ragnarok-時間戳.sql |
| LOG PATH | 腳本結果與 textfile backup.prom |
| RETENTION | staging 檔進入 restic 後，本機 staging 保留由 Phase 2B 量過 dump 大小再定 |
| DEPENDENCY | GI_MARIADB_USER、GI_MARIADB_PASSWORD |
| START ORDER | 與 restic 同一次每日工作 |
| ROLLBACK | 刪除失敗的半成品 sql。不改資料庫 |
| UNINSTALL | 不解除安裝 MariaDB |

mariadb-backup.exe 不在 bin 目錄，本清單不改用它。腳本 config/backup/backup-daily.ps1 在 GI_RELIABILITY_APPLY=YES 之前退出。

## 遊戲 WinSW

| 服務 | 程序 | 埠 | 依賴 |
| --- | --- | --- | --- |
| GhostIslandLogin | login-server.exe | 6901 | GhostIslandROMariaDB |
| GhostIslandChar | char-server.exe | 6122 | GhostIslandLogin |
| GhostIslandMap | map-server.exe | 5122 | GhostIslandChar |

模板在 config/winsw。工作目錄是現有 rathena 目錄。Phase 2B 安裝前重新計算 SHA256。

這三個服務的安裝會取代現有 launcher 的啟動職責。G8L-32 未到 stable/reconciled 之前，這三列維持未安裝。現有 ro-stack.ps1 本輪不修改。

## 整體回滾

Phase 2B 若要撤回，依啟動順序的反向解除新服務。保留 logs、dumps、backup、identity。不刪除 MariaDB 資料、不停止既有 login/char/map、不改 Production conf。
