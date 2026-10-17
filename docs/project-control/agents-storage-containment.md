# Storage Growth Containment V1（AGENTS.md 逐字移出）

本檔由 AGENTS.md「部署與容量」一節逐字移出（G8L-211 CI 恢復，結構預算 R3：AGENTS.md 上限 400 行），屬 AGENTS.md policy 的一部分，效力與原文相同。詳細原因與規則見 [storage-growth-containment-v1.md](storage-growth-containment-v1.md)。

使用者已於 2026-10-01 授權先固化容量止血規則。所有新的封存、candidate build、
大量測試副本與工作副本建立，必須先遵守
`docs/project-control/storage-growth-containment-v1.md`，執行
`node scripts/storage-budget-guard.mjs --plan <exact-plan.json>` 並保存結果。
缺少容量計畫或檢查失敗時，停止產生新副本，保留既有服務與證據。

```text
STORAGE_GROWTH_CONTAINMENT = ACTIVE
NESTED_PREDECESSOR_COPY = FORBIDDEN_FOR_NEW_OUTPUT
LEGACY_RECURSIVE_SEAL = HOLD_PENDING_VERSIONED_FIX
STORAGE_PREFLIGHT_REQUIRED = YES
SUCCESSFUL_BUILD_INTERMEDIATE_RETENTION = CLEANUP_REQUIRED
ACTIVE_OR_UNKNOWN_WORKTREE_DELETE = FORBIDDEN
PRODUCTION_EVIDENCE_AGE_ONLY_DELETE = FORBIDDEN
```

不得把整份舊 transaction／bundle／predecessor-evidence 再包入新封存；不得為省空間
直接改既有 sealed bytes、manifest、journal、lease 或 rollback 契約。需保留此舊格式的
release 工作先 HOLD，由該工具 owner 完成有版本的相容修正與驗收後再恢復。
Build 必須保留成品、符號檔、receipt、source SHA 與測試證據；成功且無 active builder 後，
依精確清單清理 Git ignored 中間產物。失敗建置只保留有 owner、原因與期限的診斷項目。
測試 fixture 使用 finally 清理自己的 temporary tree，cleanup 失敗須記錄路徑及容量；
禁止無界 retry 產生更多 fixture。沿用可用 worktree，禁止複製完整 runtime 作測試捷徑。

此為共用 Agent policy 與獨立 preflight，舊 pinned producer 尚未全面接線；不得宣稱
所有背景程式已自動停止。既有 G8L-99 保持 CLOSED，容量工作另屬 STORAGE_RECLAIM /
ARCHIVE_EVIDENCE_RETENTION。詳見上述規則與本輪 evidence。
