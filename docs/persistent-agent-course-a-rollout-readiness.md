# Course A Limited Rollout Production Readiness

## 基準與邊界

- 原始 PR14 基準：`440d752ac9d98d1237bcf69505bedc04e2198ae6`
- 正式 PR14.1 基準：`dd48a8a1af94926d2331bf0ea8d3ae35194ba32f`
- 適用範圍：Eden Course A 7128 至 7132 的 allowlisted Limited Rollout。
- 本文件只定義發布查核、telemetry、failure injection、停止條件與 rollback。未變更 Persistent Agent、Dashboard、rAthena、SQL、Eden 或 Haunted Cave 程式。
- PR14 runtime 結論維持 `PASS`。實際 rollout 每次仍須完成本文件的部署前檢查。
- 第二 map-server collision 時的 `RELEASE_CAS_FAILED` 為已知 log noise。保護維持 fail-closed，任何第二 entity 仍屬立即停止條件。

## 1. Production Readiness Checklist

狀態定義：`RUNTIME PASS` 表示 PR13 或 PR14 已有隔離 runtime 證據；`DEPLOY CHECK` 表示每次 rollout 都必須重新確認；`OPEN GAP` 表示上線前仍需完成營運準備。

| Gate | 既有證據 | 每次 rollout 必查 | 判定 |
| --- | --- | --- | --- |
| Feature flag default OFF | PR13 已驗證 global 與 Course flag 預設關閉 | 啟動前讀取 authoritative policy，確認 `global_enabled=0`、`eden_course_a_enabled=0`；核准窗口內才逐一開啟 | RUNTIME PASS + DEPLOY CHECK |
| AID/CID allowlist | PR13 已驗證未列入者不建立 command | allowlist 僅包含核准 AID/CID；核對 Course key；保存核准名單與變更人、時間、revision | RUNTIME PASS + DEPLOY CHECK |
| Ownership claim/release | Ownership Control Plane 與 PR14 collision regression PASS | claim 前 owner=`OPENKORE` 且無 active Client/OpenKore；release 必須經 stop、save、idle、CAS confirmed | RUNTIME PASS + DEPLOY CHECK |
| map-server restart | Course A GO_MAP、KILL_MONSTER、RETURN_NPC controlled restart PASS | 上線 artifact smoke 至少覆蓋一個 active AUTO_QUEST checkpoint；CID、entity、revision、quest progress 必須一致 | RUNTIME PASS + DEPLOY CHECK |
| char-server restart | PR14 GO_MAP、KILL_MONSTER、RETURN_NPC、reward 前後 PASS | 確認 disconnect safe pause、reconnect reconcile、online state 與 save replay 記錄 | RUNTIME PASS + DEPLOY CHECK |
| Reward replay | completed replay 3/3；PR14 reward 前後 restart PASS | 5583、2560、2456、15009 的 completion 前 baseline 與 completion 後 count 各保存一次；replay 後不得增加 | RUNTIME PASS + DEPLOY CHECK |
| Duplicate entity | PR13 與 PR14 runtime entity 不超過 1 | 每個 active CID 持續核對 map entity、ownership row、auth node；任何 count 大於 1 立即停止 rollout | RUNTIME PASS + DEPLOY CHECK |
| OpenKore collision | OpenKore active claim 被拒；Agent active 時 OpenKore 無法接管 | 上線前以專用測試身份各跑一個方向；核對 owner、revision、entity 與 `char.online` | RUNTIME PASS + DEPLOY CHECK |
| Browser refresh/login/logout | PR13 refresh、close、logout/login PASS | 連續 refresh 不得建立 command；logout 期間 Agent 繼續；login 後讀 authoritative phase/revision | RUNTIME PASS + DEPLOY CHECK |
| Rollback path | emergency disable runtime PASS；canonical PR13 artifact Course A與restore smoke PASS | 發布 manifest 必須記錄 PR14 SHA、rAthena commit、兩份 patch hash、binary hash及上一穩定 artifact；每次發布核對hash | VERIFIED + DEPLOY CHECK |
| Telemetry | DIRECT=6、DERIVABLE=9、MISSING=0 | 依ops closure執行SQL、log與native `pc_db`快照稽核 | COMPLETE + DEPLOY CHECK |

Checklist 文件欄位完整。兩個營運缺口已關閉，Course A狀態為`OPS_READY_FOR_LIMITED_ROLLOUT=YES`。2026-09-14 PR14.1 rehearsal 因 fresh A3R 在 step 29 `GO_MAP` 回 `QUEST_SEQUENCE_ROUTE_FAILED`，最終 rollout gate 維持 `FINAL_LIMITED_ROLLOUT_NO_GO`；A2R controlled map restart 已 PASS。

## 2. Limited Rollout Telemetry Specification

所有 counter 必須可依時間窗、AID/CID、Course key、runtime instance 與 release SHA 切分。Dashboard 顯示值只能作檢視，map-server、ownership state 與 rAthena 原生 quest/inventory 為 authority。

| Metric | 型別與定義 | 初始告警或停止規則 | PR14 現況 |
| --- | --- | --- | --- |
| `active_server_agents` | Gauge；owner/state=`SERVER_AGENT` 且 enabled | 超過核准 allowlist 數量立即停止新任務 | 已有 |
| `active_auto_quest_tasks` | Gauge；mode=`AUTO_QUEST` 且 task active | 大於 active Agent，或存在非 allowlisted CID 時立即停止 | 已有 |
| `ownership_failures_total` | Counter；依 `ownership_conflict`、`active_client`、`active_openkore` 分組 | 非測試碰撞出現即告警；owner/entity 不一致立即停止 | 已有基本總數 |
| `cas_revision_conflicts_total` | Counter；區分合法 stale caller 與 server internal reconcile conflict | internal reconcile conflict 大於 0 即暫停 rollout；revision 倒退立即停止 | 缺獨立指標 |
| `restart_recoveries_total` | Counter；依 map/char server、phase、success/failure 分組 | 任一 recovery failure 暫停新任務；同 CID 連續失敗立即 rollback | 已有總數，缺維度 |
| `stale_callback_rejections_total` | Counter；route token、callback generation、CID、phase | restart 後應能觀察 rejection；舊 callback 若推進 phase 立即停止 | 缺 |
| `duplicate_entity_detections_total` | Counter；native `@who3`以`mapit_getallusers()`列舉authoritative `pc_db`，helper依CID計數 | 大於 0 立即停止並隔離 CID | 等價外部稽核已驗證 |
| `reward_duplicate_detections_total` | Counter；原生 completion 後 reward count 超出 sequence baseline 加預期值 | 大於 0 立即停止；保留原生資料供稽核 | 缺；現有只有 confirmation failure |
| `route_failure_rate` | `route_failed / route_started`；依 route、map、phase，5 分鐘與 release 累積 | 樣本少於 20 時同 route 連續 2 次失敗即暫停；樣本至少 20 時超過 5% 暫停 | 缺比率 |
| `quest_stuck_duration_seconds` | Gauge；目前 authoritative phase 自最後 revision 前進的時間 | 8 分鐘 warning；15 分鐘視為 unrecoverable 並安全停止該 task | 缺 |
| `agent_quarantined_count` | Gauge 與 Counter；目前數量及新增事件 | Limited Rollout 身份新增 quarantine 即暫停 rollout並調查 | 已有 gauge |
| `reward_confirmation_failures_total` | Counter；完成條件與原生 inventory/reward 不一致 | 大於 0 暫停新任務 | 已有 |
| `course_a_completion_seconds` | Histogram 或平均值加樣本數；從 accepted 到 completed | 高於 15 分鐘進 stuck 檢查；不可只用平均值隱藏單一長尾 | 已有平均值，缺樣本與分位數 |

最低事件欄位：`timestamp`、`release_sha`、`runtime_instance_id`、`account_id`、`char_id`、`course_key`、`command_id`、`ownership`、`revision`、`agent_mode`、`task_phase`、`event_type`、`error_code`。

## 3. Failure Injection Matrix

所有案例只在隔離 allowlisted 身份與隔離 port/DB 執行。每次先保存 owner、revision、quest rows、mob count、reward inventory、entity count 與 runtime instance；完成後保存同一組資料。測試 fixture只能加速環境，不能改 quest count、completion 或 reward。

| Case | 注入點與方法 | 預期安全行為 | 必收證據 | 目前證據 |
| --- | --- | --- | --- | --- |
| Kill map-server | GO_MAP、KILL、RETURN 各在 active phase 終止 map process，使用服務監督器重啟 | startup 依 durable ownership/intent重建單一 entity；route重算；quest progress不回滾 | process exit、runtime instance、CID/entity、revision、quest/reward 前後值 | Controlled restart PASS；hard kill 未在 PR14 最終版執行 |
| Kill char-server | GO_MAP、KILL、RETURN、reward 前、reward 後終止 char process並重啟 | map entity維持 SAFE_PAUSED；無 mutation/save 假成功；reconnect reconcile 後繼續 | `CHAR_DISCONNECT_SAFE_PAUSED`、`CHAR_RECONNECT_RECONCILED`、online、revision、save replay | PR14 controlled restart PASS |
| Reconnect delay | char-server 中斷後由隔離網路規則保持連線不可用，依連線事件解除 | delay 期間 phase/revision不變；不可執行 reward；恢復後只 reconcile 一次 | disconnect/reconnect event、離線窗口定期 snapshot、無 command side effect | 計畫，未執行 |
| Stale ownership | 以 typed command 提交 `expected_revision=N-1` | `stale_revision`；state、owner、entity、quest不變 | command row、affected rows、before/after revision | Ownership Control Plane PASS |
| OpenKore collision | OpenKore active 時 claim；Agent active 時啟動受管及直接 OpenKore | claim拒絕或 login duplicate rejection；無 ownership takeover | OpenKore log、command reason、owner/revision、entity | PR14 regression PASS |
| Second map-server collision | 第一 map 持有 CID 時啟動第二隔離 map instance | 第二 instance fail-closed；不建立 entity；可進 quarantine | 兩個 instance log、runtime id、entity count、ownership row | PR14 regression PASS；存在 `RELEASE_CAS_FAILED` log noise |
| Reward 前中斷 | quest 7132 complete、四件 reward 尚未進 inventory 時中斷 char-server | 不提前發獎；reconcile 後只走一次原生 NPC reward | quest row、四件 inventory baseline、revision、sequence count | PR14 PASS |
| Reward 後中斷 | 原生 reward 已入 inventory且 task completed 後中斷 char-server | reconnect/replay不建立新 sequence，四件數量不增加 | reward before/after、command count、revision | PR14 PASS |
| Route 中斷 | active GO_MAP 時中斷 map或char服務；另準備 invalid/blocked destination | 舊 token callback被拒；恢復後重算，或有限 retry 後 route_failed | token generation、stale rejection、position、retry count、phase | Controlled restart與 stale callback PASS；hard kill計畫未執行 |
| Browser logout/login | task active 時 logout、關閉、重開、login及連續 refresh | Agent持續；重新登入讀 authoritative state；不新增 command | session response、command count、owner/mode/phase/revision | PR13 PASS |

## 4. Rollout Stop Conditions

以下任一條件成立即把 Course A flag 設為 OFF，拒絕新任務，進入 rollback runbook：

1. `duplicate_entity_detections_total > 0`。
2. `reward_duplicate_detections_total > 0`，或 5583、2560、2456、15009 任一數量超出該角色 baseline 加 1。
3. 同 CID authoritative revision 小於先前已確認 revision。
4. ownership leak：task drain/release 後仍有 SERVER_AGENT owner、active runtime、entity、auth node或不合理 `char.online=1`。
5. AUTO_QUEST 超過 15 分鐘沒有 revision/phase 前進，且一次受控 reconcile 後仍無法恢復。
6. map、char 或 Dashboard crash；memory corruption；controlled shutdown報告 leak。
7. Course A completion 後四件 reward 任一缺少、重複，或由非原生 NPC path 產生。
8. Agent ownership 期間 OpenKore 或 Client 成功接管。
9. Limited Rollout CID 新增 quarantine，且無法以既定 operator procedure安全釐清。
10. 同 route 連續兩次失敗；樣本至少 20 時 route failure rate 超過 5%。

停止後禁止人工改 quest count、reward inventory、completion、ownership revision或 `char.online` 來宣告恢復成功。

## 5. Rollback Runbook

### 5.1 發布前必備

1. 建立 release manifest：PR14 SHA、rAthena commit `e985006171d2eb320ee512a653f4c83aea3d81b6`、`persistent-agent.patch` hash、`persistent-agent-rollout.patch` hash、map/char/login binary hash、schema version與上一穩定 artifact識別碼。
2. 保存 rollout policy revision、allowlist、active CID 清單，以及各 CID 的 owner、revision、quest、inventory reward baseline。
3. 確認 emergency disable 操作帳號與 DB/服務操作權限可用。

### 5.2 停止新工作與安全 drain

1. 將 `eden_course_a_enabled` 設為 0，確認新的 Course A command全數拒絕。
2. 將 `emergency_disabled` 設為 1；監看 active task停止 combat、route、NPC與reward action。
3. 對每個 active CID 等待或執行 typed cancel/stop，確認 save完成並回 `PERSISTENT_IDLE`。
4. 執行正式 release，要求 owner=`OPENKORE`、entity=0、auth node=0、`char.online=0`、revision單調增加。
5. 所有 active CID 已 release 後移除 Course A allowlist，再將 global flag維持 OFF。
6. QUARANTINED CID 必須在所有相關 map-server均停止後，依 operator recovery程序處理；禁止直接覆寫 revision。

### 5.3 保留原生角色狀態

1. 原生 `quest`、`inventory`、equipment、character variables、HP/SP、EXP、Zeny與座標只讀保存並比對。
2. Agent metadata、command與rollout event保留供稽核；不刪 migration table。
3. reward mismatch或duplicate只記錄與隔離，禁止用 SQL 修成預期數量。

### 5.4 回復 artifact 與驗證

1. 停止 stack，部署 release manifest 指定的上一穩定 patch/wiring與binary；逐項核對 hash。
2. 啟動時保持 global、Course flag OFF及 allowlist空白；確認 schema可由上一版安全讀取。
3. 先以隔離身份驗證 ownership status、entity=0、quest/inventory未回滾。
4. 僅在 owner=`OPENKORE`、entity=0、auth node=0、`char.online=0` 時啟動 OpenKore fallback。
5. 執行 OpenKore登入、移動、save、logout smoke，確認沒有 ownership conflict或 ghost。
6. 使用隔離 allowlist重新執行一次 Course A smoke，確認正常 claim、至少一個原生 quest progress、stop、save、release與 completed replay保護；正式 flag保持 OFF。

## 6. Audit Result 與上線前缺口

PR13/PR14 Roadmap 已涵蓋 feature flag、allowlist、ownership、controlled map/char restart、reward replay、duplicate/ghost、OpenKore collision、browser interruption、emergency rollback及基本 telemetry。下列內容先前沒有形成可執行規格，本文件已補齊：

- telemetry 的完整名稱、定義、維度與停止門檻。
- hard kill、reconnect delay與各中斷點的 failure injection matrix。
- 明確 rollout stop conditions。
- 逐步 drain、原生資料保留、artifact rollback、OpenKore fallback與 Course A smoke。

Ops closure詳見`persistent-agent-course-a-ops-closure.md`與`persistent-agent-course-a-artifact-manifest.json`。Duplicate entity已由native `pc_db`快照建立authoritative等價外部稽核；PR13 canonical artifact已完成Course A與rollback restore smoke並固定於immutable location。

Course A狀態為`OPS_READY_FOR_LIMITED_ROLLOUT=YES`，仍受feature flag、allowlist及本文件所有停止條件約束。B 的 Haunted Cave工作線不受本文件修改影響。
