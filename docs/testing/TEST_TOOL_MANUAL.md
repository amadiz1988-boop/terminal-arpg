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

同一角色只能有一位租用者。pool 保存在 Git 外的受控本地 JSON，檔案鎖涵蓋讀取、逾時回收、provisioning 及原子替換。先選同 role 的閒置帳號；全滿才建新帳號。lease token 驗證歸還權限，預設 15 分鐘，最大 60 分鐘。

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
| 六項能力 | `@str 20`、`@agi 20`、`@vit 20`、`@int 20`、`@dex 20`、`@luk 20` | 增减量，仍由 Native 裁定上限 |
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

## A 至 D 工具

C 的 memory／SQL fixture、native-reference 與租用模組已可獨立使用。A、B、D 的 CLI、部署後獨立趨勢與一頁摘要，隨各段實作在同一手冊補齊。本工具不修改部署工具；部署接線由合併時的 owner 採用獨立指令。
