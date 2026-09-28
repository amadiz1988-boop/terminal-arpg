# 架構

PHASE1_APPLY = NO。本文件描述 Phase 2 獲授權後要落地的拓撲。

## 目標鏈

遊戲程序由 WinSW 包成三個 Windows 服務。依賴只保證啟動順序，不代替健康檢查。

```text
GhostIslandROMariaDB
  -> GhostIslandLogin
    -> GhostIslandChar
      -> GhostIslandMap
```

既有服務 GhostIslandROMariaDB 目前為 Running / Manual。把它改成 Automatic 屬於 Phase 2 的服務變更，本輪不做。

Dashboard 繼續由 ops/ro-stack/dashboard-service.ps1 管理，監聽 127.0.0.1:8788。本架構不建立 GhostIslandDashboard 服務。

## 證據流

```mermaid
flowchart LR
  subgraph gameServices [遊戲服務]
    MariaDB[GhostIslandROMariaDB]
    Login[GhostIslandLogin]
    Char[GhostIslandChar]
    Map[GhostIslandMap]
  end
  MariaDB --> Login --> Char --> Map
  Login --> WinSWLog[WinSW stdout stderr wrapper log]
  Char --> WinSWLog
  Map --> WinSWLog
  WinSWLog --> Alloy[Grafana Alloy]
  EventLog[Application 與 System Event Log] --> Alloy
  Alloy --> Loki
  Crash[WER LocalDumps] --> DumpDir[每程序 dump 目錄]
  Host[windows_exporter] --> Prometheus
  Probe[blackbox_exporter] --> Prometheus
  Ping[mariadb-admin ping textfile] --> Host
  Loki --> Grafana
  Prometheus --> Grafana
  Prometheus --> Admin[Admin Web 只讀]
  Loki --> Admin
  DumpDir --> Admin
  Dump[mariadb-dump] --> Restic
```

## 責任分界

| 問題 | 負責工具 |
| --- | --- |
| 程序是否被拉起、失敗後是否有界重啟 | WinSW v2.12.0 |
| 當機 dump | WER LocalDumps，Phase 2 才寫入登錄檔 |
| 無回應時的手動 dump | Sysinternals ProcDump，只進 runbook |
| 主機、服務、程序指標 | windows_exporter |
| 指標保存與查詢 | Prometheus |
| TCP 與 Dashboard HTTP 探針 | blackbox_exporter |
| 日誌收集 | Grafana Alloy |
| 日誌保存 | Loki |
| 畫面與告警規則 | Grafana，迴路僅限本機 |
| 邏輯備份 | 已安裝的 mariadb-dump |
| 快照、保留、校驗 | restic |
| 玩家入口生命週期 | dashboard-service.ps1 |

本套件不新增 watchdog、supervisor、自製指標庫、自製日誌平台或自製備份引擎。

## 位址

全部觀測埠只綁 127.0.0.1。Grafana 不對公開網路開放。

| 元件 | 位址 | 依據 |
| --- | --- | --- |
| login | 127.0.0.1:6901 | import/login_conf.txt 與本輪 listen |
| char | 127.0.0.1:6122 | import/char_conf.txt 與本輪 listen |
| map | 127.0.0.1:5122 | import/map_conf.txt 與本輪 listen |
| Dashboard | 127.0.0.1:8788 | dashboard-service.ps1，本輪 HTTP 200 |
| MariaDB | 127.0.0.1:3307 | import/inter_conf.txt、my.ini 與本輪 listen |
| Prometheus | 127.0.0.1:9090 | 本套件提案 |
| Grafana | 127.0.0.1:3000 | 本套件提案 |
| Loki | 127.0.0.1:3100 | 本套件提案 |
| Alloy | 127.0.0.1:12345 | Alloy 預設，Phase 2 核對 |
| blackbox_exporter | 127.0.0.1:9115 | 本套件提案 |
| windows_exporter | 127.0.0.1:9182 | 本套件提案 |

生效埠以 port-reconciliation.md 為準：login 6901、char 6122、map 5122。基底 conf 的 6900、6121、5121 已被 conf/import 覆蓋。launcher 與本輪 listen 使用生效埠。

MariaDB 生效埠是 3307。基底 inter_athena.conf 的 3306 已被 conf/import/inter_conf.txt 覆蓋。本輪不改 Production conf。

## 執行根目錄

Phase 2 才建立：

```text
C:\ProgramData\GhostIsland\reliability\
```

其下分 logs、dumps、textfile、backup、identity、loki、prometheus、grafana。遊戲二進位仍留在現有 production 目錄，本套件不修改那些檔案。

## 單一 runtime

一台機器上，login-server.exe、char-server.exe、map-server.exe 各只允許一個程序，各只允許一個 SCM 服務。WinSW v2.12.0 的設定文件沒有已核對的 prestart 元素，所以單例檢查放在安裝前與啟動前的接合腳本，不放進一個未記載的 XML 元素。

Phase 2 還要把既有 ro-stack.ps1 啟動路徑停用，避免 WinSW 與 launcher 各拉起一套。停用動作本輪不做。

## 本輪只讀觀察

觀察日為 2026-09-28。

- Git branch 是 fix/post-exit-web-auto-v1，HEAD 是 db2f0250e2d1d0d947f920532304128e824d6427。Phase 2A 只將 ops/server-reliability 納入 checkpoint。
- GhostIslandROMariaDB 為 Running / Manual。GhostIslandLogin、GhostIslandChar、GhostIslandMap、GhostIslandDashboard 不存在。
- mysqld.exe 路徑為 C:\Program Files\MariaDB 12.3\bin\mysqld.exe，檔案版本 12.3.3.0，聽 127.0.0.1:3307。
- 同目錄有 mariadb-dump.exe 與 mariadb-admin.exe，版本 12.3.3.0。該 bin 目錄沒有 mariadb-backup.exe。
- Phase 2A 讀到 login-server.exe 聽 6901、char-server.exe 聽 6122、map-server.exe 聽 5122。程序路徑在 production rathena 目錄。
- Dashboard health 為 HTTP 200。database、login、character、map 皆為 true。
- 邏輯磁碟只有 C:，953.09 GB，稍後一次讀數的可用空間是 285.67 GB。
- 在 Program Files、Sysinternals 常見路徑，以及 production crash-capture 的兩層範圍內，沒有找到 procdump64.exe。
