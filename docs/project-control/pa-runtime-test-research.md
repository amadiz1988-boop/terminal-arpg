# PA Runtime Verification Research V1

WORKLINE = G8L-93 / PARENT = G8L-97 / OWNER = 原視窗
REVIEWED_AT = 2026-10-01 Asia/Taipei
SCOPE = Research、source、offline simulation/replay、G8L-97 module；Production mutation/restart/deploy/lease 均未授權。
SOURCE_BASELINES = Web 2614fb150c15c94ed98003bb716a8f4bfc98497f；Native 19776b3c76772df34028fbb97f4167e045124e51；runner 49b43c0b64f39d2af0a90b314598e9a2483943a6。
CURRENT_INSPECTED_SOURCE = G8L-97 1485db137fe5a23d517cae4f8322548098a0b4e3；canonical Native d29ee97cc4dac714c843ec0f9a77dec27851fd8d，四份 PA/state 檔案為 clean。部署 tuple 未測。

## 研究盤點與保留能力

| 來源 | 評估 | 沿用與限制 |
| --- | --- | --- |
| `unified-test-platform-research.md` | PARTIAL，2026-10-01 | 共用 executor、Browser、報告、外部比較已有；PA first-cycle、interrupt、恢復與長時間證據缺口仍在 |
| `scripts/lib/player-scenario/farm/` | PARTIAL | 25 個測試抽象狀態、graph、mulberry32、合法序列 shrinking、Native log replay、command/receipt、供給矩陣全部保留；抽象名稱不當作 Native enum |
| 49b43c0b 既有收據 | HISTORICAL_SOURCE_PASS | 83 validation、57 trigger、40 matrix；本輪不為增加數字重跑。Migration 以模組 API/原始檔 SHA 與代表案例核對 |
| `docs/rathena-reference/debugging.md` | PARTIAL | 分層 probe 與 command correlation；缺 decision cycle producer，log byte window 無事件發生時間 |
| `docs/reference-mining/topics/reconnect-session-character-lifecycle.md` | PARTIAL | canonical attach/save/reconnect/ownership 邊界；不能證明當前 restart live PASS |
| OpenKore Atlas topics 24/25/39/40 | KEEP_CURRENT / ADAPT | bounded timeout、no-progress、reconcile-before-resume；packet bot/consume wing 語意不引入 PA |
| G8L-97 1485db13 | SOURCE_CANDIDATE | 共用 executor/schema/report/Browser，一個 authority。既有 Node/Chrome；不安裝 package |

既有正式 PA 專題報告在上述 exact 路徑不存在，因此建立本文件。Linear G8L-93 描述仍為舊 parent/NOT_STARTED，依本次使用者派工記錄 parent G8L-97；Linear 不裁定 owner 或發布權限。

## 外部方法與決策

2026-10-01 查閱 primary sources。只借測試方法，未複製第三方實作、未安裝或建 cluster。

| 來源 | 結論 | 專案對應 |
| --- | --- | --- |
| [FoundationDB Simulation](https://apple.github.io/foundationdb/testing.html) | BORROW_PATTERN：可控制時間、排程與故障，重跑相同輸入 | 僅控制離線 trace schedule。rAthena 怪物/其他玩家/OS 排程不宣稱 deterministic |
| [Temporal determinism](https://docs.temporal.io/workflow-definition)、[testing](https://docs.temporal.io/develop/typescript/best-practices/testing-suite) | BORROW_PATTERN：history replay 與決策順序；REJECT 部署 workflow engine，沿用 registry `oss-temporal` | 對舊 capture 執行純函式 oracle；不把 Activity 自動 retry 移植到交易 |
| [Akka delivery](https://doc.akka.io/libraries/akka-core/current/general/message-delivery-reliability.html) | BORROW_PATTERN：sender/receiver 局部順序不等於全域順序；送達不等於 side effect 完成 | stream+runtime instance+epoch+sequence；用 effect identity 計次，不能用 HTTP 次數證明 at-most-once mutation |
| [fast-check model testing](https://fast-check.dev/docs/advanced/model-based-testing/) | KEEP_CURRENT generator/shrinker；BORROW_PATTERN precondition+action+independent oracle | seed、合法序列、相同 failure signature shrinking；測 oracle 的 synthetic PASS 與產品 PASS 分開 |
| G8L-97 pinned rAthena e9850061、Hercules 04a422ce、OpenKore 51de1ddf | KEEP_CURRENT 現有研究，SOURCE_REFERENCE | rAthena NPC/DB CI、Hercules matrix/sanitizer、OpenKore task/packet actor fixture 方法；無需再全掃 |

DEPENDENCIES = NONE_ADDED。既有 fast-check MIT／XState MIT 研究與 Temporal MIT registry 已命中；此輪無新 package 建議。FoundationDB/Akka 僅文件方法參考，未做導入授權審查，license=Unknown/reference-only，Windows binary support/installation cost=N/A。若未來提案導入，需另報 NAME/LICENSE/WHY/GAP/WINDOWS/MAINTENANCE/STACK_ALTERNATIVE/COST 並獲核准。

## 三層權威與 command boundary

1. rAthena 的 `map_session_data`、`pc`/`unit`/`mob` 與交易 handler 裁定 HP/SP、位置、死亡、物品、Zeny、攻擊與移動。MariaDB char row 為保存狀態，活躍 map memory 尚未 save 時不可取代即時權威。
2. PA 裁定 intent、mode、target、supply/recovery/service、revision、runtime instance、execution epoch。入口 ownership/revision fence 和 handler outcome 都要驗。
3. Dashboard/API/Web 為控制傳輸與 projection；HTTP 接受、DOM 文案與 Browser arrival timestamp 均不證明遊戲 mutation。

`WEB_ACTION → WEB_REQUEST → PA_INTENT → COMMAND → RATHENA_ACCEPT → AUTHORITATIVE_MUTATION → RECEIPT/EVENT → PA_READBACK → NEXT_DECISION → WEB_PROJECTION → DOM`

| 邊界 | 現有 source pointer | 證據／缺口 |
| --- | --- | --- |
| Web/API → queued command | `farm/api.mjs`、`farm/command.mjs`、Dashboard control routes | commandId、charId、expectedRevision、action；202/ACCEPTED 非成功 |
| command → PA accept/reject | Native `persistent_agent_state.cpp` revision/ownership validation、`persistent_agent.cpp` command handlers | 同 command status、resultingRevision、明確拒絕；不同流程不能假定相同提交時點 |
| PA → game handler | `persistent_agent.cpp` service/supply/attack、`pc_setpos`、`pc_respawn`、`npc_buylist` 等 | handler 前後量值與 final status；不能只依 PA intent |
| mutation → combat event | `record_combat_observation` + `persistent_agent_combat_record_event` | eventId=`runtimeInstanceId:producerSequence`，epoch/revision fencing；唯一鍵重複需 identical payload |
| mutation → Life ledger | `record_life_event`、`persistent_agent_life_record_event` | session+sequence；測試帳號可被 `TEST_FIXTURE_LIFE_EXCLUDED` 排除，缺事件不可直接當產品失敗或 PASS |
| event/readback → Web | combat SSE、`app.js` stream cursor/revision、polling/visibility | snapshot 與 DOM 同 char/session/epoch/revision/map；claim fresh 時不得顯示舊 truth |

COMMAND_SEMANTICS：CONFIRMED 不重送；REJECTED 驗 reason、狀態與允許的零副作用/明列例外；UNCERTAIN/TIMEOUT/NETWORK_FAIL 保留原 commandId 並唯讀查原 authoritative result。沒有 confirmed identity/readback 時 BLOCKED，禁止 mutation retry。拒絕後的新玩家意圖需新 intentId，不能默認重播舊交易。

AT_MOST_ONCE 的 bounded 證明：同 intentId 最多一個提交、同 commandId/operation 最多一次 authoritative effect、事件去重與 effect 去重分開。缺 effect id/封閉 observation window/完整 trace 時只能 BLOCKED，不能宣稱全系統 exactly-once。

## Canonical Native state inventory 與模型

`persistent_agent.hpp:PersistentAgentMode` 有 21 種：DEAD、RESPAWNING、RECOVERING、NAVIGATING、ROUTE_FAILED、DESTINATION_REACHED、NPC_APPROACHING、NPC_DIALOG_OPEN、NPC_WAIT_NEXT、NPC_WAIT_MENU、NPC_WAIT_INPUT、NPC_COMPLETE、NPC_FAILED、SERVICE_APPROACHING、SERVICE_EXECUTING、SERVICE_COMPLETE、SERVICE_FAILED、AUTO_QUEST、QUEST_FAILED、PERSISTENT_IDLE、AUTO_FARM。

控制 owner、controller、enabled/resident/releasing、runtime instance、epoch、revision、inventoryGeneration、supply phase、target、HP 與 map 是分開的維度。SUPPLY_REQUIRED/COMBAT/MAP_TRANSITION/RECONNECTING/GOAL_BLOCKED 屬觀測或測試抽象，不新增 Native enum。

共用模型由原 FARM_STATES/FARM_EDGES 匯入，再加入 SERVICE_MODE/MAP_TRANSITION 的可測 edge 與 expected reject self-loop。數量由 `PA_RUNTIME.inventory` 執行輸出，避免文件手填漂移。這是 verification graph，不控制 PA。完整 NPC/Quest 邊尚未建模，不推導未知合法性。

永久 invariant 由 `pa-runtime/trace.mjs` 對外部觀測計算：dead/idle/service/supply/map-transition 禁止新攻擊；供給第一 cycle 立即 butterfly；不耗 wing/weight N/A；補到 max 且回原圖後才 resume；confirmed/uncertain 不盲重送；effect/kill 去重；stop fence 後不能同 session 新攻擊；manual owner 未重新授權前 PA yield；generation/revision/order 正確；Web 與 readback 一致。沒有必要欄位明列 BLOCKED，未 exercise 的 invariant 為 NOT_MEASURED。

## Trace、server time 與 replay

Trace schema `ghost-island.pa-trace.v1`：caseId、charId、paSessionId、traceId；每筆 kind、producer、stream、epoch、sequence、sourceTimeMs/clockId、commandId/intentId、revision、generation、map、state、result/receipt/event/effect、observedAt。Browser 另保留 browserSessionId、requestId、DOM、screenshot、console/page/network errors。所有缺欄位保留 null/gap，adapter 不補造 authority。

Combat outlet 的 `occurred_at` 是 DB `UTC_TIMESTAMP(3)` 寫入時間，具 server authority，並非精確 hit instruction 時間。producer sequence 在 runtime instance 內排序，不能跨 restart 直接比較。Life event 用 `CURRENT_TIMESTAMP(3)`，要保留 DB timezone metadata。Native text log 仍無 per-event time；Browser arrival time 不得替代。首 decision-cycle timestamp/sequence 與 Browser→command→autonomous supply trace propagation 未完整：GAP-2/GAP-3。

Replay 保存 exact source tuple、schema/oracle version、原始檔 SHA、binding、seed、fault schedule、trace、expected/actual、first broken transition、minimal action sequence。輸出一律 L3/HISTORICAL_REPLAY，不更新 L5/L6 PASS。先驗 schema/digest/binding，再用原 arrival 順序檢查 producer order；不得排序後隱藏 reorder。相同事件重複送達可去重，內容衝突須 FAIL。

Shrinking 沿用 `farm/stateful.mjs:shrinkSequence`：限定離線、有 baseline、合法依赖順序、完整 session identity、相同 first failure signature。刪掉前置導致 missing evidence 不算同一錯誤重現；設定 maxRuns；不保證全域最短。Network/monster/other-player 排程透過 captured inputs 重播；只對 pure threshold/priority/cooldown oracle 宣稱 deterministic。

## Fault / recovery / interrupt matrix

| 注入點 | 離線方法 | 必須驗 |
| --- | --- | --- |
| API timeout/500/409/429/abort/slow response | 從封閉 trace 刪 receipt、延遲/重複回應、明列錯誤 | 原 commandId lookup、零 mutation retry、UI pending/uncertain；409 對照 revision |
| event delay/reorder/stale/duplicate | 調換 arrival、保留 producer sequence、改 payload | old receipt 不當新；duplicate delivery 不等於 duplicate kill/effect；拒絕失序 |
| Dashboard refresh/restart/session expiry | projection stream epoch/change/session、重新 snapshot | 不送 Start；不 replay 舊事件；重新 query authoritative state |
| PA/map-server restart / disconnect / DB read failure | trace boundary 與新 runtime epoch；中斷 readback | pending intent 恢復需原 receipt/fence；舊 epoch 不能作用新 session；missing readback BLOCKED |
| 外部 map change / concurrent teleport | snapshot map transition + conflicting command | entry拒絕或序列化；禁止 teleport 相互覆蓋 |
| manual Stop/service/settings | authority change 與 decision/attack 同邊界排列 | 明確 linearization fence、PA yield、無重复、最後 Web/native 收斂 |
| HP sudden drop/death/service unavailable | snapshot/fault input | no dead attack；低HP+0無3s；service拒絕保持可診斷；不可造供給成功 |

Restart 分成 process still alive no-progress、連線斷、乾淨 restart、crash 四種。此次只有 trace-level replay；實際 process restart、disconnect、DB fault 與 concurrent gameplay 均 NOT_RUN。Player Stop 先受理再經 authoritative fence 生效；舊事件延後送達需依 producer sequence 分辨，不能以 Browser 收到時間判定停止後新攻擊。

## 長時間 soak

profiles：SHORT_SMOKE=60s、10_MIN=600s、1_HOUR=3600s、6_HOUR=21600s、24_HOUR=86400s。這些是測試計畫時長，未執行對應 wall-clock soak。G8L-97 v1 case 上限 600s，>10min 需 parent 版本化 checkpoint/resume extension；禁止再開總 executor 繞限制。

每個 checkpoint：state/progress cursor、command/receipt/event backlog、target lease、memory bytes、CPU cumulative time、session+epoch、recovery/repeated-failure count、map oscillation。no-progress timer 要有 operation-specific 已核定 budget 與 monotonic clock；未核定則 NOT_MEASURED，不能猜產品門檻。程序活著不代表功能有進展。

六種 duration 與 Browser action→accept、Native mutation→visible：P50/P95/P99、樣本數、clock domain、遺漏/uncertain 筆數。不同 clockDomain 沒有校時 uncertainty bound 時不相減。CPU/memory 趨勢需 warmup/baseline與實測時間，不能用 trace replay 取代 soak。

## 專用 fixture 設計

CI824_AUTOFARM_TEST 使用獨立角色，char/account ID 待合法 admission 確認；不借用150105/150107，不自增 Native role。沿用 `supply-matrix-fixture.mjs` 的 admission/capture/prepare/readback/restore 介面。

Admission 檢查 TEST_SUPERUSER setup transport、exact test marker、PLAYER group0、無其他 session使用、home合法。capture durable baseline 包含 HP/SP、501/Zeny、map/position、save point、inventory identity/generation、PA state/intent/config、baseline hash。prepare需 setup receipt 和 independent readback。TEST 使用 PLAYER authority；cleanup在 stop confirmed後逐項還原並讀回 baseline，residual=0 才PASS。timeout保留baseline，不盲 retry/restore未知交易。

Native 目前 `prepare_m1_acceptance_fixture` 的既有150105與專用refine150107能力，不能當新角色的HP/SP/restore授權。GAP-1 OPEN；此輪完成設計與guard，未擴角色權限、未建立帳號、未操作 DB。

## Web projection 與 Browser E2E contract

| PA truth | Web 語意／控制 |
| --- | --- |
| PERSISTENT_IDLE | 待機；Start可用、Stop不可用；無新combat progression |
| AUTO_FARM | 掛機中、正確farm/map、Start不可重送、Stop可用 |
| SUPPLY_REQUIRED/TRAVEL/SERVICE | 補給流程與階段；禁顯正常combat；無重复start |
| RETURNING | 返回掛機圖；抵達/供給complete後才running |
| SERVICE_* | 對應服務與進度；無 Auto Farm combat；exit/cancel依既有authority |
| DEAD/RECOVERING | 死亡/恢復；無active combat |
| MAP_TRANSITION | 移動狀態、conflicting teleport不可重送 |
| GOAL_BLOCKED | 明確reason；不作正常Supply的替代流程 |
| pending/uncertain/timeout/network fail | 保留原指令、pending/未知顯示、query；不能直接當失敗重送 |
| reconnect/stale | 顯示連線或資料過期；取得fresh same-session snapshot後收斂 |

Projection freshness 用 char/session/runtime/epoch/revision/cursor/generation；snapshot對過期值要標 STALE，不能把已過期running當現在truth。Browser LOADING/READY/COMMAND_PENDING/RUNNING/SUPPLY/SERVICE/TRANSITION/BLOCKED/ERROR/RECONNECTING/STALE 為獨立模型。Native idle+Web running、dead+Web combatActive 必須 FAIL。

現有 `app.js` `currentWebInterest`、`restartStatePolling`、`visibilitychange` 與 combat stream cursor/revision/recovery為查核入口。active/hidden/foreground、combat/idle/service應各自觀察；foreground restore需 fresh snapshot。來源存在不等於poll latency PASS。畫面更新 budget需現行policy，未取得 budget不猜秒數。

Browser case尺寸1440×900、390×844、360×800。真實 click Start→request/commandId→Native target/hit/kill/loot→Combat Log→50119→Supply→回城buy→return→Webmap/running→clickStop→idle/no-new-attack→Webidle。每格收DOM/screenshot/console/page errors/failedrequests/network timings，any layer FAIL => E2E FAIL；missing layer => BLOCKED。

還需 doubleclick/touch rapidtap、refresh pending、Back/Forward、settings、scroll、tab foreground、session/character switch；舊Combat Log refresh不可變新事件，時間為已定義server來源。截圖可mask位置/數字/動畫，狀態文案、按鈕、map/錯誤不可mask。重點UI只做既有視覺契約，無cosmetic redesign。GAP-4實際PLAYER Browser未執行。

## G8L-97 integration / migration proof

PA_COMMAND_ADAPTER 沿用 farm command status；PA_STATE_ADAPTER 提供canonical enum與orthogonal mapping；RATHENA_EVENT_ADAPTER觀測combat outlet保留binding缺口；WEB_CONTROL/WEB_PROJECTION/BROWSER_E2E adapter沿用G8L97 Browser/API；TRACE_CORRELATION_ADAPTER新增PA replay assertions。

本輪新增 `PA_RUNTIME` pure adapter，接入同一 `unified-test-executor.mjs` 與 L3 evidence。無新CLI executor、無game writer。Adapter inventory/generate/replay/shrink/soak-summary/auto-farm-plan皆離線。Native/Browser live入口維持需合法transport。供給 oracle/矩陣直接import既有module，已PASS來源以SHA核對。

G8L97 integration proposal：review adapter spec/manifest新增version；PC ACK後canonical cutover；再由合法Native owner提供first-cycle probe/fixture；live slot明確後逐格A–F+Desktop/Mobile；最後延長soak。每步保留source/oracle版本、tuple與evidence tiers。

## Priority gaps / acceptance

### 已執行與設計邊界

已執行的 prototype 為 pure trace/schema/projection oracle、seed sequence、shrinking、A–F plan adapter、時間統計與 stuck/session/target lock 摘要。27 個 state、118 條 edge 中 7 條為 expected reject；graph 沿用歷史 farm model，完整 Native NPC/Quest transition coverage 仍為 PARTIAL。產生合法 verification sequence 不代表觀察到 Native 執行該路徑。

Fixture 是介面設計與既有 guard。Browser 三種 viewport/閉環/evidence hook 已定義於 `BROWSER_E2E_CONTRACT`，此輪沒有啟動 Browser。fault matrix 中 DROP/DUPLICATE/REORDER/STALE_PROJECTION 為可執行離線變換，其餘為設計案例。Soak 的 CPU slope、failure/recovery loop、navigation oscillation、全鏈路延遲採集尚未實作。未證明的 missed-supply death 數量為 NOT_MEASURED，未填零。

Web polling 的入口盤點來自共享 checkout 當時的 `app.js` working tree，該檔有既有 dirty 變更。未修改或將該工作樹當成 release tuple，需部署版本再核對；此處只界定測试項目。

GAP-1 Dedicated fixture/restore：設計與guard有；Native admission未完成。
GAP-2 First authoritative decision-cycle：typed schema有；Native producer未完成。
GAP-3 Time/ordering：combat UTC/sequence存在；decision time、cross-layer causal binding缺。
GAP-4 Browser E2E：contract/projection oracle有；PLAYER閉環NOT_RUN。
GAP-5 Fault/restart/reconnect：離線negative cases；process/runtime faults NOT_RUN。
GAP-6 Player interrupt：fence/yield oracle；真實競態NOT_RUN。
GAP-7 Soak/drift：profiles/metrics/budgeted summary；wall-clock與G8L97長時checkpoint extension未驗收。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS；Life/Social可重用純adapter，不建第二runtime，不實作autonomy產品。
READY / DONE = source prototype可供review；完整PA產品閉環與PC cutover仍NO。本報告不把歷史、synthetic、Browser fixture或source PASS提升成live PASS。
