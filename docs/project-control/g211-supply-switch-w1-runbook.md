# G8L-211 PR-W1 補給開關移除：部署與回退手冊

適用：`feat/G8L-211-supply-switch-w1`（Web）。腳本：`ops/ro-stack/migrations/supply-switch-removal.mjs`。所有模式預設 dry-run，加 `--execute` 才寫。
拆除期限：PR-W2，2026-11-15（條件：`--target=config` dry-run 待轉數 0、下面的檢查 SQL 0 列）。

## 0. 部署前（中控）

- 在正式 DB 執行 `SELECT VERSION();`，把結果寫進部署紀錄。已驗證的版本只有測試 DB 的 MariaDB 12.3.3。腳本本身只用 `LIKE`、一般 `UPDATE`、InnoDB transaction；檢查 SQL 用 `JSON_VALID`／`JSON_UNQUOTE`／`JSON_EXTRACT`（INFERENCE：MariaDB ≥ 10.2.3 才有）。版本更舊就先停下來問，不要硬跑。
- 腳本不讀任何 conf；DB 密碼只讀環境變數 `RO_DB_PASSWORD`，host／port／database／user 一律明寫（沒有預設位置）。

## 1. 部署順序（N1 先、W1 同日）

### N1 窗口（map-server 停止）：轉 DB

N1 窗口時正式 Web 還沒有這支腳本（它在 W1 分支），所以**從 W1 checkout 執行**：

```
git fetch origin
git worktree add <dir> origin/feat/G8L-211-supply-switch-w1     # W1 合併後改用 origin/main
cd <dir> && npm ci                                              # 腳本的 DB 模式需要 mysql2（node_modules）
RO_DB_PASSWORD=… node ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=H --port=P --database=D --user=U            # dry-run
RO_DB_PASSWORD=… node ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=H --port=P --database=D --user=U --execute  # 先建備份表再改
```

檢查 SQL（執行後跑一次；統一用 `JSON_UNQUOTE(JSON_EXTRACT(...))`，布林 `false` 與字串 `"false"` 都會被算進去）：

```sql
SELECT char_id FROM persistent_agent_state
 WHERE JSON_VALID(target_rules)
   AND (JSON_UNQUOTE(JSON_EXTRACT(target_rules,'$.supplyPolicy.enabled'))='false'
     OR JSON_UNQUOTE(JSON_EXTRACT(target_rules,'$._pendingFarmSwitch.supplyPolicy.enabled'))='false');
```

為什麼不用 `JSON_VALUE(...)='false'`（W1 上線實測，MariaDB 12.3.3，只用字面值、不碰資料表；證據 `g211-deploy-w1/evidence/sql-literal-check.json`、`sql-literal-check2.json`）：
`JSON_VALUE('{"supplyPolicy":{"enabled":false}}','$.supplyPolicy.enabled')` 對 JSON 布林 `false` 回傳字串 `"0"`，不是 `"false"`，所以 `='false'` 對真正的布林 false 永遠是 0 列（只抓得到字串 `"false"` 的壞列）——檢查會「假通過」。
`JSON_UNQUOTE(JSON_EXTRACT(...))` 對布林 `false` 回傳 `false`、對字串 `"false"` 去掉引號後也是 `false`，兩種都等於 `'false'`；JSON 布林 `true` 與字串 `"true"` 都不等於 `'false'`。
版本要求：`JSON_EXTRACT`／`JSON_UNQUOTE`／`JSON_VALID` 都比 `JSON_VALUE` 早有（MariaDB ≥ 10.2.3），§0 的版本確認條件不變。

預期：0 列。例外：`enabled` 是字串 `"false"` 的壞列，腳本不改、dry-run／execute 的 `skipped` 會以 `NOT_BOOLEAN` 列出 char_id；此時 SQL 回傳的 char_id 必須恰好等於那幾個，否則停下來查。再跑一次 dry-run：`toConvert` 必須是 0。

### W1 窗口（Dashboard 停止）：轉設定檔

```
node ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<dir>             # dry-run
node ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<dir> --execute  # 備份到 <dir>/_backup/supply-switch-<UTC時間>/
```

再跑一次 dry-run，`toConvert` 必須是 0，才啟動新 Web。舊分頁送舊設定會被 422，畫面顯示「頁面版本過舊，請重新整理」。

## 2. 回退

### N1 單獨回退（回舊 Native）

不用處理 DB：轉換後的列是 `enabled:true`＋`buyEnabled:false`，舊 Native 讀起來與新語意相同（回城存倉、不買）。要還原原文才跑：
`--target=db … --rollback --backup-table=<備份表名> [--execute]`（只還原 revision 與內容雜湊都等於改後的列；Native 之後寫過的列列為 `MODIFIED_SINCE`、不覆蓋）。

### W1 單獨回退（回舊 Web）——順序不可對調

W1 上線後玩家存過的設定檔、W1 期間新建角色的設定檔都**沒有 `supply.enabled`**，舊 Web 會因「啟用自動補給必須是布林值」讀不了、開始掛機也失敗。所以：

倉庫免費後仍保留 `supply.services.storage.minZeny` descriptor 作回舊 Web 相容欄位：新建預設 0，不顯示、不映射執行政策，存檔保留既有值；不能刪除這個鍵再只靠 `--restore-enabled` 回退。與 W1 過渡碼一起在 W2 清理時（2026-11-15 前）移除。

1. Dashboard 停止。
2. `--target=config --instances-root=<dir> --rollback=<備份資料夾> [--execute]`：還原仍等於改後內容的檔（位元組相同）；玩家改過的檔列為 `MODIFIED_SINCE`，不覆蓋。
3. `--target=config --instances-root=<dir> --restore-enabled` dry-run，確認清單，再加 `--execute`：對所有沒有 `supply.enabled` 的檔補 `enabled:true`、`revision`+1、留痕 `migration.supplyEnabledRestore`；先備份原始位元組＋`manifest.json`（備份到 `<dir>/_backup/supply-switch-restore-enabled-<UTC時間>/`）。語意不變：已停用的買／提領列與 0% 權重維持，等於「回城存倉、不買」。冪等：第二次 0 變更；寫入前檔案被改過會 `CHANGED_DURING_RUN` 跳過並列出。
4. 再跑一次 `--restore-enabled` dry-run，`toConvert` 必須是 0，才啟動舊 Web。
5. 這一步本身要倒回：`--rollback=<restore 的備份資料夾> --execute`（同一支 `--rollback`，manifest 通用）。

`--restore-enabled` 只接受 `--target=config`，不能與 `--rollback` 併用。
