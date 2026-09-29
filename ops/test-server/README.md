# Ghost Island Test Server

```text
PRODUCT_DECISION   = 使用者 2026-09-29：新增與正式伺服器隔離的測試服
STATUS             = PROVISIONED / BLOCKED BY PRODUCTION RUNTIME SENTINEL
ROOT               = C:\Users\Administrator\ghost-island-test（不在 Production 與 repo 內）
PORTS              = MariaDB 3308, login 16901, char 16122, map 15122, dashboard 18788（保留）
DATABASES          = test_gi_server, test_gi_server_log（獨立 MariaDB instance）
PRODUCTION_ACCESS  = 只在 LoadSchema 讀取專案資料表的結構（--no-data），不讀寫任何資料列
```

## 使用方式

`pwsh -NoProfile -File ops/test-server/Test-Server.ps1 -Action <Plan|InitDb|LoadSchema|Deploy|Seed|Start|Stop|Status>`

每個動作先執行 Assert-Isolation：測試根目錄固定、不在 Production 或 repo 下；資料庫必須 test_ 開頭；連接埠不得與 Production（3307、5122、6122、6901、8788）重疊；測試帳號 ID 限 2100000 到 2199999。測試服程序一律 BelowNormal 優先權，只用第 6 到 11 核心。密碼隨機產生，只存於 `ghost-island-test\secrets`，權限限目前使用者。

## 2026-09-29 建置結果

| 步驟 | 結果 |
|---|---|
| InitDb | PASS：獨立 MariaDB（3308）、兩個 test_ 資料庫、限權使用者 |
| LoadSchema | PASS：rAthena main/logs、Production 專案資料表結構 42 張（0 筆資料）、Native 2026-09 升級檔 6 個；共 100 張表 |
| Deploy | PASS：Native `ed51cb1` 的 login/char/map 與 conf/db/npc；conf/import 由腳本產生，非機密設定取自 Production |
| Seed | PASS：居民 gi_resident_001／Aldric（190001），測試玩家 gi_testplayer_01、02（190101、190102） |
| Start | BLOCKED：Production 的 `runtime-sentinel.ps1 -Mode Enforce`（排程工作 GhostIslandRO-RuntimeSentinel，每 10 秒）會終止所有不在正式資料夾的 login/char/map-server，測試服約 13 秒後被結束（exit -1） |

另外發現：

- persistent_agent_*、persistent_life_*、web_* 等 42 張專案資料表的 DDL 不在 Git，只存在 Production 資料庫；GitHub First 規則下無法由 fresh checkout 重建資料庫。
- Production 的 `ops/ro-stack/ro-stack.ps1` 比 repo 版本多約 40 個 PERSISTENT_AGENT_* 環境變數設定（Production drift）。
- rAthena 的 inter-server 密碼長度上限 23 字元（NAME_LENGTH），已改為 20。

## 需要的決策

測試服要持續運作，必須在下列擇一：

1. 修改 Production runtime sentinel，只允許登記的單一測試服（固定路徑加固定連接埠）。屬 Production 工具變更，須走 GitHub First 發布流程。
2. 測試服放在另一台主機或虛擬機，與 Production 完全不共用硬體。

## 放行測試服（使用者 2026-09-29 選擇方案 1）

Source 已完成：`ops/ro-stack/registered-test-runtime.psd1` 登記唯一的測試服（根目錄 `C:\Users\Administrator\ghost-island-test\rathena`，連接埠 16901／16122／15122）。`runtime-sentinel.ps1` 與 `runtime-guard.ps1` 使用同一組判斷（`runtime-guard.lib.ps1` 的 Read-RegisteredTestRuntime、Test-RegisteredTestRuntimeServer、Split-RegisteredTestRuntime）：

- 每種伺服器只豁免一台，且只能在登記根目錄、只監聽登記連接埠；多開、佔用正式或額外連接埠、同名前綴資料夾一律照舊處理。
- 登記檔不存在、無法解析、與正式根目錄重疊或使用正式／退役連接埠時，視為沒有登記，單一執行環境規則完全照舊。
- 守護程式輸出的 LOGIN／CHAR／MAP_COUNT 只計正式伺服器，另輸出 REGISTERED_TEST_RUNTIME。
- 測試：`ops/ro-stack/tests/test-registered-test-runtime.ps1` 29 項（PowerShell 5.1 與 7 皆 PASS）；既有 sentinel 11 項、guard 12 項 PASS。

部署狀態：BLOCKED。2026-09-29 13:47 讀取 Production deployment state：lease ACTIVE，owner「F｜M1 KRM Service Release」（CI-824 Successor07）。依 SINGLE_PRODUCTION_DEPLOYMENT_OWNER，等 F 線釋出 lease 後，以正式流程部署 `runtime-guard.lib.ps1`、`runtime-sentinel.lib.ps1`、`runtime-sentinel.ps1`、`runtime-guard.ps1`、`registered-test-runtime.psd1`，並重啟 GhostIslandRO-RuntimeSentinel 排程工作。部署前這五個檔案的 Production 版本與 repo 基準一致（hash 相同），沒有額外漂移。

其他既有漂移（不在本次範圍）：`runtime-procdump-sidecar.lib.ps1` repo 較新（Production 尚未部署 9 月 24 日之後的修正）；`ro-stack.ps1` Production 多 49 行 PERSISTENT_AGENT_* 設定，已由既有工作分支處理（5a31570a），主工作區此檔另有未提交修改。
