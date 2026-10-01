# G8L-101 Project Mirror V1：第一階段計畫

WORKLINE = G8L-101
OWNER_WINDOW = G8L-99 original
PRIORITY = BELOW_G95
CURRENT_PHASE = INVENTORY_COMPLETE_WAIT_DESTINATION
SOURCE_ROOTS_FOUND = 4 canonical roots + 2 exact recovery/config entries
TOTAL_ROOTS = 6
SOURCE_AUTHORITY_ROOTS = 2 (Web / Native)
PRIVATE_ASSET_ROOTS = 1
PRODUCTION_STATE_ROOTS = 1
DATABASE_BACKUP_REQUIRED = YES / NOT_STARTED
SECRET_LOCATIONS_COUNT = 23 pathname candidates / NOT_EXHAUSTIVE
GENERATED_REBUILDABLE_BYTES = 8801126275
OPTIONAL_BACKUP_BYTES = 64186551845
ESTIMATED_SOURCE_BYTES = 895821020
ESTIMATED_TOTAL_MIRROR_BYTES = UNKNOWN / INVENTORIED_FILE_COLLECTION_BYTES = 86427848945
RECOMMENDED_DESTINATION_LAYOUT = project/native/production/assets/database/evidence/manifests/recovery
COPY_TOOL = ROBOCOPY_RESTARTABLE_EXACT_LIST / NOT_EXECUTED
HASH_POLICY = SHA256 source/config/receipt; trusted asset manifest or SHA256 once; generated/cache excluded by default
RESUME_LEDGER = local evidence final/resume-ledger.jsonl
RESTORE_TEST = NOT_TESTED
G8L99 = CLOSED_UNCHANGED
G95_TOUCHED = NO
PRODUCTION_MUTATED = NO
BULK_COPY_EXECUTED = NO
READY_FOR_DESTINATION = YES
NEXT_REQUIRED = DESTINATION_ROOT
READY = YES
DONE = NO

## 已完成的盤點

2026-10-01 以限定根目錄的逐檔 metadata 盤點完成第一階段，未讀取大型檔案內容、未計算來源內容 hash、未跟隨 junction。四個 canonical 根目錄合計 86,427,446,140 bytes，另納入 MariaDB my.ini 189 bytes，以及現行 G93 final receipt 明列的六個外部驗收檔案 402,616 bytes。總計 660,076 個一般檔案、86,427,848,945 logical bytes，約 80.4922 GiB。這是掃描期間觀察值，沒有凍結來源，不能當成原子備份。

| 根目錄 | 檔案數 | logical bytes | GiB |
| --- | ---: | ---: | ---: |
| Web canonical | 88,437 | 9,247,291,560 | 8.6122 |
| Native canonical | 6,825 | 2,144,382,560 | 1.9971 |
| Private assets canonical | 529 | 104,114,619 | 0.0970 |
| Production | 564,278 | 74,931,657,401 | 69.7855 |
| MariaDB service config exact file | 1 | 189 | 0.0000 |
| G93 accepted evidence exact six files | 6 | 402,616 | 0.0004 |

來源根目錄與精確路徑、分層容量、23 個大於 100,000,000 bytes 的檔案、第一層大目錄及五個未跟隨的 reparse points，均在本機 final/inventory-summary.json。盤點無列舉錯誤。五個 junction 指向測試或 generated 用途，僅保留位置記錄，未讀取其目標內容。my.ini 是單一檔案範圍，沒有掃 MariaDB datadir。

## 分類與容量

| 類別 | 檔案數 | logical bytes |
| --- | ---: | ---: |
| A SOURCE_AUTHORITY | 24,561 | 895,821,020 |
| B REQUIRED_CONFIG | 445 | 3,970,831 |
| C PRIVATE_ASSET | 92 | 13,646,041 |
| D PRODUCTION_STATE | 134,493 | 3,316,257,389 |
| E DATABASE_BACKUP_REQUIRED | Separate export | UNKNOWN |
| F RECOVERY_EVIDENCE | 1,283 | 567,548,129 |
| G GENERATED_REBUILDABLE | 94,591 | 8,801,126,275 |
| H CACHE_TEMP | 12,372 | 8,642,879,677 |
| I LARGE_OPTIONAL_BACKUP | 392,216 | 64,186,551,845 |
| J SECRET_SENSITIVE candidates | 23 | 47,738 |

A+B+C+D+F 為初步核心檔案集合 4,797,243,410 bytes，約 4.4678 GiB。這不是完整災難復原容量。I 類尚未通過 owner 保留判定，也沒有刪除授權；現行與必要 rollback 契約指向的 payload，須完成精確 reference closure 後再升為必要項目。G/H 預設不複製，須有獨立恢復理由才納入選配。完整 mirror 需求含一致性 DB 匯出、私密設定、必要 evidence closure 與 manifest overhead，精確容量為 UNKNOWN。已盤點的所有一般檔案集合約 80.4922 GiB，另加上述未定項目。

分類先依敏感位置與目錄用途處理，根 .git 保留為來源，nested candidate .git 列入選配。歷史 manifest、predecessor payload 不因名稱含 provenance/manifest 就成為來源。current production manifest、accepted capability manifest、final receipt 使用明確引用升為 F，沒有改寫既有 manifest bytes。

## Git 與 dirty preservation

| Git root | HEAD | branch | refs | untracked |
| --- | --- | --- | ---: | ---: |
| Web | f4d4120d8a7c95e839257267ebc14d087a299cea | fix/post-exit-web-auto-v1 | 358 | 4,173 |
| Native | 2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1 | codex/g8l93-native-fixture-trace-source | 35 | 0 |
| Assets | 389dc9f9c37d62f76eacfdbba83a8d3a9bff1fad | release/ci824-m1-krm-assets-v1-metadata | 17 | 0 |

Web 為 dirty，Native/Assets 的 Git tracked state 為 clean。保留 .git objects、refs、tags、working tree、刪除狀態與必要 untracked 分類；.git/config 使用私密傳輸。GIT_OPTIONAL_LOCKS=0 用於盤點。現行已接受的 Web 3b51746a、Native 5b8c789e、Assets 591f755f 三個 commit 均在各 canonical Git object store 找到。正式 copy 前重新取得 Git 身分與 refs，完成後核對 refs 與 git fsck；這一階段沒有執行 fsck，也沒有宣稱 Git 備份驗證 PASS。來源的 worktree 登記含絕對 C 路徑，需於離線恢復時核對，不能在現有 canonical root 上自動修理。

## 資料庫與現行備份機制

GhostIslandROMariaDB Running，MariaDB 12.3.3，127.0.0.1:3307，datadir 位於 C:/Program Files/MariaDB 12.3/data。沿用現有 rathena_local 帳號作限定 metadata SELECT，沒有讀取玩家資料列、匯出、鎖表或 SQL mutation。可見 26 個非系統 schema、1,134 個 table。既有帳號看不到的 schema 與管理權限為 UNKNOWN。

Production import 設定確認 login/char/map 為 ragnarok，log 為 ragnarok_log。兩者 engine estimated bytes 分別為 427,183,513 與 33,277,796。全部可見 schema engine estimated bytes 為 477,078,552。information_schema.DATA_LENGTH + INDEX_LENGTH 是 engine 估算，不能作 dump 檔案大小或實體容量。正式 schema 含 MyISAM 與 InnoDB，single-transaction 無法保證 MyISAM 一致性，需合法協調的寫入鎖定或其他已驗收一致性機制；本線於 G95 ACTIVE 時 DEFER 此步驟。

mariadb-dump.exe 已存在。canonical ops/server-reliability/config/backup/backup-daily.ps1 是 Phase 2 template，以 GI_RELIABILITY_APPLY gate 控制，使用 single-transaction 且僅列 ragnarok。backup-policy.md 的 log schema 說明與當前 import 設定不同，不能直接套用。所列 ProgramData reliability/services、identity、backup/staging、textfile/backup.prom 及 bin/restic.exe 均未找到；指定 GhostIsland/MariaDB/ragnarok 名稱的排程未見 backup task。其他命名或外部備份機制為 UNKNOWN。沒有啟用模板、安裝工具或建立排程。

DB backup plan 保留 schema/data/views/triggers/routines/events，並以私密流程保存帳號與 grants 的恢復方法。測試 schema 另作選配保留審查，不自動刪除。需取得有合法權限的 consistent export、出口 SHA256、receipt、容量與離線恢復驗證後，才能宣稱 DATABASE_BACKUP_PASS。

MariaDB primary reference：官方 mariadb-dump 文件之 --single-transaction 說明，2026-10-01 核對；原始 URL 與短來源記錄在本機 mariadb-consistency-reference.json。本計畫不修改舊 Reliability owner 的 Phase 2 模板。

## 目的端與分批 copy

推薦 E:/GhostIsland-Mirror，尚未取得使用者指定，因此 DESTINATION=null。E 現有可用 499,988,598,784 bytes；若加入本次已盤點全部 bytes，尚餘 413,560,749,839 bytes，超過 100 GiB reserve。這項算式未包含 DB 匯出、metadata 與後續 closure。D 現有可用 126,690,164,736 bytes，加入全部集合後不足 100 GiB reserve。採取哪一個目的地仍由使用者指定。

目的端八個主要目錄為 project/native/production/assets/database/evidence/manifests/recovery。G93 六個 exact evidence 放 evidence/g93-formatter-v2-20261001；my.ini 私密放 database/service-config。source 端保持原路徑。

46 個 PLANNED_ONLY 批次均限制 5 GiB / 100,000 files；其中 generated/cache 預設 EXCLUDE、歷史資料待 owner review、J 待 private/encrypted protection、Production governance 或 KRM state 待 G95 terminal。batch id 並不代表 copy 已授權或已執行。

既有 storage-budget-guard.mjs 只支援 seal/build/test/worktree，mirror 尚未接線。DESTINATION 指定後，同線先補齊 versioned mirror preflight 與 exact batch plan，保存實測 free space、output + temporary bytes、重複 hash budget 的檢查結果，符合 storage-growth-containment-v1.md 後才 copy。不得冒用 seal/build 或對鏡像宣稱現有 guard PASS。舊 sealed bytes 只在明確保留契約下原樣鏡像，不新增 predecessor 封裝，不刪原件，不修改其 manifest/journal。

Robocopy 使用限定精確清單、restartable /Z、有限重試與單一低 I/O stream，先 dry run。/E 只用於已完整列舉與分類的安全範圍，混合 Production 不以整個目錄批次掃入。禁止 /MIR、/PURGE、/MOV、/MOVE 與目的端自動刪除。SOURCE/CONFIG/RECEIPT 按 SHA256；large immutable asset 先核對可信 manifest，否則 hash 一次；generated/cache 預設 skip。J 在確認私密權限或加密後才讀取內容，值不進 Git、report 或 ledger。

每批先確認來源 metadata/Git 身分仍符合 plan，複製後比對 count/bytes/hash 與來源穩定性；來源改變或不一致列 PARTIAL，更新批次版本後最多三次續傳。copied、verified 初值全部 false，destination 全部 null。中斷後只續傳尚未 verified 或已改變項目。副本成功後源檔仍保留，沒有 source move/delete 或服務設定變更。

## 恢復地圖與結果

本機 final/restore-map.json 分列 Git、Prod config、assets、DB、private secrets、runtime rebuild、junction，以及每層驗證要求。恢復先在獨立離線目錄，未取得合法測試 runtime 授權前不建立第二套 login/char/map。禁止覆蓋 Production。mirror、DB export、restore test 都尚未執行。

2026-10-01 live deployment metadata 顯示 lease=ACTIVE、fence=17、pending=G95_V2_GLASS_20261001T080312Z_e1f91d02。本線不變更 G95 權威狀態。這項讀取不等同 G95 Browser/finalize 驗收。

## 本機證據與重跑

本機 evidence 根目錄：
C:/Users/Administrator/.codex/visualizations/2026/10/01/01a0f508-b4d1-73f3-9dca-048ab9d65cd0/g8l101-project-mirror-v1-20261001

canonical 證據為 final/inventory-summary.json、final/resume-ledger.jsonl、final/batch-plan.json、final/inventory-config.json、final/restore-map.json、final/sensitive-locations.json、database-inventory.json、runtime-metadata.json、accepted-source-presence.json。初版 metadata 保留供稽核；final ledger 按修正後分類及 canonical reference 推導，未再次掃描 Production。敏感候選為 pathname heuristic，含保守列管及 fixture false positive，沒有完整秘密內容稽核；實際秘密總數為 UNKNOWN。

以 scripts/project-mirror-inventory.mjs --config <final/inventory-config.json> --output <new-local-evidence-directory> 重跑唯讀盤點；不會 copy/hash source contents。輸出必須在 source scopes 之外，不可覆蓋既有 ledger。測試 9/9、語法檢查 PASS。Git 只加入本線三個新檔，使用既有 worktree，不建立新工作副本。

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪為限定目錄的唯讀檔案 metadata、資料庫結構盤點與恢復設計，未偵錯或改動 runtime control-flow。
DEBUG_TOOL_EVIDENCE = 本機 final inventory、database metadata 與 restore-map；source contents hash 與 bulk copy 均未執行。
DEBUG_TOOL_CHECK = PASS sha256:a1c0d7ffe0f5246c
