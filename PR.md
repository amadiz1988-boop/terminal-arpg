# G8L-211: 重連統一 SUB、mirror 補 full 與串流等待保護

收到 `degraded` 時，玩家保留最後畫面與同一條 SSE，等待晚到的 Native full。等待期間可操作畫面，獨立期限為 30 秒；重複事件不延長期限，逾時才關閉串流並返回登入。真實 onerror／gone 仍走既有斷線鎖定。server 記錄每次等待的 count、開始時間、mirror／hub 狀態，以及結束時的秒數與 outcome，沒有新增 DB 讀取或定時重取。

重連與 TCP 重送統一使用 Native 現有的 `SUB <cid> <token>`，不附 seq。同 token 的 replay 為 null 時，有有效 mirror 就立即 hotFull；缺 mirror 才在 attach 時請求一次 SNAP。gap、等待中的 delta、drain 與 timer 均不再補發 SNAP。combat 串流沿用 config 的 enabled／eligible gate，改用既有可讀 HTTP 狀態的 `StateEventSource`；409 會封鎖本頁所有後續開啟嘗試。原生 EventSource 無法提供 HTTP 狀態時，未分類 error 也停止自動重試。

保留 `13725e1aa3c6ec084b664f5b11c353ea9b7a9dd1` 的 telemetry WIP：每個 JSON body 按 UTF-8 bytes 分批至 8192 bytes 以內；單筆 context 過大時截除 context，仍超限才丟棄該筆。只在 click／pagehide／visibilitychange 上傳，原有 frame sampler 只聚合。409／413 回覆不重送已交付事件。

為遵守大檔預算，等待期限與原有 latency trace 放入既有 `state-delta.js`；app.js 11810 行，低於 11811 上限；state-sse.mjs 799 行。三個舊 fixture 補上實際 helper，保留原有未啟用 lock／resubscriber 的隔離邊界。舊 degraded 斷線斷言改為本次要求的等待語意。

## 精確部署清單

以下六檔為本項正式採用時的相依組合；本次未部署、未重啟。正式 owner 須依現行單項部署程序套用增量，保留正式差異。變更均為修改，無新檔或刪檔、無 DB 表變更。

| 路徑 | 理由／載入方式 |
| --- | --- |
| `ops/ro-stack/dashboard/app.js` | 等待／真實斷線分流、409 page block；由 index 的 defer script 載入 |
| `ops/ro-stack/dashboard/state-delta.js` | createFullWait 及既有 trace helper；先於 app 載入 |
| `ops/ro-stack/dashboard/player-web-observability.js` | UTF-8 8KB 分批；沿用頁面事件載入與 flush |
| `ops/ro-stack/dashboard/index.html` | app／state-delta／observability 的 cache-busting 版本；保留原有 LF 行尾 |
| `ops/ro-stack/state-sse.mjs` | mirror 補 full、connect 單次 SNAP 與等待日誌；Dashboard server import |
| `ops/ro-stack/pa-notify-relay.mjs` | 所有訂閱／TCP 重送一律 SUB，移除 connect 外 SNAP；Dashboard server import，與 broker 一起採用 |

package.json、scripts 下的測試及本目錄交付文件均不屬於 runtime 部署清單。

## ADDENDUM 最終結果

追加來源提交 `40277a480022dc4221d23907b4e9a8fb1a2474c7` 已非 force 推送，與 origin 同 SHA。保留前輪 `7b67684fd` 與 telemetry WIP ancestry。PR 由 parent 建立；本輪未開 PR、合併 main、部署或修改正式環境。

本輪只修改 relay／broker 兩個 runtime 檔。前輪四個 client 檔的 bytes 與 cache-busting 版本沿用，沒有再次修改；上方六檔是整批 fix C 的精確部署清單。無 DB schema／資料變更。

| 本輪驗證命令 | 結果 |
| --- | --- |
| `node --test scripts/test-g211-reconnect-sub.mjs` | 修改前 0 PASS／6 FAIL，修改後 6/6 PASS；紅燈基線為 d46c5b1fa 的原始 relay／broker |
| `node --test scripts/test-g211-reconnect-sub.mjs scripts/test-pa-notify-relay.mjs scripts/test-pa-notify-takeover.mjs scripts/test-pa-notify-liveness.mjs scripts/test-state-sse-takeover.mjs scripts/test-g211-review5.mjs scripts/test-g211-stream-waiting.mjs` | 首輪 77 PASS／1 FAIL 為有 mirror 仍等待的新舊規格衝突；更新後 78/78 PASS |
| `node --test scripts/test-g211-review6.mjs scripts/test-g211-snapback-r14b.mjs scripts/test-g211-snapback-r14e6.mjs scripts/test-state-sse-delta.mjs` | 中途 67 PASS／1 FAIL；fixture 重送同 seq 被正確去重，改用遞增 seq 驗證晚到 full；最終完整 notify 套件涵蓋 |
| `node scripts/storage-budget-guard.mjs --plan .local/g211-control/native-storage-plan.json` | PASS，0 warnings，容量餘額 267863612058 bytes；僅為 build 容量許可 |
| `cmd /c .local\g211-control\native-e5\build.cmd` | 初次 wrapper 誤用 port()，C2039；依原始 API 改用 bound_port() 後 exit 0，Native headers 未修改 |
| `node --test scripts/test-g211-native-reconnect.mjs` | 指定下列環境變數後 1/1 PASS，原始 Native 丟棄 RESUME、SSE 重連及雙 entry TCP 重送皆收到 full，harness 正常退出 |
| `npm run -s test:g211-notify` | 最終 PASS，402 total／401 PASS／1 SKIP／0 FAIL，含真實 Native 元件測試；首輪 395 PASS／6 FAIL／1 SKIP，六個舊 RESUME／等待 fresh full 斷言已依 ADDENDUM 更新 |
| `npx vitest run` | PASS，23 files／326 tests，exit 0 |
| `npm run -s lint` | PASS，exit 0 |
| `node scripts/check-no-state-polling.mjs` | PASS，0 state poll／0 TRANSITIONAL／0 periodic server reread |
| `node scripts/check-no-state-polling.mjs --json` | PASS，unexpectedCount=0 |
| `npm run -s test:structure-budget` | PASS，11/11 |
| `node scripts/check-structure-budget.mjs` | FAIL，唯一既存 gacha 測試 868／800 行，前輪與原始基線相同；app 11810／11811、broker 799／800 |
| `git diff --check`、`git diff --cached --check` | PASS；最終文件整理後重跑 |
| `node scripts/check-debug-tool-evidence.mjs --report PR.md --final` | 最終摘要驗證 PASS，摘要見文末 |

真實 Native 測試與完整 notify 的環境如下，執行後移除該環境變數：

```powershell
$env:G211_NATIVE_NOTIFY_HARNESS = (Resolve-Path '.local/g211-control/native-e5/harness.exe').Path
node --test scripts/test-g211-native-reconnect.mjs
npm run -s test:g211-notify
Remove-Item Env:G211_NATIVE_NOTIFY_HARNESS
```

`build.cmd` 先 `call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"`，再以以下命令編譯。headers 從 Native 固定 Git object e5a39304 讀出，未使用其工作目錄版本。命令於 repository 根目錄執行，路徑等價於本次 build.cmd 的絕對路徑。

```text
cl /nologo /std:c++17 /EHsc /W3 /Zi /I ".local/g211-control/native-e5" /Fo".local/g211-control/native-e5/harness.obj" /Fd".local/g211-control/native-e5/compiler.pdb" /Fe".local/g211-control/native-e5/harness.exe" "scripts/g211-native-notify-harness.cpp" /link /DEBUG /PDB:".local/g211-control/native-e5/harness.pdb"
```

原始 headers SHA256：notify.hpp `63b60ddd3e72c3cc3e0b32eb596a2687e3f3758f901b8c59d697ee6638c615d3`；notify_tcp.hpp `c00e3e06273ca2214efe42db210909fa5944902e2bea96e829ca201c43cbcc7a`。build receipt、exe／PDB、來源 identities、測試及容量證據均留於 `.local/g211-control/`，不入公開 Git。成功後移除本 run 的 harness.obj、compiler.pdb、harness.ilk，保留 linked PDB；未刪除他人檔案。

唯一既有 SKIP 是 `actual Native socket sender wakes the Web authoritative result waiter`。本輪新增 Native 重連測試已實際執行；未設定 harness 環境變數時它會明示 SKIP，不能將該情況算成真實 Native PASS。

| 本輪 finding | 處置 | 證據與理由 |
| --- | --- | --- |
| Web RESUME 被固定 Native parser 丟棄 | FIX_MINIMAL | 真實 e5a39304 hub 的 raw RESUME／PING 對照，以及所有 entry 重連 SUB 測試 |
| same-token replay-null 有 mirror 仍等不到 full | FIX_MINIMAL | forceFull／epoch mismatch／ring miss 三項均立即 hotFull，零 SNAP、零 DB/API read |
| gap／delta／drain 重複 SNAP | FIX_MINIMAL | 唯一自動呼叫點為 attach；跨 ticks、delta、drain、gap 及重新 connect 的次數守恆測試 |
| 舊 fixture 實作未存在的 RESUME 合約 | FIX_MINIMAL | wire fake hub 只處理 SUB，未知命令丟棄；更新舊 wire 與 mirror 等待斷言，保留 stale-frame 與 inventory generation 斷言 |
| SUB 跨節點重新取得 ownership | NO_FIX | ADDENDUM 明定一律 SUB；已記錄其取代舊非搶占 RESUME 語意，正式多 node 未驗證 |
| 完整 map-server／100 viewers／Production acceptance | NO_FIX | 本輪實際驗證原始 Native 元件；完整遊戲 runtime 與正式驗收未執行，維持證據邊界 |

隔離 latency fixture：hub→browser p50 1 ms／max 2 ms（n=8）；wake idle p50 305 ms／max 307 ms（n=3）；wake burst p50 505 ms／max 506 ms（n=3）。這些是既有合成測試量測；首頁載入、主要 API p50/p95、真實操作反應、long task／掉幀及 N≤100 首包仍為 NOT_MEASURED。完整 map-server 與正式 Browser／Production acceptance 為 NOT_RUN。

## 前輪驗證命令與結果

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

## 前輪證據邊界及 review 處置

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
FIRST_BROKEN_TRANSITION = Web RESUME 被 e5a39304 Native parser 丟棄；same-token replay-null 未使用有效 mirror
ROOT_CAUSE = Web／Native 線路協定不一致與 broker mirror 補 full 缺口；原有 degraded／combat／telemetry 問題已於前輪修復
MINIMAL_FIX = 一律 SUB、mirror hotFull、缺 mirror 時 connect 單次 SNAP；保留 30s full wait、409 page block、8192-byte batching
SYNTHETIC_FIRST_TRIGGERED = YES
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l211-notify-no-poll
DEBUG_TOOL_COMMAND = node scripts/check-no-state-polling.mjs --json
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = PR.md ADDENDUM 驗證表；scripts/test-g211-reconnect-sub.mjs；scripts/test-g211-native-reconnect.mjs；.local/g211-control/addendum-notify-final.log；保留原等待與 telemetry 回歸
DEVELOPER_CONSOLE_CAPABILITY_CHECK = node ops/ro-stack/ghost-island-dev.mjs capabilities web --json
DEVELOPER_CONSOLE_USED = YES，唯讀 capability registry
DEVELOPER_CONSOLE_GAP = web.freshness 需 Admin player inspect；本項使用指定 err/out／lifecycle 與隔離 fixture，沒有登入或查 DB
LIVE_ACCEPTANCE = NOT_RUN，依 PROMPT 禁止部署與真實玩家操作
PRODUCTION_TOUCHED = 前輪 READ_ONLY_LOGS；本輪 NONE；production_process_modified=0，db_mutation=0，player_modified=0
READY / DONE = SOURCE_CANDIDATE；LIVE_NOT_PROVEN；PR 由 parent 建立
DEBUG_TOOL_CHECK = PASS sha256:0f632797e2a22ea0
