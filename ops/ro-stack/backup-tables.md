# 指定表備份

G8L-109 提供 Windows PowerShell 5.1 腳本；部署流程只呼叫此入口。下列執行範例供後續已授權的 DB 備份使用，本次開發僅驗證 mock。

```powershell
& .\ops\ro-stack\backup-tables.ps1 -Tables @('char','inventory') -OutputDirectory '<id>\db' -MysqldumpPath '<MariaDB bin>\mysqldump.exe'
```

`Tables` 為必要的非空陣列，每個名稱只接受 `[A-Za-z0-9_]+`，重複名稱也會拒絕；腳本只 dump 列出的表。所有表在**單一** mysqldump 呼叫內一起鎖表，輸出為同一快照的單一檔 `<run>\tables.sql`，不覆寫舊備份。第一個參數使用 `--defaults-file`，只讀本次 option file；明確關閉整庫、routines、events、忽略錯誤及 single-transaction 模式。

## 目標與憑證

預設目標固定為 `127.0.0.1:3307/ragnarok`、使用者 `rathena_local`。環境變數 `RO_DB_HOST`／`RO_DB_PORT`／`RO_DB_USER`／`RO_DB_NAME` 與憑證檔的 host／port／user／name 欄位，只有明確加 `-AllowTargetOverride` 才生效；沒加時一律忽略，不會悄悄改變目標。`-SecretFilePath` 為測試用憑證檔路徑，只能與 `-AllowTargetOverride` 並用。摘要（JSON `target` 與 stderr `TARGET ... override=`）列出實際 `host:port/db`，不含密碼。

密碼來自 `RO_DB_PASSWORD`，未設定時讀固定的 `C:\Users\Administrator\.ro-secrets\db-backup.json`（`databasePassword` 必要；`databaseHost`／`databasePort`／`databaseUser`／`databaseName` 僅在 override 時採用）。代理開發不讀此檔或伺服器 conf。

密碼只在記憶體與本次暫存 `client.cnf` 存在，後者的父目錄建立時就關閉 ACL 繼承且只允許執行者 SID。這是本需求明文允許的暫存憑證檔例外；`finally` 刪除檔案及該目錄。命令列只有 option file 路徑；子程序移除密碼環境變數並隱藏視窗。stdout/stderr 原始診斷在記憶體排空後丟棄，對外只回固定錯誤碼。dump 發布前檢查憑證字串。

## 一致性與完整性

char、inventory 為 MyISAM，`--single-transaction` 不保護 MyISAM，故停用並使用 `--lock-tables`（`READ LOCAL`，允許 concurrent insert）。因為所有列明表在同一呼叫內同時鎖定，產出是單一時間點；仍建議列明寫入者停寫期間執行。本腳本不控制服務，也不證明記憶體中最後進度已存妥。帳號需具備列明表的 SELECT／LOCK TABLES。

發布前檢查：檔案最後一個非空行為 `-- Dump completed`，且每張列明表都有 `CREATE TABLE`；否則 `DUMP_INCOMPLETE`，刪除 `.partial` 不發布。`-TimeoutSeconds`（預設 600）逾時會終止 client 並回 `DUMP_TIMEOUT`。其他錯誤碼：`INVALID_INPUT`、`CREDENTIALS_UNAVAILABLE`、`SECRET_IN_METADATA`、`CLIENT_UNAVAILABLE`、`OUTPUT_UNAVAILABLE`、`CREDENTIAL_FILE_FAILED`、`DUMP_FAILED`、`DUMP_EMPTY`、`SECRET_IN_DUMP`、`CLEANUP_FAILED`。

`SECRET_IN_DUMP`：只要 dump 內任何資料值剛好含有 DB 密碼字串（包含轉義形式），備份即失敗並刪除 `.partial`，不發布；此時須改密碼或人工處理，腳本不會放行。

清理順序：先刪憑證目錄（含 `client.cnf`），再刪 `.partial`，兩者各自獨立 try；任一刪除失敗回 `CLEANUP_FAILED`，JSON `cleanup` 陣列與 stderr `CLEANUP_FAILED path=` 列出未能刪除的路徑（不含密碼）。備份失敗時，run 目錄會寫入 `FAILED.json`（`table-backup-failed-v1`：`error`、`tables`、`cleanup`，無憑證），避免空的 run 目錄被誤認為備份。

stdout 為單一 JSON：`schema=table-backup-v2`、`status`、`mode`、`target`、`tables`（名稱陣列）、`dump`（絕對 `path`、整數 `bytes`、小寫 `sha256`）、`error`、`cleanup`。stderr 一行 TARGET、一行摘要。成功退出 0，失敗非 0。

## 還原

```powershell
& .\ops\ro-stack\restore-tables.ps1 -Tables @('char','inventory') -DumpPath '<run>\tables.sql' -ExpectedSha256 '<備份 JSON 的 sha256>' -MysqlPath '<MariaDB bin>\mysql.exe' -ConfirmWritersStopped
```

前置條件：map／char／login 與任何寫入者已停止，操作者以 `-ConfirmWritersStopped` 明確確認，否則 `WRITERS_NOT_CONFIRMED`。還原前先對目前狀態再做一次備份。`-ExpectedSha256`（備份 JSON 的 `dump.sha256`）為必填，缺少回 `INVALID_INPUT`。還原先把 dump 複製到私有 ACL 目錄，對該份副本算 SHA256、驗證並餵給 mysql（檢查與執行同一份，結束即刪）。驗證由 `restore-dump-scope.cs` 單趟由左到右切詞（反引號識別字、單雙引號字串、註解、數字、字詞、標點），再比對 mysqldump 語句形狀，識別字含 `' " \ ;` 一律拒絕，`CREATE TABLE` 結尾只接受 `) ENGINE=… [AUTO_INCREMENT=n] [DEFAULT CHARSET=…] [COLLATE=…] [ROW_FORMAT=…] [PAGE_CHECKSUM=n] [COMMENT='…'];`。還原失敗在 dump 同目錄寫 `RESTORE_FAILED.json`（不含密碼）。語句白名單：只接受註解、`/*!NNNNN SET ... */` 與 `SET`／`COMMIT`（不得含 password／global／backslash／ansi／user）、列明表的 `DROP TABLE IF EXISTS`、`CREATE TABLE`（本體逐行檢查）、`LOCK TABLES ... WRITE`、`UNLOCK TABLES`、`ALTER TABLE ... DISABLE/ENABLE KEYS`、以及列明表的 `INSERT INTO ... VALUES`（值只允許字串、數字、NULL、0x 十六進位）。任何以 `\` 開頭或夾帶 `\!` 的行、GRANT／REVOKE／SET PASSWORD／CREATE USER、DELETE／UPDATE／TRUNCATE／REPLACE、未列明表的任何語句（含 `/*!NNNNN ... */` 版本註解內）、控制字元、`CREATE/DROP DATABASE`、`USE`、hash 不符或缺少任一列明表的 `CREATE TABLE`，一律 `DUMP_MISMATCH`，不執行任何 SQL。`CREATE TABLE` 本體或結尾行可以切詞、但不在支援文法內（例如 `FULLTEXT KEY`、`JSON` 型別或 `CHECK (json_valid(...))`、`INVISIBLE`、`WITH SYSTEM VERSIONING`、其他引擎、指向未列明表的外鍵）時回 `DUMP_UNSUPPORTED_SYNTAX`（同樣不執行任何 SQL、同樣寫 `RESTORE_FAILED.json`），讓操作者知道正常 dump 為何被拒；無法切詞的行與其他範圍違規仍為 `DUMP_MISMATCH`。mysql client 另加 `--binary-mode --skip-named-commands --no-auto-rehash --local-infile=0`，以及 `--init-command=SET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO'`（不含密碼）：把 session sql_mode 釘成驗證器切詞所假設的模式（反斜線跳脫有效），伺服器預設或全域 `NO_BACKSLASH_ESCAPES` 不會改變字串邊界；dump 自帶的同值 `SET SQL_MODE` 行不受影響。live 測試以第二個 `--sql-mode=NO_BACKSLASH_ESCAPES` 的暫時伺服器驗證無 SET 行的 H-1 payload（`proof_marker` 不得出現，payload 只能成為一個字串值）。同一 `cleanup` 欄位與 `CLEANUP_FAILED path=` 規則適用。憑證處理與備份相同（option file、ACL 目錄、`finally` 刪除、無密碼於命令列或日誌）；`-AllowTargetOverride`、`-SecretFilePath`、`-TimeoutSeconds`（預設 1800，逾時 `RESTORE_TIMEOUT`）規則同上。還原不是交易，MyISAM 無法回滾；失敗後重跑同一檔案即可（dump 含 DROP TABLE IF EXISTS）。stdout 為 `table-restore-v1` JSON，成功 `RESTORED`。

## 唯讀檢視

```powershell
& .\ops\ro-stack\inspect-tables.ps1 -Tables @('char','inventory') -MysqlPath '<MariaDB bin>\mysql.exe'
```

獨立入口 `inspect-tables.ps1`（引入 `backup-tables-common.ps1`），只讀取，不寫入任何資料。`-Tables` 規則同備份（`[A-Za-z0-9_]+`、不可重複、非空）；目標與憑證解析同備份與還原（預設固定目標，`-AllowTargetOverride`／`-SecretFilePath` 僅測試用），密碼只在 ACL 私有 `client.cnf`，`finally` 刪除；命令列只有 option file；client 的 stdout／stderr 先檢查是否含密碼（含轉義形式），含則 `SECRET_IN_OUTPUT`，且不轉出。mysql 旗標：`--batch --skip-column-names --binary-mode --skip-named-commands --no-auto-rehash --local-infile=0`，SQL 由 stdin 餵入（私有目錄內的暫存檔，隨目錄刪除）。

依序送出至多數批，每批都是 `SET SESSION TRANSACTION READ ONLY; START TRANSACTION READ ONLY; ... COMMIT;`：

1. `information_schema.TABLES`（`engine`、`table_type`）與 `information_schema.COLUMNS`（名稱、型別、可否為 NULL、預設值、key），僅限本庫與列明表。
2. 僅對 `information_schema` 可見的 BASE TABLE，`SELECT 'N', '<t>', COUNT(*) FROM `<db>`.`<t>`;`。此批遇權限錯誤時改為逐表各送一次以隔離。沒有可見 BASE TABLE 時不送此批。
3. 不在 `information_schema` 的名稱（不存在，或帳號看不到）各以同樣的單表 COUNT 探測一次，只用來分辨 1146（不存在）與權限錯誤；錯誤編號只取自 client stderr，stderr 不轉出。全程仍只有 SELECT 與唯讀交易，不寫入。

stdout 為 `table-inspect-v1` JSON：`status`（`SUCCESS`／`FAILED`）、`target`、`tables[]`（`name`、`exists`、`kind`、`privilegeError`、`engine`、`columns[]`（`name`、`type`、`nullable`、`default`、`key`）、`rowCount`）。`exists`：`true` 可見、`false` 確認不存在（COUNT 回 1146）、`null` 帳號看不到而無法判斷（COUNT 回權限錯誤 1044／1142／1143／1370，伺服器對無權限帳號也以此回答不存在的名稱，故不宣稱 missing）。`kind`：`BASE TABLE`、`VIEW`、`UNKNOWN`（其他類型，或權限不足無法判斷）、`null`（確認不存在）。`privilegeError`：`true` 表示該名稱的 COUNT 被權限拒絕（`exists:null`，或 `exists:true` 但表可見而 COUNT 被拒，此時 `rowCount` 為 null 而欄位與引擎仍回報）。`VIEW` 回報欄位但不 COUNT（`engine` 為空字串、`rowCount` 為 null）。不存在或看不到者 `engine`／`rowCount` 為 null、`columns` 為空、`error`、`cleanup`。`-TimeoutSeconds`（預設 300）逾時 `INSPECT_TIMEOUT`。其他錯誤碼：`INVALID_INPUT`、`CREDENTIALS_UNAVAILABLE`、`SECRET_IN_METADATA`、`CLIENT_UNAVAILABLE`、`CREDENTIAL_FILE_FAILED`、`INSPECT_FAILED`、`SECRET_IN_OUTPUT`、`CLEANUP_FAILED`。`-MockClientPath <x.mjs>` 為離線測試用 mock client（不連資料庫，不可與 override 並用）。

## 驗證

```powershell
node --test .\ops\ro-stack\tests\test-backup-tables.mjs          # 離線 mock
powershell -NoProfile -File .\ops\ro-stack\tests\test-backup-tables-live.ps1  # 拋棄式本機 MariaDB (127.0.0.1:33991) 備份、變更、還原、checksum 對比；找不到 MariaDB 時跳過
```

live 測試自建並在結束時關閉自己的 mariadbd（隱藏視窗、驗證 PID 結束且埠釋放），絕不連 3307 或正式路徑。`-DryRun` 無 mock 為 `PLANNED`（不讀憑證、不建檔）；`-DryRun -MockMysqldumpPath` 為 `MOCK_SUCCESS`。參數與鎖表語義來源：[MariaDB mariadb-dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)。
