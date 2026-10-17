# G8L-211 指令結果推送合約（N3＋W2＋服務入口就緒判定）設計 v0.3

**白話摘要（10 行）**
1. v0.3 處理第二輪審查的 14 項（MAJOR 5／MINOR 9）：12 項照審查改，2 項部分接受並附證據（MAJOR-C、MINOR-4）。處理表在文件末（§15）。
2. 最重要的 MAJOR-D：「結果未定」現在每一筆都有人收尾，而且不靠輪詢。gacha 抽獎與世界地圖傳送由 Native 自己收尾；開機時收一次；其餘在管理員按「恢復」那一刻，同一個交易內標成「已結案」。物品和金錢都不動（§3.6）。
3. 三個會永久鎖住的地方都解開了：帳號的服務入口、角色的服務入口、管理員恢復。原因有三：「前往服務」本身只是移動，以後不會再停在「結果未定」；隔離中的角色不再擋同帳號的其他角色；管理員恢復時會先結案，再檢查（§3.6.3）。
4. MAJOR-B：網頁串流塞車時被丟掉的結果，等塞車排空、送全量時一併帶一個 `cr:1` 記號，網頁看到記號就對「還在等的指令」各讀一次。沒有計時器；沒有在等的指令就 0 次讀取（§9 C8）。
5. MAJOR-A：卡普拉畫面改成只看共用的結果分類函式。「存檔中」這種暫時狀態不讀倉庫，也不會再停在「正在核對」。每筆交易讀一次倉庫、0 次讀指令（§8.3）。
6. MAJOR-E：對前端的保證改寫成跟 Native 現況一致。REJECTED 的意思是「Native 之後不會再為這個指令做任何事」，不再保證「什麼都沒發生」。已經發生的移動、存檔點、傳送費、補給子步驟，以畫面上推送的資料為準。不一致的 7 條路徑逐條列出：5 條放寬保證，2 條改 Native（§3.7）。
7. 產品前提核對過：玩家標題列確實只會出現 掛機中／補給中／待機中（`app.js:6425-6449`）。「停掛機 → 回世界樹 → 待機中 → 服務」每一步推什麼、讀什麼，列在 §6.4。另外發現 1 處把「隔離」字樣給玩家看（`app.js:9675`），列入修改。
8. 成本（§10）：卡普拉每筆少 1 次讀指令，「存檔中」不再多讀倉庫；W2 讀收據時先在 DB 端拿掉大陣列。新增的讀取只有塞車排空後那一次，而且要真的丟過結果才會發生。
9. PR（§12）：N3a-Q 部署排在 W2 之後，跟最小版 G13（管理員結案）、切 V2 共用同一次 map＋char 重啟。G3 改 char-server，延到 TP 分支合併後另開。新增一個小 Web PR「WL」，負責解開帳號鎖與管理員恢復的前置檢查。
10. 使用者決定：「維護中」不用顯示（使用者 2026-10-17 已決定）。目前沒有其他需要使用者決定的事。要補發或扣回物品、金錢時，仍然先問使用者（§13）。

作者：Claude CLI claude-opus-5-5 high｜派工：桌面 Claude 中控｜撰寫：2026-10-17 14:00（台灣時間）｜只做設計：沒有改產品檔；沒有任何 git 寫入（只用了 `git show`、`git grep`、`git diff --stat`、`git rev-parse`）；沒有用 gh、curl；沒有碰正式機或 DB；沒開瀏覽器；沒有終止程序；沒有 Linear／CONTROL_LOG 動作。v0.2 原文另存為 `CMD_RESULT_CONTRACT-v0.2.md`；v0.1 原文為 `CMD_RESULT_CONTRACT-v0.1.md`。
標記：**FACT**（附檔案:行）／**INFERENCE**／**UNKNOWN**

---

## 0. 讀碼依據

| 來源 | 實際讀法 | 可信度 |
|---|---|---|
| Native origin/main `b608719948760f6024533272f50bcfa27f7551b4`（#63 agent_mode 推送已合併） | 照審查 §0 的作法：在 `C:/Users/Administrator/source/ghost-island-rathena` 執行不帶 `-C` 的 `git show origin/main:<檔>`，輸出到 scratchpad。讀了 `persistent_agent.cpp`、`_state.cpp`、`_afk_state.inc`、`_afk_restore.inc`、`_gacha_draw.inc`、`_job_change.inc`、`_authority_read.inc`（216 行附近）、`char/char.cpp`、`common/pa_result_wake.hpp`。沒有 checkout，也沒有改 repo。 | FACT |
| 本機 Native 分支 `codex/g8l108-direct-job-native`（未合併） | `git diff --stat origin/main...HEAD`：`char/char.cpp` +240、`persistent_agent.cpp` +466/−150、`persistent_agent_state.cpp` +70。 | FACT（只看統計，內容沒讀） |
| Web main 唯讀工作樹 `E:/codex-task-data/main-ro/wt`，HEAD `6a66b61d200ada7abab0f31bc91a1c008b25cbf3`（已含 #216、W1） | 直接讀檔，沒有寫入。HEAD 從該工作樹的 gitdir `HEAD` 檔確認。 | FACT |
| 連線准入設計 `E:/codex-task-data/g211-conn-admission-design-20261017/DESIGN.md`（v3） | 讀 §5 PR 順序，用來對齊檔案衝突。 | FACT（文件內容） |

行號規則：Native 省略前綴 `src/map/`（char-server 寫 `char/`）。Web 省略前綴 `ops/ro-stack/`，並以 6a66b61d 為準（v0.2 用的是 8f483de0，有些行號已經變動，本版重新核對過）。

---

## 1. 狀態語意（v0.2 §1 修正：MAJOR-A、MAJOR-D、MAJOR-E、MINOR-7）

### 1.1 五種「結果分類」

前端與 W2 只用下表判斷。Native 新增寫入 `CANCELLED` 這個值，只在管理員恢復時寫（§3.6）。FACT：`command_status` 是 `varchar(16)`（`sql/001-persistent-agent.sql:33`），不需要改 schema。

| 結果分類 | DB 條件 | 是否終態 | 前端行為 |
|---|---|---|---|
| `CONFIRMED` | status=CONFIRMED | 是 | 顯示成功 |
| `REJECTED` | status=REJECTED；或 status=CANCELLED／FAILED，且 reason **不屬於** UNCERTAIN 集合 | 是 | 顯示失敗原因。**保證只有一條：Native 之後不會再為這個指令產生任何效果。** 不保證「什麼都沒發生」：登記在 `reject-sites.json` 的 R1 路徑（§3.2）可能已經有移動、存檔點、傳送費或補給子步驟。所以 consumer **不得因為 REJECTED 就略過推送欄位**；原本在結果出來後要讀一次的畫面（例如卡普拉），照樣讀那一次 |
| `PENDING` | status=QUEUED；或 ACCEPTED 且 reason 屬於 PROGRESS 集合（含 NULL） | 否 | 繼續等待，不讀任何資料 |
| `UNCERTAIN` | ACCEPTED 且 reason 屬於 UNCERTAIN 集合 | 否 | 停止轉圈，顯示「結果未定，勿重送」。**繼續聽推送**；之後如果收到終態，就改成顯示終態。FACT：每一筆 UNCERTAIN 都伴隨隔離（§1.3 末） |
| `UNKNOWN_CLOSED`（新） | status=CANCELLED，且 reason 屬於 UNCERTAIN 集合 | 是 | 顯示「結果未定（已結案），請以目前的背包、倉庫與金錢為準」。只有管理員恢復會寫這個狀態（§3.6.2） |
| （未登記的原因代碼） | ACCEPTED 且 reason 不在表內 | 否 | 當作 PENDING，並送一筆 telemetry `COMMAND_REASON_UNREGISTERED`。§11 的靜態檢查會讓 CI 失敗 |

**規則 A1（MAJOR-A）**：收據 JSON 裡自己帶的 `outcome`、`status`、`reason` **不得用來判斷結果分類**。結果分類只能用 `commandOutcome(command)`，它只看 DB 的 `command_status`＋`reason_code`。
- 理由（FACT）：Native 在「存檔中」寫進收據的 `outcome` 就是 `"UNCERTAIN"`，像 `persistent_agent.cpp:6260` `receipt("UNCERTAIN","STORAGE_EXECUTING")`、`6292` `receipt("UNCERTAIN","STORAGE_SAVE_PENDING")`，gacha 的意圖也一樣（`gacha_draw.inc:176-177`）。但這兩個 reason 都屬於 PROGRESS。
- 收據裡的欄位仍然可以當成「遊戲結果資料」使用，例如精煉的 `SUCCESS`／`BREAK`（`refine-frozen-ui.mjs:111-115`），那不是指令分類。

UNCERTAIN 為什麼不算終態（沿用 v0.2）：FACT。`gacha_draw.inc:120-146` 逾時後先隔離，但 pending 仍然留在記憶體，之後讀到 char-server 的結果，或 abort CAS 成功，就會寫成終態。

### 1.2 Native 寫進 ACCEPTED 列的全部 reason（b6087199）

**PROGRESS**：NULL、`GACHA_EXECUTING`、`STORAGE_EXECUTING`、`STORAGE_SAVE_PENDING`、`AUCTION_SAVE_PENDING`。寫入點跟 v0.2 §1.2 相同（第二輪已逐條核對無誤）。

**UNCERTAIN**：跟 v0.2 §1.2 相同（`SERVICE_ENTRY_RESULT_UNKNOWN`、`MERCHANT_/REFINE_/CARD_SYNTHESIS_/STORAGE_RESULT_UNKNOWN`、`STORAGE_ACCOUNT_CONFLICT`、`JOB_CHANGE_RESULT_UNKNOWN`、`GACHA_RESULT_UNKNOWN`、7 個 `AUCTION_*`），另外新增：
- `AGENT_QUARANTINED_RESULT_UNKNOWN`（Q1，隔離時有價值移動的指令）
- `RUNTIME_RESTARTED_RESULT_UNKNOWN`（Q3，開機時有價值移動的指令）

**v0.3 新增的 REJECT 代碼（都屬於 R1「可能已移動」，§3.2）**：
- `AGENT_QUARANTINED_INTERRUPTED`（Q1，隔離時只會移動的指令）
- `RUNTIME_RESTARTED_INTERRUPTED`（Q3，開機時只會移動的指令）
- `SERVICE_ENTRY_INTERRUPTED`（Q2，前往服務已傳送後被中斷）
- `SERVICE_ENTRY_CONFIRM_FAILED`（Q2，前往服務已到 NPC 旁，但寫 DB 失敗）

長度都在 `varchar(64)` 以內，最長的是 32 字元。

補充事實：gacha 抽獎逾時隔離時，**沒有**改 reason，DB 仍然是 PROGRESS 的 `GACHA_EXECUTING`（`gacha_draw.inc:141-145` 只呼叫 `quarantine`）。所以 Q1 一定要涵蓋 PROGRESS 列，這筆才會被看成 UNCERTAIN。

改 reason 是否安全（沿用 v0.2，第二輪已核對）：Native 所有「把 ACCEPTED 收尾」的 SQL 都不看 `reason_code`。teleport（`char/char.cpp:503-506`）和 gacha abort（`state.cpp:1352`）要求 `result_json` 不變，所以 §3 所有收尾都**只改 status／reason，絕對不碰 `result_json`**。

### 1.3 真正「結果未知」的 8 類原因

U1–U8 跟 v0.2 §1.3 相同。v0.3 補兩點：
- **UNCERTAIN 一定伴隨隔離**（FACT，逐一核對呼叫點）：`8445→8446`、`8462/8464→8465`、`14920→14922`、`15333→15336`（`auction_uncertain` 內）、`15347→15348`、`15589→15591`、`15631…15693` 每一處都接著 `quarantine`、`15731/15733→15735`、`15752→15757`、`13443→13447`（`gacha_redeem_uncertain` 內，有 runtime 時）、`job_change.inc:37→38、55→56、65→66`。唯一的例外是 PROGRESS 的寫入（6266、6303、15459）。這件事決定了 §3.6 的收斂設計：UNCERTAIN 的角色本來就需要恢復，所以把結案放進恢復流程，不另外新增一個等待者。
- **只有移動的指令不算「結果未知」**：`service_enter` 只有傳送與走路，沒有費用、沒有物品（FACT：`tick_service_entry`，`persistent_agent.cpp:14846-14929`，只呼叫 `pc_setpos` 與走路，沒有扣錢）。Native 對它永遠知道「角色在哪」，而位置會推送給網頁。所以它中途被打斷時寫 REJECTED（R1），不寫 UNCERTAIN。

### 1.4 送出規則（W2 與 N3 共用）

沿用 v0.2：每個 commandId 的 `(status, reasonCode)` 每變一次就推一次；推出終態後不再推；QUEUED→ACCEPTED(NULL) 不推。三層都用 `(commandId, status, reasonCode)` 去重。傳輸是 at-most-once，遺失時靠 C8（§9）或玩家按「查看結果」補回。

**新增 bus 等級規則（MINOR-7）**：`PENDING(0) < UNCERTAIN(1) < 終態(2)`（終態包含 CONFIRMED、REJECTED、UNKNOWN_CLOSED）。`deliver` 時如果新來的等級比 `seen` 裡的低，就忽略；等級相同時，後到的蓋掉前面的。
- 理由（FACT）：Native 的狀態只會往這個方向走。PROGRESS→UNCERTAIN（Q1、Q3、各 `*_uncertain`）；UNCERTAIN→終態（gacha、TP、管理員結案）。沒有任何寫入點會把 UNCERTAIN 改回 PROGRESS（§1.2 的 PROGRESS 寫入點都發生在 UNCERTAIN 之前）。
- 等級相同時（例如 `STORAGE_EXECUTING` 被晚到的 GET 回成 `STORAGE_EXECUTING`，蓋掉 `STORAGE_SAVE_PENDING`），兩者都是 PENDING，畫面一樣，不影響結果。

### 1.5 共用判斷函式與原因代碼表

- `tools/pa-command-contract/reason-codes.json`（兩個 repo 各放一份，用 hash 比對）。格式：`{code: {kind: "PROGRESS"|"UNCERTAIN"|"REJECT"|"CONFIRM_DETAIL", effect?: "NONE"|"MOVE"|"PARTIAL_KNOWN", sources:[檔:行]}}`。`effect` 只有 REJECT 才填（§3.2）。產生方式沿用 v0.2（由腳本從 Native 原始碼抽出）。
- Web `dashboard/command-outcome.mjs`：`commandOutcome(command)` 回傳 §1.1 的 5 類；`isSettled`（不是 PENDING）；`outcomeRank`（§1.4）。
- **要改用它的 consumer（W2-B，v0.3 補齊）**：

| consumer | 現在怎麼判斷（FACT） | 改法 |
|---|---|---|
| `dashboard/kafra-ui.mjs:78-93` | `receipt?.outcome === 'UNCERTAIN'` 就停在「正在核對」 | §8.3 |
| `dashboard/auction-client.mjs:80-89`＋`auction-contract.mjs:73-74` | `auctionCompletion` 看 `receipt.outcome`，再對 `AUCTION_SAVE_PENDING` 開特例 | 先用 `commandOutcome`：PENDING 就等待；不是 PENDING 才呼叫 `auctionCompletion`，拿掉 89 行的特例 |
| `card-synthesis-session.mjs:79`、`refine-session.mjs:83`、`world-tree/core.mjs:203` | 各自比對 reason 字串或 `/_RESULT_UNKNOWN$/` | 改用 `commandOutcome` |
| `job-change-session.mjs:43、51`、`world-tree/ui.mjs:79-83`（第二輪 MINOR-3 補） | 讀 `command.receipt` | 同上，並用自己的 parser 驗證原始收據 |
| `service-entry-session.mjs:131`、`world-tree-return.mjs:84` | `['REJECTED','FAILED','CANCELLED']` 都算失敗 | 改用 `commandOutcome`；`UNKNOWN_CLOSED` 顯示「已結案」文字 |

- §11 靜態檢查：consumer 程式裡凡是出現 `receipt?.outcome`／`receipt.status` 等用法，都必須列在白名單裡，並註明「這是遊戲結果資料，不是指令分類」。現在已知的合法用法有 `refine-frozen-ui.mjs:111-115`。`app.js:2394` 要由 W2-B 確認屬於哪一種（UNKNOWN）。
- frame 不帶 `outcome` 欄位；轉接層只轉送不翻譯（沿用 v0.2）。

---

## 2. `t:"command"` frame 格式

### 2.1 一行格式

跟 v0.2 §2.1 相同（`v`、`t`、`cid`、`aid`、`epoch`、`ts`、`mt`、`command{commandId,charId,action,status,reasonCode,expectedRevision,resultingRevision,confirmedAt,receipt,rx}`、`rt`、`lost`）。v0.3 的修改：

| 欄位 | v0.3 規則 |
|---|---|
| `command.receipt` | **只有「現在 GET 就會回收據」的 action 才帶**（MINOR-3）。白名單＝`getOwnershipCommand` 現在會讀 `result_json` 的那些 action（FACT，`dashboard.mjs:3816-3850`）：`service_job_change`、`service_shop_buy`、`service_shop_sell`、`service_refine_item`、`service_card_synthesis`、world tree 的 action（`worldTree.ownsAction`）、`service_enter`、Kafra 兩種、gacha 兩種、拍賣各 action。其他 action 一律帶 `receipt:null`。**`world_map_teleport` 一律 null**：它的 `result_json` 是 char-server 的 TP fence marker，帶 `activeSession`、`highwater`、`receipt.session`（`char/char.cpp:477-498`），不能給瀏覽器 |
| `command.rx` | 只對 Kafra 兩種 action 出現（沿用 v0.2 §8）。W2 在 SQL 端用 `JSON_REMOVE` 先拿掉（§7.3） |
| full frame 的 `cr`（新，MAJOR-B） | broker 在塞車期間丟掉過這個 viewer 的 `command`／`service` frame 時，排空後送出的那一個 full 帶 `cr:1`。前端用它觸發 C8（§9） |

### 2.2 HTTP 回應也用同一個格式

- W2-A 新增 `buildCommandView(row, rawResultJson)`。**只有回給瀏覽器的路徑**才改用它：`POST …/ownership/commands`（`dashboard.mjs:3779`、`4212`、`4228`）、`GET …/ownership/commands/:id`（`dashboard.mjs:10836-10846`）、reset 的 GET（`dashboard.mjs:11998-12008`），以及推送。
- **伺服器內部的呼叫者照舊**（MINOR-3）。它們繼續用現在 `getOwnershipCommand` 的解析版回傳值，W2-A 把它改名成 `readOwnershipCommand`，行為不變：`dashboard.mjs:2989`（farm switch 恢復）、`3131`、`3205`、`3290`（手動傳送）、`8917`＋`8903`（reset 與 `waitForCommandResult`）、`9735`（管理測試路由），以及拍賣的 `closeReadback`（`3848-3849`）。
- W2-B 的 consumer 表用 `grep '\.receipt'` 產生（FACT：目前有 19 個檔命中，見 §12 W2-B 檔案欄），每一個都要列出處理方式。
- 安全性：白名單以外的 action 一律帶 `receipt:null`。所以玩家看到的欄位不會比現在多；唯一多出來的是 REJECTED／UNCERTAIN 時的收據內容，那也是玩家自己的資料，而且 GET 現在就會回。

### 2.3 大小上限、2.4 轉接層與來源切換

沿用 v0.2 §2.3、§2.4：整行 ≤4096、收據 ≤3584、超過時 `rt:1`；R1 relay 規則；`commandSource: web|both|native`。

---

## 3. 卡在 ACCEPTED 與「結果未定」的收斂（BLOCKER-2 延續；MAJOR-C／D／E、MINOR-1／2／4／5）

### 3.1 現況（FACT）

- `quarantine()`（`persistent_agent.cpp:8110-8143`）只收尾 claim（`8116`）和 recovery（`8128-8137`）兩種指令。
- **三個會永久鎖住的地方**：

| # | 鎖 | 位置 | 條件 |
|---|---|---|---|
| L1 | Web 帳號服務入口 | `dashboard.mjs:3786-3790` | 同帳號**任何角色**有一筆 `service_enter` 不是 CONFIRMED／REJECTED／CANCELLED，就回 `SERVICE_ENTRY_BUSY`，沒有過期時間 |
| L2 | Native 角色服務入口 | `state.cpp:2221-2241` | 該角色**全部歷史**的 service_enter 裡，只要有一筆 ACCEPTED，就回 `SERVICE_ENTRY_ACTIVITY_BUSY` |
| L3 | 管理員恢復 | Web `admin-quarantine-recovery.mjs:62-64、116-117`；Native `state.cpp:1567-1568` | 該角色有任何 ACCEPTED 指令，就拒絕恢復 |

- 會自己變成終態的 UNCERTAIN，只有 gacha（`gacha_draw.inc:106-147`）和 TP（`char/char.cpp:502-508`）兩種。其他會一直停在 ACCEPTED，所以三個鎖都不會自己解開（第二輪 MAJOR-D）。
- 開機時，claim 的 id 沒有被帶進 runtime：`request_load(record)`（`persistent_agent.cpp:17577-17578`）的 `claim_command_id` 是空的（`8565-8569`）。如果 `complete_claim`（`state.cpp:1413-1434`，會把 `last_command_id` 設成 claim id）之後、`attach` 確認（`8330-8348`）之前 map 當機，這筆 claim 就永遠停在 ACCEPTED。

### 3.2 規則（v0.3 改寫：MAJOR-C、MAJOR-E）

**界線判斷只能用持久化欄位**（MAJOR-C）：用 DB 欄位或 `runtime.record.*`（例如 `record.task_phase`），**不得**用 runtime 記憶體旗標（例如 `service_phase`）。FACT：service_enter 跨過界線時只寫 `task_phase='executing'`（`14868-14871`），`service_phase` 一直停在 `APPROACHING`（`9513`）。

| 規則 | 什麼時候可以用 | 結果 |
|---|---|---|
| **R0** | 指令還沒跨過不可重放界線（服務類：`record.task_phase != "executing"`；storage：`storage_claim` 之前，或 `clean_reject` 已成功釋放；gacha：drawCommit 送出之前，或 char 明確回 `ROLLED_BACK`；NPC：腳本開始之前；跨伺服器：請求還沒送出） | REJECTED，而且確實沒有任何效果 |
| **R1**（新） | 已跨過界線，但**可能已發生的效果只屬於下列三種**，而且 Native 知道效果是什麼：`MOVE`（傳送、走路、存檔點、傳送服務費與對應的移動）、`PARTIAL_KNOWN`（每個子步驟本身都已確認完成，例如 farm switch 的付費傳送、存倉、補給購買）。每一個寫入點都要登記在 `tools/pa-command-contract/reject-sites.json`，附 effect 類別與理由 | REJECTED；效果以推送欄位為準 |
| **U** | 已跨過界線，可能有**物品或金錢交換**（商人、精煉、卡片、倉庫、gacha、拍賣、轉職、NPC 腳本），而且 Native 不能確定有沒有發生 | UNCERTAIN（狀態保持 ACCEPTED，只改 reason）。**預設值就是 U**；要寫 REJECTED，必須證明符合 R0 或 R1 |
| **S** | UNCERTAIN 之後 | 一定有一個收尾者（§3.6），不能沒人管 |

### 3.3 實作點（N3a-Q，全部是 Native）

**Q1 隔離單一出口**（`quarantine()`；放在 `8137` recovery 處理之後、`8142` `release_quarantined_entity` 之前）：
```
persistent_agent_state_mark_inflight_on_quarantine(char_id):
  transaction_begin
  SELECT command_id,action,COALESCE(reason_code,'') FROM persistent_agent_command
    WHERE char_id=? AND command_status='ACCEPTED'
      AND action NOT IN ('claim_agent','release_agent','recover_quarantined_to_idle')   -- 所有權指令由既有狀態機處理
    FOR UPDATE                                                            -- 每個角色通常 0–2 列
  對每一列：
    action ∈ movementOnlyActions（reject-sites.json；初版 service_enter、service_save_point、service_transport）
      → UPDATE … SET command_status='REJECTED',reason_code='AGENT_QUARANTINED_INTERRUPTED',
               resulting_revision=?,confirmed_at=CURRENT_TIMESTAMP(3)
        WHERE command_id=? AND command_status='ACCEPTED'                  -- R1-MOVE
    否則 reason ∈ PROGRESS（含 NULL）
      → UPDATE … SET reason_code='AGENT_QUARANTINED_RESULT_UNKNOWN' WHERE command_id=? AND command_status='ACCEPTED'
    否則（已經是 UNCERTAIN）→ 不改，只列入送出名單
  transaction_finish(commit) → 對每一列 result_changed_command(true, command_id, char_id)
```
- 寫入失敗時記 `QUARANTINE_INFLIGHT_MARK_FAILED` 並計數，不重試，交給 Q3 與恢復時的結案（§3.6）。
- 不碰 `result_json`（§1.2）。
- **為什麼 service_enter 在這裡寫 REJECTED**：它只有移動（§1.3）。如果寫成 UNCERTAIN，就會觸發 L1／L2，這正是第二輪 MAJOR-D 指出的鎖死來源。

**Q2 REJECTED 白名單**（在呼叫 `quarantine()` 之前，先用既有的 `cancel_service_command`（`state.cpp:2663-2678`，ACCEPTED→REJECTED，會送 wake）寫好）：

| 路徑 | 現在（FACT） | v0.3 | 規則與依據 |
|---|---|---|---|
| `9498-9500` service_enter 的 `interrupt_hub_activity` 失敗（G7） | `reject_command_reason` 只認 QUEUED，結果 0 列被改，指令停在 ACCEPTED | `cancel_service_command(…,"SERVICE_CANCEL_COMMAND_UPDATE_FAILED")`，然後 quarantine | R0：`start_service` 剛把 `task_phase` 寫成 `'approach'`（`state.cpp:2261`） |
| `14869-14870`、`15716-15717` `SERVICE_EXECUTING_CAS_FAILED` | 只 quarantine | 先 `cancel_service_command`；失敗就交給 Q1 | R0：界線本身沒寫成功（`state.cpp:2318` 要求原本是 `'approach'`） |
| `15636` `SERVICE_LIFECYCLE_INVALID`，`record.task_phase=='approach'` | 只 quarantine | REJECTED `SERVICE_LIFECYCLE_INVALID` | R0（判斷改用持久化欄位，MAJOR-C） |
| `15636`，`record.task_phase=='executing'`，action=`service_enter` | 只 quarantine | REJECTED `SERVICE_ENTRY_INTERRUPTED` | **R1-MOVE**。FACT：`15627-15637` 的生命週期檢查排在 `15639` service_enter 分派之前，包含 `sd->fd != 0`（玩家用真客戶端登入）。這時角色可能已經傳送（`14882`），但沒有費用 |
| `15636`，`record.task_phase=='executing'`，其他 action | 只 quarantine | 交給 Q1 → UNCERTAIN | U。FACT：其他服務會在同一個 tick 內做完 `execute_service`（`15714-15766`）；storage 等存檔的情況已經由 `15629-15633` 先處理。所以正常不會走到這裡，這列是保守處理 |
| `9042-9046` navigation 啟動或確認失敗 | 只 quarantine | REJECTED | R1-MOVE（沿用 v0.2） |
| NPC `9078-9083`、`9127-9133`、`9163-9170`、`9201-9207` | 只 quarantine | Q1 → UNCERTAIN | U（腳本可能已執行） |
| `15750-15757` `SERVICE_COMPLETE_CAS_FAILED` | 只 quarantine | 有收據的服務 → Q1 UNCERTAIN；save_point／transport（`result_json` 是空的）→ 先 `cancel_service_command`，失敗就交給 Q1（Q1 對這兩種也是 R1） | U／R1-MOVE |
| `14916-14922` service_enter 已到 NPC 旁，但 `complete_service` 失敗 | `service_uncertain(SERVICE_ENTRY_RESULT_UNKNOWN)`＋quarantine | `cancel_service_command(…,"SERVICE_ENTRY_CONFIRM_FAILED")`；失敗就交給 Q1 | **R1-MOVE**（改 Native，見 §3.7）。角色已經被隔離，服務窗反正不能用，所以「前往服務未完成」是正確的玩家訊息 |
| `8468` `SERVICE_RESTART_AMBIGUOUS` | `fail_service` → REJECTED，角色回到 PERSISTENT_IDLE（`afk_state.inc:1-42`） | **維持現狀**（撤回 v0.2 改成 UNCERTAIN 的決定，接受 MAJOR-D） | R1-MOVE。FACT：走到這裡的只有 `service_save_point`、`service_transport`（`8454-8467` 已經把其他有價值的 action 分流出去）。save point 只改存檔點；transport 是付費傳送（`6318-6327`），費用對應的就是那次移動。保留原本的「自己恢復」 |

**Q3 開機收尾（只在開機時發生）**：
- (a) **單一包裝**（MINOR-1）：`attach()` 只有一個呼叫點（FACT：`persistent_agent_authority_read.inc:215-216` `if (runtime.sd != nullptr && !runtime.resident) attach(runtime);`）。在那裡包一層：
  ```
  const bool was_resident = runtime.resident;
  attach(runtime);
  if (!runtime.boot_reconciled && (runtime.resident || runtime.record.ownership_state == "QUARANTINED")) {
    runtime.boot_reconciled = true;
    reconcile_after_attach(runtime);   // 每個 runtime 只跑一次
  }
  ```
  - 注意：`attach()` 在實體還沒載入時會直接回 false（`8233-8234`），之後每個 tick 都會再被呼叫。所以觸發條件**不能**用「回傳之後」，要用「已經常駐，或已經被隔離」，而且只跑一次。
  - `reconcile_after_attach` 的排除清單＝runtime 仍然持有的所有 command id：`service_command_id`、`claim_command_id`、`recovery_command_id`、`m1_switch_command_id`（MINOR-1；FACT：`afk_restore.inc:89` 會從 `_pendingFarmSwitch.commandId` 接回 `m1_switch_command_id`）。
  - 其餘的 ACCEPTED 列：movementOnly → REJECTED `RUNTIME_RESTARTED_INTERRUPTED`；PROGRESS（有價值）→ `RUNTIME_RESTARTED_RESULT_UNKNOWN`；已經是 UNCERTAIN 的不改。
- (a') **claim 開機收斂**（MAJOR-D 第 3 點）：`persistent_agent_state_load_enabled`（`state.cpp:776-797`）的 SELECT 多帶一欄 `EXISTS(SELECT 1 FROM persistent_agent_command p WHERE p.command_id=s.last_command_id AND p.char_id=s.char_id AND p.action='claim_agent' AND p.command_status='ACCEPTED')`，寫法比照同檔 `808-810`。成立時，`17578` 改成 `request_load(record, record.last_command_id)`。之後 `attach` 的 `8330-8348` 就會照常確認成 CONFIRMED，失敗則由 `quarantine` 用 exact id 寫 REJECTED。
- (b) 不在載入清單裡的角色：
  - **前提**（MINOR-2）：整個 DB 只有**一個** map runtime。比照 §7.1「只有一個 dashboard process」。測試或非正式的 map-server 不得共用正式 DB。
  - 作法：先用不加鎖的 `SELECT command_id,action,reason_code … WHERE command_status='ACCEPTED' AND char_id NOT IN (載入清單)` 取 id（所有權指令除外），再依 PK **每批 100 列** UPDATE（規則同 (a)），避免長時間的鎖擋住 Web 的 INSERT。
  - 部署前：由中控用唯讀查詢，數一下歷史上停在 ACCEPTED 的筆數（依 action、reason 分組），預估第一次開機的一次性 wake 量。本合約不碰 DB。

**Q4 補上通知的缺口**：
- G1：`fail_owned_claim`（`afk_state.inc:71-86`）**保留現在的萬用條件**，只在 UPDATE 之後補 `result_changed_command`。v0.2「呼叫端一定要傳 command_id」的做法撤回：Q3(a') 讓開機時也有 id，萬用條件也就不會再吃到別的指令（MAJOR-D 新鎖死來源 2）。
- G6：`service_uncertain`（`state.cpp:2595-2609`）多一個 `char_id` 參數，在 `affected==1` 時呼叫 `result_changed_command(true, command_id, char_id)`（MINOR-5）。FACT：V2 遇到 `char_id==0` 完全不送（`common/pa_result_wake.hpp:17-19`），所以必須帶 cid。
- G6 與 m8 包在環境變數 `PERSISTENT_AGENT_PROGRESS_WAKE=1` 後面，**預設關閉**（MINOR-4）。理由（FACT）：現行正式網頁每個指令只給一次整份重讀預算（`state-sse.mjs:477-482` `consumeActionWake`）；PROGRESS 的 wake 會先把這次預算用掉。W2 上線後，跟切 V2 同一次重啟時再打開。讀法比照 `pa_result_wake.hpp:36` 的 `static getenv`。
- m8：`persistent_agent.cpp:14925` 之後補 `pa_wake::notify_result(cid)`（同樣受上面的旗標控制）。
- **G3 拆出 N3a-Q**（MINOR-4）：它改 char-server（`char/char.cpp:518-537`），需要重啟 char、需要 TP fence 的 owner 審查；本機還有未合併的 TP 分支改了 char.cpp 240 行（§0）。改成另開的 N3-TP：G3a 只把 `notify_result` 提前到 `518` 的 COMMIT 成功之後；G3b 改 ACK 語意（`readback:false`），兩者都排在 TP 分支合併之後。

**Q5 不變式（唯讀，給測試與管理工具用）**：
- I1：角色是 QUARANTINED 時，不可以有 reason 屬於 PROGRESS 的 ACCEPTED 指令（所有權指令除外）。
- I2：ACCEPTED／PROGRESS 停留時間不可以超過該 action 的上限。
- I5（新）：`movementOnlyActions` 的列，不可以以 ACCEPTED／UNCERTAIN 停留超過該 action 的上限（服務入口 90 秒）。這條保證 L1 不會被它們鎖住。
- I6（新）：管理員恢復 CONFIRMED 之後，該角色除了「map 記憶體仍持有收尾者」的列（§3.6.2）以外，不得還有 ACCEPTED 列。

### 3.4 要不要拆成獨立 Native PR：要（N3a-Q）

範圍：Q1–Q5、§3.6.2 的最小版 G13、`reason-codes.json`／`reject-sites.json` 產生腳本、§11 的靜態檢查、故障注入旗標、DB 不變式工具。不包含 G3（改成 N3-TP）、sink／command lane（N3b）、呼叫端傳 cid（N3a）。部署條件見 §12（W2 之後；跟切 V2 同一次重啟）。

### 3.5 對遊戲內容與管理流程的影響

- Q1／Q3 只改 status／reason，不退款、不傳送、不改背包。
- 8468 維持現狀，不改變玩家現在的體驗。
- service_enter 被中斷時，玩家看到「前往服務被中斷」，角色位置以小地圖為準。以前會停在「結果未定」，而且整個帳號都進不了服務。
- 管理員恢復（§3.6.2）多做一件事：把該角色結果未定的指令標成「已結案」。物品、金錢、倉庫**完全不動**；恢復前本來就會先備份（`admin-quarantine-recovery.mjs:118-121`）。如果事後要補發或扣回，仍然先問使用者。

### 3.6 「結果未定」的收斂路徑（MAJOR-D，本版重點）

#### 3.6.1 誰負責收尾（沒有任何輪詢）

| # | 收尾者 | 涵蓋 | 觸發 | 依據 |
|---|---|---|---|---|
| K1 | **Native 事後確認**（既有） | gacha 抽獎：abort CAS 或讀到 char 寫的結果；TP：char COMMIT | Native 自己的服務 tick（250 ms）。這是 Native 內部的既有流程，不是網頁輪詢 | `gacha_draw.inc:106-147`、`char/char.cpp:502-508` |
| K2 | **只有移動的指令不進 UNCERTAIN** | service_enter、save point、transport | 當下（Q1、Q2） | §1.3、§3.3 |
| K3 | **開機收尾** | 被打斷的移動 → REJECTED；有價值的 → UNCERTAIN；claim → CONFIRMED | map 開機一次 | §3.3 Q3 |
| K4 | **管理員恢復時結案**（最小版 G13） | 其餘全部 UNCERTAIN（倉庫、商人、精煉、卡片、拍賣、轉職、NPC、gacha pending 已消失的、TP 未提交的） | 管理員按「恢復」（既有按鈕） | §3.6.2 |
| K5 | **使用者動作觸發的一次讀取**（顯示用） | 任何 UNCERTAIN 的畫面 | 玩家按「查看結果」，或重連、換 epoch、塞車排空時的 C8 | §9 C8、C10 |

為什麼 K4 足夠（FACT＋INFERENCE）：
- UNCERTAIN 一定伴隨隔離（§1.3）。被隔離的角色，原本就只能靠管理員恢復（自動恢復只有 `AUTH_SESSION_LOST`、非測試帳號的 `RECOVERY_BLOCKED_SUPPLY_UNREACHABLE`，`state.cpp:799-836`）。
- 所以把結案放進恢復，不會讓玩家多等任何東西；也不需要新增一個工具或計時器。

可選（不在這一批）：倉庫的 Native 自我核對。恢復 attach 時，用收據裡的 `inventoryAfter`／`storageAfter` 跟剛載入的權威實體比對：相等就 CONFIRMED，跟 before 相等就 REJECTED，都不是就照 K4 結案。FACT：比對函式已經有了（`storage_inventory_slots`、`storage_slots`，`5705-5711`），先例是 `15662-15664`。是否要做，看 K4 上線後每週的倉庫結案數量，由中控決定。

#### 3.6.2 最小版 G13：恢復交易內結案（N3a-Q）

位置：`persistent_agent_state_begin_quarantine_idle_recovery`（`state.cpp:1521-1621`）。放在既有的 start_farm 修補（`1536-1554`）**之後**、state UPDATE（`1557-1574`）**之前**，同一個交易。先例（FACT）：`1532-1535` 的註解說明，呼叫端已經證明「沒有常駐實體、沒有 native session、沒有本地 runtime」，而且已經在同一個交易內修補過一筆卡住的 start_farm。
```
SELECT command_id,action,COALESCE(reason_code,'') FROM persistent_agent_command
  WHERE char_id=? AND command_status='ACCEPTED' AND action<>'recover_quarantined_to_idle' FOR UPDATE
對每一列：
  如果 map 記憶體仍持有它的收尾者 → 跳過（K1 會自己收尾）：
      action='service_gacha_draw' 且 gacha_draw_inflight(cid)（gacha_draw.inc:11）
      action='service_gacha_redeem' 且 gacha_redeem_pending 含這個 command_id（persistent_agent.cpp:13436）
  否則：
      UPDATE persistent_agent_command
        SET command_status='CANCELLED',
            reason_code=IF(reason_code IS NULL OR reason_code IN (<PROGRESS 5 個>),'AGENT_QUARANTINED_RESULT_UNKNOWN',reason_code),
            resulting_revision=?, confirmed_at=CURRENT_TIMESTAMP(3)
        WHERE command_id=? AND command_status='ACCEPTED'           -- 不碰 result_json
      record_rollout_event(aid,cid,'COMMAND_UNKNOWN_ACKNOWLEDGED', 原 reason, command_id)
1567-1568 的 NOT EXISTS ACCEPTED 不改：被跳過的列會讓這次恢復被拒。
  被拒時的結果碼改成具體的 RECOVERY_NATIVE_COMMAND_PENDING（現在是籠統的 INVALID_TRANSITION，1586）。
commit 之後：對每一列 result_changed_command(true, id, cid)
```
- 為什麼對 gacha／TP 也安全（FACT）：
  - char 端的 gacha 收尾要求 `command_status='ACCEPTED'`（`gacha_draw.inc:129-131` 的註解：「cancellation wins → late packets cannot pass char's ACCEPTED check or save any inventory」）。
  - TP 的 COMMIT 也要求 ACCEPTED，而且 COMMIT 跟 CONFIRMED 在同一個交易（`char/char.cpp:502-508`）。所以還停在 ACCEPTED 的 TP，marker 一定還沒提交。標成 CANCELLED 之後，舊的 COMMIT 不可能再成功；新的 PREPARE 只要狀態不是 ACCEPTED 就可以進行（`466-471`）。
  - **INFERENCE**：「marker 未提交＝費用與位置都沒有寫進 DB」，要由 TP fence owner 在 N3a-Q 審查時確認（§14）。這是 N3a-Q 合併的必要條件。
- 保留原本的 reason（例如 `STORAGE_ACCOUNT_CONFLICT`），所以事後還查得到原因；`CANCELLED`＋UNCERTAIN 類的 reason，在前端就是 `UNKNOWN_CLOSED`（§1.1）。
- 管理員畫面（WL，§12）：恢復結果是 RECOVERED 時，`afterState` 多列出這次結案的 command id 與原 reason。只讀一次 `confirmed_at ≥ 恢復請求時間 AND command_status='CANCELLED'`，寫進 audit。

#### 3.6.3 三個鎖怎麼解開

| 鎖 | v0.3 解法 | 最晚什麼時候解開 |
|---|---|---|
| L1 Web 帳號服務入口 | (1) service_enter 不再停在 UNCERTAIN（K2）；(2) WL：`dashboard.mjs:3788` 的 scope 加上 `AND s.ownership_state<>'QUARANTINED'`。理由：被隔離的角色沒有實體（`release_quarantined_entity`），不可能佔用服務或倉庫；Native 自己還有 `storage_account_exclusive` 把關 | 隔離當下（(2)）；DB 當時壞掉、寫不進去時，最晚開機（K3） |
| L2 Native 角色服務入口 | 不改 SQL。被隔離的角色本來就不能進服務（`start_service` 要求 `ownership_state='SERVER_AGENT'`，`state.cpp:2265`）；恢復時 K4 已經把 ACCEPTED 清掉 | 管理員恢復當下 |
| L3 管理員恢復 | Native：先結案再檢查（§3.6.2）。Web（WL）：`admin-quarantine-recovery.mjs:116-117` 的 `pendingAccepted > 0` 前置拒絕**拿掉**，改由 Native 決定；被拒時顯示 `RECOVERY_NATIVE_COMMAND_PENDING`（`server-ops-sort.mjs:231` 已經有這段文字） | 管理員恢復當下。唯一的例外是 map 記憶體仍持有收尾者的那幾筆，它們由 K1 自己收尾；如果 map 重啟，記憶體就沒了，下一次恢復就能結案 |

**v0.2 新增的兩個鎖死來源都撤回**：8468 維持 REJECTED（§3.3 Q2 最後一列）；G1 保留萬用條件，並在開機時補上 id（Q3(a')、Q4）。

**部署順序要求**：最小版 G13 跟 Q1 **同一個 PR、同一次部署**（MAJOR-D 第 2 點）。WL 可以先上：Native 還沒改之前，Web 放行的恢復會被 Native 以 `NOT EXISTS ACCEPTED` 拒絕，指令變成 REJECTED，不會造成任何損害。

### 3.7 對前端的保證與 Native 現況對照（MAJOR-E）

合約文字已改成 §1.1 的寫法（REJECTED＝之後不會再有效果）。下表列出「已跨過界線、或已有效果，之後仍寫 REJECTED」的既有路徑，以及這次的決定：

| # | 路徑（FACT） | 可能已發生的效果 | 決定 | 理由 |
|---|---|---|---|---|
| E1 | `m1_switch_block`（`persistent_agent.cpp:6464-6537`）在 `6527-6529` 用 `cancel_service_command` 寫 REJECTED；重啟時從 `ARRIVED_PAID`／`STORING`／`SELLING_AND_BUYING` 接回（`afk_restore.inc:105-155`） | 付費傳送、存倉、販售、補給購買（每個子步驟本身都已確認） | **放寬保證**（R1-PARTIAL_KNOWN），登記 | Native 知道每一步做了什麼（`m1_supply_authority_facts`，`afk_restore.inc:65`）；寫 UNCERTAIN 反而是錯的，而且會造成鎖。另開低優先卡：收據帶 `partial:{paidTravel,stored,sold,bought}`，讓畫面能說清楚 |
| E2 | `restore_service_entry_interrupted`（`5590-5602`）重啟時一律 `fail_service` | 已傳送（註解原文 "A restart never issues the warp again"） | 放寬（R1-MOVE），登記 | 只有移動 |
| E3 | `14888`、`14905` `SERVICE_ENTRY_ARRIVAL_UNCONFIRMED` | `pc_setpos` 已移動 | 放寬（R1-MOVE），登記 | 只有移動；換圖一定先送全量（`persistent_agent.cpp:17287-17289`） |
| E4 | `8468` `SERVICE_RESTART_AMBIGUOUS`（save point／transport） | 存檔點、傳送費＋移動 | 放寬（R1-MOVE），登記 | §3.3 |
| E5 | `6323-6325` `TRANSPORT_DESTINATION_REJECTED`（`npc_click` 之後目的地不符） | 傳送服務的腳本可能已扣費並傳送 | 放寬（R1-MOVE），登記 | 費用對應的就是那次移動；位置會推送 |
| E6 | `15636` service_enter 已傳送後 `sd->fd != 0`（MAJOR-C） | 已傳送 | **改 Native**（Q2：寫 REJECTED `SERVICE_ENTRY_INTERRUPTED`，取代現在「只隔離、停在 ACCEPTED」） | 現在根本沒有寫終態，前端只能等到逾時 |
| E7 | `14916-14922` service_enter 確認失敗 | 已到 NPC 旁 | 改 Native（Q2：UNCERTAIN → REJECTED `SERVICE_ENTRY_CONFIRM_FAILED`） | 只有移動；避免 L1／L2 |

- **其他 REJECTED 寫入點**：`fail_service` 等函式在 Native 裡還有很多呼叫點。第二輪的建議是用「可達性分析」找出跨界線後的寫入，但在 C++ 裡做這件事很難做準。v0.3 改用更簡單、也抓得到新增的作法：
  - `reject-sites.json` 登記**每一個**寫 REJECTED 的呼叫點：`fail_service`、`cancel_service_command`、對 ACCEPTED 的 `reject_command_reason`、`fail_owned_claim`、`abort_gacha_draw`、m1 的 cancel。
  - 每一點都要標 `R0`，或 `R1:<effect>`，並附一行理由。
  - 新增或刪除呼叫點時，CI 就 FAIL，強迫人工審查。
  - 初版清單由 N3a-Q 產生，凡是理由寫不出來的，一律改成 UNCERTAIN（預設 U）。
- **consumer 端**：收到 REJECTED 時，照常套用推送欄位；原本「結果出來後讀一次」的畫面照讀（卡普拉 `kafra-ui.mjs:80` 本來就會讀）。§11 加測試：每個 consumer 收到 REJECTED 後，不得略過欄位套用或讀回。

---

## 4. Native 送出點與 sink

沿用 v0.2 §4（T1–T20、去重鍵 `(command_id,status,reason)`、每次 `(status,reason)` 改變都送、subscribed 檢查、`cmd_q` 滿時帶 `lost`、sink 當下 expedite）。v0.3 修正：
- 新增送出點：Q1、Q2、Q3、G1、G6、m8、G13 的結案（§3.6.2）。
- G3 移到 N3-TP（§3.3 Q4）。
- 補充事實：gacha pending 期間，Native 每個服務 tick 都會讀一次 DB（`gacha_draw.inc:113`，每 250 ms，只在該角色有 pending 時）。這是 Native 內部既有的回讀，有上限（每個角色最多 1 筆 pending），不在本合約範圍；列在 §14，供以後評估是否改成 ACK 驅動。

---

## 5. 時序保證

沿用 v0.2 §5（第二輪判定已解）：換地圖一定先送全量；`run_commands` 的送出條件（wait_full／wait_imm／wait_close，hold 5 輪強制送出）；保證範圍表；前端就緒判定只用 map，不用 x/y；`waitJoin` 在 deliver 和每個 full／delta 之後評估，期限沿用流程原本的期限。

v0.3 補一句：**join 的條件可以用 `mode`**。FACT：#63 已經讓 Native 推送 `mode` 欄位（`persistent_agent_notify_glue.inc:56` `f["mode"] = notify_text(runtime.record.agent_mode)`）。所以 C3（回世界樹）的 join 條件改成 `live.map==='g8l_hub' && live.mode==='PERSISTENT_IDLE'`，跟現在 `world-tree-return.mjs:38` 的 `atHubIdle` 對齊。

---

## 6. 服務入口就緒判定與產品前提

### 6.1–6.3

沿用 v0.2 §6.1（服務種類由 registry 產生器輸出；`WORLD_TREE_SERVICES` 目前是空的）、§6.2（只有 SAME_MAP 會遇到清單還是佔位；由玩家按一次重試）、§6.3（W2-A2 依 E2E 數字決定）。

### 6.4 產品前提：「停掛機 → 回世界樹 → 待機中 → 服務」每一步

前提（使用者 2026-10-17）：使用世界樹服務時，角色要先回到世界樹、狀態是待機中。FACT：現在的介面確實是這樣走的。點世界樹分頁（`[data-tab="quests"]`）就會先觸發「回世界樹」（`world-tree-return.mjs:184`）。

| 步驟 | 玩家操作 | 指令（FACT） | 推送（W2／N3） | 讀取 | 標題列 |
|---|---|---|---|---|---|
| 1 停掛機 | 按「回世界樹」或點世界樹分頁 | 伺服器內部：角色在 AUTO_FARM 時，先排 `stop_farm`（`dashboard.mjs:3297-3307`），用 `waitForCommandResult` 等結果。它是 wake 驅動，每次 wake 讀一次，最多 12 秒（`persistent-agent/stat-command-queue.mjs:3-22`），不是輪詢 | `stop_farm` CONFIRMED 的 command frame；`mode`＝PERSISTENT_IDLE 欄位推送（#63） | 伺服器內部每次 wake 1 次 PK 讀取 | 掛機中 → 待機中 |
| 2 回世界樹 | （同一次按鍵） | `world_map_teleport` kind=town、command_id＝request id（`dashboard.mjs:3318`、`3336`）；TP 由 char-server COMMIT | CONFIRMED frame（`receipt:null`，§2.1）；換圖 → 全量（`request_full("MAP")`） | 0（join：`map==='g8l_hub' && mode==='PERSISTENT_IDLE'`） | 待機中 |
| 3 前往服務 | 點服務（例如倉庫） | `service_enter`（SAME_MAP）；Native 走到 NPC 旁 | ACCEPTED(NULL) **不推**；結束時推 CONFIRMED（收據 `entryMode`）；`mode` SERVICE_INTERACTION→PERSISTENT_IDLE 欄位推送 | POST 回應當第一筆（MINOR-9，0 次 GET）；CONFIRMED 後讀 1 次 `/api/<service>` | 待機中（SERVICE_INTERACTION 在標題列也顯示待機中，`app.js:6433`） |
| 4 使用服務 | 存入一個物品 | `service_storage_deposit` | `STORAGE_EXECUTING`（PENDING，0 次讀）→ `STORAGE_SAVE_PENDING`（PENDING，0 次讀）→ CONFIRMED | 0 次 GET command；終態後讀 1 次 `/api/kafra` | 待機中 |
| 失敗時 | — | 任何一步 REJECTED | REJECTED frame＋欄位推送 | 照原本那一次（只有服務窗與卡普拉有） | 不變 |
| 結果未定時 | — | UNCERTAIN（角色同時被隔離） | UNCERTAIN frame | 0；玩家按「查看結果」時讀 1 次 | 待機中（隔離不外露） |

- 補充（FACT）：Native 也接受從 AUTO_FARM／NAVIGATING 直接進服務（`state.cpp:2252-2254`，CROSS_MAP 會播片頭）。依產品前提，正常流程是先回世界樹，所以 CROSS_MAP 視為舊路徑：保留，但不另外最佳化。本合約不改這個行為。
- 伺服器內部的等待（步驟 1）依賴 UDP wake。所以 W5 拿掉「整份重讀」時，**不能**拿掉 UDP wake 本身（§12）。

### 6.5 玩家只看到三種狀態（核對結果）

- FACT：標題列只有一個寫入點，只接受 `['掛機中','補給中','待機中']`（`app.js:6438-6449`）。判斷函式 `afkStatusLabel`（`6425-6437`）會把其他所有 phase（SERVICE_INTERACTION、隔離、未知）都顯示成「待機中」。
- **發現 1 處外露**（FACT）：自動任務的錯誤訊息 `quarantined: '角色已進入安全隔離狀態'`（`app.js:9675`）。W2-B 改成「角色暫時無法執行，請稍後再試」。
- 本合約新增的玩家文字都不含內部狀態名稱：「結果未定，勿重送」「結果未定（已結案），請以目前的背包、倉庫與金錢為準」「前往服務被中斷，角色位置以地圖為準」。新的 reason（§1.2）要補進 `service-entry-messages.mjs`；FACT：`scripts/test-service-entry-messages.mjs` 會在有可達代碼卻沒有文字時 FAIL（`service-entry-messages.mjs:2`）。
- 既有文字「角色已暫停保護」（`service-entry-messages.mjs:38、42、44`）沒有出現「隔離」字樣，維持不改。

---

## 7. W2 過渡版

### 7.1 前提、7.2 在途名單

沿用 v0.2：只有一個 dashboard process；新檔 `command-result-push.mjs`；名單只在終態或 TTL 150 秒時移除；GET 與冪等 POST 會重新登記；每個角色 16 筆，全域 4096 筆。

v0.3 修正：重新登記的條件「讀到非終態」包含 UNCERTAIN（UNCERTAIN 不是終態）。所以 C8 讀到 UNCERTAIN 時會再觀察 150 秒；之後靠玩家按「查看結果」或 N3（MINOR-8）。

### 7.3 收到 PA_RESULT 時

沿用 v0.2（V2：每次 wake、每個角色最多 1 次 PK 查詢；V1：只讀 30 秒內的、每次 ≤256 列；查詢中又來 wake 時最多再跑 1 次）。v0.3 修改 SQL（MINOR-6）：
```sql
SELECT …, HEX(COALESCE(CASE WHEN c.action IN ('service_storage_deposit','service_storage_withdraw')
  THEN JSON_REMOVE(c.result_json,'$.inventoryBefore','$.inventoryAfter','$.storageBefore','$.storageAfter','$.reconciliation')
  WHEN c.action IN (<§2.1 收據白名單>) THEN c.result_json ELSE NULL END,''))
FROM persistent_agent_command c … WHERE c.command_id IN (…)
```
- 大陣列在 DB 端就拿掉，不會搬到 Node。FACT：`storage_slot_array` 會輸出固定長度、含 null 的陣列（`persistent_agent.cpp:5695-5703`）。
- `rx` 由 JS 依 action 補上，不從 SQL 推斷。
- golden 測試：SQL 端 `JSON_REMOVE` 的輸出，跟 JS `delete` 的輸出逐鍵相同。
- 已知限制：`result_json` 不是合法 JSON 時，`JSON_REMOVE` 回 NULL，收據就是 null，跟現在 parse 失敗的行為一樣。

### 7.4 V1／V2：不單獨「現在」切（接受第二輪 §3）

- FACT：V1 的 wake 不帶角色，會掃過所有有提示的角色（`state-sse.mjs:515-520`），A 角色的結果可能用掉 B 角色唯一的那次讀取預算。這是現行的錯誤，切 V2 才能根治。
- 切換條件與步驟：
  1. W2 已部署（W2 一定帶 V2 解析，`persistent-agent/command-wakeup.mjs:23-29`）；
  2. map 與 char **同時**設定 `PERSISTENT_AGENT_RESULT_WAKE_FORMAT=V2`；
  3. 跟 N3a-Q 共用**同一次** map＋char 重啟（`static getenv`，`pa_result_wake.hpp:36`）；
  4. 同時打開 `PERSISTENT_AGENT_PROGRESS_WAKE=1`（§3.3 Q4）。
- 這屬於 Native 設定變更，依單項部署流程處理，由中控決定。

---

## 8. 卡普拉

### 8.1 收據超過 4KB：沿用 v0.2 方案 B

推送時拿掉 4 個整包陣列與 `reconciliation`（`rx` 標明），其餘純量欄位照送；前端核對改成只比 `sourceIndex`／`destinationIndex` 兩格（`kafra-contract.mjs:157-166` 的 `rowsMatch` 改寫）。v0.3：拿掉的動作改在 SQL 端做（§7.3）。

### 8.2 修正 v0.2 的「0 次額外讀取」說法（MAJOR-A、MINOR-9）

FACT，現行 `kafra-ui.mjs`：
- `:72` 的第一筆是 GET command（POST 回應被丟掉，`:44-45`）；
- `:83` 只要 frame 帶收據就 `readback()`；
- `:91` 看到 `receipt.outcome === 'UNCERTAIN'` 就停在「正在核對」；
- 停下之後，後面的 CONFIRMED 沒有人在等（`command-wait.mjs:17-29`，`decide` 回 `'stop'` 就結束）。

所以照 v0.2 實作，每筆交易都會停在「核對中」，還會多讀 1–2 次倉庫。

### 8.3 `kafra-ui.mjs` 改法（列入 W2-B）

```
poll(first):                             // first＝POST 回應的 command（MINOR-9）；按「檢查」時才 read() 一次
  followCommand({ first, read, results, commandId, timeoutMs: 12_000, decide })
decide(command):
  if (command.commandId/action 跟 intent 不符) → UNCERTAIN '交易回覆尚未可核對'，stop
  outcome = commandOutcome(command)
  if (outcome === 'PENDING') → emit WAITING_CONFIRMATION，return 'wait'      // 0 次讀倉庫
  await readback()                                                        // 每個「已定」的結果正好 1 次
  CONFIRMED：exact 而且 kafraReadbackReady → CONFIRMED，stop；
             否則 → UNCERTAIN（KAFRA_READBACK_STALE 文字），stop
  REJECTED：clear() → REJECTED(reasonCode)，stop                          // §1.1：照樣讀了那一次
  UNCERTAIN／UNKNOWN_CLOSED：→ UNCERTAIN(依 reason 的文字)，stop；
             UNCERTAIN 時另外掛一個觀察者：results.wait(id,{timeoutMs:null, until:isTerminal})，
             到了就再跑一次 decide（最多再讀 1 次倉庫）
```
- `followCommand`（`command-wait.mjs:17`）新增 `first` 參數：有 `first` 就不呼叫 `read()`。
- 測試：
  1. 依序送 `STORAGE_EXECUTING`、`STORAGE_SAVE_PENDING`、`CONFIRMED` 三個 frame，結果必須是 CONFIRMED，`/api/kafra` 正好 1 次，GET command 0 次；
  2. UNCERTAIN 之後再送 CONFIRMED（模擬 K1），畫面改成 CONFIRMED，`/api/kafra` 總共 2 次；
  3. REJECTED 時讀 1 次並清掉 pending。
- 其他 consumer（`job-change-session.mjs:43`、`refine-session.mjs:78`、`card-synthesis-session.mjs:74`、`world-tree/core.mjs:200`）也一樣改成用 POST 回應當第一筆（FACT：POST 回應本來就是 `getOwnershipCommand`，`dashboard.mjs:4228`）。

---

## 9. 前端

### 9.1 bus 規則（`dashboard/state-delta.js:547-593`）

| # | 規則 |
|---|---|
| B1 | （併入 B6） |
| B2 | 同一個 `(commandId,status,reasonCode)` 第二次到時，不通知 listener |
| B3 | `pending()`：回傳**目前有觀察者、而且最後看到的分類不是終態**的 commandId（含 UNCERTAIN），最多 8 個，新的優先（MINOR-8：重連後也會再讀一次 UNCERTAIN，讓 K1 的結果有機會出現） |
| B4 | `isSettled`；consumer 在 UNCERTAIN 就停止轉圈，但保留觀察者（`timeoutMs:null`） |
| B5 | `deliver` 不再合併 `controller`／`snapshot` |
| B6（新，MINOR-7） | 等級規則 `PENDING < UNCERTAIN < 終態`：等級較低的不得覆蓋較高的（取代 v0.2 的 B1） |

### 9.2 consumer 修改表

沿用 v0.2 的 C1–C7、C9、C10。修改與新增：

| # | 內容 |
|---|---|
| C3 | join 條件改成 `map==='g8l_hub' && mode==='PERSISTENT_IDLE'`（§5） |
| C6 | 收據驗證的 consumer 清單補上 `job-change-session.mjs`、`world-tree/ui.mjs`（MINOR-3）；收據白名單以外的 action 收到的是 null |
| **C8** | **讀一次的觸發點改成三個**（MAJOR-B）：(1) 每次 `open()` 之後第一個被接受的 full；(2) 被接受的 full 的 `epoch` 跟上一次不同；**(3) 被接受的 full 帶 `cr:1`**。每次觸發，對 `bus.pending()` 的每個 id 讀一次 GET（≤8），結果交給 `deliver`。(1)(2) 每個 `(連線世代, epoch)` 最多一次；(3) 每次排空最多一次。接點：`app.js:5294-5296`（`validFull`）、`service-push.mjs:39`（`session.accepted()`）。503＋Retry-After 的處理沿用 v0.2 |
| C11（新） | 卡普拉照 §8.3 修改 |
| C12（新） | `followCommand` 新增 `first`；所有「POST 之後再 GET」的 consumer 改成用 POST 回應（MINOR-9） |
| C13（新） | `UNKNOWN_CLOSED` 與新增 reason 的玩家文字（§6.5）；`app.js:9675` 改字 |

### 9.3 broker 端（W2-A 改 `state-sse.mjs`，MAJOR-B）

FACT：`write()` 在 `viewer.congested` 時直接丟掉 frame（`state-sse.mjs:282`），command 也走這條（`347-349`）。排空時（`289-305`）只送 full，並重播 combat（`300-304`），沒有補 command。塞車要持續 30 秒才會斷線（`67`、`454-456`），所以 30 秒內排空時不會重連，也不會觸發 C8 的 (1)。

改法：
```js
// publish()，347-349 行：比照 combat
if ((event.type === 'command' || event.type === 'service') && viewer.congested) viewer.commandReplayNeeded = true;
// hotFull()，325 行：送出的 full 帶上記號，送出後清掉
data: { …, reason, ...(viewer.commandReplayNeeded ? { cr: 1 } : {}) }  →  viewer.commandReplayNeeded = false
```
- 為什麼放在 `hotFull`：排空時如果沒有 mirror，會先 `requireFull('drain')`，等之後 Native 的 full 到了才經 `publish→hotFull` 送出（`293-297`、`355`）。放在 `hotFull` 兩條路都涵蓋。`hotFull` 在仍然塞車時會直接 return（`312`），記號也會保留到下一次。
- 為什麼不在伺服器重送：W2 只記 `lastSent{status,reason}`，沒有存整個 frame；要重送就得再查 DB，而且 N3 期間 W2 不存在。前端 C8 對 W2 和 N3 都適用，走的也是既有的 GET。
- 成本：只有「真的丟過 command frame」的 viewer 才會帶 `cr:1`，所以觸發次數 ≤ 被丟掉的 command frame 數；沒有在等的指令就 0 次 GET。
- 跟連線准入設計：准入設計 B 寫「state-sse.mjs 沒有其他人改」（`DESIGN.md:314`）。W2-A 現在會改 `write`／`publish`／`hotFull` 這三段，跟 B 的段落（viewer 上限、`167` 行）不同。依「同檔依序」：W2-A 先，B 之後 merge main。

---

## 10. 成本（v0.2 §10 修正）

符號同 v0.2（N、r＝0.05、w）。v0.3 的變化：

| 項目 | v0.2 | v0.3 | 隨人數 |
|---|---|---|---|
| 卡普拉每筆：GET command | 1（第一筆） | **0**（POST 回應當第一筆） | −N·r_kafra |
| 卡普拉每筆：`/api/kafra`（約 9 SQL） | 照 v0.2 實作會是 2–3 次 | **1**（UNCERTAIN 之後若再收到終態，最多 2） | 線性 |
| 卡普拉每筆：W2 PK 查詢 | 1–3 次，每次搬數十到上百 KB 的 hex | 1–3 次，每次約 1–2 KB（DB 端已拿掉陣列） | 線性，位元組少一個數量級（INFERENCE，N3b 驗收時量） |
| 其他 consumer 每個指令：GET command | 1 | 0（MINOR-9） | 每個指令省 2–3 SQL |
| 塞車排空：C8 | 0（但結果會遺失） | 每次排空 ≤8 次 GET，只有丟過 command 而且有在等的指令時才會發生 | ≤ 被丟掉的 command 數 |
| 隔離（Q1） | 2 SQL | 2 SQL＋每列 1 次 UPDATE（通常 0–2 列） | 罕見事件 |
| 管理員恢復（G13） | — | 1 SELECT FOR UPDATE＋每列 UPDATE＋rollout event | 管理員動作 |
| 開機（Q3(b)） | 1 次全域 UPDATE | 1 次不加鎖 SELECT＋每 100 列 1 次 UPDATE | 一次性 |

其餘（V2 線性、V1 平方成長、N3 推送 0 SQL、0 人看就 0 讀取）沿用 v0.2 §10.1–10.3。

---

## 11. 測試計畫（v0.2 §11 增補）

### 11.1 改前會 FAIL 的測試（新增）

| ID | 測試 | 改前 | 改後 |
|---|---|---|---|
| F8（MAJOR-A） | kafra controller：依序送 EXECUTING、SAVE_PENDING、CONFIRMED | 停在 UNCERTAIN「正在核對」，`/api/kafra` 2 次 | CONFIRMED，`/api/kafra` 1 次，GET command 0 次 |
| F9（MAJOR-B） | broker：viewer 塞車中收到 publish(command)，之後排空 | full 沒有 `cr`，前端 0 次 GET，結果遺失 | full 帶 `cr:1` 正好一次；前端 C8 讀一次並收到結果；沒有在等的指令時 0 次 GET |
| F10（MAJOR-C） | 故障注入：service_enter 傳送後、到達 NPC 前 `sd->fd != 0` | 停在 ACCEPTED（只隔離） | REJECTED `SERVICE_ENTRY_INTERRUPTED`；有 frame；L1、L2 都沒有被鎖 |
| F11（MAJOR-D） | 隔離角色帶一筆 `STORAGE_RESULT_UNKNOWN`，管理員恢復 | `RECOVERY_NATIVE_COMMAND_PENDING`，永遠恢復不了 | 恢復 CONFIRMED；該列 CANCELLED、reason 保留；有 rollout event；背包與倉庫的位元組完全不變 |
| F12（MAJOR-D） | 同上，但 map 記憶體有 gacha pending | — | 恢復被拒 `RECOVERY_NATIVE_COMMAND_PENDING`；abort CAS 成功（REJECTED）之後再恢復 → 成功 |
| F13（MAJOR-D） | `complete_claim` 之後、attach 確認之前重啟 map | claim 永遠停在 ACCEPTED | 開機後 CONFIRMED |
| F14（MAJOR-D） | 同帳號 A 角色 service_enter 停在 ACCEPTED 且已隔離，B 角色進服務 | `SERVICE_ENTRY_BUSY` | 放行 |
| F15（MAJOR-E） | 每個 consumer：收到 REJECTED frame | （部分 consumer 可能略過） | 欄位套用與讀回都照做 |

### 11.2 「沒寫終態的路徑」怎麼抓

沿用 v0.2 三層（DB 不變式、終態普查、靜態檢查），並新增：
- 不變式 I5、I6（§3.3 Q5）。
- `reject-sites.json` 的靜態檢查（§3.7）：每一個 REJECTED 寫入點都要登記 R0 或 R1:<effect>；新增或刪除就 FAIL。
- consumer 的 `receipt?.outcome`／`receipt.status` 白名單檢查（§1.5）。

### 11.3 單元測試（新增）

- Native：
  - Q1 對 movementOnly → REJECTED、對 PROGRESS → UNCERTAIN、對 UNCERTAIN 不改；
  - Q3(a) 包裝每個 runtime 只跑一次，而且不碰 `m1_switch_command_id`；
  - Q3(b) 分批 UPDATE；
  - G6 在 V2 下帶 cid；
  - `PERSISTENT_AGENT_PROGRESS_WAKE` 沒設定時，PROGRESS 不送 wake。
- Web：
  - bus B6：UNCERTAIN 之後晚到的 PROGRESS 被忽略；
  - `JSON_REMOVE` golden；
  - TP 收據一律 null；
  - 伺服器內部呼叫者（§2.2）的回傳格式不變。

### 11.4 故障注入（新增）

在 v0.2 §11.4 的清單上加：service_enter 傳送後 `sd->fd != 0`（F10）；`complete_service` 失敗（service_enter，`14913`）；`complete_claim` 之後當機（F13）。

### 11.5 E2E

沿用 v0.2，修改：
- 第 3 點改成「GET command 次數＝C8 觸發次數＋玩家按『查看結果』次數」，Kafra 正常情況是 0。
- 新增：慢速網路造成塞車再排空（F9 的 E2E 版）；§6.4 的四步流程逐步核對每一步的推送與讀取次數。

---

## 12. PR 拆分與順序（v0.3）

### 12.1 PR 表

| PR | repo | 內容 | 主要檔案 | 依賴 |
|---|---|---|---|---|
| **W2-A** | Web（伺服器） | `command-result-push.mjs`（在途名單、V1／V2 讀取、`buildCommandView`、收據白名單、SQL `JSON_REMOVE`）；HTTP 回應改用 command view，內部呼叫者改用 `readOwnershipCommand`；relay R1＋`commandSource`；**broker 的 `cr` 記號**（§9.3）；schema、golden、`reason-codes.json` 副本；F1、F3、F7、F9 | 新 `command-result-push.mjs`；`dashboard.mjs`（`482-484`、`3805-3853`、`4225-4228`、`10836-10846`、`11998-12008`）；`pa-notify-relay.mjs`；**`state-sse.mjs`（`write`／`publish`／`hotFull`）** | main（含 #216、W1）；部署排在 #216 部署之後 |
| **W2-B** | Web（前端） | §9 的 bus B2–B6、C1–C13、`command-outcome.mjs`、`waitJoin`、kafra 修正、`followCommand(first)`、所有 consumer 的收據驗證、玩家文字、`app.js:9675` 改字 | `state-delta.js`、`service-push.mjs`（39–43）、`app.js`（5294-5296、5334-5359、9675）、`command-wait.mjs`、`kafra-ui.mjs`、`kafra-contract.mjs`、`auction-client.mjs`、`auction-contract.mjs`、`service-entry-session.mjs`、`service-entry-messages.mjs`、`world-tree-return.mjs`、`world-tree/core.mjs`、`world-tree/ui.mjs`、`job-change-session.mjs`、`refine-session.mjs`、`card-synthesis-session.mjs`、`merchant-ui.mjs`、新 `command-outcome.mjs`（其餘 `.receipt` 命中檔逐一列在 PR 內） | W2-A；跟 W2-A 同一次部署 |
| **WL**（新） | Web | L1：`dashboard.mjs:3788` 排除隔離中角色；L3：拿掉 `admin-quarantine-recovery.mjs:116-117` 的前置拒絕，audit 帶出結案清單；`RECOVERY_NATIVE_COMMAND_PENDING` 文字沿用 | `dashboard.mjs`、`admin-quarantine-recovery.mjs`、測試 F14 | W2-A（同檔依序）。可以比 N3a-Q 先部署（§3.6.3） |
| **N3a-Q** | Native | §3.3 Q1–Q5、§3.6.2 最小版 G13、`reason-codes.json`／`reject-sites.json` 產生腳本、靜態檢查、故障注入旗標、DB 不變式工具；F10–F13 | `persistent_agent.cpp`（`quarantine()`、Q2 各點、`14916-14922`、`14925`）、`persistent_agent_authority_read.inc`（216）、`persistent_agent_state.cpp`（`776-797`、`1521-1621`、`2595-2609`、新函式）、`persistent_agent_afk_state.inc`、tools | Native main b6087199。跟本機未合併分支 `codex/g8l108-direct-job-native` 同檔（`persistent_agent.cpp` +466/−150），先後由中控決定 |
| **N3-TP**（新，從 N3a-Q 拆出） | Native（char） | G3a（提早送 wake）、G3b（ACK 帶 `readback:false`） | `char/char.cpp`（`518-537`） | TP 分支合併之後；需要 TP fence owner 審查 |
| **N3a**、**N3b**、**W2-C**、**W5** | — | 同 v0.2 | 同 v0.2 | 同 v0.2。W5 只拿掉「整份重讀」，**保留 UDP wake**（伺服器內部的等待要用，§6.4） |

### 12.2 部署順序（以「玩家看得到的功能恢復」優先）

```
#216 部署 → W3a（連線准入設計排第一，進行中）→ W2-A＋W2-B（同一次 Dashboard 部署）→ WL
        → N3a-Q＋最小版 G13＋切 V2＋PROGRESS_WAKE=1（同一次 map＋char 重啟）
        → 連線准入 Q1 → E3 → C1 → B → C2 → W8 → W3 → (W4 ∥ W6) → W7
        → [TP 分支合併後] N3-TP → N3a → N3b → W2-C → W5
```
- **W1 已經在 main**（6a66b61d），v0.2 寫的「W1 審查中」已過時。W1 是否已部署到正式機：UNKNOWN。
- **W2 先、N3a-Q 後**（MINOR-4）：N3a-Q 的 G6／m8 wake 會用掉舊網頁唯一的那次重讀預算。v0.3 另外把它們包在預設關閉的旗標後面，所以就算順序意外對調，也不會先壞掉。
- **N3a-Q 與 G13 同批**（MAJOR-D）：Q1 會讓更多指令明確停在 UNCERTAIN；沒有 G13 的話，它們會擋住管理員恢復。
- **跟連線准入（DESIGN.md v3 §5.2）對齊**：
  - 准入設計的部署順序是 W3a → (W2-A＋W2-B) → Q1 → E3 → C1 → B → C2，本合約照這個順序排。
  - W2-B 跟 W3a 都改 `service-push.mjs`（W3a 改 44 行，W2-B 改 39–43 行）和 `app.js`（W3a 改 5299-5302，W2-B 改 5294-5296）。W3a 先合併時，W2-B 用 merge main 整合（禁止 rebase 已推送的分支）。
  - W2-A 現在會改 `state-sse.mjs`。准入設計的 B 要在 W2-A 之後 merge main。
- **PLAN §6 的限制**：會改 `state-sse.mjs`／`app.js` 的 PR，要在 #216 部署之後，以 #216 之後的 main 為基底。W2-A／W2-B 都符合。
- W2-A 不可單獨上線（會改 HTTP 回應格式），必須跟 W2-B 一起部署（沿用 v0.2）。
- 每個 PR 由中控開 G8L 卡、開分支（一卡一分支）。

---

## 13. 需要決定的地方

**使用者已決定**
- 2026-10-17：修好之前**不用**顯示「服務維護中」（遊戲還沒公開，玩家都是測試人員）。v0.2 §13 的問題就此結案。

**需要使用者決定（目前沒有）**
- 本版所有改動都不涉及補發或扣回物品、金錢。管理員結案只改指令紀錄，物品與金錢完全不動。日後如果要依結案紀錄補發或扣回，那屬於資料保存的結果，到時候先問使用者。

**技術決策（交給中控，這裡只給建議）**
- A. 部署順序照 §12.2：W2 先，N3a-Q（含 G13）後，並共用一次重啟切 V2。
- B. MAJOR-C、E 的路線：只有移動的指令用 R1 寫 REJECTED，不用 UNCERTAIN（§3.2、§3.7）。
- C. 卡普拉照 §8.3 改，列入 W2-B。
- D. 塞車補回採前端 C8＋`cr` 記號（§9.3），不在伺服器重送。
- E. 倉庫的 Native 自我核對（§3.6.1 可選）：看 K4 上線後的數量再決定。
- F. N3a-Q 跟本機未合併 TP／轉職分支的先後。
- G. 另開低優先卡：farm switch 的部分結果收據（§3.7 E1）；gacha pending 每 250 ms 回讀 DB（§4）。

## 14. UNKNOWN 彙整

- 正式機 `PERSISTENT_AGENT_RESULT_WAKE_FORMAT` 是 V1 還是 V2；#216、W1 是否已部署。
- 「TP marker 未提交＝費用與位置都沒有寫進 DB」（§3.6.2）：要由 TP fence owner 確認，這是 N3a-Q 合併的必要條件。
- 歷史上停在 ACCEPTED 的筆數（Q3(b) 第一次開機的量，要中控用唯讀查詢確認）。
- `app.js:2394` 的 `receipt?.status` 是遊戲結果資料還是指令分類（W2-B 確認）。
- Kafra 陣列拿掉之後 frame 的實際大小；gacha、拍賣、JOB_CHANGE 收據的 p100（N3b 驗收時量）。
- `parseJobChangeReceipt`、world-tree `parseServiceReceipt` 是否會投影掉欄位（沿用 v0.2）。
- 世界樹服務在 registry 裡的 snapshot 端點欄位名稱（沿用 v0.2）。
- 本機分支 `codex/g8l108-direct-job-native` 的內容（只看了 diff 統計）。
- gacha pending 每個 tick 回讀 DB 的實際成本（§4，不在本合約範圍）。

---

## 15. 第二輪審查意見處理表（rv-cmd-contract-r2-20261017）

| 編號 | 審查要點 | 處理 | 證據／理由 | 位置 |
|---|---|---|---|---|
| MAJOR-A | 推送 PROGRESS 收據後，卡普拉每筆都停在「正在核對」，還多讀倉庫；W2-B 沒列這個檔 | **接受並修改**：規則 A1（收據的 outcome 不得用來分類）；`kafra-ui.mjs` 改成用 `commandOutcome`，PENDING 不讀倉庫，每個已定結果讀 1 次；UNCERTAIN 後保留觀察者；consumer 白名單靜態檢查；F8 | `kafra-ui.mjs:72、83、91`；`persistent_agent.cpp:6260、6292`；`command-wait.mjs:17-29` | §1.1、§1.5、§8.2、§8.3、§11 |
| MAJOR-B | SSE 塞車時 command frame 被丟掉，事後不補 | **接受並修改**：broker 對 command／service 設 `commandReplayNeeded`，排空後的 full 帶 `cr:1`；前端 C8 新增第 3 個觸發點；F9。不採伺服器重送（W2 沒有存 frame，N3 期間 W2 也不存在） | `state-sse.mjs:282、289-305、311-326、347-349、454-456` | §2.1、§9.2 C8、§9.3、§10 |
| MAJOR-C | Q2 用記憶體欄位 `service_phase` 判斷界線，對 service_enter 是錯的 | **部分接受**：界線判斷改用持久化的 `record.task_phase`，並寫進規則；故障注入 F10。**不接受**「executing 一律 UNCERTAIN」：service_enter 只有移動、沒有費用，寫 UNCERTAIN 會觸發 L1／L2 鎖（MAJOR-D）；改用 R1 寫 REJECTED `SERVICE_ENTRY_INTERRUPTED`，位置以推送為準 | `persistent_agent.cpp:9513、14846-14929、15627-15639`；`state.cpp:2221-2241`；`dashboard.mjs:3786-3790` | §3.2、§3.3 Q2、§3.7 E6 |
| MAJOR-D | UNCERTAIN 不會收斂、會永久鎖住；v0.2 新增兩個鎖死來源 | **接受並修改**：收尾者表 K1–K5；最小版 G13 放進恢復交易（CANCELLED＋保留原 reason、跳過記憶體仍持有收尾者的列、不碰 result_json），與 Q1 同 PR、同部署；L1 排除隔離中角色；L3 前置拒絕交給 Native；撤回 8468 改動；G1 保留萬用條件，並在開機時補上 claim id（Q3(a')）；F11–F14 | `state.cpp:776-797、1413-1434、1521-1621、2221-2241`；`persistent_agent.cpp:8330-8348、8468、17577-17578`；`gacha_draw.inc:11、129-131`；`char/char.cpp:466-471、502-508`；`admin-quarantine-recovery.mjs:62-64、116-117` | §3.1、§3.3、§3.6、§11 |
| MAJOR-E | 「REJECTED 保證沒有效果」跟 Native 現況不符，靜態檢查抓不到 | **接受並修改**：合約改成「之後不會再有效果」；新增規則 R1（MOVE／PARTIAL_KNOWN）；7 條路徑逐條決定（E1–E5 放寬保證；E6、E7 改 Native，E7 是為了避免 L1／L2 鎖）；`reject-sites.json` 登記每一個 REJECTED 寫入點（取代很難做準的可達性分析）；consumer 的 REJECTED 測試 F15 | `persistent_agent.cpp:5590-5602、6323-6325、6464-6537、8468、14888、14905`；`afk_restore.inc:105-155` | §1.1、§3.2、§3.7、§11 |
| MINOR-1 | Q3(a) 排除清單漏了 `m1_switch_command_id`；掛點不完整 | **接受**：排除清單＝runtime 持有的 4 個 id；在唯一呼叫點包一層，條件改成「已常駐或已隔離，而且只跑一次」（因為 attach 在實體未載入時每個 tick 都會回 false） | `afk_restore.inc:89`；`persistent_agent_authority_read.inc:215-216`；`persistent_agent.cpp:8233-8234` | §3.3 Q3(a) |
| MINOR-2 | Q3(b) 的前提、鎖、第一次部署的積壓 | **接受**：明寫「只有一個 map runtime」；先 SELECT 再每 100 列 UPDATE；部署前由中控唯讀計數 | `state.cpp:776-836` | §3.3 Q3(b) |
| MINOR-3 | 所有 action 都回原始 `result_json`，範圍過寬；consumer 沒盤點完 | **接受**：收據白名單＝現在 GET 會回的 action；TP 一律 null；伺服器內部呼叫者改用 `readOwnershipCommand`，行為不變；consumer 表補 `job-change-session`、`world-tree/ui` | `dashboard.mjs:2989、3131、3205、3290、3816-3850、8903、8917、9735、10836-10846、11998-12008`；`char/char.cpp:477-498` | §2.1、§2.2、§1.5 |
| MINOR-4 | 「N3a-Q 與 W2 互不阻擋」要加條件；G3 應拆出 | **部分接受**：部署改成 W2 先；G6／m8 另外包在預設關閉的旗標後面。G3 不只拆成兩半，而是**整個**移出 N3a-Q，改成 N3-TP，排在 TP 分支合併之後（本機分支改了 char.cpp 240 行） | `state-sse.mjs:477-482`；`git diff --stat`（§0） | §3.3 Q4、§12 |
| MINOR-5 | 切 V2 的前置條件；G6 要帶 cid | **接受**：`service_uncertain` 多帶 `char_id`，呼叫 `result_changed_command`；切換步驟寫明 | `pa_result_wake.hpp:17-19、36-37`；`command-wakeup.mjs:23-29` | §3.3 Q4、§7.4 |
| MINOR-6 | W2 把整包陣列從 DB 搬到 Node 才刪 | **接受**：SQL 端 `JSON_REMOVE`；golden 比對 | `persistent_agent.cpp:5695-5703` | §7.3、§8.1 |
| MINOR-7 | bus 只保護終態，非終態可能倒退 | **接受**：B6 等級規則 | §1.4 已列出 Native 的狀態方向 | §1.4、§9.1 |
| MINOR-8 | 「UNCERTAIN 之後會改顯示終態」只在 TTL 內成立 | **接受**：文字改寫；另外讓 `pending()` 包含 UNCERTAIN，重連時再讀一次；結案由 K4 保證 | `gacha_draw.inc:141` | §7.2、§9.1 B3、§3.6 |
| MINOR-9 | 第一筆本來就是 GET；「Kafra 0 次 GET」不成立 | **接受**：`followCommand(first)`，用 POST 回應當第一筆；改完之後 Kafra 才真的是 0 次 GET command | `command-wait.mjs:17-19`；`kafra-ui.mjs:44-45、72`；`dashboard.mjs:4228` | §8.3、§9.2 C12、§10 |
| （第二輪 §3）現在就切 V2 | 不要單獨切；等 W2 之後跟 N3a-Q 共用一次重啟 | **接受** | — | §7.4、§12.2 |
| （第二輪 §3）reset 的 `waitForResetCommand` 是 1 秒迴圈 | — | **更正事實**：現在已經是 wake 驅動，每次 wake 讀一次，最多 12 秒；`pollInterval` 參數沒有被使用。結論（有上限）不變 | `dashboard.mjs:8902-8903`；`persistent-agent/stat-command-queue.mjs:3-22` | §6.4 |
| （派工）產品前提 | 三種狀態、服務流程每一步的推送 | **已核對**：三種狀態成立；四步流程表；發現 `app.js:9675` 外露「隔離」字樣，列入 W2-B | `app.js:6425-6449、9675`；`world-tree-return.mjs:184` | §6.4、§6.5 |

第一輪（19 項）的處理表見 `CMD_RESULT_CONTRACT-v0.2.md` §15。第二輪審查判定已解的項目，本版沒有再改動。
