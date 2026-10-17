# G8L-211 連線登記表（P-GUARD）

`docs/g211/flow-registry.json` 是 FLOWS（F001 起 163 列）在 repo 裡的版本；`scripts/check-flow-registry.mjs` 每次 CI 比對程式與登記表，沒登記就 FAIL。

## 內容

- `flows[]`：`{id, domain, name, mechanism, owner}`，id 是 F 編號，owner 是負責項目。
- `entries[]`：`{kind, file, key, flow, n?, residual?}`。位置＝`file`＋`key`（程式文字，不用行號）；`flow` 填 F###、`P-xxx` 工作包、`UI`（純畫面）或 `UNTRIAGED`（尚未歸類）；同一 key 出現 n 次才寫 `n`。
- `allow[]`：誤報例外，每筆要 `{kind, file, key, reason, by:"G8L-<n>"}`，筆數上限寫死在 `LIMITS.allowMax`（現為 0）；沒有萬用略過。
- `exclude`／`wrappers`：不掃的檔案樣式、前端包裝函式名（改動要過審）。

## 掃什麼

| kind | 範圍 | key |
| --- | --- | --- |
| route | `dashboard.mjs` 與它遞迴 import 的檔：`/api/…`、`/auth/…` 字面值與路由 regex | `METHOD path`（method 只看同一個條件式，抓不到＝ANY） |
| client-call | `dashboard/**`：`/api/…` 字面值、`fetch`／`EventSource`／`sendBeacon`／`WebSocket`／包裝函式的呼叫點 | 路徑，或 `呼叫(第一個參數` |
| client-timer | `dashboard/**`：每個 `setInterval`、會讀資料的 `setTimeout` | 該行文字 |
| server-timer | 伺服器檔：`setInterval`／`setTimeout`／`setImmediate`／`timers/promises` | 該行文字 |
| sse-event | `*sse*.mjs` 送出的事件名、前端 EventSource 監聽的事件名 | `send:名`／`listen:名` |
| relay-frame | `pa-notify-relay.mjs` 的 frame 種類與指令字 | 名稱 |
| native-frame、udp | Native repo（見下） | `frame:`／`combat:`／`verb:`／`line:`／`notify_result:`；`PA_*_V<n>` |
| udp | `PA_*_V<n>` 字面值 | 名稱 |

掃描前先去掉註解；`test-*`、`tests/`、`krm-*`、`deploy*`、`dev-console/` 不掃。

## 判定

- 掃到、登記表沒有 → `UNREGISTERED_FLOW`；登記了、程式已沒有 → `STALE_REGISTRY`（刪功能要同時刪登記）。
- `UNKNOWN_FLOW`（flow 不是已知 F 編號／P-xxx／UI／UNTRIAGED）、`UNTRIAGED_OVER_BASELINE`（`UNTRIAGED` 總數超過 `LIMITS.untriagedMax`，只減不增）、`RESIDUAL_EXPIRED`（`residual` 到期日已過）、`ALLOW_*`（例外格式錯、多餘或超額）。
- Native：設 `NATIVE_REPO`（git repo，讀 `NATIVE_REF`，預設 `origin/main`）才檢查；沒設就 SKIP 並印 WARN，不 FAIL（CI 沒有 Native checkout）。改 Native frame 的 PR 要在本機設 `NATIVE_REPO` 跑一次。

指令：`npm run check:flow-registry`（加 `--json` 或 `--print-inventory`）。測試：`scripts/test-check-flow-registry.mjs`（已接進 `test:g211-notify` 與 ci.yml）。

## 合併時順手登記

任何新增路由、前端呼叫、計時器、SSE 事件、relay／Native frame、UDP 的 PR，要在同一個 PR 的 `entries` 加對應列，`flow` 填實際的 F###／P-xxx／UI，不可填 `UNTRIAGED`（會超過上限）。尚未合併的 W2、C1、E3、#254、#256 合併 main 後，先跑 `npm run check:flow-registry`，照 `UNREGISTERED_FLOW` 的 kind／file／key 逐列補上再推。

## 殘留路由

P-RETIRE 要拆的 5 條路由（`/api/combat-snapshot`、`/api/live-position`、`/api/quest-sequence`、`/api/character-reset-command`、`GET /api/auction`）先登記成 `flow: P-RETIRE` 加 `residual: 2026-11-30`；到期沒拆就 FAIL。拆掉時同時刪那一列。

## 目前登記

多數列是 `UNTRIAGED`（來自 INVENTORY 的初次匯入），已能由端點對到 FLOWS 的列填了 F 編號；歸類工作逐 PR 把 `UNTRIAGED` 變少並同步調低 `LIMITS.untriagedMax`。本表的 native 列來自 Native `origin/main`（sha 見 JSON 的 `native`）。
