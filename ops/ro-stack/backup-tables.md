# 指定表備份

G8L-109 提供 Windows PowerShell 5.1 腳本；部署流程只呼叫此入口。下列執行範例供後續已授權的 DB 備份使用，本次開發僅驗證 mock。

```powershell
& .\ops\ro-stack\backup-tables.ps1 -Tables @('char','inventory') -OutputDirectory '<id>\db' -MysqldumpPath '<MariaDB bin>\mysqldump.exe'
```

`Tables` 為必要的非空陣列，每個名稱只接受 `[A-Za-z0-9_]+`，重複名稱也會拒絕；腳本只 dump 列出的表。每次建立獨立目錄，完整表檔名為 `<table>.sql`，不覆寫舊備份。第一個參數使用 `--defaults-file`，只讀本次 option file，避免全域選項導入額外 dump 或原始錯誤日誌；明確關閉整庫、routines、events、忽略錯誤及 single-transaction 模式。

憑證使用 `RO_DB_PASSWORD`，其他設定為 `RO_DB_HOST`、`RO_DB_PORT`、`RO_DB_USER`、`RO_DB_NAME`。密碼環境變數未設定時，腳本讀取固定的 `C:\Users\Administrator\.ro-secrets\db-backup.json`，欄位為 `databasePassword`、`databaseHost`、`databasePort`、`databaseUser`、`databaseName`。非密碼預設依現有 stack 設定為 `127.0.0.1`、`3307`、`rathena_local`、`ragnarok`。由憑證管理者配置該檔並限制本人讀取；代理開發不讀此檔或伺服器 conf。

密碼只在記憶體與 `.ro-secrets` 下本次暫存 `client.cnf` 存在，後者的父目錄建立時就關閉 ACL 繼承且只允許執行者 SID，檔案繼承該 ACL。這是本需求明文允許的暫存憑證檔例外；`finally` 刪除檔案及該目錄。mysqldump 的命令列只有 option file 路徑；子程序移除密碼環境變數，使用隱藏視窗。stdout/stderr 原始診斷只在記憶體排空後丟棄，對外回傳固定錯誤碼。dump 發布前檢查憑證字串；若出現就刪除本張未完成檔並失敗。

char、inventory 為 MyISAM。每次 dump 明確使用 `--lock-tables` 並停用 `--single-transaction`，不能用交易快照代替鎖表。該鎖為 `READ LOCAL`，允許 MyISAM concurrent insert。每張表為獨立 mysqldump 呼叫，取得各自鎖表期間的持久化資料，跨表同一時間點的一致性需在列明寫入者已停寫期間執行；本腳本不控制服務、停寫或還原，也不證明最後記憶體進度已存妥。使用帳號需具備列明表的 SELECT／LOCK TABLES，以及 dump 該表結構／trigger 所需權限。參數與鎖表語義來源：[MariaDB mariadb-dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)。

stdout 為單一 JSON：`schema=table-backup-v1`、`status`、`mode`、`tables`、`error`；每筆 table 含 `table`、絕對 `path`、整數 `bytes`、小寫 `sha256`。stderr 每張表一行摘要，適合另外導向人類日誌。成功退出 0；失敗非 0，保留並列出先前完成的表，刪除本張 `.partial`。`CLEANUP_FAILED` 表示暫存清理未完成，須由執行者檢查本次目錄。SHA256 供檔案辨識，還原驗證仍為後續工作。

```powershell
# 離線計畫：不讀憑證、不建檔、不啟動 client；bytes/sha256 為 null。
& .\ops\ro-stack\backup-tables.ps1 -Tables @('char','inventory') -OutputDirectory '.\plan' -DryRun
# 完整 mock：只使用人工憑證與模擬 mysqldump，不連 DB。
node --test .\ops\ro-stack\tests\test-backup-tables.mjs
```

測試專用 `-DryRun -MockMysqldumpPath <mock.mjs>` 透過隱藏 Node 子程序執行 mock，憑證為 `RO_BACKUP_MOCK_PASSWORD` 或隨機人工字串，暫存檔只在測試輸出目錄。狀態為 `MOCK_SUCCESS`；未提供 mock 的 dry-run 為 `PLANNED`。兩者皆不讀正式憑證。容量計畫及正式操作授權由既有部署流程處理。
