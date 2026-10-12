# G112 整合候選與資料回復准入缺口

日期：2026-10-07。狀態：SOURCE_CANDIDATE；APPLY_BLOCKED。

## 範圍及來源

WINDOW = 01a114ac-1796-7161-9923-0e200fa1fbae
WORKLINE_ID = G112_INTEGRATION_RELEASE
ROLE = 單一 release owner 候選，尚未取得 Production lease
OBJECTIVE = 將已授 Hub 補給、死亡復活、返程續掛、manual Rainbow 優先、range 及直接 Web consumer 整合為候選
CURRENT_PHASE = SOURCE_CHECKPOINT_AND_DATA_RECOVERY_DECISION
WORKSPACE_ROOT = C:/Users/Administrator/.codex/worktrees/g112-integrated-release
CURRENT_SOURCE_OF_TRUTH = Web3316c7e3a8008951dde24f7b269cc5d3c62c3f23 / Nativebfd4c1a161617e0f55f099e354928cd945bfd74a
ALLOWED_PATHS = 本 checkpoint 的 exact diff；既有 KRM adapter 只讀
FORBIDDEN_SEARCH = 全歷史、全磁碟、runtime 副本及不相關候選
DO_NOT_TOUCH = canonical dirty/index、G104/G108 source、OAuth、sealed/journal/lease、Production
STOP_CONDITIONS = PC 未採用 exact 包、資料不可逆新決策、正式來源或 owner 衝突

範圍卡等級為正確。11 個產品檔案及直接測試／registry／本紀錄；完整清單用 git diff 3316c7e3 HEAD。只搬直接語意，沒有整支 merge。驗收含直接工具、真 Browser 及適用角色，後两層尚未執行。

整合 G112 Web e0d1fac7a1a60d37c67002b6a73d315a79da35a9 相對 78dc7ccb 的供給／manual intent 變更；range 以目前 3316 基線差異搬入，保留已接受 self-skill。
G104 來源 b115b1153115a319e5fb33d20f179e796e3ad937 含 dc5cf9d5、8acbf9d4、5ef724a2 的必要 consumer；移除存點按鈕、城鎮未知等級字樣，整合卡片確認前回饋、倉庫 pending 減少無效讀取、merchant 已核 readback 重用。未變更 reveal 或 teleport 動畫時長。
Native 沿用 244e22974690e55cdc531dd5cecb79b56abe8461。已確認 bfd4 為祖先，六項 build input 與三個 server exe hash 均符合既有 receipt；未重建、未重跑完整 Native suite。其餘既有離線證據引用原交件，未標為 live。
Assets 沿用 0c85ee3543c89a894aced7578d2d120d7bf33510，未產生或部署素材。

## 直接驗證及 finding

本窗 evidence：C:/Users/Administrator/.codex/visualizations/2026/10/07/01a114ac-1796-7161-9923-0e200fa1fbae。
原 Native evidence：C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g112-source-20261007。

| Finding | 處置 | 證據及結果 |
| --- | --- | --- |
| 舊 Web 分支缺少已接受世界地圖檔案 | FIX_MINIMAL | 從3316建立隔離候選，只搬語意，保留世界地圖檔案 |
| latency UI 需要 dc5 的 session/controller | FIX_MINIMAL | 初測缺少 VALIDATING 與 pending 讀取改善，補入同來源兩個必要 consumer；r2通過 |
| 舊測試仍要求任意城鎮存點、Dashboard整檔不變 | FIX_MINIMAL | 依已授 fixed Hub 契約調整三個直接測試；保留未改呈現與 session 的 baseline equality |
| save_* 回復無完整後續活動證明 | RETURN_TO_USER | 交PC協調現有證據入口或明確資料回復政策；不以相同Hub值推定未有後續操作 |

direct-tests-r2.log：Node test runner 59 tests PASS / 0 FAIL。spawn-test.log：8 source checks PASS。
card-diagnostic.log：既有工具的 synthetic rejection，read1/post1，Browser NOT_RUN。
native-reuse-verification.json：6 source inputs + 3 server exe 的 receipt hash 相符。
g112-worktree-capacity.json：256MiB source/test上限計畫 PASS。無 runtime/build/asset 副本。
測試起點為已接受3316 source 加直接 delta，無測試加速、無新角色、無 Native runtime。

## 真正資料缺口及最小方案

現有工具 root C:/Users/Administrator/.codex/worktrees/g111-krm-tooling-7316，SHA34f1f374a5b49057e803952c21eaaa7ba7e99f8c。
2026-10-07 fresh ls-remote 確認 authority ref d11d8cb30590e899b1161ccc27d725bfc774093c，tool ref34f1f374。

已讀 ops/ro-stack/krm-authority-adapter.mjs：

1. applyNative 在 runtime('stop') 後、copy/start 前有唯一適合保存 preimage 的接線位置。
2. sqlTransport 只有 schema inspect/apply、activeDdl、hubSaveState，沒有逐角色 save_* restore。
3. hubStopAndSave 綁定舊 G108 correction 與 exact 角色集合，不能借用為本批 stop；verifyG108ShutdownSave 明列 persistence_status=UNPROVEN。
4. Native pc_setsavepoint 只更新記憶體 save_point，後續正常存檔持久化，未建立本批專用 revision 或 intent receipt。

本窗 readonly SQL 實測：char共67筆、online22筆、save_map最大字串長度10；@@GLOBAL.log_bin=0、binlog_format=MIXED。此查詢只有数量與設定，沒有保存角色私密資料。它不構成停寫後 preimage。

具體接線提案沿既有 adapter，無新 framework：

- 在舊 runtime 確認最後角色存檔、停寫後，使用現有 SQL reader 取得所有67筆當時實際集合（重新計數），只保存 char_id/account_id/save_map/save_x/save_y；包含測試角色。以 owner/fence/source SHA/時間/hash 綁入本批新 receipt。新角色不虛構 preimage。
- 在新 Native 第一次 start 前完成落盤、hash與完整集合核對。capture 失敗則保持新來源未啟動，走原 rollback。
- restore 入口限制同一 owner/fence、所有 writer 已停、已回退舊來源；逐角色確認相同 char_id/account_id、目前Hub postimage、完整後續活動證據。
- 只由既有 SQL transport 的具名 consumer 交易還原三個 save 欄位並 readback，拒絕 arbitrary SQL；身份不同、新角色、現值不同、後續活動或缺證據均不寫入。
- 必要 isolated tests：同身份成功、身份改變拒絕、postimage改變拒絕、缺活動證據拒絕、新角色保留、stale fence拒絕、writer活躍拒絕、途中失敗rollback與精確欄位readback。

目前缺少能證明「最後角色存檔完成」與「snapshot後没有合法存點意圖」的可用資料來源。binary log 關閉，Hub值相同比較不能填補後者。自行降低還原條件會改變已授資料回復政策，須PC決策。以上為具體提案，consumer尚未實作或通過 isolated test；禁止宣稱DATA_RESTORE_READY。

## 後續及停止點

PC所需協調：提供既有逐角色存檔完成及後續存點活動的權威證據入口，或明確決定無該證據時的資料回復處置。不能用一般准入ACK代替此資料決策。
合法獨立步驟已完成：Web語意候選、直接回歸、Native build重用確認、容量檢查、checkpoint與交件。
正式release manifest/FP/authority候選及apply exact argv尚未定稿；本包不具正式執行資格。補齊資料consumer後在同窗沿KRM v2完成集中准入，禁止借用前批lease。

部署後待驗：死亡Hub復活、安全HP、補給返原farm、manual Rainbow取消舊resume、ButterflyWing、150056/150097 range、35非測試候選依原配置與合法HP逐角色；桌機／手機IAB真流程。資格不足拒絕照實保留。
150105預留G104帳號UI/LINK診斷；本窗未持有該角色session或command。
LINEAR_SYNC = DEFERRED
PRODUCTION_TOUCHED = READ_ONLY_SQL_COUNTS_ONLY
PREIMAGE_CAPTURED = NO
DATA_RESTORE_EXECUTOR = NOT_IMPLEMENTED
BROWSER_UI_PASS = NOT_RUN
LIVE_ACCEPTANCE = NOT_RUN
READY / DONE = NO / NO
