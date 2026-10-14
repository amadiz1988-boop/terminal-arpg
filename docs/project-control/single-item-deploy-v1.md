# 單一項目分級部署 V1（G8L-216）

生效：2026-10-14。來源：使用者 17:51～17:55 決定與 23:06 MVP 裁定（通用工具、最小範圍、實查目標狀態）。
工具：`ops/ro-stack/single-item-deploy.mjs`，模組 `ops/ro-stack/deploy/`（`source.mjs`、`scope.mjs`、`hooks.mjs`、`smoke.mjs`、`service-status.ps1`），項目範例 `ops/ro-stack/deploy/items/`。
測試：`ops/ro-stack/tests/test-krm-single-item-deploy.mjs`（temp 目錄、fake hooks）。被取代條文見 [decision-log](decision-log/2026-10-14-g8l-216-generic-deploy-mvp.md)。舊流程完整保留為備援。

## 原則

1. **一次只上一個項目。** 項目＝一個類別＋它指名的檔案、binary、設定行或 SQL。檔案內容一律讀自項目的來源提交（`ref`，有 `range` 時取其 head）；未提交或其他分支的內容不出貨。
2. **範圍自動推導，每條附理由，不擴張。** 只讀項目指名的檔案，以及判斷「是否需重啟 Dashboard」時從 `dashboard.mjs` 往下走的 import 鏈。不做全 repo 掃描、引用者 grep、引用數擴張、歷史比對、SHA pin、fence／lease、整包版本檢查。
3. **目標狀態實查。** 經 hook 查實際資料表（`SHOW TABLES`）與服務在線（login／char／map、map 與 char 連線、Dashboard HTTP）。缺的前置條件逐條列在 `missing`；只自動補安全項目（缺的目錄，列在 `auto_fill`），其他只回報。
4. **只備份會被覆蓋的部分。** 該項被覆蓋的檔案、前一版 binary、被改的設定檔放入 `<target>/.local/single-item-deploy/<id>/prev/`；DB 寫入前只 dump 受影響且已存在的資料表。寫入為原子替換並核對 SHA-256；Windows 上執行中的 binary 先改名再換入。路徑必須在 repo／目標內（實體路徑確認）。
5. **完成＝所需服務在線。** web／static／backend／flag(dashboard)：Dashboard 回應；native／npc／config(conf)：map-server 在線且 char 已連線（不比對在線人數）；migration：`SHOW TABLES` 確認建立的表存在。
6. **只在服務掛掉或健康檢查失敗時回滾該項。** 重啟失敗不觸發回滾；服務仍健康時回報 `DEPLOYED_RESTART_FAILED`（exit 2，receipt 記 `restart_error`），可手動 `rollback --id`。寫入中途失敗時立即換回該項檔案（尚未重啟）。SQL 失敗記 `FAILED_MIGRATION` 並保留 dump，不自動回滾，可手動 `rollback --id`。
7. **冒煙獨立、只回報。** `smoke` 不在 deploy／rollback 內執行，不阻擋部署，不觸發回滾。
8. **前端依賴自動補齊（使用者 23:27 裁定）。** 項目含前端檔（`ops/ro-stack/dashboard/**` 或 `public/**` 下的 html／js／mjs／css）時，plan 追蹤它載入的檔：`<script src>`、`<link href>`、靜態與動態 import、CSS `@import`／`url()`、完整的 `/ro/` 資產路徑（`/x` 對應 `ops/ro-stack/dashboard/x`，`/ro/x` 對應 `public/ro/x`，與 `dashboard.mjs` 的 `serveFile` 相同）。目標缺、來源提交有的檔自動加入範圍，理由寫成「loaded by X via <script src>」並列在 `frontend_dependencies`；自動加入的前端檔再往下追。目標缺、來源提交也沒有的檔以 `MISSING_FRONTEND_DEPENDENCY` 阻擋，不降為警告。目標已有的檔不開啟，追蹤只走本項目的依賴圖。外部網址、`/api/`、模板字串與字串前綴不追。

## 類別

| 類別 | 範圍 | 備份 | 重啟／完成 |
| --- | --- | --- | --- |
| web | 列出的檔案或 `--range` 差異 | 被覆蓋的檔 | 瀏覽器檔不重啟；在 `dashboard.mjs` import 鏈上的檔重啟 Dashboard（理由列出鏈） |
| static | 圖示等靜態檔 | 被覆蓋的檔 | 不重啟；Dashboard 在線 |
| backend | Dashboard 載入的模組 | 被覆蓋的檔 | 重啟 Dashboard |
| config | `conf/**` 或 `stack.config.psd1` | 該設定檔 | conf → map-server；psd1 → Dashboard；其他需 `--service` |
| flag | 一行 `KEY=VALUE`（亦支援 psd1 `Key = value`） | 該設定檔 | 重啟讀取該旗標的服務（預設 dashboard） |
| native | map-server binary（`--binary`） | 前一版 binary | 重啟 map；map 在線且 char 已連線 |
| npc | `npc/**`（來源 repo 以 `--repo` 指定） | 被覆蓋的檔 | 重啟 map |
| migration | SQL 檔；以敘述開頭解析受影響資料表 | 只 dump 已存在且被改的表 | 執行 SQL，`SHOW TABLES` 確認 |

`docs/**`、測試、`*.md`、`private-assets/**` 記錄檔列入 `skipped` 並附理由，不出貨也不阻擋。

## 已移除的誤判

`TABLE_MIGRATION_NOT_DEPLOYED`、`docs/**private-assets.json` 引起的 `CO_DEPLOY_REQUIRED`、`API_BACKEND_NOT_DEPLOYED`／`EVENT_BACKEND_NOT_DEPLOYED`、`IMPORTER_BREAKS`、`*_REMOVED_STILL_USED`、冒煙 150111 作為阻擋（`SMOKE_BLOCKED_TEST_ACCOUNT`）、回滾後冒煙。後端程式的相對 import 在目標與項目都找不到時，只列 `CO_DEPLOY`／`BROKEN_REFERENCE` 警告；前端檔依第 8 點處理。

## 使用

```text
node ops/ro-stack/single-item-deploy.mjs plan     --item <items/x.json> --target <root> [--repo <src>] [--ref R] [--range A...B] [--files a,b]
                                                   [--category c] [--binary exe] [--flag-file f] [--value v] [--service s] [--production true] [--hooks m.mjs]
node ops/ro-stack/single-item-deploy.mjs deploy   （同上） --execute true
node ops/ro-stack/single-item-deploy.mjs rollback --target <root> --id <id> [--production true] [--hooks m.mjs] --execute true
node ops/ro-stack/single-item-deploy.mjs list     --target <root>
node ops/ro-stack/single-item-deploy.mjs status   --target <root> [--id <id>]
node ops/ro-stack/single-item-deploy.mjs smoke    [--smoke-origin url] [--secrets env]
```

- `plan`：乾跑，輸出 `scope`（每條 `reason`）、`skipped`、`needs`、`target_state`、`missing`、`auto_fill`、`backups`、`warnings`，不寫任何檔。`status` 為 `READY` 或 `MISSING_PREREQUISITES`。
- `list`／`status`：唯讀，列出部署 ID、項目、狀態、時間與備份位置（prev/ 目錄、dump 路徑）；可讀舊版 v1 receipt。`status` 省略 `--id` 時讀 LAST。
- `deploy` 沒有 `--execute true` 時只輸出 plan；`MISSING_PREREQUISITES` 時回 `BLOCKED`，不寫任何檔。
- `--production true` 接正式 hook；目標路徑含 `production` 而沒加此旗標時列 `PRODUCTION_FLAG_REQUIRED`。非正式目標以 `--hooks <module.mjs>`（default export）提供 hook。
- Hook 介面：`services()`、`restart({service})`、`showTables()`、`dumpTables({tables,out})`、`applySql({file})`、`restoreDump({file})`。項目需要卻缺少時列 `HOOK_REQUIRED`。

### 正式 hook 預設（repo 內，可用環境變數覆寫）

| 項目 | 預設 | 環境變數 |
| --- | --- | --- |
| map 重啟 | `ops/ro-stack/restart-map.ps1`（G8L-217，`-Action preflight` 後 `-Action restart`，以輸出 JSON `ready`、`char_connected` 判定） | `DEPLOY_MAP_RESTART_SCRIPT` |
| 服務狀態／mapReady | `ops/ro-stack/deploy/service-status.ps1`（唯讀：程序、listener、map→char 連線） | `DEPLOY_SERVICE_STATUS_SCRIPT` |
| MariaDB 用戶端 | 同 `Find-MariaDbClient`：`C:\Program Files\MariaDB *\bin` 取最高版本 | `DEPLOY_MARIADB_BIN` |
| DB | 127.0.0.1:3307 `ragnarok` | `DEPLOY_DB_PORT`、`DEPLOY_DB_NAME` |
| Dashboard／Web | `http://127.0.0.1:8788/` | `DEPLOY_WEB_ORIGIN` |
| Dashboard 重啟 | 目標的 `ops/ro-stack/dashboard-service.ps1` stop／start | — |

DB 帳密只走既有機制：`RO_DB_ROOT_PASSWORD`（root），否則目標 `.local/ro-stack/secrets.json` 的 `databasePassword`（`rathena_local`）。值只放進子程序 `MYSQL_PWD`，不進 argv、輸出或 receipt。

### 冒煙（只回報）

以 Web 客戶端同一組 API 登入、讀 session、讀掛機狀態，未掛機時啟動再停回，最後登出。帳號取既有 `C:\Users\Administrator\.ro-secrets\test-player.env`（`--secrets` 可改），預期角色為固定 GM 測試角色 `DEPLOY_SMOKE_CHAR_ID`（預設 150111），`char_matches` 回報是否一致。帳號一律顯示 `[MASKED]`，讀到的值經 `redact()`。start 回 409／`ownership_conflict` 時記 `FINDING: OWNERSHIP_CONFLICT`，冒煙不做 admin claim。

## 回滾

`rollback --id`：先核對 prev 副本與 dump 的位元組數及 SHA-256，再換回該項檔案／binary／設定檔、刪除新加的檔；有 dump 且 SQL 已嘗試執行（含中途失敗）時還原 dump；重跑同一組重啟並做同一健康檢查，不跑冒煙。完成為 `ROLLED_BACK`，否則 `ROLLBACK_PENDING`（附 `retry` 指令）。新建立的資料表不刪，列在 `tables_left`。

## 待補

1. `RO_PASSWORD_LOGIN_ENABLED`、`PA_SUPPLY_WEIGHT_V1_ENABLED` 不在 main，flag 項目需執行時以 `--flag-file`／`--value`／`--service` 指定。
2. 正式 hook 只以 fake runner 測試，尚未對真實服務與資料庫執行。
3. `restart-map.ps1` 內建正式機路徑，map 重啟一律作用於正式 stack。
