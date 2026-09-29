---
name: debug-bug
description: 在 terminal-arpg 內以證據定位並修正單一錯誤，保留最小回歸驗證與結果記錄。適用於測試失敗、執行錯誤、錯誤行為與回歸問題。
---

# Debug Bug

依序完成以下流程：

1. 重現問題並蒐集錯誤訊息、stack trace、輸入、環境與可觀察症狀。
2. 依 `DEBUG_TOOLING_MANDATORY_V1` 查 `docs/debugging/debug-tool-registry.json`，執行涵蓋該 capability 與 layer 的登記工具定位問題。沒有對應工具時，依 `docs/debugging/debug-tooling-policy.md` 第 5 節登記缺口，在授權範圍內製作並登記工具後使用，否則轉交 owner。
3. 以工具輸出、stack trace、測試名稱或症狀定位責任模組與最可能的資料流。
4. 只讀取定位所需的相關檔案、測試與 source of truth；停止無目的全 repo 掃描。
5. 做最小修正，保留既有契約與資料，避免順手重構。
6. 先跑能重現問題的測試，再用同一偵錯工具重跑作為回歸；依變更範圍補做 lint 或 build。
7. 將原因、修正、驗證命令、結果與仍存在的限制記錄到 `docs/CURRENT_STATUS.md` 或對應稽核文件。
8. 報告填寫 `DEBUG_TOOL_*` 欄位，執行 `node scripts/check-debug-tool-evidence.mjs --report <file>`；FAIL 時不得回報 READY。
9. 檢查差異只包含本次除錯，回報證據後停止。

不使用工具只接受 `NON_RUNTIME_CHANGE`、`BROWSER_ONLY_PRESENTATION`、`TOOL_BLOCKED_BY_RUNTIME`，並須附具體說明。「沒有工具」不是理由。
唯讀任務同樣要執行檢查：以 stdin 傳入報告（`node scripts/check-debug-tool-evidence.mjs --report -`），不需寫檔。`DEBUG_TOOL_*` 每個欄位獨立一行。無法登記缺口時列出建議的 GAP 內容，`READY / DONE = NO`。
驗收時 Project Control 以 `--final` 重跑檢查：報告必須附上檢查程式輸出的 `DEBUG_TOOL_CHECK = PASS sha256:…` 行，報告在檢查後被修改或只寫 PASS 都判定不合格。

若無法重現，記錄已嘗試的輸入與觀察結果，不以猜測替代原因；若需要改變產品規則，先停在明確的決策點。
