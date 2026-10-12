# Persistent Agent Architecture Audit and Consolidation Plan

查核日期：2026-09-14。範圍：只讀 source audit 與整併設計。本輪沒有編譯、啟動服務、執行 runtime、修改 production source、patch、schema 或任務資料。

## 1. Evidence Boundary and Decision

Architecture health：**HIGH_RISK**，指向後續擴充與維護風險。使用者提供的 Course A `FINAL_LIMITED_ROLLOUT_GO=YES` 是既有運行驗證，本文件沒有重新執行或撤銷該批 runtime 結果。Life/Social 直接接入：**NOT_YET**。

以下區分不可省略：

| 範圍 | 本輪依據 | 可下的結論 |
| --- | --- | --- |
| PR14.1 canonical | `dd48a8a1af94926d2331bf0ea8d3ae35194ba32f`；`.tmp-pr14-1-finalize` 中正式 rollout patch | canonical hotfix 的內容與版本 |
| PR14.1 materialized C++ | `.tmp-pr14-1-patch-check/src/map/` | 已套用來源的靜態架構；本輪未重做 apply/build |
| 現行 WEB 配套 | `terminal-arpg/ops/ro-stack/` 工作樹 | 實際可讀配套；dirty/untracked 內容不可自動歸入 canonical SHA |
| B integration | `.tmp-haunted-pr14-1-integration/src/map/` | Condition AST、kill search、no-progress timeout 的當下 source snapshot；未宣稱已合入 PR14.1 |
| 過往 incident | Roadmap PR11B/11D/14/14.1 與本輪使用者提供的案例 | 已知回歸需求；B 的 invalid pointer/WFIFO 根因仍為【資料不足，無法確認】 |

基準 hash：

| Artifact | SHA-256 |
| --- | --- |
| canonical rollout patch | `E83504ADF818437F65E90F5023A45E8FB5855CD303C0AB7C029DC2180C2196CB` |
| canonical materialized `persistent_agent.cpp` | `E59A5076360283961877E2B2B45C2BAB051588A32402A742BD8BEEEA55F6E266` |
| canonical materialized `persistent_agent_state.cpp` | `66170050FCA7E6D44B1628D137999F2692D49EBF45287D19A490AD134281D870` |
| B snapshot `persistent_agent.cpp` | `89566B0944A040A302B1E51F9244F684C83FC6C70CCE09A3EDCBD5A4C8703190` |
| B snapshot condition header | `A0054A74BE46716B95B69B5942B6AADFB67E1A54FBFFA5F7DFD0CFF9B551F120` |
| B snapshot kill-search header | `731A2B2FF7A1FA3AD27EB11D55EDAD63665C67E056E15DD747C8620CD8A007B3` |

本文來源簡稱：`A` = PR14.1 materialized `persistent_agent.cpp`；`S` = 同目錄 `persistent_agent_state.cpp`；`M` = `map.cpp`；`C` = `chrif.cpp`；`B` = 上述 B snapshot `persistent_agent.cpp`。行號僅適用這些 snapshot。

## 2. Current Architecture Inventory

| 模組 | Responsibility / owned state | Input → Output | Upstream → Downstream | Persistence / restart boundary | Authority |
| --- | --- | --- | --- | --- | --- |
| WEB / Dashboard | 身分驗證、typed payload normalization、命令排隊；WEB session | 使用者操作 → QUEUED command / journal | Browser → command table、projection | WEB session 保存；refresh 重讀 | session authority；無角色 gameplay authority |
| Typed command | command ID、payload hash、expected revision、status | action → ACCEPTED/REJECTED/CONFIRMED | Dashboard → Agent poll | SQL command ledger；同 ID 不同 payload 拒絕 | map-server 最終裁定 |
| Quest journal projection | 語意 phase、進度與繁中 failure mapping | native state + agent metadata → UI | Dashboard → Browser | 不保存 script frame；重讀資料 | DERIVED/PROJECTION |
| Ownership control plane | owner、transition、revision、enable、runtime identity | claim/release → CAS + auth/release | typed command → S、native auth | SQL；reclaim 需合法 runtime state | S 的原子條件與 char-server online |
| Runtime/lifecycle | resident/auth/releasing、`sd*`、全域 runtime map | char-ready/auth/disconnect → entity life | chrif/map hooks → native pc/map/unit | entity 不序列化；原生 char load | rAthena session、pc_db |
| Quest executor | sequence index、checkpoint、baselines、pending save | persisted sequence → typed action / checkpoint | command/runtime → navigation/farm/NPC/native quest | SQL target_rules/task_phase；重讀 native quest | executor 決定執行；native 決定任務結果 |
| Navigation | route、checkpoint、token、retry、walk flags | destination → arrival/failure | executor/command → path/unit/NPC warp | intent 保存；path nodes 重建 | native passability、map、warp |
| Combat/loot/survival/death | target IDs、suppression、casts、recovery/death flags | mode/target → native actions | executor/runtime → battle/pc/unit/item | 保留 mode intent；target/cast 為瞬時資料 | native HP/SP/EXP/items/death |
| NPC/services | NPC id、phase、menu、storage/service context | talk/select/service → native result | executor/command → npc/script/storage/shop | 高階 intent；VM frame 不持久化；ambiguous service fail | native script / inventory / service |
| State repository | SQL CAS、commands、checkpoints、rollout events | transition request → affected-row result | runtime/executor → MariaDB | control metadata 持久化；原生角色資料不複製 | SQL row + native tables |
| Rollout/allowlist | process config + SQL flags/identity policy | identity/course → allow/revoke | startup/command/poll → release | flag default OFF；restore 仍受 policy 約束 | server-side gate |
| Condition AST（B） | immutable expression；choice reader | parsed AST + native context → MATCH/NO_MATCH/ERROR | gates/branch/menu → authority readers | AST 是定義；resolved choice 是 task metadata | native reader；選擇由 confirmed task metadata 持有 |
| Kill search（B） | bounded policy、attempt/generation/suppression | target availability → waypoint request | farm/kill step → native walking | policy/intent 與瞬時 waypoint 分離 | 純 policy + native reachability |
| Timeout（A/B） | 多組 ticks、retry 與 B kill timing | progress/time → wait/retry/fail | 各 step/action → executor | A 多數 tick 重建；B kill timing 存 target_rules | 執行時間契約，非 quest authority |
| Build/patch | pinned native source、base patch、rollout delta、build stamp | inputs → materialized tree/binary | stack tooling → rAthena build | artifacts 必須攜帶完整 manifest | 目前 canonical bundle 未由單一 Git SHA 封閉 |
| OpenKore fallback | 獨立 process/controller | confirmed release → 可登入 | launcher/ownership → native client auth | 自有 process 狀態；禁止與 Agent 雙控 | native auth + ownership service |

依據：A:141、299、888、2475、2663、3203、3481、4513；S:151、252、392、416、486；Dashboard:479–918；`quest-journal-contract.mjs`、`rollout-gate.mjs`。

原生 action 邊界已可確認：`map_foreachinrange`、`path_search`、`unit_walktoxy/unit_walktobl`、`unit_attack`、`pc_checkskill/skill_check_condition_castbegin/unit_skilluse_id`、`pc_takeitem/pc_useitem/pc_respawn`、`npc_click/npc_scriptcont/npc_buysellsel/npc_buylist/npc_selllist`、`storage_storageadd/storage_storageget`、`quest_check`、`pc_makesavestatus/chrif_save`。整併應保留這些 authority adapters。

## 3. Dependency Graph

目前的實際主路徑：

```text
Browser → Dashboard normalization → SQL command queue
                                      ↓
                       persistent_agent.cpp poll
                ┌──────────────┬──────────────┐
           ownership/load   quest executor   action timers
                └──────────────┼──────────────┘
                  shared PersistentAgentRuntime
                      ↓                 ↓
             state repository       native rAthena
                      ↓                 ↓
                 metadata DB       quest/item/char DB
                      └──────→ journal projection → Browser
```

現況反向耦合：navigation completion 直接推進 quest sequence（A:2417）；farm timer 認得 quest objective，B roaming 直接檢查 `KILL_MONSTER`（B:5668）；`quest_walk_toward` 同時是 quest helper 與通用移動實作（A:2271）。Rollout core 直接包含 `eden_course_a_v1`（A:3123、4481；S:156）。未來 generic runtime 必須由 course capability metadata 取得政策 key。

目標依賴方向：Life/Social/Quest definitions → Task planner/orchestrator → typed handlers → actions → runtime/ownership/persistence adapters → native rAthena。完成事件回傳可使用 interface；底層不得 import 具名 quest 或上層 director。

## 4. God Object Audit

`persistent_agent.cpp` 判定：**YES**。依據是共享狀態與變更影響面，LOC 僅作輔助。

| Source | LOC | 函式數 |
| --- | ---: | ---: |
| PR14.1 `persistent_agent.cpp` | 4,747 | 110 |
| PR14.1 `persistent_agent_state.cpp` | 1,226 | 52 |
| B integration `persistent_agent.cpp` | 6,037 | 124 |

計數方法：實體行數；函式以行首具名 free-function definition 與 `static TIMER_FUNC`、允許多行參數直到 `{` 的 regex 統計，排除 `;` prototypes。包含 timer、template helper，排除 lambda。這是可重做的 source metric，未使用 compiler AST。

| Responsibility | 分類 | 證據與耦合 |
| --- | --- | --- |
| 小型 inventory/percentage/native adapter | OK | 單一輸入與輸出；抽取時維持 native rule |
| config、payload parser、projection | SHOULD_EXTRACT | A:406、888、4682；不需與 entity lifetime 共存 |
| ownership + auth + release + restart | HIGH_RISK_COUPLING | A:2475–2754、4513–4678；同一 runtime record 同時供 SQL 與 action timers |
| quest dispatch + navigation + combat | HIGH_RISK_COUPLING | A:2417、3481、3634；底層 action 直接改 quest phase/mode |
| dialog/reward/save | HIGH_RISK_COUPLING | A:3528–3605、3686；script continuation、checkpoint、SQL save confirmation 混合 |
| timeout/search/callback state | HIGH_RISK_COUPLING | 全部放入 runtime struct；一個 stop/restart 必須清理多套 flags/token |

測試隔離困難來自 native globals、SQL handle、`gettick()`、全域 runtimes 與大型 struct；單獨測一個 handler 必須準備不相關 lifecycle state。目標是 explicit context 與窄介面，不以每個函式拆一個檔案。

## 5. Formal State Machine and Runtime Identity

### 5.1 Ownership transition table

| From | Event / guards | To | Side effect / failure |
| --- | --- | --- | --- |
| OPENKORE | claim；offline、allowlisted、enabled policy、無 map/auth entity、expected revision | CLAIMING_AGENT | S:416 transaction 同時 ACCEPT command；失敗 REJECT |
| CLAIMING_AGENT | matching command ID + revision + OPENKORE owner | SERVER_AGENT / INACTIVE | S:463；尚未代表 entity 已 resident |
| SERVER_AGENT / INACTIVE | acquire runtime CAS、char offline | SERVER_AGENT / ACTIVE | 新 instance；auth/load 後 attach；最後 CONFIRMED |
| SERVER_AGENT / CLEAN_SHUTDOWN | valid marker、revision、offline 或 last_login ≤ marker | SERVER_AGENT / ACTIVE | S:252；新 instance reclaim；拒絕 ACTIVE/SHUTDOWN_PENDING |
| SERVER_AGENT / ACTIVE | controlled shutdown，matching instance/revision | SHUTDOWN_PENDING → CLEAN_SHUTDOWN | A:4632；M:5013/5043；保留 owner/intent |
| SERVER_AGENT | normal typed release + revision | RELEASING_AGENT | stop actions、save、map_quit；poll 等 online=0 |
| QUARANTINED | 無 local entity/auth/action；online=0；enabled、owner=SERVER_AGENT、matching revision/runtime quarantine | RELEASING_AGENT | PR14.1 safe release；S:486 + A:2708 |
| RELEASING_AGENT | native online=0、matching command/revision | OPENKORE / INACTIVE | complete release、clear task、CONFIRMED；A:4448 |
| active/transitional | identity、CAS、restore 無法調和 | QUARANTINED | 保留稽核，不得 force takeover |
| CLIENT | claim Agent | unchanged | active_client/ownership_conflict；canonical 沒有 CLIENT→Agent 自動遷移 |

PR14.1 quarantine 語意：禁止執行，滿足限定條件後允許安全 relinquish。它沒有新增獨立 distributed lease/heartbeat；live-conflict 證據來自 local map/auth/action、native online 與 persisted runtime state。不可在文件把這些條件擴寫成「已實作完整 lease oracle」。

### 5.2 Intent and execution phase

| Durable intent / state | Memory execution phase | 合法下一步 |
| --- | --- | --- |
| PERSISTENT_IDLE | resident、無 active action | farm/navigation/NPC/service/quest、save、release |
| AUTO_FARM | combat/loot/skill | RECOVERING 或 DEAD；stop→IDLE |
| AUTO_FARM | RECOVERING | native recovery→farm；DEAD→death flow |
| AUTO_FARM | DEAD→RESPAWNING→RECOVERING | 原生 respawn；bounded fail；release |
| NAVIGATING | route/walk/portal | reached→saved resume intent；ROUTE_FAILED→stop/release |
| NPC_INTERACTION | APPROACHING/OPEN/WAIT_NEXT/WAIT_MENU/WAIT_INPUT | COMPLETE/FAILED→idle/stop/release |
| SERVICE_INTERACTION | APPROACHING/EXECUTING | COMPLETE/FAILED；restart ambiguous executing→failure |
| AUTO_QUEST | sequence step + nested navigation/farm/dialog | checkpoint→next；complete→IDLE；QUEST_FAILED→stop/release |
| char unavailable | SAFE_PAUSED（global availability gate） | reconcile→原 intent；不把它誤當已持久化 mode |
| QUARANTINED / RELEASING | 不得有可執行新 action | safe release / reconcile；禁止自動 resume |

`DEAD/RECOVERING` 等 public status enum 與 SQL `agent_mode` 非一對一；A:4682 的投影依 flags 選擇顯示值。A 的 AUTO_QUEST timer 遇 death 會 `QUEST_CHARACTER_DEAD` fail（A:3722），不能宣稱 quest 具有 AUTO_FARM 的完整 death resume。

需 formalize 的不合法組合：OPENKORE+enabled/resident、CLIENT+agent action、QUARANTINED+active mutation、RELEASING+新 task、同時兩個 top-level action、navigation token 指向不同 task/step、ACTIVE instance 與 record revision 不一致。SQL varchar 欄位無完整組合 CHECK，`update_revision()` 僅以 CID+revision 作 generic CAS（S:99），合法性分散於 caller。`CLAIMING_AGENT`/`RELEASING_AGENT` 中途 process loss 的 liveness、失敗 CAS 後補償與有界 operator recovery 也需列為明確轉移，不能只靠 implicit branch。

### 5.3 Restart identity

Persisted：owner/state、mode/task/phase/target_rules、revision、instance UUID、runtime_state、clean_shutdown_at。Memory：`sd*`、auth/resident flags、native targets、path/dialog VM、token、tick、pending save bool。

`SELECT UUID()` 建 instance（S:196）。controlled shutdown 寫 PENDING，再由 finalize 的 FIFO flush 後寫 CLEAN；abrupt failure 沒有 clean marker，也沒有 heartbeat 或 expiry，自動判定 stale owner 的能力有限，維持 quarantine 並等待 native online reconciliation。真正第二 process 的 ACTIVE acquire 必須拒絕。A2 舊 process 未退出案例是正確 duplicate rejection。

Char reconnect 先由 native `send_users_tochar`/auth reconnect，再進 Agent hook（C:542）。Agent 重讀 owner/state/instance/revision，全相符才 online+save replay（A:4534）。斷線期間 global gate 停命令與 actions，取消 attack/walk/cast；reconnect 重置多個 ticks。保護有效，但狀態判定尚未形成可獨立測試的 transition algebra。

## 6. State Ownership Matrix

| State | 唯一權威 | 其他表示的角色 | Persistence / restart |
| --- | --- | --- | --- |
| ownership、revision、runtime instance | SQL control row，由 map-server CAS 寫入 | C++ record=CACHE；Dashboard=PROJECTION | reload + compare，不以 cache 覆蓋新 revision |
| desired mode、task、sequence instance、phase | server-confirmed SQL metadata | JSON definition=輸入；C++=執行 cache | task_phase 是 checkpoint hint，須 native reconcile |
| execution phase | 有效 epoch 內 runtime/action | UI=DERIVED；不得反寫 desired mode | 由 native state 重建 |
| route checkpoint/path | runtime navigation | persisted destination/route=intent | 不持久化 native path node |
| dialog frame/menu | native NPC/script VM | Agent expected frame=CACHE | restart 重新合法對話 |
| target/loot target | native entity registry 的有效 ID | Agent target ID=CACHE | restart 清空並重選 |
| kill progress、native quest | native quest runtime；char-server 保存之 quest table | counters/log/UI=DERIVED | save acknowledgement/readback 後稱 durable |
| choice/branch（B） | server-confirmed task metadata | AST=定義；resolved runtime=CACHE | bound task/sequence definition version |
| reward state | native inventory/quest/character variables | expectedRewards、baseline=驗證條件 | 不用 projection 或 Agent ledger grant reward |
| inventory/equipment/HP/SP/EXP/Zeny | native live character；char-server durable data | Agent、Dashboard 只讀或呼叫 native API | load/save 原生流程 |
| timeout | executor timing contract | UI stuck duration=DERIVED | monotonic tick 不跨 process；durable elapsed/deadline 明確編碼 |
| online | char-server native online registry/DB | Agent cache；WEB login 非角色 online | reconciliation，不以 SQL online 推論全部 entity |
| entity count | 每個 map-server `pc_db` enumeration | @who3 snapshot=DERIVED audit | 多 process 要合併快照；單次快照不證明兩次採樣間無重複 |

補充：pc_db 按 AID 索引、charid_db 按 CID 索引（M:110、115、2176、2397）。`entity=1` 的格式化 log 是程式宣告，權威 enumeration 仍需 `@who3 → mapit_getallusers()`。未註冊的 leaked allocation 不在該快照涵蓋範圍。

## 7. Callback / Lifetime and Shutdown Audit

風險：**HIGH**。本輪未重現 use-after-free；以下是可由 source 證明的耦合與保護缺口。

| Async / continuation | 持有資料 | 現有 guard | 尚需 formalize |
| --- | --- | --- | --- |
| 6 組 timer：poll/farm/navigation/NPC/service/quest | callback 自身 id/data=0；執行時從全域 runtime 取長期 `sd*` | shutting_down、char available、resident/releasing，各 timer 檢查不同 | 統一 execution permit；保留 timer ID 並取消 |
| navigation result | runtime/token/task/sequence/step | A:2369 token/context match | epoch + entity incarnation；不可只比局部 token |
| B roaming | active token/generation、runtime coords | local completion token check | B:5628 把當下 active token複製後與自身比較，無法單獨證明舊 completion 被拒絕 |
| battle/skill/walk native timers | native unit state、target ID | unit_stop_attack/walking/skillcastcancel | Native cancellation 與 Agent cancellation 的順序契約 |
| dialog continuation | native `sd->st`、npc_id/menu | WAIT/RERUNLINE、NPC identity、menu bound | dialog generation、cancel/reload barrier |
| char auth/reconnect | native auth node 的 sd、runtime sd | A:4591 pointer equality；reconnect identity/revision compare | auth failure/free notification 完整性、loading 時 shutdown |
| delayed save | sd + `quest_save_pending` bool | availability gate；部分 quest table readback | SaveTicket、ack identity、failure/timeout/cancel |
| B condition readers | `[sd]`、`[choices]` 的 std::function | 目前在同步 evaluation 中使用 | 不准跨 tick/存入 async task；const snapshot 或 scoped reader |
| map search callbacks | `block_list*`、mob/floor pointers | 同步 map_foreach；後續保留 ID | pointer 僅在 callback stack 內；native action 後重新 resolve |

原生同步 iterator pointer 與長期 callback capture 的風險層級不同。B reader 確實 capture raw pointer，因此依本次 audit 規則列 HIGH_RISK 接口；尚無它跨 tick 存活的證據。

統一模型提案：`ExecutionKey{runtimeInstanceId,cid,entityIncarnation,taskId,taskGeneration,actionId}`；`CancellationToken` 與 runtime epoch 綁定；revision 由每次 mutation permit/CAS 驗證。不要把所有合法 task 內的 revision 增加都視為取消，明確區分 ownership fence、task generation 與 action step revision。

每個 callback 先 re-resolve CID/AID，再核對 incarnation、instance、owner、task generation、action phase、cancelled/shutdown/char availability；通過後才短暫取得 native pointer。Rejected stale callback 必須只有紀錄，不能推進 phase、save 或 native mutation。

### Actual shutdown ordering

```text
MapServer::finalize
  → prepare_shutdown: shutting_down=true
  → cancel route 或 attack/walk/cast
  → native save request
  → SQL SHUTDOWN_PENDING
  → resident=false; runtime.sd=null
  → map_quit 每個 native player
  → NPC/map/id DB cleanup
  → char reset offline + chrif_flush_fifo
  → SQL CLEAN_SHUTDOWN
  → do_final_chrif / clif / npc / quest / script ...
```

依據 A:4632–4678、M:5010–5055；另有 shutdown entry M:5321。好處：resident 指標在 native cleanup 前解除，timer 入口會因 shutting_down 返回。缺口：沒有統一 epoch、沒有保存並 delete 六組 Agent timer IDs、prepare 只迭代 resident sd，auth_pending 非 resident 的清理依靠 native auth teardown。

`chrif_flush_fifo`（C:1478）是 transport flush，沒有等待 char-server DB transaction acknowledgement。`CLEAN_SHUTDOWN` 可證明本機 orderly path 與 CAS，不可擴張成全部 native tables 已 durable commit。`CONFIRM_REWARD`（A:3686）也在 save request 後的後續 tick advance；與有 SQL quest readback 的 KILL/WAIT checkpoint 不一致。這是必須規格化的保存屏障風險，未以靜態分析宣稱已發生 reward rollback。

目標順序：stop admission → invalidate epoch → cancel Agent/native action timers → obtain native save barrier → identity reconciliation → detach → free → network teardown。若 native protocol 無可用完整 barrier，先明訂可證明的保存範圍、failure pause 與 readback，不在此 audit 設計新 protocol。

B 的 `chrif.cpp invalid pointer / WFIFO overflow` 需保留 caller/stack、pc_db count vs enumeration、fd/FIFO capacity、auth node lifetime 的驗證項。C:1843 的 `send_users_tochar` 依 `map_usercount()` 配置 FIFO，再逐 user 序列化；此處指出需核對的不變量，沒有確認它是 B crash 根因。

## 8. Quest Executor and Action Completion Contract

現況 dispatch：`process_commands` 是 if/else，typed `process_quest_sequence_step` 是連續 if 分支，舊單任務 executor 同時保留 phase switch。屬 **mixed**，沒有 handler registry（A:3203、3481、3742）。

| Typed step | 現有 behavior / authority | Target handler |
| --- | --- | --- |
| GO_MAP / GO_NPC / RETURN_NPC | route activation、native arrival check、advance | NavigationSteps |
| TALK_NPC | proximity、npc_click | NpcSteps |
| DIALOG_NEXT / DIALOG_MENU_SELECT | native VM state、1-based index、npc_scriptcont | NpcSteps |
| ACCEPT_QUEST / WAIT_QUEST_STATE / COMPLETE_QUEST | 觀察原生 quest state，部分 save/readback | QuestCheckpointSteps |
| KILL_MONSTER | 啟用 farm，原生 quest progress，readback | CombatSteps |
| COLLECT_ITEM | native inventory amount/checkpoint | InventorySteps |
| USE_ITEM | pc_search_inventory + pc_useitem | InventorySteps |
| CONFIRM_REWARD | inventory/EXP/Zeny baseline comparison、save | RewardSteps |
| gates/when/choice/job branch/conditional menu（B） | AST/native reader + resolved task decisions | ConditionSteps |

目標型別：`StepDefinition` 是經 schema 驗證不可變定義；`StepContext` 只提供 execution permit、native read/action port、clock/save port；`StepResult` = PENDING/PROGRESS/SUCCEEDED/FAILED/CANCELLED，附 evidence、reason、next checkpoint；`StepHandler` 實作 enter/poll/cancel/reconcile；`StepRegistry` 唯一註冊 type/version/capability。Executor 只負責 dispatch、revision/checkpoint persistence、failure propagation、restart。Handler 不直接寫全域 task record。

### Completion milestones

| Milestone | 可觀測條件 | 可允許的後續 |
| --- | --- | --- |
| DIALOG_ACKNOWLEDGED | native continuation 接受 | 等下一 frame |
| DIALOG_CLOSED | 本 interaction NPC dialog state 已清 | 不單獨證明 warp 或 reward |
| SCRIPT_COMPLETED | 該 script execution 結束且無待續 frame | 驗證宣告 postcondition |
| WARP_TRIGGERED | native warp 已接受 | 等 map/position update |
| MAP_CHANGED | native map/index 與預期相符 | 驗證到達距離 |
| ARRIVAL_CONFIRMED | map + coordinate/range + passability | 完成 navigation step |
| NATIVE_RESULT_CONFIRMED | quest/item/var 結果符合 | request save/checkpoint |
| DURABLE_CHECKPOINT_CONFIRMED | 本 action 的保存證據可關聯 | 對外完成、restart fast-forward |

A:3539 `npc_scriptcont` 成功就 advance DIALOG_NEXT，代表 continuation 已接受；沒有 generic SCRIPT_COMPLETED/WARP barrier。Course A step29 的 Zeny 不足與 Haunted 缺 DIALOG_NEXT 案例需用 explicit postcondition 檢出。Sequence 定義要描述預期完成里程碑；送出 next 不可自動滿足 GO_MAP 前置。保留 fail-closed，不能 force continue 或猜 menu。

## 9. Timeout and Kill Search Architecture

A：quest whole-phase `quest_timeout_ms` 預設 60000；route default/max 120000；NPC/service 15000；stuck 3000；多個 retry/tick 欄位。Char reconnect 重設 timer 起點。這些數值分布於 config/parser/action。不能把 canonical 所有 step 說成固定 120s。

B：KILL_MONSTER 有 `NO_PROGRESS`、`noProgressMs`、`absoluteMs`；parser 範圍 5000–300000 與 absolute≤1800000；native progress 增加才保存 lastProgress/timestamp（B:1319、3193、4889）。其餘 actions 仍用舊 timeout。這是局部實作，尚無統一 TimeoutPolicy。

目標 `TimeoutPolicy`：started_at、last_progress_at、absolute_deadline、no_progress_deadline、retry_count、retry_delay、progress signal、pause policy、restart encoding。使用 injectable monotonic clock 計算當次 runtime；跨 restart 保存可比較的 UTC/elapsed budget，校驗時鐘倒退與來源版本。retry 不能刷新 last_progress；原生 kill count 增加才是 kill progress，漫遊座標增加只算 movement progress。斷線時間是否計入各 budget 必須 versioned，首次抽取保留既有規則，任何改值另做 behavior PR。

Kill search boundary：Quest step 提供 objective/filter/completion；Combat 提供 target availability/claim/suppression；SearchPolicy 純計算 bounded candidate；Navigation 執行 reachability/walk/cancel；Runtime 提供 permit。Quest 不呼叫 path_search。

現況 A:2271 的 `quest_walk_toward` 直接掃 local cell/path_search，再由 farm/navigation/NPC 共用。B 已抽純 `persistent_agent_kill_search.hpp`，使用 8 方向 expanding ring、bounded radius；執行仍塞在 farm tick 並直接呼叫 quest helper（B:5689）。B parser 實際允許 **最多64 attempts**，不能把使用者提到的32視為通用上限；32須作 scenario policy。suppression 用 ID+有效期，須避免 entity ID 重用後誤抑制。

## 10. Condition AST and Typed Contract Compatibility

Canonical PR14.1 未包含 Condition AST、CHOICE、searchPolicy 或 noProgress/absolute。B snapshot 已有 AND/OR/NOT/LEVEL/ITEM/CHAR_VAR/JOB/QUEST/CHOICE，header 不含 Haunted/Course A/Boya/特定 quest ID。

| 項目 | 靜態判定 | 後續 gate |
| --- | --- | --- |
| parser bounds | depth≤8、nodes≤128、logical children≤64；unknown keys/type reject | fuzz boundary、large integer、malformed JSON |
| deterministic evaluation | child vector 順序固定，short circuit | 固定 reader snapshot 重複結果一致 |
| purity | evaluator 無 native mutation；reader 是 std::function | reader 僅同步 scoped access，禁止 SQL/write/native action |
| fail-closed | missing callback→ERROR；NOT 保留 ERROR | reader bool 無法區分 absent 與 read failure；CHAR_VAR missing→NO_MATCH，在 NOT 下變 MATCH，須把語意明定並測試 |
| evaluation bounds | evaluator 信任已 parse 的樹 | 禁止繞過 validator 建 unchecked Condition；不要宣稱 evaluator 本身限深 |
| persistence | definition 與 resolved choice 分離 | pin definition hash/version；choice 綁 task、revision |

Generic reader 應回 `Value / Absent / Unavailable`，由明確 truth table 處理；不可讓 unavailable 成為 NOT 的通過條件。這是合約整併建議，未改動 B。

Schema evolution：現況 JS `normalizeQuestSequenceStep` 與 C++ parser 各自實作，A 沒有獨立 sequence schemaVersion。B `equipmentPolicy` 目前採 `contains` 才驗證（B:1545），應保留舊 Course A payload 的合法性。使用者提供的「誤變所有 CONFIRM_REWARD 必填」作 compatibility regression，未將其列為目前仍存在的 defect。

規則：既有 required 不變；新增 optional 必須有同版明確 default；conditional required 僅在該 capability/step/version 啟用時要求；unknown capability/version fail-closed；JS 不可悄悄丟棄會改變 server 語意的欄位；使用同一 positive/negative corpus 比較兩端 normalize/accept/reject。每個 sequence pin schemaVersion、definitionHash、capabilities；restart 依原定義恢復，不能拿新 JSON 配舊 index。

## 11. Source-of-Truth Matrix and Reproducibility

| Source | 現況分類 | 目標與界線 |
| --- | --- | --- |
| locked rAthena `e985006171d2eb320ee512a653f4c83aea3d81b6` | CANONICAL native base | 不改任務 authority |
| materialized `.tmp-*/src/map` | DERIVED，但常成手改 donor | 指定唯一 maintained delta；所有其他 checkout 可重生 |
| terminal-arpg base C++ delta `persistent-agent.patch` | 必要 source artifact，當前未追蹤 | CANONICAL 輸入需納完整 provenance |
| rollout patch at dd48 | CANONICAL hotfix delta | 目標 GENERATED，由唯一 maintained source 產生 |
| sequence JSON | CANONICAL behavior definition（目前工作樹檔） | native script 仍為 quest rules authority；版本化 |
| Dashboard typed contract | CANONICAL wire/projection contract | derived role，不持有 native truth |
| stack config/build wiring | CANONICAL deployment inputs | pin全部patch、schema、config hash |
| docs | DOCUMENTATION | 明列實際證據、不可替代 source |
| tests/fixtures/runtime logs | VERIFICATION / DERIVED | fixture 隔離、evidence pin candidate hash |

**可確認的 P0 provenance 缺口**：`git ls-tree/cat-file` 查 canonical dd48，沒有 `persistent-agent.patch`、`persistent-agent/rollout-gate.mjs`、`quest-journal-contract.mjs`、`quest-sequences/eden-course-a.json`、SQL 001/003/004。這些在 shared tree 是 untracked。canonical `ro-stack.ps1` 會要求 base patch/migration，但該 SHA 未攜帶它們；canonical Dashboard 也沒有現行 persistent-agent imports。故 **dd48 SHA 單獨不足以重建本次描述的完整 runtime stack**。既有外部 artifact 可含補件；需要 manifest 封閉其來源，不能以 clean worktree 代替此證明。

shared rollout patch 查核 hash `F3B8776C247164D077D00A30A33542F8A274FC607871D5AA9EBB6658A6413C11` 與 canonical不同。本輪保留既有修改，沒有把它覆蓋成 PR14.1。

Automated gate 提案：從全新隔離 checkout 只用 tracked inputs 或 immutable manifest 明列的 blobs → 固定順序套 base/rollout → 對所有 materialized paths 逐位元比較預期 source hash → 再生 patch → clean apply/reverse check → Release x64 build → canonical regressions → manifest 記錄 base SHA、delta commit、patch/source/config/schema/compiler/binary hash。失敗即拒絕封版；不得從附近 dirty tree 補檔。現在 stack 的 apply/reverse/build-stamp 是部分基礎，未涵蓋完整 source closure。

## 12. Test Character Provisioning Contract

目前有 runtime scripts、audit helpers 與人工 evidence；`para_suv01`、cooldown reuse、Zeny=0、污染 quest 的已知事件證明 scenario provisioning 缺少統一前置 gate。

每 scenario manifest 必填：scenario/run ID、candidate SHA/artifact hash、AID/CID、native quest baseline、character variables、inventory/equipment/reward baseline、Zeny、22508使用紀錄/cooldown authority、ownership/revision/runtime state、Agent task inactive、native entity snapshot、map/x/y、level/job、允許的測試資源、restart injection event。A0/A1/A2/A3 必須 pairwise distinct，CID 用過後標 consumed。

執行前產生 `PRECONDITION_PASS/FAIL`，任一必要來源 unavailable 也 FAIL。每個 native baseline 都有 source/timestamp/hash；禁止自動 clear cooldown 或重寫任務結果來通過 gate。fresh CID 的建立及未曾使用紀錄需可追溯。合法 nearest-state fixture 要標 TEST ADMIN COMMAND；加速環境要標 TEST ACCELERATION 並鏈結代表性 native evidence。

Controlled restart orchestration 必須持有精確 process identity、送正常 shutdown、確認退出與 clean marker、再啟唯一 process；true second-map case 是獨立 scenario。precondition fail 與 product assertion fail 分開統計，不能把未注入 char restart 的 route fail 歸類為 restart failure。

測試分層：pure parser/transition/policy；native adapter integration；單步 runtime；Course A/Haunted canonical E2E；ownership/restart failure matrix；artifact restore。每層 pin相同 candidate，成功舊log不能代替新candidate證據。

## 13. Observability and Life/Social Boundary

既有 DIRECT 6 / DERIVABLE 9 / MISSING 0 是使用者提供的完成狀態，本輪未採新的 runtime sample。現有 rollout event table 只有 account/cid/type/error/command/duration/time；多數 task/sequence/instance/token 細節在文字log。需要統一 correlation，保留 raw code 與 native snapshot。

`AgentEvent` 提案欄位：eventId、timestamp、CID/AID、runtimeInstance、entityIncarnation、taskId、sequenceId/definitionHash、taskGeneration、revision、actionId、eventType、stepType、result、reason、duration、evidenceRef。輸出由執行 authority 產生；讀取端可做 rollout telemetry、debug、Daily Journal、Relationship Event Log。event 缺漏與採樣間隔需可識別；重複事件以 ID 去重，consumer 不可反寫 native state。

現有 `ops/ro-stack/quest-runtime/agent-events.mjs` 是另一套 JS task lease/event consumer，不能視為 C++ execution epoch 已完成。未來用 adapter 映射，避免第二個 task authority。

Life Director 決定做什麼，Social Director 決定跟誰，Persistent Agent 執行。唯一通道：`Intent(TRAIN/DO_QUEST/HELP_FRIEND/PARTY_WITH/SHOP/EXPLORE)` → Task Planner → typed task/sequence → ownership admission → executor。Intent 需 identity、reason、priority、expiry、idempotency key；不得直接變更 native state、呼叫 native function、warp、grant、寫 quest/inventory 或繞過 owner。未支援 intent 回 UNSUPPORTED，本輪不新增 gameplay。Life/Social event consumer 與 C++ runtime 無反向依賴。

## 14. Top 10 Technical Debt

P0 代表下一個大型功能前的整併門檻；P1 代表 Life/Social 前完成；P2 可後移。Likelihood 是依 code 結構與已知 incident 的定性評級，非量測事故機率。

| # | Severity | Debt / likelihood | Blast radius | Evidence | Recommendation / timing |
| --- | --- | --- | --- | --- | --- |
| 1 | P0 | 完整 source/artifact provenance 未封閉；HIGH | 任意 fresh部署、rollback、跨線整合 | dd48 缺 base patch/配套；shared hash不同 | immutable manifest + reproducibility gate；第一 PR |
| 2 | P0 | raw sd lifetime、fragmented token、shutdown cancellation；HIGH | 所有 action、auth、shutdown | A:143、2369、4565、4632；B:1762、5628 | execution permit/epoch、scoped pointer、timer registry；大型功能前 |
| 3 | P0 | implicit ownership/runtime state combinations；HIGH | collision、release、restart | S:99、252、486；A:4448；quarantine修正歷史 | formal transition/invariant + CAS adapters；大型功能前 |
| 4 | P0 | action completion 與 durable save 語意不一致；HIGH | dialog、warp、reward、restart | A:3539、3686；C:1478；M:5043 | completion milestones + SaveTicket/barrier specification；大型功能前 |
| 5 | P1 | God Object/混合 executor；HIGH | 所有 step、共用 cleanup | A:141、3203、3481；4,747 LOC | registry/handler +窄context，先維持行為；Life/Social前 |
| 6 | P1 | timeout policy 分散；HIGH | 長任務、斷線、自然spawn | A:3726、4553；B:3193、4889 | shared clock/policy，保留版本差異；Life/Social前 |
| 7 | P1 | search/navigation/quest 反向依賴；HIGH | kill、route、NPC approach | A:2271/2417；B:5668/5699 | pure SearchPolicy + Navigation port；Life/Social前 |
| 8 | P1 | schema/AST reader 合約演進；HIGH | Course A/Haunted 相容性、choice | JS:523 vs A:888；B condition reader/NOT、equipmentPolicy | version/capability corpus、tri-state authority；Life/Social前 |
| 9 | P1 | precondition/identity orchestration 不一致；HIGH | 回歸可信度、Canary成本 | fresh CID/cooldown/Zeny/second-process incidents | provisioning manifest與hard gate；其餘PR runtime前先具備 |
| 10 | P2 | event correlation、director intent seam未統一；MEDIUM | observability、future social耦合 | SQL004、文字log、另一JS AgentEvent | 單向事件與Intent contract；Social implementation前 |

統計：**P0=4、P1=5、P2=1**。P0 #4 的 durability failure 與 #2 的新 UAF 尚未 runtime 重現，優先度來自影響面與合約缺口，不寫成已證實 crash。

## 15. Target Module Structure

先按狀態擁有者拆責任，再按需要拆檔；保留 `persistent_agent.hpp` facade 與最小 chrif/map hooks。

```text
persistent_agent.cpp/.hpp             facade + native hooks
persistent_agent/
  runtime.cpp/.hpp                    lifecycle, execution permit, timer cancellation
  ownership.cpp/.hpp                  transition validation, runtime reconciliation
  state_repository.cpp/.hpp           現有 SQL CAS/persistence adapter
  sequence_executor.cpp/.hpp          dispatch/checkpoint/failure/restart
  step_contract.hpp                   Definition/Context/Result/Registry
  steps.cpp                           起初分 navigation/combat/NPC/reward handler群
  navigation.cpp/.hpp                 path/movement/portal
  combat.cpp/.hpp                     combat/loot/survival/death
  npc_services.cpp/.hpp               native dialog/inventory/service adapter
  condition_ast.hpp                   重用 B 純 evaluator
  kill_search_policy.hpp              重用 B 純 policy
  timeout_policy.hpp                  clock/budget/progress
  agent_event.hpp                     execution event contract
```

不強制建立每個參考子目錄。steps 成長後才分四個檔案。Quest journal 留在 Dashboard projection 模組，C++ 提供 generic event/status。Life/Social planner 留在獨立上層，不放進 runtime。

## 16. Incremental Consolidation PR Sequence

建議 **10 個 PR**。每個 PR 先寫 characterization，再做 bounded change；不使用 big-bang rewrite。所有 PR 都有共用 gate：Course A、Haunted（選定已封版B candidate）、ownership雙向 collision/quarantine、map/char restart、patch reproducibility。若某產品基線尚未封版，該 gate 標 NOT RUN/BLOCKED，不拿 fixture 稱 Haunted PASS。

| Order | Scope | Behavior-preserving 邊界與獨有 gate |
| --- | --- | --- |
| PR-A | canonical source/artifact closure + patch gate | 只納已驗證必要輸入，排除fixture/秘密；fresh checkout可重建完整source，hash與候選一致；首要前置 |
| PR-B | Test Character Provisioning Contract | 獨立測試工具；fresh CID、Zeny/cooldown/map/quest/owner validator；PRECONDITION_FAIL不啟runtime |
| PR-C | ExecutionEpoch / cancellation / shutdown adapters | 先封装既有guard；late callback、auth-pending shutdown、cancel後native timer、stale pointer re-resolve矩陣 |
| PR-D | Formal ownership/runtime transitions | 把既有合法矩陣收斂到單一policy；保持CAS與quarantine門檻；normal/abrupt/true duplicate/live-conflict全覆蓋 |
| PR-E | Action completion / save boundary | 先typed結果與證據標記，保留既有wire；ack≠durable案例、dialog/warp/reward interruption；需要改語意的barrier另列受審核fix，不混入抽取 |
| PR-F | StepHandler registry / context | 一次搬一組handler，保留legacy adapter至等價；所有type acceptance、cancel/reconcile、93-step trace對照 |
| PR-G | TimeoutPolicy | 舊A與B policy用version明確保存，先不調整timeout值；fake clock、no-progress、reconnect/restart budget、bounded retry |
| PR-H | Navigation / SearchPolicy boundary | pure waypoint與native movement分離；相同候選順序、suppression、stale token、unreachable與portal trace |
| PR-I | Schema capability / Condition contract | JS/C++共用corpus；legacy Course A、B equipmentPolicy、missing/error under NOT、CHOICE restore；未支持version拒絕 |
| PR-J | AgentEvent / Intent boundary | 只統一觀測與typed上層interface；不實作Life/Social gameplay；事件去重、projection一致、無native反寫 |

每PR的 rollback：drain/停新命令→native save/release→回上一個 immutable artifact；保留原生資料及稽核。新的 schema/timing/choice version 必須先證明舊 binary 的讀取策略或阻擋 downgrade；不可直接回退到無法理解持久化格式的 binary。

## 17. Do-Not-Break Contracts

1. 同 AID/CID 最多一個有效 controller；CLIENT/OpenKore/Agent 不雙控。DB unique 只是其中一層，仍需 native entity snapshot。
2. owner/revision/instance/transition 在 mutation 前驗證；禁止 force takeover、SQL delete ownership 或 bypass rollout。
3. fd=0 genuine CID；native character/inventory/quest是唯一 gameplay authority。
4. QUEST ACCEPT/COMPLETE/REWARD 只透過原生 script結果確認；不grant、不改count、不改原生rule。
5. Menu必須符合native frame/NPC/有效1-based選項；stale、錯誤range、缺NPC一律fail-closed。
6. 原生item cooldown、Zeny、重量、slot、job/level條件保持。不得用測試加速覆蓋被測行為。
7. controlled map restart與second-process collision分開；abrupt crash維持bounded quarantine，safe release保留PR14.1條件。
8. char disconnect停不可逆side effect；reconnect比對instance/revision，保存成功不得由時間流逝推定。
9. cancel/shutdown後callback不得移動、施法、撿物、save或advance舊step；script VM/path/cast瞬時資料不持久化。
10. default OFF、server allowlist、emergency disable、typed command idempotency、OpenKore fallback與artifact rollback保留。
11. 新quest schema optional/conditional欄位不能破壞舊Course A；B候選來源不得冒充PR14.1。
12. 本輪結論為architecture audit。未跑的runtime matrix不標PASS；下一輪施工仍需明確scope。

## 18. Audit Deliverable Validation

本輪僅新增此文件。查核包括source/commit/path/hash、正向/反向dependency、狀態與callback清單。文件檢查使用 `git diff --check` 及新增檔案 whitespace/path 檢查。沒有修改shared production core，沒有重新執行runtime或進行architecture consolidation。

驗證結果：新增文件的 `git diff --no-index --check -- NUL docs/persistent-agent-architecture-consolidation-plan.md` 無 whitespace error。整個 shared tree 的 `git diff --check` 仍列出既有 rollout patch whitespace diagnostics，未修動該 patch。查核前後 canonical C++、canonical rollout patch 與 shared rollout patch hash 均相同。此文件保留 untracked 供審閱，沒有 commit。

## 19. Consolidation PR-1: Canonical Source and Provenance

狀態：**IMPLEMENTED**。範圍只包含source truth、artifact provenance、patch reproducibility與stack reconstruction gate，Persistent Agent runtime semantics變更為零。

本PR將PR14.1 materialized rAthena source收斂至`ops/ro-stack/persistent-agent/canonical/rathena/`。該overlay是唯一人工維護authority；`persistent-agent-rollout.patch`由`npm run persistent-agent:patch`單向生成。manifest固定terminal base SHA、locked rAthena SHA、bootstrap/rollout patch raw hashes、final source semantic hashes、Course A sequence、rollout/journal contract、SQL、stack config、Athena config templates、環境變數與feature flag預設值。

`npm run persistent-agent:preflight`提供未來CI可直接呼叫的deterministic gate，覆蓋manifest parse、clean reconstruction、patch regenerate、apply/reverse apply、source hash、Git tracking、artifact provenance、test contamination與absolute-path、stale-patch、modified-source negative tests。正式操作與hash policy記錄於`docs/persistent-agent-build-provenance.md`。

PR-1不納入B工作線的Haunted、Condition AST與roaming delta，也不修改C工作線的Dashboard scalability內容。下一個Consolidation PR可依原計畫進入execution epoch與callback cancellation；開始前需先把本PR整合到各工作線並更新manifest hashes。

## 20. Consolidation PR-2: Deterministic Test Character Provisioning

狀態：**IMPLEMENTED**。範圍只包含TEST_ONLY scenario contract、read-only precondition validator、本機CID/AID reservation、evidence metadata、component/negative tests與文件。Persistent Agent、ownership、restart、Quest Executor、Dashboard及rAthena production runtime semantics變更為零。

正式contract位於`ops/ro-stack/persistent-agent/test-scenarios/`。Scenario宣告identity、角色條件、native quest/char var/inventory/cooldown、reward baseline、Agent state與native entity count。測試身份用單次bindings解析，canonical template不保存CID/AID或secret。SETUP與VALIDATE分離；validator只接受authority snapshot，不修正資料。

`.local/persistent-agent-test-reservations.json`提供TEST_ONLY獨占reservation。相同CID或AID的並行reservation回`CID_ALREADY_RESERVED`；token匹配才能release，過期項目有明確cleanup。任一baseline mismatch固定回`TEST_NOT_STARTED / PRECONDITION_FAIL`，且不進runtime execution。

Component gate驗證9份golden scenario及8個負面案例：重複reservation、錯誤`para_suv01`、Zeny不足、native cooldown active、stale quest、active ownership、entity count mismatch、reward baseline mismatch。負面案例均確認reservation清除及runtime未啟動。Evidence會從PR-1 manifest與artifact provenance自動記錄repository、rAthena、patch、manifest與binary identity。

操作合約與authority矩陣記錄於`docs/persistent-agent-test-provisioning.md`。本PR只完成component層驗證，沒有將fixture結果標成Course A或Haunted runtime PASS。下一個consolidation工作可進入ExecutionEpoch與callback cancellation，且所有runtime matrix應先使用本gate。

## 21. Consolidation PR-3 Design: Execution Lifetime and Shutdown Cancellation

狀態：**DESIGN PHASE PASS / IMPLEMENTATION WAITING_B_FINAL_REGRESSION**。詳細規格位於`docs/persistent-agent-execution-lifetime-design.md`。本輪只讀盤點PR14.1 canonical、locked rAthena native callback contract及B integration snapshot，production runtime semantic modifications為零。

靜態盤點共16類cross-tick/continuation work：六個Agent process timer、recovery deadline、B kill-search/roaming、三個native unit timer、char reconnect、server-owned auth completion、delayed save、route completion及dialog/script/warp completion。canonical HIGH risk為10類；納入B pending roaming後為11類。可確認的cross-tick raw pointer storage為2處：`PersistentAgentRuntime::sd`需migration，native `auth_node::sd`由native lifecycle持有但仍列B shutdown evidence項。

正式Execution Identity由CID、runtime instance、execution epoch、entity incarnation、task revision、step generation與one-shot completion token組成。所有callback先以CID重新解析runtime與當前entity，再依instance、epoch、revision、generation、token、ownership與shutdown phase驗證，callback不得跨tick持有Agent自有raw pointer。

timer ownership採`ProcessDriverRegistry`與per-CID `AgentAsyncRegistry`兩層模型。B已證明六組Agent timer id可追蹤、generation可invalidate、shutdown可顯式取消。正式模型仍要求每個timer有owner、purpose與Execution Identity，並在release/shutdown提供cancel-all能力。

`FINAL_CHARACTER_SAVE_OWNER = NATIVE_MAP_QUIT`。pure PR14.1已證明Agent prepare與native `map_quit`在同CID、同tick各送一次full-character save，因此duplicate save ownership成立；歷史invalid pointer的唯一因果仍未證明。Agent shutdown只保存Agent metadata，native `map_quit`唯一負責final full-character save。

### 21.1 B Runtime Evidence Incorporated

`PROVEN`：六組Agent timer id已保存並於shutdown顯式取消；execution generation先invalidate；native action接著停止；final full-character save交由native `map_quit`。`HIGH_RISK`：runtime長期`sd*`與roaming token fence仍需PR-3 migration。`UNPROVEN`：raw pointer尚未形成已證實UAF；現有char-server protocol沒有per-character durable ACK證據。`clean_shutdown_at`只代表`SAVE_DISPATCHED_CLEANLY`，不可表示`SAVE_DURABLY_ACKNOWLEDGED`。

shutdown barrier更新為`DRAFT_EVIDENCE_BACKED`：STOP_NEW_WORK → INVALIDATE_EXECUTION_EPOCH → CANCEL_AGENT_TIMERS → INVALIDATE_NAV_SEARCH_TOKENS → STOP_NATIVE_ACTIONS → PERSIST_AGENT_STATE → HAND_CHARACTER_TO_NATIVE_QUIT → NATIVE_FINAL_SAVE → DETACH_RUNTIME → FINAL_CLEANUP。

implementation仍分7個behavior-preserving sub-PR，順序為Execution Identity、timer registry、navigation/roaming token、quest/NPC/dialog callback、shutdown barrier、save ownership cleanup、remaining raw-pointer cleanup。只有B回報`ACTIVE_ROAMING_SHUTDOWN_5_5`、`ACTIVE_QUEST_SHUTDOWN_3_3`、`TRUE_DUPLICATE_MAP_SERVER`、`QUARANTINE_SAFE_RELEASE`、`COURSE_A_93_93`、`RELEASE_X64`、`PATCH_REPRODUCIBILITY`、`CRASH_0`、`LEAK_0`全部PASS，狀態才可改為`PR3_IMPLEMENTATION_READY=YES`。目前分類為`WAITING_FINAL_REGRESSION`。
