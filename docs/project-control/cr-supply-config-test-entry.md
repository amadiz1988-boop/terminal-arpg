# 補給測試設定入口（TEST_PLAYER）

> G8L-211（2026-10-18）：原 CR1（150069）是真人角色，CR1／CR2 已從目標移除。現在唯一目標是 canonical TEST_PLAYER（2000163／150105），每次請求先確認 is_test=1，否則 403 `cr_supply_target_not_test`。下方 CR 文字保留為 G106 歷史紀錄，role 一律改用 `TEST_PLAYER`。Admin 身分見 `admin-access-boundary.md` 的 G8L-211 節（Host 標頭不授權）。這是工具路由：只收直連 loopback＋`x-ro-local-admin-token`＋localhost Host，Cloudflare Access JWT 一律 403。
> 複審 MINOR（PR #271 fix3）：目標 150105 一律回 403 `protected_identity`（內建底線，不依登記檔、也不依開關），這條路由在 P0 墓碑改版前實際上沒有可用目標；測試改用替身 is_test 角色（`targets` 注入，不得指向 2000163／150105）。
>
> 登記檔 TEST_PLAYER 的 forbiddenUse 含 "admin bypass"（三審 n-3）：本 PR 合併後到 P0 改成墓碑之前，這條路由維持關閉（和 GM 共用 `RO_TEST_FIXTURE_COMMANDS_ENABLED`，不是 1 就固定回 503；D1 本來就要等 P0 與 G1～G9 才開），不得對 150105 實際使用。

G106 Web／Test 來源交件。PC 與 HUNT 合併正式發布；本窗不部署、不操作 CR 角色。
用途限本次低藥水補給前置，snapshot／apply／restore 沿用正常設定與 Native authority。

| role | accountId | characterId |
| --- | --- | --- |
| TEST_PLAYER | 2000163 | 150105 |

## API 與執行順序

W2-2 整合：HTTP 入口沿用現有 `RO_TEST_FIXTURE_COMMANDS_ENABLED` 開關，預設關閉。
只有值為 `1` 才啟用；未設定、`0` 或其他值回 HTTP 503 `fixture_transport_disabled`，在讀取 request body、角色或設定前停止。
啟用後仍須通過原 Admin、support、origin、指定身分、revision 與 Native 回執檢查；本輪沒有開啟任何正式環境開關。
來源 `74290a56` 的 Bullet 分類修正已由 G8L-171 合併還原為 equipment；`HANDOFF.md` 保留為歷史交接紀錄。

`GET /api/admin/test-fixture/cr-supply-config?role=CR1` 取得目前 config revision、快照與 Native 讀回。
CR2 使用同一路由及 `role=CR2`。

`POST /api/admin/test-fixture/cr-supply-config`，Content-Type 為 application/json。
PREPARE 範例中的 expectedRevision 必須取自剛讀回的 config；requestId 每個操作生成一個 UUID，重送保持相同 body。

```json
{"role":"CR1","operation":"PREPARE","requestId":"00000000-0000-4000-8000-000000000001","expectedRevision":7,"settings":{"minAmount":50,"buy":{"501":200}}}
```

RESTORE 使用 PREPARE receipt.snapshotId，expectedRevision 取最新 GET；還原會產生新的設定 revision。

```json
{"role":"CR1","operation":"RESTORE","requestId":"00000000-0000-4000-8000-000000000002","snapshotId":"00000000-0000-4000-8000-000000000001","expectedRevision":8}
```

`settings.minAmount` 是物品數量，指定 buy 的值是補至數量。兩者均為整數；本次補給前置門檻為 1～30,000，補至數量至少達門檻、上限 30,000。
上限依 `native-supply-policy.mjs` 的 buyRules 與 Native `parse_m1_supply_policy` → `m1_buy_range_valid` → `MAX_AMOUNT=30000`；這個欄位只改補給數量門檻，玩家 HP 60% 設定保持原值。
CR2 持有紅水 300 的合法前置範例：

```json
{"role":"CR2","operation":"PREPARE","requestId":"00000000-0000-4000-8000-000000000003","expectedRevision":7,"settings":{"minAmount":301,"buy":{"501":333}}}
```

expectedRevision 使用最新 GET 值；原 `potionBelow` 名稱不再接受，避免與 HP 百分比混用。
實際補給是否觸發取決於 Native 的持有量、現行狀態、資金與合法交易；本入口不修改這些資料。
設定只改 supply.enabled、buy.enabled 及指定藥水 row 的 disabled/minAmount/maxAmount。
其他補給項目、combat、角色身分與權限保持原值。
啟用合計藥水判定時，Native 使用現有 healing rows 的最大 minAmount；未指定的 row 保留原門檻，GET 的 Native policy 可核對合計值。

## 真正 Admin 與 Browser 身分交接

沿用既有 Admin surface Cloudflare Access Edge，或既有 loopback local Admin token。
Admin Browser 由 `https://admin.g8land.com/` 原登入流程取得身分，再以該身分呼叫同 origin API。
Local transport 限 localhost／127.0.0.1 Host、loopback、既有 token 與 actor；不得自行製造 token、JWT、identity header 或 Player session。
PLAYER_ACTIONS support 對 `/api/admin/` 保持 403；`/api/supply-cycle` 仍維持原拒絕。
固定 TEST_PLAYER／TEST_SUPERUSER registry 與 is_test 不變。

本輪唯讀 Admin Browser 為「Sign in ・ Cloudflare Access」，未取得可用 Admin 身分。
Agent tab 8 已關閉，玩家原 tab 1 保留。新入口的 Browser／live Native／真 CR cycle 均 NOT_RUN。
PC／CR 使用已有真正 Admin 身分，先 GET、PREPARE、輪詢 GET，再由原 owner 執行既有玩家流程驗收，最後 RESTORE 與讀回。
本次 G106 沒有登入、設定、啟停掛機、改 DB 或操作兩個 CR 角色。

## 收據、成功與還原

每個角色保留一份 `player_<account>/config/character_<char>.json.cr-supply-test.json`，下一次 PREPARE 只在上次 RESTORED 後覆用。
寫入前保存原 supply、準備後 supply、Admin actor/auth、requestId/hash、設定與 Native revision。
其後保存既有 Native configure_supply_policy 的 commandId、最後狀態與 policy 讀回。
HTTP 200 的 POST 成功需 command CONFIRMED、exact char/account、fresh resident SERVER_AGENT、live revision 對齊且涵蓋 command revision、Native policy 與設定讀回一致。
HTTP 202 是待確認；GET 可在 Native 後續確認後更新 receipt phase。不得把設定完成計為真補給 cycle PASS。
Native 已拒絕、已確認但 exact identity／policy／讀回未符合時回 409；未取得 command 回 503。receipt 保留原快照與 executionReason，供核對後還原。
RESTORE 僅換回原 supply，保留同時期其他設定；revision 衝突、supply drift、待執行的 command 拒絕 409。
服務重啟後沿用同一檔案。原始快照先落盤；寫入失敗不提交設定。異常後用 GET 核對實際設定／command，再用最新 revision 還原。

## 最小重用與證據

結構化 delta 審核：[cr-supply-config-test-reuse.json](cr-supply-config-test-reuse.json)。
直接沿用 config-storage、config-schema、normal player save、Native converter 及 Admin authority。
既有 fixture Admin context 移到同一小模組，內容保持相同；dashboard.mjs 淨減 2 行。
OpenKore 參考為既有 `docs/openkore-reference/supply.md`、reference-index.yml SHOP_BUY 及歷史 buyAuto501/max100。
固定 commit `51de1ddfc4449ae5217f6886de702f87ca934030`，dossier LAST_VERIFIED 2026-09-20；raw upstream 本輪未重查。
目前 Native `process_configure_supply_policy` 已唯讀核對其 runtime admission、CAS、policy persistence 與 command confirmation。
設定 delta 的 min/max 結果與既有 converter 相同；test transport 引入受限 Admin 設定、snapshot 與恢復，沒有玩法差異。

```text
OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_CAPABILITY_EXISTS = YES
OPENKORE_REFERENCE_FILES = docs/openkore-reference/supply.md; reference-index.yml SHOP_BUY
OPENKORE_REFERENCE_SYMBOLS = preserved buyAuto service flow; current process_configure_supply_policy
OPENKORE_CONFIG_KEYS = buyAuto_minAmount; buyAuto_maxAmount
OPENKORE_LAST_GOOD_BEHAVIOR = buyAuto 501, max100; original server confirms transaction
OPENKORE_TRIGGER_CONDITION = current configured healing threshold; unchanged Native evaluation
OPENKORE_STATE_MACHINE = inherited supply route, service, transaction, return; unchanged by this transport
OPENKORE_SUCCESS_PATH = server confirmation and readback
OPENKORE_FAILURE_PATH = inherited timeout/rejection; this transport reports pending/failure
OPENKORE_RECOVERY_PATH = inherited gameplay recovery; test setup restores original supply via CAS
OPENKORE_RETRY_POLICY = existing Native flow unchanged; same requestId avoids config duplicate
OPENKORE_EDGE_CASES = supply drift, stale revision, pending/rejected Native command
OPENKORE_AUTHORITY_BOUNDARY = rAthena gameplay authority
CURRENT_GHOST_ISLAND_BEHAVIOR = normal saved config plus configure_supply_policy
BEHAVIOR_DIFFERENCES = Admin test preparation only; gameplay behavior unchanged
OPENKORE_REFERENCE_VERSION = project lock / StackVersion 0.1.0
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_REFERENCE_SOURCE = inherited supply dossier and Atlas; raw upstream not rechecked
OPENKORE_REFERENCE_DATE = dossier 2026-09-20; current source delta checked 2026-10-12
PROJECT_LAST_GOOD_OPENKORE_CONFIG = buyAuto 501 max100
PROJECT_LAST_GOOD_OPENKORE_CONFIG_SOURCE = .local/ro-stack/instances/player_2000034/control/config.txt
PROJECT_LAST_GOOD_OPENKORE_CONFIG_VERSION = existing historical project instance
PROJECT_LAST_GOOD_OPENKORE_CONFIG_PROVENANCE = inherited dossier plus bounded existing config lookup
OPENKORE_REFERENCE_INHERITED = YES
REFERENCE_DOSSIER = docs/openkore-reference/supply.md
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED
RESULT_EQUIVALENT_OR_BETTER = YES; SOURCE_CONFIG_CONTRACT only, live cycle NOT_RUN
REFERENCE_MINING_GAP = NO for unchanged supply semantics
STALE_REFERENCE = NO for this transport delta; no new upstream adoption
MINING_DONE = NO; inherited reference reused
```

## 驗證與 review 處置

Direct source／synthetic checks 以本批集中報告為準；既有 fixture、support、web-auth session 5 tests、HUNT settings 49 checks PASS。
Support 舊測試以搬移前函式位置作斷言，baseline b634 已失效；改核對現行 web-auth-session 實作與接線。
`FIX_MINIMAL`：role prototype 名稱拒絕、pending 後讀回收斂、Native exact identity、pending restore 拒絕、舊 support 測試定位。
PC quantity finding 處置為 `FIX_MINIMAL`：舊門檻錯限 100，301／333 被拒絕 422；改名 minAmount 並沿用 Native 數量上限。直接合成驗證 CR2 stock300→min301/max333、上限30000、越界拒絕、HP60%與持有量保持原值及 restore。
`NO_FIX`：Native recovery 與實際 cycle 留原 HUNT／CR owner，依既有派工執行。
Source checkpoint 及已登記工具結果由集中交件報告給 PC；candidate registry 僅語意 append，禁止覆蓋共享 registry。
