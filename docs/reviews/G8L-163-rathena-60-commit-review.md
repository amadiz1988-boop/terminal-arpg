# G8L-163：rAthena 60 個提交事後審查

審查日期：2026-10-13（台灣時間）。任務：[G8L-163][linear]。
文件分支：`docs/G8L-163-rathena-60-commit-review`。

## 結論與交付狀態

指定的 60 個提交已逐筆分類，並依 7 組檢查權威邊界、失敗處理與測試覆蓋。
確認 1 項遊戲邏輯缺陷 F1（Opus 複核後為 P3），以及 3 項既有測試失效 F2～F4；
Opus 複核另增 F5 與 R5～R8，並更正 B、C、G 組各一處敘述。
F1 在隔離的原始函式重現中留下免費卡片；一般玩家能否持有重現所需的滿額堆疊仍為 `UNKNOWN`。
本次沒有修改 Native 產品原始碼，也沒有建立修正 PR。

`REVIEW_DOCUMENT=LOCAL_READY`；`NATIVE_CLONE=BLOCKED`；`DOCS_PR=BLOCKED`；
`FIX_PRS=BLOCKED`；`CONTROL_LOG_SYNC=BLOCKED`；`LINEAR_COMMENT_SYNC=NOT_RUN`；
`PRODUCTION_TOUCHED=NO`；`TASK_DONE=NO`。

阻擋來自本機 Git 憑證無法持久化、共用 Git index 不可寫，以及環境未提供 `gh`。
已改用經認證的 GitHub 唯讀 connector 取得固定 SHA 的證據。
下列 PASS 限於明列的政策、來源契約與離線函式測試，均不代表正式角色、正式 DB 或部署驗收。

## Opus 5.5 獨立複核（2026-10-13）

執行者 `model=claude-opus-5-5 effort=medium`，以本機完整 Native clone
`C:/Users/Administrator/source/ghost-island-rathena` 唯讀核對（`git show`／`git grep`，未 checkout、未寫入）。
`git rev-list --count 2eae2309..e783ec59` = 60，`git diff --shortstat` = 175 檔、+34,633／−1,076，與上表一致；
`origin/main` 仍為 `4e35fb7e`，`e783ec59..4e35fb7e` 只改 5 檔，皆不涉及卡片合成。

| 項目 | 複核結果 |
| --- | --- |
| 60 筆序號、SHA、7 組歸屬與各組筆數（22／5／9／10／8／3／3） | 成立 |
| F1 來源缺陷與引入提交 | 成立；嚴重度由 P1 改為 P3，理由見 F1 可達性複核 |
| F2 survival runner | 成立；`handle_survival(` 在 e783ec59 與 main 只存在於 `persistent_agent_survival.inc` |
| F3 explicit-intent fixture | 依賴缺口成立（`hp_rows`／`parse_farm_payload` 由第 60 筆加入，fixture 無定義）；本輪未重跑 MSVC |
| F4 funds travel fixture | 依賴缺口成立（`chrif_teleport_ready`／`chrif_teleport_prepare`／`pa_tp::`／`teleport_command` 由第 56 筆加入）；本輪未重跑 MSVC |
| G138 開關、generated registry 0 端點、卡池數值、`READ_ERROR` 改名 | 成立 |
| B 組「execute 再驗證裝備」 | 更正：只驗 generation／slot／item 身分及消耗，沒有檢查是否已裝備，見 R7 |
| C 組「Hub 同圖走有限 approach」 | 更正：起點與目前皆在 Hub 且同圖時走 `HUB_DIRECT`，跳過 approach 距離檢查，見 R8 |
| G 組「讀取錯誤暫停並保留 ownership」 | 部分成立：輪詢路徑成立；啟動載入路徑會隔離，見 F5 |
| 新增 | F5、R5～R8 |

本複核同樣沒有建立 Native 修正分支，也沒有執行 build、DB 或 Production 操作。

## 範圍與證據基線

| 項目 | 已核對值 |
| --- | --- |
| Native repository | PRIVATE `amadiz1988-boop/ghost-island-rathena` |
| 不包含的基底提交 | `2eae230904970c7368e1d1f8752bf4b1033cb2cd` |
| 包含的審查終點 | `e783ec59ec552f70e7fe1f99b7734810302aec56` |
| GitHub compare | ahead 60、behind 0；175 檔；+34,633／−1,076 行 |
| 本次讀取的 main | `4e35fb7e0eaa052b1784e2ffb0a90a9ce6af9cd9` |
| PR #1 | 61 commits；176 檔；+34,815／−1,076 行 |
| PR #1 merge | 2026-10-12 22:54:14 +08:00 |
| PR #1 額外修正 | G8L-162，`208b9d6a707b12015e4f155e7a628b782a25b94b` |
| Web 文件分支 HEAD | `92b0fe50cb8777ebe24e3bdad5d30d86e03d49ed` |

數量依 [指定 compare][compare] 與 [PR #1][pr1] 分別計算。
176 檔屬於 PR #1；本次指定範圍為 175 檔。
`4e35fb7e` 有兩個父提交：`2eae230` 與 `208b9d6a`，其 Git 形態為 merge commit。
「fast-forward」描述與該提交圖不符；本次沒有重寫任何歷史。[merge][merge]

main 相對 `e783ec59` 額外包含 G8L-162 與 merge，差異為 5 檔。
其中包括新 recovery rules header、相關測試與主函式修正。
本文件只把這段作為「問題在現行 main 是否仍存在」的核對，沒有把它算進 60 筆。[main delta][main-delta]

範圍卡：

- 原始需求：逐組審查 60 提交，產出文件 PR；每個 bug 各走獨立 Native 小 PR。
- 驗收：60 筆都有分類；每組都有風險與測試層級；每項 finding 都有處置；正常推送及 PR 可追溯。
- 問題等級：正確的來源審查；正式環境證明留白。
- 最小解：固定來源、逐組追蹤、重用既有離線 harness、文件與最小修正分流。
- 明確不做：遊戲規則重設、正式 DB／角色寫入、部署、重啟、合併、force push、刪分支。
- 保護範圍：HP60／KRM deploy 檔案與 `chore/G8L-166-hp60-native-web-release` 完全未修改。
- 規模：一份約 300～600 行的審查報告；每個後續修正限自己的 Native 分支與 PR。

## 審查方法與限制

取得全部 60 筆的提交資訊、父提交與檔案清單，再追蹤高風險函式到固定終點。
GitHub 回傳的四筆 file patch 缺漏涉及商人研究 JSON、卡片生成 YAML／CSV，以及大型 CR3 測試。
相關檔案的終點內容另行取得；未取得完整的巨大歷史 patch 不計為逐行差異驗證。

175 個變更檔案的終點快照逐一核對 Git blob SHA-1，結果為 0 個不符。
額外只取編譯既有測試所需的 header／include。
快照是 UTF-8 來源檔集合，沒有 Native Git object database、完整 checkout 或 submodule。
測試取出實際函式本體時，周邊世界、網路與 SQL 仍使用替身。

核心來源 SHA-256：

| 檔案／函式 | SHA-256 |
| --- | --- |
| `src/map/persistent_agent.cpp`，e783ec59 | `4a9883bc56c327ff96fe2904cab8ce6e25b93984e50e07fac0bb9a0103367aa7` |
| `src/map/persistent_agent_state.cpp`，e783ec59 | `031f88c583433c57dc94a8da95f7fbcf7c8db2ea3d262a34b84294f40f4bee7e` |
| `execute_card_synthesis` 函式本體 | `86b08ed87206ddb7085c0807819c048ae24e532e25c7b2fd02c2c8bf5a3a864e` |

main 的 `execute_card_synthesis` 與 e783ec59 函式本體完全相同。
因此 F1 的來源缺陷在本次讀取的 main 仍存在。
這項比對沒有代表 main 的全部 Native build 已通過。

風險等級為審查判斷：高表示金流、角色保存、跨程序協定或 owner 轉移；
中表示 gameplay lifecycle、資料規則或有限重試；低表示觀測、測試與編譯修正。
正式事件次數、玩家影響人數與事故發生率均未量測。

## 7 組分類與覆蓋

| 組 | 主題 | 提交數 | 主要風險 | 本輪結果 |
| --- | --- | ---: | --- | --- |
| A | 補給、農怪、死亡、恢復與讀模型 | 22 | 高：owner／取消／恢復與角色意圖 | 政策及部分原函式 PASS；F2、F3；完整 restart NOT_RUN |
| B | Merchant／Refine／Kafra 交易 | 5 | 高：金流、物品身分與保存邊界 | Merchant／Kafra 離線 PASS；Refine 歷史比較 BLOCKED |
| C | 服務進入、世界樹與歷史查詢 | 9 | 高：warp／服務重放；中：索引與端點 | approach／entry／history 離線 PASS；DB 延遲 NOT_MEASURED |
| D | fixture、journal、觀測與建置工具 | 10 | 高：fixture 權限；中：還原與檔案保存 | 原函式／真實檔案 journal PASS；正式身分 NOT_RUN |
| E | 卡片資料、合成、轉職 | 8 | 高：卡片及 Zeny；中：既定產品規則 | policy／job change PASS；F1 重現 |
| F | 戰鬥／社交事實與直接 Zeny 掉落 | 3 | 高：經濟；中：事件保存 | Zeny 政策 PASS；實際擊殺與社交 NOT_RUN |
| G | G138 preview、authority 與 parser | 3 | 高：save／ACK／SQL 錯誤語意 | authority／parser／TP fault harness PASS；F4；真 DB NOT_RUN |

### A：補給、農怪、死亡、恢復與讀模型（22 筆）

提交：1、2、8、18、19、21、22、23、24、25、44～47、50～55、57、60。

檢查 stop／cancel 的持久化標記、stale epoch、死亡 parent 的補給 ownership、
資金不足的 terminal standby，以及 explicit intent 能否在持久化成功後才消耗還原標記。
交戰政策以觀測到死亡作為擊殺依據；超時停止沿用有限重試。
帳號 automation cap 與 automation-only rate 是既有新增規則，本輪沒有修改數值。
每技能槽距離會被 Native range 限制；庫存能力只把支援的 HP 品項納入合計。

`0414a4c7` 對相同讀模型使用 fingerprint 與更新間隔合併寫入；
政策測試通過不代表 MariaDB 寫入吞吐、p95 或玩家 Web 延遲已量測。
`ae935bc3` 是組內 merge，未把父提交功能再算成新增能力。

重跑 farm engagement、idle death、read-model、recovery、hunt safety 政策皆 PASS。
實際函式 restore disposition PASS 32 checks；CR3 f1 的死亡／補給 checkpoint、
f6 的 map identity、f8 的 quarantine 保存、g141 的 release CAS 均 PASS。
map attach 7 個來源契約與 fixed savepoint 來源契約 PASS，兩者屬來源檢查。

F2：survival runner 未讀取後來移至 `.inc` 的函式。
F3：explicit-intent harness 未補 town return 的新 HP rows 依賴。
stock oracle 與 automatic-storage route 所需的完整 Renewal item DB 快照未取得，標記 NOT_RUN。
G112 舊 baseline 比較需要 Native Git history，標記 BLOCKED_NATIVE_HISTORY。

`e783ec59` 修正設定 HP 恢復；後續 G8L-162 保留補給／導航暫停期間的 HP 規則。
已被 PR #1 處理的 HP 問題不另外建立重複 finding 或修正 PR。
一般角色完整 stop → restart → town maintenance → return 流程為 NOT_RUN。

### B：Merchant／Refine／Kafra 交易（5 筆）

提交：3～7。

Merchant admission 與執行重新取 Native 價格、品項、數量、負重與容量；
sale 依 slot／item／generation 驗證，不接受客戶端價格或角色身分。
普通商店透過 `pc_additem(... validate_only=true)` 先驗證可加入條件。
master／dynamic shop 的特殊流程在嚴格模式受限制，未列為新增價格缺陷。

Refine prepare 與 read model 只投影選項、費用、材料與原生機率；
實際 execute 再驗證世代、slot／item 身分及消耗，結果以權威 readback 判斷；
未檢查目標是否已裝備（Opus 複核更正，見 R7）。
既有成功機率比較語意沿用，沒有藉審查更改精煉平衡。

Kafra 依 account、storage／inventory 世代與完整 slot 身分 admission；
開啟原生 NPC storage 後再次驗證身分。
mutation 前寫入 uncertain intent，實際 transfer 後回讀，等待 storage save acknowledgement。
restart 的執行中交易走 reconciliation，來源沒有無條件重播。

`complete_service` 把 receipt、讀模型世代、PA CAS 與 command CONFIRMED 包在 SQL transaction。
該 transaction 沒有把 map RAM、所有 char 保存與 storage save 包成同一原子交易。
因此「收據耐久」與「角色世界保存耐久」必須分開驗收。[交易完成 SQL][service-complete]

Merchant 的來源契約、原 pc／npc 本體及 SQLite CAS PASS。
Kafra 的來源契約與 identity 原函式 PASS。
Refine source／options 檢查通過後，歷史 `git show 20f2cb41` 比較卡住；
Refine fixture 的 99 checks PASS 只涵蓋 fixture，無法替代交易整體 PASS。
本組未重現新的產品交易缺陷；正式 NPC、MariaDB、save ACK 與斷線重啟皆 NOT_RUN。

### C：服務進入、世界樹與歷史查詢（9 筆）

提交：9～11、13～16、35、43。

approach 重用分段 navigation，以實際座標進展更新時計；
重試不刷新總 deadline，stale command 不取消新 owner 的路徑。
服務進入在 warp 前持久化 executing 邊界，檢查 origin、combat、map 與合法落點；
起點與目前位置都在 Hub 且與 NPC 同圖時走 `HUB_DIRECT`，跳過 approach 距離檢查直接 ready
（persistent_agent.cpp L13253–13255、L13282–13284，由第 36 筆 `745504b9` 引入；Opus 複核更正）；
其他同圖情況走有限 approach，跨圖失敗明確結束，不宣稱已到達。

cooldown admission 使用 PA row lock 與 service action 歷史索引；
`bfd4c1a1` 的 migration 與查詢將無關 command history 排除。
本輪 SQLite memory 的資料量／索引檢查證明 harness 的查詢範圍，
沒有提供真實 MariaDB lock contention、query plan 或 latency 證據。[服務歷史][service-history]

Hub 固定 Merchant／Refine／Kafra／Card 端點與 generated template registry 分開。
終點 generated registry 為 `std::array<Endpoint, 0>`。
此為 PENDING／DISABLED 模板能力，不應宣稱已有所有付費服務。
來源與費用未確認的端點不在本輪自行開啟。[端點表][registry]

approach、entry、abuse/history harness 皆 PASS，entry 85 checks、abuse 58 checks。
NPC 腳本載入、地圖資產、實際落點碰撞與同帳號併發 admission 未在本次執行。
本組沒有新的可重現產品 finding；上述部署與 DB 缺口保留為 coverage gap。

### D：fixture、journal、觀測與建置工具（10 筆）

提交：17、26～31、41、42、49。

fixture 以固定 profile、精確 account／char、認證 admin session 與 test eligibility admission；
不接受任意玩家目標、GM group 或自由 Zeny 欄位。
完整 BEFORE 會涵蓋被允許的角色狀態，還原以 Native primitive 逐項回讀。

journal 使用既有 Native 檔案路徑、鎖、flush 與單調序列；
torn tail、checksum 或身分不一致停止還原。
checksum 提供損壞檢測，沒有把它解讀為 caller authentication。
清理工具先驗證自有暫存根；沒有刪除工作樹、正式保存或 branch。

refine fixture 原函式 PASS 99 checks。
autofarm fixture PASS 41 checks；durable fixture 在真實本機檔案 I/O 下 PASS 252 checks。
世界、transport 與 DB 仍是替身；`TEST_PLAYER` 字樣不構成正式玩家驗收。
journal fixture 的真檔案 PASS 沒有證明 Production volume 的故障保存結果。

第一次直接編譯 fixture `.cpp` 缺少 runner 產生的 source include；
改用既有 `.py` runner 後通過，該啟動錯誤沒有列為產品 finding。
UTF-8 literal／metadata 修正具來源與政策測試；完整 Release receipt 未重建。

### E：卡片資料、合成、轉職（8 筆）

提交：32～34、36～40。

分類工具只改 import 產生區塊，以來源 hash 鎖住 base；
停用 Rate=0、非卡片、MvpDrops 等條目保留原規則。
9 張衝突卡依已記錄決策處理，沒有自行新增池別決策。
卡池設定與均勻抽樣政策通過；本輪未對完整 Renewal spawn tree 重跑分類。

合成 caller 掌握 RNG、mutation 與 receipt。
結構契約拒絕客戶端選結果、費用及缺少 generation／batchCount 的輸入。
當前設定為 NORMAL 5 張／10,000 Zeny、BOSS 3 張／100,000、MVP 3 張／500,000；
NORMAL 升 BOSS 10%、BOSS 升 MVP 5%，均來自固定設定與 bounded policy 測試。[卡池設定][pools]
合成政策 PASS 61 checks，尚未涵蓋實際 `pc_additem` 的批次中段失敗；F1 在此重現。

job change 以 Native job、base/job level、性別與配置門檻判斷，
執行前再檢查尚未使用的技能點；實際 `pc_jobchange` 結果不一致會回 UNKNOWN。
job-change 原函式／世界 SQL 替身 PASS 124 checks。
沒有以本輪審查新增轉職任務、材料、考試或門檻規則。

### F：戰鬥／社交事實與直接 Zeny 掉落（3 筆）

提交：12、20、48。

combat observation 保存 server 產生的 hit、kill、loot 事實與 owner／cursor 身分；
它是觀測出口，沒有把其資料反寫成戰鬥 authority。
public chat 收據描述 rAthena addressed dispatch，沒有證明每個玩家 Browser 已顯示訊息。

直接 Zeny drop 的 loader 要求 Item／Zeny 互斥、正值、Rate 與來源，
只接受普通 Drops；Native 掉落循環維持同一抽樣判定。
owner 依既有前三位 attribution 中在線者選擇；
全額 `MAX_ZENY` 預檢以較寬整數避免溢位，成功才呼叫 `pc_getzeny`。
無在線 owner 或 cap 不足走有限診斷，未在本輪修改掉率／分配規則。

Zeny 純政策及 owner 替身 PASS 26 checks。
實際 YAML loader、monster death → credit → char save、玩家金額回讀均 NOT_RUN。
combat SQL runner 需要歷史比較及額外完整來源，未計入本輪完整 PASS。
本組未重現新的產品 finding；經濟保存與真實社交收訊為未補齊證據。

### G：G138 preview、authority 與 parser（3 筆）

提交：56、58、59。

G138 是 private preview；`PERSISTENT_AGENT_TELEPORT_ATOMIC_V2` 精確等於 `1` 才走新協定。
未啟用時保留原 warp → fee／cooldown → ordinary save → command confirm 路徑。
新路徑要求 storage／schema admission，使用 session、epoch、correlation 與 highwater；
UNKNOWN 不自行退款、回舊路或重送。
不能從 preview source 合入 main 推導 Production 已啟用新協定。[傳送入口][teleport]

既有 legacy 路徑仍先送 ordinary save，再確認 command；
confirm reply 不確定時的補償與保存風險是來源中明確保留的舊限制。
其真實可達性、DB engine 與跨程序耐久結果本輪未測；
處置為 NO_FIX，因使用者要求事後審查，未授權擴大成傳送保存架構重做。

authority 區分 FOUND／MISSING／READ_ERROR，讀取錯誤暫停執行，
保留 ownership 與 quarantine 語意；恢復後按實際暫停時長處理時計。
Windows `ERROR` 巨集衝突改為 `READ_ERROR`，離線 MSVC 測試通過。
parser 使用原有 boundary 與遞迴深度限制，拒絕 root／nested menu 越界。

authority-read 9 情境、reconnect、CR3 f5、f10、parser-boundary 皆 PASS。
TP source／SQL transport fault harness PASS 45 checks；schema admission PASS 11 cases。
TP final ACK 與 disabled legacy baseline runner 需要 Native history，未執行。
F4 是舊 funds travel harness 未同步新協定依賴，不能計為傳送 gameplay 失敗。

## Findings 與最小處置

| ID | 分類／嚴重度 | 摘要 | 處置 | 理由／目前狀態 |
| --- | --- | --- | --- | --- |
| F1 | 遊戲邏輯／P3（原子性缺陷；觸發需約 30 萬重量單位，見 F1 可達性複核） | 批次卡片產物中段加入失敗，前段免費產物保留 | FIX_MINIMAL | 原函式重現；獨立 Native 小 PR，Git／gh 阻擋 |
| F2 | 測試／P2 | survival 抽取器找不到移至 .inc 的 handle_survival | FIX_MINIMAL | 當前來源必然在 extract 階段失敗；獨立測試 PR |
| F3 | 測試／P2 | explicit-intent fixture 缺少 HP rows／parser 依賴 | FIX_MINIMAL | 實際抽取 C++ 編譯失敗；獨立測試 PR |
| F4 | 測試／P2 | funds travel fixture 缺少 G138 類型及 transport 依賴 | FIX_MINIMAL | 實際抽取 C++ 編譯失敗；獨立測試 PR |
| R1 | 保存限制／未量測 | legacy confirm／ordinary save 缺乏跨程序原子證明 | NO_FIX | 已保留舊風險；完整重構超出本次最小修正 |
| R2 | 覆蓋缺口 | 真 DB、完整 build、正式角色、Browser 與 latency | NO_FIX | 本輪沒有此證據或正式寫入授權；不得補造 PASS |
| R3 | 歷史修正 | PR #1 的 G8L-162 HP pause 規則修正 | NO_FIX | 已在 main，不重複開修正或改 HP60 release |
| R4 | 理論風險 | fingerprint 雜湊碰撞等未重現情境 | NO_FIX | 沒有可重現功能缺陷，不新增治理或第二套模型 |
| F5 | 持久化／P3（Opus 新增） | 啟動載入時 rollout policy 讀取錯誤直接寫入 QUARANTINED | RETURN_TO_USER | 行為在基底 2eae230 已存在；第 58 筆只補輪詢路徑。是否開修正任務由中控決定 |
| R5 | 設定耦合（Opus 新增） | char 啟用 G138 V2、map 未啟用時，legacy 存檔被 DB 現值覆蓋且下線不設 offline | RETURN_TO_USER | 預設兩端皆關閉；屬啟用 V2 時的部署前置條件 |
| R6 | 上游語意偏離（Opus 新增） | 第 5 筆讓全域 `pc_additem` 堆疊比較多 5 個欄位 | NO_FIX | 只會讓更多物品分格，不產生複製；記錄供後續上游合併比對 |
| R7 | 行為記錄（Opus 新增） | PA 精煉可作用於已裝備物品 | NO_FIX | 與上游 refine UI 相同；屬既有行為，非本批引入的缺陷 |
| R8 | 文件漂移（Opus 新增） | ServiceEntryNativeContract.md 未記載 `HUB_DIRECT` | RETURN_TO_USER | 程式行為刻意（轉職契約 L74–75 已記載）；文件修正由中控排入 |

### F1：先發產物，後段失敗時不扣材料與 Zeny

位置：[execute_card_synthesis L5560–5611][card-exec]、
[pc_additem L6046–6066][pc-add]。
最早引入批次多次加入的提交為第 37 筆 `04ae1c14`；
第 39 筆 `57a505e5` 改為按品項合併加入，保留同一問題。[批次引入][batch-intro]

前置只驗證空格、總重量、材料與 Zeny；沒有預驗證既有相同堆疊容量。
`pc_additem` 遇到第一個相同堆疊超過 `MAX_AMOUNT` 時直接返回 ADDITEM_OVERAMOUNT，
即使仍有空格也不另開堆疊。
caller 先逐種加入所有產物，才扣材料及 Zeny；第二種加入失敗會提前返回 UNKNOWN。
UNKNOWN 防止盲目重試，沒有移除已加入的第一種卡片。

隔離重現用正式 `conf/card_synthesis_pools.json`，NORMAL batchCount=2，
輸入卡 4001 共 10 張、卡 4002 堆疊 30,000、Zeny 100,000，兩個堆疊均由原 `pc_additem` 建立。
RNG 替身循環 `[9000, 0, 9000, 1]`，產生兩種普通池卡片；
依該 map 的迭代順序，先加入未滿的產物，再加入滿額產物。

結果：

```text
reason=CARD_SYNTHESIS_RESULT_UNKNOWN
free_card_id=4001 before=10 after=11
saturated_card_id=4002 saturated_amount=30000
zeny_before=100000 zeny_after=100000
weight=300110 max_weight=1000000
```

函式本體、加入／刪除／金流函式來自固定來源；item DB、map、SQL、log、RNG 是替身。
item weight=10、maxWeight=1,000,000 是 fixture 參數。
本次沒有證明普通角色的合法職業／裝備可取得該 maxWeight，沒有證明 Production 已被利用。
已證明的是：來源允許的狀態通過前置後，會在中段失敗留下免費產物。

F1 可達性複核（Opus 5.5，2026-10-13，固定 e783ec59）：

- 三池共 709 張卡在 `db/re/item_db_etc.yml` 的 Weight 全為 10，皆無 Stack 限制；`db/import` 沒有 item_db 覆寫。
- `pc_additem` 的其他失敗路徑已被前置擋下：空格以 `pc_inventoryblank`（只計 `inventory_slots` 內）要求 ≥ batch，重量以 batch × 最重產物預檢，`amount ≤ max_batch=50 < MAX_AMOUNT`。
- 唯一剩餘的中段失敗是既有同卡堆疊 > 30000 − 產出數，即至少 29,951 張；角色持有量需 ≥ 299,510 重量單位。
- `status.cpp` L3717 以 job MaxWeight + STR×300 為基礎；`db/re/job_stats.yml` 的 MaxWeight 最大值為 48,000。
  技能與狀態加成（L3731–3743）另加；裝備 `bAddMaxWeight` 加總本輪未列舉，可達性仍標 UNKNOWN。
- 因此 F1 嚴重度由 P1 調為 P3：缺陷屬實，觸發條件遠超一般角色的負重上限；修正方向不變。
- 批次前（`604d56f4`）只加 1 張且失敗即返回，無前段產物；第 37 筆引入、第 39 筆保留的判定成立。

最小修正候選：每個已抽取且合併的產物先用現有 `pc_additem(... validate_only=true)` 全數檢查，
全部通過才進行任何 mutation；抽取後失敗維持 UNKNOWN，不重抽。
回歸需包含「前項可加入、後項堆疊滿」、「結果與材料同名」及成功批次的金額／數量回讀。
不改池別、費用、機率、批次上限或 Native 存檔架構。
`FIX_STATUS=NOT_IMPLEMENTED`；`FIX_PR=BLOCKED`。

### F2：survival regression runner 未追上函式移檔

[runner][survival-test] 只讀 `persistent_agent.cpp`，以 `source.index('bool handle_survival(')` 抽取；
第 60 筆把函式移至 `persistent_agent_survival.inc`，主檔只剩 include。
執行 `test-survival-routing.py --output <fresh-dir>` 得到 `ValueError: substring not found`。
這是測試失效，沒有證明 Native survival 函式沒有編入產品。

最小候選只修改該 runner：依實際 include 載入來源、同步新 HP recovery helper 所需替身，
保留原本直接測實際函式的方式；重跑同一組 regression。
獨立測試 PR；`FIX_STATUS=NOT_IMPLEMENTED`。

### F3：explicit-intent fixture 未同步 town return 的 HP rows

[runner][intent-test] 抽出最新 `m1_switch_finish_services`；
第 60 筆新增 HP rows 重建，fixture 沒有 `uint16`、
`PersistentHpPotionRule`、`parse_farm_payload` 與 runtime 的 `hp_potion_rules`。
將 runner 產生的 `compile.cmd` 原樣執行，MSVC 返回 2，
包含 C2065、C3861 及 C2039，測試尚未進入 assertion。

原 runner 的 `text=True` 另在當前 GBK 解碼環境遇到 compiler output 解碼錯誤，
遮住 compiler 診斷；本輪用 bytes capture 保存原始輸出，未修改 runner。
最小候選同步這一份 fixture 的原函式依賴與診斷解碼，仍維持 SQL／世界替身。
獨立測試 PR；`FIX_STATUS=NOT_IMPLEMENTED`。

### F4：funds standby travel fixture 缺少 G138 依賴

[runner][funds-test] 抽出完整最新 `process_world_map_teleport`，
卻仍使用 G138 前的 runtime 與 transport fixture。
原 `compile.cmd` 返回 2：找不到 `chrif_teleport_ready`、
`chrif_teleport_prepare`、`pa_tp::Json`、`teleport_command` 與 execution epoch 等成員。
即使新協定執行時 disabled，C++ 編譯仍需所有分支的型別及宣告。

最小候選只同步該 fixture 的協定 include、必要欄位與 fail-closed 替身，
固定 disabled 模式驗證既有資金待命行為；不改任何 G138 產品程式。
同樣存在 compiler output 解碼遮蔽，需保留可讀失敗證據。
獨立測試 PR；`FIX_STATUS=NOT_IMPLEMENTED`。

### F5：啟動載入的 rollout 讀取錯誤造成持久隔離（Opus 新增）

`request_load` 在 persistent_agent.cpp L8026–8031 呼叫 `rollout_permitted` 時沒有傳入 `read_result`；
`rollout_permitted`（L1331–1340）在 `persistent_agent_state_load_rollout_policy` 回傳 SQL_ERROR 或 NextRow 錯誤時
回 false，原因 `ROLLOUT_SCHEMA_UNAVAILABLE`，呼叫端接著 `quarantine(stored, …)`；
`quarantine`（L7551 起）呼叫 `persistent_agent_state_mark_quarantined` 寫入 DB。
同一讀取錯誤在指令路徑（L8143、L8218）只拒絕指令，不改 ownership。
基底 `2eae230` 的 L6746–6752 已是同樣寫法，因此不是 60 筆引入；第 58 筆 `a113a33f` 的 READ_ERROR 分流未涵蓋此路徑。
現行 main `4e35fb7e` 同一呼叫位於 L8045，問題仍存在。
隔離只在 mark 寫入成功時持久；短暫 DB 錯誤期間此寫入本身也可能失敗，實際發生率 UNKNOWN。
最小候選：此呼叫傳入 `read_result`，READ_ERROR 時延後載入，不呼叫 quarantine。處置 RETURN_TO_USER。

### R5：G138 V2 的 char／map 設定不一致（Opus 新增）

char.cpp L296–298 與 chrif.cpp L173–174 各自讀取 `PERSISTENT_AGENT_TELEPORT_ATOMIC_V2`。
char 端為 `1` 且角色已有 TP marker 時，`char_pa_teleport_filter_legacy`（L401–406）以 DB 現值覆蓋 legacy 存檔的
zeny、last_point 與 HP；char_mapif.cpp L589 在 `char_pa_teleport_registry_owned` 為真時略過 `char_set_char_offline`。
map 端未設 `1` 時只送 legacy 存檔，記憶體中新增的 Zeny 與位置不寫入 DB。
預設兩端皆關閉時不觸發。啟用 V2 前須確認兩端同時啟用；處置 RETURN_TO_USER。

### R6～R7：行為記錄（Opus 新增）

- R6：第 5 筆 `c187bcb0` 在 pc.cpp `pc_additem` 的堆疊比對加入 identify、refine、attribute、enchantgrade、option，
  影響所有呼叫端；結果是更嚴格的分格，不產生複製。後續合併上游 rAthena 時需保留此差異。
- R7：PA 精煉準備（clif.cpp L22670）與受理（persistent_agent.cpp L8899–8908）未檢查 `equip`；
  成功後未呼叫 `status_calc_pc`。與上游 `clif_parse_refineui_refine` 相同。

另核對無缺陷：Merchant／Kafra 交易順序、`complete_service` 單一 SQL transaction（L2287–2333）、
服務進入冷卻（row lock 與 `service_enter` 歷史索引）、轉職雙重技能點檢查、直接 Zeny 掉落 64 位元預檢與 owner 選擇。

## 本輪測試明細

所有執行均在 `.local/g8l163-review` 的自有 snapshot／output，
沒有啟動 login／char／map、連接 MariaDB 或操作 Production。

| 測試 | 結果 | 層級與限制 |
| --- | --- | --- |
| farm engagement、idle death | PASS | 純 C++ 政策 |
| read-model write、recovery、hunt safety | PASS | 純 C++ 政策；沒有 Web latency |
| M1 supply policy | PASS | 純 C++ 政策 |
| card synthesis --bounded | PASS，61 checks | 真卡池／政策；未跑每池 200 萬次統計 |
| card economy fixture | PASS，26 checks | 小型生成資料與 apply／revert；temp finally cleanup |
| mob drop Zeny | PASS，26 checks | owner／roll／cap 純政策 |
| service approach | PASS | 原函式；世界／movement 替身 |
| service entry | PASS，85 checks | 原函式；無實際地圖 |
| service entry abuse/history | PASS，58 checks | 原 C++／SQLite memory；無 MariaDB latency |
| job change | PASS，124 checks | 原函式／世界 SQL 替身 |
| MerchantNative | PASS | source 22、原 pc／npc 142、SQLite CAS 71 |
| KafraNative | PASS | source 46、identity 原函式 19；save ACK 未實測 |
| RefineNative | BLOCKED_NATIVE_HISTORY | source 9／options 5 後，缺少歷史 git object |
| refine fixture | PASS，99 checks | 原函式／rAthena 替身 |
| autofarm fixture／durable fixture | PASS，41／252 checks | 原函式與真實檔案 I/O；世界離線 |
| PA command contract | PASS | 原契約 parser 與 fixed matrix；MSVC 編譯／執行 exit 0 |
| authority-read | PASS，9 情境 | 原 C++／SQL 與引擎替身 |
| authority-reconnect | PASS | 原 C++／transport 替身 |
| parser-boundary | PASS | 原 parser 與 nlohmann JSON |
| CR3 f1／f6／f8／g141／f5／f10 | PASS | 原函式／checkpoint／CAS／menu 替身 |
| G138 schema／TP v2 | PASS，11／45 checks | 原協定／SQL fault 替身；dbVerified=false |
| restore disposition | PASS，32 checks | 原函式與 persistence 替身 |
| teleport map attach／fixed savepoint | PASS | 來源契約，未測真實 warp／save |
| card partial-output 重現 | BUG_REPRODUCED | 原 executor／pc 本體；F1 的 fixture 條件見上 |
| survival／explicit-intent／funds travel | FAIL | F2／F3／F4；產品完整 build 狀態 UNKNOWN |
| G112 supply baseline | BLOCKED_NATIVE_HISTORY | runner 要求 `git show bfd4c1a` |
| TP final／disabled legacy baseline | NOT_RUN | runner 要求 126e6c7／38bbcb6／dc91bb9 歷史 |
| stock oracle／automatic-storage route | NOT_RUN | 缺少完整 Renewal item_db_usable 快照 |
| combat observation SQL 完整 runner | NOT_RUN | 缺少完整來源與歷史 baseline |
| Native Release／char-map interoperability | NOT_RUN | 無完整 Git clone／build／runtime |
| TEST_PLAYER／Browser／Production health | NOT_RUN | 本次唯讀來源審查 |
| 首頁、API p50/p95、操作延遲、long task／掉幀 | NOT_MEASURED | 沒有 Web 產品操作或部署 |

初次 fixture 直接編譯及缺少 dependency header 的啟動失敗已用正確 runner／固定 header 補正，
原失敗 log 保留；補正後結果分開保存。
Refine／G112 的歷史 object 缺口保留，沒有改 runner 跳過比較來取得假 PASS。
F2～F4 的當前來源失敗則未改測試，沒有把它們改標為環境 PASS。

可重跑的既有命令（Native 完整 clone、VS 及對應 fresh output 就緒後）：

```text
python tools/pa-command-contract/test-authority-read.py --output <fresh-dir>
python tools/pa-command-contract/test-authority-reconnect.py --output <fresh-dir>
python tools/pa-command-contract/test-service-approach.py --output <fresh-dir>
python tools/pa-command-contract/test-service-entry.py --output <fresh-dir>
python tools/pa-command-contract/test-service-entry-abuse.py --output <fresh-dir>
python tools/pa-command-contract/test-job-change.py --output <fresh-dir>
python tools/pa-command-contract/test-pa-autofarm-fixture.py --output <fresh-dir>
python tools/pa-command-contract/test-refine-fixture.py --output <fresh-dir>
python tools/pa-command-contract/test-cr3-direct.py --case f1 --output <fresh-dir>
python tools/pa-command-contract/test-cr3-direct.py --case f10 --output <fresh-dir>
python tools/pa-command-contract/test-cr3-direct.py --case g138_tp_v2 --output <fresh-dir>
python tools/pa-hunt-safety/test-restore-disposition.py --output <fresh-dir>
python tools/pa-hunt-safety/test-survival-routing.py --output <fresh-dir>
python tools/pa-hunt-safety/test-explicit-intent.py --output <fresh-dir>
python tools/pa-hunt-safety/test-funds-standby-travel.py --output <fresh-dir>
```

## 60 筆提交索引

下表序號依本次固定範圍的歷史順序，每筆只屬一組。
完整 SHA 與 primary patch 連結附於各筆；分類為本審查標註。

| # | 提交 | 組 | 分類 | 內容 | 審查註記 |
| --- | --- | --- | --- | --- | --- |
| 1 | [`dd62c0d2`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/dd62c0d274c695e599e0757db55d817b96126e6c) | A | 修正 | 補給 preflight 與恢復規則 | 參見所屬組 |
| 2 | [`05c499e7`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/05c499e7226537a334ba04ac1b667c93b70da4a6) | A | 修正／fixture | 持久化 stop 取消與固定 501 | 參見所屬組 |
| 3 | [`1f4ab892`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/1f4ab892d84785910af8127803b76a6f15756c27) | B | 功能 | 商人原生交易 | 參見所屬組 |
| 4 | [`73774136`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/73774136dd36da800e9e1a39e78f5930f9f38e65) | B | 功能 | 精煉服務橋接 | 參見所屬組 |
| 5 | [`c187bcb0`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/c187bcb083515e5fa8f8d644311cbe3834a1a185) | B | 功能 | 精確卡普拉交易 | 參見所屬組 |
| 6 | [`20f2cb41`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/20f2cb41e92e1ae6c24ff87afeb754e48daf66cd) | B | 讀模型 | 精煉選項 | 參見所屬組 |
| 7 | [`8382039d`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/8382039d762786ede1cbfef4a46297c2042aaf60) | B | 讀模型 | 精煉選項風險 | 參見所屬組 |
| 8 | [`2b2c6c72`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d) | A | 測試 | 重啟還原辨識已取消補給 | 參見所屬組 |
| 9 | [`336b19bd`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/336b19bd0893eb16727f120d0058abc90e194d91) | C | 修正 | 有限次 NPC 接近 | 參見所屬組 |
| 10 | [`a87f4ce3`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/a87f4ce395a62f496b135466c8d61fe754e6865d) | C | 功能 | 先傳送再進服務 | 參見所屬組 |
| 11 | [`821fa657`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/821fa657d14285e62fc765517cf26752d57a7665) | C | 修正 | 服務進入套用有向通行規則 | 參見所屬組 |
| 12 | [`101a46ef`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/101a46efb46c0c09e78d4c2db28742688eabed1e) | F | 觀測／schema | 戰鬥事實出口 | 參見所屬組 |
| 13 | [`8629a246`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/8629a2462aec3effd3a63997d6dd00322975149d) | C | 修正 | 持久化服務進入間隔 | 參見所屬組 |
| 14 | [`818ad174`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/818ad174234c8264499ac3fd1a1cd565fc05da97) | C | 功能／資料 | 獨立共用 Hub | 參見所屬組 |
| 15 | [`468bd139`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/468bd139dc09c4cd64d4f1c8380df4bd233472b6) | C | 功能 | 世界樹固定 KRM 端點 | 參見所屬組 |
| 16 | [`75b28c2c`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/75b28c2cb28faf4e7a7ead618b88ceed82430a61) | C | 編譯修正 | Hub JSON include | 參見所屬組 |
| 17 | [`6daacfed`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/6daacfedd3f3291ed3024d0d303d682ba2808551) | D | fixture | 固定精煉驗收 profile | 參見所屬組 |
| 18 | [`b5377178`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/b5377178fe670aed28391003b033c6e21ff75864) | A | 修正 | 有限交戰與已觀測死亡計數 | 參見所屬組 |
| 19 | [`fef722dd`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/fef722dd9a6b35bfeb9316dccb497fc26a7928c9) | A | 功能／規則 | 逃跑、MVP 迴避與帳號 cap | 參見所屬組 |
| 20 | [`414fbed2`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/414fbed2739416b64fbed36f295587daeadf6fab) | F | 觀測 | 公開聊天 addressed 收據 | 參見所屬組 |
| 21 | [`61a3beb4`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/61a3beb43e3ef2d63d173b3dbbf4965918e0faea) | A | 修正 | 無 lifecycle 擁有者的居民復活 | 參見所屬組 |
| 22 | [`5f29bb91`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/5f29bb910f647570c3a6a30928cd4867a43c8ea6) | A | 觀測 | GOAL_BLOCKED 與停止原因 | 參見所屬組 |
| 23 | [`0414a4c7`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/0414a4c7da43c77d412d390373d542528f168db3) | A | 效能 | 合併讀模型寫入 | 參見所屬組 |
| 24 | [`ae935bc3`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/ae935bc3ba53e74fddbceab46b9b3e61f934f741) | A | 合併 | 前移農怪與居民穩定修正 | 參見所屬組 |
| 25 | [`5b8c789e`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/5b8c789e1192d24ccfa75b1fb390116493210735) | A | 修正 | headless warp 後掛回 map | 參見所屬組 |
| 26 | [`a4992cc3`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/a4992cc352f7da38d01e72f4a09e91d8745f3403) | D | fixture | 精煉 fixture 精確身分 | 參見所屬組 |
| 27 | [`d29ee97c`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/d29ee97cc4dac714c843ec0f9a77dec27851fd8d) | D | fixture | 建立及還原完整 BEFORE | 參見所屬組 |
| 28 | [`b5b619f9`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/b5b619f911b9d05602e923345df050c307f6e745) | D | 測試／觀測 | 有限決策追蹤與 unbound 契約 | 參見所屬組 |
| 29 | [`e35b6f49`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/e35b6f49b6c13e6fbbca982a435f3ea453cde1ef) | D | fixture／持久化 | journal 與單調還原 | 參見所屬組 |
| 30 | [`db1da5f4`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/db1da5f4e25af4d5fe043180cdef377d8c038a01) | D | 工具修正 | UTF-8 build metadata | 參見所屬組 |
| 31 | [`2c111748`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1) | D | 修正 | 還原 flags 型別及 journal 欄位 | 參見所屬組 |
| 32 | [`8a82b87b`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/8a82b87bd60f73da0cee7e14df138ebf23ad2009) | E | 資料／規則 | 卡池分類及掉率 | 參見所屬組 |
| 33 | [`d9b81c5b`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/d9b81c5bd5661d7d12cae11e5d37893c1ce910db) | E | 資料／決策 | 9 張衝突卡池決策 | 參見所屬組 |
| 34 | [`604d56f4`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/604d56f4176bdfc8abfd3637d35562996f5e809b) | E | 功能 | 三池卡片合成 | 參見所屬組 |
| 35 | [`10572b3f`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/10572b3f01db90cbffe35b14f024608a684bab9f) | C | 產生器整合 | 世界樹端點表 | 參見所屬組 |
| 36 | [`745504b9`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/745504b9f0c0981299fdd31339cb24a3f53b8cb5) | E | 功能 | Native 轉職及 Hub entry | 參見所屬組 |
| 37 | [`04ae1c14`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/04ae1c14fbb86b6e0bd3371100bab0bb07e61796) | E | 規則／功能 | 轉職門檻及普通池批次 | F1 引入 |
| 38 | [`b7e990ed`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/b7e990edffe3b7c19d2985cb7e331fb740f27d15) | E | 編譯修正 | UTF-8 literal | 參見所屬組 |
| 39 | [`57a505e5`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/57a505e5df6ea8ad85b2fc92c14cb066fd3533e9) | E | 功能 | 批次升池及合成收據 | F1 保留 |
| 40 | [`0695955e`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/0695955e2f1f532ab45dbf4f153fdebea13e436f) | E | 規則修正 | 已用完技能點才轉職 | 參見所屬組 |
| 41 | [`3d15d0d2`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/3d15d0d29547399b9fca3c81635eb99ee634f05b) | D | 測試 | 補離線 harness 覆蓋 | 參見所屬組 |
| 42 | [`4e636565`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/4e636565c4d360c5114589668f1035eae22aaf84) | D | 測試 | 固定已接受卡片 comparator | 參見所屬組 |
| 43 | [`bfd4c1a1`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/bfd4c1a161617e0f55f099e354928cd945bfd74a) | C | schema／效能 | 服務歷史 action 索引 | 參見所屬組 |
| 44 | [`730ce45a`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/730ce45a06b8d49eb693ca239e00ccd2592a0d76) | A | 修正 | 補給走世界樹 | 參見所屬組 |
| 45 | [`8882f48e`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/8882f48e92141c7393eb26e947400460d80d0e5f) | A | 修正 | 每技能槽距離服從 Native | 參見所屬組 |
| 46 | [`8424f49b`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/8424f49be94b4a2dbf6e47608648f6689564a5e5) | A | 規則／修正 | 固定存檔點及復活地 | 參見所屬組 |
| 47 | [`244e2297`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/244e22974690e55cdc531dd5cecb79b56abe8461) | A | 修正 | 農怪死亡走世界樹 maintenance | 參見所屬組 |
| 48 | [`3113c604`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/3113c6046d755a5935368ea94542ab1e7f5c8c10) | F | 功能／經濟 | 怪物直接給 Zeny | 參見所屬組 |
| 49 | [`e8345c4b`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/e8345c4bb2c8347f4feb6b88bc86331943622e0a) | D | 工具修正 | 驗證暫存根後才清理 | 參見所屬組 |
| 50 | [`c17e0af9`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/c17e0af97d5818b06ebc8dfc63c14da68aab7fba) | A | 功能 | 每角色 hunt safety | 參見所屬組 |
| 51 | [`1e40b4d4`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/1e40b4d4a92576d6e5b77504a124c2645f669341) | A | 修正 | HP 庫存與採購目標分開 | 參見所屬組 |
| 52 | [`813a2ca6`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/813a2ca6dc7447b0b3423bc927f0c1f326f89c78) | A | 修正 | 排除 SP 及非支援 HP 庫存 | 參見所屬組 |
| 53 | [`f1c82152`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/f1c821522cf077cee7e0127b3b2c86a1b94f3e5e) | A | 修正 | 恢復設定與 explicit farm intent | 歷史修正；測試參見 A 組 |
| 54 | [`dc686f38`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/dc686f38f4b4b323d65572e6035f49f1a9989e4b) | A | 持久化修正 | farm restore disposition | 歷史修正；測試參見 A 組 |
| 55 | [`dc91bb9d`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/dc91bb9d30e5dd51eeaeee0e1667c46eea24f69b) | A | 修正 | 資金待命接受新 travel | 歷史修正；測試參見 A 組 |
| 56 | [`6e829899`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/6e829899ee9c7af020f72341aa9ac657cb1e9d88) | G | preview／持久化 | G138 傳送保存與舊路保留 | F4；G 組風險 |
| 57 | [`f6825b85`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/f6825b85ae3b93bfd702fb3955703e6a74ce4a8b) | A | 修正 | 4 項 recovery ownership | 參見所屬組 |
| 58 | [`a113a33f`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/a113a33fd11da12b5de1345a78fdb1cc19ca23c5) | G | 修正 | 5 項 authority／parser | 參見所屬組 |
| 59 | [`b5fb1dfa`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/b5fb1dfa1c9860f3b235c5c7fe8dbd16ce344b24) | G | 編譯修正 | READ_ERROR 避免 Windows 巨集 | 參見所屬組 |
| 60 | [`e783ec59`](https://github.com/amadiz1988-boop/ghost-island-rathena/commit/e783ec59ec552f70e7fe1f99b7734810302aec56) | A | 修正 | town return 保留設定 HP | F2、F3；HP 主題參見 A 組 |

## Git、日誌與 PR 發布

Native 指定 clone 目標：
`C:/Users/Administrator/.codex/worktrees/g8l163-rathena-review/ghost-island-rathena`。
clone 前容量 preflight PASS，計畫額外 256 MiB，保留 100 GiB reserve。
實際 clone 失敗；該目標沒有可用的 Native Git clone，未建立任何 Native 修正分支。

已執行正常 HTTPS clone 的確切阻擋：

```text
fatal: Unable to persist credentials with the 'wincredman' credential store.
fatal: could not read Username for 'https://github.com': terminal prompts disabled
```

Web 分支讀取正常；精確單檔 `git add` 在 index lock 階段被拒絕：

```text
fatal: Unable to create '.../terminal-arpg/.git/worktrees/terminal-arpg/index.lock': Permission denied
```

`gh` 未出現在 PATH、常見安裝位置或 GitHub CLI 安裝項。
沒有透過 connector API 代替使用者指定的 normal push／gh PR 路徑，也沒有建立第二套 Git metadata 繞過限制。

| 項目 | 狀態 |
| --- | --- |
| 任務 | G8L-163，Linear 讀取狀態 In Progress |
| 修改的產品／部署分支 | 無 |
| 文件分支 | docs/G8L-163-rathena-60-commit-review |
| 文件提交 SHA | Codex 執行當時未產生；其後由中控提交為 `11df88a6` |
| normal push | Codex 執行當時 NOT_RUN；`11df88a6` 已在 origin 文件分支 |
| docs PR | 其後建立為 terminal-arpg PR #32；Opus 複核以新提交接續同一分支 |
| F1～F4 各自小 PR | 未建立；每項須單獨 Native branch／PR |
| control-log 提交／推送 | BLOCKED；共用 Git 寫入限制，未切換其他分支 |
| Linear 同文留言 | NOT_RUN；control-log 尚未成功推送 |
| 全專案進行中分支數 | 未確認；本輪只使用現有文件分支，新增分支 0 |
| 未推送項目 | 此報告；日誌／PR body 草稿與本機證據留在 ignored .local |
| 部署／Production 寫入／restart | 全部未執行 |
| force push／刪 branch／觸碰 G8L-166 | 全部未執行 |

完成交付所需的最小接續為解除 Git／gh 環境阻擋後：
保留目前報告，單檔 commit／normal push，使用 `gh` 開文件 PR；
由同一任務對應的日誌分支獨立提交當時紀錄並同步 Linear。
Native clone 使用最新 canonical main，各 finding 各開自己的小分支與 PR，
只跑受該修正直接影響的測試。
此接續沒有包含正式部署、合併或刪分支。

本機證據位於 `.local/g8l163-review`：
`commit-diffs.json`、`compare.json`、`native-files.json`、`snapshot-verification.json`、
`tests/*/result.json`、編譯及測試 log、`reproduce-card-partial.py`。
這些是本機證據，尚未成為遠端 durable Git checkpoint；不夾帶 binaries、licensed assets 或 credentials 進文件 PR。

[linear]: https://linear.app/g8land/issue/G8L-163
[compare]: https://github.com/amadiz1988-boop/ghost-island-rathena/compare/2eae230904970c7368e1d1f8752bf4b1033cb2cd...e783ec59ec552f70e7fe1f99b7734810302aec56
[pr1]: https://github.com/amadiz1988-boop/ghost-island-rathena/pull/1
[merge]: https://github.com/amadiz1988-boop/ghost-island-rathena/commit/4e35fb7e0eaa052b1784e2ffb0a90a9ce6af9cd9
[main-delta]: https://github.com/amadiz1988-boop/ghost-island-rathena/compare/e783ec59ec552f70e7fe1f99b7734810302aec56...4e35fb7e0eaa052b1784e2ffb0a90a9ce6af9cd9
[service-complete]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/persistent_agent_state.cpp#L2287-L2333
[service-history]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/persistent_agent_state.cpp#L1881-L1940
[registry]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/persistent_agent_service_hub_registry.generated.hpp
[pools]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/conf/card_synthesis_pools.json
[teleport]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/persistent_agent.cpp#L10772-L10857
[card-exec]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/persistent_agent.cpp#L5560-L5611
[pc-add]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/src/map/pc.cpp#L6046-L6066
[batch-intro]: https://github.com/amadiz1988-boop/ghost-island-rathena/commit/04ae1c14fbb86b6e0bd3371100bab0bb07e61796
[survival-test]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/tools/pa-hunt-safety/test-survival-routing.py#L9-L20
[intent-test]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/tools/pa-hunt-safety/test-explicit-intent.py
[funds-test]: https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e783ec59ec552f70e7fe1f99b7734810302aec56/tools/pa-hunt-safety/test-funds-standby-travel.py
