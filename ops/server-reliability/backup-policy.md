# PC9 備份與還原來源契約 V1

WORKLINE = PC9_BACKUP_RESTORE_MIGRATION_V1 / BACKUP_ENGINE
OWNER = G31
CURRENT_PHASE = SOURCE_AND_FILE_FIXTURE
MIGRATION = OUT_OF_SCOPE
G31_OBSERVABILITY_INSTALL = HOLD
ACTUAL_BACKUP = NOT_RUN
ACTUAL_DATABASE_RESTORE = NOT_VERIFIED
DB_METADATA = PASS_READ_ONLY_MIXED_ENGINES
GLOBAL_LOCK_AUTHORITY = AUTHORIZATION_REQUIRED_RELOAD_NOT_PROVEN
PGP_SIGNATURE = NOT_VERIFIED
NATIVE_EXECUTION = LOCKED_PENDING_PC_EXECUTION_PACKAGE

使用者要求優先保護玩家資料，資料搬家暫停。來源、Production、DB、Git common dir維持原路徑。G102 owns既有GUI，G31只提供backend。本版原始碼與fixture不構成正式備份、加密實測或DB還原驗收。

## 最小入口與 GUI 契約

入口 `ops/server-reliability/config/backup/backup-runner.mjs`，相容入口 `config/backup/backup-daily.ps1`。來源branch `codex/g8l31-adoption-readiness-v1`，baseline `ee9832a70eecbf3783701397f30b425194f3d79c`；本文件的containing commit是新backend source ref，PC交付回報另列exact SHA。GUI須pin該SHA，不能直接追branch HEAD。

`node <runner> --plan <protected-plan.json>` 預設dry-run，只回stdout JSON。相容入口使用 `-Plan <path>`。預留 `--execute --ack PC9_BACKUP_EXECUTE_V1`，PS入口 `-Execute -Ack PC9_BACKUP_EXECUTE_V1`；目前native admission無條件停於PC執行包審查鎖，不能藉旗標執行備份。CLI不能注入fixture transport。

每次呼叫是一個foreground子程序。GUI最多啟動一個dry-run程序；以process exit及完整stdout單一JSON判定完成。exit0只表示dry-run完成，或component fixture成功；exit2表示BLOCKED/FAILED。沒有resident job、job ID service、進度poll、取消/resume或persistent status endpoint。GUI關閉不得宣稱取消成功；目前只開放短dry-run，backup/restore執行按鈕禁用。未來真實job的關閉、取消與殘留處理須經PC執行包驗收。

唯讀receipt讀法：`<target root>/manifest.json`，在輸出目錄的repository外。Reader限制16MiB，以UTF-8 JSON讀取，拒絕unknown schema及不合法型別。僅有component fixture生成過此格式，Production目前沒有此receipt。檔案缺失顯示NOT_RUN；格式錯誤顯示UNKNOWN/READ_ERROR；不從檔案年齡、目錄存在或舊manifest推導成功。沒有live status檔，不定期掃磁碟。

stdout與receipt schema `backup-run-v1`：

| 欄位 | 型別／空值 | 語意 |
| --- | --- | --- |
| id / sourceSha | string或null | 輸入無法解析時null，sourceSha是40hex |
| mode / evidenceClass | string | DRY_RUN/EXECUTE；NATIVE_TOOLS/FILE_FIXTURE_ONLY |
| status / error | string／string或null | DRY_RUN/COMPLETED/FAILED/BLOCKED；error只含固定代碼 |
| startedAt / completedAt | ISO string／ISO string或null | 未完成時completedAt=null |
| backup / restore | string | NOT_RUN、FILE_FIXTURE_PASS等；restore固定NOT_VERIFIED |
| retention / offsite | string／boolean | OFF／false，E/D/C均LOCAL_ONLY |
| consistency / cleanup | string | 不把一致性未知或清理失敗標PASS |
| capabilities | object，3 boolean | nativeBackup/databaseRestore/persistentJobStatus目前全部false |
| targets | array，空array合法 | kind/root/locality/status/bytes/sha256/startedAt/completedAt |
| target bytes / sha256 | 非負safe integer或null／64hex或null | 未驗證時null，bytes單位byte |
| target時間 | ISO string或null | 每目的地開始、完成獨立記錄，失敗完成時間null |
| artifacts | array，空array合法 | kind/snapshotId/sha256/bytes/files/payload/metadata/integrity/consistency/destinations |
| payload / metadata | object或null | DB SQL size/hash與engines/tableCount/estimatedBytes；server為null |

`targets.status`為NOT_RUN/COPYING/HASH_VERIFIED/FAILED。部分分送失敗時保留已驗target，整個job FAILED。HASH_VERIFIED僅表示closed repository檔案相同。fixture成功固定FILE_FIXTURE_ONLY/FILE_FIXTURE_PASS，GUI必須明示fixture。實際加密由restic提供，fixture未驗證加密。回報不保存SQL、帳密、private key或protected config內容。

## 精確備份 plan

`backup-plan-v1`必填id、sourceSha、scope(database/server/both)、stageRoot、maxDumpBytes、maxArtifactBytes、destinations。DB固定127.0.0.1:3307及ragnarok；本component V1只支援單schema/InnoDB，fresh metadata已確認MyISAM及正式LogDatabase，因此不得用作完整正式DB backup。Main+Log一致性執行包須另准入。每個destination必含absolute root與locality=LOCAL_ONLY。

目的地鎖定為以下base加唯一run id，均須不存在，不能重用/覆寫舊backup：

| 類別 | E | D | C |
| --- | --- | --- | --- |
| Database | E:/GhostIsland/Backups/Database | D:/GhostIsland/Backups/Database | C:/GhostIslandBackups/Database |
| Server | E:/GhostIsland/Backups/Server | D:/GhostIsland/Backups/Server | 無 |

工具欄 `tools.{dump,client,restic,storageGuard}`含absolute path/sha256；protected env沿既有GI_MARIADB_USER/GI_MARIADB_PASSWORD與RESTIC_PASSWORD或RESTIC_PASSWORD_FILE。不印env、不讀秘密找捷徑。未核實credential custodian與ACL前禁止實際backup。

DB只dump一次，記錄SQL payload hash/bytes。restic建立全新加密repository、backup、check --read-data，最後對封閉repository完整精確file manifest逐檔copy。各目的地encrypted bytes及manifest digest相同，不重新dump、不使用不同加密key重新打包。每個bundle的repository外放安全receipt。SERVER採獨立repository分送E/D。

serverFiles必含absolute path、bytes、sha256、category。只接受exact files，不以整份runtime遞迴copy代替清單；必須有runtime/configuration/private_assets/release_receipt四類。前後hash驗證檔案穩定，完整性仍需原owner審查。排除backup自身、node_modules、工作測試副本、predecessor-evidence及transaction tree；只排除明確中間物，不能把unknown或protected視為可省略。

G99沿用terminal checkpoint `8398055dfeee1d9166c5ffe17be0a5bd5564d347`之final bounded closure：5依賴、17檔全部保留，safe removal0；Native/private asset分類保留。此結論不提供完整Production restore清單。本輪不重開分析、不刪資料。2026-10-03 PC盤點Production到100000筆仍partial，總量UNKNOWN，因此server exact manifest與總容量待owner供給。

## 官方 portable 工具決策包

現有MariaDB dump/client FileVersion12.3.3.0，exact paths `C:/Program Files/MariaDB 12.3/bin/mariadb-dump.exe`與`mariadb.exe`。既定restic path/PATH/環境指定均未找到binary，僅就該查核範圍判定缺失。

建議沿既有version lock採restic0.19.1 Windows amd64，主機X64。[官方release](https://github.com/restic/restic/releases/tag/v0.19.1)、[官方免安裝及驗證流程](https://restic.readthedocs.io/en/stable/020_installation.html)。2026-10-03 [官方release API](https://api.github.com/repos/restic/restic/releases/tags/v0.19.1) metadata與SHA256SUMS該列一致：

- archive `restic_0.19.1_windows_amd64.zip`，11237567bytes，SHA256 `da948ad707ed690426473aaba2046cd61f8f90f6f0e7dab6be0d5796531de67d`。
- SHA256SUMS，2503bytes，SHA256 `fb520966ee01d2a3d4219c66762c66efa56300833b6f639f36082b7462f91cb8`。
- SHA256SUMS.asc，833bytes，SHA256 `649f3a48d322c3d7a457ef58e2dc4c5094b1f823192cdbac3f092ea23e194d9a`。
- PGP fingerprint `CF8F18F2844575973F79D4E191A6868BD3F7A907`，已找到現有 `C:/Program Files/Git/usr/bin/gpg.exe`，實測GnuPG2.2.41/libgcrypt1.9.4，未安裝新dependency。簽章驗證仍NOT_VERIFIED。

擬工具root `C:/ProgramData/GhostIsland/reliability/bin/restic-0.19.1`，尚未建立；download/extract上限96MiB是提案預算，exe大小/hash未知。需先PC准入portable工具與信任證據。官方release published_at=2026-07-05T08:13:33Z。現有GPG小型驗證入口 `config/backup/verify-restic-checksums.ps1` 保留3次FAIL與exact cleanup receipts；只下載公開key/SUMS/asc，沒有exe。第三次完整候選證據：舊primary 7BC3013F8489FADC424A07B9141138DDA3E45D66與其sub被revoked；expected primary與sub 07C478580126F4E4006FABA1D5FC2ACF4043FDF1均validity='-'、expiry空，creationEpoch1414865343=2014-11-01T18:09:03Z。這不支持expected key失效。

確切root cause是原候選判斷 `taskPrimaries.Count -ne 1` 把多key官方container拒絕，早期又對歷史revoked primary過早中止。完整key hash e4f09134173fdd60ece4454d30e38459d172f3ea9a97b32a37324b4f0515a289。source已有unique-current-primary初步最小修正，尚未重驗。PC要求下一版只選pinned primary及其subtree，最終VALIDSIG綁回expected primary，拒BADSIG/ERRSIG/REVKEYSIG/EXPKEYSIG。這個後續修正與驗證停在方案，沒有第4fixture。現有3輪都在verify前中止，因此VALIDSIG/status-fd/簽名creation timestamp NOT_MEASURED，不能虛構PGP PASS；沒有改時鐘或忽略revocation。

## DB唯讀 inventory 與一致性

已獲PC准入並執行兩個固定metadata SELECT，沿 `collect-db.mjs` 採用的 `createSqlReader`，exact custodian為 `scripts/lib/player-scenario/farm/authority.mjs:33`，只從canonical runtimeRoot/secrets.json讀databasePassword，child MYSQL_PWD、10秒timeout、windowsHide。沒有輸出秘密、玩家rows、dump或寫入。metadata輸出 `db-metadata.json` 留PC evidence root，schema coverage只證明此principal可見non-system schemas，完整性未驗。另列未來exact無defaults command契約：

`--no-defaults --host=127.0.0.1 --port=3307 --protocol=tcp --user=<protected user> --batch --skip-column-names --execute=<fixed SELECT>`

固定SQL先SELECT VERSION()，再：

`SELECT TABLE_SCHEMA,COALESCE(ENGINE,'VIEW'),TABLE_TYPE,COUNT(*),COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys') GROUP BY TABLE_SCHEMA,ENGINE,TABLE_TYPE;`

fresh server version=12.3.3-MariaDB；ragnarok InnoDB45/426622976估計bytes，MyISAM57/511385；ragnarok_log MyISAM10/33277928。兩正式schema共112 base tables、460412289估計bytes，不能等同SQL bytes。其他test_*全部排除backup提案且不刪除。Main/Log authority為 `ops/ro-stack/stack.config.psd1:9` 的MainDatabase=ragnarok與:10 LogDatabase=ragnarok_log，ro-stack.ps1:100–101/312消費兩者。現有單交易source會在MyISAM前STOP。routine/event/trigger及可見scope完整性尚未驗。

PC額外准入的exact SELECT PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES WHERE REPLACE(GRANTEE,CHAR(39),'')=CURRENT_USER()只回USAGE，global RELOAD未證，AUTHORIZATION_REQUIRED。沒有查其他principal、SHOW GRANTS、root或改GRANT。既有reader WRITE_KEYWORDS會將此scalar REPLACE誤判為write；本輪依exact SQL授權沿same custodian/client/env直接固定兩條statement，10s/1MiB上限、不修改共用helper。另已准入Main/Log MyISAM metadata query，57+10張含login/char/inventory/cart_inventory/storage/guild_storage，不能當static-only省略。只查table metadata，玩家rows=0。safe evidence `db-permission-metadata.json`，role/global權限完整性未驗，當前STOP global-lock runtime路線。

dump使用positional schema，含single-transaction/quick/routines/events，移除--databases，避免自動CREATE DATABASE/USE目標。defaults不參與exact選項。InnoDB snapshot仍需DDL操作約束，現況DDL排他未驗，consistency回INNODB_SNAPSHOT_DDL_NOT_VERIFIED。[MariaDB官方dump契約](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)。restic完整pack檢查採check --read-data；hash同份與真實還原分開。[官方repository檢查](https://restic.readthedocs.io/en/stable/045_working_with_repos.html)。

## 容量及真實還原前置

PC已准入最小backup容量operation：source c97942be58b3835fad2c037f04528a9fd676cf8e/ref codex/pc9-backup-capacity-v1，guard blob67812e8a7f9d7fe5dcf0acd52ee5fb5f74cf7972。shared exact guard讀取可供本backend釘hash使用，沒有copy三個guard檔到本patch。每volume完整批次計畫，全部server+DB+temporary峰值一起計費，不拆小plan；UNKNOWN bytes BLOCK。D此次PC readback126690160640bytes，減100GiB reserve剩19315978240bytes；5GiB新增/256MiB槽內duplicate門檻仍有效，沒有例外。capacity PASS不解鎖native執行。

優先DB-only首份：SQL upper=S，closed encrypted repo upper=R；E需要S+2R+temporary，D/C各R；成功後清自己的staging，E/D/C backups保留。server另單job，exact完整清單與bytes仍UNKNOWN。以上為容量公式，實際S/R尚未量測，不能視為preflight PASS。

重用 `ops/server-reliability/isolated-restore-adapter.mjs`與`restore-test-spec.json`。現有admitted transport只有TEMP_FILE_FIXTURE，16MiB上限；ISOLATED_GUEST及真實SQL transport NOT_ADMITTED。本輪不重跑已有效的18案，也不把file/hash fixture升格DB restore PASS。

重用existing `isolated-restore-environment-plan.json`，VM名GI-Restore-Lab01、actualHost=NEEDS_USER_DECISION、guest內127.0.0.1:13307、MariaDB12.3.3、event_scheduler OFF、無NIC/Production mount/secrets。guestRoot=D:/GI-Restore-Lab/<RUN_ID>，輸入X:/approved-readonly-backup-media/<BACKUP_ID>；D/X指guest volume。既有actual VM evidence=UNKNOWN，未重新掃描或啟動guest。transport仍G8L97 ISOLATED_GUEST NOT_ADMITTED。80GiB guest OS+data是既有提案下限，實際capacity須SQL/data/index工作量；現行5GiB新輸出限制無VM例外，需已有合法guest或PC明列host/capacity准入。隔離guest才容許原名ragnarok/ragnarok_log CREATE/USE；任何Production3307/schema import禁止。真實PASS需要實際DB匯入、integrity/schema/query baseline與cleanup receipt，hash-only不算。

## 供 PC 交付核准的最小一致性執行包

提案ID=PC9_G31_DB_FIRST_V1；尚未准入或執行。優先單次Main+Log global-lock logical dump，來源command為下列固定參數；password只由既有custodian送child MYSQL_PWD，argv不含password：

```text
C:/Program Files/MariaDB 12.3/bin/mariadb-dump.exe
  --no-defaults --ssl=OFF --protocol=tcp --host=127.0.0.1 --port=3307
  --user=<approved-existing-backup-principal>
  --quick --routines --events --hex-blob --max-statement-time=5
  --lock-all-tables
  --result-file=E:/GhostIsland/Backups/.staging/PC9_G31_DB_FIRST_V1/main-log.sql
  --databases ragnarok ragnarok_log
```

本機12.3.3.0 --no-defaults --help已確認lock-all-tables/max-statement-time/result-file/databases；不加help未支持的connect-timeout。max-statement-time=5為server per-statement提案，不當成全job或global-lock硬保證。matching官方契約：lock-all-tables關閉single-transaction及lock-tables，全server全域讀鎖持續整次dump。影響其他test_* schema寫入及玩家DB寫入/commit；遊戲端timeout及玩家體感NOT_MEASURED；不把兩個輸出schema限制誤當鎖範圍。[官方global dump lock](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)、[global read lock語意](https://mariadb.com/docs/server/reference/sql-statements/administrative-sql-statements/flush-commands/flush)。

| 路線 | 最小操作／影響 | 決策 |
| --- | --- | --- |
| 單次global-lock dump | 1 dump process；全DB寫入暫停，服務保持存在 | 建議候選，須user允許有界寫入暫停及PC前置准入 |
| 停服務maintenance後dump | 停所有DB寫入者，再dump/啟回/玩家驗收 | 額外服務authority與停機授權，現階段不選 |

重用既有impact plan時間提案：acquisition目標5秒，啟動後25秒開始中止，global-lock目標上限30秒，35秒釋鎖仍無proof則FAIL/PC處置。實際首次dump耗時、長running交易、連線中止至server釋鎖時間全部NOT_MEASURED，不能承諾30秒一定完成。最小控制是captured PID+creation time、outer deadline與SQL成品bytes監測；只中止本dump，禁自動重跑、禁止殺其他session。退出後必須證明owned dump connection已消失及write-block解除；未有session identity/lock readback契約前不能執行。另一session的UNLOCK TABLES不釋放本dump session locks，[官方session ownership](https://mariadb.com/docs/server/reference/sql-statements/transactions/lock-tables)、[global lock release](https://mariadb.com/docs/server/reference/sql-statements/transactions/transactions-unlock-tables)。

byte提案硬cap：SQL S=1073741824，closed repo R=268435456，receipt/scratch=1048576；E peak S+2R+scratch=1611661312，D=269484032，C加portable96MiB=370147328。各槽完整批次一份backup plan，不把工具、server、DB拆小plan規避；本輪server未知，首份只允許DB-only，server另待有完整容量計畫的後續批次。這些是停止上限，不代表實測大小或壓縮率保證。R超256MiB必須停止，不能copy後才申請duplicate例外。需後續執行來源實作持續cap監測；目前V1只有成品後size檢查、native鎖，不能宣稱硬cap controller已上線。

權限未證下，後續source-only最小方案限現有backup-runner.mjs/test-backup-runner.mjs及必要一小lock-controller adapter，預估3檔220–320行，fakeclock/fakechild測Main+Log、ownPID/creation/session、25sabort/35s未釋鎖FAIL、連續caps、nooverwrite/partialFAIL；沒有Production測試或新DB。真實路線missing RELOAD/user lockreceipt/ownsession readback任一即BLOCKED，不從所有rathena_local sessions猜owner。方案交PC，原型不作整條工作線完成。

staging ACL只SYSTEM/Administrators，SQL明文只留該新private staging；exit非0/超時/超cap/釋鎖未證時整job FAILED，不標成功、不分送、不prune。清自己的SQL需owned process已退出/檔案close，不能刪foreign檔。加密repo及E/D/C verified artifact/manifest在成功後保存；中止後有界保留已產生encrypted partial與receipt，待PC分類，不以age刪除。encryption password custodian與global RELOAD/backup權限NOT_VERIFIED，不新grant或造credentialstore。

global dump使用--databases會產CREATE/USE，只能進既有隔離guest原名ragnarok/ragnarok_log。V1 positional single-schema路徑仍fail closed，不能混用本提案。真實restore前已有合法guest/transport、matching binaries、capacity、isolated schema permissions及事件排程OFF需全部准入；目前actualHost未定，這仍是實際還原阻擋。

若PC需要確定MyISAM表角色，新增readonly提案只取metadata，不執行：
`SELECT TABLE_SCHEMA,TABLE_NAME,ENGINE,TABLE_TYPE,COALESCE(DATA_LENGTH+INDEX_LENGTH,0) FROM information_schema.TABLES WHERE TABLE_SCHEMA IN ('ragnarok','ragnarok_log') AND ENGINE='MyISAM' ORDER BY TABLE_SCHEMA,TABLE_NAME;`
另須PC准入existing backup principal global RELOAD等privilege與session/lock只讀readback。Main+Log表/engine/name/migration與backup-time固定aggregate baseline完整性要記入backup manifest，不能拿restore時現在Production的值當baseline。這些額外SQL尚未執行。

## 驗證、review與停止線

14/14原component cases PASS；新CLI型別/null測試與修改後no-defaults相關測試2/2 PASS，合計15 unique cases，不重跑其餘已有效測試。涵蓋dry-run/ack/capacity-before-write、單dump三份hash、本機分類、非InnoDB、dump/check失敗清理、既有target保留、exact server categories、source drift、repository active lock、partial copy/receipt。mock SQL與fake repository，證據FILE_FIXTURE_ONLY，沒有真實restic加密或DB import。PS7 parser與PS5.1 default dry-run入口PASS。GPG三輪FAIL保留，不列入PASS counts。

fixture先經canonical storage guard保存4MiB upper plan/receipt，測試樹finally清自己的case，最外層只移除empty directory。本輪曾有外層recursive shell cleanup被自動policy拒絕，未執行該命令；已改為test內精確case清理及empty-root rmdir，沒有繞過刪除邊界。

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 非C即offsite、首次restore前prune、--databases | FIX_MINIMAL | 舊模板確定存在，已移除/修正 |
| partial copy缺每target狀態 | FIX_MINIMAL | fixture重現，保留已驗target並整job FAILED |
| 多primary keycontainer判斷與PGP驗證 | FIX_MINIMAL | source初步修正已保存；後續pinned subtree/VALIDSIG驗證依PC停在方案，未有PGP PASS |
| restic工具、MyISAM一致性、真實restore transport | RETURN_TO_USER | PC統一准入，需dependency/全域鎖/隔離權限 |
| GUI job framework、migration、全面review | NO_FIX | 本輪不需要，原需求已縮減 |

工具registry由PC owns，本輪未改。source prototype完成與DEBUG_TOOL registry准入分開；最後報告附GAP proposal/check結果。backup/restore執行包未准入，整條工作線維持NOT_DONE。沒有Production mutation、服務操作或新增dependency。
