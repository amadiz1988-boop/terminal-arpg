# 告警

PHASE1_APPLY = NO。

```text
ALERT_DELIVERY = UNCONFIGURED
ALERT_EVALUATOR = Prometheus rules.yml
ALERTMANAGER = NOT_IN_STACK
LOCAL_VISIBILITY = Grafana 與 Admin Web
```

Prometheus 計算 config/prometheus/rules.yml，並暴露 ALERTS。alertmanagers 清單是空的，所以 Prometheus 不外送。

Grafana 顯示這些序列與 ALERTS。對外通知只預留 config/grafana/contact-points.example.yaml。那個檔案不放進 Grafana provisioning。Telegram、Discord、email 都保持未設定。token 與 SMTP 認證不進 Git。

## 規則

| 告警 | 條件 | for | 嚴重度 |
| --- | --- | --- | --- |
| MariaDBPingFailed | ghostisland_mariadb_ping 不等於 1 | 1m | page |
| LoginProbeFailed | probe_success{service=login} 等於 0 | 1m | page |
| CharProbeFailed | probe_success{service=char} 等於 0 | 1m | page |
| MapProbeFailed | probe_success{service=map} 等於 0 | 1m | page |
| DashboardProbeFailed | probe_success{service=dashboard} 等於 0 | 1m | page |
| GameServiceStopped | 三個遊戲服務的 running 狀態為 0 | 2m | page |
| GameProcessAbsent | 對應 process info 缺席 | 1m | page |
| RestartStorm | 1 天內 process start timestamp 的 changes 大於 2 | 0m | page |
| BackupStale | 距離最後成功備份超過 26 小時，或指標缺席 | 10m | ticket |
| DiskFreeLow | C: 可用位元組低於 20 GiB | 10m | ticket |

DiskFreeLow 的 20 GiB 是 PHASE2_TUNABLE 提案。設計日 C: 可用空間約 285.67 GB，這個提案在設計日不會觸發。它不是已測量的容量標準。

exit code 0 的停止不會被 WinSW 重啟。GameServiceStopped 與對應探針會維持觸發，直到有人處理。Loki 規則在 wrapper.log 精確字串確認前不啟用。確認後，exit code 0 與非零要分成兩個標籤：clean_stop 與 failed_exit。

## 抑制順序

Phase 2 把規則放進 Grafana 時建立抑制，避免下游把上游蓋掉：

1. MariaDB ping 失敗時，抑制 login、char、map 探針 page。
2. login 探針失敗時，抑制 char 與 map page。
3. char 探針失敗時，抑制 map page。
4. Dashboard 探針獨立。

抑制只減少通知。Admin Web 仍顯示每一層的原始狀態。

## 重啟失敗

WinSW 走到 none 後服務保持停止。GameServiceStopped 持續 2 分鐘即為重啟失敗。不再等待下一次自動重啟。

重啟成功的定義在 monitoring-plan.md：程序數量為 1，探針成功，SCM Running，連續 60 秒。

## 交付前禁止

- 把 Grafana 3000 公開
- 在 contact point 寫入真實 token
- 為了測試告警而停止 production 遊戲服務
