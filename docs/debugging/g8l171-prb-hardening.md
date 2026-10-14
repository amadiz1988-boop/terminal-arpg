# G8L-171 PR-B 補強

本批接續 main 4a5a41aa 與已關閉的 fence42 歷史，保留固定交易、CAS 與來源權威。
正式 fence43 發布及玩家驗收另依實際收據回報。

| 審查項目 | 處置 | 驗證 |
| --- | --- | --- |
| 死鎖回收與預檢不一致 | FIX_MINIMAL | 共用檢查只接受既有合法 intent、已死 PID、相同交易、較晚 started_at；真實 kill 子程序，保留原鎖 bytes 到新 abandoned-lock 檔 |
| 未具合法 intent 的初次 kill | NO_FIX | 保留原鎖與 CAS 前綴，回 KRM_EXECUTOR_BUSY；指定安全條件不允許此類回收 |
| stale-lock double-close 窗口 | FIX_MINIMAL | DECISIONS_1427 明訂修正；所有 allocator 共用排他 allocation gate，回收與新 claim 在同一臨界區；競爭 allocator 回 BUSY |
| 已關閉後 Dashboard PID 改變 | FIX_MINIMAL | 直接驗證並回傳完整 terminal packet 與 already closed；不採樣、不改交易 |
| 交易目錄變更集合 | FIX_MINIMAL | 比對前後完整檔案 hash 清單，僅新增五份 closure 收據與 journal CAS |
| 全部 PowerShell 參數與呼叫者 | FIX_MINIMAL | 真實入口 AST 涵蓋 deploy、rollback、resume、KRM 與既有 recovery；admission 同時檢查三組 Web 參數 |
| PowerShell Web-only 執行 | FIX_MINIMAL | 沿用 Node owned-attempt gate、既有檔案及 lifecycle primitive；fixture 實跑套用、回復及拒絕不變，收據含交易／lease／fence |
| partial 殘留與目錄 fsync | FIX_MINIMAL | 排他發布失敗清除自己暫存檔，flush 目錄；Win32 Node 不支援目錄 handle 的錯誤明確保留平台限制 |
| G95 正式 observed 比較 | FIX_MINIMAL | 同一正式 observer predicates，testMode=false 與受控唯讀 transports；驗證 legacy identity 與 CreationDate drift 拒絕 |
| 14:25 收據 partial 正式檔 | FIX_MINIMAL | 同目錄 temp flush 後排他 Move；碰撞保留原 bytes、清自己 partial；finally 保留原錯誤 |
| PayloadBudgetMilliseconds 與 G108 模式 | FIX_MINIMAL | 宣告既有 caller 的 budget 參數；G108 recovery/reconcile 的 KrmTransaction 為身分；fixture 實跑兩模式 |
| 部分 rollback 已回復 preimage | FIX_MINIMAL | continuation 在 CURRENT_HASH 比對前接受 candidate/preimage/已刪除 ADD，普通 rollback 仍拒絕混合狀態；實跑續接 |
| classifier 原地修改 V1 | FIX_MINIMAL | 新紀錄 V2，只在 V2 加精確 helper；舊 V1 allowlist/readback 保留並測試 |
| 非 Error 與 finally 遮蓋 | FIX_MINIMAL | normalize null throw、保留 primary error，cleanup/evidence error 附加；Win32 fsync skip 明示 stderr/收據 |
| recovery_continuation M4 新 head | FIX_MINIMAL | DECISIONS_1427 規定 exact CLEAN merge 後先重新登記，再唯讀 preflight；舊 fence42 不重用 |
| deploy 失敗自動 rollback | NO_FIX | PROMPT 明订任何 Production 失敗立即 STOP、保留收據；禁止擅自再次派送 |

測試起點為隔離 filesystem／process fixtures，沒有測試加速、DB、遊戲伺服器或 Production 寫入。
測試只 kill 本測試啟動的子程序。CI 依 .github/workflows/ci.yml 在 exact head 執行，
Windows 本機對應與 GitHub hosted Ubuntu 的環境差異保留於 CI summary。

直接命令：`node --test ops/ro-stack/tests/test-krm-dashboard-entry.mjs ops/ro-stack/tests/test-krm-gacha-predispatch.mjs`。
沿用登記工具 g8l169-gacha-predispatch-close 與 g8l171-web-main-player-prereqs。
TEST_PLAYER 與實際 Production 路徑仍須另行正式驗收，fixture 結果不計為 LIVE PASS。
