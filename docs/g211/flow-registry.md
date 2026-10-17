# G8L-211 連線登記表（P-GUARD）

`docs/g211/flow-registry.json` 是 FLOWS（F001 起 163 列）在 repo 裡的版本；`scripts/check-flow-registry.mjs` 每次 CI 比對程式與登記表，沒登記就 FAIL。

## 內容

- `flows[]`：`{id, domain, name, mechanism, owner}`，id 是 F 編號，owner 是負責項目。
- `entries[]`：`{kind, file, key, flow, n?, residual?, orphan?}`。位置＝`file`＋`key`（程式文字，不用行號）；`flow` 填 F###、`P-xxx` 工作包、`UI`（純畫面）或 `UNTRIAGED`（尚未歸類）；同一 key 出現 n 次才寫 `n`；`orphan` 見「SSE 配對」。
- `allow[]`：誤報例外，每筆要 `{kind, file, key, reason, by:"G8L-<n>"}`，筆數上限寫死在 `LIMITS.allowMax`（現為 0）；沒有萬用略過。
- `wrappers`：額外的前端包裝函式名，只能「加」，內建清單在 `DEFAULT_WRAPPERS`。
- 不掃清單只在 `scripts/check-flow-registry.mjs` 的 `DEFAULT_EXCLUDE`；登記表寫 `exclude` 直接 FAIL（`EXCLUDE_IN_REGISTRY`）。

## 掃什麼

| kind | 範圍 | key |
| --- | --- | --- |
| route | `dashboard.mjs` 與它遞迴 import 的檔：`/api/…`、`/auth/…` 字面值與路由 regex | `METHOD path`（method 只看同一個條件式，抓不到＝ANY） |
| client-call | `dashboard/**`：`/api/…`、`/auth/…` 字面值；`fetch`／`EventSource`／`sendBeacon`／`WebSocket`／包裝函式（`api`、`request`、`serviceRequest`…）與整包載入函式（`refresh`、`refreshOnce`、`refreshState`、`loadState`、`pollState`、`loadGameEntryLeanState`）的每個呼叫點；`location.reload()`；`fetch`／`EventSource` 當值用（`const f = window.fetch`、`fetcher = fetch`） | 路徑、`呼叫(第一個參數`、`reload::該行` 或 `alias::該行` |
| client-timer | `dashboard/**`：**每個** `setInterval`／`setTimeout`（具名 callback 也算）／`requestAnimationFrame`／`requestIdleCallback`／`AbortSignal.timeout`／`scheduler.postTask`／`scheduler.wait`；計時器當值用（`const t = window.setTimeout`、`{ setInterval: every } = window`、`setTimer = setTimeout`）；觸發點（`trigger::`）：`focus`／`visibilitychange`／`pageshow`／`pagehide`／`online`／`offline`／`storage`／`message`／`messageerror`／`popstate`／`hashchange` 的 `addEventListener`（單引號、雙引號、樣板字串都算）與 on 屬性（`window.onfocus =`、`bc.onmessage =`），以及 `new IntersectionObserver`／`MutationObserver`／`ResizeObserver`／`PerformanceObserver`／`ReportingObserver`／`BroadcastChannel`／`MessageChannel`／`Worker`／`SharedWorker`；整包載入函式當值傳出去（`addEventListener('x', refresh)`、`setTimeout(refresh)`、`obj.cb = refresh`、`new MutationObserver(loadGameEntryLeanState)`、`const r = refresh`、`{ refreshState }`，`trigger-ref::`） | `interval::`／`timeout::`／`timeout-poll::`／`raf::`／`idle::`／`abort-timeout::`／`task::`／`alias::`／`trigger::`／`trigger-ref::` ＋該行文字；純畫面填 `flow: UI` |
| server-timer | 伺服器檔：`setInterval`／`setTimeout`／`setImmediate`／`timers/promises` | 該行文字 |
| sse-event | `*sse*.mjs` 送出的事件名；前端任何 `addEventListener`：接收者是 EventSource（`new …EventSource(` 指定的變數或名稱含 stream／source／sse）或事件名不是標準 DOM 事件（自己 `new CustomEvent` 派送的除外） | `send:名`／`listen:名` |
| relay-frame | `pa-notify-relay.mjs` 的 frame 種類、指令字、轉送的 Native aux 種類 | 名稱／`aux:名` |
| internal-guard | 伺服器檔：名稱像 `*loopback*Request`／`*local*Request` 的函式，與 `/api/internal/…` 路由 | 函式名／路由 key |
| native-frame、udp | Native repo（見下） | `frame:`／`combat:`／`verb:`／`line:`／`notify_result:`；`PA_*_V<n>` |
| udp | `PA_*_V<n>` 字面值 | 名稱 |
| import | 伺服器檔與前端檔：路徑是算出來的動態 import（`import(path)`） | `import(該行` |

掃描前先去掉註解；呼叫點、計時器、觸發點、當值用只看真的程式（字串、樣板文字、regex 裡的字不算）。`test-*`、`tests/`、`krm-*`、`deploy*`、`dev-console/` 不掃，**但正式程式載入的檔一定掃**：被 `dashboard.mjs`（遞迴）或被掃的前端檔 import（靜態、動態、帶 `?v=`、`/` 開頭＝dashboard 網站根、樣板路徑 `./x-${n}.mjs` 比對該目錄的檔）、`dashboard/**/*.html` 的 `<script src>`、前端程式裡寫成字串的腳本路徑（`loadDeferredScript('/x.js?v=1')`）。HTML 的 inline `<script>` 與 `on*=` 屬性也當前端程式掃（file＝該 html）。

## 判定

- 掃到、登記表沒有 → `UNREGISTERED_FLOW`；登記了、程式已沒有 → `STALE_REGISTRY`（刪功能要同時刪登記）。
- `UNKNOWN_FLOW`（flow 不是已知 F 編號／P-xxx／UI／UNTRIAGED）、`UNTRIAGED_OVER_BASELINE`（`UNTRIAGED` 總數超過 `LIMITS.untriagedMax`，只減不增）、`RESIDUAL_EXPIRED`（`residual` 到期日已過）、`ALLOW_*`（例外格式錯、多餘或超額）。
- SSE 配對：`send:x` 要有人 `listen:x`、`listen:x` 要有人 `send:x`（EventSource 內建的 open／error／message 除外）；設了 `NATIVE_REPO` 時，relay 轉送的 `aux:x` 還要有 Native `frame:x` 產生者。不成對＝`SSE_ORPHAN`，要在那一列寫 `orphan: "理由"`；空理由＝`ORPHAN_REASON_MISSING`。
- internal-guard：loopback 函式本身要排除 `cf-*`（`startsWith('cf-')` 或同時擋 `cf-ray`／`cf-connecting-ip`），或呼叫一個這樣的函式；否則 `INTERNAL_GUARD_UNSAFE`。`/api/internal/…` 路由那一行起最多 6 行（到下一個 `pathname` 條件前為止，不能借鄰居的檢查）要呼叫安全的 loopback 函式（直接或間接）**並使用它的結果**（`if (!guard(request))`、`const r = guard(…)`）；單獨一行 `guard(request);`／`await guard(request);` 把結果丟掉，不算。否則 `INTERNAL_UNGUARDED`。
- `UNTRIAGED_CEILING_SLACK`：`UNTRIAGED` 比 `LIMITS.untriagedMax` 少時要同步調低（CLI 才檢查）；單元測試另釘住上限只能往下。
- `FLOWS_WITHOUT_ENTRIES_OVER_BASELINE`／`FLOWS_WITHOUT_ENTRIES_CEILING_SLACK`：沒有程式列的 flow 數比 `LIMITS.flowsWithoutEntriesMax` 多＝FAIL，少＝要同步調低（CLI 才檢查）；單元測試釘住上限只能往下。
- `KNOWN_GAP_EXPIRED`：下方已知缺口有期限的，過了期限守門 FAIL。
- Native：設 `NATIVE_REPO`（git repo，讀 `NATIVE_REF`，預設 `origin/main`）才檢查；沒設就 SKIP 並印 WARN，不 FAIL（CI 沒有 Native checkout）。改 Native frame 的 PR 要在本機設 `NATIVE_REPO` 跑一次。

指令：`npm run check:flow-registry`（加 `--json` 或 `--print-inventory`）。測試：`scripts/test-check-flow-registry.mjs`。兩者都在 `test:g211-notify` 裡（CI 跑這一步；不另開步驟以免重跑）。

## 合併時順手登記

任何新增路由、前端呼叫、計時器、SSE 事件、relay／Native frame、UDP 的 PR，要在同一個 PR 的 `entries` 加對應列，`flow` 填實際的 F###／P-xxx／UI，不可填 `UNTRIAGED`（會超過上限）。尚未合併的 W2、C1、E3、#254、#256 合併 main 後，先跑 `npm run check:flow-registry`，照 `UNREGISTERED_FLOW` 的 kind／file／key 逐列補上再推。

## 後續補登（尚無程式列的 flow）

守門每次印 `WARN N flows have no code rows yet: F…`（`--json` 的 `flowsWithoutEntries`）。規則：PR 動到清單上的 flow，就在同一個 PR 把它的程式列從 `UNTRIAGED` 改成該 F 編號（或新增列）；N 只減不增，上限寫死在 `LIMITS.flowsWithoutEntriesMax`（現為 85），變多就 FAIL、變少要同步調低。不准用萬用略過或假列湊數。

## 已知缺口（尚未檢查）

清單寫死在 `scripts/check-flow-registry.mjs` 的 `KNOWN_GAPS`，守門每次都印 `WARN known gap GAP-n: …`（`--json` 的 `knownGaps`）；有期限的過期就 FAIL（`KNOWN_GAP_EXPIRED`）。單元測試核對兩邊編號一致。

- GAP-1：間接或算出來的呼叫（`window['fe'+'tch']()`、`globalThis[name]()`、`Reflect.apply`、`eval`／`new Function`）抓不到。
- GAP-2：server-timer 的 `sql`／`needsViewer` 欄（規格 sql>0 沒標 viewer → FAIL）尚未實作；G8L-211 後續，期限 2026-11-30（到期守門 FAIL）。新增的 server-timer 本來就要登記，延後只少一個屬性檢查。
- GAP-3：internal-guard 是啟發式：guard 結果存進變數但之後沒檢查（`const ok = guard(r); return …`）會過；只讀路由起 6 行。
- GAP-4：只有整包載入函式與網路原語會被當「值」追蹤；其他函式掛到一般 DOM 事件（click、input…）不留列（生命週期／跨分頁事件、on 屬性、Observer、計時器另有 trigger 列）。

另：Native aux 產生者檢查需要 `NATIVE_REPO`；CI 沒有 Native checkout，所以 CI 只做 Web 端送收配對（沒設時守門印 WARN）。

## 殘留路由

P-RETIRE 要拆的 5 條路由（`/api/combat-snapshot`、`/api/live-position`、`/api/quest-sequence`、`/api/character-reset-command`、`GET /api/auction`）先登記成 `flow: P-RETIRE` 加 `residual: 2026-11-30`；到期沒拆就 FAIL。拆掉時同時刪那一列。

## 目前登記

多數列是 `UNTRIAGED`（來自 INVENTORY 的初次匯入），已能由端點對到 FLOWS 的列填了 F 編號；歸類工作逐 PR 把 `UNTRIAGED` 變少並同步調低 `LIMITS.untriagedMax`。本表的 native 列來自 Native `origin/main`（sha 見 JSON 的 `native`）。
