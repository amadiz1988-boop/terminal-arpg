# POLICY_ACTIVE 採用盤點

查核日期：2026-10-11（臺灣）；文件基準 main `1ff022677e0ccdbe3341db11734e4713ac390f46`。

範圍卡：人類要求盤點指定11節，指定未採用項目的owner及切換批次。問題等級為正確；最小解為本表、單檔commit與Linear事件。唯讀工具，不修改規則、工具、Production或既有sealed內容，不擴review。預估一檔約70行。原owner/model保持。

判定以現行固定工具及流程為準。候選版本已強制，不等於目前部署已採用。DEFAULT_PATH只表示所列現行流程證據；ENFORCED須有拒絕入口；優化完成仍另需真實量測。NOT_APPLICABLE適用授權或溝通方法，無須為此新增runtime。UNKNOWN表示資料不足，無法確認。

工具根：T=`C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep`，固定`4eaddc277b540bb8b062a0735a763a80be7a5d70`，仍綁G145。S=`C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline`，候選`7ae09d1aae98decbdf1c81cba4f8edbd92b91423`，parent `8b55b59f7d6e612464a48a3eeb3a225b27bb65b1`，其parent為4eadd。下表程式路徑均相對T；候選明列S。

| # | 章節 | 判定 | 證據 | 舊路徑位置 | owner | 切換批次 | 量測 |
|---|---|---|---|---|---|---|---|
| 1 | 驗證重用與最小部署路徑 | OPT_IN_NOT_ADOPTED | 部署規則10–25；T `krm-release-executor.mjs:1643–1648`對precheck/admit/seal每次verifyBundle及assertBundleRelease；`krm-executor-contract.mjs:677–690`未收到context時重建物件表。已有局部context，完整消費鏈未採 | `ops/ro-stack/krm-release-executor.mjs`該分支、`krm-executor-contract.mjs:predecessorEvidence/predecessorNativeRecovery`目錄fallback | G124工具；HUNT實際執行；G104沿既有證據協作 | B2：W1採用後、G112拍賣新封存前，先貫通同次正式verifier context；跨程序重用契約UNKNOWN，不直接省略其hash | 真實同批table builds、邏輯讀取bytes、verifyBundle/binding elapsed；舊691138ms僅歷史admit wall，非可省時間；新值NOT_MEASURED |
| 2 | G108後續執行規則 | OPT_IN_NOT_ADOPTED | 部署規則41–53；T `krm-release-bundle.mjs:94`仍接受undefined/CURRENT/ACCEPTED；S 8b55 `assertNewSealEvidenceClosure`已拒絕新FINALIZED前代舊模式，尚未替換active T | `ops/ro-stack/krm-release-bundle.mjs:sealPredecessorObjects`；contract `rollover.evidence_closure`；`krm-rollover-admission.mjs:420`缺值null | G124接收W1；HUNT下一批consumer | B1：4eadd→8b55→7ae09，主線D656十項登記；G145實際final後G112下一批新FINALIZED封存用ACCEPTED_BASELINE_V1。既有G145 pin不改 | fixture約1秒/4MB與歷史第6代190秒/1.43GB僅owner測試證據；正式pre-lease execution/wait/wall分列，NOT_MEASURED |
| 3 | 部署目的優先與實質阻擋判定 | NOT_APPLICABLE | 部署規則64–77規定因果判斷、最小處置及停止線；沒有可切換的工具模式 | 不適用；具體工具缺口由#1/#2列管 | PC及原owner | 沿現行派工判定；不新增治理引擎 | 個別效果UNKNOWN，不據政策宣稱速度改善 |
| 4 | 預檢範圍、順序與容量檢討固化 | OPT_IN_NOT_ADOPTED | 部署規則152–166；T已有部分inheritedControl接線及即時state檢查，但#1的完整跨階段重驗仍存在，不能以局部修正標整節完成 | 同#1 executor precheck/admit/seal；昂貴materialization前完整cheap-gate覆蓋UNKNOWN，非宣稱全部缺失 | G124；HUNT容量與操作 | 併B2，不另開實作批：保留已有便宜檢查，僅實際晚檢或重複consumer移至首次昂貴輸出前；同一驗證結果原鏈傳遞 | 首次輸出前拒絕成本、prepare/admit實際elapsed、保留/新增峰值/累計讀取/回復預留分列；全鏈效果NOT_MEASURED |
| 5 | 部署階段回饋104與過度預檢判定 | NOT_APPLICABLE | 部署規則168–181明定人工自然階段回饋、無新增hooks；重複verifyBundle finding已併#1 | 人工回饋不新增程式模式；實際重驗位置見#1 | HUNT交原104；PC去重 | 原部署自然terminal沿既有receipt一次交件；不新報告框架、不重開已結review | 引用既有elapsed/bytes；缺值NOT_MEASURED，不補跑 |
| 6 | 承接最新成果與獨立差異部署 | DEFAULT_PATH | 部署規則183–193；T `verifyBundle:367–379`核baseline/contract，`:415`核SQL superset；G145採用時沿f35，後續G126/G112保留85fc圖示但不冒accepted，中央與原卡有獨立批次 | 舊candidate仍是輸入資料，不能直接成為當前准入；未新增全專案superset checker | HUNT部署；各來源owner | 已是本PC發布準備流程；每次依actual accepted重綁，G145未final前不提前切基線 | 保留能力與exact delta按批驗收；全專案自動防退版UNKNOWN，無速度完成宣稱 |
| 7 | 部署前受控停機授權 | NOT_APPLICABLE | 部署規則「部署前受控停機授權」及10/10持續授權，明定沿原唯一owner與既有停啟工具 | 不適用，授權本身沒有producer預設值 | HUNT | 已授批次直接沿用，適用fresh gates；不逐次問人類 | 真實停機/啟動/health收據；不以授權文字當DRAIN_PASS |
| 8 | 中控成果導向持續授權 | NOT_APPLICABLE | 部署規則同名節，工程由PC決定、產品偏離才問人類；本次兩test修正與ACK→COMMIT按此完成 | 不適用，非可選runtime能力 | PC | 現行直接授權，直到人類撤回 | 不適用效能模式；不以授權當執行PASS |
| 9 | ctx-handoff能力採用 | NOT_APPLICABLE | 同名節明定採用工作方法與pc-goal-continuation技能；原Claude Code mod NOT_CONNECTED，沒有Codex adapter或自動hooks採用要求 | 外部`hooks/register.ts`不屬本repo runtime；不得把未接通當成新施工需求 | PC及原owner | 現有摘要/技能按需使用；無自動hook切換批次 | 自動恢復效果UNKNOWN；不宣稱背景hooks運作 |
| 10 | 目標里程碑與按需溝通 | NOT_APPLICABLE | 同名節及最新人類安靜heartbeat要求：只有實質狀態變化才通知，普通ACK不停鏈 | 溝通粒度，無工具模式可切換；不得為落實再造報告 | PC及原owner | 現行15分鐘續工保險按需通知；未變不新增report/current/event | 不設例行效能報告；完成/失敗/新停工/必要決策才通知 |
| 11 | Linear作為中控任務管理入口 | DEFAULT_PATH | Linear integration §10:222–231；本輪查P-G8L-1、核G148 current及更新重要轉移event `813a4783-975b-4ff8-bfd8-5571c673fde5`並讀回；全project查詢hasNextPage=false去重 | 無第二任務ledger；Linear沒有自動觀測runtime，卡片可滯後 | PC | 現行管理入口，發現錯誤current同卡修正；不新增sync系統 | 背景同步NOT_IMPLEMENTED；全歷史卡正確率UNKNOWN，不冒全專案完成 |

## 三項未採用的最小處置

- #2，FIX_MINIMAL，B1已具體到checkpoint。兩seal-binding前置已實測修正，PC核667A receiver及15refs、7ae09單test6+/6-，969行不增；中央`PC9_W1_RECEIVER_ACK_DURABLE_COMMIT_20261011`已讀回，owner移G124，W1視窗封存。這只完成source交接，尚非正式預設採用或實測完成，G8L-148保持In Progress。新產出強制ACCEPTED，既有sealed/APPLIED沿舊reader相容。
- #1，FIX_MINIMAL，B2先修同次context的直接consumer，不建立跨程序通用cache。舊資料仍可由reader合法建立context，新producer/新呼叫鏈預設傳正式verifier context；root/bundle/validator/內容失效重驗，live state仍fresh。B1後按相同輸入核剩餘差異，已由W1消除的部分不重做。切換checkpoint尚UNKNOWN，由原G124在此具名批次交付，HUNT G112真實流程量效果。
- #4，FIX_MINIMAL，與#1同B2處理；完整便宜檢查覆蓋UNKNOWN須對實際G112入口辨識，保留已有前移修正，不能憑舊文件重修。容量沿既有guard，改的是重複成本與順序，沒有新容量報告系統。對缺少合法重用契約的項目維持檢查，交exact最小缺口，不能把可變檢查刪掉。

B1/B2是本盤點的具名切換批次，未授現在修改active T或越過G145未結交易。B2和既有G138 consumer小批由G124自然checkpoint排序，互不雙寫；本盤點沒有執行工具變更。兩批同scope工程不需人類逐步批准。只有實際產品或資料保存結果偏離才RETURN_TO_USER；目前本表沒有此類項目。

## 證據與量測界線

- 文件直接讀取：[部署規則](../deployment-scope-stop-rules.md)、[Linear §10](../linear-project-control-integration.md)、[R2完成定義](../structure-efficiency-direction-v1.md)。列出的程式檔位於T的`ops/ro-stack/`，本輪直接讀固定版本；沒有執行部署或重跑有效測試。
- W1收件：`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a116b3-26ca-7c73-9f8b-80ec8e7d946b/auction-entry-patch/w1-auction-receiver-package.json`，SHA256 `667A23DC12CC4FB6DF8F7422BF076E54A600A71F8694A6721A962F81FABF35E7`；前後兩test 0/2→2/0是owner實測收據，PC直接核原始stdout與diff。885.1168ms不是部署耗時。
- 歷史57至74分鐘來自部署規則所引`service-index-split-plan-20261006.json`，本次不重算歷史。HUNT本批尚未完成，pre-lease實際執行合計UNKNOWN，人工/依賴等待與端到端wall另列；fixture值不替代正式結果。
- 本表逐節分類，#1與#4共享同一工具缺口。NOT_APPLICABLE不代表流程永遠無違規；DEFAULT_PATH不代表所有卡片/舊候選均已修正。候選S的ENFORCED不計入active T的分類。

總計：DEFAULT_PATH 2；ENFORCED 0；OPT_IN_NOT_ADOPTED 3；NOT_APPLICABLE 6。RETURN_TO_USER：無。
