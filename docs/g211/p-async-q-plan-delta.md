# P-ASYNC-Q run3 PLAN-DELTA

日期：2026-10-20（台灣時間）。基準：分支 `feat/G8L-211-p-async-q` = `07c31dfab`（run2 WIP 檢查點 `dbaae23ba` + merge origin/main `4b041e27c`）。
來源：DESIGN-v3.2 §2.1／§2.5／§2.8／§3；roadmap DECISIONS（「W2 冪等重送的 SQL 邊界」「W2 fix10 首次受理 2 句」「W2 review10 的 M1／M3 裁定」「fix12 風險 2」「r6 M-A」「P-ASYNC-1 守門在 W2 抓到的 2 列」「轉接站目標原則」）；AUDIT.md F136／F040／F043／F110／F023／F101／F102／F080～F087／F036；run2 兩份獨立審查。
行號皆為 `07c31dfab` 的 `ops/ro-stack/dashboard.mjs`（除非另註）。

## 0. 一句話

這一輪做「共用受理地基」：所有指令的首次受理＝記憶體檢查＋1 次 SQL 呼叫（INSERT IGNORE＋ROW_COUNT），首包 view 在記憶體組，不再讀指令表、不讀 state 列、不讀 rollout；配點 handler 不等 Native。
需要 Native 新指令的串接（停＋傳送、停＋翅膀、停＋重置、刪角、設定）不在這一輪改，各歸 DESIGN-v3.2 的批次；**I-59 例外需要中控裁定（§3），本輪不自行改玩家可見行為。**

## 1. 上一輪 WIP 怎麼接 W2 終態契約

| WIP 項（run2） | W2 合併後的狀態 | 本輪做法 |
|---|---|---|
| QOC 尾段 `INSERT…; SELECT ROW_COUNT();`＋記憶體 view | main 已把 ROW_COUNT 併進 `buildAgentCommandInsertSql`（4216），但之後**一律** `commandResultPush.readAdmission`（4610，1 句 SELECT＝fix10 的「首次 2 句」） | 保留 W2 的「INSERT 前 register、失敗 unregister、只有寫入者 wake」。ROW_COUNT＝`1` → 用 W2 的 `buildCommandView` 在記憶體組 QUEUED view（與 readAdmission 回的欄位逐欄相同），**不讀**；`0` 或其他值 → 照 W2 走 1 句 readAdmission（DECISIONS「W2 冪等重送的 SQL 邊界」允許）。不自創第二套 view。 |
| `getOwnershipCommand` 的 includePayloadHash／收據合併讀 | W2 改成 `readOwnershipCommand`＋`commandResultPush.readAdmission`（hash 在同一句） | 丟棄 WIP 這段（merge 時已還原為 main）；重送驗 hash 用 W2 的。 |
| `STATE_REVISION`（鏡像 rev 當稽核 revision） | 未衝突部分已合入；QOC 開頭解析、但 INSERT 前的世代重驗在衝突段被 main 蓋掉 | 補回：INSERT 前（所有 await 之後）重驗 relay healthy＋同 epoch，否則 503 `agent_status_unavailable`。這類拒絕都在寫入前、依記憶體狀態 → 帶 `admission:'refused'`（command-admission-mark.mjs:7-11 的 ADMISSION_REFUSED 規則）。payload hash 在 HTTP 指令路由用 W2 的 request intent（不含 revision），所以 mirror 前進不會讓重送 409。 |
| 配點 `createServerAgentStatQueue` 不等 Native | 模組合併成功，但 dashboard 端接線取了 main 版（9182-9203），**沒傳 `STATE_REVISION` → 首次配點 422 stale_revision（盤點抓到的合併 bug）** | 接線改回只傳 `HttpError, baseStats, commandIdPattern, queueOwnershipCommand, STATE_REVISION`；`readConfirmedStatState`（P-STAT-0 的 CONFIRMED 後讀回）在 handler 不再等 CONFIRMED 後就沒有呼叫點 → 刪；值改由推送帶（§4）。 |
| run2 B1「配點未受理卻永候推送」 | W2 前端已有 `CommandTracking.commandAdmissionRefused`（只認 `admission:'refused'`）、`trackStatIntent` 15 s 期限 → 「結果確認中」並續聽 | 不在前端加錯誤碼白名單（違反 M3 裁定）。改為：伺服器在寫入前確定的拒絕一律帶 `admission:'refused'`（路由 503 已有；QOC 的 503／422 補齊），前端照 W2 收尾。run2 的 `test-qoc-stat-admission-rejection.mjs` 改成 W2 契約（body 帶 admission）＋真 W2 helper。 |
| run2 B2／M3～M5（遷移 fixture memGuard、cleanup／apply 無逾時、mariadb 讀預設 conf） | 未動 | §6：補 memGuard 到每個 DDL 前、spawnSync／查詢加逾時、`--no-defaults` 放第一個參數；safety 測試先 FAIL 後 PASS。真 3308 預演視時間，做不到寫「量測待補」。 |

W2 終態契約對照（本輪新路徑都要符合）：
- **admission:'refused'**：只在「主指令與任何前置副作用都還沒寫」時帶（記憶體拒絕、鏡像缺、世代變、rollout 拒絕）。寫入之後的錯誤不帶（item-action-admission 的 wrote 降級照舊）。
- **settled:'noop'**（停止沒東西可停）、**settled:'stopped_only'／'ended'／'closed'**（手動傳送）：這輪不改其產生點與前端處理（app.js `rejectAppCommand` 10698-10731、`settleNoopAppCommand` 10690）。
- **結果未定收尾**：202 一律帶 command view（QUEUED），前端用既有 `followResult` 期限（配點 15 s）→「結果確認中」、續聽；沒回應或無欄位 5xx → 結果未定（W2 既有）。不加自動重送、不 GET 整包。

## 2. 各路由 INSERT 前的世界讀取（列表）

a＝`readCharacterControllerStatus`（2759，Promise.all：state 1＋rollout 0～2＋live 1＋farm stats 1 或 5）＝3～9 句，暖快取常見 7。R＝QOC 內 rollout gate（0～2，P-ASYNC-Q 後暖快取 0）。「QOC」＝指令受理本身（main：INSERT 呼叫 1＋readAdmission 1）。句數為 SQL 句（INSERT 呼叫內 2 句當 1 次呼叫，另列）。

| 路由 | 動作 | 現在（INSERT 前＋QOC） | 本輪後 | 改法／歸屬 |
|---|---|---|---|---|
| POST /api/item-action | use_item（非 602） | 0＋R＋2 | **1 呼叫，0 讀** | QOC 記憶體 view；revision 用鏡像（已是） |
| 同上 | equip／unequip | `readAgentStateRow` 1（7738）＋2 | **1 呼叫，0 讀** | 刪 7738 讀（只做 null 檢查，revision 已用鏡像）；鏡像缺 → 503 refused |
| 同上 | card_insert | 1（7626）＋2 | **1 呼叫，0 讀** | 同上 |
| 同上 | use_item 602 | a（＋停掛機路徑 2a′＋等 ≤12 s） | 不變（列 P-ASYNC-4） | 需 N-STOPFIRST-b `use_item{stopFarm:true}`（Native 未做） |
| POST /api/status-point | allocate_stat_point | main：鎖＋pending 讀＋state 讀＋等 ≤12 s＋CONFIRMED 後讀回；合併後 422（bug） | **1 呼叫，0 讀，不等** | 修接線；不鎖、不讀、不等；值由推送（§4） |
| POST /api/skill-point | allocate_skill_point | 0＋2 | **1 呼叫，0 讀** | QOC 記憶體 view |
| POST /api/npc-dialog | talk／dialog_* | a（12345，只為檢查 controller）＋R＋2 | **1 呼叫，0 讀** | controller 改鏡像（同配點路由的 `commandControllerStatus`） |
| POST /api/job-change | dialog_*／start_navigation | a（7943）＋state 1（7988）＋R＋2 | **1 呼叫，0 讀** | controller 改鏡像；revision 用 STATE_REVISION |
| ownership 端點 | service_job_change、auction／mail_claim | R＋2 | **1 呼叫，0 讀** | QOC 記憶體 view |
| POST /api/social | 聊天、表情 | 0＋2 | **1 呼叫，0 讀** | QOC 記憶體 view |
| ownership 端點 | service_storage_deposit／withdraw（卡普拉） | 預讀 hash 1（4579）＋快照 9（3077、2092、2149、model×5、storage）＋R＋2 | 首次：**快照讀待 Native 查證（§2.1）＋1 呼叫**；hash 預讀只在標記重送時 | hash 預讀改「只在 x-command-resend」（首次 UUID 不可能撞）；快照驗證能否交 Native 見 §2.1 |
| 同上／/api/gacha | service_gacha_draw／redeem | hash 1＋gacha model 8＋2 | 同上 | 同上 |
| ownership 端點 | service_shop_buy／sell（商人） | 快照 9＋R＋2 | 同上（§2.1） | 同上 |
| 同上 | service_refine_item／card_synthesis | 快照 7～9＋R＋2 | 同上（§2.1） | 同上 |
| 同上 | service_enter | hash 1＋ownership 1＋pending 1＋冷卻 1＋R＋2 | §2.1 | 帳號級「一次一筆、冷卻」若 Native 已是權威 → 改由 Native REJECTED；否則保留（記為 W 待決） |
| POST /api/automation | stop | 2a′＋（未定 start 時等 ≤12 s）＋QOC＋INSERT 後讀 a′＋1 | 只受益 QOC（-1 讀） | **P-ASYNC-2**（N-STOPFIRST-a 已合併，可另派；本 PR 不擴範圍） |
| 同上 | start（本圖／他圖） | a′＋R（他圖＋傳送鏈） | 只受益 QOC | P-ASYNC-5（N-ARRIVE、N-JOURNEY-SUPPLY） |
| POST /api/world-map-teleport | town（待機／掛機） | 3a＋9＋R（≈30 句）；掛機中再等 ≤12 s＋ALR ≤3 s×2 | 只受益 QOC；I-59 見 §3 | P-ASYNC-4（N-STOPFIRST-b） |
| POST /api/grind-target | farm | 3a＋9～12＋R | 只受益 QOC | P-ASYNC-5 |
| PUT /api/config、POST /api/supply-cycle | configure_supply_policy | 2a～3a＋3＋R＋等 ≤12 s | 只受益 QOC | P-ASYNC-3（N-POLICY） |
| POST /api/character-reset | reset_* | a＋3＋鎖＋等 ≤12 s×3 | 只受益 QOC | P-ASYNC-4（N-STOPFIRST-b） |
| POST /api/characters/release | stop＋Web 交易 | a＋5＋等 ≤12 s | 不變 | P-ASYNC-R（N-RELEASE） |
| POST /api/saved-town、start_navigation | set_saved_town 等 | a＋R＋2 | controller 改鏡像 → **1 呼叫** | 同 npc-dialog |

### 2.1 服務類快照驗證（卡普拉／商人／精煉／合成／轉蛋／入場）
這些在 INSERT 前讀 DB 快照、比整包 revision（違反鐵律 3／5、轉接站原則 1／2）。能不能拿掉取決於 Native 是否自己以「該格」驗證並回帶原因的 REJECTED（查證中：Native main `persistent_agent.cpp`）。規則：
- Native 已以該格驗證、且拒絕碼都有白話 → 拿掉 Web 快照驗證，首次受理 1 呼叫；被拒走推送（原因不得比 main 退步，DECISIONS r3）。
- Native 沒驗證或驗證不同 → 保留 Web 讀取，不在本輪改，列給中控（要 Native 先補，或接受現況）。
- 結論與證據寫回本表（實作前更新本檔）。

## 3. I-59 手動傳送「先停再傳送」→ 推送驅動續傳：**需中控裁定（STATUS=BLOCKED 這一項）**

現況（盤點）：`queueManualRainbowIntentPrepared`（3403-3642）在 handler 內：讀 3a＋9 句、圍欄、等 start 生效（3518，≤12 s）、送 stop 後 `settleStop` 等 CONFIRMED（3444，≤12 s）、`awaitLiveRevision` ×2（3528 P-ASYNC-5 列；**3542＝I-59 列**），再讀世界判斷能否傳送，不行就回 `settled:'stopped_only'`。
- Web 沒有任何「推送到了再續做」的機制（`pendingRelocations` 只剩下一次按鍵時讀一次，3813-3822；啟動不對帳 12600）。
- Native 沒有「停＋傳送」單一指令：`world_map_teleport` 不收 `stopFarm`；N-STOPFIRST-b 無 PR（Native PR 清單 #50～#89）。
- 只拿掉 3542 的等待：r5 ① 的情況（停補給後 state 前進、live 落後）會變成 `stopped_only`（「已停止目前的行動，傳送尚未送出，請再按一次傳送。」）＝玩家可見退步（r5／r6 正是為此修的）。

選項（給中控）：
1. **（建議）Native N-STOPFIRST-b**：`world_map_teleport{kind:'town', stopFarm:true}` 單一指令（DESIGN-v3.2 §2.4 已設計），Web 受理 1 句即 202，I-59 與 town 其他等待列一起在 P-ASYNC-4 拿掉。I-59 到期日 2026-11-15 要改歸 P-ASYNC-4（守門 allowlist 只能減，改列需中控）。
2. Web 端推送續傳（stop CONFIRMED 推送到時由 Web 送 teleport）：在途續傳名單綁 process（違反鐵律 11）、轉接站變厚（違反★原則 2）→ 不建議。
3. 瀏覽器端續傳（收到 stopped_only 後，等 state 推送顯示待機再自動送一次傳送）：轉接站仍薄，但屬「自動送出」新行為、要新白話與期限 → 玩法／UX 變更，需中控＋使用者同意。
4. 只拿掉等待、接受較多 stopped_only：玩家可見退步，不建議。

本輪：不改 I-59 路徑；守門 I-59 列保留。

## 4. 配點（F040）

伺服器（本輪）：
- 路由：controller 讀鏡像（已在 WIP）；`queueServerAgentStatPoint` 只做格式檢查＋QOC（1 呼叫）→ 202 `{commandId, stat, outcome:'PENDING', accepted:true, command}`；不鎖（`withStatCommandLock` 只剩重置用，歸 P-ASYNC-4）、不讀 pending、不讀 state、不等 Native、不讀回。
- 結果帶值：`allocate_stat_point` 加入推送收據白名單（`STATIC_RECEIPT_ACTIONS`），CONFIRMED frame 帶 N-STAT 收據 `{stat,value,points,applied}`（≤256 B，P-STAT-0 parser 驗形狀）；連帶 HP/SP 等走同輪 delta（Native #62）。
- 順序：同角色多筆配點的先後由 Native 照 `command_seq`（N-STOPFIRST-a #82 已合；欄位要 018 遷移）＋N-STAT 領域鍵；Web 不排隊、不鎖。

前端（本輪，最小）：
- 寫入前拒絕（含 429 `PLAYER_COMMAND_RATE_LIMITED`、503 鏡像缺）一律停止長按連發（`stopStatHold`），不再只認點數不足兩碼（盤點：app.js:10986）。
- 期限：沿用 W2 `trackStatIntent` 15 s → 「結果確認中」並續聽；UNKNOWN_CLOSED 既有。
- **連點合併成一筆帶數量的指令**：需 Native `allocate_stat_point` 支援數量（查證中）；若不支援 → 屬 P-STAT 全套（DECISIONS：全套 P-STAT 在 N-ITEM／P-ITEMRESULT 之後），本輪不做，寫入 REPORT。

## 5. 與 #276（P-ASYNC-1 守門，OPEN，未合併）的關係

- 守門與 allowlist 只在 #276 分支（`feat/G8L-211-p-async-1` 29201d1b5）；allowlist 只能減，列被拿掉的等待會變 STALE（必須同 PR 刪列）。
- 本 PR 拿掉的等待點：`stat-command-queue.mjs` 兩個 `waitForResetCommand`（P-STAT 列 ×2）、`queueServerAgentStatPoint::pass:createServerAgentStatQueue#0`（P-STAT）、`/api/status-point` 路由的 `queueServerAgentStatPoint` 列（P-STAT）。I-59 列不動（§3）。
- 驗證方式：把 #276 的守門腳本＋allowlist 複製到暫存目錄，對本分支離線跑一次，證明上述 4 列變 STALE（＝可在合併時刪）、沒有新的未登記等待。
- 合併順序：誰後合誰刪 STALE 列並重產 manifest。本 PR 內文寫明。

## 6. 遷移 018（command_seq＋兩個 state 欄）

- 保留 run2 的 018／rollback／apply 工具；修 run2 審查 B2、M1～M3（memGuard 每個 DDL 前、spawnSync 與 mysql2 查詢逾時、cleanup 各步獨立 try、`--no-defaults`）。fixture 的 accept SQL 改抓 main 的 `buildAgentCommandInsertSql`（WIP 的 buildAgentCommandAcceptSql 已不存在）。
- 先跑 safety 測試看 FAIL，再修。真 3308 隔離預演（test_* schema、is_test）若時間不夠 → 「量測待補」，不寫數字。

## 7. 不在本輪（寫進 REPORT／PR 內文）

- 全域寫入佇列 `databaseQueue`（1258-1259）：INSERT 仍與全站寫入串行 → #269 P-WRITEQ-2。
- 指名喚醒：Native 只認 `PA_WAKE_V1`（`persistent_agent_wake.hpp`，無 cid）；Native 撿指令走 QUEUED 索引（N5-A #69），不掃全部角色。帶 cid 的 wake 要 Native 先支援 → 另案。
- 推送收尾者依 W2：在途名單綁 process、`register` 被上限拒時無推送收尾（AUDIT X08）→ N3。
- P-ASYNC-2／3／4／5／R 各批（§2 表「歸屬」欄）。

## 8. 測試（每項先 FAIL 後 PASS＋變異）

| 測試 | 驗什麼 | 改前 |
|---|---|---|
| `test-qoc-single-statement.mjs`（已改成 W2 結構，commit 27d0cb2ad） | Q1～Q9、A1～A5、R1～R6、M1 | 8 FAIL（run3/qoc-before.txt） |
| `test-qoc-acceptance-boundary.mjs`、`test-qoc-memory-admission.mjs` | 改成驗 main 的 insert builder＋記憶體 view，不再引用已刪的 buildAgentCommandAcceptSql | 待補 |
| `test-qoc-stat-admission-rejection.mjs` | W2 契約：admission:'refused' 收尾、429 停連發 | 待補 |
| 新 `test-qoc-route-world-reads.mjs` | npc-dialog／job-change／saved-town 不呼叫 `readCharacterControllerStatus`；卡普拉／轉蛋首次不預讀 hash | 待補 |
| notify 套件 17 個既有 FAIL（run3/notify-after-merge-fails.txt） | 逐一判斷：產品 bug（修）或舊契約斷言（照新契約改寫，REPORT 逐條列理由，不放寬） | 17 FAIL |
| 變異 | 記憶體 view 改回 readAdmission、拿掉世代重驗、拿掉 admission 標記、stat 接線少 STATE_REVISION、前端只認兩碼停連發 | — |

## 9. N=1000 估算（INFERENCE，實作後以測試計數更新）

假設每人每秒 1 筆指令（壓力上限；1000 筆/s）：main 首次受理 2 句（INSERT 呼叫＋readAdmission）＋各路由前置讀；本輪後道具／配點／技能／對話／聊天等 = **1000 次 SQL 呼叫/s（每次 INSERT＋ROW_COUNT 2 句）＝2000 句/s，指令表／state 表讀 0**；重送比例 d → 另 1000d 句/s。服務類視 §2.1 結論。

## 補記（實作中查證，2026-10-20）

### Native 各指令的 revision 與驗證（ghost-island-rathena main `persistent_agent.cpp`／`persistent_agent_state.cpp`，gh api 下載唯讀）
- **比整包 revision（CAS，不符 → stale_revision）**：use_item、equip／unequip、card_insert、talk_to_npc／dialog_*、service_enter、卡普拉、商人、精煉、合成、轉職、轉蛋（記憶體比對）、拍賣、start_farm、非 hub 的 world_map_teleport、configure_supply_policy。
- **不比 revision**：allocate_stat_point、allocate_skill_point、reset_*（領域鍵 begin）、stop_farm／stop／cancel_task、g8l_hub town 傳送。
- **鏡像 `f.rev` 就是 Native `runtime.record.revision`**（`persistent_agent_notify_glue.inc:60`，PHASE 欄；指令確認時 `notify_confirmed_impl` 標 PHASE 推送）。所以「revision 用鏡像」與 Native CAS 比的是同一個值；風險是 Native 在非指令路徑改了 revision 卻沒推 PHASE → 鏡像落後 → CAS 類指令 stale_revision（推送帶白話原因、玩家再按）。runtime 實測待補。
- **602 例外**：602 先停止、確認後立刻續用，停止剛改了 revision，鏡像可能還沒追上 → 圍欄內續用照舊讀 state 列（a1caf6d28）；P-ASYNC-4 以 use_item{stopFarm:true} 取代。
- **服務類 Native 自己逐格驗證**：卡普拉（owner、inventory／storage generation、slot、itemIdentity，STALE_*／*_IDENTITY_MISMATCH）、商人賣／精煉／合成（generation＋slot＋itemId）、商人買（allowlist＋NPC 現價）。Web 的快照驗證可以拿掉，但被拒會從「立即 409 refused＋白話」變成「202 後推送 REJECTED＋原因碼」，原因碼需白話對照（r3／r4 裁定），故列「待中控決定」，本輪不動。
- **沒有任何指令支援 `stopFarm`**：world_map_teleport 拒未知欄位（invalid_payload），use_item 忽略未知欄位。I-59 的單一指令解（N-STOPFIRST-b）需 Native 新工作。

### 實作偏離 PLAN 的地方
- PLAN §2 表「use_item 1 呼叫 0 讀」：602 圍欄內續用例外保留 1 讀（見上）。
- PLAN §2 表 saved-town／start_navigation「改鏡像」：未做（saved-town 需要 mode＋所在地圖，鏡像要擴欄；頻率極低），維持 a＋R，列入後續。
- 鏡像缺／世代變的 503 用既有中文句「系統狀態暫時無法讀取，已停止操作以保護角色」＋refused（r4：refused 必須有白話），不新增原因碼。
