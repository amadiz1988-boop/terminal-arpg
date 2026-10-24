# 開機一次性恢復（方案 B；安裝尚未執行）

## 行為與邊界

```text
SCM 自動啟動 MariaDB（安裝前置，不由本入口啟動）
  → 3307 listener 在限時內就緒
  → login-life.ps1 -Action start
  → restart-group.ps1 -Action resume -Foreground（char → gate → map）
  → CanonicalDashboard 按需啟動 → 排程本次完成且 exit 0
  → dashboard-service.ps1 health
```

- 一個 BootTrigger、預設延遲 30 秒；延遲不是 readiness 保證，真正 DB gate 預設 180 秒。
- 每步開始前檢查 `.local/ro-stack/boot-autostart.hold`；有任何檔／資料夾占用此路徑都 hold。DB 等待中也檢查。hold 只擋尚未開始的步驟，不取消已在途 helper、不停止服務。
- 預設每個 helper 最多等 180 秒；Dashboard 排程等 180 秒，之後 health helper 另有 180 秒。任一步失敗就 exit 1，不啟動後續步驟、不自動 retry、不 rollback、不改 PA 狀態。
- timeout 不強殺 helper／遊戲。helper timeout audit reason 帶 `left_running_pid`；Dashboard task timeout 也可能仍在執行。中控先查本次 log／task／程序，確認在途動作完成後才決定恢復，**不能直接重跑**。
- 不改 DB 服務設定、不啟動服務、不改既有 canonical task、不改遊戲 conf、不讀帳密；不增加 SQL、玩家指令、Web API／SSE／Native frame。這是 CONNECTION 第 4 類「伺服器自己跑的排程／log」，非玩家統推流程。
- 現有 login 已在跑時，既有 login-life start 會拒絕；只適用真正開機恢復，不充當 watchdog 或一般重啟工具。
- `restart-group resume` 只補缺少的 char／map，不發 stop，不換檔；其本身持 `lifecycle.lock`。入口另持 `boot-autostart.lock`，不造成父子鎖死。
- log：`.local/ro-stack/logs/boot-autostart/lifecycle-audit.jsonl`，包含 run、台灣時間、pid、step、BEGIN/PASS/FAIL、reason；各 helper stdout/stderr 與既有 receipt 放同目錄，Dashboard 自己的 audit 仍由 dashboard-service 寫。audit 寫失敗即停止，絕不在無稽核下往下啟動。
- DB gate 驗證本機 port listener，不是 SQL 認證成功；若 DB 還不能服務，login 自己的 ready gate 會失敗並阻止後續。入口不新增 SQL readiness 或另一份恢復真相。

## 原廠對照

| 原廠做法／出處 | 本專案採用與必要差距 |
| --- | --- |
| [rAthena athena-start:119–122、138–154](https://github.com/rathena/rathena/blob/master/athena-start#L119-L154)：start L C M W、stop W M C L | 保留啟動順序；本任務不新增 stop。Linux shell 不能直接承載 Windows canonical 排程／CIM hidden-console 啟動環境，因此只串接既有 Windows 零件。 |
| [rAthena chrif.cpp char-ready](https://github.com/rathena/rathena/blob/master/src/map/chrif.cpp)：就緒時載入 autotrade；本專案 `src/map/chrif.cpp:695–703` 同處呼叫 PA 恢復 | 不在入口、Dashboard 或客戶端重建掛機意圖，伺服器恢復關機前行為。 |
| [roBrowser LoginEngine.js:243](https://github.com/MrAntares/roBrowserLegacy/blob/master/src/Engine/LoginEngine.js#L243)：`Network.connect(_server.address, _server.port, ...)` | 客戶端連線到既有服務，不負責 OS 開機或服務啟停；不增加 client-side 恢復。RO 官方客戶端作業也不擁有伺服器的 SCM／排程；本次未取得可公開引用的官方客戶端 source，不捏造出處。 |
| [MariaDB install-db 官方文件](https://mariadb.com/docs/server/server-management/install-and-upgrade-mariadb/installing-mariadb/installing-system-tables-mariadb-install-db/mariadb-install-db-exe) 明寫 auto-start Windows service；[mariadbd options](https://mariadb.com/docs/server/server-management/starting-and-stopping-mariadb/mariadbd-options)：`--install` auto-start、`--install-manual` on demand（兩者 deprecated） | 由 SCM 啟動既有 DB，boot entry 只等候。不重新安裝 DB、不自動修改服務。MariaDB 沒有要求一定用 Delayed Automatic；延遲啟動只能由中控依環境裁定。 |
| [Microsoft BootTrigger source:22、48](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/TaskSchd/taskschedulerschema-boottrigger-triggergroup-element.md#L22-L48)、[Delay source:20–24](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/TaskSchd/taskschedulerschema-delay-boottriggertype-element.md#L20-L24)、[MultipleInstancesPolicy source:52](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/TaskSchd/taskschedulerschema-multipleinstancespolicy-settingstype-element.md#L52)：開機觸發、ISO duration、IgnoreNew | 一個 BootTrigger、PT30S、IgnoreNew、無 Repetition／RestartOnFailure；XML 不設整體強殺期限（PT0S），由各步 deadline 控制。 |

PE 假角色刻意不存檔，不能作為 PA 真角色恢復方案（本次原廠調查 `E:/codex-task-data/g211-upstream-pe/survey/REPORT.md:16–17,72`）。上游順序有答案就照做；只因 Windows + 現有 canonical task 特性需要薄包裝。方案 B 已由任務指定，單一 boot 入口是保留既有 launcher、又消除兩條獨立 BootTrigger 競態的最小串接；不宣稱 Windows 是唯一可能的部署平台。

## 中控安裝清單（本 PR 不執行）

**必須先獲使用者同意；安裝不是 merge 自動附帶的動作。**

1. 停機／開機維護窗口按既有流程排隊。確認目前版本包含本 PR 的 5 支產品腳本，以及既有 restart-group／char-lifecycle／restart-map／dashboard-service／map-launcher 等依賴；不用把測試檔帶到正式機。
2. 匯出備份 `GhostIslandRO-CanonicalMap`、`GhostIslandRO-CanonicalDashboard` 完整 XML，記下所有 trigger、principal、actions、工作目錄、flags、Enabled 與服務原 StartMode；**不得把含憑證的資料放進 Git**。既有 task 必須同一 canonical production root，Dashboard 為一次 start（不是 supervise 常駐入口），保留所有既有環境設定。
3. 確認 `GhostIslandROMariaDB` 的開機型態。已知先前是手動，僅安裝 BootTrigger 不足以修好；在使用者同意後，由中控透過既有服務管理流程改為 Automatic（或經裁定的 Delayed Automatic），不重建服務、不碰 3308、不變更資料目錄。**本入口與安裝器都不會代改。**
4. 建立 `boot-autostart.hold`，避免設定過程意外啟動；這個 hold 只管新入口，舊 trigger 仍須下一步處理。
5. 在工作排程器 GUI／既有管理工具分別編輯兩個舊 task 的 **觸發程序**：將所有 `BootTrigger`（啟動時）設為 Disabled，其他 trigger 是否會自動起動也須盤點，若會繞過此入口，先交中控處理。**不要停用／刪除整個 CanonicalMap 或 CanonicalDashboard task**：restart-group 與新入口仍需按需 `Start-ScheduledTask`。不停止現有程序，不改 actions、principal、flags、環境。
6. 重新匯出核對：兩個舊 BootTrigger 均 disabled；canonical task 本身 enabled 且可按需啟動；其 actions／principal／環境未改；沒有其他會搶先起 login／char／map／Dashboard 的開機入口。若不能保證就不要安裝新入口。
7. 只產 XML，供審核（`-UserId` 請用與 canonical task 相同且具權限的本機管理帳號；S4U 不儲存密碼、不存取網路資源）：

   ```powershell
   .\ops\ro-stack\install-boot-autostart.ps1 -UserId '<canonical-task-user>' -XmlPath '<new-plan.xml>'
   ```

   腳本預設僅產 XML；檔已存在就拒絕覆寫。核對 absolute root、UserId、S4U、HighestAvailable、BootTrigger/PT30S、IgnoreNew、無 retry/repetition，以及 log/root 目錄 ACL（只允管理身分寫入）。沒有授權前不要加 Execute。
8. 中控獲准後，另用新的 XmlPath 加 `-Execute` 安裝並確認提示；新 task 固定 `GhostIslandRO-BootAutostart`，已存在就拒絕，不使用 Force。不手動執行 boot task；確認 hold 可解除、無維護 hold，再安排使用者同意的真正重開機。**本任務未做以上任何服務／排程變更。**

## 移除／回退（中控另行獲准才操作）

- `remove-boot-autostart.ps1` 預設只印計畫；`-Execute` 才移除固定的新 task，若 Running 就拒絕，不 End-ScheduledTask／kill／stop，也不改服務與舊 task。
- 雙向門：回退程式碼不寫 DB；若已安裝，新 task 移除後按照備份 XML 恢復先前 trigger／服務 StartMode。恢復舊 BootTrigger 等同恢復舊啟動缺口，不能宣稱可靠；優先維持 hold 並走既有人工 start-all 維護流程。
- 先檢查 audit 與任何 `left_running_pid`、task 狀態，確認沒有在途 helper 再恢復；不要以 task 已失敗推論服務都沒在跑。

## 離線測試與待實機驗收

```powershell
node --max-old-space-size=512 --test --test-timeout=30000 ops/ro-stack/tests/test-boot-autostart.mjs
npm test
```

`tests/ops/boot-autostart.test.ts` 由既有 Vitest 入口自動執行同一 node:test；不改既有測試／notify baseline。替身只在 OS/task／子服務邊界，真實入口、參數編碼、child exit/timeout、hold、audit、DB listener gate 都實際執行；只開本機無 SQL 的暫時 listener 與短命 PowerShell fixture，不啟動 rAthena／MariaDB。變異在記憶體，不寫產品目錄。

待中控：真正 reboot 一次，記 DB→login→char/map→Dashboard 的 audit、單一正確 PID/port、Canonical task 設定與結果、Dashboard health；依既有備份／audit 流程比對關機前後 PA cid／agent_mode／last_map／enabled 與三種玩家行為。測 hold 時不要靠重開遊戲實驗：先依維護流程設 hold，再確認無新啟動，解除需另行授權。替身 PASS 不代表這些實機項目已驗收。

N=1000：本入口每次 boot 固定四個階段、0 句 SQL、0 玩家封包，不隨角色數增加；DB gate 最多約 1800 次本機 TCP table snapshot（180s／100ms，不含探測本身耗時），Dashboard task gate 同量級上限。未改既有 Native 恢復的成本；沒有宣稱其 SQL 也為 0。沒人看時沒有本入口常駐程序。
