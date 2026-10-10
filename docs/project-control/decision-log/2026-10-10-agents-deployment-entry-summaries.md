# AGENTS.md 部署入口摘要（2026-10-06～10-10）

狀態：DUPLICATE_SUMMARY。以下為 AGENTS.md 對部署規則各節的入口摘要，STRUCT_W3（2026-10-10）逐字移入；現行規則只在 deployment-scope-stop-rules.md 的對應章節（各段已標明）。AGENTS.md 改以單一索引指向該文件。其中 2026-10-09／10-10 段落原為 PC9（thread 01a100f2-47a5-7ca0-bc94-d3eaed71e052）未提交條文。

## 部署最小必要驗證（2026-10-06）

所有部署先遵守 [G108 第一性原理檢討與最小必要驗證](docs/project-control/deployment-scope-stop-rules.md)。以已接受的目前基線、本批差異、直接相依、必要回復及即時權限狀態界定驗證範圍，沿用仍適用的結果。祖先歷史保存供稽核，不自動成為發布前置。現有工具尚有全歷史依賴時，先完成本批最小 consumer 修正及直接驗證，保留來源、drift、lease、資料保存、回復與玩家驗收；政策更新不能代替 runtime 驗證。30 分鐘總成本與具體落實狀態依該文件最新條文。

104部署效率規則：遵守 `docs/project-control/deployment-scope-stop-rules.md`「驗證重用與最小部署路徑」。同次驗證優先共用正式verifier建立的證據索引，實際取用仍驗hash；跨階段重用須有exact身分與子檔完整性依據。只重驗失效範圍，操作前刷新可變權限／drift／資料／容量條件；有效成果沿用，階段回饋不阻塞續作。規則已生效，context修正與實測加速仍待source落實，文件不豁免現有runtime檢查。

## Storage Growth Containment V1 入口摘要段落（現行條文：「部署階段回饋104與過度預檢判定」「預檢範圍、順序與容量檢討固化」）

部署各自然階段終端（成功／失敗／確定阻擋）須由原owner交一份精簡檢討給原104，沿既有收據及G8L-104事件去重；報告送出即續合法下一階段。104以本批目的、具體失敗機制、輸入可變性、有效證據重用與最小等價檢查判斷過度預檢。詳見 `docs/project-control/deployment-scope-stop-rules.md`「部署階段回饋104與過度預檢判定」。回饋不新增部署前置，優化效果以同範圍實測裁定。

2026-10-09 預檢檢討補充：依 `docs/project-control/deployment-scope-stop-rules.md`「預檢範圍、順序與容量檢討固化」先完成本批便宜相容性檢查，再建立必要封存；依法重用不可變驗證，操作前刷新lease／drift／資料／容量等可變條件。分列封存實際大小、單次新增峰值、累計讀取與Production預留。文件固化不宣稱runtime已自動強制，在途操作沿原契約續行。

## 部署範圍與停損規則（2026-10-05 生效）

（以下為該節末句；首句保留在 AGENTS.md「部署與容量」，第二句移入 2026-10-06 三十分鐘決策歷史。現行條文：deployment-scope-stop-rules.md 開頭「本文件優先於舊派工中的無界接續」。）

此使用者最新決策優先於舊派工的無界接續要求。

### 部署前受控停機（2026-10-09 人類授權）

已授部署批次由唯一 Production owner 於前置檢查完成後，依既有工具排空在途操作、確認進度保存，停止受影響服務並確認退出，再替換、受控啟動及驗收；必要停啟無須逐次請准。完整條款見 `docs/project-control/deployment-scope-stop-rules.md`「部署前受控停機授權」。主機重開機後先核實際服務／journal／lease／一次性 claim，依真實收據續作；在途原子操作不因政策更新重跑。文件固化不代表新增 runtime 自動強制。

## 持續停機更新授權（2026-10-10）

人類已明示「之後都可以停機更新 我授權」。已授更新沿原唯一部署owner與canonical停止／更新／啟動／驗收流程執行，例行停機不再逐次請准。舊Dashboard無完整排空能力時，本次G114可按明文直接停機例外處理並如實標示DRAIN_NOT_AVAILABLE。來源、drift、lease、資料保存、回復、容量及真Player／Browser驗收保留。詳見docs/project-control/deployment-scope-stop-rules.md「持續受控停機更新授權」最新節。
