# G8L-255 工具路徑處置

2026-10-15，台灣時間。來源 main `a58e756529816e6bfd7110826078e7ed587effcb`。卡片列 29 個不同路徑；完整掃描另發現第 30 項，分開列出。

八個 U97 檔案已從遠端 evidence ref fetch 並逐一 `git cat-file -e` 核實。Native 兩項經 GitHub 讀取核實。十八個未合入測試沿用 [G8L-192 證據](G8L-192-path-audit.md)，本次移除失效命令及其 unavailablePaths，保留 PARTIAL 與未驗收限制；現存同命令測試參數保留。刪除測試引用不代表能力通過。

| # | 舊路徑 | 新定位或刪除理由 |
| --- | --- | --- |
| 1 | `docs/project-control/unified-test-platform.md` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 2 | `docs/project-control/unified-test-platform-continuation-status.md` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 3 | `scripts/unified-test-executor.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 4 | `scripts/lib/unified-test/legacy.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 5 | `scripts/test-diagnose-merchant-catalog.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 6 | `scripts/test-teleport-validation.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 7 | `scripts/test-auto-farm-validation.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 8 | `scripts/test-service-scenarios.mjs` | 固定 U97 SHA 的 GitHub blob 連結；git cat-file 已核存在，保留歷史閱讀。 |
| 9 | `docs/test-fixture-atcommand-adapter.md` | 改 Native repo 的 main 手冊連結；GitHub 已核 blob 9507481d。 |
| 10 | `docs/web-e2e-latency-tracing.md` | 刪缺檔引用；現行入口改 TEST_TOOL_MANUAL.md B 節與 web-latency-trace.mjs，保留 trace 缺口。 |
| 11 | `ops/ro-stack/tests/test-app-icon-policy.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 12 | `ops/ro-stack/tests/test-krm-accelerator-hardening.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 13 | `ops/ro-stack/tests/test-krm-authority-adapter.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 14 | `ops/ro-stack/tests/test-krm-composite-predecessor.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 15 | `ops/ro-stack/tests/test-krm-dashboard-stop-generation.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 16 | `ops/ro-stack/tests/test-krm-g145-failed-closure.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 17 | `ops/ro-stack/tests/test-krm-g95-consumed-fence.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 18 | `ops/ro-stack/tests/test-krm-g95-executor.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 19 | `ops/ro-stack/tests/test-krm-g95-inherited-mp4.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 20 | `ops/ro-stack/tests/test-krm-g95-postapply-closure.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 21 | `ops/ro-stack/tests/test-krm-hub-package.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 22 | `ops/ro-stack/tests/test-krm-post-reboot-lifecycle.ps1` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 23 | `ops/ro-stack/tests/test-krm-post-reboot-reconciliation.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 24 | `ops/ro-stack/tests/test-krm-recovery-build.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 25 | `ops/ro-stack/tests/test-krm-rollover-binary-history.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 26 | `ops/ro-stack/tests/test-krm-rollover.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 27 | `ops/ro-stack/tests/test-krm-seal-binding.mjs` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 28 | `ops/ro-stack/tests/test-krm-session-runner.ps1` | 自 active command/test/direct 欄位刪除；未進 main 且原回歸失敗，理由及來源見 G8L-192-path-audit.md；工具仍 PARTIAL。 |
| 29 | `tools/pa-command-wake/build.ps1` | 改 Native repo 的 main 來源連結（blob 52a695f3）；本 repo 自測只列 scripts/test-pa-command-wakeup.mjs。 |

額外項目：`scripts/audit-ui-action-response.mjs` 同樣不在 main，自索引移除；現行延遲測試定位改 `scripts/test-dashboard-state-latency.mjs`。它不替代全鏈 trace，完整 trace 缺口保持原狀。

CI 沿用 `scripts/check-debug-tool-evidence.mjs --registry-only --repository-paths-only`，加入既有 workflow 並對所有模式執行，檢查 repo 路徑及所有命令引用。既有 registry 含 Windows／外部 repo 絕對路徑，Ubuntu 無法驗證；新增旗標只略過外部 tool.path 存在性，其命令的 repo 引用仍受查核，預設完整檢查維持。索引歷史連結另核 Git object。此變更不恢復舊測試、不變更 runtime，亦不宣稱能力或部署通過。
