# Persistent Agent Execution Lifetime Design

查核日期：2026-09-14。基準：`a0e6fc7c230d05e34fe12d7a88f3ce0ee9d3ff16`。本文件是 Consolidation PR-3 的設計規格，只依靜態 source evidence 建立 callback lifetime、timer ownership、shutdown cancellation 與 migration contract。本輪沒有修改 production runtime、rollout patch、Quest sequence 或設定，也沒有執行 runtime regression。

## 1. Evidence Boundary

正式證據來源：

| 簡稱 | Source | 用途 |
| --- | --- | --- |
| A | `ops/ro-stack/persistent-agent/canonical/rathena/src/map/persistent_agent.cpp` | PR14.1 canonical Agent runtime |
| S | `ops/ro-stack/persistent-agent/canonical/rathena/src/map/persistent_agent_state.cpp/.hpp` | persisted CAS、runtime identity、shutdown marker |
| C | `ops/ro-stack/persistent-agent/canonical/rathena/src/map/chrif.cpp/.hpp` | char-ready、auth、disconnect、save wiring |
| M | `ops/ro-stack/persistent-agent/canonical/rathena/src/map/map.cpp` | map-server shutdown ordering |
| N | `.tmp-rathena-full/src/map/unit.cpp`、`skill.cpp`、`chrif.cpp` | locked native timer、save、auth contracts |
| B | `.tmp-haunted-pr14-1-integration/src/map/persistent_agent.cpp` | B 工作線當下只讀 snapshot，尚未歸入 canonical |

B snapshot 只用於預留衝突與風險。其 roaming delta、process generation 與 callback 行為不可宣稱為 PR14.1 已實作能力。

## 2. Async Work Inventory

盤點單位是可跨 tick、等待 native completion、等待外部連線或延遲重入的工作類別。共 16 類。stale callback handling 是所有類別共用的 fence，未另計一類。

| # | Name | Owner / creation | Callback / continuation | Current cancellation | Current protection | Pointer dependency | Shutdown / restart | Risk |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | ownership / command poll | Agent process；A:4440、4566 | `persistent_agent_poll` | 無保存 timer id；global `shutting_down` 阻止重排 | command revision、owner/state、resident flags，檢查分散 | 從 runtime 取長期 `sd*` | shutdown 只靠 callback return；restart 重建 poll | HIGH |
| 2 | farm timer | Agent process；A:4204、4568 | `persistent_agent_farm_tick` | stop native action；無 timer registry | owner/mode/resident/releasing/char-ready | runtime `sd*`，tick 內 mob/floor pointer | shutdown 停 action；新 process 重排 | HIGH |
| 3 | navigation timer | Agent process；A:4077、4570 | `persistent_agent_navigation_tick` | `stop_navigation_runtime` 增 token | navigation token、task/sequence/step context | runtime `sd*` | route node不持久化；restart重算 | HIGH |
| 4 | NPC/dialog timer | Agent process；A:3241、4572 | `persistent_agent_npc_tick` | stop NPC runtime；無統一 dialog token | npc id、phase、native script state | runtime `sd*`、同步 `npc_data*` | script frame不持久化；restart重開對話 | HIGH |
| 5 | service timer | Agent process；A:3960、4574 | `persistent_agent_service_tick` | stop service runtime；無 timer registry | owner/mode/phase/state guards | runtime `sd*` | ambiguous native service不得假裝完成 | HIGH |
| 6 | quest timer | Agent process；A:3703、4576 | `persistent_agent_quest_tick` | stop quest/nested action；無統一 epoch | sequence、step、phase、revision、pending flags | runtime `sd*` | checkpoint重讀；瞬時 action重建 | HIGH |
| 7 | recovery / respawn deadlines | Agent runtime；由 farm tick建立 deadlines | farm tick輪詢 deadline/native state | clear flags/deadline，stop native action | mode、death/recovery flags | runtime `sd*` | restart依真實 HP/SP/death重判 | MEDIUM |
| 8 | kill-search / roaming state | B snapshot；kill step/farm建立 | farm/quest timer中的 search result handling | generation/token/suppression flags | B process generation與local token | runtime `sd*`；同步 mob/path pointer | 已證明無獨立async callback；token fence仍不完整 | HIGH |
| 9 | native walk timer | native unit；N `unit_walktoxy_timer` | timer以 block id重查 `map_id2bl` | `unit_stop_walking` | id、timer id、`prev` checks | timer data不保存 raw pointer | native subsystem負責；Agent需先呼叫native cancel | NATIVE_SAFE |
| 10 | native attack timer | native unit；N `unit_attack_timer` | timer以 source id重查 entity | `unit_stop_attack` | id、timer id、unit state | timer data不保存 raw pointer | native subsystem負責 | NATIVE_SAFE |
| 11 | native skill cast timer | native unit/skill | callback以 source id重查 entity | `unit_skillcastcancel` | id、cast timer、unit state | timer data不保存 raw pointer | native subsystem負責 | NATIVE_SAFE |
| 12 | char-server reconnect timer | chrif；C disconnect path、native reconnect scheduler | `check_connect_char_server`、ready hook | native reconnect lifecycle | connection state；Agent reconnect再比 instance/revision | native session/FIFO state | Agent暫停 mutation，ready後reconcile | HIGH |
| 13 | server-owned auth completion | Agent request load + native auth db | chrif auth callback → `persistent_agent_on_auth_complete(sd)` | auth cleanup由native持有 | CID/AID、map auth node、pointer equality | native `auth_node::sd` 跨 callback | loading時 shutdown/free order待 B 證據 | HIGH |
| 14 | delayed save / FIFO ACK | Agent quest、release、shutdown呼叫 `chrif_save` | FIFO dispatch、0x2b21 ACK、checkpoint readback | 無 Agent `SaveTicket` | `quest_save_pending` bool與char availability | 呼叫時 `sd*`；FIFO保存 serialized bytes | flush只證明送出/清空，不證明 durable ACK | HIGH |
| 15 | route completion / quest continuation | navigation runtime | arrival/failure直接推進 quest step | navigation token + context match | task id、sequence id、step、phase | tick內解析 current `sd*` | restart重算 route；舊 completion fence不完整 | MEDIUM |
| 16 | dialog/script/warp completion | NPC + quest executor | next/menu/close後以 native state/map change續行 | stop dialog、phase reset | NPC identity、phase、menu range | runtime `sd*`、native script state | 舊 dialog frame不可跨 restart | HIGH |

總數：16。HIGH：canonical 10 類；納入B roaming後為11類。NATIVE_SAFE：3類。MEDIUM：2類。

六個 Agent process timer 都是 self-rescheduling global driver。canonical 沒有保存它們的 timer id，也沒有 `delete_timer` 路徑。現況依賴 `shutting_down` 讓 callback 晚到後 return，無法證明 callback 已 drain。

## 3. Formal Execution Identity

目標 identity：

```cpp
struct ExecutionIdentity {
	uint32 cid;
	RuntimeInstanceId runtime_instance_id;
	uint64 execution_epoch;
	uint64 entity_incarnation;
	uint64 task_revision;
	uint64 step_generation;
	CompletionToken completion_token;
};
```

| Field | 唯一語意 | Persistence | Acceptance role |
| --- | --- | --- | --- |
| `cid` | runtime lookup key | native character identity | 只定位，不代表 entity 仍有效 |
| `runtime_instance_id` | 此 map-server process 對 ownership row 的 runtime identity | persisted | 阻擋舊 process與第二 process callback |
| `execution_epoch` | 同一 process、同一 CID 的 Agent execution lifecycle generation | memory；restart由新 instance隔離 | claim/release/task replacement/shutdown等大範圍取消 fence |
| `entity_incarnation` | CID 每次 attach 到新 `map_session_data` 的世代 | memory | 防同 CID 新 entity誤收舊 callback |
| `task_revision` | callback建立時看到的 persisted CAS revision | persisted authority的snapshot | mutation completion採 exact match；read-only policy需明示 |
| `step_generation` | 目前 sequence/action step 的 memory generation | memory，可由checkpoint重建新值 | 阻擋前一 step、前一次 retry或舊 dialog結果 |
| `completion_token` | 單一 async operation的一次性識別 | memory | purpose match，最多 consume一次 |

這些欄位不可互相替代。revision 管 durable mutation，epoch 管 execution lifecycle，step generation 管局部 step，completion token 管單次 completion，entity incarnation 管 live `sd` 身分。

## 4. Execution Epoch Semantics

| Trigger | Epoch | Lower-level token |
| --- | --- | --- |
| 新 Agent claim成功並 attach runtime | increment/new | 所有舊 token失效 |
| release開始 | increment | cancel全部 operation |
| top-level task replace | increment | 新 task建立新 step generation |
| cancel/stop task | increment | cancel route/search/dialog/native action |
| map-server shutdown開始 | increment | registry進 draining |
| restart reconciliation建立新 runtime | new runtime instance + new epoch | 舊 instance/epoch永遠拒絕 |
| 進入 QUARANTINED | increment | cancel全部 async work |
| IDLE與 FARM/QUEST/NAV top-level mode切換 | 由 task start/stop觸發 increment | 同步重建 operation token |
| route cancellation但 task仍有效 | epoch不變 | increment `NavigationOperationId`/completion token |
| step advance/retry/reset | epoch不變 | increment `step_generation` |
| target/loot target更換 | epoch不變 | replace operation token |
| RECOVERING/DEAD/RESPAWNING，且仍屬同 task | epoch不變 | cancel combat/search token，建立 recovery/death token |

任何會撤銷整個 Agent execution authority 的事件都遞增 epoch。只撤銷單一步驟或單一 native action的事件使用較窄 token，避免正常 checkpoint revision 變動取消所有工作。

## 5. Callback Validation Contract

概念介面：

```cpp
std::optional<ExecutionLease> resolve_valid_execution(
	const ExecutionIdentity& expected,
	AsyncPurpose purpose,
	RevisionPolicy revision_policy);
```

callback 執行前固定順序：

1. 只用 CID 查 runtime，不使用 callback 保存的 `sd*`。
2. runtime 必須存在。
3. `runtime_instance_id` exact match。
4. `execution_epoch` exact match。
5. persisted task revision符合明示 policy。產生 side effect 的 completion一律 exact match。
6. `step_generation` exact match。
7. token已註冊、purpose相符、尚未 cancelled/consumed。
8. ownership仍為 confirmed `SERVER_AGENT`。
9. shutdown phase必須為 `RUNNING`。
10. 用 `map_charid2sd(cid)` 重新取得當前 entity。
11. 驗證 entity incarnation、AID/CID、resident/load完成、fd=0與 native active state。
12. 回傳只在目前 callback stack有效的 `ExecutionLease`。完成 side effect 前先以原子方式 consume token。

任一條件失敗回 `STALE_EXECUTION` 並留下 structured event，不推進 step、不移動、不施法、不撿取、不存檔。

## 6. Raw Pointer Policy

正式規則：同步函式與 native iterator callback可短期使用 `map_session_data*`、`block_list*`、`unit*`。Agent 自有 struct、lambda、timer data、operation record禁止跨 tick保存 raw pointer。native subsystem已有 id re-resolution與timer-id guard者可列 `NATIVE_SAFE`。

| Capture / storage | Current classification | Target |
| --- | --- | --- |
| `PersistentAgentRuntime::sd` | MIGRATE；跨 tick長期保存 | `entity_incarnation` + callback時CID lookup，必要時只保留非 owning diagnostic reference |
| native `auth_node::sd` | NATIVE_SAFE boundary；仍是 B lifetime audit項 | 維持native ownership，Agent auth callback立即轉成 identity並不得轉存 pointer |
| timer tick內的 local `sd*` | KEEP | 由 `ExecutionLease`提供 scoped pointer |
| `map_foreach*` callback的 mob/floor/NPC pointer | KEEP同步使用 | 保存 native id，後續 action重新resolve |
| native walk/attack/skill timer data | NATIVE_SAFE | 只透過 native cancel API管理 |
| B Condition evaluator的 `[sd]` reader | KEEP only if synchronous | type contract禁止把 reader存入 async task |

可確認的 cross-tick raw pointer storage共 2 處：Agent runtime 1處需 migration；native auth node 1處由 native lifecycle持有。未找到 Agent 自有跨 tick `block_list*` 或 `unit*` storage。

因果分類：`RISK_HIGH / INCIDENT_CAUSALITY_UNPROVEN`。長期`runtime.sd`是已證明的設計風險，目前證據尚未證明它已形成跨tick use-after-free。

## 7. Timer Ownership Model

採兩層 registry：

### 7.1 ProcessDriverRegistry

持有六個 process timer：poll、farm、navigation、NPC、service、quest。每筆包含 `timer_id`、purpose、driver generation、state、next due。shutdown先把 registry設為 `DRAINING`，禁止 self-reschedule，再取消已登記 timer。callback需核對 driver generation。

### 7.2 AgentAsyncRegistry

每 CID 保存 operation lease：

```text
{purpose, ExecutionIdentity, ownerKind, nativeTimerId?, cancelFn, state}
```

ownerKind分 `AGENT_TIMER` 與 `NATIVE_ACTION`。native walk/attack/skill由 `unit_stop_walking`、`unit_stop_attack`、`unit_skillcastcancel`取消，Agent不直接刪 native timer。

`cancel_all_agent_async(cid, epoch)`順序：先 invalidate token，接著呼叫 native cancel adapter，最後從 registry標記 cancelled。callback晚到會在 resolver被拒絕。shutdown完成前 registry必須證明 active operation count為0，或只剩 native-owned且已解除 Agent completion token的工作。

B runtime candidate已提供可核對實作證據：poll、farm、navigation、NPC、service、quest六個timer id均保存；callback開始時清除自己的當前id並比對generation；shutdown先遞增generation，再逐一`delete_timer`並把id設回`INVALID_TIMER`。這證明顯式追蹤與取消六組Agent timer可行。它仍是具名欄位集合，尚未形成`ProcessDriverRegistry`與per-CID `AgentAsyncRegistry`；PR-3 implementation必須完成owner、purpose、identity與cancel-all contract，不能只依賴`shutting_down` early-return。

## 8. Shutdown Barrier

目標順序：

```text
STOP_NEW_WORK
→ INVALIDATE_EXECUTION_EPOCH
→ CANCEL_AGENT_TIMERS
→ INVALIDATE_NAV_SEARCH_TOKENS
→ STOP_NATIVE_ACTIONS
→ PERSIST_AGENT_STATE
→ HAND_CHARACTER_TO_NATIVE_QUIT
→ NATIVE_FINAL_SAVE
→ DETACH_RUNTIME
→ FINAL_CLEANUP
```

pure PR14.1已證明同一CID、同一shutdown tick依序出現Agent prepare的完整角色save與native `map_quit`完整角色save。`duplicate full-character save ownership = PROVEN`。這份證據證明責任重疊，不足以證明它是歷史invalid pointer事件的唯一原因。

`FINAL_CHARACTER_SAVE_OWNER = NATIVE_MAP_QUIT`。

Persistent Agent shutdown只保存Agent-specific persisted state，接著把角色交給native map lifecycle。`map_quit`唯一負責final full-character save；Agent prepare不得再額外呼叫`pc_makesavestatus`或`chrif_save`送出完整角色save。B最小修正的evidence-backed順序為：設定`shutting_down`、遞增execution generation、顯式取消六個Agent timer、停止native action、保存Agent metadata、由native `map_quit`完成final save。

本shutdown barrier狀態為`DRAFT_EVIDENCE_BACKED`。production implementation仍等待B完整lifecycle regression gate。

## 9. Shutdown State Definitions

| State | Meaning | Allowed next |
| --- | --- | --- |
| `RUNNING` | 接受新工作與合法 callback | `SHUTDOWN_PENDING` |
| `SHUTDOWN_PENDING` | admission closed，尚未保證 callback invalidated | `EXECUTION_INVALIDATED` |
| `EXECUTION_INVALIDATED` | epoch已換代，新舊 callback都不可再產生 side effect | `PERSISTING` |
| `PERSISTING` | 只保存Agent metadata，接著交給native map quit | `DETACHING`或fail-closed |
| `DETACHING` | runtime與native entity解除關聯 | `CLEAN_SHUTDOWN` |
| `CLEAN_SHUTDOWN` | controlled path已完成定義內所有 barrier | restart reclaim |

abrupt termination可停在任何 state。沒有完成 barrier時不得補寫 CLEAN。

`SAVE_DISPATCHED_CLEANLY`表示controlled shutdown已完成Agent cancellation、Agent metadata persistence、native `map_quit` save dispatch及既有FIFO flush。`SAVE_DURABLY_ACKNOWLEDGED`目前為`UNPROVEN`：native 0x2b21 ACK handler沒有Agent per-character SaveTicket或durable barrier correlation。因此`clean_shutdown_at`只能代表前一種狀態，不得定義成character DB durable commit acknowledgement。

## 10. Restart Reconciliation

controlled restart：舊 runtime `A/epoch 7` 先 invalidated，再留下合法 clean marker。新 process產生 runtime instance `B`與新 epoch。任何 `A/7` callback都在 instance check被拒絕。

abrupt restart：不得推定舊 callback已取消或舊 owner可被無條件接管。沿用 PR14.1 fail-closed/quarantine與native online reconciliation。

true second process：既有 ACTIVE instance存在時 acquire仍拒絕，不能為方便 restart放寬。runtime instance負責跨 process隔離，epoch負責同 process lifecycle隔離，兩者都需要。

## 11. Quarantine Integration

進入 `QUARANTINED` 必須：

1. 以 CAS保存 quarantine reason/revision。
2. invalidate execution epoch。
3. cancel Agent registry內所有 operation。
4. stop native action並禁止新 task。
5. 保留 task、revision、runtime identity與evidence供診斷。

safe release沿用 PR14.1條件：entity不存在、online已reconcile為offline、ownership row仍屬預期 SERVER_AGENT、revision CAS match、無 live controller、無 live runtime lease。PR-3再加一條：舊 epoch active token count必須為0。任一條件不成立維持 fail-closed。

## 12. Navigation and Roaming Token Model

三層識別：

| Token | Owner | Invalidated by |
| --- | --- | --- |
| `ExecutionEpoch` | Agent runtime | release、task replace/cancel、shutdown、quarantine、new claim |
| `NavigationOperationId` | navigation action | route replace/cancel、map transition completion、retry generation |
| `SearchGeneration` | kill-search policy | target policy replace、search retry/abort、step advance |

acceptance formula：

```text
runtime_instance exact
AND execution_epoch exact
AND entity_incarnation exact
AND task_revision accepted
AND step_generation exact
AND navigation_operation exact when present
AND search_generation exact when present
AND one-shot completion token active
```

canonical navigation token已防部分 task/step mismatch，但缺 runtime instance、epoch與entity incarnation。B已確認roaming沒有新增獨立async callback，但當下`kill_search_active_token`複製後與自身比較的fence不完整；process-global generation也無法取代per-CID epoch。此項正式標為`HIGH_RISK`。任何roaming callback或result acceptance至少綁定CID、runtime instance、execution epoch、entity incarnation、task revision、step generation與one-shot completion token，禁止只做token自我比較。

## 13. Dialog and NPC Callback Model

NPC completion identity需加入 `dialog_frame_id`：

```text
ExecutionIdentity + npc_id + dialog_frame_id + expected_native_phase
```

`DIALOG_NEXT`、menu submit、close、warp trigger、map changed與arrival是不同 completion milestone。step handler只能在預期 native phase已觀測後 consume token。menu callback需核對 frame、NPC、1-based合法 index與step generation。NPC reload、ownership change、restart、timeout都 invalidate dialog token；restart只保留高階 intent並重新開始合法對話。

## 14. Save and Persistence Boundary

| Data | Save authority |
| --- | --- |
| ownership、agent enabled/mode、task type/id/phase、target metadata、command state、revision、runtime instance/state、高階restart intent | Agent state repository |
| HP/SP、EXP、inventory/equipment/cart/storage、quest、Zeny、char vars、position/save point、native status/cooldown | rAthena native character lifecycle |
| final full-character save | `NATIVE_MAP_QUIT` |
| durable acknowledgement | `UNPROVEN`，現有Agent contract沒有per-character durable ACK |

PR-3 shutdown不得保留Agent explicit full-character save；native `map_quit`是唯一final owner。執行期間的checkpoint save與char reconnect replay仍是獨立用途，不能冒充final save。若後續需要durable completion，需`SaveTicket{cid, runtimeInstance, epoch, revision, purpose}`或等價correlation，並先取得char-server ACK契約證據。

## 15. Migration Matrix

| Subsystem | Current mechanism | Target mechanism | Risk | Complexity | Required regression | Shared-file conflict |
| --- | --- | --- | --- | --- | --- | --- |
| Ownership | SQL CAS + runtime UUID；caller各自guard | 保留CAS，所有 runtime entry經 resolver/epoch | HIGH | M | claim/release、OpenKore/Client、second process、quarantine | state + Agent |
| Quest | quest timer + shared runtime flags/revision | step generation、operation token、scoped lease | HIGH | H | Course A normal/map/char restart/reward replay/stale step | Agent；B executor delta |
| Navigation | numeric token + context match | NavigationOperationId + epoch + entity incarnation | HIGH | H | same/cross-map、restart、route cancel、stale completion | Agent；B roaming |
| Combat | farm timer讀長期 `sd*`，native action timer | resolver + native action lease/cancel adapter | HIGH | M | target/move/attack/skill/loot、stop/release/death | Agent |
| NPC/dialog | native script state + phase flags | dialog frame id + step generation + completion token | HIGH | H | menu negative/stale/reload/warp ordering/restart | Agent；B sequences |
| Roaming | B generation/token/suppression | SearchGeneration + NavigationOperationId + epoch | HIGH | M | bounded search、unreachable suppression、cancel/restart | B最高衝突，待其封版 |
| Recovery | farm tick deadlines與flags | 同 epoch內RecoveryOperation token | MEDIUM | M | potion/sit/death、release/restart | Agent |
| Save | pending bool、FIFO dispatch、readback；shutdown曾有雙重full save owner | native `map_quit`唯一final owner；Agent只存metadata；durable ACK另立契約 | HIGH | H | char disconnect、shutdown、reward前後、ACK loss | Agent/chrif/map，B最高衝突 |
| Shutdown | global flag、B已加入generation與六timer顯式取消 | evidence-backed barrier + registries + zero-active-token proof | HIGH | H | controlled/abrupt/auth-pending/second process/leak | Agent/chrif/map，B最高衝突 |

## 16. Implementation Sub-PR Plan

共 7 個 behavior-preserving sub-PR：

| PR | Scope | Entry condition |
| --- | --- | --- |
| PR-3A | `ExecutionIdentity`、entity incarnation、resolver與characterization tests | B可保持並行，只新增窄型別與read-only resolver |
| PR-3B | `ProcessDriverRegistry`、`AgentAsyncRegistry`、cancel ordering | PR-3A回歸PASS |
| PR-3C | navigation與kill-search/roaming token migration | B final candidate已封版並通過final regression |
| PR-3D | quest/NPC/dialog/route completion migration | PR-3C stable，Course A與Haunted golden可用 |
| PR-3E | shutdown/restart/quarantine barrier formalization | PR-3B至3D完成；保留native action cancellation adapter |
| PR-3F | save ownership cleanup：Agent只存metadata，native `map_quit`做final full save | PR-3E lifecycle regression PASS |
| PR-3G | 其餘raw-pointer migration與lifetime cleanup | PR-3F後逐項消除`runtime.sd`跨tick依賴 |

每個 sub-PR保持現有 gameplay與ownership語意。不得混入Quest資料、timeout數值、Haunted功能或Dashboard變更。

## 17. Regression Gates

每個 implementation sub-PR至少驗證：Course A normal、map restart、char restart、OpenKore與Agent collision、true second map-server、quarantine safe release與live-conflict reject、stale callback、duplicate entity 0、reward replay 0、controlled shutdown crash/leak 0、patch reproducibility。

另加 lifetime matrix：cancel後 native walk/attack/skill callback、auth-pending shutdown、delayed save completion、route/dialog completion晚到、task replace、release、quarantine、controlled與abrupt restart。Haunted Phase 2封版後才加入Haunted golden regression，未完成前標 `NOT_RUN`。

所有 runtime scenario先通過 PR-2 precondition gate。precondition錯誤分類為 `PRECONDITION_FAIL / TEST_NOT_STARTED`。

## 18. B Runtime Evidence Incorporated

| Classification | Evidence-backed conclusion |
| --- | --- |
| `PROVEN` | pure PR14.1在同CID、同shutdown tick有Agent prepare full save與native `map_quit` full save；final owner定為`NATIVE_MAP_QUIT`。B candidate保存六個Agent timer id，shutdown遞增generation後顯式取消。 |
| `HIGH_RISK` | `PersistentAgentRuntime::sd`跨tick保存；roaming token fence沒有完整Execution Identity；現有save沒有per-character durable ACK。 |
| `UNPROVEN` | raw `sd*`尚未證明形成跨tick UAF；duplicate full-character save尚未證明是歷史invalid pointer事件的唯一根因；`SAVE_DURABLY_ACKNOWLEDGED`尚無protocol evidence。 |
| `WAITING_FINAL_REGRESSION` | B仍需一次性回報下列九項全部PASS，才可開始PR-3 implementation。 |

Implementation gate：

```text
ACTIVE_ROAMING_SHUTDOWN_5_5
ACTIVE_QUEST_SHUTDOWN_3_3
TRUE_DUPLICATE_MAP_SERVER
QUARANTINE_SAFE_RELEASE
COURSE_A_93_93
RELEASE_X64
PATCH_REPRODUCIBILITY
CRASH_0
LEAK_0
```

## 19. P0 Design Items

1. `PersistentAgentRuntime::sd` 長期 raw pointer需以CID re-resolution與entity incarnation取代。
2. canonical六個process timer缺少可枚舉registry；B具名timer id與顯式取消已證明最小機制可行，正式cancel-all ownership仍待收斂。
3. 沒有per-agent execution epoch與統一 callback resolver。
4. final save owner已定為native `map_quit`；clean marker仍缺durable ACK語意。
5. B roaming token自比較與process-global generation無法提供per-agent lifetime fence。
6. dialog/route completion缺統一epoch、step、frame與one-shot token。

## 20. Design Gate

| Gate | Status |
| --- | --- |
| `ASYNC_INVENTORY` | COMPLETE，16類 |
| `EXECUTION_IDENTITY` | FINALIZED |
| `CALLBACK_CONTRACT` | FINALIZED |
| `TIMER_MODEL` | FINALIZED |
| `SHUTDOWN_BARRIER` | DRAFT_EVIDENCE_BACKED |
| `MIGRATION_MATRIX` | COMPLETE |
| `IMPLEMENTATION_PLAN` | COMPLETE，7個sub-PR |
| `PRODUCTION_CORE_MODIFICATIONS` | 0 |
| `PR-3_IMPLEMENTATION_READINESS` | WAITING_B_FINAL_REGRESSION |

save owner、timer cancellation與shutdown ordering已吸收B證據。唯一implementation blocker是B尚未提供九項final regression全部PASS的完成回報。Execution Identity、callback validation、raw pointer policy、timer registry與roaming acceptance requirement已定案。
