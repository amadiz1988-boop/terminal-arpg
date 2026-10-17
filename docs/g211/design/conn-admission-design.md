# G8L-211 伺服器端連線准入設計 v4（處理第三輪審查；只設計，不實作）

## 白話摘要（12 行）
1. 第三輪審查說 v3 方向對，但有三處照字面做會出事。v4 三處都改了，9 個小問題也逐項處理（§9 處理表）。這是最後一輪設計，接著照 §10 的 PR 清單實作。
2. **聊天不會壞。** v3 讓連線不再載入聊天資料，改用推送算，但推送裡沒有「代理已啟用」這個欄位，聊天會全部被擋。v4 改成：第一次用到聊天（打開聊天、送出、表情、語音）時照現在讀 2 句，存起來之後沿用。
3. **閘門的「工作身分」不會外洩。** v3 用一種跟著程式流程走的標記來限制每個工作同時跑幾句 SQL，但沒說標記範圍，會被串流的常駐計時器帶走。v4 規定：標記只包住「確切的那段工作」，串流訂閱一定在標記外面跑；工作結束後標記自動失效，只有「被中止」才會擋 SQL。
4. **網頁只對閘門自己的「忙碌」照伺服器說的秒數等。** 資料庫塞滿（`DB_QUEUE_FULL`）那種 503 維持現在的「越等越久」。閘門的回應會帶一個標記，網頁看標記分辨。
5. 連線、F5、斷線重連、登入入口：一律只做 1 句「查 session」，不讀角色資料（同 v3）。
6. 閘門兩條隊、每個排隊請求有到期時間、每個工作有租期、閘門裡只准讀（同 v3）。閘門裡的逾時或中止，玩家看到的是「忙碌，幾秒後重試」，不是「錯誤」。
7. 打開網頁不改遊戲狀態（Q1，同 v3）；另外把客服代登時的稽核寫入也移出閘門。
8. 30 秒期限前的「最後一次重試」提早到剩 2.5 秒左右，留時間給伺服器送完整畫面，避免明明連上了還被踢回登入頁。
9. 同一個 IP 不再因為別人的過期 cookie 被限速：沒有 cookie 不算失敗，也不再用 IP 擋人；只記住「確定無效的 token」，同一個再來就直接拒絕、不查 DB。
10. 部署照「一次只上一項」：C1（網頁端，含登入頁忙碌文字）→ Q1 → E3 → B → C2。Q1 不再綁在 W2-A 後面；W2-A、W2-B 各自一項。
11. 人數上限 512 仍先不放大；M0 另外量「重啟後 2 秒內收到的完整畫面總量」。
12. **請你決定 1 件事（不急、不擋這批）**（§7.1）：二轉封測任務的自動推進時機。v3 說「選 A 跟現在一樣」不正確，v4 更正：現在是連線、F5、登入就會推進；這批之後只在「打開任務頁」時推進。

- 時間：2026-10-17 14:49（台灣時間）。執行者：Claude CLI，model=claude-opus-5-5，effort=high（依派工）。
- 輸入：v3（已另存 `DESIGN-v3.md`）、`DECISIONS.md`、第三輪審查 `rv-conn-admission-r3-20261017/REPORT.md`（MAJOR 3／MINOR 9）。
- 依據：唯讀工作樹 `E:/codex-task-data/main-ro/wt`，HEAD＝`6a66b61d2`（origin/main，含 #216、W1）。以下行號全部以這個工作樹為準。
- 沒有改任何產品檔，沒有 git 寫入、gh、curl。沒碰正式機和 DB，沒開瀏覽器，沒終止程序，沒動 Linear 或 CONTROL_LOG。只寫了本資料夾的 `DESIGN.md`、`DESIGN-v3.md`（v3 備份）、`done-v4.txt`。
- 標記：FACT＝讀程式碼確認過；INFERENCE＝推算；UNKNOWN＝沒量過。

---

## 0. v3 → v4 改了什麼

| 主題 | v3 | v4 | 對應審查 |
|---|---|---|---|
| 聊天能力 | 讀不到快取、有 mirror → 用 `chatInput` 算 | **不再用缺 `agentEnabled` 的輸入判斷**；第一次用到聊天時照現在讀 2 句，存成「聊天包」快取 | MAJOR-1 |
| 閘門情境範圍 | 沒定義；串流的票在 `subscribe` 回來後才還 | 只用 `run()` 包住確切工作；`subscribe` 與共用載入一律在情境外；`executeSql` 只對 `running` 生效、`aborted` 才拋錯；共用載入有自己的票 | MAJOR-2 |
| C1 照 RA 等 | 所有 503／429 只照 RA | **只對帶閘門標記（`x-ro-admission: 1`）的回應**只照 RA；其他 503／429（含 `DB_QUEUE_FULL`）維持 W1 的 max(退避, RA)；state-sse 429＋RA 30 那行併入 C1 | MAJOR-3 |
| 最後一次 | 剩餘期限－500 ms | 剩餘期限－2.5 秒（fullWaitMs 1.5 秒＋1 秒）－0～0.5 秒分散 | MINOR-1 |
| 每 IP 限速 | IP 失敗 30 次 → 擋該 IP 的未知 cookie | **拿掉 IP 限速**；沒 cookie／格式不符 0 句 SQL 不計數；只記「查過 DB 確定無效」的 token hash；每 token 3 秒 20 次；RA 上限一律 5 | MINOR-2 |
| 客服代登稽核 | 在閘門內 await | 不 await、在情境外送出；PASS #18 例外單獨計數 | MINOR-3 |
| 閘門內錯誤 | 沒定義（實際會回 500） | 1969、取得連線逾時、情境中止 → `503 CONNECT_ADMISSION_TIMEOUT`＋RA＋標記；最壞時間用 9 秒算 | MINOR-4 |
| 任務頁 503／讀取中 | client 不處理 | C1 內：照 RA 或下一次 full 再讀 1～2 次，不改燈號 | MINOR-5 |
| Q1 背景推進 | 結果不回快取 | 推進成功後把結果寫回任務包快取；測試敘述更正 | MINOR-6 |
| E3 epoch | 沒寫 undefined | epoch 是 undefined 的項目收到 full 一律作廢；共用載入出隊規則 | MINOR-7 |
| PR／部署順序 | Q1 綁 W2-A；(W2-A＋W2-B) 一次部署；登入頁忙碌文字在 C2 | Q1 不綁 W2-A；每項單獨部署；登入頁忙碌文字移到 C1；建議部署 C1 → Q1 → E3 → B → C2 | MINOR-8 |
| 512 量法 | 持續速率 | 加量重啟後 2 秒內 full 總量；放大前提寫明 N＝1024；退路先寫下 | MINOR-9 |
| 實作清單 | 無 | 新增 §10：每個 PR 的檔案、改前 FAIL／改後 PASS 測試、隔離環境量測 | 派工第 4 項 |

---

## 1. 成本模型（同 v3，只列 v4 更正）

### 1.1 冷資料到底被誰用（FACT，新 main；同 v3）

`connectionObservationCache` 的 load（dashboard.mjs:7401-7414）一次讀 6 組：world、onboarding、eden、questRuntime、rollout、reset。

| 讀的地方 | 實際用到哪些欄位 | 位置 |
|---|---|---|
| `/api/state` 沒有角色 | `world` | dashboard.mjs:11048-11053 |
| `/api/state?view=entry`（進遊戲，`app.js:9132`） | `world` | dashboard.mjs:11066-11119 |
| `/api/state` lean，或 full 但 interest 不是任務頁（`projectionOnly`） | `world` | dashboard.mjs:11062-11065、11153-11162 |
| `/api/state?view=full&interest=QUEST_PAGE`（只有任務頁，`app.js:5411`、`10468`） | world、onboarding、eden、questRuntime、rollout | dashboard.mjs:11251-11430 |
| `/api/status-reset-info` | reset | dashboard.mjs:11983-11989 |

- `world` 來自 `publicWorldHealth()`（`ops/ro-stack/dashboard/public-world-health.mjs:45-68`；v3 少寫一層 `dashboard/`，已更正）：全程序共用、1 秒快取、同時只跑一次。

### 1.2 聊天能力的讀取點（v4 新增，FACT）

`connectionChatCache`（dashboard.mjs:7415-7431）在 connect 時讀 2 句：`readAgentStateRow`＋`readPersistentAgentLiveStatusView`。用到它的地方：

| 呼叫 | 位置 |
|---|---|
| `GET /api/social`（聊天 feed＋能力顯示） | dashboard.mjs:11574-11577 |
| 聊天送出 `submitPublicChat` | dashboard.mjs:7435-7443 |
| 表情 `submitEmotion` | dashboard.mjs:7352 |
| 語音 | voice-message-service.mjs:64 |

- `GET /api/social` 由 `loadSocialOnce` 打，時機是進遊戲、`pageshow`（每次載入頁面都會觸發）、「在這裡繼續」、自己送出成功後（app.js:9543、10531、5112、10321）。**自動重連不會打**（app.js:4439-4441 的註解列了 reconnect，但 resubscriber 路徑沒有呼叫，INFERENCE，M0 用計數確認）。
- `chatInput`（dashboard-push-read-model.mjs:65-72）只把推送的 `rev／owner／own／mode／resident` 疊在 baseline 上；Native frame 本身**沒有** `agentEnabled` 對應欄位（同檔第 11 行 delta 只認這 5 個鍵）。`publicChatCapability` 要求 `stateRow.agentEnabled === true`（public-chat-contract.mjs:114-116）。所以「沒有 baseline 只用推送」一定判成 `CAPABILITY_NOT_NATIVE`，`submitPublicChat` 回 409（dashboard.mjs:7440-7443）。這是 MAJOR-1 的根因。

### 1.3 v4 之後每種請求的 SQL（INFERENCE，M0 要量）

| 請求 | main 現在 | v4 |
|---|---|---|
| state-stream（新分頁、F5、resume 重連） | 1＋約 17～20（含寫入／派工） | **1**（discord 檢查時 2） |
| `/api/session?view=entry`（登入、導回登入頁） | 1＋約 17～20＋處理程式約 5 句 | **1＋約 5** |
| `/api/state?view=entry`（進遊戲） | 0（吃 connect 載好的） | 約 1～2 |
| `/api/state` lean／非任務頁 | 0 | 不變 |
| 任務頁 full | 0 | 第一次約 14～17 句；之後 0 |
| 重置資訊 | 0 | 第一次 1 句；之後 0 |
| `GET /api/social`、聊天、表情、語音 | feed 的句數；能力 0（connect 已載） | feed 的句數＋**第一次 2 句**（聊天包），之後 0。每次載入頁面總句數 ≤ main（main 在 connect 已經付這 2 句） |

---

## 2. 對照 rAthena／roBrowser（同 v3，不重寫）

見 `DESIGN-v3.md` §2。v4 沒有新增參考。

---

## 3. 設計

### 3.1 E3：所有 connect 都不載入，只在畫面真的要用時才讀

**規則**

| 呼叫 | v4 行為 |
|---|---|
| `/api/session?view=entry`、`/api/state-stream`（有沒有 resume 都一樣）、`/api/combat-stream` | 只跑 `connectAccount`。**不載入、也不標記任何快取**（聊天包也不載） |
| `/api/state` 沒有角色、entry、lean、非任務頁 full | `world` 改成直接 `await publicWorldHealth()`，不碰角色快取 |
| `/api/state?view=full`（任務頁） | 讀「任務包」快取（onboarding、eden、questRuntime、rollout）。沒有或已作廢 → 經慢速隊 C 載入（§3.2） |
| `/api/status-reset-info` | 讀「重置」快取（1 句）。沒有 → 經快速隊 H 載入 |
| `GET /api/social`、聊天送出、表情、語音 | 讀「聊天包」快取。沒有 → **照現在讀 2 句**（`readAgentStateRow`＋`readPersistentAgentLiveStatusView`），不經閘門，同一個帳號＋角色同時只讀一次，結果存起來；之後每次用 `chatInput(account, baseline)` 把推送的 rev／owner／own／mode／resident 疊上去（MAJOR-1） |
| 沒登入、或沒有角色 | 不載入任何包，照現在直接回 |

**聊天包（MAJOR-1）的細節**
- **一定要有 baseline 才判斷能不能送。** `chatInput` 只在 baseline 存在時使用；讀不到快取時先載入，不准用「沒有 baseline 的 chatInput」判斷。單元測試把「無 baseline 直接判斷」當失敗（變異測試：把 `agentEnabled` 從 baseline 拿掉 → 測試必須抓到 409）。
- **為什麼不經閘門**：聊天送出經 #216 的冪等快取，拒絕結果會用同一個 commandId 保留 120 秒（item-action-admission.mjs:33-48），被閘門回 503 會卡住（r2 MINOR-1）。`GET /api/social` 也不經閘門：它本來就有 feed 的 SQL 不經閘門，聊天包只是把 main 在 connect 已經付的 2 句移到這裡，總量不增加。
- **算進 R**：M0 量 S6（F5 風暴，每頁 `pageshow` 都會打 `/api/social`）時 `/api/social` 的同時句數最大值，算進「不經閘門的同時句數」R。如果超過 R：退路是讓 `GET /api/social` 的聊天包載入走快速隊 H，排不到時回能力「讀取中」（不擋送出路徑）。這批先不做，等數字。
- **壽命**：跟任務包同一套規則（released 沒人持有就刪、gone 刪、epoch 不同作廢、閒置清除）。`agentEnabled` 的新鮮度跟 main 一樣：main 是「最近一次 connect 讀的」，v4 是「最近一次沒人看之後第一次用到聊天時讀的」。

**快取項目的壽命（任務包、重置、聊天包共用）**
- 因為 connect 不再載入，`admissions`、`generation`、`subscribedGeneration`、`claim()` 全部刪掉（push-read-model.mjs:82-131 大幅簡化；dashboard.mjs:10649-10650 的兩行 claim 也刪掉）。
- **released**：這個角色沒有任何 viewer 持有時刪除（持有判斷查 broker 的 `byCharacter`，記憶體查詢；broker `close()` 先移除 `byCharacter` 再 detach，順序已由審查確認，state-sse.mjs:395-405）。
- **gone**：一律刪除。
- **epoch（MINOR-7-1）**：載入開始時記下 `relay.mirror(cid)?.epoch`。
  - 開始時 mirror 是 null（重連中），記下的是 undefined。**epoch 是 undefined 的項目，收到任何 full 一律視為「不同 epoch」→ 作廢**；如果是載入中收到 full，就丟掉這次結果。現有 `if (entry.epoch && …)`（push-read-model.mjs:117）這個寫法會跳過 undefined，要改成 `entry.epoch === undefined || entry.epoch !== event.epoch`。
  - 載入完成時，現在的 mirror epoch 跟開始時不同，或載入期間收到 full，就丟掉結果重讀 1 次；第二次還是不一致就回「讀取中」形狀，不無限重讀。
- **閒置清除**：每次新增項目時檢查最舊的 2 筆，「沒有 viewer 持有且閒置超過 60 秒」就清掉。不加計時器。總大小上限 32 MB。
- **推送覆蓋欄位**：重讀完成時，只丟掉「重讀開始之前」收到的 service／reset 推送；開始之後收到的保留。
- **共用載入的等待者（MINOR-7-2）**：同一個包同時多個讀共用一個載入。載入有自己的票（§3.2「情境範圍」第 4 點），不屬於任何一個請求。等待者離開（response close）只減計數；**計數歸 0 而且還在排隊**才出隊、不跑 SQL；已經在跑就讓它跑完（有租期上限）並存起來給下次用。

**改的檔**：`dashboard-push-read-model.mjs`（簡化 baseline、持有判斷、epoch 規則、拆成任務包／重置／聊天包三個快取）、`dashboard.mjs`（`sessionAccount` 不再呼叫 cache.connect；`/api/state` 各分支改讀 `publicWorldHealth()`；聊天讀取先載入；刪 claim）。

### 3.2 B：兩條隊的閘門，有時間上限

新增 `ops/ro-stack/connect-admission.mjs`（純邏輯，可以單元測試）。dashboard.mjs 只做接線。

#### 第 0 段：不碰 DB 的檢查（`resolveRequestAccount` 的 connect 分支，dashboard.mjs:10079-10088）

1. **功能開關提前**：state-stream 的 rollout `enabled/delta`、`delta=1`、relay 存在（dashboard.mjs:10641-10643；原位置保留當最後防線）。不合格 → 409。
2. **cookie 與 token（MINOR-2，取代 v3 的每 IP 限速）**：
   - **沒有 cookie，或格式不符**（跟發 token 的長度／字元集不一致）：照現在走「沒登入」回應，0 句 SQL，**不計數、不限速**（它本來就沒有東西要保護）。
   - **確定無效的 token**：`connectAccount` 查過 DB 回「沒有帳號」時，把 token hash 記進一個小 LRU（上限 10,000 筆、10 分鐘過期，寫入時順便清舊的，不加計時器）。同一個 hash 再來 → 直接走「沒登入」回應，0 句 SQL。
   - **不再用 IP 擋人**。同 IP 後面的未知 token（例如 Dashboard 剛重啟、sessionCache 全空）一律照常進閘門。隨機 token 洪水的成本是每個 1 句主鍵 SELECT，跟正常玩家一樣受閘門 FIFO 與預算限制；更上層的防護交給 Cloudflare。
   - **每 token**：sessionCache 有的 cookie，3 秒最多 20 次（＝5 × 每帳號 4 個名額；同帳號 4 個分頁一起 F5，session entry＋串流各 1 次＝8 次，不會被擋）。超過 → 429、Retry-After 3、帶標記。
   - **Retry-After 上限一律 5 秒**（所有閘門與第 0 段的回應）。
3. **人數上限**：viewers ≥ 上限時，用角色判斷豁免：sessionCache 查得到這個 cookie 的 characterId，而且現有 viewer 裡有「optIn 且同 characterId」的（state-sse.mjs:160 `replaced` 同一條規則）→ 放行。否則 → 503、Retry-After 5、帶標記，0 句 SQL。sessionCache 查不到 → 進閘門，`connectAccount` 後再查一次。
4. **帳號預檢**：sessionCache 有這個帳號時，每帳號 4 條（扣掉會被接手的）、taken。→ 429、Retry-After 2、帶標記，或 taken。
5. **事件迴圈、heap**：只記錄，不擋人。

#### 閘門標記（MAJOR-3）

- 閘門與第 0 段產生的**每一個** 503／429 都帶：標頭 `x-ro-admission: 1`，body `code` 以 `CONNECT_ADMISSION_` 開頭（`_QUEUE`、`_TIMEOUT`、`_CEILING`、`_ACCOUNT`、`_RATE`）。
- 其他來源的 503／429 **不帶**，例如 `DB_QUEUE_FULL`（dashboard-query-monitor.mjs:28-31，`retry-after: 1`）、#216 指令守門。
- client 讀標記的位置：`StateEventSource` 已經在 `!response.ok` 時讀 headers（state-delta.js:153-157），加讀 `x-ro-admission`；`api()`（app.js:1612-1622）同樣加讀。C1 只對有標記的回應「只照 RA」（§3.5）。

#### 第 1 段：兩條隊（快速隊 H、慢速隊 C）

| 隊 | 誰走這條 | 每個工作的同時句數 w | 預算 | 排隊到期 | 租期 |
|---|---|---|---|---|---|
| **H 快速隊** | state-stream／combat-stream 的 `connectAccount`、`/api/session?view=entry` 的處理程式（含 connectAccount）、重置資訊載入 | **1** | B_H＝32 | 串流 5 秒；登入入口 4 秒；重置資訊 4 秒 | 5 秒 |
| **C 慢速隊** | 任務包載入 | **4** | B_C＝16（同時 4 個） | 8 秒 | 8 秒 |

- 兩條隊各自嚴格先到先服務。H 永遠不會排在 C 後面。
- **預算**：B_H＋B_C ≤ P＋Qd－R。預設 P＝8、Qd＝64、R＝24 → 48＝32＋16。R 由 M0 量「不經閘門的同時句數最大值」（含 `/api/social`，§3.1）再定。啟動時檢查不等式，不成立就用預設值並記 log。`RO_CONNECT_GATE_HOT`、`RO_CONNECT_GATE_COLD` 可覆寫。
- **w 由執行期強制**：用 `AsyncLocalStorage` 帶「閘門工作情境」，`executeSql`（dashboard.mjs:1200-1223）看到 `running` 的情境時，先拿情境裡大小為 w 的小號誌，才送出 SELECT。範圍規則見下一小節。

#### 情境範圍（MAJOR-2）

FACT：`subscribe()` 最後呼叫 `this.start()`（state-sse.mjs:201），broker 沒有 viewer 時會在這裡建立 tick 與心跳兩個 `setInterval`（state-sse.mjs:416-425），最後一個 viewer 離開才清（408）。Node 的 `AsyncLocalStorage` 會跟著 `setInterval`／`setTimeout`／Promise 往下傳。所以只要 `subscribe` 在某張票的情境裡被呼叫，broker 之後每一次 tick（fingerprint SQL）、心跳、flush 都會帶著那張票。

規則：
1. **只用 `als.run(ctx, fn)` 包住確切的工作**，不用 `enterWith`：
   - 串流：`await gate.run('H', () => connectAccount(request))`。`run` 回來時票就還了；`subscribe` 寫在 `await` 之後，本來就在呼叫者的情境（外面）。
   - 登入入口：`/api/session?view=entry` 的處理程式本體。
   - 任務包、重置的**載入函式本身**（不是讀者的請求）。
2. **會啟動常駐計時器或共用 single-flight 的呼叫，一律包 `als.exit(() => …)`**（防呆，就算以後有人把它挪進情境裡也不會外洩）：`stateSseBroker.subscribe`、`combatSseBroker` 的訂閱、`publicWorldHealth()`、`noteWebActivity`、客服稽核寫入（MINOR-3）、Q1 的背景推進。
3. **`executeSql` 只認 `running`**：
   - `running` → 套號誌、套 `max_statement_time` 前綴；
   - `released`（工作已結束，情境被某個遺留的非同步工作帶出去）→ **當作沒有情境**，照常執行，另記 `leakedContext` 計數（驗收應為 0，不為 0 就要查是哪裡漏包 `exit`）；
   - `aborted`（租期到期）→ 拋 `CONNECT_ADMISSION_TIMEOUT`。
4. **共用載入有自己的票**：第一個讀者發現沒有載入時，在 `als.exit` 裡呼叫 `gate.submit('C', loadFn)`，閘門自己建情境、自己 `run`；讀者只 `await` 共用的 promise，再各自加上自己的回應期限。任何一個讀者斷線或逾時都不會讓載入失敗；所有讀者都離開而且還在排隊才出隊（§3.1 共用載入的等待者）。
5. 測試：Dashboard 剛啟動、broker 沒有 viewer 時，經閘門連進第一個串流；之後在 broker tick 與心跳裡 `als.getStore()` 必須是 undefined；讓那張票的租期到期後，fingerprint 查詢照常成功；`leakedContext`＝0。

**時間上限（同 v3，不是輪詢）**
1. **每個排隊請求一個到期計時器**：進隊時 `setTimeout(到期, deadline)`（`unref`），放行時 `clearTimeout`；到期時出隊、回 503＋標記，Retry-After 照估計值。先例：broker `loadTimeoutMs`（state-sse.mjs:74、575）。
2. **每個在跑工作一個租期**：到期時先把 w 還給預算、記 `leaseExpired`；把情境標成 `aborted`，`executeSql` 不再送新句子；已送出的最多 w 句由 DB 上限保證結束；工作之後真的結束時不重複還權重。
3. **閘門內只准 SELECT，而且由 DB 設上限**：
   - 閘門情境裡送出的 SELECT 改用 `SET STATEMENT max_statement_time=2 FOR <SELECT>`。前綴要在 `sql()` 依 `/^\s*SELECT\b/` 分流之後才加（dashboard.mjs:1229）；`queryText` 的唯讀判斷（dashboard-db.mjs:117）也用加前綴之前的文字。
   - 情境裡出現非 SELECT：不進號誌，照常走序列佇列，記一次 `gatedWrite`；單元測試把它當失敗。Q1＋MINOR-3 之後，閘門裡不會再有寫入。
4. **最壞情況（MINOR-4 更正）**：唯讀查詢遇到 `ETIMEDOUT`／`ECONNRESET` 會重試 1 次（dashboard-db.mjs:117-118），所以單句最壞是 2×(取得連線 2.5 秒＋執行 2 秒)＝**9 秒**，不是 v3 寫的 4.5 秒。一個卡住的工作最多佔預算「租期」那麼久，之後最多再超量 w 句 × 9 秒。另外，取得連線逾時後，mysql2 內部的排隊項目要等到拿到連線才釋放（dashboard-db.mjs:102-105），會暫時佔 `queueLimit`。R 要留這兩個量；B 驗收時 `leaseExpired` 必須是 0（S9 除外）。

**閘門內錯誤怎麼回（MINOR-4）**
- 閘門工作裡的三種錯誤：MariaDB 1969（`max_statement_time`）、`DB_POOL_ACQUIRE_TIMEOUT`、情境 `aborted`，在 `gate.run` 的出口統一轉成 `HttpError(503, 'CONNECT_ADMISSION_TIMEOUT', retryAfterSec)`，並帶標記。外層 catch 已會補 `retry-after`（dashboard.mjs:12095-12097），標記標頭由 `HttpError` 帶的 headers 補。
- 其他錯誤照舊（例如真的程式錯誤仍是 500，不偽裝成忙碌）。

**冷工作的逾時與序列寫入佇列（同 v3）**
- 寫入不能加逾時（dashboard-db.mjs:91-92），序列佇列全域唯一。所以把寫入移出閘門：Q1 之後任務包只剩 SELECT；需要推進的那一步在權重歸還之後、在 `als.exit` 裡做。
- 客服代登的寫入（MINOR-3）：`connectAccount` 遇到客服 session 時 `await recordSupportUsed`（web-auth-session.mjs:101 → dashboard.mjs:5057-5073）；過期時 `await` 一句 UPDATE＋一句 INSERT（web-auth-session.mjs:64-71）。v4 改成**不 await**，在 `als.exit` 裡送出（過期時 UPDATE 後接 INSERT，順序保留在同一條 promise 鏈裡），失敗只記 log（現在本來就 `.catch(() => {})`）。這兩句都是稽核紀錄，不是遊戲狀態；`invalidate(hash)` 照舊同步執行。

**等待估計（同 v3）**
- 每條隊記「每秒完成的權重」移動平均（工作結束時更新）。估計等待＝前面權重總和 ÷ 每秒完成權重；沒有樣本時用 M0 預設值。估計超過到期 → 立刻回 503＋標記。
- Retry-After＝clamp(ceil(估計秒數), 1, 5)。

**排隊的其他規則**
- 隊伍長度上限：H＝2 × 人數上限（預設 1024）；C＝64。滿了回 503＋標記。
- **排隊中 client 斷線**：`response.once('close')`＋`!response.writableEnded`（同 state-sse.mjs:197）。單一請求的票：出隊、清計時器、不跑 SQL。共用載入：見 §3.1。
- **登入入口的票什麼時候還**：#216 的 `dispatch()` 外層 try/finally（dashboard.mjs:12082-12097 一帶），處理程式回來就還。
- **串流的票**：`gate.run` 只包 `connectAccount`，回來就還；之後的第 2 段檢查與 `subscribe` 在情境外（MAJOR-2）。
- **`notAfter`（C1 之後；MINOR-1）**：client 送的 `notAfter`＝「最晚要在幾毫秒內被放行」（client 已扣掉等 full 的時間，§3.5）。伺服器只拿它**縮短**到期：min(到期, notAfter)，最少 200 ms；不拿來排優先，不用信任 client。

#### 第 2 段：connectAccount 之後的檢查（同 v3）
- sessionCache 本來沒有這個帳號時，每帳號 4 條、taken、人數上限（用角色豁免）在這裡再查一次。被拒的只白做 1 句。回應帶標記。

#### 其他一起做的小改動

| 改動 | 內容 |
|---|---|
| 每帳號計數 O(N) | `Map<accountId, count>`，subscribe／close 時加減 |
| noteWebActivity 合併寫入 | 收集成一個 Set，序列佇列輪到時一次 `UPDATE … WHERE account_id IN (…)`（最多 500 個）。在 `als.exit` 裡 |
| 拿掉 allSettled | 冷載入失敗不保留部分結果 |
| 512 可設定 | `RO_SSE_MAX_VIEWERS`，預設 512 |

（v3 列在這裡的「state-sse.mjs:167 429＋30 → 2／5」移到 C1，MAJOR-3。）

#### 觀測（併在 B，同 v3，加 v4 計數）
- 准入：各種拒絕次數（含 `badTokenRemembered`、`ceilingExemptByCharacter`）、`rejectedBeforeSql`、`rejectedAfterConnect`。
- 閘門（H、C 各一份）：隊伍長度最大值、排隊等待 p50／p95／max、到期 503 次數、租期到期次數、`gatedWrite`、**`leakedContext`**、**`admissionTimeout503`（1969／取得連線逾時／中止各自計數）**、每秒完成權重、FIFO 違反次數。
- DB、事件迴圈、快取、Native：同 v3（`DESIGN-v3.md` §3.2 觀測）；快取多一組聊天包的載入／作廢次數。

### 3.3 人數上限：先不放大（同 v3，加 MINOR-9）

風險、判斷式、策略同 v3（`DESIGN-v3.md` §3.3）：量 Dashboard 收 relay 的總位元組每 100 ms 尖峰 B100_max、Node 最長停頓 t_stall、Native drop；安全條件 B100_max × (t_stall ÷ 0.1) × 2 ≤ 384 KiB；B 只把 512 改成可設定。

**v4 新增（MINOR-9，不擋實作）**
1. **重啟時的一次性堆積**：S2／S3 時每個 viewer 連回來都讓 relay 送 SUB，hub 回一個完整 full（含背包）。M0 另外記「重連後 2 秒內收到的 full 總位元組」和每個 full 的大小分布（p50／p95／max）。判斷：同一時間在 hub 緩衝排隊的 full 總量要 ≤ 384 KiB 的一半（安全係數 2）。
2. **代理指標的限制**：Dashboard 端量到的位元組是 kernel socket 緩衝之後的，看不到 Native 端的排隊量。真正的判斷要等 N7 的 Native 計數；這批只當代理指標。
3. **放大到 1024 的前提**明寫 N：S2／S3 在 **N＝1024** 連跑 3 輪，relay 整條重連＝0（PASS #12）。
4. **退路先寫下（這批不做）**：relay 對 SUB 做節流（例如同時在途的 SUB 上限，等 full 回來才送下一批），或 hub 對 full 做分批。條件不成立時另開卡。

### 3.4 Q1：打開網頁不改遊戲狀態（獨立 PR）

改法 1～3、5 同 v3（`DESIGN-v3.md` §3.4）：`peekPublicState` 讀取不 INSERT；`JobQuestService.project` 只算不存不派；連線／登入／進遊戲／一般畫面完全不觸發；玩家按的任務按鈕照舊。

**改法 4（任務頁的推進）v4 更新（MINOR-6）**
- 任務頁 full 讀完、閘門權重歸還之後，如果 `project` 的結果顯示「狀態有變」或「應該自動派工」，而且 `isSecondJobClosedTestAuthorized(account)` 為真，才在 `als.exit` 裡跑原本的 `reconcile(identity)`（寫入＋派工）。同一角色同時只跑一個；失敗只記 log。
- **推進成功後，用 `reconcile` 回傳的狀態更新任務包快取的 `questRuntime`**（同 epoch 才寫；epoch 已變就把項目標成作廢）。這樣封測玩家下一次讀任務頁看到的是推進後的 revision，按任務按鈕帶的 `expectedRevision` 跟 DB 一致，不會一直 409（dashboard.mjs:11034-11035）。
- 這次回應本身仍是 `project` 的結果（推進前）。玩家下一次讀任務頁（或按按鈕後的回應）才看到推進後的狀態。

**測試（v4 更正敘述）**
- 所有觀看路徑（session entry、state entry／lean／非任務頁 full、三種串流 connect、重置資訊、`/api/social`）跑完：非 SELECT＝0、PA 指令＝0（例外單獨計數：網頁在線 UPDATE、客服稽核 INSERT／UPDATE）。
- 未授權帳號打開任務頁：同樣是 0。
- 授權帳號打開任務頁：狀態有變時才寫入，且只寫一次。
- **沒派工時**，`project` 跟 `reconcile` 對同一份輸入產生一樣的顯示結果；**有派工時**，下一次讀任務頁看到的是派工後的 revision。
- 授權角色自動推進後按一次任務按鈕 → 不是 409。

**檔案**：`dashboard.mjs`、`quest-runtime/service.mjs`、`quest-runtime/job-quest-service.mjs`。跟 W3a、W2-B 沒有重疊；跟 W2-A、E3、B 只有 dashboard.mjs 不同段落的文字衝突（後合併的 merge main）。**不依賴 W2-A**（MINOR-8）。

### 3.5 網頁端：C1 和 C2

**C1（小，最先部署；處理 MAJOR-3、MINOR-1、MINOR-5、MINOR-8 的一部分）**

1. **只對有標記的回應只照 RA（MAJOR-3）**：
   - 回應帶 `x-ro-admission: 1`（閘門的 503／429）→ 等待＝RA×(1＋0～50%)，不跟退避取較大值。
   - **沒有標記**的 503／429（`DB_QUEUE_FULL`、#216 等）→ 維持 W1：max(退避, RA×1～1.5)（state-delta.js:403）。
   - 網路錯誤 → 照 W1 退避。
   - 結果：B 上線之前，沒有任何回應帶標記，C1 對 503／429 的行為跟 W1 完全一樣，不會出現「每 1～1.5 秒固定重打」的風暴。
2. **state-sse.mjs:167 那一行併進 C1**：每帳號上限 → `429`、Retry-After **2**；全域上限 → `503`、Retry-After **5**（現在兩者都是 429＋30）。這兩個回應在 C1 **不帶標記**（標記由 B 加），所以照 W1 的 max(退避, RA) 等，不會被要求等 30～45 秒。
3. **429 的 RA 也傳進重試**：`app.js:5388` 改成 `connectionDropped(error?.retryAfterMs ?? 0, {admission: error?.admission})`；`StateEventSource` 與 `api()` 對 503、429 都解析 Retry-After，並讀 `x-ro-admission`。
4. **期限前一定再試最後一次（MINOR-1）**：
   - 鎖畫面只在收到 full（app.js:5298）或 degraded（app.js:5136）時解除；degraded 要等 `fullWaitMs`＝1.5 秒（state-sse.mjs:79）。光是 HTTP 被接受不會解除鎖。
   - 所以下一次等待不超過「剩餘期限 − 2.5 秒（fullWaitMs＋1 秒）− 0～0.5 秒分散」；算出來 ≤ 0 就不再排（交給期限）。分散是為了 N 個同時斷線的分頁不要在同一個毫秒打最後一次。
   - `createConnectionLock` 提供 `remaining()`；`createResubscriber.start(retryAfterMs, {notAfter, admission})`。
   - 串流 URL 帶 `notAfter`＝剩餘期限 − 1.5 秒（等 full 的時間）− 0.2 秒（網路）。伺服器用它縮短排隊到期（§3.2）。
5. **任務頁 full 遇到忙碌或「讀取中」（MINOR-5）**：任務頁 full（app.js:5410-5412、10468）拿到有標記的 503 → 照 RA 再讀一次；拿到 `pushPending`／「讀取中」形狀 → 等下一次 full 推送後再讀一次。最多 2 次，不加計時器輪詢；**不改 `#worldLamp`**（現在 `refreshOnce` 非登入錯誤會設成「無法連線」，app.js:8949-8953，這兩種情況要跳過）。
6. **登入頁忙碌文字（MINOR-8，從 C2 移來）**：登入請求或 `enter()` 拿到 503／429 → 登入頁顯示「伺服器忙碌，請稍後再登入」（DECISIONS 已定的文字），**不顯示「無法連線」、不把狀態燈變紅、不切成要輸入密碼**（app.js:11354-11360 分流：503／429 不算 `serverDown`）。這段不依賴 W2-B／W3a，也不碰 `service-push.mjs`。
- 為什麼 C1 最先：它對伺服器沒有依賴（標記要 B 才有，沒有標記時行為＝W1），先上可以馬上得到「最後一次」、RA 30 的修正、登入頁忙碌文字，而且 E3 的「讀取中」形狀上線前，client 已經會處理。

**C2（W2-B、W3a、B 都合併後）**：
1. 最後一次失敗是有標記的 503／429，或收到 Native `reject` → 鎖畫面「伺服器忙碌，自動重試中（第 N 次）」。網路錯誤和沒有標記的 503 → 照舊「重新連線中」。
2. 期限到、最後一次是忙碌 → `/?disconnected=busy`，登入頁「伺服器忙碌，請稍後再登入」。只改 `connectionLock.onTimeout`（app.js:5177）；`stateStreamWaiting.onTimeout`（app.js:5137-5141）維持 `disconnected=1`。
3. 服務頁改用 `StateDelta.StateEventSource`，才讀得到狀態碼；`reject` 當忙碌。
4. `service-push.mjs:44` 照 v3 §5.3 拆三個 listener（`DESIGN-v3.md` §5.3，規則不變）。
5. 期限 30 秒不延長；不新增任何重抓計時器；附 `check-no-state-polling` PASS。

---

## 4. 每一項的成本、風險、檔案

| 項目 | N=1 | N=100 | N=1000 | 主要風險 | 改的檔 |
|---|---|---|---|---|---|
| M0 | — | — | — | 只在隔離環境 | 任務資料夾 harness |
| C1 | 無 | 同 W1（B 前沒有標記） | 期限前一定有一次「來得及收 full」的嘗試；429 不再等 30 秒 | 改到 W1 剛合併的程式 | state-delta.js、app.js、state-sse.mjs（1 行） |
| Q1 | 任務頁第一次讀不再寫 | 看網頁的寫入 → 0 | 重啟／風暴時的寫入與派工 → 0 | 封測二轉推進時機改變（§7.1） | dashboard.mjs、quest-runtime/service.mjs、job-quest-service.mjs |
| E3 | 登入少約 61 ms；任務頁第一次讀多約 70～90 ms；第一次用聊天多 2 句 | 每次連線 1 句 | 導回登入風暴每分頁約 6 句輕查詢 | epoch、持有判斷、聊天包要測 | dashboard-push-read-model.mjs、dashboard.mjs |
| B | 多 <0.1 ms 的記憶體檢查 | DB_QUEUE_FULL 0 | 卡住的工作不拖垮重連 | 情境範圍（`leakedContext`）；`max_statement_time` 前綴位置 | 新 connect-admission.mjs、dashboard.mjs、state-sse.mjs、web-auth-session.mjs |
| C2 | 無 | 忙碌時誠實顯示 | 同左 | 玩家看得到的文字（已決定） | app.js、state-delta.js、service-push.mjs、服務頁 |

---

## 5. PR 拆分與部署順序（處理 MINOR-8）

### 5.1 現況（同 v3）
- W1 已在 main（6a66b61d）。W2 合約 §12.2 還寫「W1（審查中）」，要另外更新（中控）。
- W3a（`fix/G8L-211-gone-not-disconnect`，進行中；INFERENCE）改 app.js:5299-5302、service-push.mjs:44、pa-notify-relay.mjs、可能 state-delta.js。
- W2-A／W2-B 實際進度 UNKNOWN。

### 5.2 合併的先後（只有同檔的才有先後）

```
M0（不改程式；W3a 前後各跑一次）
C1 ──────────────┐
Q1 ── E3 ────────┼→ B → C2（另需 W2-B、W3a 已合併）
W3a、W2-A、W2-B 與上面沒有硬依賴；同檔衝突由後合併者 merge main
```

- **Q1 不綁 W2-A**（MINOR-8）：只有 dashboard.mjs 不同段落的文字衝突，先合併的先上，後合併的 merge main（AGENTS：不 rebase 已推送分支）。
- **E3 在 Q1 之後**：E3 把任務包載入改到「打開任務頁才讀」，Q1 先把寫入拿掉，E3 才不會把寫入帶進後面的閘門。
- **B 需要 C1、Q1、E3 都已部署**：B 會開始送標記（需要 C1 的 client 規則）、閘門內不能有寫入（需要 Q1）、connect 只剩 1 句（需要 E3，否則 H 隊權重 1 不成立）。
- C1 與 W3a、W2-B 同改 state-delta.js／app.js：後合併的 merge main。

### 5.3 部署順序（單項部署：一次只上一項）

| 順序 | 項目 | 生效方式 | 前提 |
|---|---|---|---|
| 1 | **C1** | 重啟 Dashboard（state-sse.mjs 一行）＋前端檔 | 無 |
| 2 | **Q1** | 重啟 Dashboard | 無 |
| 3 | **E3** | 重啟 Dashboard | Q1、C1 已上線且穩定 |
| 4 | **B** | 重啟 Dashboard | C1、Q1、E3 已上線且穩定 |
| 5 | **C2** | 前端檔（服務頁同） | B、W3a、W2-B 已上線 |

- W3a、W2-A、W2-B 各自是一項部署，由各自負責人排進上面的空檔；**W2-A 與 W2-B 不合併成一次部署**（MINOR-8）。如果 W2 的兩部分必須同時生效，那它們應是同一個 Linear 項目、同一個 PR；否則分兩步。這由 W2 負責人決定，本設計不假設。
- 都不用改環境變數（預設值不變）。調 `RO_DB_QUEUE_LIMIT`、`RO_SSE_MAX_VIEWERS`、閘門預算要另外當一項部署，附量測數字。
- 每個 PR 一個 Linear 任務、一條分支，由中控建立（§10）。

---

## 6. 驗收方式

### 6.1 M0：不改程式的量測（隔離環境）
- 環境：`E:/codex-task-data/g211-reconnect-bench-20261017`（自起停 3308 DB、Native 真 exe、Dashboard、headless 瀏覽器；`trace-server.mjs` 擋正式機 port，沒看到 `guard_installed` 就停）；1000 個 is_test 角色；新寫 `sse-herd.mjs`，直接載入被測的 `state-delta.js` 決定重連時間。3308 用 `--performance-schema=ON` 量每種語句的 q。
- 基準跑在含 W3a 的 main 上；W3a 之前先跑一次當對照。
- 要量的（v3 的 1～7，加 v4 的 8～10）：
  1. T_boot：Dashboard 從啟動到 listen，再到 relay 連上 hub。
  2. 不經閘門的同時句數最大值（wake 讀、broker 載入、C8 GET、玩家指令、lean 讀、聊天、**`/api/social`**），在 S5、S6、S8 下量 → 定 R。
  3. 同 IP 200 分頁重啟（S11）。
  4. 任務包限制同時 4 句後的 L。
  5. relay 總位元組每 100 ms 尖峰、t_stall。
  6. 每個排隊請求的記憶體、每 viewer 記憶體 m。
  7. 登入入口處理程式與 `/api/state?view=entry` 的實際句數。
  8. **（v4）重連後 2 秒內收到的 full 總位元組、每個 full 的大小分布**（MINOR-9）。
  9. **（v4）自動重連路徑是否打 `/api/social`**（§1.2 的 INFERENCE）。
  10. **（v4）W1 在 S1～S3 回登入頁的分頁數**，當 C1 的對照基準（MAJOR-3）。
- 重啟兩種都跑：SIGTERM、強制結束。禁止碰正式機。大量日誌測完只留摘要。

### 6.2 情境（每格 3 輪取中位數；N＝1／100／500／1000）

S1～S10 同 v3（`DESIGN-v3.md` §6.2）。v4 更新：

| # | 情境 | 怎麼做 |
|---|---|---|
| S11（改） | 同 IP 重啟 | 200 個分頁帶同一個 cf IP 標頭跑 S2，**另外混入 50 個沒有 cookie／過期 cookie 的分頁**同時打登入頁（MINOR-2） |
| **S12（新）** | 只有 C1、沒有 B | 被測＝main＋C1。跑 S1～S3，跟 M0 的 W1 基準比（MAJOR-3） |
| **S13（新）** | 第一個串流的情境外洩 | 剛啟動、沒有 viewer；第一個串流經閘門連進來，讓那張票的租期在連線後到期（測試開關把租期設很短），之後觀察 30 秒 broker tick（MAJOR-2） |

### 6.3 PASS 條件

| # | 量什麼 | PASS |
|---|---|---|
| 1 | 每次請求的 SQL 句數 | 三種 connect ≤1（discord 檢查 ≤2）；session entry＝1＋M0 量到的處理程式句數；state entry ≤ M0 值；第 0 段拒絕＝0；記住的無效 token＝0；connectAccount 之後的拒絕 ≤1；connect 路徑的冷載入＝0 |
| 2 | DB_QUEUE_FULL、取得連線逾時 | S1～S11 在 N≤1000 全部＝0 |
| 3 | 閘門時間上限 | 每個進隊請求在「到期＋50 ms」內被放行或收到 503（違反＝0）；兩隊 FIFO 違反＝0；`leaseExpired`＝0（S9、S13 除外） |
| 4 | 首包時間 | S1：N≤100 p95 ≤1 秒；N＝1000 p95 ≤5 秒。S2／S3：全部分頁在「T_boot＋5 秒」內恢復，**前提是 T_boot＋relay 連上 ＜ 30 − 2.5 − 連線時間（約 27 秒，C1 之後）**，C1 之前 ＜15 秒（MINOR-1） |
| 5 | 回登入頁的分頁數 | S1～S5、S9，N≤1000，在第 4 條前提下：0 |
| 6 | 503／429 與嘗試次數 | S1：503＝0、每分頁 1 次；S2／S3：每分頁 ≤3 次；S6：每個分頁 10 秒內進到遊戲畫面，或拿到 503＋Retry-After |
| 7 | 指令延遲（S5） | p95 比沒有 herd 增加 ≤20%，絕對值 ≤1 秒；序列寫入佇列深度最大值 ≤50；重啟時 noteWebActivity 的 UPDATE ≤ ceil(N÷500)＋5 |
| 8 | 事件迴圈、記憶體 | p99 ≤200 ms；記錄 max、heap 峰值、m、每個排隊請求的記憶體 |
| 9 | Flapping（S4） | 每分頁每秒重連 ≤0.72；DB_QUEUE_FULL＝0 |
| 10 | E3 單元測試 | v3 各項（三種 connect 不載入；entry／lean／非任務頁 full 不碰角色快取；同時多個讀只載入一次；released 有人持有不刪、沒人持有就刪；gone 刪；載入期間換 epoch 丟掉重讀 1 次；閒置清除；位元組上限；null 帳號不載入）＋ **v4：沒有任何 connect 載入時，`GET /api/social` 顯示可發送、送出公開聊天回 202（MAJOR-1）；epoch undefined 的項目收到 full 會作廢；共用載入有人斷線不影響其他讀者**。變異測試都要抓得到 |
| 11 | 滿員（S7） | 已連上的 viewer 斷線數＝0；新角色被拒拿到 503、Retry-After＝5、帶標記、0 句 SQL；已連線角色的 F5 不被擋；C2 之後 30 秒顯示「伺服器忙碌，請稍後再登入」 |
| 12 | Native（S1～S8） | relay 整條重連＝0；記錄 B100_max、p99、t_stall、重連後 2 秒 full 總量；放大前提：S2／S3 在 **N＝1024** 連跑 3 輪 relay 整條重連＝0 |
| 13 | w 強制 | 每種工作量到的最大同時句數 ≤ w |
| 14 | 輪詢 | `check-no-state-polling` PASS；閘門只有一次性計時器，沒有 setInterval |
| 15 | 網頁端（C1／C2） | **有標記**的 503／429 等待＝RA×(1＋0～50%)；**沒有標記**的 `503 retry-after: 1` 等待＝W1 的 max(退避, RA)；下一次等待 ≤ 剩餘期限 − 2.5 秒；剩不到就不排；429 的 RA 有傳；任務頁有標記 503 會重讀、不改燈號；登入 503／429 顯示忙碌文字、不顯示「無法連線」。變異測試都要抓得到 |
| 16 | 慢速隊卡住（S9） | 快速隊等待 p95 跟沒有 S9 時差 ≤50 ms；S1 首包不受影響；任務頁 8 秒內回應；`max_statement_time` 中斷有記錄；**中斷的請求回 503＋標記，不是 500**（MINOR-4） |
| 17 | 導回登入風暴（S10） | q ≤2 ms 時 503＝0、全部 5 秒內回應；q 更大時，被回 503 的都帶 Retry-After，沒有任何分頁顯示「無法連線」或被要求輸入密碼（**C1 之後**，MINOR-8） |
| 18 | 觀看不改狀態（Q1） | 觀看路徑跑完非 SELECT＝0、PA 指令＝0；例外單獨計數：網頁在線 UPDATE、**客服稽核 INSERT／UPDATE**（MINOR-3）；未授權帳號打開任務頁也是 0；閘門內 `gatedWrite`＝0 |
| 19 | 同 IP（S11） | 有效 cookie 的分頁 429＝0；每分頁嘗試次數跟 S2 相同；混入的 50 個無 cookie／過期分頁不影響其他分頁（MINOR-2） |
| **20（新）** | 情境外洩（S13） | broker tick／心跳裡 `als.getStore()`＝undefined；票租期到期後 fingerprint 查詢照常成功；`leakedContext`＝0（MAJOR-2） |
| **21（新）** | 只有 C1（S12） | 回登入頁的分頁數 ≤ W1 基準；每分頁嘗試次數 ≤ W1 基準＋1（多的那一次是期限前最後一次）（MAJOR-3） |

### 6.4 導回登入風暴的消化時間（同 v3）
見 `DESIGN-v3.md` §6.4。v4 沒有改變句數估計；只是 q 大時被 503 的分頁，C1 之後就顯示「伺服器忙碌，請稍後再登入」（不必等 C2）。

---

## 7. 需要決定的事

### 7.1 使用者（1 件，不急，不擋這一批）
**二轉封測任務：自動推進要在什麼時候發生？**
- **現在**：封測角色在**連線、F5、登入**時就可能被伺服器自動推進（例如自動派出下一段路線），而且這條路徑沒有檢查封測授權。
- **這批之後（選項 A，建議）**：只有「已授權的封測角色**打開任務頁**」時才推進。連線、F5、登入、一般畫面都不再推進。**這不是「跟現在一樣」**（v3 寫錯，v4 更正）：推進時機從「一連上就推」變成「打開任務頁才推」，封測玩家如果不打開任務頁，進度會停在那裡，直到打開任務頁或按任務按鈕。
- **選項 B**：連任務頁也不推進，只靠玩家按任務按鈕，或以後由伺服器自己推進（不用開網頁）。要先確認每個二轉任務都有對應按鈕（目前 UNKNOWN），而且「伺服器自己推進」算新功能。
- 這批照 A 做。你選 B 的話另開一張卡；你覺得 A 的時機改變不行，也請告訴我們，Q1 可以先不上。

已經決定的（DECISIONS.md）：忙碌時 30 秒不延長、只改文字；「伺服器更新中」先不做；斷線後 Native 續推不做。v4 全部照辦（登入頁忙碌文字只是提早到 C1 上線，文字不變）。

### 7.2 中控（技術決策）
1. 採用 E3＋聊天包（第一次用到聊天時讀 2 句、不經閘門）。
2. 閘門：H／C 兩隊、到期計時、租期、只准 SELECT＋`max_statement_time`、w 由執行期強制、**情境範圍規則（§3.2）**、**標記 `x-ro-admission`**；預設 B_H＝32、B_C＝16、R＝24，M0 後再定。
3. 確認 Q1 的行為改變，排在 B 之前。
4. 部署順序 C1 → Q1 → E3 → B → C2；W2-A／W2-B 各自一項。
5. 更新 W2 合約 §12.2（W1 已合併）。
6. 人數上限維持 512。
7. M0 之後是否調 `RO_DB_QUEUE_LIMIT`、閘門預算（另當一項部署）。
8. 開 5 張 Linear（C1、Q1、E3、B、C2）；M0 可掛在 G8L-211 底下當量測工作。

---

## 8. UNKNOWN 與限制
- W3a、W2-A、W2-B 的實際 diff 沒讀。
- q、各請求實際句數、L、T_boot、R、m、排隊記憶體、B100_max、t_stall、重啟後 full 總量：都沒量過，M0 先量。
- 自動重連路徑會不會打 `/api/social`：讀程式判斷不會（INFERENCE），M0 計數確認。
- MariaDB `max_statement_time` 與錯誤 1969 時連線是否正常歸還：B PR 在 3308 實測。
- `peekPublicState` 的記憶體初始狀態跟 INSERT 後讀回的是否一樣：Q1 PR 用測試確認。
- 二轉任務是否每一步都有玩家按鈕（§7.1 B 的前提）：UNKNOWN。
- Native hub 有沒有 drop log／緩衝最大值可收：UNKNOWN。
- relay 在 Dashboard 重啟後收到 resume=1、但沒有舊 channel 時的行為：S2／S3 直接驗。
- Cloudflare 會不會改寫或拿掉自訂回應標頭 `x-ro-admission`：INFERENCE 不會（Cloudflare 一般原樣轉送自訂標頭），C1／B 的正式驗收要確認一次；body `code` 是備援（`api()` 讀得到，串流讀不到 body，所以串流只靠標頭）。

---

## 9. 審查意見處理表

### 9.1 第三輪（rv-conn-admission-r3-20261017）

| 編號 | 審查重點 | 處理 | 證據 | 改在哪 |
|---|---|---|---|---|
| MAJOR-1 | E3 後聊天用缺 `agentEnabled` 的 `chatInput` 判斷 → 全部 409 | **接受，採審查第 1 種改法**。第 2 種（Native frame 補欄位）不可行：frame 只有 rev／owner／own／mode／resident。聊天包：第一次用到聊天（含 `GET /api/social`、表情、語音）讀 2 句、不經閘門、single-flight、存起來；不准用無 baseline 的 `chatInput` 判斷；M0 量 `/api/social` 同時句數算進 R，超過時的退路寫明 | FACT：push-read-model.mjs:11、65-72；public-chat-contract.mjs:114-116；dashboard.mjs:7415-7443、11574-11577；app.js:9543、10531 | §1.2、§3.1、§6.3 #10、§10 E3 |
| MAJOR-2 | ALS 情境外洩到 broker 常駐計時器與共用載入 | **接受，照審查 5 點全做**。只 `run()` 確切工作、不用 `enterWith`；`subscribe`／共用 single-flight／背景寫入一律 `exit()`；`executeSql` 只對 `running` 生效、`released` 當沒有情境並計 `leakedContext`、`aborted` 才拋錯；共用載入有自己的票；新增 S13、PASS #20 | FACT：state-sse.mjs:201、408、416-425 | §3.2「情境範圍」、§3.1 共用載入、§6.2 S13、§6.3 #20 |
| MAJOR-3 | C1 對所有 503 只照 RA；C1 先於 B → DB_QUEUE_FULL 風暴不退避；429＋RA 30 等太久 | **接受，採審查第 1 種改法（標記）**。閘門 503／429 帶 `x-ro-admission: 1`＋`CONNECT_ADMISSION_*` code；C1 只對有標記的只照 RA，其他維持 W1；B 前沒有標記，C1＝W1 行為；state-sse.mjs:167 那行（帳號 429 RA 2、全域 503 RA 5）併入 C1；新增 S12、PASS #21 | FACT：dashboard-query-monitor.mjs:28-31；state-delta.js:153-157、403；state-sse.mjs:167 | §3.2「閘門標記」、§3.5 C1-1～3、§6.3 #15、#21 |
| MINOR-1 | 最後一次只留 500 ms，收不到 full／degraded；PASS #4 前提矛盾 | **接受**。改留 2.5 秒（fullWaitMs＋1 秒）＋0～0.5 秒分散；`notAfter` 改成「最晚放行時間」（client 已扣等 full 的時間），伺服器只縮短；PASS #4 前提改成約 27 秒 | FACT：app.js:5136、5298；state-sse.mjs:79 | §3.5 C1-4、§3.2 排隊規則、§6.3 #4 |
| MINOR-2 | 每 IP 失敗限速仍擋正常玩家；RA 10 超過上限；每 token 5 次太少 | **接受，做得更簡單**：拿掉 IP 限速；無 cookie／格式不符 0 句 SQL 不計數；只記查過 DB 的無效 token hash（LRU）；每 token 3 秒 20 次；RA 上限一律 5；S11 混入 50 個無 cookie／過期分頁。理由：閘門本身已經限住 DB 同時句數，IP 限速沒有額外保護到什麼，卻會擋到 NAT 後的正常玩家 | FACT：web-auth-session.mjs:36-37、46 | §3.2 第 0 段第 2 點、§6.2 S11、§6.3 #19 |
| MINOR-3 | 客服代登的 connect 在閘門內 await 寫入 | **接受**。兩處不 await、在 `exit()` 裡送出；PASS #18 例外清單加上客服稽核 | FACT：web-auth-session.mjs:64-71、101 | §3.2 冷工作段、§6.3 #18 |
| MINOR-4 | 中止／1969／取得連線逾時回 500；最壞時間少算 | **接受**。三種錯誤統一轉 `503 CONNECT_ADMISSION_TIMEOUT`＋RA＋標記；最壞單句 9 秒；mysql2 排隊項目佔 `queueLimit` 寫進 R 的保留 | FACT：dashboard.mjs:12095；dashboard-db.mjs:102-105、117-118 | §3.2 最壞情況、閘門內錯誤、§6.3 #16 |
| MINOR-5 | 任務頁 503／讀取中，client 不重試還把燈變紅 | **接受，放進 C1**（要在 E3 之前上線）。有標記 503 照 RA 重讀；讀取中等下一次 full 再讀；最多 2 次；不改燈號 | FACT：app.js:5410-5412、8949-8953、10468 | §3.5 C1-5、§6.3 #15 |
| MINOR-6 | 背景 reconcile 後快取版本過期 → 封測玩家一直 409；測試敘述做不到 | **接受**。推進成功後把結果寫回任務包快取（同 epoch）；測試改「沒派工時一樣；有派工時下一次讀看到新 revision」；加「推進後按按鈕不是 409」 | FACT：push-read-model.mjs:110；dashboard.mjs:11034-11035 | §3.4 改法 4、測試 |
| MINOR-7 | epoch undefined；共用載入的擁有者 | **接受**。undefined 收到 full 一律作廢；共用載入有自己的票，等待者歸 0 且還在排隊才出隊 | FACT：push-read-model.mjs:117 | §3.1 壽命、共用載入的等待者 |
| MINOR-8 | Q1 不必綁 W2-A；(W2-A＋W2-B) 一次部署不符規則；登入頁忙碌文字可提早 | **接受**。Q1 不綁 W2-A；部署一次一項，W2-A／W2-B 各自一項（或由 W2 負責人改成同一 Linear 同一 PR）；登入頁忙碌文字移到 C1；建議部署 C1 → Q1 → E3 → B → C2 | AGENTS「單項部署流程」 | §5.2、§5.3、§3.5 C1-6 |
| MINOR-9 | 512 少「重啟時大量 full 堆積」；Dashboard 端量測只是代理 | **接受（不擋實作）**。M0 加量重啟後 2 秒 full 總量與大小分布；放大前提寫明 N＝1024 跑 3 輪；退路（relay SUB 節流）先寫下不做 | — | §3.3 v4 新增、§6.1 第 8 點、§6.3 #12 |
| 第五節第 9 點 | §7.1 選 A 也不是「跟現在一樣」 | **接受**，§7.1 改寫：推進時機從「連上就推」變成「打開任務頁才推」 | — | §7.1、白話摘要第 12 點 |
| 2.2 路徑 | `public-world-health.mjs` 在 `dashboard/` 底下 | **已更正** | — | §1.1 |

### 9.2 第二輪、第一輪
- 第二輪（MAJOR-A／B、MINOR-1～10）的處理見 `DESIGN-v3.md` §9.1；第三輪判定都已解決，殘留轉成上表各項。
- 第一輪見 `DESIGN-v2.md` §9；r1 MINOR-3（Retry-After 30 要提早）由上表 MAJOR-3 一併處理（state-sse.mjs:167 那行併入 C1）。

---

## 10. 實作 PR 清單（依建議順序）

共通規則：
- 每個 PR 一張 Linear（中控建立）、一條分支 `fix/G8L-<新>-<slug>`，從最新 origin/main 開；commit `G8L-<新>: <中文>`；不 rebase 已推送分支，同檔衝突用 merge main。
- 測試沿用 repo 慣例：`scripts/test-*.mjs`（node 直接跑）。「改前 FAIL」指在 main（或前一個 PR 合併後的 main）上跑新測試會失敗；「改後 PASS」指本 PR 上通過。每個 PR 另附變異測試：把關鍵那一行改回去，新測試必須失敗。
- 驗收量測一律在隔離環境 `E:/codex-task-data/g211-reconnect-bench-20261017`：被測 Web 是該 PR 分支的獨立 detached worktree（tracked 檔案不改）；`bench.mjs --web <被測目錄> --runs 20 --widths 390,1280 --out <目錄>` 量單一分頁的首包與逐段時間；`trace-server.mjs` 擋正式機 port 並記每段時間；SQL 句數用 `dashboard-query-monitor` 的 loopback 計數（`queryCounterResponse`）在每次請求前後取差；N 個分頁用 M0 新寫的 `sse-herd.mjs`。禁止碰正式機。每個 PR 的報告寫進 `E:/codex-task-data/<該任務>/`，只留摘要。
- 每個 PR 依「決策權與完成定義」記玩家體驗量測：首頁載入時間、主要 API p50／p95（session entry、state entry、state-stream 首包、任務頁 full、`/api/social`）、操作反應時間、long task。跟 M0 基準比，退化要自己修。
- 最後才用真瀏覽器確認一次（AGENTS 驗收規則）。

### 10.0 M0（不是 PR；量測）
- 檔案：只在 `g211-reconnect-bench-20261017` 新增 `sse-herd.mjs`（N 個 headless SSE client，載入被測的 `state-delta.js`；支援 S1～S13 的觸發方式）與分析腳本。產品檔 0 修改。
- 產出：§6.1 的 1～10；W3a 前後各一份；W1 在 S1～S3 回登入頁的分頁數（C1 對照）。
- 完成條件：每項都有數字或明確 UNKNOWN；R、q、T_boot 有值，B 的預算可以定案。

### 10.1 C1 `fix/G8L-<新>-retry-after-last-try`
- **檔案**：`ops/ro-stack/dashboard/state-delta.js`（`StateEventSource` 讀 429 RA 與 `x-ro-admission`；`createResubscriber` 依標記決定只照 RA 或 max(退避, RA)、最後一次上限；`createConnectionLock.remaining()`）、`ops/ro-stack/dashboard/app.js`（5388 傳 429 RA 與標記；`api()` 1612-1622 解析 429 RA 與標記；登入頁 11354-11360 忙碌文字；任務頁 full 5410-5412、10468 重讀；`refreshOnce` 8949-8953 跳過燈號；串流 URL 帶 `notAfter`）、`ops/ro-stack/state-sse.mjs`（167：帳號 429 RA 2、全域 503 RA 5）。
- **測試**（`scripts/test-state-delta-client.mjs` 加案例；`scripts/test-state-sse.mjs` 改期望值）：

| 測試名 | 改前 | 改後 |
|---|---|---|
| `c1: marked 503 RA=2 waits 2..3s even when backoff would be 8s` | FAIL（W1 取 8 秒） | PASS |
| `c1: unmarked 503 retry-after 1 keeps W1 backoff (DB_QUEUE_FULL)` | PASS（回歸保護；變異：把標記判斷拿掉 → FAIL） | PASS |
| `c1: 429 retry-after is honoured` | FAIL（只讀 503） | PASS |
| `c1: next wait never past deadline minus 2.5s; none scheduled when less remains` | FAIL | PASS |
| `c1: last try spread 0..500ms across tabs dropped at the same instant` | FAIL | PASS |
| `c1: stream url carries notAfter = remaining - 1.7s` | FAIL | PASS |
| `state-sse: account limit 429 retry-after 2; global limit 503 retry-after 5` | FAIL（429＋30） | PASS |
| `c1-ui: login 503/429 shows busy text, lamp not red, no password prompt` | FAIL | PASS |
| `c1-ui: quest page marked 503 re-reads once after RA, lamp unchanged` | FAIL | PASS |

- **驗收量測**：`bench.mjs` 強制重連首包 p50／p95 不比 W1 差（W1：184／230 ms）；`sse-herd.mjs` 跑 S12（main＋C1，沒有 B），PASS #21；DB_QUEUE_FULL 注入（隔離 DB 把 `RO_DB_QUEUE_LIMIT` 設小）時，每分頁嘗試次數 ≤ W1＋1。

### 10.2 Q1 `fix/G8L-<新>-view-no-game-write`
- **檔案**：`ops/ro-stack/dashboard.mjs`（`readQuestRuntimeForAccount` 1466-1489 改 `peekPublicState`＋`project`；任務頁 full 分支加推進步驟與寫回快取）、`ops/ro-stack/quest-runtime/service.mjs`（`peekPublicState`）、`ops/ro-stack/quest-runtime/job-quest-service.mjs`（`project`）。
- **測試**（新 `scripts/test-g211-view-no-game-write.mjs`；`scripts/test-job-quest-skill-autogrant.mjs` 回歸）：

| 測試名 | 改前 | 改後 |
|---|---|---|
| `q1: viewing paths issue 0 non-SELECT and 0 PA commands` | FAIL（INSERT IGNORE／reconcile save） | PASS |
| `q1: peekPublicState of a new character inserts nothing and equals loadOrCreate's state` | FAIL（函式不存在） | PASS |
| `q1: unauthorized account opening quest page writes nothing` | FAIL（自動派工沒查授權） | PASS |
| `q1: authorized quest page advances once, only when state changed` | FAIL | PASS |
| `q1: project equals reconcile when nothing is dispatched` | FAIL（函式不存在） | PASS |
| `q1: after dispatch the next quest read shows the new revision` | FAIL | PASS |
| `q1: job action after auto-advance is not 409` | FAIL | PASS |

- **驗收量測**：隔離 DB 開 general log 或 performance_schema，跑一次 S6（F5 風暴）與 S10，數非 SELECT 句數（網頁在線、客服稽核單獨列）＝0、`persistent_agent_command` 新增列＝0；任務頁 full p50／p95 不比 main 差。

### 10.3 E3 `fix/G8L-<新>-connect-no-cold-load`
- **檔案**：`ops/ro-stack/dashboard-push-read-model.mjs`（刪 admissions／generation／claim；持有判斷；epoch undefined 規則；任務包／重置／聊天包三個快取；共用載入等待者計數）、`ops/ro-stack/dashboard.mjs`（5109-5117 不再 connect 載入；`/api/state` 各分支讀 `publicWorldHealth()`；聊天讀取先載入；刪 10649-10650 的 claim）。
- **測試**（`scripts/test-g211-entry-sharing.mjs` 改寫；新 `scripts/test-g211-lazy-bundles.mjs`；`scripts/test-public-chat-contract.mjs` 回歸）：

| 測試名 | 改前 | 改後 |
|---|---|---|
| `e3: state-stream / combat-stream / session entry run 0 cold-load SQL` | FAIL（約 17～20 句） | PASS |
| `e3: state entry/lean/non-quest full read only publicWorldHealth` | FAIL | PASS |
| `e3: chat with no connect load: GET /api/social outbound=true, POST chat 202` | FAIL（照 v3 改會 409；main 上因為沒有「無 connect 載入」的狀態，用測試替身移除 connect 載入後 FAIL） | PASS；變異：baseline 拿掉 `agentEnabled` → 必須 409 |
| `e3: concurrent quest reads share one load` | PASS（回歸） | PASS |
| `e3: released with another holder keeps entry; without holder deletes` | FAIL（現在看 generation） | PASS |
| `e3: entry loaded under undefined epoch is invalidated by any full` | FAIL（`entry.epoch &&` 跳過） | PASS |
| `e3: load spanning an epoch change is discarded and re-read once, then pending shape` | FAIL | PASS |
| `e3: one waiter disconnect does not fail the shared load` | FAIL | PASS |
| `e3: idle sweep and 32 MB cap` | FAIL | PASS |
| `e3: null account / no character loads nothing` | FAIL | PASS |

- **驗收量測**：`bench.mjs` 強制重連逐段表中「聊天＋觀察快取重新載入」（現在約 61 ms）→ 0；首包 p50／p95 比 W1 低約 60 ms（INFERENCE）；任務頁第一次 full 的時間（預估 70～90 ms）與 `/api/social` 第一次時間記錄；SQL 計數 PASS #1。

### 10.4 B `fix/G8L-<新>-connect-admission-gate`
- **檔案**：新 `ops/ro-stack/connect-admission.mjs`（兩隊、到期、租期、號誌、情境、標記、錯誤轉換、無效 token LRU、每 token 計數、等待估計、觀測）、`ops/ro-stack/dashboard.mjs`（第 0／2 段接線；`executeSql` 1200-1223 看 `running` 情境套號誌與前綴；`gate.run` 包 connectAccount／登入入口處理程式／載入函式；`exit` 包 subscribe、`publicWorldHealth`、`noteWebActivity`、Q1 推進；dispatch 外層 finally 還票；noteWebActivity 合併；觀測端點）、`ops/ro-stack/web-auth-session.mjs`（64-71、101 的客服稽核不 await，經注入的 `detach` 送出）、`ops/ro-stack/state-sse.mjs`（`RO_SSE_MAX_VIEWERS`；每帳號 `Map` 計數）。`dashboard-db.mjs` 不改（唯讀判斷用加前綴前的文字，在 dashboard.mjs 處理）。
- **測試**（新 `scripts/test-connect-admission.mjs`；`scripts/test-web-auth-session.mjs`、`scripts/test-state-sse.mjs` 加案例）：

| 測試名 | 改前 | 改後 |
|---|---|---|
| `gate: H and C are each strict FIFO; H never waits behind C` | FAIL（模組不存在） | PASS |
| `gate: queued request gets 503+marker by deadline+50ms, timer cleared on admit` | FAIL | PASS |
| `gate: lease expiry returns weight once and aborts further SQL` | FAIL | PASS |
| `gate: per-job concurrency never exceeds w (fake sql)` | FAIL | PASS |
| `gate: broker tick/heartbeat started inside first gated stream has no context` | FAIL | PASS；變異：把 subscribe 的 `exit` 拿掉並把 subscribe 挪進 `run` → FAIL |
| `gate: released context runs SQL ungated and counts leakedContext` | FAIL | PASS |
| `gate: shared load survives first waiter disconnect / lease of a reader` | FAIL | PASS |
| `gate: 1969 / pool acquire timeout / aborted → 503 CONNECT_ADMISSION_TIMEOUT + retry-after + marker` | FAIL（現在 500） | PASS |
| `gate: non-SELECT inside context counts gatedWrite (test fails on any)` | FAIL | PASS |
| `gate: SELECT prefix added after the SELECT split; read-only retry uses unprefixed text` | FAIL | PASS |
| `gate: no cookie / malformed cookie → 0 SQL, not counted` | FAIL | PASS |
| `gate: DB-invalid token hash remembered → 0 SQL; unknown token from same IP still admitted` | FAIL | PASS |
| `gate: 4 tabs of one account F5 together are not rate limited` | FAIL | PASS |
| `gate: ceiling exempts same-character F5; others 503 retry-after 5 marker 0 SQL` | FAIL | PASS |
| `gate: notAfter only shortens the deadline, floor 200ms` | FAIL | PASS |
| `gate: only one-shot timers, no setInterval` | FAIL | PASS |
| `web-auth-session: support session connect does not await audit writes` | FAIL（現在 await） | PASS |
| `state-sse: RO_SSE_MAX_VIEWERS overrides 512` | FAIL | PASS |

- **驗收量測**：先在 3308 實測 `SET STATEMENT max_statement_time=2 FOR SELECT SLEEP(3)` 回 1969 且連線正常歸還。`sse-herd.mjs` 跑 S1～S13，N＝1／100／500／1000，每格 3 輪中位數，對 PASS #1～#21；`bench.mjs` 單分頁首包不比 E3 後差；觀測端點的 `leaseExpired`、`leakedContext`、`gatedWrite`、FIFO 違反都記錄。

### 10.5 C2 `fix/G8L-<新>-busy-text-service-push`
- **檔案**：`ops/ro-stack/dashboard/app.js`（鎖畫面忙碌文字；`connectionLock.onTimeout` 5177 → `?disconnected=busy`）、`ops/ro-stack/dashboard/state-delta.js`（`lock.lost({busy})`）、`ops/ro-stack/dashboard/service-push.mjs`（44 拆三個 listener，gone／degraded 保留 W3a 寫法）、服務頁（改用 `StateEventSource`）。
- **測試**（`scripts/test-state-delta-client.mjs`、W3a 的 service-push 測試沿用、新 `scripts/test-g211-busy-text.mjs`）：

| 測試名 | 改前 | 改後 |
|---|---|---|
| `c2: marked 503/429 or Native reject shows "伺服器忙碌，自動重試中（第 N 次）"` | FAIL | PASS |
| `c2: unmarked 503 / network error keeps "重新連線中"` | PASS（回歸） | PASS |
| `c2: deadline after busy → /?disconnected=busy with busy login text` | FAIL | PASS |
| `c2: stateStreamWaiting timeout still uses disconnected=1` | PASS（回歸） | PASS |
| `c2: service-push gone/degraded behave as after W3a; reject shows busy` | FAIL | PASS |
| `check-no-state-polling` | PASS | PASS |

- **驗收量測**：S7 滿員與 S10 導回登入風暴，數「無法連線」顯示次數＝0、忙碌文字出現次數＝被拒分頁數；`check-no-state-polling` PASS；最後用真瀏覽器確認一次文字（隔離環境）。

```text
LAST_GOOD = W1（6a66b61d）強制重連首包 p50/p95 184/230 ms（390）；connect 冷載入約 61 ms 是主要可省段
CURRENT = 設計 v3：第三輪審查 MAJOR 3／MINOR 9（聊天替代算法缺 agentEnabled；ALS 情境外洩；C1 不分 503 來源）
FIRST_BROKEN_TRANSITION = (1) 無 baseline 的 chatInput 被當成主要路徑；(2) 閘門情境沒定範圍、包住 subscribe；(3) client 規則沒有分辨 503 來源
ROOT_CAUSE = 降級路徑的欄位沒核對；執行期強制只定義機制沒定義範圍；閘門回應沒有可辨識標記
MINIMAL_FIX = 聊天包第一次用到時讀 2 句；情境只 run 確切工作、subscribe／共用載入 exit、只對 running 生效；閘門回應帶 x-ro-admission，C1 只對它只照 RA，state-sse RA 30 那行併入 C1；9 項 MINOR 分進各 PR；部署 C1 → Q1 → E3 → B → C2 一次一項
FILES_CHANGED = 無產品檔（只寫本資料夾 DESIGN.md、DESIGN-v3.md 備份、done-v4.txt）
TESTS = 未執行（設計任務；§10 列出各 PR 改前 FAIL／改後 PASS 的測試）
LIVE_ACCEPTANCE = 未執行
GIT_CHECKPOINT = 無寫入
PRODUCTION_TOUCHED = NO
READY / DONE = DESIGN v4 READY（可進入實作）；使用者 1 件（§7.1，不擋這批）；中控待確認 §7.2 共 8 點
```
