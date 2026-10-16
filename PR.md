# G8L-211: 串流等待保留畫面、409 停止重試與 8KB telemetry 分批

收到 `degraded` 時，玩家保留最後畫面與同一條 SSE，等待晚到的 Native full。等待期間可操作畫面，獨立期限為 30 秒；重複事件不延長期限，逾時才關閉串流並返回登入。真實 onerror／gone 仍走既有斷線鎖定。server 記錄每次等待的 count、開始時間、mirror／hub 狀態，以及結束時的秒數與 outcome，沒有新增 DB 讀取或定時重取。

已有 mirror 卻仍需 fresh full 的重連，現在立即呼叫既有 `relay.requestSnapshot()`，沿用 SNAP 限速。combat 串流沿用 config 的 enabled／eligible gate，改用既有可讀 HTTP 狀態的 `StateEventSource`；409 會封鎖本頁所有後續開啟嘗試。原生 EventSource 無法提供 HTTP 狀態時，未分類 error 也停止自動重試。

保留 `13725e1aa3c6ec084b664f5b11c353ea9b7a9dd1` 的 telemetry WIP：每個 JSON body 按 UTF-8 bytes 分批至 8192 bytes 以內；單筆 context 過大時截除 context，仍超限才丟棄該筆。只在 click／pagehide／visibilitychange 上傳，原有 frame sampler 只聚合。409／413 回覆不重送已交付事件。

為遵守大檔預算，等待期限與原有 latency trace 放入既有 `state-delta.js`；app.js 11810 行，低於 11811 上限；state-sse.mjs 800 行。三個舊 fixture 補上實際 helper，保留原有未啟用 lock／resubscriber 的隔離邊界。舊 degraded 斷線斷言改為本次要求的等待語意。

## 精確部署清單

以下五檔為本項正式採用時的相依組合；本次未部署、未重啟。正式 owner 須依現行單項部署程序套用增量，保留正式差異。變更均為修改，無新檔或刪檔、無 DB 表變更。

| 路徑 | 理由／載入方式 |
| --- | --- |
| `ops/ro-stack/dashboard/app.js` | 等待／真實斷線分流、409 page block；由 index 的 defer script 載入 |
| `ops/ro-stack/dashboard/state-delta.js` | createFullWait 及既有 trace helper；先於 app 載入 |
| `ops/ro-stack/dashboard/player-web-observability.js` | UTF-8 8KB 分批；沿用頁面事件載入與 flush |
| `ops/ro-stack/dashboard/index.html` | app／state-delta／observability 的 cache-busting 版本；保留原有 LF 行尾 |
| `ops/ro-stack/state-sse.mjs` | SNAP 請求與等待日誌；Dashboard server import，採用時需由部署 owner 決定受控重啟 |

package.json、scripts 下的測試及本目錄交付文件均不屬於 runtime 部署清單。

## 驗證命令與結果

| 命令 | 結果 |
| --- | --- |
| `npm run -s test:g211-notify` | PASS，395 total／394 PASS／1 SKIP／0 FAIL，exit 0 |
| `npx vitest run` | PASS，23 files／326 tests |
| `npm run -s lint` | PASS，exit 0 |
| `node scripts/check-no-state-polling.mjs` | PASS，0 state polls／0 TRANSITIONAL／0 periodic rereads |
| `npm run -s test:structure-budget` | PASS，11/11 |
| `node scripts/check-no-state-polling.mjs --json` | PASS，unexpectedCount=0 |
| `node scripts/check-structure-budget.mjs` | FAIL，唯一剩餘項為既存 `scripts/test-gacha-transaction.mjs` 868 行，上限 800；121f9de3 同為 868 行，本項未改動 |
| `git diff --check` | PASS |
| `node --test scripts/test-g211-stream-waiting.mjs scripts/test-g211-telemetry-413.mjs` | 早期隔離驗證 12/12 PASS；完整套件涵蓋最終來源 |
| `node --test scripts/test-g211-telemetry-413.mjs scripts/test-g211-snapback-r14e.mjs` | 初始 15 PASS／1 FAIL：舊斷言只允許單批；更新為 byte limit 與 64 筆守恆後納入完整套件 |
| `node --test scripts/test-g211-stream-waiting.mjs scripts/test-state-sse-delta.mjs scripts/test-state-sse-takeover.mjs` | 42/42 PASS，保留 fresh Native full 契約 |
| `node --test scripts/test-g211-review6.mjs scripts/test-g211-review7.mjs scripts/test-g211-review8.mjs scripts/test-g211-snapback-r12.mjs scripts/test-g211-snapback-r13.mjs scripts/test-g211-snapback-r13b.mjs scripts/test-g211-snapback-r14b.mjs scripts/test-g211-snapback-r14e2.mjs scripts/test-g211-snapback-r14e4.mjs scripts/test-state-delta-client.mjs` | 等待規格更新後 116/116 PASS；後續 helper 抽取的最終結果見下列兩組及完整套件 |
| `node --test scripts/test-g211-stream-waiting.mjs scripts/test-g211-snapback-r13.mjs scripts/test-g211-snapback-r13b.mjs scripts/test-g211-snapback-r14b.mjs` | 最終 helper 54/54 PASS |
| `node --test scripts/test-g211-review6.mjs scripts/test-g211-review7.mjs scripts/test-g211-review8.mjs` | 最終 fixture 22/22 PASS |

完整 notify 套件的施工過程曾發現舊規格斷言、fixture 未載入 helper 及一次 latency budget 失敗：burst 616 ms，大於原有 600 ms 計算門檻，仍低於 1 秒。此失敗發生於 Vitest 同時執行的那輪；未證明因果，未修改測試門檻。最終逐組執行結果填於上表。

紅燈基線為 commit `121f9de3` 的原始 app、broker、observability bytes；測試 harness、relay 及 helper 使用本 checkout，屬受影響元件基線重播，未宣稱完整舊 checkout 驗收。baseline broker 的相對 import 僅重定位到本 checkout 的原依賴，未改行為。保存於 `.local/g211-control/baseline-{app,broker,telemetry}.*`，未入 Git。

```powershell
$env:G211_WAITING_BASELINE=(Resolve-Path .local/g211-control/baseline-app.js).Path
$env:G211_WAITING_BROKER=([uri](Resolve-Path .local/g211-control/baseline-broker.mjs).Path).AbsoluteUri
node --test scripts/test-g211-stream-waiting.mjs
Remove-Item Env:G211_WAITING_BASELINE
Remove-Item Env:G211_WAITING_BROKER
$env:G211_TELEMETRY_BASELINE=(Resolve-Path .local/g211-control/baseline-telemetry.js).Path
node --test scripts/test-g211-telemetry-413.mjs
Remove-Item Env:G211_TELEMETRY_BASELINE
```

結果：waiting baseline 6 FAIL／0 PASS，telemetry baseline 3 FAIL／3 PASS，兩命令 exit 1，符合回歸測試紅燈要求。telemetry 的既有無定時上傳及不重送行為原本已通過。

## 證據邊界及 review 處置

| Finding | 處置 | 證據及理由 |
| --- | --- | --- |
| degraded 關閉活串流、鎖畫面及反覆重連 | FIX_MINIMAL | delayed 3s／10s、30s deadline、真實 onerror 與重複 degraded 重播 |
| 有 mirror 時 fresh full 不發 SNAP | FIX_MINIMAL | 同 token／refs 重連無新 SUB；新增測試驗證請求 SNAP、late full 與零 DB 讀取 |
| combat 409 無法辨識、反覆嘗試 | FIX_MINIMAL | 實際 fetch 409 經 StateEventSource，70 秒與 config reentry 均僅一次請求 |
| telemetry byte limit 與舊單批測試衝突 | FIX_MINIMAL | 64 筆、多位元 UTF-8、超大 context，驗證每批 bytes 與事件筆數 |
| 本次新增邏輯超出 app／broker 預算 | FIX_MINIMAL | 將 deadline／trace 放入既有 helper，保持既有公開行為 |
| 既存 gacha 測試 868 行 | NO_FIX | 基線相同，超出本次範圍 |
| Native 實際首包遲到原因 | RETURN_TO_USER | 交接 NATIVE.md 給 parent／Claude；本次明定不修改 Native |

重啟唯讀查核見 [RESTARTS.md](RESTARTS.md)。兩位角色的 11／2 次 degraded 行號、精確時間及等待秒數缺口，以及 Native 固定來源限制見 [NATIVE.md](NATIVE.md)。首頁載入、主要 API p50／p95、實際操作延遲、long task／掉幀、100 viewers 首包、正式 Browser 與 Production acceptance 均為 NOT_MEASURED／NOT_RUN。離線計時器測試只證明指定時序邏輯。

LAST_GOOD = 121f9de3 為本項回歸基線，未標為等待行為的歷史 PASS
CURRENT = SOURCE_ONLY，指定 worktree 保留 telemetry WIP ancestry
FIRST_BROKEN_TRANSITION = live degraded 被 client 當成 transport drop；fresh full 的 SNAP 請求缺口
ROOT_CAUSE = degraded listener 主動 close／connectionDropped；原生 combat EventSource 隱藏 HTTP status；telemetry 只限筆數未限 bytes
MINIMAL_FIX = 獨立 30s full wait、fresh full SNAP、409 page block、8192-byte batching
SYNTHETIC_FIRST_TRIGGERED = YES
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l211-notify-no-poll
DEBUG_TOOL_COMMAND = node scripts/check-no-state-polling.mjs --json
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = PR.md 驗證表、scripts/test-g211-stream-waiting.mjs、scripts/test-g211-telemetry-413.mjs，隔離 broker／relay／實際 app handlers
DEVELOPER_CONSOLE_CAPABILITY_CHECK = node ops/ro-stack/ghost-island-dev.mjs capabilities web --json
DEVELOPER_CONSOLE_USED = YES，唯讀 capability registry
DEVELOPER_CONSOLE_GAP = web.freshness 需 Admin player inspect；本項使用指定 err/out／lifecycle 與隔離 fixture，沒有登入或查 DB
LIVE_ACCEPTANCE = NOT_RUN，依 PROMPT 禁止部署與真實玩家操作
PRODUCTION_TOUCHED = READ_ONLY_LOGS；process_modified=0，db_mutation=0，player_modified=0
READY / DONE = SOURCE_CANDIDATE；LIVE_NOT_PROVEN；PR 由 parent 建立
DEBUG_TOOL_CHECK = PASS sha256:26eb3f2ab145588c
