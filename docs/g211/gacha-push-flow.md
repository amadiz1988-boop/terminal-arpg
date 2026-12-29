# 轉蛋推送（Web 端）：Native 推內容 → 伺服器組好 → 轉蛋頁直接用

G8L-211。對應 Native N1（提示）與 PK-N5 1c（`svcsnap` GACHA 內容）。2026-12-29 W-C-19～22 起，頁面不再因提示、抽卡、兌換或重連去讀 `/api/gacha`；下方「P-GACHA-PUSH」一節是之前的做法，只剩 frame 格式仍有效。

## 現在的流程（`persistent-agent/gacha-push.mjs`）

| 什麼時候 | 伺服器做什麼 | 頁面做什麼 |
| --- | --- | --- |
| 開頁 `GET /api/gacha` | 記住這個角色開著轉蛋（記憶體，最多 512 個，丟最舊） | 讀一次（可保留） |
| Native 推 `svcsnap` GACHA | 用同一個 `readGachaEntry` 從推來的內容組好（0 SQL），`service` 事件帶 `snapshot` | 直接採用；版本較舊的丟掉；內容相同不重畫 |
| Native 的提示（沒有內容） | 內容已到＝不做事；還沒到＝等到 relay 既有的 5 秒組片期限 | 不讀 |
| 重連後第一個 full | 手上那份仍被 full 證實（版本、錢、重量、背包代、地圖、職業）就補送 | 直接採用 |
| 內容遺失、對不上、說好要來卻沒來、重連後證實不了、舊版 Native 沒有內容通道 | 送 `lost:true` 與原因（`LOST`／`MISMATCH`／`NOT_DELIVERED`／`RECONNECT`／`NO_CHANNEL`／`NOT_OPENED`），記 log | 在世界樹時讀一次 `/api/gacha`，`console.warn('GACHA_REREAD 原因')`；不重試 |
| 別的裝置接手、離開世界樹、角色離線 | 從清單移除，不再送 | — |

- 沒有新的計時器種類：期限用 relay 自己的 `setTimer`／`svcsnapTimeoutMs`，每角色最多一個，內容到、離線、重連都會清。
- 抽卡 CONFIRMED 後最多等 6 秒讓內容到（用既有 `waitJoinPastDeadline`）；內容到或伺服器說沒有就立刻結束等待，超過才讀一次。
- 「結果確認中」（UNCERTAIN）、收據核對、餘額規則沒有改。

## 兌換要的寄物：這次做不到，缺的欄位

GACHA 內容只有 `status`、`character`、`inventory`、`gacha`，沒有寄物。`/api/kafra` 給兌換頁用的資料還缺主倉一列（同 `svcsnap` KAFRA 的 `storages[storId=0]`）：

`storId`、`revision`、`storageGeneration`、`available`、`activeCommandId`、`updatedAt`、`snapshot{schemaVersion, accountId, storId, capacity, usedSlots, entries[], service}`

所以兌換頁仍讀 `/api/kafra`：打開兌換頁一次、每次兌換（或在兌換頁上內容改變）一次；`/api/gacha` 不再跟著讀，抽卡頁是 0 次。Native 在 GACHA 內容補上 `storages` 之後，伺服器把它投影成 `readback` 送出即可——頁面的 `readback` 分支早已存在並有測試。

兌換成交（CONFIRMED）用這筆自己的收據逐項核對後直接結案，不等寄物資料；畫面上的卡片與貨幣跟著推送更新。原因：兌換不會讓 `revision` 前進，只有 `inventoryGeneration`（寄物來源另有 `storageGeneration`）會變。R143 重載後第一筆，成交通知比內容先到，手上舊資料的 `revision` 相同、被當成最新，拿去核對收據就卡在 `inventoryGeneration`（貨幣、張數也是舊的）。抽卡、拒絕、結果未知、沒有收據的處理不變；驗不過才顯示「還在確認結果，請稍候」與「再確認一次」。

下一筆兌換要用「已看得到上一筆結果」的資料送出（`gachaRowsReached`：代號不小於上一筆收據的代號），否則 Native 會拒絕。`/api/kafra` 讀太早（`consistent:false` 或代號較舊）時，等 Native 寫完後的提示重讀一次；6 秒內沒等到就再讀一次，還是舊的才停，沒有定時重讀。連續多筆時，某一筆慢（超過 15 秒）會等到它的結果再送下一筆，不停整批；拒絕、離開畫面、讀不到資料才停。

按下瞬間離開或斷網、請求沒送到時：「再確認一次」與重新載入會用原指令編號查詢。伺服器明確回沒有這筆（404 `command_not_found`），就用既有的 `abandon` 把編號作廢（`command-abandon.mjs`，和原請求搶同一個主鍵）：作廢成功＝晚到的原請求永遠不會被受理，放開並顯示「剛才沒有送出，請再按一次」；原請求先到＝拿回它自己的結果，照收據結案。問不到、作廢沒有回覆、或已知受理但結果未定的，都繼續保留。不能只看 404 就放開，那時原請求可能還在路上。抽卡走同一條。

## N=1000 負擔估算

- SQL：推送與重連路徑 0 句。以前每個提示在世界樹上是 1 次 `GET /api/gacha`。
- 頻率：每次內容改變 1 個 `service` 事件；沒人開轉蛋的角色 0。
- 位元組（量測，`gachaEntryOf`＋JSON）：背包 20 件 11.5 KB、100 件 52 KB；CPU p95 0.08／0.22 ms。1000 人同一秒各抽一次＝0 句 SQL、約 0.2 秒 CPU、52 MB（背包全滿 100 件的最壞值；和以前的 GET 回應同一份內容，不多送）。
- 記憶體：最多 512 個角色各一份推送內容（與 `service-snapshots.mjs` 同一個物件，不複製）。

---

# P-GACHA-PUSH（之前的做法，留作 frame 格式與歷史）：Native 轉蛋快照提示 → 轉蛋頁重讀一次

G8L-211。對應 Native N1（ghost-island-rathena `feat/G8L-211-gacha-service-hint`，`docs/connection-principles.md` 同一套原則）。

## 問題

Native 寫完 `persistent_agent_live_gacha` 之後沒有任何通知。轉蛋頁進頁讀一次 `/api/gacha`、抵達世界樹後只補讀一次；若快照在那之後才寫好，頁面一直停在「暫時無法使用」（整合預演 r3～r5）。不能用定時重讀或在 delta／focus 上重讀（鐵律 1、5）。

## Frame（Native → Web，既有 hub 連線）

```
{"v":1,"t":"service","cid":<cid>,"epoch":"<同 full 的 epoch>","serviceKind":"GACHA","rev":<快照 revision>,"gen":<inventory_generation>,"ts":<ms>[,"lost":<n>]}
```

只是提示：不帶快照、不佔 seq、不重播、約 120 B。只送該角色目前的 owner。

## Web 端流程

| 段 | 檔案 | 行為 |
| --- | --- | --- |
| relay | `pa-notify-relay.mjs` `validGachaHint` | 通過 `awaitingFull／gone／epoch` 閘後驗欄位：只能有 `v,t,cid,epoch,serviceKind,rev,gen,ts,lost`；`rev/gen/ts` 非負整數，`lost` 正整數。不合格丟並記 `metrics.dropped`；合格記 `metrics.gachaHints`。其他 `serviceKind` 的 service frame 維持原本透傳。 |
| state-sse | `state-sse.mjs`／`state-sse-helpers.mjs` | 依 cid 索引寫給該角色的 viewer（`event: service`），0 SQL。P0 W-P0a 起不再因塞車丟提示：未達每觀看者上限（512 KiB）一律照寫；超限就關掉那一條，頁面重連後第一個 full 走 `reconnect` 補讀（伺服器不再送 `gl:1`／`cr:1`，前端仍接受）。 |
| service-push | `dashboard/service-push.mjs` | 新增 `onReenter({reason})`：重新開啟的連線的第一個 full（`reconnect`）、新 epoch 的 full（`epoch`）、`gl:1` 的 full（`hint-lost`）。第一次進場的 full 不算。沒有新計時器。 |
| 頁面 | `gacha-v1/app.js`、`gacha-client.mjs` | `onService` 收到 `GACHA` 且沒有 `snapshot` ＝提示，`onReenter` 同理 → `gachaHub.hinted()`：只在頁面確定在世界樹時讀一次 `/api/gacha`；不在世界樹（野外／未知）不讀，抵達時的既有補讀會涵蓋。讀取在途時再來的提示合併成**一次**後續讀取。提示晚於在途讀取（例如抽卡後的核對讀取）時，等它完成再讀一次（`refreshEntry({fresh})`）。revision 小於手上的結果不採用（`olderEntry`）。讀取失敗不重試，走既有手動「重新讀取轉蛋狀態」。 |

## 登記（flow-registry，PR #260 合併後補；合併前以本文為準）

不新增路由、fetch 呼叫點、計時器、SSE 事件名、relay frame 種類：全部沿用既有 `send:service`／`listen:service`／`aux:service`（F099）與 `GET /api/gacha`（F092）。合併 #260 後請：

- `F092` owner 補一句：「Native 提示 service/GACHA、重連、`gl:1` 時在世界樹上再讀一次（合併在途讀取）」。
- `pa-notify-relay.mjs` `aux:service` 的 `orphan` 理由（「Native origin/main 沒有任何產生者」）在 Native N1 合併後刪除；`NATIVE_REPO` 檢查會看到 Native `frame:service`。
- 新增的行為（非新流程）：`service-push.mjs` 的 `onReenter`（重連時讀一次，屬例外清單「登入、重連時讀一次」）。

## N=1000 負擔估算

- 沒人看轉蛋頁的角色：Native 無 owner → 不送；Web 沒有 viewer → 0 讀取。
- 看著轉蛋頁的角色：提示＝內容變才送（進出世界樹各 1、抽卡後 1、錢包／跨週各 1）；每個提示 ≤1 次 `GET /api/gacha`（在世界樹時），連發合併為在途＋1；若頁面正停在兌換頁（`page==='exchange'`，或待確認的是兌換），讀完後再 1 次 `GET /api/kafra`（`app.js` `refreshEntry`），所以兌換頁每個提示是 2 個 GET、抽卡頁是 1 個。`GET /api/gacha` 在世界樹時：`gachaHubLive` 取 relay mirror（0 SQL）＋ `readGachaNativeModel` 4 個讀取（state、live、model、gacha 快照列；INFERENCE：以 charId 為鍵，各讀取實際句數未逐一量）。
- 最壞（INFERENCE，未量測）：1000 人同一秒各 1 個提示 ＝ 1000 次 `GET /api/gacha`（約 4000 個讀取）；若 1000 人全在兌換頁，再加 1000 次 `GET /api/kafra`（句數未逐一量，INFERENCE）。一次性，之後回到 0；仍受既有 API 准入閘門（503＋Retry-After）管，頁面失敗不自動重試。
- 位元組：提示 ~120 B；重連／`gl:1` 讀取同一條路徑。SSE 路徑 0 SQL。

## 與 PLAN §3 的差異（誠實列出）

- **W2 伺服端代讀未做**：指示是「轉蛋頁收到提示就重讀一次」，所以由頁面自己讀 `/api/gacha`，沒有由伺服器讀快照再推。SSE 路徑維持 0 SQL。
- **W4 收尾者未做**：PLAN W4 要求「抵達後讀到在世界樹但 `available:false`」時，頁面給一個收尾（白話說明＋手動鈕、不重讀）。目前這個狀態只顯示「暫時無法使用（原因）」，手動「重新讀取轉蛋狀態」鈕只在讀取失敗（`recovery==='error'`）時出現。理由：本分支的目標是讓 Native 提示驅動重讀；Native 之後若不再送提示（已知限制 2：快照先寫、其他列後追上），頁面等下一個提示／抵達／重連／重新整理。這是 W2 就存在的狀態，本分支已大幅改善。**待中控決定**是否另做 W4（新的 UI 狀態與按鈕，屬產品語意，故未擅自做）。

## 已知限制

1. 進頁讀取到 SUB 之間（數百 ms）若 Native 剛好寫了快照且之後不再寫，頁面會是舊的，直到下一次提示、抵達、重連或手動重讀。Native N1 在 SUB 後第一次寫入一定送提示（owner 還沒有內容鍵），所以只有「那段空檔寫入、之後完全不寫」才會遇到。
2. Native 若在 state／live／character 列還沒追上同一個 revision 時就送提示，Web 讀到仍是 `available:false`，等下一個提示（不輪詢）。Native N1 REPORT 殘留風險 3。
3. `onService` 的 `snapshot`／`readback` 分支（測試與舊契約）目前沒有任何正式來源（Native N1 只送提示）；待 Native #55 契約定案時由中控決定保留或拆除。
