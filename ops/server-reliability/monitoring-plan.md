# 監控

PHASE1_APPLY = NO。

## 採集

windows_exporter v0.31.8 啟用預設收集器，再加 process 與 textfile。process 預設是關閉的。v0.31.8 README 記載可用：

```text
--collectors.enabled "[defaults],process,textfile"
```

process include 提案：

```text
^(login-server|char-server|map-server|mysqld).*
```

文件說明這個正規表達式區分大小寫，Windows 會給同名程序加上 #2 這類後綴。表達式保留後綴。

不採集 node.exe。Dashboard 的 process 名稱會和機器上其他 Node 程序混在一起。Dashboard 健康以 blackbox 的 HTTP 探針為準，探針目標是 http://127.0.0.1:8788/api/internal/health，期望 HTTP 200。

關閉 cmdline 標籤：

```text
--no-collector.process.cmdline
```

textfile 目錄：

```text
C:\ProgramData\GhostIsland\reliability\textfile
```

mariadb-ping-textfile.ps1 每分鐘寫入 ghostisland_mariadb_ping 與時間戳。ping 目標是 127.0.0.1:3307。不對 3306 做 TCP 探針。帳號與密碼來自 GI_MARIADB_USER 與 GI_MARIADB_PASSWORD。

## 已核對的 process 指標

來源是 windows_exporter v0.31.8 docs/collector.process.md。

- windows_process_info
- windows_process_start_time_seconds_timestamp
- windows_process_cpu_time_total
- windows_process_private_bytes
- windows_process_handles
- windows_process_threads

服務狀態使用 windows_exporter 預設 service collector。Phase 2 要在 /metrics 核對 windows_service_state 的 name 與 state 標籤後才啟用對應告警。

磁碟使用預設 logical_disk collector 的 windows_logical_disk_free_bytes。volume 標籤的實際值在 Phase 2 核對。

## 探針

blackbox_exporter 只做三個 TCP 與一個 HTTP：

| 目標 | 模組 | 服務 |
| --- | --- | --- |
| 127.0.0.1:6901 | tcp_connect | login |
| 127.0.0.1:6122 | tcp_connect | char |
| 127.0.0.1:5122 | tcp_connect | map |
| http://127.0.0.1:8788/api/internal/health | http_2xx | dashboard |

埠覆核完成前，告警維持停用。模板裡的埠來自 conf。

## Prometheus 與 Grafana

Prometheus 3.15.0 只聽 127.0.0.1:9090，抓取 windows_exporter、blackbox_exporter 與自己。保留時間提案 15 天，標成 PHASE2_TUNABLE。

Grafana 13.2.2 只聽 127.0.0.1:3000。資料來源由 config/grafana/provisioning/datasources/datasources.yaml 指向本機 Prometheus 與 Loki。總覽儀表板是 config/grafana/dashboards/ghost-island-overview.json。

不啟用 Grafana 的匿名公開存取，不把 3000 轉到公開介面。Admin Web 讀 Prometheus 與 Loki，玩家頁面不內嵌 Grafana。

## 健康定義

| 服務 | 健康 |
| --- | --- |
| MariaDB | SCM Running，且 ghostisland_mariadb_ping 等於 1 |
| login | 恰好一個 login-server.exe，TCP 6901 成功，SCM Running |
| char | 恰好一個 char-server.exe，TCP 6122 成功，SCM Running |
| map | 恰好一個 map-server.exe，TCP 5122 成功，SCM Running |
| Dashboard | HTTP 8788 /api/internal/health 為 200 |

重啟後的健康檢查就是上述條件連續成功 60 秒。60 秒是提案，Phase 2 可以用第一次授權啟動的實際就緒時間調整，並把調整記在 runbook。
