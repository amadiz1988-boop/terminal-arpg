# 測試工具手冊

本手冊對應 G8L-184。先建立測試 fixture，再跑無瀏覽器雙向協定與延遲，最後才驗桌面及手機體驗。測試設定由 TEST_SUPERUSER 準備；玩家流程由 group 0 的 TEST_PLAYER 執行。GM 準備結果標為 DIAGNOSTIC，正式玩家流程與 Browser 驗收分列。

## 帳號、角色與資料庫

程式模組為 `scripts/lib/test-tooling/account-pool.mjs`、`sql-fixture.mjs`。帳號及角色名稱均使用 `jobtest_t184_` 前綴，資料庫另寫 `web_account_flags.is_test=1`。TEST_PLAYER 的 group_id=0，TEST_SUPERUSER 的 group_id=99。直接建立 rAthena `login`／`char` 記錄，fixture provisioning 不依賴 Discord 或 Google 登入；正常 Web 控制仍使用既有認證傳輸。

1. 先使用 memory 模式。SQL 模式預設 dry-run，真正寫入需 `--execute`。密碼與 DB 憑證只由環境變數輸入，報告及 Git 保存身分 ID 與結果。
2. 本地資料庫名稱須為 `g8l_test_` 開頭，並核對 `SELECT DATABASE()` 的實際結果。名稱宣告與實際連線不一致即拒絕。工具不建立資料表、不啟動 rAthena。
3. 既有 schema 來源為 persistent native `sql-files/main.sql`，另需既有 `web_account_flags`、`persistent_agent_state`。缺表即停止；schema 變更另走 migration。
4. provisioning 使用 parameterized SQL 寫 `login`、測試旗標及角色。舊 rAthena schema 使用 MyISAM，失敗時逐一補償本次新增 ID，清理失敗會明確報告。
5. production 已由 2026-10-13 21:50 ADDENDUM 1 授權。每筆寫入先確認 canonical target、finalize／lease 與測試隔離，再推送 CONTROL_LOG 寫入前紀錄，待中控同步 Linear。寫入前再查一次 finalize／lease。證據不全即 BLOCKED。

## 租用、重用與自動重置

所有租約 owner 固定為 `G8L-184`；CR1／CR2、HP60／G8L-182 等名稱放在 `scenario.name`，例如 `{"name":"HP60/G8L-182"}`。角色及回傳租約保存同一份 scenario，owner 不相符時拒絕。

同一角色只能有一位租用者。pool 保存在 Git 外的受控本地 JSON，檔案鎖涵蓋讀取、逾時回收、provisioning 及原子替換。先選同 role 的閒置帳號；全滿才建新帳號。lease token 驗證歸還權限，預設 15 分鐘，最大 60 分鐘。

pool 沒有閒置角色時，SQL adapter 先查同 namespace、同 role、is_test=1、offline 且無 resident PA 的既有帳號，再考慮建立新帳號。其他 owner 的歷史固定測試身分不擅自接管。

每次測試使用 `withFixture(request, execute)`；執行失敗也在 finally 恢復 baseline。SQL baseline 包含角色、背包與技能。角色在線或有啟用的 resident PA 時，拒絕 SQL 設定與還原，交既有 canonical lifecycle 處理。逾時 lease 同樣先 reset 再釋放；失敗的帳號保留 cleanupError 及 lease，隔離於可重用集合。

fixture 寫入只能建立前置條件。本輪核心行為須由真正的 Web／PA／Native 執行。G8L-182 可重用 `SUPPLY_RETURN_FIXTURE`：HP60、空補給、免疫關閉；預期補給中止、回城、服務、返程、AUTO_FARM 必須以實際事件證明。此 fixture 不修改任何遊戲門檻。

## rAthena 群組與指令權限

查核來源為 `C:\Users\Administrator\source\ghost-island-rathena\conf\groups.yml`、其 `conf/import/groups.yml`、`conf/atcommands.yml` 與 imports、`src/map/pc_groups.cpp`、`src/map/atcommand.cpp`。群組 ID 與 GM Level 是不同欄位，權限由 Commands／CharCommands／Permissions 及繼承決定。group 99 的 all_commands 授予全部已註冊指令；本測試工具僅允許測試目標與具名情境。

| group ID | 名稱 | GM Level | 可用 @ 指令，含繼承 |
|---|---|---|---|
| 0 | Player | 0 | changedress、resurrect |
| 1 | Super Player | 0 | group 0，加 commands、charcommands、help、rates、uptime、showdelay、exp、mobinfo、iteminfo、whodrops、servertime、jailtime、hominfo、homstats、showexp、showzeny、whereis、refresh、noask、noks、autoloot、alootid、autoloottype、autotrade、request、go、breakguild、channel、langtype |
| 2 | Support | 1 | group 1，加 version、where、jumpto、who、who2、who3、whomap、whomap2、whomap3、users、broadcast、localbroadcast |
| 3 | Script Manager | 1 | group 2，加 tonpc、hidenpc、shownpc、loadnpc、unloadnpc、npcmove、addwarp |
| 4 | Event Manager | 1 | group 2，加 monster、monstersmall、monsterbig、killmonster2、cleanarea、cleanmap、item、zeny、disguise、undisguise、size、raise、raisemap、day、night、skillon、skilloff、pvpon、pvpoff、gvgon、gvgoff、allowks、me、marry、divorce、refreshall |
| 5 | VIP | 0 | group 0，加 rates、who |
| 10 | Law Enforcement | 2 | group 2，加 hide、follow、kick、disguise、fakename、option、speed、mapmove、kill、recall、ban、block、jail、jailfor、mute、storagelist、cartlist、itemlist、stats |
| 99 | Admin | 99 | all_commands：完整命令與 alias 集合由 native-reference 即時輸出；其他群組具有相同 Level 也不自動取得這項權限 |

group 4 額外允許 #item、#zeny、#disguise、#undisguise、#size。其餘非 99 群組沒有 CharCommands。測試工具禁止指定真實玩家為 target；群組 2 的 broadcast 權限也不授權全服測試廣播。

`readNativeReference(root)` 讀 YAML 及 imports，輸出群組有效指令、CharCommands、permissions、每份來源 SHA256 與 command help。本輪 reference JSON 保存在 run 目錄。設定改動後重新列舉，使用新的 source hash；未載入的 production 設定不算 live 權限證據。

## 常用 GM 指令與情境

下表語法以 `conf/atcommands.yml` 與 `src/map/atcommand.cpp` 為依據。參數是 fixture 範例，使用前由 native-reference 查核命令存在。

| 用途 | 指令範例 | 依據與限制 |
|---|---|---|
| Base／Job 等級 | `@baselevelup 29`、`@joblevelup 9` | 參數為增減量，初始等級先讀回；baselevel 是 alias |
| 六項能力 | `@str 20`、`@agi 20`、`@vit 20`、`@int 20`、`@dex 20`、`@luk 20` | 增減量，仍由 Native 裁定上限 |
| 技能 | `@allskill`、`@skillpoint 10` | allskill 取得技能，skillpoint 調整點數；指定技能可用離線 skill 表設定 fixture |
| 道具 | `@item 501 10` | item ID 與數量；合法 item ID 查 `db/re/item_db.yml` 的 imports |
| 裝備 | `@item2 1201 1 1 0 0 0 0 0 0` | 產生鑑定裝備，穿脫由正常玩家 API 執行，Native 裁定合法性 |
| 精煉前置 | `@refine 2 1` | 裝備位置 bitmask 與增減量；只作 fixture，不驗證收費服務 |
| HP／SP | `@heal`、`@heal 100 0` | 無參數回滿；HP60 重現須確認真實 maxHp 後準備條件 |
| 免疫攻擊 | `@monsterignore` | `src/map/atcommand.cpp` 切換 PCBLOCK_IMMUNE；先記前態，再依 readback 還原。HP60 supply 測試關閉此設定 |
| 移動 | `@warp prontera 150 150` | 座標／地圖合法性由 Native 裁定；本輪核心導航不可跳過 |
| 郵件 | `@mail` | 開啟郵件視窗。已查 atcommands.yml 與 ACMD_FUNC(mail)，此指令沒有郵件發送參數 |

任意收件者／全服郵件發送 GM 指令：未確認。已查 `conf/atcommands.yml`、`src/map/atcommand.cpp`、既有 Web fixture transport。工具提供 `testBroadcastRecipients`，混入任何未標記測試身分即拒絕；實際寄送需要既有 Native 郵件 authority，缺契約時 BLOCKED，不能假造端點。

`fixtureCommands(scenario, reference)` 可產生等級增量、能力增量、技能、item、免疫與 warp 指令清單。實際 GM transport 沿用 `ops/ro-stack/test-fixture-command.mjs`；Native 要求 resident、PERSISTENT_IDLE、有效 Admin session、is_test 與指令 scope，且以 type=1 裁定 group 權限。HTTP 202／ACCEPTED 只表示排隊，須等 CONFIRMED 與 authoritative readback。新帳號尚未納入現行固定 fixture registry 時，不能用偽造 session 或 SQL queue 繞過。

`src/map/test_fixture_atcommand.hpp` 的實際 self-scoped transport 清單只有 mapmove、heal、healap、item、baselevelup、joblevelup、statuspoint、skillpoint。上表其他指令可供 Native 群組語法查核；經現行 headless fixture transport 執行會被 scope 拒絕。免疫設定與任意技能 GM 執行是已定位的 Native transport 缺口，本任務不擴充 Native 或部署。

## 真實玩家隔離

每個 pool 帳號與角色均須同時滿足名稱前綴、is_test、group 與角色擁有權。排行榜沿用 `dashboard.mjs` 的 `COALESCE(f.is_test,0)=0` 與 group_id=0 條件。公開經濟、Life／Social admission 的 Native 邊界要按部署版本查核；源碼有 guard 不等於當前 production 已生效。未證明隔離前，production 寫入與互動均維持 BLOCKED。

測試廣播採明確測試收件者清單；`@broadcast`、`@localbroadcast`、全服郵件及向普通玩家寄附件都禁止作 fixture 捷徑。測試前置資源不計入正式經濟或排名。清理只處理本次租用角色與其 baseline，保留其他 worker 及正式玩家資料。

## 自動化重現規則

使用者在 Web 發現的每個 bug，先用自動化測試重現具名斷點，再修正。修正後重播同一情境。診斷不得以假成功、手動修改核心結果或固定舊 Web 版本取得 PASS。

## A：無瀏覽器雙向協定

```powershell
node scripts/test-tooling.mjs inventory --output <Git外路徑>/inventory.json
node scripts/test-tooling.mjs generate --output <Git外路徑>/definitions.json
node scripts/test-tooling.mjs protocol --mode mock --output <Git外路徑>/protocol.json
node scripts/test-tooling.mjs protocol --mode source --definitions <情境.json> --output <結果.json>
node scripts/test-tooling.mjs protocol --mode live --definitions <唯讀情境.json> --origin http://127.0.0.1:8788
```

inventory 從現行 index.html、inline handler、script、import 與 deferred script 自動追蹤，逐一列出 HTTP callsite、按鈕／手勢 callback、收訊 callback 與 subscription。每筆含來源、行號、sourceHash；新增、移除或改寫的動作會報 uncovered／stale。generate 提供每項情境模板，`NEEDS_SCENARIO` 不算已涵蓋。

預設涵蓋登入表單、session／健康與選角、進入遊戲、聊天送收與隊伍頻道、log、小地圖／世界地圖、掛機控制、使用道具、穿脫裝備、能力及技能加點、補給設定及階段投影、背包／裝備／技能／log 頁籤、商店買賣及倉庫存取。動作 ID 與 sourceHash 全由現行源碼取得。VM 執行實際 request builder、JSON parser、controller 及狀態函式；mock 伺服器只供來源診斷，DOM／音效呈現 helper 使用 memory/noop，不能宣稱 Browser PASS。其餘入口列 uncovered，總報告保留 INCOMPLETE_COVERAGE，exit=2。

自訂情境包含 actionId、sourceHash、status=READY、bindings、declarations、expectedRequest、expectedResponse、updateFunction、stateChecks。由 bindings 設定前置資料；declarations 指定本版 client 函式；stateChecks 指定 expression 與 equals。`bindings.noops` 僅供呈現 helper；`fixedReturns` 供 UUID 等 deterministic 前置；selectors 的 memoryChildren 只記錄 append 呼叫。被測狀態更新函式須來自現行 source，不能以 noop 替代。source 與 live 使用同一份檢查定義，`expectedRequest` 必須與真實 builder 結果完全一致。

執行器支援 app.js 的 api、具名 incoming callback、已指定的 raw fetch wrapper，以及 Merchant／Kafra 的實際 controller 與其 import 契約。多 request 情境逐筆斷言訊號與回應；client 忽略回傳值也要核對 response。其他 wrapper、subscription 及模組互動仍列未涵蓋。inventory 的 sourceDigest 包含 HTML 與所有已讀腳本，HTML inline 改動也會改變來源摘要。

mutation 另須 terminal.commandId、beforeRevision、receiptRequired、receipt、readback；CONFIRMED、revision、receipt、exact identity 與 authoritative readback 全部核對後才更新狀態。live 當前只允許 GET 與 canonical origin，mutation fail-closed；新增動態 fixture 的 production admission 尚缺時，不以 fixture mock 冒充 live。

伺服器推送的 incoming 情境包括 expectedEvent、event、stateChecks。依序核對 server_generate、transport、實際 callback 解析及狀態更新。GM 產生道具或郵件事件必須接既有 Native authority；缺少該 transport／event contract 時保留 BLOCKED，工具不發明郵件端點。

## C：工具命令

```powershell
node scripts/test-tooling.mjs native-reference --native-root C:/Users/Administrator/source/ghost-island-rathena --output <來源.json>
node scripts/test-tooling.mjs gm-plan --scenario <GM情境.json>
node scripts/test-tooling.mjs accounts --mode memory --operation fixture --owner G8L-184 --scenario <情境.json>
node scripts/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation acquire --owner G8L-184
node scripts/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation acquire --execute --owner G8L-184 --output <租用.json>
node scripts/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation release --execute --lease <租用.json>
node scripts/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation reclaim --execute
node scripts/test-tooling.mjs production-gate
node scripts/test-tooling.mjs accounts --mode sql --production --database ragnarok --operation acquire --owner G8L-184 --role TEST_SUPERUSER --execute --output <CR1租用.json>
node scripts/test-tooling.mjs accounts --mode sql --production --database ragnarok --operation release --execute --lease <CR1租用.json>
```

SQL 執行需 G8L_TEST_DB_HOST／PORT／USER／PASSWORD 與 G8L_TEST_PASSWORD 環境變數。POOL 可用 `--pool` 指定 Git 外檔案。單獨 acquire 用於其他工具；其 caller 必須 finally release；建議以 withFixture 包住整段測試。memory fixture 執行結果不能計作 SQL 或 production 證據。

production-gate 只讀目前 state、lease 與當前 transaction 的 final receipt／journal，要求 terminal FINALIZED。Production CLI 預設 dry-run，`--production --execute` 才進入離線 DB 準備。每筆 SQL 先核對實際 ragnarok／loopback、已部署 map binary hash、exact Native SHA 的經濟／Life 排除及 deployed Dashboard 排行榜排除，再將該筆 CONTROL_LOG 推送成功；推送後重新檢查 finalize／lease。檢查失敗即跳過，待 finalize 結束後重跑原指令，不在忙碌期間重試寫入。環境變數提供帳密，production 預設 DB port 3307。日誌只含測試 ID 與參數化 SQL，省略密碼與參數值；原文保存在 Git 外 CONTROL_LOG_PRODWRITE_*.md，Linear 由 Grok Bot 在推送後同文貼上。

此 admission 僅允許離線 fixture 準備，沒有授予 GM、PA attach 或玩家 mutation。CR1、CR2 使用同一 pool 路徑並分別 acquire；閒置優先，兩租約同時持有時才增建帳號。每個 caller 在 finally release，失敗保留 cleanupError，禁止重用。租用 token 屬本機控制資料，保存在 Git 外。動態身份尚未納入固定 Native fixture registry 時，角色建立成功仍不等於能執行 GM 或 supply round-trip。

重置先對完整 snapshot 讀回；與 baseline 相同時直接歸還，避免重寫乾淨資料與額外日誌網路往返。有差異才執行逐筆受稽核的恢復，並再核對完整 snapshot。

## B：分段延遲、趨勢與一頁摘要

```powershell
node scripts/test-tooling.mjs latency --mode mock --samples 20 --output <本次.json> --summary-output <一頁摘要.md>
node scripts/test-tooling.mjs latency --mode source --definitions <情境.json> --thresholds <門檻.json> --previous <上次.json>
node scripts/test-tooling.mjs latency --mode live --definitions <唯讀情境.json> --samples 20 --deployed-sha <現場完整WebSHA> --output <部署後.json>
node scripts/test-tooling.mjs trend --current <部署後.json> --previous <上次部署.json> --ratio 1.2 --absolute-ms 20 --output <趨勢.json>
node scripts/test-tooling.mjs summary --current <本次.json> --previous <上次.json> --summary-output <一頁摘要.md>
```

`npm run test:player-protocol`、`test:player-latency`、`test:player-latency-trend` 是新主力入口。其原始 JSON 的 evidence 與 coverage 必須保留；exit=2 表示缺口、失敗或延遲警告，不能視為全綠。

每個動作重播 20 次，最多 100 次。量測送出至接收、server processing、回傳與解析、command confirmation、authoritative readback、狀態更新及完整來回；incoming 另列 server generation、event delivery／parse。p50／p95 使用 nearest-rank，沒有樣本填 null。失敗樣本保留斷點，不混成 0 ms。

門檻 JSON 範例：`{"total":{"p95Ms":150},"serverProcessing":{"p95Ms":50},"actions":{"使用道具":{"total":{"p95Ms":100}}}}`。所有值以毫秒表示；超門檻會指出動作、區段與超出量。這些是工具預設／範例，玩家體感目標與 production 真實量測分列。

source/mock clock 的 server marks 可量測；live HTTP 沒有同一時基的 authoritative server trace 時，server receive／processing 明確標 NOT_MEASURED，只回報 client clock 可觀測區段。每個 action 的 `requests` 另列每筆 HTTP 的 sendToReceive、serverProcessing、returnAndParse、clientRoundTrip p50／p95；多 HTTP 動作的舊 aggregate marks 代表最後一次 exchange，完整來回 `total` 涵蓋整段情境。source 耗時不能當作 production p95。`--deployed-sha` 只接受 live，且以既有 deploymentState 唯讀來源核對。

內建情境由本次 discovery 的 callsite ID／sourceHash 綁定，涵蓋聊天送收、log、位置、世界地圖／掛機目標、角色控制、道具穿脫使用及配點。小地圖開放資料執行真正 `loadFarmMapAvailability` fetch wrapper；補給表單執行原 `onsubmit`，核對獨立設定 readback 與 finally 按鈕恢復。補給去程、購買、返程、回到 AUTO_FARM 是權威狀態的 client 投影重播，Native 仍須真正跑供應循環才能標 PLAYER_FLOW_PASS；新增與尚無情境的入口持續報 UNCOVERED。

部署後可獨立呼叫 live latency，再用 trend 與上次比較。預設超過 20 ms 且大於 1.2 倍才警告，兩個門檻均可調整；source 與 live 不比較。此功能不修改部署工具或 G8L-183，正式接線由中控於合併時處理，採用狀態為 OPT_IN_NOT_ADOPTED。

一頁摘要用白話列出哪個動作、哪個區段失敗、來回 p95、超標或退化多少；未涵蓋與未量測項目保留，完整細節在 JSON。

## D：Browser 最後

待 A／B 的具名情境通過並完成 C admission 後，使用租用的 TEST_PLAYER 作最後桌面與手機體驗驗證。Browser 結果獨立於 source/mock 與 GM fixture；正式接線與現場驗收狀態在本次 FINAL.md 回報。

```powershell
node scripts/test-tooling.mjs browser-last --current <A與B報告.json> --lease <C租用.json> --scenario <Browser情境.json> --origin <玩家入口> --output <Git外路徑>/browser.json
node scripts/test-tooling.mjs browser-last --current <A與B報告.json> --lease <C租用.json> --scenario <Browser情境.json> --origin <玩家入口> --chrome <chrome.exe完整路徑> --execute --output <Git外路徑>/browser.json
```

A／B 的常用範圍 gate 為 `player-common-action-gate-v1`。門檻是 13 類現行常用流程完整、每個來源綁定情境至少 20 次成功樣本、每個 request 有訊號／response／state 斷言、零失敗／stale／來源缺失、B 同 sourceDigest 且零超標。13 類最低情境數依序為登入／選角 5、進入遊戲 1、移動／地圖 4、聊天／隊伍頻道 3、道具使用／穿脫 3、能力加點 1、技能加點 1、補給 6、掛機／控制 5、log／推送 3、四種頁籤 4、倉庫 5、商店 7。action ID 仍由當版 AST 取得；本輪為 49 情境、31／484 入口，完整 453 個未涵蓋入口另列，完整 protocol 仍 exit=2。常用 gate 通過只准進行 D，完整協定涵蓋保持未完成。

頁籤的本機切換沒有 server request 時，標 `localOnly` 並核對真實 callback 的頁籤狀態；同類具名情境另驗 state／events 讀回。組隊目前只涵蓋現行隊伍聊天頻道，建立／加入隊伍在可達 Web 來源沒有入口，列為功能提案。HP60 去返程是 client 投影；Native supply、GM／郵件仍需獨立真實權威驗收。

C lease 必須 owner=`G8L-184`、group 0、尚未逾時；`--execute` 再從 `--pool`（預設 Git 外 production-account-pool.json）核對實際 active token、帳號／角色與到期時間。已歸還租約的舊 JSON 不授權 Browser。還需同一 C 身分的既有合法 Web session，以環境變數 `G8L_TEST_SESSION_COOKIE` 提供；缺少 session 時回報 `EXISTING_AUTHENTICATED_CR_SESSION_REQUIRED`，Production 延遲／Browser 保持 NOT_MEASURED／NOT_RUN。普通登入會建立 session、遷移密碼並清理逾期 session，屬寫入；唯讀驗收不以登入或自行建立 session 代替認證準備。

任一前置不成立即 BLOCKED。scenario.actions 使用 source inventory 的 actionId，每項指定 name、selector、visibleCondition，可設 responseThresholdMs／timeoutMs。Browser 情境以當版動作與自訂斷言產生，不固定槽位。

沿用既有 `krm-test-player-browser.mjs` 的 hidden Chrome／CDP 與效能 probe，量測 1440×1000、390×844、首頁載入、API p50/p95、按鈕至可見反應、long task、fps 與估計掉幀；保存 screenshot，finally 清理本次啟動的 Chrome/profile。無量測或錯誤不計 PASS。正式 mutation 另須既有寫入前 audit callback，此 CLI 沒有 production 寫入 callback，不能執行該類情境。
