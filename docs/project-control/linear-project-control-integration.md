# Linear / Project Control Integration V1

WORKLINE_ID = CI824_LINEAR_PROJECT_CONTROL_INTEGRATION_V1
POLICY_AUTHORITY = AGENTS.md
BATON_AUTHORITY = [Baton Governance Protocol V1](baton-governance-protocol-v1.md)
LINEAR_ROLE = DURABLE_WORK_TRACKING / TRACKING_PLANE_ONLY
PRODUCTION_TOUCHED = NO
GOVERNANCE_BASE = a7e66cbff9c010de1e0a8231d3c32c34676107c2

## 1. 專案對應與範圍

- Codex 專案：**鬼島 work 實作**，projectId `55d82d15-1fc3-4f9e-b79a-f126be109256`。
- Canonical checkout：`C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg`。
- Linear workspace：[g8land](https://linear.app/g8land)，ID `993ef541-57aa-47de-a4f2-89d711fb4429`。
- Linear team：G8land，ID `eeac3d42-e3b3-4528-99c6-df4d16da5fb5`。
- Linear project：[鬼島傳說｜Project Control](https://linear.app/g8land/project/67ea2cf13489)，ID `P-G8L-1`，UUID `f6aea2a7-4ee2-4006-a1fd-9f57fe63b413`。
- 初始整合：[G8L-5](https://linear.app/g8land/issue/G8L-5)。本聊天未綁定 projectId，但 cwd 與上述 checkout 相同。

2026-09-28 實測 connector 可讀 workspace/team/issues，可寫 project/milestone/issue/label/comment/document。
Initiative listing 回覆 `Tool list_initiatives not found`，本次保留 N/A。
使用同一 project 的六個 milestones 分類 M1、M2、Governance、UI、Economy、Backlog。
現有 team workflow 與 onboarding issues 保留原樣；沒有建立第二 workspace。

## 2. 權威與相容性

Linear 是工作追蹤的持久入口，保存 owner、phase、blocker、handoff、ACK、next action 與證據指標。
Project Control 保留全域決策、派工與最終接受權；GitHub 保留 source/commit/PR/ref 權威；
rAthena 保留世界與交易權威；Production receipts 保留部署事實。

以 canonical Baton contract 解讀原始 Linear brief：RECEIVER_ACK 只證明 readiness；
只有 PC durable COMMIT 才轉移 owner。終態 active owner count 為 0，
`CURRENT_BATON_OWNER = N/A`，另存 `LAST_OWNER`、`ACK_AUTHORITY = PROJECT_CONTROL`。
原 brief 的「回中控」表達治理收件，不建立 terminal execution owner。

正式 Baton runtime 為 `NOT_ACTIVATED`；Phase 2A 已接受並關閉，Phase 2B 未授權。
本整合不啟用 ledger、不修改 epoch、不建立 scheduler 或競爭的 baton system。
未啟用時用正式派工與可核對決策指標記錄工作；未知 epoch/receipt 填 N/A。
啟用後依唯一 ledger receipt 投影，Linear 不能提供執行 admission。

Linear connector 沒有經驗證的 atomic CAS / 多 writer lock / transition enforcement。
先讀後寫、patch 與 readback 僅供減少覆寫及確認儲存，不能宣稱 atomic transfer。
人工把卡片拖到 Done 不構成 Project Control ACK；發現不符時標 NEEDS_CHECK，核對 evidence，
保留事件並修正 tracking state。所有安全與執行權仍由原契約判定。

## 3. 一條 meaningful workline 一張卡

先以 project + exact WORKLINE_ID 搜尋；無 ID 的舊線先以 thread ID、標題與 source checkpoint 核對。
已有卡片就續用，同 owner 續作不建副本。原 ID 未查得填 N/A，保留 import key 與來源，
核對後補入。匯入本身不派工、不重新開啟完成項目、不授權 roadmap 實作。
若 workline 下有正式 bounded child，另建 child card 並連 parent，parent completion 獨立驗收。
同一 F 聊天執行 child 時，parent 可等待依賴，child WORKING；不因此把 F 判成停工。

每張管理卡 description 最上方固定保留：

```text
PROJECT = 鬼島傳說
PROJECT_CONTROL_BATON = CI-824-TW
WORKLINE_ID = N/A
OWNER_WINDOW = N/A
STATUS = N/A
CURRENT_PHASE = N/A
CURRENT_BATON_OWNER = N/A
HANDOFF_ID = N/A
ACK_STATUS = N/A
SOURCE_SHA = N/A
PRODUCTION_SHA = N/A
BLOCKER = N/A
NEXT_OWNER = N/A
RETURN_ID = N/A
PROJECT_CONTROL_ACK = N/A
LAST_CONFIRMED_GOOD = N/A
LAST_UPDATED = N/A
EVIDENCE = N/A
```

LAST_UPDATED 使用 UTC ISO 8601，代表本次有效狀態更新；另保留 evidence 原始時間。
未知、不適用或未取得欄位一律 N/A，在正文說明原因；不猜 owner、SHA、ACK 或執行狀態。
SOURCE_SHA 與 PRODUCTION_SHA 分開；候選 release 不填入 Production 欄位。
依 LINEAR_TRACKING_PLANE_V1 另列 OWNER、PARENT_WORKLINE、SOURCE_SHA_OR_CHECKPOINT、
FIRST_BROKEN_TRANSITION、PRODUCTION_TOUCHED、HANDOFF_FROM、HANDOFF_TO、HANDOFF_STATUS、
ACK_ID、LINEAR_ISSUE、LINEAR_SYNC。按需附 TASK_ID、thread ID、LAST_OWNER、COMMIT_RECEIPT、
OBSERVED_AT、EXPECTED_REVISION、BATON_EPOCH。
Linear assignee 是帳號身分，OWNER_WINDOW 是工作窗；不把使用者帳號當 Worker actor。

## 4. 狀態映射

| Logical state | Existing Linear status | 標籤／必要欄位 |
| --- | --- | --- |
| BACKLOG | Backlog | 未派工 |
| READY | Todo | 已具備接續條件，仍需正式派工 |
| WORKING | In Progress | PC:WORKING；正式派工與當前執行證據 |
| WORKING_WITH_DECISION_PENDING | In Progress | PC:WORKING + PC:WAITING_DECISION；列合法獨立步驟 |
| WAITING_ACK | In Progress | PC:WAITING_ACK；ACK_STATUS WAITING；原 owner |
| WAITING_COMMIT | In Progress | PC:WAITING_ACK 作交接等待檢視；ACK_STATUS ACCEPTED；原 owner；仍無接收方執行權 |
| WAITING_DECISION | In Progress | PC:WAITING_DECISION；精確 BLOCKER；原 owner |
| BLOCKED / WAITING_DEPENDENCY | In Progress | PC:BLOCKED；精確原因及 dependency |
| WAITING_PC_ACK / FINAL_RETURN_PENDING | In Progress | PC:PC_ACK_PENDING；RETURN_ID；PROJECT_CONTROL_ACK WAITING |
| PAUSED / STANDBY | Backlog | PC:PAUSED；不得自動恢復 |
| DONE / FINAL_RETURN_ACKED | Done | 相符 return 的 PC ACCEPT receipt；active owner 0 |
| SUPERSEDED | Canceled | PC SUPERSEDE receipt；保留 successor 與原因；不標 Done |

標籤為 project convention。`PC:NEEDS_CHECK` 標記未知／過期／衝突；`PC:TEST` 隔離合成驗收。
更新時只增刪此工作狀態所需 PC labels，保留其他 labels 與使用者文字。

## 5. Worker 短契約

1. 開始：讀既有 issue + canonical evidence，保存 WORK_STARTED，更新 WORKING/phase/checkpoint。
2. 新 blocker：保存 BLOCKED、原因、owner、可續作範圍與下一步。
3. 決策：保存 DECISION_REQUEST，原 owner 保留；有合法獨立步驟才用 WORKING_WITH_DECISION_PENDING。
4. OFFER：保存 exact HANDOFF_ID、FROM、TO、WORKLINE_ID、CHECKPOINT、NEXT_PHASE；
   WAITING_ACK，sender 保持 baton。retry 用同一 ID/body。
5. RECEIVER_ACK：記 HANDOFF_ACK、ACK_FROM、ACK_TO、RECEIVED、ACCEPTED、來源與 next phase；
   header STATUS 記 WAITING_COMMIT，owner 仍為 sender；PC:WAITING_ACK 僅為共用交接等待標籤。
   拒絕／逾時保留原 owner，依 canonical retry 規則處理。
6. COMMIT：核對 PC durable receipt 的 task/ID/owner/epoch/revision 後，才更新 owner、WORKING，
   保存 HANDOFF_COMMITTED 與 receipt。接收者讀回 committed authority 後執行。
7. FINAL_RETURN：先封存 evidence 与 stable RETURN_ID/body，再記 FINAL_RETURN、WAITING_PC_ACK；
   worker owner 保留。缺 receipt 時明列 RETURN_DELIVERY_UNCONFIRMED，不假造正式 return。
8. PC ACK：核對同 RETURN_ID、ACK_ID、disposition 與 evidence；只有 ACCEPT 才 Done。
   SUPERSEDE 投影 Canceled 並保留 successor；REJECT 記原因依 canonical state 續作。
   Chat send success 只作通知。此映射承接 a7e66cbf 的 LINEAR_TRACKING_PLANE_V1。

description 保存目前狀態；comments 以新 event append，保留原始歷史。
每個 event 包含 EVENT_ID、occurred_at、actor/source evidence、WORKLINE_ID、TASK_ID（若有）、
HANDOFF_ID/RETURN_ID、checkpoint、next phase。重試先讀回同 EVENT_ID，避免 duplicate comment；
不同 body 同 ID 標 conflict，不盲目覆寫。Import 使用 IMPORT_SNAPSHOT，不回填虛構歷史事件。

Linear 產生的 comment ID、createdAt、author 可作 EVENT_ID、occurred_at、actor；
重試另以 stable operation ID 查既有 event。合成測試 actor 必須另標 TEST_*，避免冒充真實 PC。

connector 失敗時先確認 unknown write outcome；保存原事件與待同步指標於該任務的既有 durable
evidence。Git/Baton/既有 inbox 繼續按原契約運作；不因 tracking 離線剝除 owner。
恢復時重讀 issue/history 與 authority，補同步同事件，不重跑施工。
只在重要狀態轉移更新，沒有每分鐘 heartbeat。

## 6. 忘記工作與查詢規則

目前 connector 沒有 saved-view 工具；以下為確切 project filter convention，供 UI 建立 views。
所有正常 views：Project = P-G8L-1；Label excludes PC:TEST；保留未指派項目。

| View | Additional filters |
| --- | --- |
| ACTIVE NOW | Status In Progress AND label PC:WORKING |
| WAITING ACK | Status In Progress AND label PC:WAITING_ACK |
| WAITING PROJECT CONTROL | Status In Progress AND label any of PC:WAITING_DECISION, PC:PC_ACK_PENDING |
| BLOCKED | Status In Progress AND label PC:BLOCKED |
| READY NEXT | Status Todo |
| PAUSED / LATER | Status Backlog |
| DONE THIS WEEK | Status Done AND completedAt within current calendar week |
| NEEDS CHECK | label PC:NEEDS_CHECK |

PC 先讀此 project issues/control header，回答誰在工作、誰受阻、哪筆 handoff/return 缺 ACK。
有 freshness/gap 標記才精讀來源；卡片未提供證據時回報 UNKNOWN。
Linear 儲存了這些狀態，不自動觀測 Codex 思考、停工或 gameplay。
既有執行中聊天不會自動重新載入新增文件；於後續正式 continuation 採用契約。

Stale convention 建議值：WORKING 24 小時、WAITING_ACK 30 分鐘、WAITING_PC_ACK 24 小時
沒有 meaningful update 時標 NEEDS_CHECK。這些是追蹤建議，未建立自動排程；
不以 timeout 自動換 owner、重派、重啟或標 Done。LAST_UPDATED 與 evidence 時間需共同檢查，
單純改標籤不當作施工進展。

## 7. 初始匯入證據索引（2026-09-28）

下表為匯入快照，後續即時狀態讀 Linear；本文件不維護第二份 active ledger。

| Workline/topic | Classification / issue | Evidence |
| --- | --- | --- |
| M1 Local Hunting final closure | CLOSED historical；不重開 | F｜M1 最終整合 turn 01a0e287-84b0-7472-a227-ba1ba6e2bc28；protocol 明列 M1 CLOSED；Web 3b9a02c、治理 94604916，限當時收據 |
| KRM release parent | WAITING_DEPENDENCY [G8L-6](https://linear.app/g8land/issue/G8L-6) | Project Control 6；candidate edd0972f / 8382039d；正式部署尚未驗收 |
| KRM executor child | WORKING [G8L-7](https://linear.app/g8land/issue/G8L-7) | F turn 01a0e5f3-f1b4-7c11-82f2-80fdeb9a97c3 |
| Auto Farm Monitor/Settings IA | WAITING_PC_ACK [G8L-8](https://linear.app/g8land/issue/G8L-8) | A ef495af2；F edd0972f 已整合，source/local Browser 證據與 Production 分開 |
| Merchant integration | WAITING_PC_ACK [G8L-9](https://linear.app/g8land/issue/G8L-9) | MW a81b3923；F edd0972f；SQL/live 未驗收 |
| Refine Native bridge | WAITING_PC_ACK [G8L-10](https://linear.app/g8land/issue/G8L-10) | Native 8382039d 風險投影；F edd0972f；正式精煉未驗收 |
| Kafra storage integration | WAITING_PC_ACK [G8L-11](https://linear.app/g8land/issue/G8L-11) | KW 7cc06ff0；F edd0972f；真實存領未驗收 |
| A2 / Heimdall Production | BLOCKED [G8L-12](https://linear.app/g8land/issue/G8L-12) | A2 9c4f78d0；正式快取／玩家驗收未確認 |
| Baton solidification | Phase 2A CLOSED；debt PAUSED [G8L-13](https://linear.app/g8land/issue/G8L-13) | e334dcd2；protocol section 12；Phase 2B NOT_AUTHORIZED |
| M2 Quest blueprint | WAITING_PC_ACK [G8L-14](https://linear.app/g8land/issue/G8L-14) | Q turn 01a0e328-f8f0-71f1-96a4-c6fe4e3427a7；唯讀審閱稿、6 項決策、IMPLEMENTATION_AUTHORIZED NO |
| Offline footprint modal removal | UNKNOWN；合併證據核對 [G8L-15](https://linear.app/g8land/issue/G8L-15) | 指定 current docs 與已讀報告未取得個別狀態 |
| Equipment Player-Web classification gap | UNKNOWN；G8L-15 | 缺 exact workline/owner/closure evidence |
| GLOBAL_AUTOLOOT authoritative closure | UNKNOWN；G8L-15 | M1 CLOSED 不代替個別權威收據 |
| Fleet quarantine audit | HISTORICAL_RECOVERY_COMPLETE；不新增恢復卡 | OPS turn 01a0d749-04af-7b22-9925-2daf8aff5742 報告累計 13 名、隔離 0；今日 fleet NOT_MEASURED |

來源工作聊天：F `01a0e3b5-42e5-7260-9725-3aebcdf16193`；A `01a0b87f-e1a9-79b0-9524-356b540a3cac`；
MW `01a0e305-acd9-7811-9010-aef848ff40f2`；RW `01a0e350-145f-7ce3-aa3f-06416e2a9131`；
KW `01a0e351-6c1b-7d50-91b7-1a53d85542f2`；A2 `01a0dc1a-4a88-78c0-a747-76c8f96effdb`；
Q `01a0e328-f4c9-72e0-8892-6db299973f02`；OPS `01a0d3cc-04c3-79b0-b4a5-697aa69193ac`。
中控為 Project Control 6 `6ab8fa20-6068-83e8-8f8e-f48a926841a6`。
本次只讀 current messages，未把 thread title/status 當 ownership authority。

## 8. Dry-run 與可驗證界限

[G8L-16](https://linear.app/g8land/issue/G8L-16) 為唯一 SYNTHETIC_TEST；不建立遊戲角色或 runtime。
使用 TEST_SENDER、TEST_RECEIVER、TEST_PROJECT_CONTROL 模擬 actor，真實呼叫 Linear 儲存及獨立讀回。
七個階段：READY → WORK_STARTED → HANDOFF_OFFER → HANDOFF_ACK → HANDOFF_COMMITTED
→ FINAL_RETURN / WAITING_PC_ACK → simulated PROJECT_CONTROL_ACK / DONE。

每階段驗 description 全部 control fields、Linear status 及 comment；HANDOFF_ACK 後 owner
仍為 TEST_SENDER；FINAL_RETURN 後仍為 In Progress/TEST_RECEIVER；simulated ACK 後 owner N/A。
HANDOFF_ID `CI824_LINEAR_TEST_20260928_H1`；RETURN_ID `CI824_LINEAR_TEST_20260928_R1`。
第一輪 ACK snapshot 用 WAITING_ACK bucket 並在 CURRENT_PHASE 明列 ACKED_WAITING_COMMIT；
並行 a7e66cbf 契約落地後，後續規則以 WAITING_COMMIT 明確區分，原測試事件保留。
測試覆蓋 tracking/readback 與程序映射，未證明真實跨 Worker delivery、自動 CAS、
身份鑑別、多 writer atomicity、Linear server-side Done gate 或斷電耐久性。
正式整合 G8L-5 保持 WAITING_PC_ACK，測試 ACK 不會關閉正式工作。

## 9. 驗收與開放限制

INITIAL_IMPORT = 10 工作卡 + G8L-5 整合卡 + G8L-16 測試卡。
LABELS = 8；MILESTONES = 6；INITIATIVE = UNAVAILABLE。
SAVED_VIEWS = FILTER_CONVENTION_DOCUMENTED；BACKGROUND_SYNC = NOT_IMPLEMENTED。
缺少原始 ID/ACK 的 imported cards 留 N/A + NEEDS_CHECK；由 PC 核對既有 evidence，
保留有價值的 pending work，避免另派重做。歷史資料與今日 Production 狀態各自標時間。
GitHub linking 只提供已報告 exact SHA 的來源指標；本輪不重做 release provenance acceptance。
本次 final receipt、測試 readback 結果與 Git checkpoint 由 G8L-5 append-only comment 保存。

## 10. Linear 作為中控任務管理入口（2026-10-08 最新人類要求）

來源：使用者要求所有任務進入管理介面，任務管理仰賴 Linear，發現漏列立即補列，部署新功能須保留已接受成果。本節覆蓋相衝突的歷史管理方式，未衝突產品需求與正式權責保留。

範圍卡：正確等級；補列與拆分既有工作、固化三份既有規則及中央決策。驗收為可由 Linear 查得完整目標、owner、階段、阻擋、下一步、依賴與證據；部署保留規則明確。最小解使用既有 project、issue、關聯與 event，約60行規則；不新增任務系統、排程、代理或 runtime 檢查器。

1. **任務管理以 Linear 為入口。** PC 開始、恢復、派工及巡檢先讀 P-G8L-1 的活動、待中控、受阻與待部署卡，再按新差異核 canonical 證據。對話與中央文件保存決策及證據，不代替任務清單。Linear 不會自行觀測 worker 或 runtime，卡片須標最後確認時間與來源。
2. **發現漏列立即補列。** 每個可獨立交付的產品目標、必要跨 owner 修復、已授延後需求與未完成產品驗收均須有卡。先以 workline／需求／來源 SHA 去重；同 owner 的不同目標分卡或子卡，不能把工具修復藏在另一產品卡。缺少資料先列 UNKNOWN 與補齊責任者；建卡不授權施工、不轉移 ownership。
3. **卡片維持一份目前狀態。** 置頂 current 區記完整目標、驗收終點、原 owner／CURRENT_BATON_OWNER、實際階段、最後已接受成果、BLOCKER、NEXT_ACTION／NEXT_OWNER、必要依賴卡及證據連結。後續更新此區；歷史另標日期並保存。9/29等舊段落不覆蓋最新直接人類指示。缺乏實際執行證據不標正施工。
4. **可部署、已部署、已完成分列。** 卡上區分 source checkpoint、候選 release、最新實際已接受 deployment tuple／receipt，以及適用 Browser／產品驗收。SOURCE_READY、工具 endpoint 或技術結案不關閉產品父卡；Done 依既有 durable PC ACCEPT 與適用驗收定義投影。
5. **依賴須能解除。** 阻擋指向具體卡、共享資源或正式審核及其所需輸入；中控負責的待採用事項同輪處置。依賴成立後讓原 owner 接完整已授链，不只補下一小步。獨立已授步驟繼續；正常進度不反覆訊息催件。純歷史排序不成為發布前置。
6. **保留成果後再部署差異。** 每批列本次 delta、最新接受基線、須保留能力及必要相依；沿 deployment-scope-stop-rules.md 執行。其他批次先落地時重新綁定最小必要差異，禁止直接套舊整包覆蓋新功能。必要回復仍依真實 preimage 與既有契約，不讓回復抹除其他已接受成果。
7. **重要轉移必須讀回。** 派工／正式採用／阻擋解除／部署／驗收／結案更新同卡 current 區與 event，並讀回確認。一般進度不逐則寫入。連線失敗記 LINEAR_SYNC=DEFERRED 與待同步項，既有已授工作繼續；恢復後補同卡，不另建第二 scheduler。
8. **管理權與執行權分明。** Linear 是任務管理與查詢入口；Git、canonical 決策、Baton／lease、來源與部署收據仍裁定實際授權與完成。資料衝突由新證據修正卡片，不能因卡片顯示 Ready／Done 略過來源、drift、容量、資料保存、回復與玩家驗收。

落實狀態：POLICY_ACTIVE；既有單一15分鐘巡檢按此入口執行。沒有背景同步或自動防退版 runtime gate 的新增宣稱。舊卡未知事項保持 UNKNOWN，不能以本次整理冒稱全專案產品驗收完成。
