# 單一項目分級部署 V1（G8L-216）

> **G8L-216 Step 1（2026-10-14 使用者裁示）取代下列對應段落：**
> - 已移除誤判：`API_BACKEND_NOT_DEPLOYED`、`EVENT_BACKEND_NOT_DEPLOYED`、`TABLE_MIGRATION_NOT_DEPLOYED`、`IMPORTER_BREAKS`（全 repo grep）、`*_REMOVED_STILL_USED`（全 Web 掃描）。`CO_DEPLOY_REQUIRED`／`BROKEN_*` 只列為 warnings，不擋部署。
> - 不再依引用數擴大驗證範圍（`widen` 恆為 false），驗證只看本次檔案。
> - smoke 不參與部署驗證：部署成功＝health／readiness 通過；只有 health／readiness 失敗才回滾。回滾後不跑 smoke。smoke 另以 `smoke` 指令單獨執行，失敗只回報（含 150111 的 409），不擋部署、不自動回滾。下文第 5 點、內建 verify 與 409「自動回滾」描述均以此為準。


生效：2026-10-14。來源：使用者 17:51～17:55 決定（G8L-216 run 的 PROMPT、DECISIONS_1753、DECISIONS_1755）。
工具：`ops/ro-stack/single-item-deploy.mjs`；測試：`ops/ro-stack/tests/test-krm-single-item-deploy.mjs`。
舊流程（KRM release、`deploy-native-candidate.mjs`、Web complete manifest）完整保留為備援，程式與測試不變。

## 原則

1. **一次只上一個項目。** 項目是一份檔案清單（`--files`）或一個 PR／commit 的差異（`--range A...B`）。內容一律讀自該 commit，main 上其他變更、未提交檔案都不出貨。不與歷史或前一輪紀錄比對。
2. **依變更範圍分級，只動受影響部分。**

   | 層級 | 判定 | 動作 |
   | --- | --- | --- |
   | web | `ops/ro-stack/dashboard/**`、`public/**`，且不在 Dashboard 的 Node import 範圍內 | 只換靜態檔，不重啟後端（Dashboard 每次請求自磁碟讀檔） |
   | config | `conf/**`、`*.conf` | 只換該檔並 reload（`conf/battle/**` 為 battle conf reload） |
   | backend | 來源 commit 或現行目標上由 `ops/ro-stack/dashboard.mjs` import 可達的檔案 | 只重啟該服務（dashboard） |
   | data | `sql-files/**`、`db/**`、`drizzle/**`、`*.sql` | 先備份，再寫入與資料檢查 |
   | tooling | 其他 `ops/**`、`scripts/**` | 只換檔，下次執行生效 |
   | skip | `docs/**`、測試、`*.md` | 不出貨 |
   | full_flow | Native 原始碼、`npc/**`、`private-assets/**`、`.local/**` | BLOCK，改走舊流程（暫時；待之後簡化） |

   不跑完整流程，不鎖整個版本。
3. **新路徑只有三道檢查。**
   - 備份：只有寫玩家資料（data 層）才做；備份檔存在且非空才開始寫入，失敗即 `FAILED_BEFORE_WRITE`，一個檔案都不寫。純程式／設定部署不做完整備份。
   - 一鍵回滾：每次部署把被改檔案的前一版存到目標的 `.local/single-item-deploy/<id>/prev/`；`rollback` 一個指令還原、刪除新加的檔、重跑同一組 reload／restart，有備份時呼叫還原資料。驗證失敗自動回滾。部署 ID 以非遞迴建立目錄原子占用，同 ID 已存在即換下一個；回滾 ID 只接受單段名稱。部署與回滾的每個檔案以實體路徑（解析 junction／symlink）確認仍在目標內，否則 `PATH_OUTSIDE_TARGET`。寫入前先確認所有前一版與要還原的備份存在且位元組數、SHA-256 與 receipt 相符，否則拒絕且不寫任何檔。reload／restart 失敗或驗證未過時記 `ROLLBACK_PENDING`，可再執行 `rollback` 重試；只有 `ROLLED_BACK` 視為完成。部署失敗後自動回滾完成時，部署狀態為 `FAILED_ROLLED_BACK`；自動回滾停在 `ROLLBACK_PENDING`、`ROLLED_BACK_DATA_PENDING` 等未完成狀態時，部署狀態為 `FAILED_ROLLBACK_PENDING`，CLI 輸出的 `status` 與 receipt 的 `deploy_result` 都記這個值，需再執行 `rollback`。還原玩家資料的 restoreData 拋錯時同樣記 `ROLLBACK_PENDING`（receipt 的 `rollback.data` 為 `RESTORE_FAILED`，另記 `data_error`、`attempts` 與重試指令 `retry`），重試時再次還原。
   - 玩家資料保護：任何資料寫入前必先備份；資料還原經 `restoreData`，未提供時回報 `ROLLED_BACK_DATA_PENDING` 並保留備份路徑，補上 `restoreData` 後重跑 `rollback` 即還原。
   新路徑不套用精確 SHA pin、fence／lease 比對、release identity 重新認證、tooling-only 自我檢查。
4. **部署前快速相依檢查。** 只看本項目的影響範圍，資料來自 repo 內 git（`cat-file --batch`、`git grep`）與目標目錄：
   - 出向：新檔 import 的模組、HTML 引用的檔、引用的設定檔，部署後必須存在且匯出所需名稱。
   - 入向：目標上 import 本檔的檔案（含來源已移除、目標仍在的引用者），部署後仍找得到它們要的名稱；刪檔時列出使用者。
   - 前後端契約：前端呼叫的 `/api/...` 與監聽的 SSE 事件，部署後的後端要有；後端移除的路由或事件，現行前端不得仍在使用。
   - 資料表：程式用到的表若只由未上線、未隨附的 migration 建立，則 BLOCK。
   需要連動調整時 BLOCK，並列出 `needs`／`importer`／`route`／`event`／`table`。只在來源有對應物而目標沒有時判為 `CO_DEPLOY_REQUIRED`；兩邊都沒有的路由列為警告。
5. **部署後只驗變更區塊與快速冒煙。** `verify` 收到 `blocks`（本次檔案）與 `smoke`（login、afk_loop）。影響估計不確定時擴大：含 data 層、前後端共用模組、服務入口，或被 5 個以上檔案引用，此時 `widen=true` 並把引用者加入驗證範圍。

## 使用

```text
node ops/ro-stack/single-item-deploy.mjs plan     --repo <src> --target <root> --range <base>...<head>
node ops/ro-stack/single-item-deploy.mjs deploy   --repo <src> --target <root> (--files a,b | --item item.json) [--commands c.json] [--hooks hooks.mjs] --execute true
node ops/ro-stack/single-item-deploy.mjs rollback --target <root> [--id <id>] [--commands c.json] [--hooks hooks.mjs] --execute true
```

`deploy` 沒有 `--execute true` 時只輸出 plan。目標路徑含 `production` 時需另加 `--production true`。
Hooks：`restart`、`reload`、`backup`、`applyData`、`dataCheck`、`restoreData`、`verify`。項目需要卻缺少的 hook 會使 plan 回 `HOOK_REQUIRED`。

- 內建 `restart`：`dashboard-service.ps1` stop／start。
- 內建 `verify`：health＋probe＋TEST_PLAYER login／AFK 冒煙，三項都通過才算通過。冒煙需 `--smoke-origin`（例如 `http://127.0.0.1:8788`），未提供即 `SMOKE_ORIGIN_REQUIRED`。
- 內建 `reload`（config 項目）：map-server 重啟，見下節。只有提供 readiness check（`--commands` 的 `mapReady`）時才啟用，否則 config 項目停在 `HOOK_REQUIRED`。
- 內建 `backup`／`restoreData`（data 項目）：MariaDB 範本，見下節。`applyData`／`dataCheck` 沒有內建，data 項目仍需另外提供。
- `--commands <json>` 提供命令型 hooks：`{"reload":[argv],"backup":[argv],"restore":[argv],"applyData":[argv],"dataCheck":[argv],"mapReady":[argv]}`，會覆寫內建。命令不經 shell、在目標目錄執行，exit 0 為成功。工具附加參數：reload `--scope <scope> --files a,b`；backup `--out <備份檔> --files ...`；restore `--in <備份檔>`；applyData／dataCheck `--files ...`；mapReady 不附加參數。
- 設定項目只保留前一版設定檔，回滾時換回並再執行一次 reload，不做備份。backup 只在 data 項目執行，rollback 時用 restore 還原該份備份。
- `--hooks <module.mjs>` 的 default export 可覆寫以上任何 hook。

### 項目清單（item manifest）

`--item <item.json>`：`{"id":"G8L-xxx-短名","files":[...]}` 或 `"range":"A...B"`，data 項目另列 `"tables":[...]`。`tables` 只列本項目會寫入的玩家資料表，依每次變更宣告；名稱需符合 `^[A-Za-z_]\w*$`，否則 plan 回 `TABLE_NAME_INVALID`。

### config 項目：map-server 重啟

`@reloadbattleconf` 不可用，battle_conf 變更需重啟 map-server。內建 reload 依序執行：

```text
powershell -NoProfile -ExecutionPolicy Bypass -File <script> -Action preflight
powershell -NoProfile -ExecutionPolicy Bypass -File <script> -Action restart -EvidenceName single-item-<台灣時間>-<scope>
```

- `<script>` 預設 `C:\Users\Administrator\.codex\worktrees\cardrate5d-deploy-run\restart-map-5d.ps1`，以 `--map-restart-script` 改路徑。工具只組命令列，不讀該腳本。
- preflight exit 非 0 時不重啟，直接失敗並自動回滾。
- restart 的 exit code 只記錄，不作判定（已知 log 共用造成的 exit 錯誤，修正版腳本待提供）。成功與否由 readiness check 判定：重啟前先讀一次 online 數，重啟後輪詢到 `char_connected=true` 且 online 數回到重啟前的值以上（預設最多 300 秒），逾時回 `MAP_NOT_READY` 並自動回滾。
- readiness check 由 `--commands` 的 `mapReady` 提供：exit 0，stdout 最後一行為 `{"char_connected":true,"online":N}`。

### data 項目：玩家資料備份範本（未實測）

此範本只用 stub 演練過，沒有對真實資料庫執行。

```text
backup : mariadb-dump --ssl=OFF --protocol=tcp -h 127.0.0.1 -P 3307 -u root --single-transaction ragnarok <tables> > <path>.sql
restore: mariadb      --ssl=OFF --protocol=tcp -h 127.0.0.1 -P 3307 -u root ragnarok < <path>.sql
```

- `<tables>`：item manifest 的 `tables`。沒有宣告時備份失敗，狀態 `FAILED_BEFORE_WRITE`，`backup_error=DATA_TABLES_REQUIRED`，一個檔案都不寫。
- `<path>`：`<target>/.local/single-item-deploy/backups/<item id>-<台灣時間 YYYYMMDDHHmmss>.sql`。沒有 item id 時用部署 id。
- 用戶端位置同 `ro-stack.ps1` 的 `Find-MariaDbClient`（`C:\Program Files\MariaDB *\bin`，取版本最高者），`--mariadb-bin` 可改。
- 密碼同 `Invoke-MariaDb`：取 `RO_DB_ROOT_PASSWORD`，只放進子程序的 `MYSQL_PWD`，不進 argv、輸出或 receipt。

### TEST_PLAYER login／AFK 冒煙

`smoke` 指令或內建 `verify` 以 Web 客戶端同一組 API 執行：`POST /api/account` 登入、`GET /api/session?view=entry` 確認帳號與角色、`GET /api/state?view=entry` 讀取掛機狀態、最後 `DELETE /api/account` 登出。

- TEST_PLAYER 未掛機：冒煙用 Web 客戶端的開始鍵同一請求 `POST /api/automation {"action":"start"}` 啟動掛機（遇 `stale_revision` 重試一次），輪詢到 `automation.running=true` 判 afk_loop PASS，結束時送 `{"action":"stop"}` 並確認迴圈已停，恢復為未掛機。
- TEST_PLAYER 已掛機：只讀狀態，不送任何掛機指令，結束後維持掛機。
- 恢復寫在 `finally`，迴圈沒起來、回應遺失時一樣執行；恢復在登出前完成。start 收到明確拒絕（有 HTTP 狀態）時掛機沒有啟動，不送 stop，只確認迴圈仍停。`ok` 需要 login、afk_loop、afk_restore 三項都 PASS。
- start 回 409 或 `ownership_conflict`：判 FAIL，代碼 `SMOKE_BLOCKED_TEST_ACCOUNT`，`error_message` 寫明原因：測試帳號無法由玩家端接管（ownership conflict），需要 admin claim。冒煙不呼叫 admin claim。在部署中照一般驗證失敗處理，自動回滾。

帳密只在執行時由工具讀取 `C:\Users\Administrator\.ro-secrets\test-player.env`（`--secrets` 可改路徑，測試用假檔）。鍵名只接受 `RO_TEST_PLAYER_USERNAME` 與 `RO_TEST_PLAYER_PASSWORD`，缺任一個即 `TEST_PLAYER_CREDENTIALS_MISSING`，不帶出任何值。讀到的值登記為秘密，CLI 輸出、錯誤與 receipt 都先經 `redact()`，原值、URL 編碼與 JSON 跳脫形式都換成 `[REDACTED]`。帳密不得寫入 log、commit 或對話。

## 正式機使用條件

PR #76 合併後才可用於正式機，硬規則見 [agents-pc-dispatch.md](agents-pc-dispatch.md) 的 GitHub First Production 硬規則。合併前正式部署沿用舊流程。非正式目錄的部署＋回滾證據記錄在 G8L-216 run 的 RESULT2、RESULT3。

## 待 Codex 提供：readiness check、修正版重啟腳本、資料範本實測

程式以 `TODO(G8L-216, 待 Codex 提供)` 標出接點：

1. map-server readiness check 命令（`--commands` 的 `mapReady`，接點 `commandHooks()`）。提供前，正式機 config 項目停在 `HOOK_REQUIRED`。
2. 修正 exit 錯誤的重啟腳本：路徑以 `--map-restart-script` 替換，判定方式不變。
3. MariaDB 備份／還原範本在真實資料庫上的首次驗證，以及 data 項目的 `applyData`／`dataCheck` 命令。
4. 測試帳號 cid 150111 目前 start 回 409（persistent_agent_state 為 OPENKORE），冒煙會回 `SMOKE_BLOCKED_TEST_ACCOUNT`。admin claim 由有權限者決定，工具不執行。
