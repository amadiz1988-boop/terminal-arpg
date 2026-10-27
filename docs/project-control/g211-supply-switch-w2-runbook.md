# G8L-211 PR-W2 補給開關清理與 N2 gate

依據：`E:/codex-task-data/g211-supply-switch-removal/PLAN.md` §3.3–3.4、§6.2、§6.4。
腳本：`ops/ro-stack/migrations/supply-switch-removal.mjs`；期限 2026-11-15。
本文件是中控操作手冊，不是正式機操作授權。本工作只做 fixture／記憶體 adapter 測試，未連 DB、未讀正式 conf、未起 runtime。

## 規則與相容邊界

| 模式 | config | DB |
| --- | --- | --- |
| W1（不帶 `--strip-true`） | 沿用共用 `convertSupplySwitch` | 只轉 false → true＋停買／停提領；保留 true |
| W2 `--strip-true` | 沿用共用轉換：false 停用所有買／提領列、所有藥水權重歸 0，再刪鍵；true／其他值只刪鍵 | 兩條 policy 的 true／false 都刪鍵；false 先 `buyEnabled=false`，已有 `withdrawEnabled` 才設 false；非布林跳過並報 `NOT_BOOLEAN` |
| `--check` | 只讀角色 config，忽略 `_backup` | 只讀全表，不以 LIKE 預篩，避免 Unicode 跳脫鍵漏網 |
| `--rollback` | sha256 比對改後內容，還原原始 bytes | revision＋sha256 比對改後內容，CAS 還原原文，revision 仍往前 |

DB 路徑為 `$.supplyPolicy.enabled` 和 `$._pendingFarmSwitch.supplyPolicy.enabled`，pending-only／兩者混合都處理。
不改存倉、出售、回城門檻、藥水規則內容或其他 target_rules 鍵。JSON NULL／壞 JSON 跳過，不中斷其他項目。

- 所有 mutation 預設 dry-run，只有明確 `--execute` 才寫；`--dry-run --execute` 任意順序／值一律拒絕（exit 2）。
- `--check --execute`／`--check --rollback`／`--check --restore-enabled` 拒絕；strip 不與 restore／rollback 併用。
- `--check` 的 `enabledKeys` 是鍵數，包含 true、false、null、字串、數字等任意值；`enabledRecords` 是有鍵的檔／列數，一列兩鍵算兩鍵、一列。
- `n2Gate=PASS` 僅代表**這個 target** 零鍵且沒有讀取／JSON 解析失敗；否則 `BLOCKED`。JSON null 無 enabled，列為 `NULL_DOCUMENT`，不阻擋 gate。
- `--check` 成功完成報告的 exit code 為 0，即使 gate 是 `BLOCKED`；**不能只看 rc**。讀不到目錄／操作錯誤 exit 2，不得當零筆。
- 非布林 DB 鍵不自動猜意思，須中控處理並重驗；壞 JSON 即使 `enabledKeys=0` 仍 `BLOCKED`。不得拿 `toConvert=0` 取代 N2 gate。
- 兩個 target 都拒絕重複的解碼後 JSON 鍵（含 Unicode 跳脫同名鍵），回報 `DUPLICATE_KEY`、保留原文，check 一律 `BLOCKED`；不可相信 JS 最後鍵勝出與 MariaDB 第一鍵勝出的不同結果。
- 重寫前拒絕不安全整數、溢位／下溢及 JSON.parse/stringify 會改變十進位值的數字（`UNSAFE_INTEGER`，包含指數形式），不建立該筆備份、不修改該筆原文。check 不重寫數字，仍統計其 enabled 鍵。遷移以 Node 24 執行（使用 JSON reviver 的 source context）。

## 部署順序（中控）

1. 確認 **N1 已部署**；舊 Native 要求 enabled 必填，不能先上 W2／strip。
2. W2 上線（Dashboard 依核准窗口重啟），確認不再投影 enabled。config 清理在 Dashboard 停止、沒有其他 config writer 的窗口執行。
3. 先讀報告，再執行 config 清理；明確指定 instances 根，不讀 conf。

```sh
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --check
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --strip-true --dry-run
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --strip-true --execute --backup-root=<unique-backup-dir>
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --check
```

4. **map-server 停止的核准窗口**清 DB；host／port／database／user 明寫，不提供預設。密碼僅從 `RO_DB_PASSWORD` 環境變數讀取，不列印、不放 argv。真 MariaDB 演練先由中控在獨立 schema 處理，不把記憶體 adapter 當實 DB 證據。

```sh
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --check
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --strip-true --dry-run
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --strip-true --execute --backup-table=<unique_backup_table>
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --check
```

5. 核對 `converted`／`skipped`／備份 manifest 或備份表。CAS 衝突 `REVISION_CHANGED`、config `CHANGED_DURING_RUN` 必須列出、不得強蓋。再次 dry-run 必須 `toConvert=0`，且 **DB 與 config 兩份 check 都 `enabledKeys=0`、`n2Gate=PASS`**。
6. 中控以 §3.4 SQL 複核，結果零列、沒有未處理壞 JSON，才可派／上 **N2**。W2→strip→雙 target gate→N2，不能顛倒；任一 writer 之後寫回舊鍵，原 gate 即失效，須在適當窗口重驗。

SQL（計的是列數，不是鍵數；CASE 避免對壞 JSON 執行 JSON_EXISTS；壞 JSON 另由 check 列出）：

```sql
SELECT COUNT(*) AS rows_with_enabled
FROM persistent_agent_state
WHERE CASE WHEN JSON_VALID(target_rules) THEN
  (JSON_EXISTS(target_rules, '$.supplyPolicy.enabled')
   OR JSON_EXISTS(target_rules, '$._pendingFarmSwitch.supplyPolicy.enabled'))
  ELSE 0 END;
```

不要改用 `JSON_VALUE(...)='false'`；布林 false 的返回值差異已記在 W1 runbook。N2 要查**鍵存在**，不查布林值。

## 備份與回退

- config：原始 bytes 在 `<backup>/files/<relativePath>`；`manifest.json` 留 before／after SHA256 與 revision。
- DB：先建唯一備份表保存原文／原 revision，單一 transaction 做 CAS 更新與改後 revision／hash 記錄。備份表名只接受小寫英數底線、不覆寫既有備份。
- 不得在 Dashboard／map 或其他 writer 還寫入時做 mutation／rollback；CAS／hash 是衝突保護，不取代停止 writer 的前提。
- 先 dry-run（下列去掉 `--execute`），確認清單後才執行；玩家改過列為 `MODIFIED_SINCE`，缺失／備份損壞也列報，不替玩家決定、不覆蓋。

```sh
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --rollback=<backup-dir> --execute
node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --rollback --backup-table=<backup_table> --execute
```

W2／N2 程式回退到 W1／N1 可接受有／無 enabled。若資料也要倒回含 false 的原文，先確保 Native 回 N1，再回資料；N2 已刪 false 的過渡語意，不能直接餵 false。
若還要跨 W1 回舊 Web，須照 W1 runbook 先 rollback config，再以保留的 `--restore-enabled` 為 W1 新建／玩家已存過的 config 補回 true，不能直接啟動舊 Web。
備份保留至 **W2／N2 均上線後至少 7 天**；處理完玩家修改衝突前不得自行刪除。

## 原廠對照與影響範圍

親查 rAthena `sql-files/upgrades/upgrade_20250201.sql:1–8`，原廠採版本化一次性 SQL 資料升級，非熱路徑／客戶端輪詢。
本案延續既有 W1 一次性 migration；自訂角色 JSON／target_rules 的補給開關不是原廠欄位（PLAN §9），不新增通訊／runtime 設計。用 JS JSON 轉換保留布林型別，並沿用 W1 bytes 備份、CAS 與回退保護。
改一處只影響 migration 腳本、新測試與兩處精確登記；無新增路由、fetch、SSE、frame、timer。N=1000 熱路徑增量 0 SQL；維護窗口 check／strip 為一次性 O(列數＋config 檔數) 掃描，不定時執行。

## 離線證據與土法煉鋼／新教訓

`E:/codex-task-data/g211-supply-switch-w2/evidence/` 保存改前紅燈、改後新舊 migration 綠燈，以及 registerHooks 記憶體變異。
必要變異為漏 pending strip、dry-run 重寫原 bytes、rollback 覆蓋玩家檔。第一輪 evidence hook 曾因非唯一錨點及 stderr 污染 CLI JSON 出錯，首輪 log 保留；修 evidence hook 後的 `*-v2.log` 才是有效三項結果。
新教訓：變異錨點必須含唯一上下文，hook 診斷不得混進待測 CLI 的結構化輸出；工具錯誤不能算變異被測試殺死。
