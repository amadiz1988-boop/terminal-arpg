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

審查 M1：W2 已刪讀取防漏網（PLAN §3.4：config 待轉數 = 0 才能刪）。磁碟上若還有 `supply.enabled:false` 的檔，W2 會照原樣讀出、購買列仍啟用，舊「關閉補給」的角色會開始花 zeny；所以 **config gate 必須在 W2 上線前通過**。腳本不依賴 Web 版本，Dashboard 停止中即可跑。

### 操作共通要求（SAFETY.md:4）

- **audit log（m2）**：每條指令都經下列 wrapper，記時間、操作者、完整指令、rc，並 tee 到 audit 目錄；不得省略任何一條（含 check、dry-run、rollback）。密碼只走 `RO_DB_PASSWORD` 環境變數，不進 argv、不進 log。

```sh
AUDIT=<audit-dir>; OP=<operator>
audit() { n=$1; shift; { echo "# $(date -Is) operator=$OP cmd=$*"; "$@"; echo "# rc=$?"; } 2>&1 | tee -a "$AUDIT/$n.log"; }
```

- **帳號最小權限（m1）**：`--check` 與 `--dry-run` 只需 `SELECT`（m4：check 請用唯讀帳號，多一層保護）。`--execute`／`--rollback` 的帳號只授該 schema 的 `SELECT, INSERT, UPDATE, DELETE, CREATE`——`CREATE` 為建備份表所需，不需 `DROP`／`ALTER`／`GRANT`。r3 演練用的是 `GRANT ALL` 於臨時 schema（`evidence/r3/db/db-result.json`），**最小權限組合未經實證**，正式機首次 execute 前先在 dry-run／演練 schema 驗證，不可據 r3 宣稱已實證。
- DB 失敗處理（m3）：transaction 中途失敗會整筆 rollback，該次備份表留下 `revision_after` 全 NULL 的列；**舊備份表不可拿來 `--rollback`**（rollback 只讀 `revision_after` 非 NULL 的列，等於什麼都不還原）。重跑必須換新的 `--backup-table`（既有同名表會被拒、rc2）。先 `--check`／dry-run 確認資料狀態，再以新表名 execute；失敗那張表保留作稽核，不得自行刪除。

### 步驟

1. 確認 **N1 已部署**；舊 Native 要求 enabled 必填，不能先上 W2／strip。
2. **config gate（W2 上線前，Dashboard 停止中）**：確認 Dashboard 已停止、沒有其他 config writer。明確指定 instances 根，不讀 conf。先 check，**必須 `enabledKeys=0`、`n2Gate=PASS`**；不是就先 strip 再 check，PASS 後才可進步驟 3。`--check` 的 rc 即使 BLOCKED 仍為 0，要讀報告。
   （config target 一律清鍵，`--strip-true` 對 config 是 no-op：CLI 帶此旗標會在 stderr 警告 `STRIP_TRUE_NOOP_FOR_CONFIG`，m5。）

```sh
audit config-check-1 node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --check
audit config-strip-dry node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --strip-true --dry-run
audit config-strip-exec node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --strip-true --execute --backup-root=<unique-backup-dir>
audit config-check-2 node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --check
```

3. **W2 上線**：僅在步驟 2 的最後一次 config check 為 `enabledKeys=0`／`n2Gate=PASS` 後，Dashboard 依核准窗口啟動 W2，確認不再投影 enabled。W2 上線後任何舊 writer 寫回舊鍵，步驟 2 的 gate 即失效，須停止 writer 重做。
4. **map-server 停止的核准窗口**清 DB；host／port／database／user 明寫，不提供預設。真 MariaDB 演練先由中控在獨立 schema 處理，不把記憶體 adapter 當實 DB 證據。

```sh
audit db-check-1 node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<readonly-U> --check
audit db-strip-dry node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --strip-true --dry-run
audit db-strip-exec node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --strip-true --execute --backup-table=<unique_backup_table>
audit db-check-2 node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<readonly-U> --check
```

5. 核對 `converted`／`skipped`／備份 manifest 或備份表。CAS 衝突 `REVISION_CHANGED`、config `CHANGED_DURING_RUN` 必須列出、不得強蓋。再次 dry-run 必須 `toConvert=0`，且 **DB 與 config 兩份 check 都 `enabledKeys=0`、`n2Gate=PASS`**。
6. 中控以 §3.4 SQL 複核，結果零列、沒有未處理壞 JSON，才可派／上 **N2**。順序固定為 N1 → config gate → W2 上線 → DB strip → 雙 target gate → N2，不能顛倒；任一 writer 之後寫回舊鍵，原 gate 即失效，須在適當窗口重驗。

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
audit config-rollback node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<instances> --rollback=<backup-dir> --execute
audit db-rollback node --max-old-space-size=2048 ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=<H> --port=<P> --database=<D> --user=<U> --rollback --backup-table=<backup_table> --execute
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
