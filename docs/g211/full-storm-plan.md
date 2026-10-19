# #256 BLOCKER 修復計畫：full 超過 16KB 時無限重送
> **W-P0a 同步 main 後（2026-10-20）：本計畫第 3 層「drain 補 full＋次數上限＋退避」（`fullOverflows`／`STATE_SSE_FULL_STORM`）已由「每觀看者 512 KiB 上限、超限只切斷那一條」取代，轉接站不再補送；itemfacts 分段事件與 hydrate 部分仍然有效。見 notify-wire-protocol.md「Per-viewer cap」。**

分支 fix/G8L-211-inventory-entry-hydrate，起點 head 23688ce79。中控裁定：DECISIONS.md「#256 BLOCKER」一節（兩層都修；不提高 16KB；擇一說明理由）。
量測用腳本：`fix-storm/storm-probe.mjs`（真 http socket＋真 StateSseBroker，一個 Native full，數 1.5 秒內收到幾個 full）。

## 1. 重現路徑（head 23688ce79）
1. Native full 進 broker：`publish()` → `hotFull()`（ops/ro-stack/state-sse.mjs:293-310）→ `write()`。
2. `write()`（state-sse.mjs:256-282）：`response.write(frame)` 回 false 就設 `viewer.congested = true`，並掛一次性 `drain` 監聽。
   Node 的 `response.write` 在「單次寫入 > writableHighWaterMark（16384）」時一定回 false；這個 false 只是「緩衝超過建議量、請等 drain」，**這個 frame 已經被收下了，沒有丟**。
3. `drain` 監聽（state-sse.mjs:266-281）：不看有沒有丟過東西，一律 `hotFull(viewer, mirror, 'drain')` 再送一份 full。
4. 這份 full 同樣 > 16KB → 又回 false → 又 congested → 又等 drain → 回到第 3 步。0 ms 迴圈。
5. `congestedAt` 每圈都重設，`sweepStale`（state-sse.mjs:443）的 30 秒關閉永遠不會觸發；congested 期間 delta／指令／服務幀都被 `write()` 丟掉，每份 full 還帶 `cr:1`。
6. 觸發門檻：單一 full 的 JSON > 16KB。head 上 `StateSseBroker.facts.attach()`（state-sse.mjs:307，state-sse-helpers.mjs:319）把每格物品資料（約 140–163 B）塞進 `inv.d`，100 格左右就過線（review 實測 120 格：1.5 秒收到 6,814 個 full、123 MB）。

## 2. main 現況是否也有同樣迴圈：有（潛伏，已量到）
`git archive origin/main`（8b755ee74）解到暫存目錄，同一支 storm-probe（輸出 `fix-storm/main-probe.txt`）：

| 背包（無物品資料、main 原樣） | full 的 f 大小 | 1.5 秒收到的 full |
|---|---|---|
| 200 格普通（i/id/n/eq） | 6,816 B | 1（正常） |
| 100 格、每格有精煉＋4 張卡＋5 個隨機屬性 | 11,216 B | 1（正常） |
| **150 格**同上 | 16,916 B | **10,007 個、170 MB** |
| **200 格**同上 | 22,616 B | **8,156 個、185 MB** |

→ main 上只要「單一 full > 16KB」（卡片＋隨機屬性的重裝備背包、或之後任何讓 full 變大的功能）就會風暴；#256 只是讓一般背包（無卡）也過線。所以**通用防護獨立於 #256，一定要修，而且在 main 上就有價值**（REPORT 會把這部分單獨列成一組改動，中控可拆成獨立 PR）。

## 3. 通用防護（不分 #256；state-sse.mjs 的 write／drain／hotFull）
根因是 drain 把「這個 frame 自己讓緩衝超標」當成「有東西被丟了」。修法：
1. **只在真的丟過才補 full**：`write()` 因 congested 丟幀、或 `hotFull()` 因 congested 被略過時，設 `viewer.lost = true`（`markDroppedReplay` 的指令／服務標記照舊）。drain 時 `lost` 為 false ＝ 剛才那個大 frame 已完整收下、沒有缺口 → **不送 full**（仍然把 held combat 依序送出）。這一步就讓「單獨一個超大 full」從 N 個變成 1 個。
2. **同一個 viewer 連續自我壅塞的 full 有次數上限＋退避**：`hotFull()` 寫完後若 viewer 又變 congested 就 `fullOverflows += 1`，否則歸零。drain 時 `lost` 且 `fullOverflows ≥ 2`（極端情況：full 放不進緩衝，又不斷有事件在 drain 空窗被丟）→ 不立刻重送，改在 `min(30 s, 250 ms × 2^(n-2))`＋0–50% 抖動後送（viewer 在等待期間維持 congested：所有寫入照舊丟、標 lost，不發心跳，30 秒關閉規則照常算）；`n ≥ 6` 就降級＝關閉這條連線，留痕：`log('STATE_SSE_FULL_STORM cid= n= bytes=')`＋`metrics.fullBackoffs`／`metrics.fullStormClosed`。網頁端的重連本來就走第 10 條的指數退避＋准入閘門，不會 0 ms 重來。
   - 這是第 10 條要求的「自動重試要有次數上限與退避」；退避計時器只在 viewer 已經有卡住的 full 時才存在（沒人看＝0），不讀 API／DB。
3. **心跳／平常寫入不變**；`pushCombat` 的 held 重播不變（它自己有 gap 標記，不需要 full）。

不採用的做法：把 `response.write` 的 false 全部忽略（會讓真正慢的讀者無限堆緩衝，違反第 7 條）；放寬 16KB（中控禁止）。

## 4. #256 本身：物品詳細資料走哪條路
**選擇：分段、伺服器推送、去重的「物品資料事件」（分段 delta 的一種），不採「事件觸發的整包讀取」。**
- full、delta 回到只帶 Native 的 `i/id/n/eq/rf/c/o`（＝main 的大小，索引資訊），不再內嵌 `category name aegisName equipTarget slotCount equipLocations`。
- 新增 SSE 事件 `itemfacts`：`{v:1,t:'itemfacts',items:[{id,category,name,aegisName,equipTarget,slotCount,equipLocations},…]}`。每個 viewer 記住「已送過哪些 itemId」（`factsSent`，上限 4096，最舊先丟），只送沒送過的 id；單一事件 ≤ 6 KB（超過就拆成多個事件，同一次寫入）；事件放在引用它的 full／delta **前面**（同一條 TCP 串流有序），所以背包第一次畫就有分類，不會閃 0。
- 寫入若被丟（viewer congested），這批 id 不算已送（寫入成功才登記），下一個 frame 會補。
- 瀏覽器：`state-delta.js` 新增 `itemfacts` 處理（不需要 seq、不影響 gap 判斷）：記進 `itemFacts` 表（上限 4096，最舊先丟，與伺服器同規則），`project()` 用它當每格的 catalog；若畫面上已有同 id 但沒有資料的格子（理論上只在遺失後補送時）就更新那幾格。app.js 多一個 `addEventListener('itemfacts')`。
- 理由（為什麼不是讀 `/api/state`）：
  1. 重連／切分頁籤＝重新進場，每次都要補物品資料；「事件觸發的讀取」意味著每次重連打一次 DB（lean 讀取 N=1000 同時重連＝1000 次大查詢），違反第 4、5 條（連線不冷載入、熱路徑 0 SQL）。推送版本 0 SQL，資料來自記憶體快取（已有 ITEM_FACTS_CACHE）。
  2. 讀取回來的時間不確定，畫面會有一段「有格子沒分類」；推送版本在同一條串流、同一次寫入，順序有保證。
  3. 物品資料與角色無關、只依 itemId，可去重；每個連線每個 id 只送一次，之後的 delta（撿到同樣物品）是 0 額外 bytes（head 上每格 +140–163 B）。
- 不需要門檻判斷：一律走 `itemfacts`，路徑單一（少一個分支＝少一種沒被測過的狀況）。
- 登記（flow-registry.json 尚未合併，PR 內文列出）：SSE 事件 `itemfacts`（server→browser，無計時器、無 fetch、無 SQL）；新計時器：drain 退避重送（server，viewer 卡住時才存在，unref）。無新路由、無新 fetch、無新 Native frame。

## 5. N=1000 估算（INFERENCE，之後用腳本量到數字寫進 REPORT）
- 一般連線：full ≤ 7.5 KB（200 格普通背包，與 main 相同）＋ itemfacts ≤ 200 個不同 id × ~145 B ≈ 29 KB，一次寫入、只在連線／全量時送一次；1000 人同時進場 ≈ 36 MB（head 上是同樣總量但塞在 full 裡，還會風暴）；進場本來就受准入閘門排程（第 10 條）。
- 平常：delta 不再每格 +163 B；只有「這條連線第一次看到的 itemId」才多一個 ~145 B 項目。掛機撿同樣物品＝0 額外 bytes。
- SQL：0 句。CPU：facts 物件走既有快取（每 itemId 一次查），序列化每個 viewer 每個 id 一次。
- 風暴防護：單一 viewer 的 full 重送由「無限」變「最多 6 次、總等待 ≈ 8 s、之後關閉」；正常路徑（沒有缺口）0 次重送。

## 6. 測試計畫（先 FAIL 再修）
- 新檔 `scripts/test-g211-full-storm.mjs`（真 http socket＋真 broker）：
  - 通用：無 itemFacts、卡片＋隨機屬性的 200 格背包（full 22 KB）→ 客戶端收到的 full 數 = 1。改前 FAIL（8,156）。
  - 通用：drain 空窗內不斷有事件被丟 → full 次數有界、有退避、超過上限後關閉並留痕。改前 FAIL。
  - #256：真 `inventoryItemFacts`，背包 110 格與 200 格 → full ≤ 16 KB、每個 frame ≤ 16 KB、full 數 = 1、每格的 itemfacts 都到、重連（resume 同 viewer 不重送、新 viewer 重送）。改前 FAIL（full 數＞1 或 full > 16KB）。
- 既有 `test-g211-inventory-entry-hydrate.mjs`：測試用假 EventSource 要能吃「一次寫入多個 frame」（真 SSE 解析器本來就會）；新增 200 格背包經真 app.js 畫面分類齊全。
- 變異：拿掉 lost 判斷、拿掉退避／上限、full 內嵌物品資料、facts 寫入前先登記，各自要 FAIL。
- 其餘：`npm run test:g211-notify` 拆組全套 0 FAIL；`localci.sh` 全綠（輸出 fix-storm/localci.txt）。
