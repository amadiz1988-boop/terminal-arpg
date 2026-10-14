# G8L-171 PR-B 補強

本批接續 main 4a5a41aa 與已關閉的 fence42 歷史，保留固定交易、CAS 與來源權威。
正式 fence43 發布及玩家驗收另依實際收據回報。

| 審查項目 | 處置 | 驗證 |
| --- | --- | --- |
| 死鎖回收與預檢不一致 | FIX_MINIMAL | 共用檢查只接受既有合法 intent、已死 PID、相同交易、較晚 started_at；真實 kill 子程序，保留原鎖 bytes 到新 abandoned-lock 檔 |
| 未具合法 intent 的初次 kill | NO_FIX | 保留原鎖與 CAS 前綴，回 KRM_EXECUTOR_BUSY；指定安全條件不允許此類回收 |
| 系統層 hash 檢查與 rename 競態 | NO_FIX | 依原審查的既有 executor 鎖、逐步前綴與 actor 檢查；本批未要求新系統層 CAS |
| 已關閉後 Dashboard PID 改變 | FIX_MINIMAL | 直接驗證完整 terminal packet，回 already closed；不採樣、不改交易 |
| 交易目錄變更集合 | FIX_MINIMAL | 比對前後完整檔案 hash 清單，僅新增五份 closure 收據與 journal CAS |
| 全部 PowerShell 參數與呼叫者 | FIX_MINIMAL | 真實入口 AST 涵蓋 deploy、rollback、resume、KRM 與既有 recovery；admission 同時檢查三組 Web 參數 |
| PowerShell Web-only 執行 | FIX_MINIMAL | 沿用 Node owned-attempt gate、既有檔案及 lifecycle primitive；fixture 實跑套用、回復及拒絕不變，收據含交易／lease／fence |
| partial 殘留與目錄 fsync | FIX_MINIMAL | 排他發布失敗清除自己暫存檔，flush 目錄；Win32 Node 不支援目錄 handle 的錯誤明確保留平台限制 |
| G95 正式 observed 比較 | FIX_MINIMAL | 同一正式 observer predicates，testMode=false 與受控唯讀 transports；驗證 legacy identity 與 CreationDate drift 拒絕 |

測試起點為隔離 filesystem／process fixtures，沒有測試加速、DB、遊戲伺服器或 Production 寫入。
測試只 kill 本測試啟動的子程序。CI 依 .github/workflows/ci.yml 在 exact head 執行，
Windows 本機對應與 GitHub hosted Ubuntu 的環境差異保留於 CI summary。

直接命令：`node --test ops/ro-stack/tests/test-krm-dashboard-entry.mjs ops/ro-stack/tests/test-krm-gacha-predispatch.mjs`。
沿用登記工具 g8l169-gacha-predispatch-close 與 g8l171-web-main-player-prereqs。
TEST_PLAYER 與實際 Production 路徑仍須另行正式驗收，fixture 結果不計為 LIVE PASS。
