# 單項部署流程 v2（deploy skill v2）

來源：使用者 2026-10-15 02:06 核准 astra-deploy-skill-v2-review-run RESULT.md 可貼版本；摘要在 AGENTS.md「單項部署流程」。
RETURN_TO_USER 項目（開機 ALTER guard、launcher Force／MAP_READY）不在本文件，見 G8L-230／G8L-231。
G8L-231 來源候選已補上排程安全重啟工具，操作與離線證據界線見 [map 重啟工具](g8l-231-map-restart.md)；正式採用及停機驗收另記。

正式機根目錄 PROD＝`C:\Users\Administrator\ghost-island-production\ro-stack`。項目對照：靜態檔寫成「來源 → PROD 路徑 → URL」，dashboard 只從 `PROD\ops\ro-stack\dashboard\`（webRoot，URL `/`、`/admin/…`）與 `PROD\public\`（publicRoot，URL `/ro/…`）提供檔案，review 目錄（web-publication-review）不是正式機；dashboard 後端 mjs 在 `PROD\ops\ro-stack\`；Native 在 `PROD\.local\ro-stack\rathena\{map,char,login}-server.exe`；battle conf／NPC 要寫明生效的設定檔（`rathena\conf\battle\*.conf`，`conf\import\battle_conf.txt` 覆寫）、NPC 腳本路徑與載入方式（`@reloadbattleconf`／`@reloadscript` 或重啟 map）；DB migration 只 dump 被動到的表。
一次只上一項。人列出檔案與表；相依檔共同部署、共同恢復。來源為正式現況加本項增量。

1. 列清單：每檔／表寫精確目的地、增改刪、理由、相依組合及載入方式；原本不存在記 ABSENT。操作維持在清單內。
2. 確認來源：記完整 commit、來源增量及各產物。Native 建置嵌入 rev，記 exe SHA256、dirty、建置時間與必要來源增量參照。舊來源不足寫 UNKNOWN；正式基線無法確定時停報。
3. 確認啟停：停機前記命令列、PID、session、launcher／排程、工作目錄及環境變數名稱與映射，機密只記名稱。改啟動方式時逐項核對並保留原腳本全部環境變數與旗標；Dashboard 依第6步啟動，其他服務沿用正式啟動方式，記自動重啟設定及手動啟動指令。session 0 由同 session helper 優雅停止；行程環境未直接量測就明記。
4. 備份：候選先齊備；只備份列明檔案至 <id>/prev/<原相對路徑>，確認可讀。SQL 只 dump 受影響表；dashboard 啟動 SQL 尚在時，暫時加備份列明的 18 張表，含 inventory。SQL 同時列恢復方式；整表覆回先處理其他寫入者。
   DB 備份只呼叫 `& .\ops\ro-stack\backup-tables.ps1 -Tables @('char','inventory') -OutputDirectory '<id>\db' -MysqldumpPath '<MariaDB bin>\mysqldump.exe'`，表名改為本項完整清單；確認 `$LASTEXITCODE -eq 0` 才接續，JSON 記路徑、bytes、SHA256，憑證由腳本讀取。
   char／inventory 以 `--lock-tables` 備份；單一快照：一次 mysqldump 以 --lock-tables 鎖住全部列明表，產出一份 tables.sql，詳見[腳本用法](../../ops/ro-stack/backup-tables.md)。
5. 換上：exe 先確認優雅停止、PID退出、埠釋放及自動啟動未搶先，再換檔。其他檔按相依順序切換。部分失敗恢復已動範圍並記結果，已停服務用舊版原方式啟動；SQL依預定恢復方案處理，然後停報。
6. 啟動：只啟動／重啟本項所需服務；純瀏覽器檔按既有載入方式生效。CanonicalDashboard 排程、`deploy-dashboard-checkpoint.ps1` 與單項部署的 Dashboard 重啟步驟一律經 `dashboard-service.ps1 start`，保留全部設定，排程直接啟動 node 的方式停用。換 map 後立即確認新行程，未自動啟動就啟動 GhostIslandRO-CanonicalMap；等原launcher結束再啟動，並核對唯一實例。停止失敗就停報。
7. 確認上線：限既定等待時間，查正確路徑、新PID及埠OwningProcess；3307、6901、6122、5122、8788記現況，/api/health須回ok:true。map另查本次connected；列出正式機應運行的全部程序與排程，逐一記預期與實測狀態，無法觀察記UNKNOWN，無關服務原有異常另列。
   執行啟動後驗證腳本，依獨立必要變數清單核對實際程序環境的名稱；清單涵蓋 `GOOGLE_*`、`DISCORD_*`、`PA_*`、`WEB_EXPERIENCE_*`，含 `PA_NATIVE_SUPPLY_POLICY_ENABLED` 與 OAuth 所需名稱，僅記名稱、絕不印值。少任一必要名稱即部署 FAILED，回滾上一項；此檢查屬確認上線，適用第7步，不受第8步 smoke 不擋部署條款豁免。
8. 只測本項：功能測試獨立，換map加測一次傳送。GM建立測試條件，玩家權限驗證使用流程。smoke不擋部署，功能失敗另列缺陷，服務存活時往前修。
9. 紀錄與回報：第一行列不確定事項；記id、清單、來源／建置紀錄、備份、實際啟停時間、新PID、在線與功能結果及恢復結果。僅完成換檔時照實記階段。

回滾：部分換檔失敗依第5步處理。確認本項服務掛掉、起不來，或第7步缺少任一必要變數名稱時，標記部署 FAILED，恢復上一項的本項相依檔案與啟動設定；Dashboard 維持經 `dashboard-service.ps1 start` 啟動。資料庫按已列相容／恢復計畫處理。監測失敗先核實。恢復未完成就保留備份並明記。

產物SHA256僅作本項來源紀錄與辨識。維持單項範圍，不增整包驗證、全專案SHA比對、歷史全面追查或smoke關卡。密碼以名稱表示；視窗隱藏，helper完成後清理本次臨時工作。

## v2 補充
- 停報：無法確認部署內容是「正式現況＋只有本項」就停止並回報，不重建另一套替代。
- 備份 18 張表含 inventory；char、inventory 為 MyISAM，START TRANSACTION 不保護。
- session 0 的 map 優雅停止：建臨時排程任務於 session 0 送 Ctrl+C；無論該步成功或失敗都刪除該臨時任務，再確認 PID 退出、5122 釋放。
- 換 exe 後等 `GhostIslandRO-CanonicalMap` 狀態 Ready，立即 `Start-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap'`；確認 5122 listening 才報成功。
- health 用 `/api/health`（`/health` 為 404），核對完整 exe 路徑、新 PID、各埠 OwningProcess、本次 map connected 日誌。
- 建置：MSBuild 傳 `/p:DefineConstants=SVNVERSION=git_<完整commit>_dirty<0|1>_<UTC>`；本次部署 record.json 記來源 commit、建置 commit、dirty、建置時間、產物 SHA256。
- 不追查舊 exe 的來源；舊來源不足寫 UNKNOWN。
