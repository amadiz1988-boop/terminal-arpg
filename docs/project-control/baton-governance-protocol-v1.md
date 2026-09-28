# Baton Governance Protocol V1

STATUS = CANONICAL_CONTRACT_ONLY
WORKLINE_ID = CI824_BATON_GOVERNANCE_SOLIDIFICATION_V1
POLICY_AUTHORITY = AGENTS.md
IMPLEMENTATION_STATUS = PHASE_2A_ACCEPTED_WITH_DEFERRED_DURABILITY_DEBT
PRODUCTION_LEASE_EPOCH_FENCE = ISOLATED_SOURCE_SEAM_ONLY
RUNTIME_ACTIVATION = NOT_ACTIVATED
PLATFORM_POWER_LOSS_DURABILITY = NOT_VERIFIED

本契約定義 Project Control 的任務控制權。Project Control 是唯一 control plane，
Worker 是 execution plane；Chat 與工具送達回條只作通知。本文中的 MUST 是 Phase 2
實作及啟用的驗收條件。Phase 1 文件提交不建立 ledger、租約、程序或 Production 交易。
Phase 2A 來源與隔離驗證進度見第 12 節；正式 ledger 與 Production fence 保持停用。
M1_LOCAL_HUNTING_DONE = YES 為本次派工給定前提；M1 保持 CLOSED，既有證據與交易保留。

## 1. Authority 與 invariant

- TASK_ID 識別一個原子任務，建立後永久保留；WORKLINE_ID 可包含多個獨立 TASK_ID。
- owner 是穩定的 actor ID，對應一個 PC 或 Worker 實例；視窗標題、模型與聊天文字皆不作身分證明。
- 每個非 terminal task 的 `ACTIVE_BATON_OWNER_COUNT = 1`。等待、quarantine、return pending
  都保留唯一 owner；執行許可可為零。平行工作使用不同 TASK_ID 並遵守資源碰撞限制。
- CLOSED／SUPERSEDED task 的 active owner count 為 0，保留 last_owner 與全部歷史。
  這是任務結束條件；非 terminal 任務的 transfer 全程維持單一 owner，沒有 owner 空窗。
- PC 寫入控制狀態的權限與 task 執行權分開。PC 沒有持有該 task 的 baton 時，只能作治理決策。
- 每個 request 帶 TASK_ID、expected_epoch、expected_owner、expected_revision、actor_id、
  operation_id、body_hash。執行端驗證綁定 actor 的既有授權通道；自填 actor_id 不提供授權。
  CREATE 使用三個 expected 值皆為 null 並 CAS task absence；僅 PC 可建立。
- 每次有副作用的 action 先驗證 ACTIVE／HELD、owner 與 epoch，建立 durable in_flight
  operation reservation，再執行。完成或核實零副作用後才能移除 reservation。
  transfer、return、terminal commit 皆要求 reservations 已清空。
  process 消失或逾時不等於 action 已停止；狀態不明時保留 reservation 並 quarantine。
- 讀到舊 state 的 Worker 不得只憑本機快取執行。phase／scope／security 與既有政策仍須符合。
  Phase 2 必須封住每條納管 mutation 入口，人工繞過的執行不計入 fenced acceptance。

## 2. 最小 durable store 決策

採用 canonical shared checkout 下唯一的本機檔案 ledger：

```text
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg\.local\project-control\baton-v1\
  state.json
  evidence\<sha256>.blob
```

路徑由 shared governance root exact path 推導，各 worktree 讀取同一 ledger。
只有 Project Control 授權的短生命週期命令處理器可更新 state.json；它是 PC 的工具，
沒有自主派工權，也不啟動常駐 orchestrator、Dashboard API、第二套服務或資料庫。
Workers 提交 request；PC 未上線時 owner 保留、停止依賴 PC 的步驟。
證據與待送出的 immutable envelope 可先落盤至 evidence，之後由 PC 納入 ledger。
未納入的檔案只作候選資料，不能提供 ownership 或 ACK 權威。

現有 `ops/ro-stack/production-deployment-state.mjs` 已採 fs JSON、exclusive create、
temporary file rename 與 atomic directory claim。此處重用本機檔案架構，
不宣稱原有 writeAtomic 已提供多 writer CAS 或斷電 durability。

Phase 2 儲存必須符合以下契約：

1. 單一主機、本機磁碟與單一已註冊 PC authority。拒絕共享磁碟、多主機與第二份 ledger。
2. 所有 state read-modify-write 在同一跨程序 exclusive OS lock 下執行；包含 revision 比較。
   lock 綁定 handle lifetime，不以 PID、時間、TTL 或刪除 lock file 搶鎖。
3. 先保存 evidence 原始 bytes、flush 並驗證 SHA256。state 引用缺失或不符的 evidence 時拒絕 commit。
4. 同目錄 temporary snapshot 完整寫入並 flush，原子取代 state.json，完成平台要求的
   durability barrier 後才回覆成功。state、operation receipt、dedupe 與 outbox 在同一 snapshot。
5. linearization point 是持鎖期間的原子取代；外界只能在 durability 完成後讀取 committed 結果。
   Worker admission 也使用該 lock。回覆遺失時重新讀取 operation receipt，保留同一 ID。
6. Phase 2 必須驗證 Windows 的 lock、atomic replacement 與 crash durability。
   無法保證時 `DURABILITY_UNPROVEN`，保持停用並回報 PC；不得以普通覆寫冒充 CAS。
7. partial／corrupt／missing ledger 在 activation 後一律 fail closed，禁止還原舊 snapshot
   後繼續發 epoch。temporary file 沒有 committed authority。disk-full、flush failure、
   commit outcome unknown 皆停止新 action；PC 依保存的 receipts 核實後才能恢復。
8. runtime ledger 不加入 Git；Git 保存本契約與經審閱的治理 evidence。
   ledger／ID tombstones 永久保留於本契約版本；壓縮、搬遷、備份回復另需保序設計。

## 3. 必要 schema

JSON 欄位名稱以下表為準；大小寫固定。所有 enum 拒絕未知值；時間為 UTC ISO 8601，
epoch／revision 是非負安全整數，溢位時停止。ID 使用 UUID，產生一次後持久保存。
TASK_ID 亦接受既有治理 stable ID，但須限定 `[A-Za-z0-9_-]+`，不得重新使用已結束的 ID。
state.json 包含 schema_version=1、authority_id、ledger_revision、tasks map 與 outbox map。
全域 ledger_revision 每次 durable mutation 加一；task revision 每次該 task mutation 加一。
HANDOFF_ID、RETURN_ID、operation_id 在整份 ledger 各自全域唯一並綁定首次 TASK_ID。
PC 持鎖核對所有既有紀錄；跨 task 重用 ID 一律拒絕。同 operation_id／同 request_hash
回原 receipt；不同 request_hash 為 ID_BODY_CONFLICT，禁止再執行。

| Task 欄位 | 型別與必要語義 |
| --- | --- |
| TASK_ID, WORKLINE_ID, revision | 穩定 task／workline identity、CAS revision |
| baton_epoch | 建立為 0；每次成功 owner transfer 恰加 1；其餘操作保留 |
| epoch_history | 每次 transfer 保留舊 epoch、owner、retired_at、commit_receipt；terminal 保存 ended_epoch，所有舊 epoch 禁止復活 |
| state, baton_state | 第 4 節 enums；只能使用 transition table 所列組合 |
| owner, last_owner | 非 terminal owner 必填；terminal owner=null 且 last_owner 必填 |
| current_phase, scope_ref | 已核准接續點、scope 的 immutable evidence ref |
| HANDOFF_ID, handoff_status | 當前 handoff pointer 或 null；NONE／OFFERED／ACKED／COMMITTED／CANCELLED |
| handoffs | 以 HANDOFF_ID 索引永久記錄：from_owner、to_owner、expected_epoch、offer_hash、evidence_refs、receiver_ack、quiescence_ref、commit_receipt 或 cancel_reason |
| RETURN_ID, return_body_hash | 當前 return pointer／SHA256 或 null；ID 首次準備 envelope 時即固定 |
| returns | 以 RETURN_ID 索引：submitted_epoch、owner、body_ref、body_hash、status= PENDING／ACKED／REJECTED、pc_ack、outbox_key |
| PROJECT_CONTROL_ACK | 當前 return 的 NONE／RECEIVED；RECEIVED 必須連到相同 RETURN_ID 的 durable pc_ack receipt |
| REPORT_TYPE, CONTINUE_WORK_AFTER_REPORT | 最近報告種類及 boolean；規則見第 7 節，不能代替 state |
| completed_gates | gate_id、result、scope_hash、source_sha、environment、evidence_ref/hash、verified_at、validity、inherited_from_epoch |
| decision | null 或 request_id、body_hash/ref、status=PENDING／RESOLVED、blocking_steps、continue_allowed_steps、answer_ref/hash |
| production_lease | null 或 lease_id、TASK_ID、baton_epoch、owner、scope、candidate_sha、status=RESERVED／ACTIVE／RECONCILIATION_REQUIRED、receipt_ref |
| operations, in_flight | 永久 dedupe receipts；未核實完成的 action reservations |
| outbox_keys | 指向 ledger outbox 的 keys；每 entry 保存 operation_id、TASK_ID、kind、body_ref/hash、attempts、next_attempt_at、last_error、delivery_status、ack_ref |
| wait_reason, resume_state | WAITING／QUARANTINED 的原因及進入前合法 state；resume 需重新 CAS |
| terminal | null 或 kind=CLOSED／SUPERSEDED、reason、return_ack_ref、ended_epoch、closed_at、successor_task_id |

每份 receipt 保存 operation_id、request_hash、TASK_ID、from/to epoch、from/to owner、
結果、task revision 與 committed_at。handoff commit receipt 亦保存 HANDOFF_ID；return ACK
receipt 保存 RETURN_ID、return_body_hash、PC actor、disposition、downstream dispatch key。
證據 ref 是 content-addressed blob hash，或已提交 Git SHA + path + SHA256；mutable path 單獨使用無效。
body_hash = SHA256(首次封存的 UTF-8 無 BOM envelope 原始 bytes)。retry 傳送同一 bytes，
不重新 JSON serialize；時間戳與重試計數保存在 envelope 外。任何修改建立新的合法 operation，
不得以換 ID 繞過 pending handoff、pending return 或既有 terminal 狀態。
outbox 傳輸計數更新只增加 ledger_revision。terminal task 本體維持唯讀，
ACK 通知重送及 dispatch consumer 的去重只更新 ledger outbox 或合法的新 task。
terminal ACK 的 retry 用盡時標 outbox delivery_status=QUARANTINED，保留既有 terminal，
不把已關閉 task 重新改為 QUARANTINED。非 terminal 的 budget 用盡仍依第 6 節處理。

## 4. 狀態與合法 transition

Task state：ACTIVE、WAITING、QUARANTINED、RETURN_PENDING、CLOSED、SUPERSEDED。
Baton state：HELD、OFFERED、ACKED、RETURN_PENDING、RETIRED。
decision 為獨立欄位；不使用報告名稱推導停工或轉移。

| 事件 | Before | After | owner／epoch 與條件 |
| --- | --- | --- | --- |
| CREATE | TASK_ID 不存在 | ACTIVE／HELD | PC 為 owner，epoch=0；明確派工授權、scope 與 evidence durable |
| RECORD | 非 terminal 的合法組合 | 原 state／baton_state | 進度、gate、decision、retry、action reservation 或 lease reconciliation 更新；各節的 actor／epoch／scope／state admission 均須成立，owner/epoch 保留 |
| OFFER | ACTIVE／HELD | ACTIVE／OFFERED | owner/epoch 不變；唯一未完成 HANDOFF_ID；PC 核准 recipient 與相同 scope |
| RECEIVER_ACK | ACTIVE／OFFERED | ACTIVE／ACKED | recipient readiness durable；owner/epoch 不變，recipient 無執行權 |
| TRANSFER_COMMIT | ACTIVE／ACKED | ACTIVE／HELD | PC CAS，owner=recipient、epoch+1；全部 evidence、quiescence 與零 in_flight／lease 成立 |
| CANCEL_OFFER | ACTIVE／OFFERED 或 ACKED | ACTIVE／HELD | PC CAS，原 owner/epoch；HANDOFF_ID 永久 CANCELLED |
| WAIT | ACTIVE／任一非 retired baton | WAITING／原 baton | 原 owner/epoch；停止新 action，記錄 resume_state |
| QUARANTINE | ACTIVE、WAITING 或 RETURN_PENDING | QUARANTINED／原 baton | 原 owner/epoch；durable reason，停止新 action |
| RESUME | WAITING 或 QUARANTINED | resume_state／原 baton | PC 核實原因消除、重新 CAS；handoff readiness 重新驗證；return 只能恢復 RETURN_PENDING |
| FINAL_RETURN | ACTIVE／HELD 或 WAITING／HELD | RETURN_PENDING／RETURN_PENDING | 原 owner/epoch；evidence durable、零 in_flight／lease；pending handoff 先取消 |
| RECOVERY_RETURN | QUARANTINED／HELD、OFFERED 或 ACKED | RETURN_PENDING／RETURN_PENDING | 僅 PC，依下方 recovery 證據條件；同次取消未完成 handoff，原 owner/epoch 保留 |
| PC_ACK_ACCEPT | RETURN_PENDING 或其 QUARANTINED 狀態 | CLOSED／RETIRED | 同一 return durable ACK 與 terminal 在同次 commit；owner=null，epoch 保留 |
| PC_ACK_REJECT | RETURN_PENDING 或其 QUARANTINED 狀態 | WAITING／HELD | 原 owner/epoch；ACK 標記 REJECTED、附理由；依 PC resume 處理未完成工作 |
| SUPERSEDE | RETURN_PENDING 或其 QUARANTINED 狀態 | SUPERSEDED／RETIRED | PC ACK 接受 supersede return；記錄 successor_task_id，owner=null，epoch 保留 |

表外 transition 一律拒絕且無 task mutation。CLOSED／SUPERSEDED 為 absorbing state，
只允許讀取 immutable receipts。舊 epoch 在 successful transfer 後永久 retired；
rollback 不得降低 epoch。終止與 supersede 要求 FINAL_RETURN 或下述 recovery return，
禁止直接從執行中剝除 owner。後續工作建立新 TASK_ID，或在原 task 結束前走 handoff。
WAIT／QUARANTINE 只停止新 admission，不清除既有 in_flight；收尾受原 reservation 管理。
WAITING 再進 QUARANTINED 時保存完整原 resume_state，恢復先回 WAITING，再核實原等待原因。
resume 不會自動清除 decision 或改變 CONTINUE_WORK_AFTER_REPORT 的允許範圍。

原 owner 無法回報時，PC 可建立 recovery return，但必須先 durable quarantine、證明舊 actor
與全部 in_flight 已停止、核對 scope/evidence 並解除已核實完成的 lease。保存失聯與 recovery
決策 evidence，不代填 Worker readiness ACK。PC 接受該 return 後才 terminal／建立 successor。
無法證明停止時維持 quarantine 與原 owner，拒絕替代 Worker。

## 5. Handoff、CAS 與 stale fencing

OFFER 固定 TASK_ID、HANDOFF_ID、from_owner、to_owner、expected_epoch、scope_ref、
evidence manifest。receiver_ack 綁定同一 offer hash 與 ID，表示已讀取 evidence 且有能力接手。
to_owner 必須不同於 from_owner；同 actor 續作只更新進度，保留 epoch。
ACK 不轉移 ownership；sender 在 OFFERED／ACKED 只完成已預約的收尾與證據保存，停止新 action。
receiver 尚未 ACK 時，PC 可 CANCEL；timeout 不能直接換 owner。
OFFER 封存後若收尾改變 current_phase 或 gate manifest，原 offer 取消，使用新 HANDOFF_ID
封存最終 manifest 並重新取得 ACK。拒絕用舊 readiness 對不同證據 commit。

PC 的 TRANSFER_COMMIT 必須在一個 lock／snapshot transaction 中：

```text
assert TASK_ID exists and state == ACTIVE and baton_state == ACKED
assert revision == expected_revision
assert baton_epoch == expected_epoch and owner == expected_owner
assert HANDOFF_ID matches the pending offer and handoff_status == ACKED
assert receiver_ack matches recipient, offer_hash, TASK_ID and expected_epoch
assert old owner quiescence evidence matches latest current_phase and gate manifest
assert in_flight is empty and production_lease is null
assert referenced evidence exists and hashes match
set owner = to_owner; baton_epoch = expected_epoch + 1
set baton_state = HELD; handoff_status = COMMITTED
append commit receipt, retired epoch record and COMMIT notification to outbox
increment revision; atomically persist all changes
```

只有這次 durable commit 轉移 owner。COMMIT Chat 訊息只攜帶 receipt pointer。
receiver 必須讀到 owner=自己、epoch=receipt.new_epoch、ACTIVE／HELD 且 admission 通過才能執行。
owner/epoch 任一不符，即使 COMMIT 已送達也拒絕。相同 owner 的續作維持 epoch；
換 Worker actor 必須 transfer，不能只改視窗名稱。

HANDOFF_ID 首次 OFFER 前封存；同 ID、同 offer hash 重送只回既有結果；同 ID 不同 offer hash
為 ID_BODY_CONFLICT。ACK、COMMIT、CANCEL 有各自 operation_id，但共享 HANDOFF_ID。
COMMITTED／CANCELLED 後不得重用；重新提案需新 HANDOFF_ID 且先完成取消。
revision 衝突先重讀；更換 expected_revision 是新 CAS operation_id，不能變造原 request。
它仍綁定同 HANDOFF_ID；該 handoff 已 commit 時只取得既有 receipt。

所有 mutation 先 fencing 再執行；stale／future epoch 都拒絕。receipt lookup 是唯讀例外，
已完成的 operation 在後續 epoch 可讀回原結果，附 `EXECUTION_AUTHORIZED=false`。
這不重新接受 stale ACK／COMMIT／RETURN，也不重跑副作用。HANDOFF_ID 一生最多一次 transfer。

## 6. Return、PC ACK、重試與離線

Worker 先封存最終 evidence 和 return envelope，再請 PC handler durable 建立 RETURN_PENDING
及 outbox。RETURN_ID、return_body_hash、submitted_epoch、owner 與 evidence refs 同次提交。
每份新 return 將 PROJECT_CONTROL_ACK 設為 NONE；先前 ACK 只留在原 returns entry。
只有持有當前 epoch 的 owner 可提交；尚未被 ledger 接納時回報 `RETURN_DELIVERY_UNCONFIRMED`，
本機停止新工作並保留相同 envelope。PC 恢復時先讀取 durable evidence 再處理。

同 RETURN_ID + 相同 body hash 為 idempotent replay；不同 hash 為 ID_BODY_CONFLICT，
原紀錄保留。每 task／epoch 最多一份 PENDING return；重送換 ID 也拒絕。
PC_ACK_REJECT 後才可封存修正版的新 RETURN_ID，使用 supersedes_return_id 指回舊 return。

PROJECT_CONTROL_ACK 表示 PC 已驗證該 return 並持久記錄 disposition=ACCEPT／REJECT／SUPERSEDE。
`PROJECT_CONTROL_ACK_RECEIVED = YES` 僅在 Worker 讀回相符 durable ACK receipt 後成立。
Chat send 成功、工具 delivered、receiver ACK、PC 的普通文字回覆皆不構成此 ACK。
REJECT 也是回報收件成功，任務仍未完成；只有 ACCEPT／SUPERSEDE 同步寫入 terminal。
Worker 未讀回 ACK 時不能宣稱 return delivery 完成；PC 已 durable 關閉時，重試只讀取相同 ACK。

PC_ACK_ACCEPT 與 downstream dispatch intent 在同一 snapshot 去重。
dispatch key 固定為 TASK_ID:RETURN_ID:disposition，target TASK_ID 在第一次 decision 時固定，
消費端按 key 查既有 intent／target，確保一次建立。Chat 允許 at-least-once 通知；
若消費端無法 durable dedupe，保持 intent=PENDING 並 quarantine，禁止盲目重派。
ACK 不自動授權 Phase 2、新 scope、部署或新的 Worker 執行；派工還須通過正式授權與 handoff。

通知重試固定為首次送出加 3 次重試，間隔 10、30、60 秒。這是本版本的設計常數。
每次 send 前 durable 記錄 attempt；crash 後照已記錄計數恢復，不因重開視窗重置。
無法 durable 記錄 attempt 時停止 send，保留 envelope 等待 PC 恢復。
retry 只重送相同身份／body，不建立 task、epoch、handoff、return、lease 或 deployment。
budget 用盡後保留 owner 與 evidence，PC handler 將 pending task durable quarantine。
若 handler 不可用，保留最後 committed state 與已封存的本機 pending envelope，
回報 `QUARANTINE_PERSISTENCE_UNCONFIRMED` 並 fail closed；恢復後先補記 quarantine。
禁止將沒有成功保存的本機狀態描述成 durable quarantine。

PC busy/offline 時不選舉替代 PC／Worker。ACTIVE／HELD 的 owner 只可完成已核准且能持久
admit 的獨立步驟；需 PC decision、transfer、return acceptance 的步驟等待。
PC 不可用且無法做 durable admission 時停止新 action。timer 無 takeover 權限。
resume retry budget 需 PC durable decision，保留累計 attempts 及原 identity。

## 7. REPORT_TYPE 與 decision

| REPORT_TYPE | CONTINUE_WORK_AFTER_REPORT | 必要行為 |
| --- | --- | --- |
| PROGRESS | true 或 false，明列原因 | 保存進度；owner/epoch 保留，state 決定可執行性 |
| DECISION_REQUEST | true：有獨立授權步驟；false：全部受阻 | 保存 decision 與 blocking_steps；保留 baton，明列 continue_allowed_steps |
| HANDOFF_OFFER | false | OFFER 控制通知；sender 只作已預約收尾，receiver 等 durable commit |
| FINAL_RETURN | false | 先保存 evidence，再 RETURN_PENDING；等待 PC ACK |

RECEIVER_ACK、COMMIT、PROJECT_CONTROL_ACK 是 control envelope kinds，不混入 Worker REPORT_TYPE。
`DECISION_REQUEST != HANDOFF`；request 不表示 owner 釋放、不證明 Worker 已停，也不授權 replacement。
PC_STOP_* 或安全 halt 仍要求受影響步驟立即停止並寫入 WAITING／QUARANTINED；
CONTINUE_WORK_AFTER_REPORT=true 只准 decision 所列且通過 admission 的獨立步驟。
PC decision answer 綁定 request_id、task/epoch、body_hash，durable RESOLVED 後才恢復受阻步驟。
跨 owner 解決須另走 handoff；決策回覆本身不 commit ownership。

A～E footer 是 ledger projection：ACTIVE／HELD 且正式執行為 WORKING；
RETURN_PENDING 顯示 WAITING 並註記 RETURN_PENDING；受阻 decision 為 BLOCKED，
PC 暫停或 quarantine 為 HOLD。terminal 才顯示 CLOSED。僅依 REPORT_TYPE 改 ownership 無效。

## 8. PASS gate 保存

完成 gate 先 durable 保存 evidence refs、scope/source/environment/freshness 條件，
再記錄 PASS。handoff、continuation、return 皆繼承完整 manifest，不能只複製 prompt 摘要。
sender final manifest 與 recipient 入場讀取的 manifest 必須一致。
缺少 gate 的 prompt 不觸發重跑，先讀 ledger。缺失或 hash 不符標 EVIDENCE_UNAVAILABLE 並等待核實。
SOURCE_PASS、BACKEND_PASS、BROWSER_UI_PASS、LIVE_PASS 分開；歷史 PASS 不宣稱當前 runtime PASS。
runtime restart、source/scope 改變或失效條件成立時，追加 INVALIDATED 紀錄及原因、時間、
受影響 gate／新 evidence，保留原 PASS。只重跑失效部分，禁止清空 completed_gates。
M1 已結束的交易與 evidence 維持原紀錄，本次不回填或改判。

## 9. Production lease 的 Phase 2 fence

既有 CLI 的 lease 綁 owner_task_id，尚未啟用 baton_epoch；Phase 1 未修改程式或既有租約。
Phase 2A 的隔離 adapter 見第 12 節，不代表現行 Production 入口已有 fence。
Phase 2 必須讓 acquisition、reacquisition、emergency、deploy、rollback、finalize、
normalize-hotfix 的授權核對同一 `(TASK_ID, baton_epoch, owner, lease_id)`。
scope、Git SHA、manifest、receipt、drift、Single Runtime 與既有 admission gates 全數保留。
ACTIVE／HELD、current owner/epoch 與正式 deployment authorization 同時成立才可取得租約。
CLOSED、SUPERSEDED、stale epoch 皆拒絕；未知舊 lease epoch 標 LEGACY_UNFENCED 並等待核實。
此政策不回寫已關閉的 M1 交易，也不由舊 lease 猜出 epoch。

lease acquisition 先於 ledger 持久保留 RESERVED intent，再呼叫既有 atomic lease claim。
持有 RESERVED／ACTIVE／RECONCILIATION_REQUIRED 時禁止 transfer、FINAL_RETURN、terminal。
claim 成功後記 ACTIVE；crash 或結果不明時以同 lease_id 核實，不建立新租約。
claim 明確無副作用才可清除 intent。lease 與 ledger 分檔，不宣稱跨檔 atomic transaction。
finalize／rollback 的既有 receipt 核實完畢且 lease 已合法解除後才清除 ledger pointer。
一端清除另一端未完成時保留 RECONCILIATION_REQUIRED，阻擋 handoff 與重新 acquire。

每次外部 mutation 都由 reservation 保護，避免 check 與 use 之間轉移 epoch。
quarantine 後只准同 owner、同 epoch、同 lease 的 PC 明確授權 recovery operation；
它只完成原交易的停止／rollback／receipt reconciliation，無新 deployment 權限。
舊 owner 死亡時保持阻擋，需 PC 證明 in_flight 終止並核實 lease 解除，才使用 recovery return。
本文件不授權執行這些 recovery。缺任何 fence 時 `LEASE_FENCE_NOT_IMPLEMENTED`，
不得宣稱完整 Baton Production safety PASS。

## 10. Phase 1A audit 與 Phase 2 acceptance cases

本次讀取基準 HEAD：094036485245123ad9cf3f8845d50ce3dbcff328。
盤點範圍為 AGENTS.md、WORKSPACE_INDEX.md、下列 canonical docs 及唯讀 lease source。
在此範圍沒有找到等效 durable baton contract；這個結論不延伸至未查閱的歷史聊天。

| 分類 | 既有證據與處置 |
| --- | --- |
| RETAIN | AGENTS.md 的 scope、routing、Git hygiene、Single Runtime、M1 closure；continuation section 0A 的同 owner bounded autonomy |
| RETAIN | response protocol acceptance ladder、durable checkpoint 需求；GitHub promotion 與 manifest deployment authority |
| MISSING | 明確 state、epoch/CAS、HANDOFF_ID／RETURN_ID dedupe、ACK／COMMIT 差異、durable return/outbox、離線 fencing、PASS manifest；集中由本文補齊 |
| CONFLICT_RESOLVED | response protocol section 2／11 與 AGENTS 的完成回報直接關閉規則改成 durable ACK projection |
| CONFLICT_RESOLVED | AGENTS 的 conversation budget 與 Token/Context handoff 用語改成先保留 owner、走正式 handoff；continuation STOP_REPORT 加 REPORT_TYPE 與 continuation 欄位 |
| GAP_DEFERRED | production-deployment-state.mjs 的 owner-only lease；第 9 節定義 Phase 2 契約，source 與 Production 保持本次零修改 |
| EDIT_SURFACE | 本文件、AGENTS.md、project-control-response-protocol.md、workline-dispatch-template.md、workline-continuation-template.md、github-first-production-promotion-protocol-v1.md、web-production-deployment.md |

下表是 Phase 2 必測 scenario 與預期結果，Phase 1 的文件審閱不計 runtime PASS。

| Case | 預期 |
| --- | --- |
| OFFER／ACK 到達、COMMIT 未發生 | sender 為唯一 owner；receiver action 被拒 |
| 同 expected revision 的兩份 commit 競爭 | 恰一成功，epoch 恰加 1；另份 CAS conflict |
| COMMIT 成功、通知遺失、重送同 HANDOFF_ID | 同 receipt；沒有第二次 transfer |
| action 已 admission，handoff 隨後到達 | 等 reservation 完成，receiver 無提前執行 |
| 舊／未來 epoch ACK、COMMIT、RETURN、action | 零新 mutation；已完成 receipt 僅唯讀 |
| 同 RETURN_ID 同 hash 重送，含 PC ACK 通知遺失 | 同 return／ACK，最多一次 downstream intent |
| 同 RETURN_ID 或 HANDOFF_ID 不同 hash | conflict，原 body／結果保留 |
| RETURN_PENDING 另換 ID 重送 | 拒絕，保留原 pending return |
| DECISION_REQUEST true／false | 同 owner；僅獨立合法步驟繼續／全部等待；無 replacement |
| PC offline、restart、retry budget 用盡 | 原 identity/count 保存；quarantine 或 persistence-unconfirmed 安全停止 |
| snapshot 寫入前後 crash、flush failure、lock holder crash | 舊或新完整 commit；未知時 fail closed；沒有 duplicate effect／epoch rewind |
| terminal task、retired epoch 再執行或 acquire | 拒絕；新工作需合法新 task／handoff |
| continuation prompt 遺漏 PASS／runtime 失效 | 讀回 manifest／只追加失效紀錄，歷史 PASS 留存 |
| lease reserved／claim crash／finalize half-complete | handoff/terminal/reacquire 阻擋，依同 lease identity reconciliation |
| return accept／supersede／reject 與重複 consumer | terminal 或 WAITING 符合表格，唯一 dispatch key，無重複 task |

啟用另需 PC 核准 exact scope 與 cutover，將仍 active 的任務逐一核實後建立 ledger。
無法證明唯一 owner 的任務保持 quarantine；禁止掃描 Chat 自動認領或重開已關閉 M1。
Phase 1 結束僅代表 schema／semantics 可交實作，Phase 2 與 Production activation 均須另行授權。

## 11. Phase 1 文件驗證紀錄

2026-09-27，本次七份治理文件執行 bounded consistency check：18/18 必要主題存在、
7/7 Markdown fence 成對、8/8 新 protocol link 的目標存在；指定的舊完成即關閉及
自動換視窗句式為 0。transition／CAS／return／lease 交互另作文件審閱。
這些計數僅證明文件檢查，不等同第 10 節 Phase 2 scenario 執行。
`git diff --check` 通過；source/runtime tests、Browser 與 Production acceptance 為 N/A，
原因為本次僅修改治理文件。唯讀 lease source SHA256 保持
`72da1e2199c952a7f7fc9affdeed2a01be286444eb700bd754eb32198fcb18af`。
WORKSPACE_INDEX.md 與其餘既有 dirty files 保留。checkpoint 只包含第 10 節七份 EDIT_SURFACE。
PROJECT_CONTROL_ACK_RECEIVED = NOT_ACTIVATED；本紀錄不宣稱 runtime return 已被 PC 接收。

## 12. Phase 2A source checkpoint 與隔離驗證

日期：2026-09-27。接續 Phase 1 checkpoint `8cf9a04f9c129f410723df7709959d8dce8972ad`。
本節記錄實作限制與驗證，不改變前述 authority／transition 契約。

```text
REUSE_DECISION = ADAPT_LOCAL_FILE_PRIMITIVES
EXISTING_PRIMITIVES = production-deployment-state.mjs directory claim / exclusive create / receiptComplete
NEW_COMPONENTS_REQUIRED = Baton reducer + Windows locked snapshot fixture host
WHY_NOT_REUSE = existing writeAtomic lacks OS lifetime lock, CAS, flush, atomic receipt/dedupe/outbox
SOURCE_AND_ISOLATED_TESTS = PASS
PHASE_2A_SOURCE_IMPLEMENTATION = PASS
PHASE_2A_ISOLATED_TESTS = PASS
PHASE_2A_POWER_LOSS_DURABILITY = NOT_VERIFIED
PHASE_2A_ACCEPTED_WITH_DEFERRED_DURABILITY_DEBT = YES
DURABILITY_DEBT = KNOWN / ACCEPTED / DEFERRED
PHASE_2B_ACTIVATION = NOT_AUTHORIZED
PRODUCT_WORK_BLOCKED_BY_2A = NO
PRODUCTION_TOUCHED = NO
REAL_LEASE_USED = NO
RUNTIME_RESTARTED = NO
PROJECT_CONTROL_ACK_RECEIVED = NOT_ACTIVATED
```

### 實作對照

| 精確檔案 | 實作與界限 |
| --- | --- |
| `ops/ro-stack/baton-ledger.mjs` | schema/hash validation、PC-only CREATE/CAS、epoch history、handoff/return/operation 全域 dedupe、immutable receipts、PASS manifest 與 append-only invalidation、decision、reservation、return ACK、outbox |
| `ops/ro-stack/baton-ledger-store.ps1` | Windows/NTFS fixture host；FileShare.None handle lock、exclusive evidence write + SHA256、Flush(true)、同目錄 MoveFileExW(REPLACE_EXISTING\|WRITE_THROUGH)、替換後 flush、commit.pending |
| `ops/ro-stack/baton-ledger-isolated-store.mjs` | 有界短生命週期呼叫；固定 temp fixture root、reparse 拒絕、authority registration、locked readback、讀取 committed evidence 時拒絕候選 blob 掩蓋缺失 |
| `ops/ro-stack/production-deployment-state.mjs` | 重用 directory claim 與 receiptComplete；新增停用的 isolated lease adapter，核對 task/epoch/owner/lease、reservation、precheck、final receipt、release ordering 與 action replay |
| `ops/ro-stack/tests/test-baton-governance.mjs` | 9 項指定 failure traces、核心狀態、隔離租約與真實 Windows 多程序／中斷測試 |

唯一可執行 disk host 限於 Windows 暫存目錄內 `baton-fixture-*`，拒絕 canonical ledger 與
Production root；不建立第二個正式 ledger、服務或 scheduler。JS reducer 是純狀態機。
`principal` 是可信 host 的通道輸入；request.actor_id 只用於比對，不能升格 role。
目前 host 明確是隔離 fixture transport，沒有宣稱具正式 PC／Worker 認證。
正式 OS ACL、單一 PC registration 與 authenticated transport admission 均屬 activation gate。

既有部署 CLI 仍沿用既有 authority。隔離 adapter 的 `precheck`／`effect` callback 是
既有部署與 GitHub／manifest／drift／hotfix admission 的注入接點，測試 callback 只處理
fixture 檔案；測試中的 receipt、PID 與 acceptance 欄位不代表 live acceptance。
acquire、emergency acquire 與 deploy／rollback／finalize／normalize-hotfix 共享 tuple fence。
現行 CLI／PowerShell 入口尚未接成正式 authenticated fenced transport，完整 Production
safety acceptance 維持未通過。隔離 adapter 目前不提供 QUARANTINED recovery 執行入口，
持有者失聯、半完成與未知 effect 一律保留 reservation／lease 並阻擋。

### 儲存與故障語義

- lock file 永久存在；handle 關閉或程序終止才釋放鎖。競爭直接回 `LEDGER_LOCK_BUSY`。
  不以 PID、年齡、TTL、刪檔或自動 takeover 取得 authority。
- evidence、receipt、dedupe、outbox 與狀態 proposal 在鎖內驗證；只有 parent 寫檔。
  proposal child 只回傳資料，parent 終止後沒有 orphan writer。
- snapshot 及 evidence I/O 前先保存 `commit.pending`；部分寫入、flush／rename failure
  與替換後程序終止均留下 marker。後續 read/admission 回
  `COMMIT_OUTCOME_UNKNOWN:PROJECT_CONTROL_DECISION_REQUIRED`，不自動選舊 snapshot。
- 替換完成、flush 與 marker 清除後回覆遺失，使用原 operation ID／原封存 bytes 讀回
  receipt；`EXECUTION_AUTHORIZED=false`，副作用不重跑。
- registration 保留 root／authority；缺 state、corrupt snapshot、未知 enum、owner/epoch
  history 衝突或 evidence hash 失配都 fail closed。state hash 提供 corruption detection，
  不提供對抗磁碟管理員的 authentication。runtime 檔案不加入 Git。
- outbox 首次加三次重試，10／30／60 秒，attempt 先保存；最後一次 send 的結果遺失時，
  `OUTBOX_EXHAUSTED` 只標 quarantine，沒有第五次 send。terminal task 本體維持不變。
- downstream outbox 保存固定 target/key 與 consumed receipt，不直接派工。
  正式 consumer 仍須在同一 durable admission 內建立 target，確認既有 target 或保持 pending。
- lease 與 ledger 保持分檔，沒有跨檔 atomic 宣稱。未知 claim/effect 保留 reservation，
  明確 receipt 與 lease 解除後才可清 ledger pointer；所有 lease ID 永久 tombstone。

### 驗證結果與延後的耐久性債務

執行 `node ops/ro-stack/tests/test-baton-governance.mjs`：50/50 PASS。
分類為 critical 9、CAS 3、handoff 3、return 4、decision 2、state 1、outbox 5、
dedupe 2、corruption 2、isolated lease 9、disk/readback 3、Windows lock 2、crash 5。
執行 `node ops/ro-stack/tests/test-production-promotion-governance.mjs`：23/23 PASS。
本次六檔 patch 的 `git diff --check` 通過；whole-worktree 檢查仍回 exit 2，
包含既有 `ops/ro-stack/patches/persistent-agent-rollout.patch` 空白錯誤，保留原檔。
測試使用 Node 24.12.0、PowerShell 7.6.5、Windows 本機 NTFS；host 使用
PowerShell `ConvertFrom-Json -DateKind String` 保留封存時間文字。
沒有 Browser、遊戲 runtime、MariaDB、Native、正式租約或 Production 操作。

真實 Windows process exit、handle release、CAS contention 與跨程序 readback 已測。
突然整台 Windows 斷電時，磁碟控制器 cache、filesystem metadata barrier，以及
成功回覆後已確認提交的存活性均未驗證；`POWER_LOSS_DURABILITY = NOT_VERIFIED`。
Project Control 於 2026-09-27 接受此項 `KNOWN / ACCEPTED / DEFERRED` 工程債，
以來源實作與隔離測試 PASS 關閉 Phase 2A，產品工作不再受此 gate 阻擋。
這項接受不構成突然斷電測試 PASS，也不授權 Phase 2B、正式 ledger、runtime 接線或
Production fence 啟用；第 2 節第 6 點的平台驗證仍是未來 activation gate。
只有已存在適用的拋棄式 Windows VM、Project Control 明確重新授權耐久性工作，
或出現真實耐久性／復原缺陷證據時，才重新開啟該項驗證；不得自動重開。

平台依據：[Microsoft FileShare](https://learn.microsoft.com/en-us/dotnet/api/system.io.fileshare)
與 [Microsoft MoveFileExW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw)。
API 文件與 process-crash 測試不當作突然斷電測試結果。
Phase 2B、正式通道接線、active task cutover 與 Production acceptance 仍需獨立授權。

## 13. User relay compatibility

USER_RELAY_MINIMIZATION_V1 只約束 Project Control 對使用者的回覆長度，以及例行訊息由誰傳遞。
它不修改第 4 到第 7 節。

OFFER 與 RECEIVER_ACK 保留原 owner。只有 Project Control durable CAS COMMIT 轉移 ownership 並增加 epoch。
FINAL_RETURN 仍等待 durable PROJECT_CONTROL_ACK。DECISION_REQUEST 仍保留 owner。
Chat 仍只作通知。HANDOFF_ID、RETURN_ID、dedupe、retry、ACTIVE_BATON_OWNER_COUNT 與 PASS manifest 維持原契約。

無法取得 RECEIVER_ACK 時，handoff 停留在原 owner，並依 USER_RELAY_MINIMIZATION_V1 回報使用者。
這不構成 CANCEL，也不建立第二個 owner。

Parent 對已確定產品決策、authority 與 scope 的 bounded child 派工，仍須建立正式 task 或完成本協議 handoff。
Child PASS 不關閉 Parent，也不略過 Parent evidence 與 PROJECT_CONTROL_ACK。

## 14. Linear tracking compatibility

LINEAR_TRACKING_PLANE_V1 只把本協議的 durable state 投影到 Linear。
它不修改第 4 到第 7 節，也不建立第二個 scheduler、ledger 或 ACK。

Linear issue 記錄 WORKLINE_ID、OWNER、PARENT_WORKLINE、CURRENT_PHASE、CURRENT_BATON_OWNER、SOURCE_SHA_OR_CHECKPOINT、LAST_CONFIRMED_GOOD、FIRST_BROKEN_TRANSITION、BLOCKER、PRODUCTION_TOUCHED。
交接另記錄 HANDOFF_ID、HANDOFF_FROM、HANDOFF_TO、HANDOFF_STATUS、ACK_ID。
這些欄位是摘要。owner 與 epoch 仍以 ledger CAS 為準。

WAITING_ACK 表示 OFFERED 且尚未有 durable RECEIVER_ACK。RECEIVER_ACK 不改變 owner。
只有 durable COMMIT receipt 之後，才把 Linear 的 owner 與 active workline state 改成收方。
FINAL_RETURN_PENDING 對應 RETURN_PENDING。
Linear Done 只投影 durable PROJECT_CONTROL_ACK disposition ACCEPT。
手動把 issue 移到 Done、REJECT 與 SUPERSEDE 都不產生 terminal ACK。

完整證據留在 Git、canonical docs、本 ledger evidence 與 deployment receipts。
Linear 保存摘要、連結與 checkpoint。docs/project-control/inbox/ 的 Git tracked 連結從屬於這些證據。
Linear connector 或 API 不可用時，本協議流程繼續，LINEAR_SYNC = DEFERRED。
