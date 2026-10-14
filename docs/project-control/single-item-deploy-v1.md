# 單一項目分級部署 V1（G8L-216）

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
   | backend | 由 `ops/ro-stack/dashboard.mjs` import 可達的檔案 | 只重啟該服務（dashboard） |
   | data | `sql-files/**`、`db/**`、`drizzle/**`、`*.sql` | 先備份，再寫入與資料檢查 |
   | tooling | 其他 `ops/**`、`scripts/**` | 只換檔，下次執行生效 |
   | skip | `docs/**`、測試、`*.md` | 不出貨 |
   | full_flow | Native 原始碼、`npc/**`、`private-assets/**`、`.local/**` | BLOCK，改走舊流程（暫時；待之後簡化） |

   不跑完整流程，不鎖整個版本。
3. **新路徑只有三道檢查。**
   - 備份：只有寫玩家資料（data 層）才做；備份檔存在且非空才開始寫入，失敗即 `FAILED_BEFORE_WRITE`，一個檔案都不寫。純程式／設定部署不做完整備份。
   - 一鍵回滾：每次部署把被改檔案的前一版存到目標的 `.local/single-item-deploy/<id>/prev/`；`rollback` 一個指令還原、刪除新加的檔、重跑同一組 reload／restart，有備份時呼叫還原資料。驗證失敗自動回滾。
   - 玩家資料保護：任何資料寫入前必先備份；資料還原經 `restoreData`，未提供時回報 `ROLLED_BACK_DATA_PENDING` 並保留備份路徑。
   新路徑不套用精確 SHA pin、fence／lease 比對、release identity 重新認證、tooling-only 自我檢查。
4. **部署前快速相依檢查。** 只看本項目的影響範圍，資料來自 repo 內 git（`cat-file --batch`、`git grep`）與目標目錄：
   - 出向：新檔 import 的模組、HTML 引用的檔、引用的設定檔，部署後必須存在且匯出所需名稱。
   - 入向：目標上 import 本檔的檔案，部署後仍找得到它們要的名稱；刪檔時列出使用者。
   - 前後端契約：前端呼叫的 `/api/...` 與監聽的 SSE 事件，部署後的後端要有；後端移除的路由或事件，現行前端不得仍在使用。
   - 資料表：程式用到的表若只由未上線、未隨附的 migration 建立，則 BLOCK。
   需要連動調整時 BLOCK，並列出 `needs`／`importer`／`route`／`event`／`table`。只在來源有對應物而目標沒有時判為 `CO_DEPLOY_REQUIRED`；兩邊都沒有的路由列為警告。
5. **部署後只驗變更區塊與快速冒煙。** `verify` 收到 `blocks`（本次檔案）與 `smoke`（login、afk_loop）。影響估計不確定時擴大：含 data 層、前後端共用模組、服務入口，或被 5 個以上檔案引用，此時 `widen=true` 並把引用者加入驗證範圍。

## 使用

```text
node ops/ro-stack/single-item-deploy.mjs plan     --repo <src> --target <root> --range <base>...<head>
node ops/ro-stack/single-item-deploy.mjs deploy   --repo <src> --target <root> --files a,b [--hooks hooks.mjs] --execute true
node ops/ro-stack/single-item-deploy.mjs rollback --target <root> [--id <id>] [--hooks hooks.mjs] --execute true
```

`deploy` 沒有 `--execute true` 時只輸出 plan。目標路徑含 `production` 時需另加 `--production true`。
Hooks：`restart`、`reload`、`backup`、`applyData`、`dataCheck`、`restoreData`、`verify`。項目需要卻缺少的 hook 會使 plan 回 `HOOK_REQUIRED`。

- 內建 `restart`：`dashboard-service.ps1` stop／start。
- 內建 `verify`：health＋probe＋TEST_PLAYER login／AFK 冒煙，三項都通過才算通過。冒煙需 `--smoke-origin`（例如 `http://127.0.0.1:8788`），未提供即 `SMOKE_ORIGIN_REQUIRED`。
- `--commands <json>` 提供命令型 hooks：`{"reload":[argv],"backup":[argv],"restore":[argv],"applyData":[argv],"dataCheck":[argv]}`。命令不經 shell、在目標目錄執行，exit 0 為成功。工具附加參數：reload `--scope <scope> --files a,b`；backup `--out <備份檔> --files ...`；restore `--in <備份檔>`；applyData／dataCheck `--files ...`。repo 內沒有安全的 rAthena reload 機制，reload 命令由操作者提供。
- 設定項目只保留前一版設定檔，回滾時換回並再 reload 一次，不做備份。backup 只在 data 項目執行，rollback 時用 restore 還原該份備份。
- `--hooks <module.mjs>` 的 default export 可覆寫以上任何 hook。

### TEST_PLAYER login／AFK 冒煙

`smoke` 指令或內建 `verify` 以 Web 客戶端同一組 API 執行：`POST /api/account` 登入、`GET /api/session?view=entry` 確認帳號與角色、`GET /api/state?view=entry` 讀取掛機狀態、最後 `DELETE /api/account` 登出。

- TEST_PLAYER 未掛機：冒煙用 Web 客戶端的開始鍵同一請求 `POST /api/automation {"action":"start"}` 啟動掛機（遇 `stale_revision` 重試一次），輪詢到 `automation.running=true` 判 afk_loop PASS，結束時送 `{"action":"stop"}` 並確認迴圈已停，恢復為未掛機。
- TEST_PLAYER 已掛機：只讀狀態，不送任何掛機指令，結束後維持掛機。
- 恢復寫在 `finally`，啟動失敗、迴圈沒起來、回應遺失時一樣執行；恢復在登出前完成。`ok` 需要 login、afk_loop、afk_restore 三項都 PASS。

帳密只在執行時由工具讀取 `C:\Users\Administrator\.ro-secrets\test-player.env`（`--secrets` 可改路徑，測試用假檔）。鍵名依序取 `RO_TEST_PLAYER_USERNAME`／`TEST_PLAYER_USERNAME`／`USERNAME` 與對應 `PASSWORD`。讀到的值登記為秘密，CLI 輸出、錯誤與 receipt 都先經 `redact()`，原值、URL 編碼與 JSON 跳脫形式都換成 `[REDACTED]`。帳密不得寫入 log、commit 或對話。

## 正式機使用條件

PR #76 合併後才可用於正式機，硬規則見 [agents-pc-dispatch.md](agents-pc-dispatch.md) 的 GitHub First Production 硬規則。合併前正式部署沿用舊流程。非正式目錄的部署＋回滾證據記錄在 G8L-216 run 的 RESULT2、RESULT3。

## 待 Codex 提供：test-player.env 鍵名、正式 reload／backup／restore 指令

以下兩項未定，程式以 `TODO(G8L-216, 待 Codex 提供)` 標出位置，鍵名與指令格式維持現狀：

1. `test-player.env` 鍵名：`single-item-deploy.mjs` 的 `USER_KEYS`／`PASS_KEYS`。目前依序找 `RO_TEST_PLAYER_*`、`TEST_PLAYER_*`、`USERNAME`／`PASSWORD`；不符時冒煙回 `TEST_PLAYER_CREDENTIALS_MISSING`，不帶出任何值。
2. 正式 reload／backup／restore 指令：以 `--commands <json>` 的 `reload`、`backup`、`restore` 提供，接點為 `commandHooks()`，工具附加的參數如上。提供前，正式機的 config 與 data 項目會停在 `HOOK_REQUIRED`。
