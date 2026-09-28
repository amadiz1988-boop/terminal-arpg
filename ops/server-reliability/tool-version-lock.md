# 工具版本鎖

查核日：2026-09-28。本輪沒有下載、安裝或執行這些工具的新二進位檔。

registry 查詢使用既有 check-registry.mjs。查詢字串命中的是 Grafana k6、OpenTelemetry、GOAP、CAF，沒有 WinSW、Prometheus、Loki、Alloy、restic 或 windows_exporter 條目。這次是針對缺漏項目的增量研究。canonical registry 檔案在目前分支已有其他修改，本輪不回寫它。研究紀錄留在本套件。

## 採用

| 角色 | 工具 | 鎖定版本 | 授權與證據 | 決定 |
| --- | --- | --- | --- | --- |
| 程序監督 | WinSW | GitHub Latest v2.12.0 | 行為以 v2.12.0 xmlConfigFile.md 為準。LICENSE 檔本輪未逐行開啟 | ADOPT_PATTERN，安裝前補 LICENSE |
| 當機 dump | WER LocalDumps | Windows 內建 | Microsoft Learn，Collecting User-Mode Dumps | ADOPT_PATTERN，本輪不寫登錄檔 |
| 手動 hang dump | ProcDump | 路徑未定位 | Sysinternals 工具，不放進 Git | REFERENCE_ONLY，runbook |
| 主機指標 | windows_exporter | v0.31.8，2026-07-22 | MIT。v0.31.8 pkg.go.dev 與 README | ADOPT_PATTERN |
| 指標庫 | Prometheus | 3.15.0，2026-09-24 | prometheus.io/download。LICENSE 檔本輪未開啟 | ADOPT_PATTERN，安裝前補 LICENSE |
| 畫面與告警 | Grafana OSS | 13.2.2，2026-09-15 | AGPL-3.0-only，grafana/grafana | ADOPT_PATTERN，官方二進位、本機、不修改程式 |
| 日誌收集 | Grafana Alloy | v1.20.0，2026-09-25 | LICENSE 檔本輪未開啟 | ADOPT_PATTERN，安裝前補 LICENSE |
| 日誌庫 | Loki | v3.7.8，2026-09-17 | AGPL-3.0，grafana/loki | ADOPT_PATTERN，官方二進位、本機、不修改程式 |
| 探針 | blackbox_exporter | 0.28.0，2025-12-04 | prometheus.io/download。LICENSE 檔本輪未開啟 | ADOPT_PATTERN，安裝前補 LICENSE |
| 邏輯備份 | mariadb-dump | 已安裝 12.3.3.0 | MariaDB COPYING 本輪未開啟 | REUSE 本機用戶端 |
| 快照與保留 | restic | 0.19.1，2026-07-05 公告 | BSD-2-Clause，restic.net | ADOPT_PATTERN |

Prometheus windows-amd64 zip 的頁面 SHA256：

```text
5d333b385557d9adc2ff015d13da9809baccc52fb800a82d1e5c94b79258f87e
```

blackbox_exporter windows-amd64 zip 的頁面 SHA256：

```text
f79af4599679d05a4976e78596c8bfed6a088eeef3baced100128921fdee3ac5
```

其餘下載在 Phase 2 記錄官方 SHA256 後才能安裝。Git 不收這些二進位檔。

## 不採用

| 候選 | 原因 |
| --- | --- |
| WinSW v3.0.0-alpha.11 | releases 清單看得到，Latest 仍是 v2.12.0。預覽線不進入生產服務 |
| 第二套 SCM recovery | WinSW onfailure 已經是失敗動作的唯一擁有者。同一服務不再加 sc failure |
| 常駐 procdump -t | 會變成另一個常駐監督程序。當機交給 WER，hang 只在 runbook 手動執行 |
| Uptime Kuma | 會和 blackbox_exporter 形成第二個探針權威 |
| Kopia | 快照與保留已由 restic 承擔。本輪不鎖 Kopia 版本 |
| mariadb-backup | 官方實體備份工具。本機 MariaDB 12.3 bin 目錄沒有這個 exe |
| Alloy 內建 prometheus.exporter.windows | 會和獨立的 windows_exporter 重複採集 |
| 自製 watchdog、supervisor、指標庫、日誌平台、備份引擎 | 使用者範圍明確排除 |

## AGPL 邊界

Grafana 與 Loki 使用未修改的官方二進位，只綁 127.0.0.1，程式碼不進本 repo，設定檔維持本專案自己的文字。Phase 2 不對這兩個程式做 patch。

## WinSW 已核對行為

來源是 v2.12.0 的 doc/xmlConfigFile.md 與同一文件後段的 working directory 條目。

- onfailure 只在被包住的程序以非零 exit code 結束時動作。
- exit code 0 不會觸發 onfailure。這種停止要告警，不自動重啟。
- 失敗次數超過 onfailure 清單後，最後一個動作會重複。最後一個動作因此必須是 none。
- resetfailure 預設 1 天。
- stoptimeout 預設 15 秒。Phase 2 量到實際優雅存檔時間之前，維持這個預設。
- 未寫 workingdirectory 時，工作目錄是 wrapper exe 所在目錄。遊戲服務必須明確指向 rathena 目錄。
- v2.12.0 以 wrapper exe 的檔名尋找同名 XML。安裝方式是每個服務一份改名後的 WinSW exe 與同名 XML。
- 本輪讀到的 v2.12.0 設定說明沒有 prestart。單例檢查不假造這個元素。

日誌輪轉使用文件記載的 roll-by-size。sizeThreshold 10240 的單位是 KB，keepFiles 8。

## 重用閘門

```text
CAPABILITY_SCOPE = SERVER_RELIABILITY_OBSERVABILITY
MATURE_REFERENCE_APPLICABLE = YES
REFERENCE_GATE = PASS
DELTA_REFERENCE_AUDIT_REQUIRED = NO
PRE_IMPLEMENTATION_REUSE_GATE = PASS_FOR_DESIGN_ONLY
ADOPTION = NOT_AUTHORIZED
REGISTRY_CANONICAL_UPDATE = NOT_DONE
PRODUCTION_CORE_MODIFICATIONS = 0
```

這份 PASS 只代表設計階段已先選成熟工具。它不授權 Phase 2 安裝。
