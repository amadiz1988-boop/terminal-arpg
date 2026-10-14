# G8L-171 PR-B 補強

本批接續 main 4a5a41aa 與已關閉的 fence42 歷史，保留固定交易、CAS 與來源權威。
正式 fence43 發布及玩家驗收另依實際收據回報。

| 審查項目 | 處置 | 驗證 |
| --- | --- | --- |
| 死鎖回收與預檢不一致 | FIX_MINIMAL | 共用檢查只接受既有合法 intent、已死 PID、相同交易、較晚 started_at；真實 kill 子程序，保留原鎖 bytes 到新 abandoned-lock 檔 |
| 未具合法 intent 的初次 kill | NO_FIX | 保留原鎖與 CAS 前綴，回 KRM_EXECUTOR_BUSY；指定安全條件不允許此類回收 |
| stale-lock double-close 窗口 | FIX_MINIMAL | PID/token命名gate，任何其他live gate即BUSY；同一臨界區回收及claim，死PID且逾時30秒才清精確空gate；專用G95 recovery也共用 |
| 已關閉後 Dashboard PID 改變 | FIX_MINIMAL | 直接驗證並回傳完整 terminal packet 與 already closed；不採樣、不改交易 |
| 交易目錄變更集合 | FIX_MINIMAL | 比對前後完整檔案 hash 清單，僅新增五份 closure 收據與 journal CAS |
| 全部 PowerShell 參數與呼叫者 | FIX_MINIMAL | 真實入口 AST 涵蓋 deploy、rollback、resume、KRM 與既有 recovery；admission 同時檢查三組 Web 參數 |
| PowerShell Web-only 執行 | FIX_MINIMAL | 沿用 Node owned-attempt gate、既有檔案及 lifecycle primitive；fixture 實跑套用、回復及拒絕不變，收據含交易／lease／fence |
| partial 殘留與目錄 fsync | FIX_MINIMAL | 排他發布失敗清除自己暫存檔，flush 目錄；Win32 Node 不支援目錄 handle 的錯誤明確保留平台限制 |
| G95 正式 observed 比較 | FIX_MINIMAL | 同一正式 observer predicates，testMode=false 與受控唯讀 transports；驗證 legacy identity 與 CreationDate drift 拒絕 |
| 14:25 收據 partial 正式檔 | FIX_MINIMAL | 同目錄 temp flush 後排他 Move；碰撞保留原 bytes、清自己 partial；finally 保留原錯誤 |
| PayloadBudgetMilliseconds 與 G108 模式 | FIX_MINIMAL | forward budget有Stopwatch檢查，回復及finally保留ownership檢查並豁免forward budget；G108 recovery/reconcile的KrmTransaction為身分；實跑兩模式、forward逾時拒絕及回復可接續 |
| 部分 rollback 已回復 preimage | FIX_MINIMAL | continuation 在 CURRENT_HASH 比對前接受 candidate/preimage/已刪除 ADD，普通 rollback 仍拒絕混合狀態；實跑續接 |
| classifier 原地修改 V1 | FIX_MINIMAL | 新紀錄 V2，只在 V2 加精確 helper；舊 V1 allowlist/readback 保留並測試 |
| 非 Error 與 finally 遮蓋 | FIX_MINIMAL | normalize null throw、保留primary error，cleanup/evidence error附加；fsync實際probe結果入收據，publication後實際結果寫stderr |
| recovery_continuation M4 新 head | FIX_MINIMAL | DECISIONS_1427 規定 exact CLEAN merge 後先重新登記，再唯讀 preflight；舊 fence42 不重用 |
| deploy／Dashboard start／health 失敗自動 rollback | FIX_MINIMAL | DECISIONS_1603要求記錄prechange，FILE_REPLACEMENT、DASHBOARD_START及publication失敗在同次owned dispatch停止candidate、回復完整preimages、重啟舊Dashboard、恢復watchdog原值；Native不變且保留原錯誤 |
| 無deploy-receipt的正式回復入口 | FIX_MINIMAL | v2-recover-web-payload使用active lease、sealed admission、原dead executor及immutable snapshot；Node owned gate派送真實PowerShell入口；成功重跑重驗同一receipt，交易／產品版本不推進；[受控恢復程序](g8l171-web-payload-recovery.md)與命令一致 |
| rollback重入／回復失敗狀態 | FIX_MINIMAL | 實跑新增檔已放置、中途restore cut、正式回復入口重入；重複回復保留相同preimages；回復失敗收據保存實測Dashboard/watchdog狀態 |
| legacy無後綴gate | FIX_MINIMAL | 同交易且mkdir後的executor claim提供owner PID，ESRCH與30秒逾時兩者成立才回收；missing／更早claim無法辨識owner，保持BUSY；live／未逾時／不可歸屬均有測試 |
| fsync失敗雙份收據 | FIX_MINIMAL | 移除phase層publication後重複Flush；post-fsync失敗只移除仍等於writer bytes的新收據；成功收據仍在時不另寫failure；fault injection驗證原錯誤及無partial |
| 新增檔殘留空目錄 | FIX_MINIMAL | snapshot只列本次ADD缺少的parent；完整preimage恢復後刪除精確空目錄，非空／reparse拒絕；nested ADD fixture實際放置後驗證清理 |
| watchdog TestMode與start失敗測試 | FIX_MINIMAL | fixture實際改變watchdog enabled狀態；模擬一次start失敗、candidate health失敗及old start後回復失敗，驗證回復或實際失敗狀態 |
| gate強制終止／cwd | FIX_MINIMAL | 真實kill holder，未逾時BUSY、fixture逾時後可清；live逾時仍BUSY；packet虛擬根固定module filesystem root |

測試起點為隔離 filesystem／process fixtures，沒有測試加速、DB、遊戲伺服器或 Production 寫入。
測試只 kill 本測試啟動的子程序。CI 依 .github/workflows/ci.yml 在 exact head 執行，
Windows 本機對應與 GitHub hosted Ubuntu 的環境差異保留於 CI summary。

直接命令：`node --test ops/ro-stack/tests/test-krm-dashboard-entry.mjs ops/ro-stack/tests/test-krm-gacha-predispatch.mjs ops/ro-stack/tests/test-krm-payload-recovery.mjs`。
沿用登記工具 g8l169-gacha-predispatch-close 與 g8l171-web-main-player-prereqs。
TEST_PLAYER 與實際 Production 路徑仍須另行正式驗收，fixture 結果不計為 LIVE PASS。
