# G8L-211 連線登記表（P-GUARD）

`docs/g211/flow-registry.json` 是 FLOWS（F001 起 167 列（F001–F178 中有編號的 163 列＋GUARD＋ 新增 F179–F182））在 repo 裡的版本。守門分兩層，用同一份資料：

- **靜態層** `scripts/check-flow-registry.mjs`＋`scripts/flow-ast.mjs`：用 repo 既有的 typescript（devDependency）把 JS／MJS 解析成 AST，比對程式與登記表，沒登記就 FAIL。要找哪些名稱（網路原語、包裝函式、整包載入函式、計時器、生命週期事件、觸發建構子、全域物件、計時器模組）全部讀登記表的 `rules`。
- **執行期層** `scripts/g211-flow-probe.mjs`＋`scripts/g211-page-fixture.mjs`：把真的 dashboard 頁面（`index.html` 的每個 `<script>`，含頁面之後動態載入的）放進 node:vm，fetch／EventSource／XMLHttpRequest／WebSocket／sendBeacon／換頁／計時器全部由探針接管、用虛擬時鐘跑；假伺服器的路由處理也包一層，記每個客戶端對每個 API 的呼叫。頁面閒置期間對同一個不在例外清單的 API 讀 ≥2 次＝FAIL。閒置期間觸發的事件就是 `rules` 的生命週期事件（`runtime.leaveEvents` 除外）。

## A0 build 期限（D7，2026-11-05）

`P-A0-APPEARANCE` 的 raw loader 登記兩個一次性 timeout：buildLook 送出後 20 秒送 cancel；再等 2 秒無 ACK 就 terminate 該 Worker。ACK 須在 Worker AbortController 中止 fetch／reader 並完成 build 清理後回覆；主緒收到 ACK 或已 terminate 才釋放 reservation／borrow pins。不是讀狀態或重送載入，不自動重試；queued＋in-flight build 沿 RPC 上限 128，滿時拒絕最舊 queued。

## 內容

- `flows[]`：`{id, domain, name, mechanism, owner}`，id 是 F 編號，owner 是負責項目。
- `entries[]`：`{kind, file, key, flow, n?, residual?, orphan?}`。位置＝`file`＋`key`（程式文字，不用行號）；`flow` 填 F###、`P-xxx` 工作包、`UI`（純畫面）或 `UNTRIAGED`（尚未歸類）；同一 key 出現 n 次才寫 `n`；`orphan` 見「SSE 配對」。
- `rules`：兩層共用的名稱清單（`networkPrimitives`、`wrappers`、`loaders`、`clientTimers`、`memberTimers`、`serverTimers`、`timerModules`、`globalObjects`、`lifecycleEvents`、`globalOnlyEvents`、`triggerConstructors`、`dynamicCode`）。缺一個或空的＝`RULES_MISSING`；清單只能加，不能刪（單元測試比對 origin/main）。
- `runtime`：執行期層的設定。`exceptions` 逐條引用鐵律「不算違規」的原文（只減不增）；`allow` 是具名的例外列（要指名一條 exception、match、reason、`by:"G8L-<n>"`，只能收緊）；`residual` 是**還在程式裡的違規**，要有 `until`、`owner`、`reason`，過期 FAIL、修好了要刪（沒有任何情境再出現它＝測試 FAIL）、期限只能提前；`leaveEvents` 是閒置時不觸發的事件（離開頁面／真的斷線，另有斷線情境）；`idleSeconds` 只能加長。
- `allow[]`：靜態層誤報例外，每筆要 `{kind, file, key, reason, by:"G8L-<n>"}`，筆數上限寫死在 `LIMITS.allowMax`（現為 0）；沒有萬用略過。
- 不掃清單只在 `scripts/check-flow-registry.mjs` 的 `DEFAULT_EXCLUDE`；登記表寫 `exclude` 直接 FAIL（`EXCLUDE_IN_REGISTRY`）。`DOM_EVENTS`（判斷 SSE 監聽用）也留在程式裡：往裡面加名字會藏住 SSE 監聽。

## 靜態層掃什麼（AST）

寫法不影響判定：可選呼叫 `x?.()`、別名（`const t = setTimeout`、`{ setInterval: every } = window`、參數預設 `{ setTimer = setTimeout }`、`import { setInterval as tick } from 'node:timers'`、`import * as T`、`require('timers')`、`await import('node:timers')`、`const w = window; w.fetch()`）、全域物件（`window`／`globalThis`／`self`／`top`／`parent`／`frames`，含 `?.` 與字面括號 `globalThis['setTimeout']`）、`.call`／`.apply`／`.bind` 都看得到。

| kind | 範圍 | key |
| --- | --- | --- |
| route | `dashboard.mjs` 與它遞迴 import 的檔：`/api/…`、`/auth/…` 字面值與路由 regex；用路徑算出來的一段比字面（`pathname.slice(n) === 'x'`、`split('/')` 解構、衍生變數、`switch`、`[...].includes`） | `METHOD path`；子路由 `METHOD sub:x` |
| client-call | `dashboard/**`：`/api/…`、`/auth/…` 字面值；網路原語、包裝函式、整包載入函式的每個呼叫點（含別名、`?.(`、`.call`）；`new XMLHttpRequest`；`location.reload()`；它們當值交出去（`alias::`）；算出來或字串程式碼：`window[name]()`、`window[name] = …`、`eval`、`new Function`、`Reflect.apply(fetch…)`、`setTimeout('code')`（`computed::`） | 路徑、`呼叫(第一個參數`、`reload::`、`alias::`、`computed::`＋該行 |
| client-timer | `dashboard/**`：**每個**計時器呼叫（含別名）與 `AbortSignal.timeout`／`scheduler.postTask`／`scheduler.wait`；計時器當值；觸發點 `trigger::`：生命週期事件的 `addEventListener`（事件名經 `const`、`for…of [...]`、`[...].forEach`、`?:` 解析；**解析不出來＝未知觸發，一律留列**）、`blur`／`focusin`／`focusout`／`resume`／`freeze` 掛在 window／document／body 上、on 屬性（`.onfocus =`、`['onfocus'] =`、`??=`）、`Object.assign`／`defineProperty(window, { onfocus })`、觸發建構子；整包載入函式當值傳出（`trigger-ref::`）；自我排程（`f().then(f)`、`.then(() => f())`、`queueMicrotask(f)`、async 函式不 await 地呼叫自己）與 `while (true)`／`for (;;)` 內有 await（`loop::`） | `interval::`／`timeout::`／`timeout-poll::`／`raf::`／`idle::`／`abort-timeout::`／`task::`／`alias::`／`trigger::`／`trigger-ref::`／`loop::`＋該行；純畫面填 `flow: UI` |
| server-timer | 伺服器檔：`setInterval`／`setTimeout`／`setImmediate` 的呼叫（含別名、`?.(`、`globalThis.`、timers 模組）、當值交出（`alias::`）、`eval` 等（`computed::`）、import timers 模組（`import timers`／`import timers/promises`） | 該行文字 |
| sse-event | `*sse*.mjs` 送出的事件名（物件形式、`writeFrame(`、`type ===`，以及字串／樣板裡的 `event: 名`；`event: ${x}` 是動態送出 `send?::該行`，要登記）；前端 `addEventListener` 的 SSE 監聽 | `send:名`／`send?::該行`／`listen:名` |
| relay-frame | `pa-notify-relay.mjs` 的 frame 種類、指令字、轉送的 Native aux 種類 | 名稱／`aux:名` |
| internal-guard | 伺服器檔：名稱像 `*loopback*Request`／`*local*Request` 的函式，與 `/api/internal/…` 路由 | 函式名／路由 key |
| native-frame、udp | Native repo（見下） | `frame:`／`combat:`／`verb:`／`line:`／`notify_result:`；`PA_*_V<n>` |
| udp | `PA_*_V<n>` 字面值 | 名稱 |
| import | 伺服器檔與前端檔：路徑是算出來的動態 import（`import(path)`） | `import(該行` |

註解不算；字串、樣板文字、regex 裡的字不算程式。`test-*`、`tests/`、`krm-*`、`deploy*`、`dev-console/` 不掃，**但正式程式載入的檔一定掃**：被 `dashboard.mjs`（遞迴）或被掃的前端檔 import（靜態、動態、帶 `?v=`、`/` 開頭＝dashboard 網站根、樣板路徑 `./x-${n}.mjs` 比對該目錄的檔）、`dashboard/**/*.html` 的 `<script src>`、前端程式裡寫成字串的腳本路徑（`loadDeferredScript('/x.js?v=1')`）。HTML 的 inline `<script>` 與 `on*=` 屬性也當前端程式掃（file＝該 html）。

## 執行期層

- 情境：`game`（登入、進遊戲一次＝使用者動作，之後閒置）、`login`（未登入的登入頁閒置）、`drop`（同 game，閒置中伺服器斷掉串流一次：重新進場一次合法、重連風暴不合法）、`actions`（閒置中快速改 5 次音量＝一次 debounce 寫入；兩次分開的按鈕各讀一次）。閒置期間每 15 秒心跳、每 10 秒 Native delta、每 5 秒輪流觸發一個生命週期事件（每個至少兩次）與 BroadcastChannel 訊息；MutationObserver 只在被觀察的元素真的變動時觸發。
- 判定（`IDLE_REPEAT_READ`）：閒置後的 API 讀取（GET／HEAD、EventSource、WebSocket、換頁）依「客戶端＋端點＋來源」分組，≥2 次＝FAIL。來源＝閒置（計時器、事件、推送）或某一次使用者動作（動作後 5 秒內它引起的讀取，含 debounce）。`entry-read`（進場讀一次）與 `user-action`（每次動作自成一組）這兩條例外**只有登記表列名時才生效**。另有 `STRING_TIMER`（字串計時器）、`REQUEST_STORM`（超過 2000 次請求）、`SERVER_TIMER_SQL`（伺服器計時器跑 SQL 而沒有具名 allow；抓漏安全網以 `state-sse-safety-net` 列名，每秒 ≤0.2 句）。
- `runtime.residual` 現有 0 筆：`R-1`（分頁隱藏時關 SSE、回前景重開，F013／F015）已由 PK-W3（12/16）刪除：背景保持 SSE、切頁籤／角色面板／世界地圖只 POST `/api/web-presence`，page-fixture `lifecycle` 情境證明 0 次額外 GET、0 次重開。釘選只准減少，不准再加。

## 判定

- 掃到、登記表沒有 → `UNREGISTERED_FLOW`；登記了、程式已沒有 → `STALE_REGISTRY`（刪功能要同時刪登記）。
- `UNKNOWN_FLOW`、`UNTRIAGED_OVER_BASELINE`（`UNTRIAGED` 總數超過 `LIMITS.untriagedMax`，只減不增）、`RESIDUAL_EXPIRED`、`ALLOW_*`、`RULES_MISSING`、`RUNTIME_MISSING`、`RUNTIME_*_INVALID`／`RUNTIME_RESIDUAL_EXPIRED`。
- SSE 配對：`send:x` 要有人 `listen:x`、`listen:x` 要有人 `send:x`（EventSource 內建的 open／error／message 除外）；relay 轉送的 `aux:x` 還要是釘選表 `docs/g211/native-contract/notify-events.json`（Native 產生）的外框 x（CI 也檢查，不需要 `NATIVE_REPO`）。不成對＝`SSE_ORPHAN`；表有外框 x 卻還留著 orphan 理由＝`ORPHAN_STALE`；表有外框 x 但 relay 不轉送＝`NATIVE_FRAME_DROPPED`，要在那一列寫 `orphan: "理由"`；空理由＝`ORPHAN_REASON_MISSING`。
- internal-guard：loopback 函式本身要排除 `cf-*`（`startsWith('cf-')` 或同時擋 `cf-ray`／`cf-connecting-ip`），或呼叫一個這樣的函式；否則 `INTERNAL_GUARD_UNSAFE`。`/api/internal/…` 路由的處理範圍是測它路徑的那個 `if`（AST）：名稱像 loopback 的 guard 的答案必須**決定**東西（if／?: 條件、`&&`／`||`、return，或存進變數後被這些讀到）；繼承安全、自己判斷並回應答的 helper（如 `queryCounterResponse`）結果有被使用即可。`guard(request);`、`await guard(request);`、`const ok = guard(r); return …` 都不算。否則 `INTERNAL_UNGUARDED`。
- `UNTRIAGED_CEILING_SLACK`、`FLOWS_WITHOUT_ENTRIES_OVER_BASELINE`／`FLOWS_WITHOUT_ENTRIES_CEILING_SLACK`：上限只能往下（CLI 才檢查）；單元測試另比對 origin/main 的 `LIMITS`。
- `KNOWN_GAP_EXPIRED`／`KNOWN_GAP_INVALID`：每個已知缺口都要有 `until` 與 `owner`，過期 FAIL。
- 釘死（`scripts/test-g211-flow-guard-pins.mjs`，比對 `git show origin/main:` 的檔；main 還沒有這些檔時用本 PR 出貨時的快照）：已知缺口期限只能提前、不能刪（只能移到 `FIXED_GAPS` 並寫出證明它的單元測試名稱）、owner 不能清空；`LIMITS` 只降；`rules` 只增；`runtime.exceptions`／`allow`／`residual`／`leaveEvents` 只減或收緊；`idleSeconds` 不縮短。CI 在跑測試前先 fetch origin/main；拿不到 main 就 FAIL（不跳過）。
- Native：設 `NATIVE_REPO`（git repo，讀 `NATIVE_REF`，預設 `origin/main`）才檢查；沒設就 SKIP 並印 WARN，不 FAIL（CI 沒有 Native checkout）。改 Native frame 的 PR 要在本機設 `NATIVE_REPO` 跑一次。

指令：`npm run check:flow-registry`（加 `--json` 或 `--print-inventory`）；`node --experimental-vm-modules scripts/g211-page-fixture.mjs [--scenario=game|login|drop|actions] [--sample=<id>] [--json]`。測試：`scripts/test-check-flow-registry.mjs`、`scripts/test-flow-ast.mjs`、`scripts/test-g211-flow-guard-pins.mjs`、`scripts/test-g211-flow-bypass-corpus.mjs`（三輪審查的所有繞過樣本＋本輪新寫法，`scripts/fixtures/g211-flow-bypass-samples.mjs`）、`scripts/test-g211-runtime-probe.mjs`。全部在 `test:g211-notify` 裡（CI 跑這一步）。

## 合併時順手登記

任何新增路由、前端呼叫、計時器、觸發點、SSE 事件、relay／Native frame、UDP 的 PR，要在同一個 PR 的 `entries` 加對應列，`flow` 填實際的 F###／P-xxx／UI，不可填 `UNTRIAGED`（會超過上限）。尚未合併的 W2、C1、E3、#254、#256 合併 main 後，先跑 `npm run check:flow-registry`，照 `UNREGISTERED_FLOW` 的 kind／file／key 逐列補上再推；再跑一次 `test-g211-runtime-probe.mjs` 看執行期層。

## 後續補登（尚無程式列的 flow）

守門每次印 `WARN N flows have no code rows yet: F…`（`--json` 的 `flowsWithoutEntries`）。規則：PR 動到清單上的 flow，就在同一個 PR 把它的程式列從 `UNTRIAGED` 改成該 F 編號（或新增列）；N 只減不增，上限寫死在 `LIMITS.flowsWithoutEntriesMax`（現為 40），變多就 FAIL、變少要同步調低。不准用萬用略過或假列湊數。

## 已知缺口（尚未檢查）

清單寫死在 `scripts/check-flow-registry.mjs` 的 `KNOWN_GAPS`，守門每次都印 `WARN known gap GAP-n: …`（`--json` 的 `knownGaps`／`knownGapDates`）。每項都有期限與負責項，過期 FAIL；單元測試核對本節與程式兩邊編號一致，並比對 origin/main 防止延期或偷刪。

目前沒有已知缺口（`KNOWN_GAPS` 為空）。PK-G（12/16 輪詢盤點）把四項全部移到 `FIXED_GAPS`，各附證明測試：
- GAP-1（已關）：全域物件被當普通值交出去、用算出來的名字讀、或程式文字執行，靜態層看不到；執行期層照樣抓到（`scripts/test-g211-runtime-probe.mjs`「GAP-1: …」）。
- GAP-2（已關）：伺服器計時器改由 `scripts/check-no-state-polling.mjs` 第 (5) 段管：正式伺服器載入的每個計時器／別名／迴圈／TTL 重讀都要在 `scripts/no-polling-allowlist.mjs` 有分類，否則紅（`scripts/test-check-no-state-polling-ext.mjs`「violation 1: …」）。
- GAP-3（已關）：每條 `/api/internal` 路由用穿隧請求實跑，不論守門函式叫什麼名字都必須先回 404、不碰別的東西；不在自己 if 裡的路由直接紅（`scripts/test-g211-internal-loopback.mjs`「GAP-3: …」）。
- GAP-4（已關）：使用者動作後的讀取由 TT A4 計，A4 從只跑 wired 列擴到全部 legacy 列；既有違規只准在 `A4_LEGACY_ALLOWLIST`（帶 pkg＋until，只減不增）（`scripts/test-g211-tt-commands.mjs`「legacy A4: …」）。

另：Native 外框／事件的配對讀釘選表，CI 照跑；`native-frame` 列（`NATIVE_REPO` 才掃的 Native 原始碼）仍只在本機檢查（沒設時守門印 WARN）。

`nativeEvents`（頂層物件）：釘選表每一種事件（id＝`<外框>.<種類>`，例 `sight.e.petstate`、`social.chatroom.kick`）各一列 `{flow, consumer:[檔…]}` 或 `{flow, ignored:"理由"}`。表多一種沒列＝`NATIVE_EVENT_UNREGISTERED`；列的事件表已沒有＝`NATIVE_EVENT_STALE`；consumer 檔不存在或沒有該種類名＝`NATIVE_EVENT_CONSUMER`；flow 不存在＝`NATIVE_EVENT_FLOW`。Web 自產、與 Native 同名的 SSE（`send:social` 聊天就緒）在該列標 `"source":"web"`，不改名。Web 手抄 Native 常數（`combat-frame.mjs`、`pa-notify-relay.mjs` GACHA_HINT_KEYS、`odin-entities.js` fields）由 `scripts/test-g211-native-events-pins.mjs` 對齊釘選表。

## 殘留路由

P-RETIRE 殘留路由已清空（`/api/combat-snapshot` 已於 12/16 PK-W1 刪除，F147 退休；`GET /api/auction` 已於 12/17 PK-W2 刪除，F151 退休）；之後再有殘留路由，照例登記成 `flow: P-RETIRE` 加 `residual` 期限，到期沒拆就 FAIL。`/api/live-position`（F148）、`/api/character-reset-command`（F150）、PA_EVT_V1（F154）與無 Native producer 的 aux reset consumer（F155）已在第二包移除；QUEST_PAGE 僅投影、不推進。角色重置指令與 command-result 保留。確認無 caller 並拆掉時同時刪那一列。`GET /api/quest-sequence`（F149）已在 P-RETIRE redo 移除，連同專用 helper 與登記列一併刪除；其他任務流程未因此退休。`GET /api/auction`（F151）原由 `ServiceEntrySession` 重開已結案進場時的動態 `serviceSnapshotPath('AUCTION')` 呼叫；PK-W2 改為拍賣重開也走收據直開，路由、`readAuctionEntry` 與登記一起刪除。

## 目前登記

`UNTRIAGED` 已清零（GUARD＋，2026-10-20）：每列都有 F 編號、P-xxx 或 UI，`LIMITS.untriagedMax` 為 0，新增列填 `UNTRIAGED` 一律紅。多路由合一的列（item-action、ownership/commands、quest-runtime／assassin-quest、social、worldtree 樣板）只能填一個 F，填的是主要那個；逐動作的 F 對照由 PK-TT 的指令表負責（見下節）。本表的 native 列來自 Native `origin/main`（sha 見 JSON 的 `native`）。

A0 raw 的 R7 已退休逐格合成 scene／lease 與換動作補貨的 postTask／MessageChannel，改為換裝／進場時準備檔級分頁圖集與繪製程式；換動作、方向、格號只查整數表，不發 RPC。`P-A0-APPEARANCE` 保留 Worker 收訊、不可變素材下載與串流讀取，並精確登記 loader 每 10 秒的 `scheduleCollect()`：在 rAF 外由 requestIdleCallback（無此 API 則 setTimeout 0）每批最多回收 5 個完整外觀 variant／剩餘檔 variant，接續到清完；只收閒置至少 30 秒、無引用且未載入中的資源，純記憶體清理、不讀網路／遊戲狀態。預留競爭採 FIFO 等待；真實記憶體不足先收可回收 variant，再釋放選用頭部合併，判斷不含其他 build 的預留。dispose 清除 interval／idle callback 並釋放資源。

## #276 權限包裝產生的 route（#294 刪 supply-cycle、P-ASYNC-Q 刪 status-point 後剩 6 列）（R10 對齊，2026-10-20）

#276 把 `dashboard.mjs` 的 handler 呼叫包進 `withLegacyHandlerNativeWaitPermit(site, branch, name, fn)`；第 2 參數 `branch` 是分支脈絡字串（由 `scripts/handler-native-wait-ast.mjs` 產生、截斷到固定長度），內含像 `url.pathname==='/api/con` 的片段。靜態層的 `API_LITERAL`（`check-flow-registry.mjs`）看到「引號＋/api/…＋引號」就當 route 字面值，所以這些被截斷的字串各產生一列 `ANY /api/xxx…`。守門設計不改、不加例外，照規定登記：6 列都登在 `entries`（`flow` 取該路由原本的 F 編號，`src` 欄寫程式出處）：

| key（截斷後） | flow | 程式出處（`ops/ro-stack/dashboard.mjs`，permit 包裝） |
| --- | --- | --- |
| `ANY /api/con)>try` | F109 | `PUT /api/config` → `savePlayerConfig` |
| `ANY /api/cha)` | F043 | `POST /api/characters/release`（F023）與 `POST /api/character-reset`（F043）兩處共用 |
| `ANY /api/gri)>if(controllerStatus.availab)` | F102 | `POST /api/grind-target`：SERVER_AGENT 走 `commandAdmission.admitCommandRow`（hunt.target）；`queueManualRainbowIntent` 只留管理選圖 |
| `ANY /api/wor)` | F101 | `POST /api/world-map-teleport`：玩家走 `commandAdmission.admitCommandRow`（travel.town，含 preserveTrip）；不再經 page-open helper |
| `ANY /api/ite)` | F030 | `POST /api/item-action` → `queueItemAction` |
| `ANY /api/aut)>if(controllerStatus.availab)` | F110 | `POST /api/automation` → `queueCanaryAutomation` |

這些 key 是脈絡字串被截斷的樣子，不是新路由：該路由本身的 `POST /api/…` 列早就登記。wait 站點的脈絡字串一改，key 就會跟著變；改脈絡字串的 PR 要同步改這 7 列（或把字串改成不含引號，列就會變成 STALE 要刪）。W-HUNT-b／P-ASYNC-2～5 把對應 handler 的 permit 拿掉時，同一個 PR 刪對應的列。

## 移交 PK-TT（MASTER-PLAN C1；GUARD＋ 不做的 4 條規則）

unify 原本要在 GUARD＋ 加的 4 條新規則，全部改由 PK-TT 的表驅動檢查做，**這裡不實作、不留半套檢查**：

| 規則 | 由誰做 | 本檔留的接口 |
| --- | --- | --- |
| handler 不讀 read model、不等 Native | TT A2（用 #276 的 `runWithHandlerNativeWaitContext`） | `route` 列的 `flow` 是 TT 指令表 `flow` 欄的對照基準；UNTRIAGED 已清零，TT 不會因 F 編號缺而紅 |
| 指令結果後不 refresh／不重讀 | TT A4（`scripts/g211-page-fixture.mjs` 加 `command` 情境，判定沿用 `IDLE_REPEAT_READ`，另加 `A4_REFRESH:`） | 執行期層的 page fixture 與判定函式保持現狀供 TT 擴充；F179（指令追蹤與結果讀回）、F180（頁面生命週期）是 TT 要看的兩個 flow |
| 拒絕原因碼都有白話 | TT C1 | 無（不在連線登記表範圍） |
| Native 新欄位都有對照列 | TT B1 | `native-frame` 列只管「Native 有沒有送這種 frame」，欄位對照不在本表 |

TT 上線時若需要新增 `entries` 欄位或 `flows` 列，照本檔「合併時順手登記」與釘選規則走（只減不增、比對 origin/main），不另開第二份登記表。
