# G8L-166 HP60 Native 與指定 Web 正式發布

## 範圍卡

- 原始需求：接續既有 HUNT APPLIED 交易，以已合併 KRM 工具部署 HP60 修正，再部署固定 Web 版本。
- 驗收條件：兩次 KRM 正式收據及終態完整；TEST_PLAYER 補給循環、HP60 與桌機／手機 Browser 成立；留下體驗量測、截圖與兩次 timing。
- 問題等級：證明保證，限本次已指定發布及驗收。
- 最小解：重用既有 KRM successor、原始 Release build、CR1／CR2 與 Browser 工具。
- 明確不做：玩法、UI 或工具架構改造；手改正式 state／lease／journal；手動重啟、回滾及接管。
- 規模預估：本報告及 CONTROL_LOG 共兩份文件；正式證據保留本機，預估報告 120 行以內。

## 固定來源與執行邊界

- 工具基準：terminal-arpg main 33647b66280087652c093470e0e90d1f134273dd，PR #21 已合併。
- 任務分支：chore/G8L-166-hp60-native-web-release，重用上一輪已完成且乾淨的工作樹。
- Native：208b9d6a707b12015e4f155e7a628b782a25b94b，Release x64 原始成品與證據經既有 importer 重驗。
- 前代：PC10_NATIVE_E783_WEB742_RECOVERY_20261012；lease 90a7785d-c967-40e0-963e-249b3ec2a6b9，指定 fence 40→41。即時狀態由 KRM 檢查。
- Web：6b18929200250339f9e32c60787006377b5fc0cb，private package 排除 G8L-158 新素材，包含轉蛋及三張藥水 PNG。
- precheck 失敗或驗收發現缺陷即停止，保留現況並回報；重啟限 KRM 流程。全 PASS 才 acceptance／finalize。
- Native 結案後的實際正式版本才作第二次發布的回滾基準。
- Server Control Center 僅 Health；Linear G8L-166／162／117 僅留言。

## 執行狀態

2026-10-13 本輪結果：DEPLOYMENT BLOCKED BEFORE MATERIALIZE／APPLY。依使用者指定前置失敗停止條件，保留正式交易，不修改工具後再次嘗試。

| 段落 | 結果 |
| --- | --- |
| START | 任務分支先 push，control-log 1381d78fe96e3692329798073deeca35d45a8e3f 僅新增最上方紀錄；全文貼至 G8L-166／162／117。 |
| A Native | 最新 main 的 accelerator-collect 回傳 BLOCK；未生成正式 successor，未執行 v2-materialize／v2-precheck／admit／seal／apply。 |
| B TEST_PLAYER／Browser | NOT_RUN。HP60、CR1／CR2、桌機與手機沒有本輪新版本驗收或截圖。 |
| C Native finalize | NOT_RUN。原交易維持 APPLIED rev12／fence40；沒有新 final-receipt，lease ACTIVE、pending 存在、drift OPEN。 |
| D Web | WAIT_C／NOT_RUN。固定 SHA 的 package 範圍、a–g 與玩家體驗均未驗收，沒有部署或 finalize。 |
| E timing | 兩次正式部署都未開始，總時間及最慢五步 NOT_MEASURED，無法與舊 39 分鐘比較。KRM_TIMING_SUMMARY=1 已設定；collector profile 合計 16.0756161 秒只代表本次唯讀前置量測。 |

## 已核實阻擋

第一個失敗是正式 runtime snapshot 與 collector 消費契約不一致，已排除前輪 undefined.path：

```text
node ops/ro-stack/krm-release-executor.mjs --action accelerator-collect --production-root C:/Users/Administrator/ghost-island-production/ro-stack
exit=0, result=BLOCK, production_mutated=false, payload_unchanged=true
HOST_BOOT_UNKNOWN, SINGLE_RUNTIME_NOT_PROVEN,
JOB_GATE:login/char/map, PORT_OWNERSHIP:login/char/map,
IDENTITY_UNKNOWN:dashboard/database, LIFECYCLE_BUSY_OR_UNKNOWN,
KRM_START_OWNERSHIP_PROCESS
```

`native-runtime-adapter.ps1` 的 `Get-Snapshot`（main 第 42 行附近）沒有 host_boot、services、native_port_owners、in_any_job、launcher_pids、lifecycle_lock_present，也未輸出 dashboard／database counts。collector 第 154–166 行要求這些欄位；第 178–184 行需要 Dashboard current identity。第二次單獨唯讀 runtime snapshot 證實 pass=true，login／char／map 各一，Dashboard PID 37376、MariaDB PID 9348，OpenKore=0。BLOCK 不能解讀成服務已停機。

來源差異也顯示 `Assert-NativeLeaseOwned`（第 108 行）只有 FIRST／POST_DEBT，沒有 `CI824_KRM_GOVERNED_SUCCESSOR_V1` 分流。main 對已採用 tooling 56ba8214 的 adapter 差異為 11 行新增、600 行刪除；Dashboard caller helper 188 行及 service helper 21 行亦未保留。沒有執行 stop／start 來重現缺失。

另已核實 exact tooling 與 admission 尚未採用新版本：canonical tooling ref 為 56ba8214de58dd246f2a3d32bb91408fd9ae148e，authority ref 為 ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc；新 forward admission 不存在。56ba 不是 33647 main 的祖先，不能直接用非快轉 push 替換正式 tooling ref。本輪沒有修改這些 refs 或 authority。

## 正式現況與證據

玩家仍使用原 e783／Web742／private9db；HP60 修正未採用。map PID 3604、binary SHA256 4f6f03e8d7af83ac30aceb3918d00586bd6f9cf53a039989184aba95e5209a40。collector 重新驗證當前 bundle 與 payload，未變。

state、lease、pending、journal 前後 SHA256 一致，journal 9dcf7a44b96af6213db2a30b092c5b249e9aa450fbbfbe819936dfa0637c2e1c；lease id 90a7785d-c967-40e0-963e-249b3ec2a6b9、ACTIVE、fence40。正式機未寫入、未重啟、未回滾、未操作任何角色或 Server Control Stop／Start。

原回滾規劃仍在 [G8L-162_NATIVE_FORWARD_PLAN](https://github.com/amadiz1988-boop/terminal-arpg/blob/control-log/docs/control/G8L-162_NATIVE_FORWARD_PLAN.md)。新 successor 未封存，不能宣稱新的 rollback coverage 已完成。

本機證據在本任務既有工作樹 `.local/`：`g8l166-initial-collector.json`（PowerShell UTF-16LE）、`g8l166-runtime-snapshot.json`、`g8l166-authority-projection.json`、`g8l166-controls-unchanged.json`。首頁載入、主要 API p50／p95、操作反應、long task／掉幀全部 NOT_MEASURED；沒有本輪截圖，也沒有觀測到需人工登入的阻擋。

| Finding | 處置 | 理由及接續 |
| --- | --- | --- |
| main runtime adapter 與 KRM collector／lease 契約缺漏 | RETURN_TO_USER | 使用者明訂前置失敗停止；交中控補齊此既有 adapter 與直接相依 helper 的 KRM 行為，保留現有 hash／owner／fence／lease gates，新增完整實際 adapter 契約測試，再部署。 |
| 新 tooling／exact admission 未正式採用 | RETURN_TO_USER | 先完成上述工具整合，以可快轉 Git 歷史發布正式 tooling、綁新 fingerprint，再由既有 producer 生成完整 successor digest 並登記 exact admission。這項技術接續由中控處理。 |

本輪僅兩份文件有 tracked 變更；沒有程式修正，不重跑前輪有效 133／148 項測試。文件 git diff --check PASS。本輪新增任務分支一條，另用共享 control-log；全專案活躍分支數無權威盤點，保持 UNKNOWN。原始 machine evidence 只留本機，未加入 Git。

LAST_GOOD = 原正式 APPLIED e783／Web742，基本 runtime snapshot PASS。
CURRENT = 最新 main 的 collector BLOCK；正式 tuple 不變。
FIRST_BROKEN_TRANSITION = KRM_READ_ONLY_RUNTIME_SNAPSHOT_CONTRACT。
ROOT_CAUSE = 主線 snapshot 及 lease adapter 未保留既有 KRM 契約。
MINIMAL_FIX = 本輪未修正；停止後提交中控既有 adapter 整合建議。
LIVE_ACCEPTANCE = NOT_RUN。
PRODUCTION_TOUCHED = NO_MUTATION。
READY / DONE = NO / NO_FOR_DEPLOYMENT；本次停止報告已交付。
