# STORAGE_RECLAIM 清理結論（2026-10-11）

WORKLINE = STORAGE_RECLAIM / ARCHIVE_EVIDENCE_RETENTION
G8L-99 = CLOSED_UNCHANGED
PRODUCTION_TOUCHED = NO
TO = Project Control

請中控把下面第 4 節收成現行封存規則。規則本文已在 [storage-growth-containment-v1.md](../storage-growth-containment-v1.md) 與 `scripts/storage-budget-guard.mjs`。缺的是舊封存程式仍可繞過該檢查。

## 1. 實測

| 項目 | bytes |
| --- | ---: |
| 清理前 `C:/Users/Administrator/.codex/artifacts` | 170,974,869,305 |
| 其中路徑含 `predecessor-evidence` | 125,476,172,941 |
| 第一層 `predecessor-evidence`（保留） | 2,229,730,770 |
| `ci824-g8l86` 合計 / 其中巢狀 | 86,177,447,143 / 70,542,210,865 |
| `ci824-g8l92` 合計 / 其中巢狀 | 54,079,131,669 / 49,125,438,039 |
| 本次刪除第二層以上 `predecessor-evidence` 目錄 | 111 |
| 本次刪除 `.obj` / `.iobj` / `.ipdb` | 3,863 檔，22,677,323,076 |
| 刪除開始時 C 槽可用 | 203,206,426,624 |
| 刪除結束時 C 槽可用 | 349,611,819,008 |
| 磁碟增加 | 146,405,392,384 |

刪除後複查：第二層以上 `predecessor-evidence` = 0，第一層仍在 = 20，`.obj` / `.iobj` / `.ipdb` = 0。正式監聽未換進程：6901 PID 9048、6122 PID 25980、5122 PID 18456、8788 PID 5860。正式 `map-server.exe` 為 6,870,528 bytes，路徑在 `C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/rathena/map-server.exe`。清理前沒有行程命令列指向 `C:/Users/Administrator/.codex/artifacts`。

同日另刪 `.codex/.sandbox-bin` 內 16 個未被載入的舊 `codex-command-runner`，131,391,590 bytes。留下 `codex-command-runner-0.162.0-alpha.17.2.exe` 與 `codex.exe`。

## 2. 原因

`krm-rollover-admission.mjs` 的 `inspectAppliedRolloverHistory` 同時收錄前代包內歷史路徑與 `original_path`，只依 path 去重。`krm-release-bundle.mjs` 的 `sealRef` 再把每一筆 copy 到 `predecessor-evidence/` + 原路徑。前代路徑本身已含 `predecessor-evidence` 時，下一包就再包一層。本次最深 11 層。

程式在 `.local/pc-release-tooling-89-92/ops/ro-stack/`。`krm-release-bundle.mjs` 列在 `executorFiles`。既有封存驗證會比對封存裡記下的 sha256 與這個檔案的現行內容。直接改這個檔案會讓既有封存驗證失敗。

## 3. 保留

第一層 `predecessor-evidence` 20 個。`.pdb`、`.lib`、執行檔、receipt、manifest。Production、sessions、worktrees、`.chatgpt-projects`、visualizations、private-assets 未刪。`storage-budget-guard.mjs` 已會對計畫路徑含 `predecessor-evidence` 回 `EMBEDDED_PREDECESSOR_FORBIDDEN`。這次沒有改 pinned tooling bytes。

## 4. 請中控固化

沿用既有 containment，不新增容量框架。

1. 新封存計畫繼續必跑 `node scripts/storage-budget-guard.mjs --plan <exact-plan.json>`。路徑分段含 `predecessor-evidence`、或把整份 transaction / bundle 再包一層，維持 BLOCKED。
2. 在 89-92 這套 pin 被下一版取代之前，禁止再執行該目錄的 seal。直接執行仍會把前代整包複製進去。
3. 下一版封存工具只記錄 `original_path` 與該次 payload。不得 copy 路徑分段已含 `predecessor-evidence` 的檔案。既有封存驗證走 amendment：接受封存內已記錄的舊 `executor_tooling` sha256，不要求現行檔案 hash 等於舊封存記錄。未完成這個 amendment 前，不要改 89-92 目錄裡的 pinned 檔案。
4. 成功建置驗證後，`.obj` / `.iobj` / `.ipdb` 依現有清單清除。`.pdb`、`.lib`、最終 binary、receipt 仍保留。
5. 不刪第一層 predecessor、不改 Production、不重開 G8L-99、不把大型封存再複製進 Git。

## 5. 狀態

```text
LAST_GOOD = storage-growth-containment-v1 已阻擋新計畫嵌入 predecessor-evidence
CURRENT = artifacts 第二層以上巢狀副本與 .obj/.iobj/.ipdb 已刪；89-92 seal 仍會複製
FIRST_BROKEN_TRANSITION = 舊 sealRef 未呼叫 storage-budget-guard
ROOT_CAUSE = history 依 path 去重後整包 copy 進 predecessor-evidence
MINIMAL_FIX = 請中控以 amendment 換 pin；本窗未改 pinned bytes
FILES_CHANGED = 本報告
TESTS = 刪除後複查 DEPTH2_PLUS=0 DEPTH1=20 OBJ_IOBJ_IPDB_LEFT=0
LIVE_ACCEPTANCE = N/A 非遊戲行為；正式四埠 PID 未變
PRODUCTION_TOUCHED = NO
READY = YES_FOR_PC_RULE_DECISION
DONE = NO_FOR_PINNED_SEALER_INTERCEPT
```
