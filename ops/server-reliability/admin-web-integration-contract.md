# Admin Web 整合契約

PHASE1_APPLY = NO。本輪不修改 ops/ro-stack/dashboard.mjs，也不修改 admin 靜態檔。

## 身分

Admin 讀取面沿用既有 CLOUDFLARE_ACCESS_EDGE。Dashboard 不另建一套 Admin 登入。Player host、一般 Player、Support-only 不得讀取這份可靠性資料。

契約實作後的 API 只放在既有 Admin 邊界後面。無憑證的 loopback 狀態路由維持沒有 Admin data。

## 讀取，不控制

V1 契約沒有啟動、停止、重啟、匯入登錄檔或執行備份的按鈕。恢復動作留在 runbook 與 SCM。

## 資料來源

Admin 後端在伺服器側讀取，瀏覽器不直接連 Prometheus、Loki 或 Grafana。

| 畫面欄位 | 來源 |
| --- | --- |
| 服務 Running 或 Stopped | Prometheus windows_service_state |
| 程序是否存在、啟動時間、CPU、private bytes | Prometheus process 指標 |
| TCP 與 Dashboard HTTP | Prometheus probe_success |
| MariaDB ping | Prometheus textfile ghostisland_mariadb_ping |
| 最後備份時間、offsite 是否已設定 | Prometheus textfile |
| 磁碟可用空間 | Prometheus logical_disk |
| 觸發中的規則 | Prometheus ALERTS |
| stdout、stderr、wrapper exit 列 | Loki，查詢限最近 24 小時與服務標籤 |
| Application 與 SCM Event | Loki |
| dump 檔名、大小、時間 | 伺服器讀 dump 目錄的 metadata |
| binary identity | identity 目錄最新一列 JSON |

dump 預設不提供下載。若 Phase 2 以後要下載，必須另有 Admin 權限、大小上限與稽核列。

## 畫面

一個只讀區塊，名稱用「伺服器可靠性」。每列一個服務：login、char、map、MariaDB、Dashboard。

每列顯示：狀態、最後啟動時間、最後探針結果、最後 exit 摘要、最新 identity、最新 dump 時間。頁首顯示備份年齡與 OFFSITE_BACKUP_TARGET。

查詢失敗時顯示來源不可用，不把缺資料畫成健康。

## 秘密

瀏覽器回應不得包含資料庫密碼、服務帳號密碼、restic 密碼、Grafana 認證或玩家密碼。Loki 查詢若命中這類列，後端要拒絕回傳該列並記一次稽核。收集端已經禁止主動送出這些值。

## 實作邊界

實作工作屬於 Phase 2 以後的獨立變更。它要改 Admin Web 時，仍走既有的 manifest 部署與 dashboard-service.ps1。本契約不授權那次部署。

## 規範埠

讀取面使用 port-reconciliation.md 的生效埠：login 6901、char 6122、map 5122、MariaDB 3307、Dashboard 8788。
