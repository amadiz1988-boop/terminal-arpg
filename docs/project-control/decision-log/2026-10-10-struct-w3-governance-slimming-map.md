# STRUCT_W3 治理瘦身對照表（2026-10-10）

工作線：STRUCT_W3_GOVERNANCE_SLIMMING（Linear G8L-150）。依據：[結構效率方向 V1](../structure-efficiency-direction-v1.md) R3。本表列出改寫前每個標題的分類與去處，確認現行規則沒有遺失；所有移動都是逐字搬移，未改寫語意。

改寫前來源：AGENTS.md 2,264 行、92 個標題（SHA256 `F3A9B28A783D0E00C090B8B295DE624184138F012086BF3E6F79027D56E51A50`）；deployment-scope-stop-rules.md 313 行、27 個標題（SHA256 `A2AD537B3869856E59437D732613501BD9A8316ADF8324C1D4114B254A906C6F`）。兩檔都含 PC9 未提交條文。改寫後 AGENTS.md 289 行，部署規則 293 行。產生時比對上述 hash，並檢查原檔 1,680 種非空行全部出現在新檔（標題層級不計）。

分類：CURRENT 現行保留；DETAIL 現行細則，移至主題檔（屬 AGENTS.md policy，效力相同）；SUPERSEDED 已被取代，原文移入 decision-log；DUPLICATE_SUMMARY 為其他文件現行章節的入口摘要，原文移入 decision-log；HISTORY 為事故分析或一次性處置。［PC9］表示該節為 PC9（thread 01a100f2-47a5-7ca0-bc94-d3eaed71e052）在改寫時尚未提交的條文，已完整吸收。

## AGENTS.md（92 個標題）

| 原行 | 原章節 | 分類 | 去處 |
| --- | --- | --- | --- |
| 1 | 鬼島傳說工作規則（標題與前言） | CURRENT | AGENTS.md（保留） |
| 5 | 結構效率方向（2026-10-10） | CURRENT | AGENTS.md（保留） |
| 9 | 中控成果導向持續授權（2026-10-10，優先適用）［PC9］ | CURRENT | AGENTS.md（保留）；現行全文在 deployment-scope-stop-rules.md 同名節 |
| 15 | 部署最小必要驗證（2026-10-06） | DUPLICATE_SUMMARY | decision-log/2026-10-10-agents-deployment-entry-summaries.md；現行：部署規則「G108 第一性原理檢討與最小必要驗證」「驗證重用與最小部署路徑」 |
| 21 | Storage Growth Containment V1［PC9］ | CURRENT＋DUPLICATE_SUMMARY | 容量止血條文與旗標區塊保留於 AGENTS.md「部署與容量」；104 回饋與預檢兩段入口摘要移 decision-log/2026-10-10-agents-deployment-entry-summaries.md |
| 55 | Headless Control Authority | CURRENT | AGENTS.md（保留） |
| 71 | Admin Access Boundary（含 task-model-router 段） | CURRENT | AGENTS.md（保留） |
| 77 | Project Control Dispatch Standard | DETAIL | agents-pc-dispatch.md |
| 98 | USER_RELAY_MINIMIZATION_V1 | DETAIL | agents-pc-dispatch.md |
| 133 | LINEAR_TRACKING_PLANE_V1（含鐵律清單、GitHub First Production 硬規則） | DETAIL | agents-pc-dispatch.md |
| 135 | Linear 優先管理與保留已部署成果（2026-10-08） | DETAIL | agents-pc-dispatch.md |
| 189 | （非標題）LINEAR_TRACKING_PLANE_V1 內「GitHub First Production 硬規則」段落 | DETAIL＋CURRENT 摘錄 | agents-pc-dispatch.md 保留全文；前 8 行逐字複製到 AGENTS.md「部署與容量」（2026-10-10 PC 收件 FIX_MINIMAL） |
| 203 | 1. Development Method（含前置「本節固定…」段） | CURRENT | AGENTS.md（保留） |
| 231 | SYNTHETIC_FIRST_DEBUGGING_GATE_V1 | DETAIL | agents-debugging-acceptance.md |
| 302 | DEBUG_TOOLING_MANDATORY_V1 | DETAIL | agents-debugging-acceptance.md |
| 326 | CONTINUOUS_REFERENCE_MINING_V1 | DETAIL | agents-reference-gates.md |
| 392 | 2. Project Control Migration | DETAIL | agents-pc-dispatch.md |
| 413 | 3. Worker Dispatch Format | DETAIL | agents-pc-dispatch.md |
| 436 | 4. Search Policy | DETAIL | agents-routing-context.md |
| 468 | 5. Canonical Source | CURRENT | AGENTS.md（保留） |
| 483 | 6. Single Runtime Policy | CURRENT | AGENTS.md（保留） |
| 487 | 7. OpenKore Policy | CURRENT | AGENTS.md（保留） |
| 491 | 8. Project Control Priority | CURRENT | AGENTS.md（保留） |
| 506 | 9. UI Policy | CURRENT | AGENTS.md（保留） |
| 510 | 10. Token / Context Policy | DETAIL | agents-pc-dispatch.md |
| 518 | 11. Git Checkpoint Policy | CURRENT | AGENTS.md（保留） |
| 548 | 12. Completion Definition | CURRENT | AGENTS.md（保留） |
| 566 | 13. Current Product Decision Examples | DETAIL | agents-product-direction.md |
| 579 | 14. Default Workflow | DETAIL | agents-debugging-acceptance.md |
| 594 | 15. Reporting Discipline | CURRENT | AGENTS.md（保留） |
| 616 | 16. Browser / UI Live Acceptance Policy | DETAIL | agents-debugging-acceptance.md |
| 678 | 17. Canonical Workline Templates | DETAIL | agents-pc-dispatch.md |
| 720 | CONTINUE_IN_PLACE_EXECUTION_POLICY | DETAIL | agents-pc-dispatch.md |
| 738 | Short-Term Product North Star | DETAIL | agents-product-direction.md |
| 750 | Character Life & Social Simulation Direction 鐵律 | DETAIL | agents-product-direction.md |
| 814 | Routing First 鐵律 | DETAIL | agents-routing-context.md |
| 816 | Routing Bootstrap — Canonical Path Derivation | DETAIL | agents-routing-context.md |
| 858 | Routing Extension — Shared Governance Exact-Path Access | DETAIL | agents-routing-context.md |
| 877 | Routing Extension — Shared Support / Harness Roots | DETAIL | agents-routing-context.md |
| 892 | Routing Extension — Logical Workline Semantics | DETAIL | agents-routing-context.md |
| 907 | Kilo New-Conversation Absolute Path Rule | DETAIL | agents-routing-context.md |
| 963 | Persistent Agent 單一來源權威 | DETAIL | agents-routing-context.md |
| 992 | Web／SERVER_AGENT W1–W4 Closure Source | DETAIL | agents-routing-context.md |
| 1012 | Single Runtime Policy 鐵律 | CURRENT | AGENTS.md（保留） |
| 1044 | 第一性原理優先鐵律 | DETAIL | agents-debugging-acceptance.md |
| 1069 | Representative Evidence / Test Acceleration Rule | DETAIL | agents-debugging-acceptance.md |
| 1079 | Pre-Implementation Reuse Gate 鐵律 | DETAIL | agents-reference-gates.md |
| 1103 | Player-flow First 測試鐵律 | DETAIL | agents-debugging-acceptance.md |
| 1114 | OPENKORE-REFERENCE / PA-RUNTIME POLICY 鐵律 | DETAIL | agents-reference-gates.md |
| 1132 | OpenKore policy 1. Runtime Authority | DETAIL | agents-reference-gates.md |
| 1143 | OpenKore policy 2. OpenKore Permanent Value | DETAIL | agents-reference-gates.md |
| 1150 | OpenKore policy 3. Learn and Reproduce, Do Not Re-enable | DETAIL | agents-reference-gates.md |
| 1156 | OpenKore policy 4. Default Restoration Strategy | DETAIL | agents-reference-gates.md |
| 1175 | OpenKore policy 5. No Duplicate Engine Policy | DETAIL | agents-reference-gates.md |
| 1189 | OpenKore policy 6. PA Replaces OpenKore's Runtime Role | DETAIL | agents-reference-gates.md |
| 1199 | OpenKore policy 7. Data Migration Principle | DETAIL | agents-reference-gates.md |
| 1218 | OpenKore policy 8. State vs Event | DETAIL | agents-reference-gates.md |
| 1232 | OpenKore policy 9. Restore First, Optimize Second | DETAIL | agents-reference-gates.md |
| 1253 | OpenKore policy 10. Project Control Default Decision | DETAIL | agents-reference-gates.md |
| 1271 | OpenKore policy 11. Short Form Rule | DETAIL | agents-reference-gates.md |
| 1282 | OpenKore policy 12. Operational Compliance Gate (MANDATORY) | DETAIL | agents-reference-gates.md |
| 1310 | OpenKore policy OpenKore Reference Atlas integration | DETAIL | agents-reference-gates.md |
| 1349 | OpenKore policy 12A. OPENKORE_REFERENCE_FIRST_HARD_GATE | DETAIL | agents-reference-gates.md |
| 1515 | OpenKore policy 12B. OPENKORE_CORE_ALIGNMENT_VETO | DETAIL | agents-reference-gates.md |
| 1587 | OpenKore policy 13. Mature rAthena Reference Policy | DETAIL | agents-reference-gates.md |
| 1638 | OpenKore policy 13A. Mature Capability Reuse First | DETAIL | agents-reference-gates.md |
| 1697 | OpenKore policy 13B. RO Ecosystem Reuse First | DETAIL | agents-reference-gates.md |
| 1747 | PLAYER WEB RESPONSE EXPERIENCE POLICY 鐵律 | DETAIL | agents-product-direction.md |
| 1843 | OpenKore Exit 驗收鐵律 | DETAIL | agents-debugging-acceptance.md |
| 1853 | rAthena Reference Atlas Lookup Gate | DETAIL | agents-reference-gates.md |
| 1901 | Quest Flow First Hard Gate | DETAIL | agents-reference-gates.md |
| 1956 | 新工作讀取順序 | DETAIL | agents-repo-workflow.md |
| 1969 | Source of truth | DETAIL | agents-repo-workflow.md |
| 1988 | RO 來源真實性 | DETAIL | agents-reference-gates.md |
| 2013 | 修改範圍 | DETAIL | agents-repo-workflow.md |
| 2023 | 驗證流程 | DETAIL | agents-repo-workflow.md |
| 2039 | 公開版本發布閘門 | DETAIL | agents-repo-workflow.md |
| 2053 | 提交流程 | DETAIL | agents-repo-workflow.md |
| 2063 | 新 Work／Codex 啟動指令 | DETAIL | agents-repo-workflow.md |
| 2071 | 專案 Skills | DETAIL | agents-repo-workflow.md |
| 2086 | Execution Budget / No-Progress Circuit Breaker | DETAIL | agents-routing-context.md |
| 2098 | Context Budget / Routing Report 鐵律 | DETAIL | agents-routing-context.md |
| 2100 | Context Budget 任務開始前強制 Routing 驗證 | DETAIL | agents-routing-context.md |
| 2122 | Context Budget 固定任務開頭格式 | DETAIL | agents-routing-context.md |
| 2137 | Context Budget 搜尋範圍鐵律 | DETAIL | agents-routing-context.md |
| 2159 | Context Budget 跨 Worktree 搜尋例外規則 | DETAIL | agents-routing-context.md |
| 2171 | Context Budget Bounded Tool 推薦模式 | DETAIL | agents-routing-context.md |
| 2186 | Context Budget 異常門檻 | DETAIL | agents-routing-context.md |
| 2197 | Context Budget Conversation Budget（對話預算） | DETAIL | agents-routing-context.md |
| 2215 | Context Budget 固定任務結尾 CONTEXT_REPORT 模板 | DETAIL | agents-routing-context.md |
| 2252 | 部署範圍與停損規則（2026-10-05 生效） | CURRENT＋SUPERSEDED＋DUPLICATE_SUMMARY | 首句保留 AGENTS.md「部署與容量」；第二句（同批 30 分鐘預算）SUPERSEDED → decision-log/2026-10-06-deployment-30-minute-limit.md，取代者：部署規則「取消半小時部署硬限制」；末句 → decision-log/2026-10-10-agents-deployment-entry-summaries.md |
| 2258 | 部署前受控停機（2026-10-09 人類授權）［PC9］ | DUPLICATE_SUMMARY | decision-log/2026-10-10-agents-deployment-entry-summaries.md；現行：部署規則「部署前受控停機授權」 |
| 2262 | 持續停機更新授權（2026-10-10）［PC9］ | DUPLICATE_SUMMARY | decision-log/2026-10-10-agents-deployment-entry-summaries.md；現行：部署規則「持續受控停機更新授權」 |

## deployment-scope-stop-rules.md（27 個標題）

| 原行 | 原章節 | 分類 | 去處 |
| --- | --- | --- | --- |
| 1 | 部署範圍與停損規則（標題、生效／適用說明） | CURRENT | deployment-scope-stop-rules.md 開頭 |
| 3 | 驗證重用與最小部署路徑（2026-10-09） | CURRENT | deployment-scope-stop-rules.md 一 |
| 20 | G108 第一性原理檢討與最小必要驗證（2026-10-06） | CURRENT（第 8 點 SUPERSEDED） | deployment-scope-stop-rules.md 一；第 8 點 → decision-log/2026-10-06-deployment-30-minute-limit.md |
| 24 | 已確認問題與責任 | CURRENT | deployment-scope-stop-rules.md 一 |
| 34 | 後續執行規則 | CURRENT | deployment-scope-stop-rules.md 一 |
| 52 | 這次為何卡住 | HISTORY | decision-log/2026-10-05-deployment-incident-and-immediate-actions.md |
| 62 | 每次部署的必要工作 | CURRENT | deployment-scope-stop-rules.md 一 |
| 73 | 部署前先判斷是否拆批 | CURRENT | deployment-scope-stop-rules.md 一 |
| 88 | 固定停止線 | CURRENT | deployment-scope-stop-rules.md 一 |
| 101 | 2026-10-05 立即處置 | SUPERSEDED | decision-log/2026-10-05-deployment-incident-and-immediate-actions.md；取代者：「取消半小時部署硬限制」 |
| 109 | 依據 | CURRENT | deployment-scope-stop-rules.md 結尾 |
| 117 | 已知部署問題的固定處置（2026-10-05） | CURRENT | deployment-scope-stop-rules.md 一 |
| 121 | 先完成便宜的輸入檢查，再執行耗時封存 | CURRENT | deployment-scope-stop-rules.md 一 |
| 137 | 修正、重試與落實責任 | CURRENT | deployment-scope-stop-rules.md 一 |
| 151 | 目標里程碑與按需溝通（2026-10-06） | CURRENT | deployment-scope-stop-rules.md 三 |
| 167 | 中控定期存活巡檢補充（2026-10-06） | CURRENT | deployment-scope-stop-rules.md 三 |
| 171 | 每批部署三十分鐘上限（2026-10-06）［PC9］ | SUPERSEDED | decision-log/2026-10-06-deployment-30-minute-limit.md；取代者：「取消半小時部署硬限制」 |
| 183 | 取消半小時部署硬限制（2026-10-06）［PC9］ | CURRENT | deployment-scope-stop-rules.md 一 |
| 191 | 部署目的優先與實質阻擋判定（2026-10-07）［PC9］ | CURRENT | deployment-scope-stop-rules.md 一 |
| 205 | 完整目標派工與回中控原因（2026-10-08）［PC9］ | CURRENT | deployment-scope-stop-rules.md 三 |
| 220 | ctx-handoff 能力採用（2026-10-08）［PC9］ | CURRENT | deployment-scope-stop-rules.md 三 |
| 238 | 承接最新成果與獨立差異部署（2026-10-08） | CURRENT | deployment-scope-stop-rules.md 一 |
| 250 | 部署前受控停機授權（2026-10-09）［PC9］ | CURRENT | deployment-scope-stop-rules.md 二 |
| 264 | 預檢範圍、順序與容量檢討固化（2026-10-09）［PC9］ | CURRENT | deployment-scope-stop-rules.md 一 |
| 280 | 部署階段回饋104與過度預檢判定（2026-10-09）［PC9］ | CURRENT | deployment-scope-stop-rules.md 一 |
| 295 | 持續受控停機更新授權（2026-10-10）［PC9］ | CURRENT | deployment-scope-stop-rules.md 二 |
| 302 | 中控成果導向持續授權（2026-10-10）［PC9］ | CURRENT | deployment-scope-stop-rules.md 三 |

## 判定說明

- 三十分鐘時限：2026-10-05 取消、10-06 恢復、10-06 同日再取消。「取消半小時部署硬限制」明文覆蓋前兩者及 G108 第 8 點，判定無矛盾；AGENTS.md 原「部署範圍與停損規則」第二句的同批 30 分鐘預算一併列 SUPERSEDED。
- 部署規則章節順序改為「一、部署範圍與驗證／二、受控停機／三、中控與 owner 協作」，各節標題維持原名，既有「見某節」引用仍可找到。
- 主題檔內「AGENTS.md remains policy authority」等語句由主題檔開頭說明涵蓋，權威範圍不變。

## 延後候選（本窗未做）

- 部署規則一節內重疊條文（驗證重用、G108、預檢、部署目的）的散文合併：需改寫原文，有語意偏移風險，留待有具名部署批次時再做。
- 其他 docs/project-control 文件整併（約 57 檔），以及 project-control-response-protocol、Baton、workline template 與主題檔之間的重複內容。
- 已登記 801～1,500 行檔案的上限目前為 1,500 行；是否改為不得增加，待 R5 owner 決定。
- STRUCT_W1 把 krm 工具（主 checkout 目前沒有）合入時，既有大檔須在基線中手動登記，以 git diff 審閱。
