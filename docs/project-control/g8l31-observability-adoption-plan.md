# G8L-31 正式導入準備方案 V1

日期：2026-10-01。既有研究沿用 unified-observability-incident-research.md；本文件收斂決策與准入條件。所有 ADOPT 都是提交 PC 的推薦，INSTALL_AUTHORIZED = NO。舊 Phase2A 模板維持封存狀態，本文件優先於其中過時的 ProcDump、prune 順序與遊戲 WinSW 安裝建議。

## 最終推薦

| 工具 | 決定 | 用途與邊界 |
| --- | --- | --- |
| Prometheus 3.15.0 | ADOPT | 指標與 recording rules；不裁定 PA/交易成功 |
| Grafana OSS 13.2.2 | ADOPT | 趨勢與唯一外部通知規則；Admin 僅摘要與連結 |
| windows_exporter 0.31.8 | ADOPT | Windows host/process/service 指標；限制 collector 與基數 |
| Grafana Alloy 1.20.0 | ADOPT，第二階段 | 已有日誌的 bounded tail、遮蔽、轉送；不重複 windows exporter |
| Loki 3.7.8 | ADOPT，第二階段 | 日誌查詢與保留；先核准獨立容量，現有 C: 不准直接投入 |
| OpenTelemetry | BORROW_PATTERN | event/observed time、resource、nullable correlation；本輪不装 SDK/Collector |
| Uptime Kuma | REJECT 本次導入 | 避免與 blackbox/Grafana 重複 probe/通知 |
| blackbox_exporter 0.28.0 | ADOPT | 唯讀 HTTP/TCP availability；不做交易或證明遊戲進度 |
| WinSW 2.12.0 | ADOPT，限新增觀測工具 | 包装缺少 native Windows service 的觀測工具；遊戲程序維持現有 owner |
| Sentinel、ProcDump、KRM、Event Ledger、G8L-97 | KEEP_CURRENT | 既有 authority、證據與執行流程 |
| 自製 TSDB、備份引擎、第二 supervisor/executor | REJECT | 採用成熟工具與專案既有權威 |

Alloy/Loki 已選定；分階段限制來自容量與准入，沒有並行替代棧。Prometheus/windows_exporter/blackbox/Grafana 是第一批候選。Alloy/Loki 第二批只有在儲存與收集 rate 測量通過後才准啟用。Dashboard 不新增 TSDB、log engine、Admin identity 或公開 metrics 路由。

版本為推薦鎖定值，2026-10-01 已核對下列 release pages，非自動追最新版。安裝前需 exact Windows artifact hash、簽章/來源、版本漏洞覆核與完整 receipt；目前 ARTIFACT_ADMISSION = NOT_RUN。

- [Prometheus release](https://github.com/prometheus/prometheus/releases/tag/v3.15.0)
- [Grafana release](https://github.com/grafana/grafana/releases/tag/v13.2.2)
- [Alloy release](https://github.com/grafana/alloy/releases/tag/v1.20.0)
- [Loki release](https://github.com/grafana/loki/releases/tag/v3.7.8)
- [windows_exporter release](https://github.com/prometheus-community/windows_exporter/releases/tag/v0.31.8)
- [blackbox release](https://github.com/prometheus/blackbox_exporter/releases/tag/v0.28.0)
- [restic release](https://github.com/restic/restic/releases/tag/v0.19.1)
- [WinSW release](https://github.com/winsw/winsw/releases/tag/v2.12.0)

## 每項安裝契約

共同 SECURITY：獨立最小權限 service identity、資料目錄 ACL、秘密不入 Git/log/metrics。只允許未修改官方 binary。loopback bind 並非 Admin 授權替代品；Grafana 管理面只經既定 Cloudflare Access Admin 邊界，Player/Support 無資料存取。FIREWALL = 不新增 public inbound；任何远端 collector 另走 PC security review。第三方 LICENSE 依原研究及各官方 repository LICENSE；AGPL binary 保留 license/notices，正式公開方式需隨准入審核。

下表 CPU/RAM/DISK 是規劃預留範圍，全部 NOT_MEASURED，不能當作保證。CPU 為單一 logical core 百分比；disk 是建議硬上限或公式，須先量測 source rate、free RAM、IOPS 與 probe 開銷。

| TOOL / WHY | VERSION / LICENSE | PORTS / WINDOWS_SERVICE | CPU_RAM_ESTIMATE / DISK_ESTIMATE | SECURITY / FIREWALL | ROLLBACK / ALTERNATIVE |
| --- | --- | --- | --- | --- | --- |
| windows_exporter，host metric | 0.31.8 / MIT | 127.0.0.1:9182；native service | 1–5% / 64–128MiB；100MiB binary/log budget | collector allowlist，無外網 inbound | 停卸本次新增 service；保留 config；替代既有 CIM snapshot |
| Prometheus，metric store | 3.15.0 / Apache-2.0 | 127.0.0.1:9090；WinSW | 5–15% / 0.5–1GiB；2GiB TSDB cap、7d 初始保留，加1GiB WAL/head reserve | scrape 固定 endpoints，禁 admin lifecycle API | 停本次 wrapper、保存 TSDB/config；替代既有 snapshot |
| Grafana，查詢與通知 | 13.2.2 / AGPL-3.0 | 127.0.0.1:3000；WinSW | 5–10% / 256–512MiB；1GiB db/log budget | 關閉 anonymous、Admin edge、無 public inbound；通知憑證獨立 | 停新增 wrapper、保存 Grafana DB/provisioning；替代既有 Admin summary |
| blackbox，HTTP/TCP | 0.28.0 / Apache-2.0 | 127.0.0.1:9115；WinSW | 1–5% / 32–128MiB；100MiB log cap | 固定 canonical targets，禁止任意 target 代理；timeout 2.5s | 停新增 wrapper；替代既有 /api/health probe |
| Alloy，log forwarder | 1.20.0 / Apache-2.0 | 管理面127.0.0.1:12345；官方 Windows service | 5–10% / 128–256MiB；512MiB buffer cap | 只讀指定 logs，遮蔽 headers/秘密，禁止 conf/chat 全量 | 停新增 service，保留 offsets；替代本機 bounded tails |
| Loki，log store | 3.7.8 / AGPL-3.0 | HTTP127.0.0.1:3100、gRPC127.0.0.1:9096；WinSW | 5–15% / 0.5–1GiB；10GiB cap、7d 初始保留及額外 WAL reserve | 本機資料，基數限制，無任意 public API | 停新增 wrapper、保留 chunks/index；替代原始 log archive |
| WinSW，觀測程序包装 | 2.12.0 / MIT | 無 listener；每個候選工具獨立 wrapper | 每服務1% / 20–50MiB；每服務100MiB logs | exact exe/config hash、workingdirectory、獨立 ACL | 僅卸新觀測 wrapper；替代工具原生 SCM service |
| restic，檔案與 dump 異地主機備份 | 0.19.1 / BSD-2-Clause | 無 listener；Task Scheduler，無常駐 service | backup window 25–100% / 256MiB–1GiB；repository 依實测變更量，local cache cap1GiB | repository 加密，key 離機託管；目的端出口需 PC 核定 | 停新排程、保留 repository與key；替代 Kopia（本次 REJECT，未鎖版） |
| mariadb-dump，DB一致性匯出 | 已安裝12.3.3.0 / GPL-2.0 | 唯讀連線127.0.0.1:3307；排程，無新DB service | backup window 5–25% / 64–256MiB；2倍實测dump大小+安全餘裕 | 專用backup權限、憑證最小暴露；無新inbound | 停備份排程、保留既有DB與成功dump；替代同版本MariaBackup |
| MariaBackup，未採第一階段 | 版本必須與實際12.3 server准入相容；Windows artifact未鎖 / GPL-2.0 | 無 listener、無新service | NOT_MEASURED；至少full physical backup+prepare暫存 | raw DB檔含秘密，需加密；no firewall change | 本次不安裝；替代已選mariadb-dump |
| ProcDump，現有map capture | 12.01 / Sysinternals license | 無 listener；現有sidecar | idle未測；full dump上限依process commit估算，2份+scratch | dump含記憶體秘密，ACL、離機保護、不入Git | 保持目前attachment；任何取消僅按既有 -cancel契約；替代核准WER |
| WER，候選crash補充 | Windows built-in / Windows license | 無 listener、新增per-exe registry需另核准 | crash時IO未測；每exe最多2份完整dump預算 | 明確DumpFolder ACL，避免與ProcDump重覆捕獲 | 回復准入前registry snapshot；替代核准ProcDump attachment |

Uptime Kuma、Kopia、OTel runtime 不在安裝清單，VERSION=N/A、PORTS=NONE、WINDOWS_SERVICE=NO、CPU/RAM/DISK=0 added、SECURITY/FIREWALL=NO_CHANGE、ROLLBACK=N/A；替代分別是 blackbox、restic、目前 event envelope。不得把「未採用」當成可順手安裝的選項。

## 容量與安裝順序

本輪 bounded inventory 在 2026-09-30T18:43:45Z 記錄 C: free 30,657,716,224 bytes / total 1,023,369,277,440 bytes，約2.996%。這是單次讀值，已低於本方案5% CRITICAL門檻；未蒐集5分鐘持續窗口，未發通知。嚴禁套用舊 backup-policy 的285.67GB數據。

PRODUCTION_INSTALL_READY = NO。先由 PC 核定容量處置、獨立資料儲存與 dump/backup staging 預算，本工作不清理檔案。建議准入 free ≥10%且可容納雙份最大dump、TSDB WAL與備份暫存；每個子工具須個別量測。磁碟不足時先保存小型 incident metadata並記錄大型capture失敗原因，不默默丟棄證據。

核准後順序：
1. 固定官方artifact/hash/license、服務身份、ACL、端口唯讀衝突檢查、儲存與rollback清單。
2. windows_exporter → blackbox → Prometheus → Grafana，逐項 smoke 與主機資源基線比較。
3. 既有 Sentinel observation consumer 接到 trigger contract；先 shadow，不通知、不復原；驗證每個signal與完整pre/post資料。
4. 空間與rate准入後啟用 Alloy/Loki；事件保留與redaction驗證。
5. 備份目的端/key保管核定後啟用 dump/restic，完整隔離restore成功。
6. PC 核准 notification channel與severity，最後啟用單一通知來源。現階段 auto-recovery仍關閉。

任何一步失敗只回退本次新增觀測元件，保留事故、log、backup、receipt；既有遊戲服務與MariaDB不進入卸載清單。新工具故障不能觸發遊戲重啟。

## Supervision 與 crash/hang

SUPERVISION_RECOMMENDATION = 現有 launcher/Sentinel 保持遊戲runtime ownership；WinSW僅管理新增觀測工具。已是 Windows Service 的 MariaDB不再套wrapper。SCM是service生命週期機制；WinSW的onfailure與額外sc failure只准有一份核定設定。遊戲restart只有既有canonical owner與授權工具能執行，本方案不遷移。

Sentinel保留 process/port/identity、ProcDump attachment evidence、incident metadata。任何 restart 必須 durable capture或明確capture failure receipt → ownership/fence → 排除duplicate → original PID+start identity確認gone、ports釋放 → 既有工具啟動 → health/runtime generation → receipt。exit0、HTTP timeout、stale projection均不得直接推導restart。Native singleton要求login/char/map各一個；observability無權跳過。

本輪唯讀查核：ProcDump PID48028 command line符合既有12.01 map attachment契約，target PID24776。只證明當時attachment process存在，natural crash dump結果未驗證。全域WER LocalDumps key存在但未設DumpFolder/Type/Count；map/login/char/node/mysqld per-exe key皆MISSING。login/char/Dashboard/MariaDB沒有本次盤點可確認的per-exe capture。MariaDB實際process名稱若為mariadbd，必須在准入時另核對該key。

CRASH_CAPTURE：保留map既有ProcDump，新增範圍先核對canonical PID、path/hash與single-listener；選per-exe WER或核准sidecar其中一個，不同時雙寫完整dump。無registry write。
HANG_CAPTURE：服務進度probe、同PID/start identity、CPU/thread/port/context先存；核准後按PID抓最多3份相隔10s的手動hang dump，先確認空間與暫停影響。不把GUI -h當headless game hang判準。dump寫完、handle關閉與hash確認後才能進入recovery決策。
CAPTURE_FIRST = YES；到時限仍無dump必須留下CAPTURE_FAILED及owner決定，不能假裝capture成功後無條件重啟。

SAFE_AUTO_RECOVERY候選僅觀測元件自身bounded reconnect/retry，仍須durable證據與單一owner授權。MANUAL_RECOVERY_REQUIRED包含Native/DB restart、uncertain command、missing receipt、hang、低磁碟、restore、lease不明、runtime duplicate與deployment rollback。此次RECOVERY_EXECUTED=NO。

## 備份決策與現況

DB選mariadb-dump；file/off-host選restic。MariaBackup提供physical/incremental與prepare/restore流程，官方有Windows支援；本機指定exe缺失、版本artifact與restore未准入，因此保留升級候選。第一批沿用已安裝dump並先量duration/size/engine coverage。Kopia與restic有重複責任，本次選既有設計的restic。不要複製正在使用的datadir作「成功備份」。

建議RPO：DB24h；檔案24h，重要config/manifest/KRM證據變更及正式部署後追加一次快照。RTO目標4h；均為PROPOSED，未獲PC接受、未經restore量測。更短DB RPO需完整binlog鏈、容量與恢復驗證，當前BINLOG_COVERAGE=UNKNOWN，不承諾PITR。

mariadb-dump --single-transaction只覆蓋相容交易引擎一致性；准入前完整schema/table-engine inventory，dump期間禁止未協調DDL，nontransactional表採MariaDB正式一致性策略或核准窗口。包含routines/events/triggers、schema版本與備份時known-query baseline，成功後hash完整dump並記錄exit/status/size/duration/source版本。該步尚未執行。

DESTINATION = NEEDS_PC_DECISION。需不同故障域、加密repository、可驗證的寫入/讀回、容量與retention、key離機雙人恢復流程、最小權限與防誤刪保護；本輪不指定cloud供應商。傳输經已核定安全通道。C:同盤copy不能覆蓋host/disk loss。容量按full dump、每日delta、7日/5週/12月retention實測，另保留30%餘裕，無資料時DISK_ESTIMATE=NOT_MEASURED。

修正舊模板執行順序的要求：backup成功 → repository check/read-data與可恢復點確認 → 保存receipt → 才forget/prune；任何檢查失敗保留最後verified recovery point並停prune。每週read-data subset、每月full read-data，初次與每季隔離restore。上述為未啟用契約，原模板不得直接作production runbook。

本輪實際盤點：指定reliability/staging、backup.prom、restic.exe全部MISSING，RESTIC相關變數在本process未設。名稱篩選的排程未找到backup job；不能排除其他名稱或帳號。MariaDB backup、configs、private manifests、KRM receipts、critical local state在「既定reliability backup pipeline」均MISSING；GLOBAL_BACKUP_STATUS=UNKNOWN。正式備份健康無PASS證據。

Web最新manifest回滾含4檔，共682,584 bytes，全部hash符合receipt preimage；receipt時間2026-09-29T16:50:19.6838658Z、狀態CANDIDATE_ACTIVE。Native backup目錄有2份map exe，共12,496,896 bytes。它們都是PARTIAL_ROLLBACK_ARTIFACTS，不能覆蓋DB/config/private state，也未證明可恢復目前版本。mtime不作backup完成時間。

七項BACKUP_TARGET完整欄位與原始讀值在本地inventory JSON。LAST_BACKUP/LAST_SUCCESS/AGE對無正式成功receipt者維持null；HASH/SIZE僅對已讀artifact報告；DESTINATION同機C:；ENCRYPTED/RETENTION=UNKNOWN；RESTORE_TESTED=NOT_VERIFIED。判定與範圍公開，沒有宣稱全機不存在其他備份。

## Restore 與 Admin

RESTORE_PLAN = backup artifact驗證 → approved isolated environment → restore exact snapshot/dump → boot isolated DB → integrity/schema/known-query compare → G8L-97 receipt → owner確認的cleanup。restore-test-spec.json保存具體准入與assertions。沒有合法隔離環境，RESTORE_TEST=NOT_RUN；無第二game runtime、無Production DB restore。

Admin現有版型維持不變。未來只呈現System Health、Incidents、Processes、PA、Web、DB、Deployments、Backups的摘要/status/deep link；缺失顯示UNKNOWN/MISSING。Grafana/Loki提供查詢，Admin無另建身分或資料權威。Browser acceptance在實際UI接線後由原owner執行，本輪UI_SCOPE=N/A。

## PC 要決定的具體項目

1. 接受上列鎖定版本與分兩批的工具清單；正式artifact/hash/security准入另附receipt。
2. 低磁碟的容量處置、觀測資料與dump預算、備份目的端及key custody。
3. RPO24h/RTO4h、7daily/5weekly/12monthly保留目標與隔離restore環境。
4. notification渠道與負責人、shadow期間、capture failure後人工復原規則。
5. 後續source integration/adoption的exact SHA、owner與controlled install範圍。此文件不取得lease或restart權限。

引用：[MariaDB Backup overview](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/mariadb-backup-overview)、[mariadb-dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)、[restic check](https://restic.readthedocs.io/en/stable/045_working_with_repos.html)、[ProcDump](https://learn.microsoft.com/en-us/sysinternals/downloads/procdump)。技術語義沿用前一輪已完成的官方來源研究；本輪沒有重做比較。
