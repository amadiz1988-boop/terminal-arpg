# 測試工具手冊

G8L-184 的執行順序為 C 測試身分與乾淨前置、A 無瀏覽器協定、B 延遲及趨勢、D 桌面與手機。工具主入口為 `ops/ro-stack/tests/player-tooling/test-tooling.mjs`。本輪來源候選從封存 tag `archive/G8L-184-test-tooling-v1`（`02c970e6`）重用；正式玩家驗收獨立記錄。

## 先選擇測試層

| 證據 | 可以證明的範圍 |
| --- | --- |
| SOURCE_CLIENT_MOCK_SERVER | 執行本次 Web 原始碼的 request builder、parser、callback 或 controller 及狀態投影；伺服器回覆由 fixture 提供 |
| MEMORY_FIXTURE_PASS | 租用、重用、逾時回收與 baseline 還原的工具行為 |
| SQL_FIXTURE_PASS | 指定非正式資料庫的離線身分及情境準備、還原讀回 |
| LIVE_READ_ONLY | 已認證唯讀 HTTP 的實際 client 來回；伺服器內部分段沒有 trace 時保持 NOT_MEASURED |
| Browser driver fixture | 真 Chrome 的桌面／手機量測及清理能力；頁面與玩家 authority 分列 |
| TEST_PLAYER／Production | 需要當前正式來源、合法認證、Native 終態與讀回及實際玩家 Browser 證據 |

HTTP 202 僅表示排隊。工具核對 commandId、CONFIRMED、前後 revision、receipt 與 readback，並驗證實際 client 狀態。來源或 memory 結果不得計入玩家流程 PASS。

## C：測試帳號、角色與租用

帳號和角色均使用 `jobtest_t184_` 前綴，並核對 `web_account_flags.is_test=1`、帳號與角色擁有權、role 及 group。TEST_PLAYER 使用 group 0，TEST_SUPERUSER 使用 group 99。GM 準備與普通玩家執行分開租用。

1. 先跑 memory fixture。SQL 預設 dry-run，真正設定離線資料需 `--execute`。
2. 使用已存在且具有 rAthena schema、`web_account_flags`、`persistent_agent_state` 的 `g8l_test_*` 資料庫。工具核對 `SELECT DATABASE()`，不建立 schema，也不啟動 rAthena。
3. 設定 DB 及測試帳號憑證。秘密檔案只放 `C:\Users\Administrator\.ro-secrets`；透過當次程序環境提供 G8L_TEST_DB_HOST／PORT／USER／PASSWORD 與 G8L_TEST_PASSWORD，省略報告、Git 與 Linear 中的秘密值。
4. 以參數化 SQL 建立 `login`、測試旗標及 `char`。建立失敗時補償本次新增 ID；清理失敗保留錯誤。此建帳流程不依賴 Discord／Google；Web 操作仍使用合法既有認證。
5. 同一資料庫及 namespace 共用同一 pool。預設 pool 為使用者 `.ro-secrets/g8l184-account-pool.json`；`--pool` 可指定 Git 外檔案。先重用同 role 的閒置身分，再找既有離線測試身分，全滿才新增。

```powershell
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode memory
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation acquire --role TEST_PLAYER --output ../lease.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation acquire --role TEST_PLAYER --execute --output ../lease.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation release --execute --lease ../lease.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation reclaim --execute
```

owner 固定為 `G8L-184`；CR1、CR2 或 HP60 名稱放在 scenario.name。預設租約 15 分鐘。租用先保存 baseline 與 lease，再配置情境；設定完成後保存失敗時，已保存的 lease 繼續保護該身分。歸還核對 token、owner、角色及 role。

優先使用程式介面 `pool.withFixture(request, execute)`，它在測試成功或失敗後還原角色、背包與技能，並讀回核對 baseline。單獨 acquire 的呼叫端必須 finally release。角色在線或 resident PA 啟用時拒絕 SQL 設定與還原；cleanupError 身分不再重用。乾淨資料不重寫。

角色快照包含 `base_exp`／`job_exp`，測後還原包含這兩欄及原有情境欄位，完整讀回須等於 baseline；EXP 與身分欄位維持不接受 scenario 設定。Native 多 parent 繼承對 commands、charCommands 取聯集、permissions 取 OR，parent 順序不影響已授予權限。

scenario JSON 可指定 `character` 的等級、六項能力、HP／SP、Zeny、點數與位置，及 `items`、`skills`。只設定前置條件；掉落、回復、補給、任務及交易結果由被測 authority 產生。`SUPPLY_RETURN_FIXTURE` 提供 HP60、免疫關閉的補給前置；真正回城、購買、返程與 AUTO_FARM 必須以 Native 事件驗證。

本次重做拒絕 `--production`，在開連線前回傳 `PRODUCTION_WRITES_FORBIDDEN`。離線 schema 與 test-only 身分的實際建立維持獨立驗收；本輪 Production／DB 寫入為 0。

## rAthena 權限與 GM 前置

```powershell
node ops/ro-stack/tests/player-tooling/test-tooling.mjs native-reference --output ../native-reference.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs gm-plan --scenario ../scenario.json
```

`native-reference` 預設讀取 `C:\Users\Administrator\source\ghost-island-rathena` 的 `conf/groups.yml`、`conf/atcommands.yml`、其 imports 與 `src/map/atcommand.cpp`，保存來源 SHA256。設定為來源證據；現場權限以 Native 實際載入設定為準。

2026-10-14 本機設定查核：group 0 Player／Level 0，1 Super Player／0，2 Support／1，3 Script Manager／1，4 Event Manager／1，5 VIP／0，10 Law Enforcement／2，99 Admin／99。group ID 與 Level 為不同欄位；有效指令由 Commands、CharCommands、Permissions 及繼承共同決定，group 99 設定 all_commands。各群組完整指令與 alias 以本次 reference JSON 為準。

| 前置 | 範例 | 查核方式與限制 |
| --- | --- | --- |
| 等級 | `@baselevelup 29`、`@joblevelup 9` | conf/atcommands.yml 的增減量語法；先讀現有等級 |
| 能力 | `@str 20`、`@agi 20`、`@vit 20`、`@int 20`、`@dex 20`、`@luk 20` | 同一份 command help；上限由 Native 裁定 |
| 技能 | `@allskill`、`@skillpoint 10` | SQL fixture 可準備具名 skill 前置；執行權限由 Native 決定 |
| 道具／裝備 | `@item 501 10`、`@item2 1201 1 1 0 0 0 0 0 0` | 道具 ID 依 Native item DB，穿脫使用正常玩家流程 |
| 回復 | `@heal` | 建立前置；HP60 核心回復結果維持 Native authority |
| 不受攻擊 | `@monsterignore` | command help 說明為 unattackable；切換前保存前態，測後讀回還原；補給情境關閉 |
| 位置 | `@warp prontera 150 150` | 可用於前置；當前被測導航仍走正常流程 |
| 郵件 | `@mail` | command help 定義為開郵件箱，沒有寄信參數；寄送需 G8L-187 的 Native 契約 |

`gm-plan` 只輸出已查命令的計畫。GM 執行重用 `ops/ro-stack/test-fixture-command.mjs`，等待 Native 終態與讀回。G8L-187 的 2026-10-14 07:04 決策已授權 test-only 不死、任意技能、寄信，後續留言允許立即開發、部署排在轉蛋後；本工具不修改 Native group／allowlist，也不假設該契約已部署。

測試資源、收件者及廣播只限驗證為 is_test=1 的測試身分。`testBroadcastRecipients` 混入普通玩家即拒絕。全服廣播與向真實玩家寄附件不納入 fixture。排行榜、經濟與 Life／Social 隔離須以目標版本及實際 readback 核對。

## A：無瀏覽器雙向協定

```powershell
node ops/ro-stack/tests/player-tooling/test-tooling.mjs inventory --output ../inventory.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs generate --output ../definitions.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs protocol --mode source --output ../protocol.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs protocol --mode source --definitions ../cases.json --output ../protocol.json
```

inventory 從當前 index.html、inline handler、script、import 及 deferred script 追蹤 AST，列出 request、interaction、incoming、subscription、檔案／行號與 sourceHash。清單包含結構入口，單一玩家流程可對應多個入口；數量由源碼產生。

generate 產生 NEEDS_SCENARIO 模板。READY 表示具備情境定義；執行成功且 hash 相符才計入 covered，同入口所有已定義變體均須成功。缺來源、移除／改寫的動作及尚無情境者保持 UNCOVERED；完整報告 exit 2，不能算全綠。

內建情境重播聊天、log／推送、小地圖／世界地圖、道具使用／穿脫、配點、補給設定與階段投影、角色控制、頁籤、商店及倉庫的本版 client 邏輯。情境中的預期 request／response／state 明列；商店／倉庫使用實際 controller。直接 request-builder 情境與實際 callback／controller 情境的測試邊界分列。

自訂 JSON 定義 actionId、sourceHash、status、name、bindings、declarations、expectedRequest／expectedResponse 或 exchanges、stateChecks。DOM／音效的 noop 只用於呈現 helper。incoming 情境驗證產生、傳輸、實際 callback 與狀態；mutating 202 回覆要求終態、receipt 及 readback，interaction 同樣適用。來源改動後重新盤點與綁定。

Web 發現的每個 bug，先寫成可重現的自動測試再修正，修後重播同一測試。這項規則與手冊連結已寫入 AGENTS.md。

## B：延遲、部署趨勢與一頁摘要

```powershell
node ops/ro-stack/tests/player-tooling/test-tooling.mjs latency --mode source --samples 20 --output ../latency.json --summary-output ../SUMMARY.md
node ops/ro-stack/tests/player-tooling/test-tooling.mjs trend --current ../latency.json --previous ../previous.json --output ../trend.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs summary --current ../latency.json --previous ../previous.json --summary-output ../SUMMARY.md
```

每個情境預設 20 次、上限 100 次。JSON 保存每次樣本、首個斷點、HTTP 交換及送出／接收、server processing、回傳／解析、command confirmation、readback、狀態更新、完整來回的 p50／p95／max。p50／p95 使用 nearest-rank。無樣本為 null 與 NOT_MEASURED，失敗樣本保留失敗原因。

多 HTTP 動作的前三個 aggregate 區段保持未量測，逐筆 HTTP 分段另列；total 涵蓋整段。source/mock 與 live 不混比，計時版本改變即 NOT_COMPARABLE，同名動作須 actionId 也相符。新增或無法比較的項目顯示 PARTIAL_COMPARISON。

門檻範例為 `{"total":{"p95Ms":150},"serverProcessing":{"p95Ms":50}}`，透過 `--thresholds` 指定。預設退化警告須增加超過 20 ms 且超過前值 1.2 倍；`--absolute-ms`／`--ratio` 可調整。這是工具門檻，正式體感以實測為準。

live 僅允許明確提供的唯讀 definitions、同一 origin 的 /api/ GET 及既有認證。沒有同一時基的 server trace 時，server receive／processing 為 NOT_MEASURED。正式量測加 `--deployed-sha <完整SHA>`，並核對既有 deploymentState 的實際 Web SHA。每次核准部署完成後保存一份 live latency JSON，與前次比較；目前入口為明確呼叫，部署流程自動採用仍是 OPT_IN_NOT_ADOPTED，相關部署工具維持原 owner 範圍。

SUMMARY.md 以白話列出動作、壞掉的位置、p95、超標或變慢多少；最多 15 項，失敗與警告優先，完整缺口留在 JSON。

## D：Browser 最後

```powershell
node ops/ro-stack/tests/player-tooling/test-tooling.mjs browser-last --current ../latency.json --lease ../lease.json --scenario ../browser-cases.json --output ../browser.json
node ops/ro-stack/tests/player-tooling/test-tooling.mjs browser-last --current ../latency.json --lease ../lease.json --scenario ../browser-cases.json --output ../browser.json --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --origin <核准入口> --execute
```

D 要求 A／B 的同來源、無失敗且有樣本情境，以及 C 的有效 TEST_PLAYER lease。完整來源覆蓋或已測常用範圍可分別進入；進入常用範圍驗收仍保留其他入口缺口。CLI 重新盤點 sourceDigest，過期報告拒絕。執行前、每個 viewport／操作及結束都核 active lease；還需同角色合法 Web session，透過程序環境提供 cookie，省略紀錄中的值。

scenario.actions 指定已驗證 actionId、name、selector、visibleCondition；預期條件在操作前須為 false，再量到操作後變為 true。可指定 responseThresholdMs／timeoutMs。沒有 lease、身份不符、已歸還、無量測、錯誤或清理失敗均不算 PASS。

工具重用既有 hidden Chrome／CDP，測 1440×1000 及 390×844，保存首頁載入、各 viewport API p50/p95、操作至可見更新、long task、fps、掉幀估算及 screenshot。finally 只清理本次啟動的 browser/profile。實際玩家畫面與按鈕驗收需 admitted TEST_PLAYER；隔離 Browser driver fixture 結果獨立標示。

## 驗證與本輪未完成項目

`node node_modules/vitest/vitest.mjs run --config ops/ro-stack/tests/player-tooling/vitest.config.mjs` 測工具及負例，已接入 CI；完整本機驗證再跑 .github/workflows/ci.yml 的 KRM、結構預算、offline player scenario，另跑 npm test、lint、active entrypoint。package.json 的 tooling scripts 延至 G8L-215，轉蛋上線後與下一次 release identity 重新認證一起處理。唯讀 production-gate 使用 `node ops/ro-stack/tests/player-tooling/test-tooling.mjs production-gate --root <核准根目錄>`；缺少 `--root` 時回報 `PRODUCTION_ROOT_REQUIRED` 並以 exit 2 結束。

本輪完整動作覆蓋仍為 INCOMPLETE_COVERAGE；Native GM／寄信、真實補給、SQL fixture 實際準備、正式 TEST_PLAYER／Browser 及部署趨勢採用未完成。這些缺口保留於 G8L-184／G8L-187；G8L-186 組隊排除於本輪。工具測試通過不改寫這些狀態。
