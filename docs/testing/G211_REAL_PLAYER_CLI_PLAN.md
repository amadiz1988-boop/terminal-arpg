# G8L-211 CLI 第二階段：實作前阻擋與接續計畫

STATUS = BLOCKED / IMPLEMENTATION_NOT_STARTED

本文件是前置調查與接續計畫，不是工具交付、可執行接口或部署批准。
使用者已授權真人角色的玩家指令、GM、DB 管理；不再沿用「真人只能看」的舊裁定。
本包仍不得實際操作真人角色、部署、啟動 rAthena 或修改 Native。

## 1. 已核對的基準

- Web：`924c50949`（PR #328 合併後的 `origin/main`）。
- Native：本機 `origin/main` 與唯讀研究 worktree 均為 `2eea43d9e241ffeaad668a9af609e073590c8fcc`；不是正式機部署版本的證明。
- 授權來源：派工原文與中控 `g211-roadmap/DECISIONS.md:1090-1096`，追加授權包含 GM／DB。
- 停工依據：`STRICT-CODEX.md:16,29`、`CONNECTION-RULES.md:44-46`；不能用另一真相來源、厚轉接站或先能動的捷徑補缺口。

## 2. 原廠對照（先查來源，沒有自創候選方案）

### rAthena

原始碼研究版本：`d4b8e7b8f16061cc2496d377ac8f777ce72a4f39`。

- [`src/map/atcommand.cpp:11985-12023`](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/src/map/atcommand.cpp#L11985-L12023)：`@` 用發令者自己，`#` 另找指定角色；發令者與操作對象分離。
- [同檔:12085-12106](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/src/map/atcommand.cpp#L12085-L12106)：權限由發令者的 `at_groups`／`char_groups` 決定；handler 在 server 執行，成功呼叫 `log_atcommand`。
- [同檔:3749-3775](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/src/map/atcommand.cpp#L3749-L3775)：kick 由 Native 找目標及檢查 GM 權限，不由客戶端刪掉角色投影冒充執行。

### RO 客戶端通訊／roBrowser

roBrowserLegacy（`MrAntares/roBrowserLegacy`）研究版本：`d0449c2a36eff0210555fa5d086f625c5fd1e006`；已核對本機 remote 與 GitHub raw 原始碼，不將此 fork 的 SHA 掛到 vthibault 上游。

- [`src/Engine/MapEngine.js:976-990`](https://github.com/MrAntares/roBrowserLegacy/blob/d0449c2a36eff0210555fa5d086f625c5fd1e006/src/Engine/MapEngine.js#L976-L990)：聊天（包含 server 判定的 GM 文字）透過共用 `Network.sendPacket` 送出。
- [`src/Controls/ProcessCommand.js:739-747`](https://github.com/MrAntares/roBrowserLegacy/blob/d0449c2a36eff0210555fa5d086f625c5fd1e006/src/Controls/ProcessCommand.js#L739-L747)：`/kill` 送 `CZ.DISCONNECT_CHARACTER`，不是客戶端自行裁定角色消失。
- 本次沒有另行檢查授權的官方客戶端二進位；上述是可檢視的 RO 封包消費端來源，不冒稱已驗官方客戶端。

### 本專案怎麼照做、差異在哪

照原廠的「管理員身分與目標分離、Native 判權限及執行、既有推送回結果」。
本專案是 Native 代管角色加 Web HTTP／SSE，沒有供 CLI 使用的管理員 RO 連線。
所以重用現有本機管理 token、support session、玩家 API、command table 與 Native 推送，不另接 RO socket，也不建第二套結果通道。

不可直接套用的是既有 **test fixture** adapter：它在 Web 與 Native 都明確只收測試角色，並不是原廠一般管理員 `#command` 的等價遠端入口。
這是需要補齊的 Native 整合，不是自創遊戲規則或在 Web 實作 GM 的理由。原廠已有答案，故不另提自創世界執行器，也不需要向 PE 尋找替代執行模型。

## 3. 既有能力與第一個斷點

| 項目 | 原始碼證據 | 結論 |
| --- | --- | --- |
| 本機管理憑證 | `ops/ro-stack/dashboard.mjs:5182-5189`、`web-auth-throttle.mjs:65-79` | 沿用 `RO_LOCAL_ADMIN_TOKEN`／actor；token 由既有安全環境提供，不讀正式 conf、不印值 |
| 直連判斷 | `ops/ro-stack/dashboard-query-monitor.mjs:33-39` | socket loopback 且無代理 header；不能只看來源 IP |
| 現有 fixture 身分 | `ops/ro-stack/cr-supply-config-test.mjs:26-35` | 同時接受本機 token 與 Admin edge；**不能不加本機限制就整包拿來當新管理通道** |
| 任意角色免玩家密碼 | `ops/ro-stack/dashboard.mjs:9942-9982` | support session 已查角色所屬帳號並綁定 cookie，可重用，不另造登入 |
| support 不是全功能 | `ops/ro-stack/support-session.mjs:66-102` | PLAYER_ACTIONS 白名單不含全部玩家寫入；`/api/world-map-teleport`、一般 config 等仍拒絕 |
| 現有 CLI | `ops/ro-stack/tests/player-tooling/lib/game-client.mjs:66-98,167-173` | 帳密 testOnly 登入且只包 start／stop／tree，不能改名宣稱任意角色全功能 |
| Web GM gate | `ops/ro-stack/test-fixture-command.mjs:137-163` | 每次確認 `is_test=1`，非測試角色拒絕 |
| Native GM gate | Native `src/map/persistent_agent_state.cpp:895-940`、`persistent_agent_part_test_fixtures.inc:172-239` | 有效 admin session 仍須測試旗標、保護目標／ledger 檢查與指令範圍；只改 Web 不會開通 |
| audit | `ops/ro-stack/dashboard.mjs:5124-5159`、`dashboard/admin-rescue.mjs:26-51` | 已有 actor／角色／command／結果；需補本案參數與 pushed terminal 關聯，不把 HTTP PASS 當 Native 成功 |
| 角色備份 | `ops/ro-stack/dashboard/admin-rescue.mjs:63-95` | 五張表選列與 config 的 fsync 備份；不是完整角色備份還原實作 |
| 既有還原 | `ops/ro-stack/restore-tables.ps1:25-40,57-74` | 整表 dump 還原，要求 writers stopped；不能用來覆寫單一角色而不影響其他角色 |

FIRST_BROKEN_TRANSITION = 已驗證管理身分 → 非測試角色的 Native GM 執行。

FACT：現有 Native adapter 拒絕；使用者授權不會自動改變程式的 admission。
INFERENCE：若繼續只在 Web 放寬、直接改遊戲 DB 或偽造終態，會偏離原廠與 211。

## 4. gone 的既有真實觸發點與 Native 前置需求

- Native `src/map/persistent_agent_notify.hpp:1361-1409`：退休流程先送收尾欄位再 `gone(FORGET)`；provider 不可提供駐留快照時送 `gone(NOT_RESIDENT)`。都帶原有 epoch／seq。
- Native `src/map/persistent_agent_part_test_fixtures.inc:241-269`：`fixture_unload`／self-kick 走原有 release lifecycle；仍受測試身分規則。
- Native `src/map/persistent_agent_authority_read.inc:369-385`：確認卸載完成後 `notify_retire` 並移除 runtime。
- `release_agent` 是釋出 ownership，不得拿它替代「可控 gone」；重啟 map 也不是指定角色觸發。

**Native 接續包（本包不改）：**

1. 依原廠 actor／target 分離，將已認證的本機管理權限接到現有管理 command dispatch；保留普通 fixture 的原有安全語意，不單純刪掉 is_test 判斷。
2. 一般 GM 仍由原生 atcommand 判權限、執行、回傳實際結果；覆蓋真人目標，不用玩家密碼，不只沿用測試指令白名單。
3. 指定角色卸載／恢復需走現有 save／release／load lifecycle；完成由既有 Native push 回報，不能 Web 人工發 gone。具體命令名稱與 capability 待 Native 包以真實 command table 定義；本文件沒有捏造可呼叫接口。
4. 固定 commandId 的冪等與衝突語意、重啟後在途指令如何結案，由 Native 合約說清楚；未定前不假設 GM 是冪等的。
5. 備份／直接修改／還原前必須有可證明的 writer 停止或權威協調，並保持帳號共享資料（例如 storage）的正確範圍；不得用 DB 改值取代玩家操作驗收。

### 相位 × 入口 × 重啟驗收矩陣（接續需求，未執行）

| 相位 | 玩家 API | 管理 GM | gone／恢復 | 重啟中／重啟後 |
| --- | --- | --- | --- | --- |
| resident | 原 API + Native 結果 | Native actor 權限 + 寫前備份 | save 完成、退休推 gone；恢復推 full | 在途指令不綁 CLI process，不自動重送 |
| not resident | 不冒充成功 | 原生明確拒絕或既定載入流程 | 已不駐留需有明確結果；不重複卸載 | 不用 DB read model 偽造 live |
| releasing／loading | Native 衝突原因 | 不重複執行 GM | 以 commandId 結案，不輪詢 | durable intent／command 只執行一次 |
| 權限過期／audit 或備份失敗 | 明確拒絕本次管理操作 | 0 遊戲變更 | 0 偽造 frame | 不借新 session 重送舊指令 |

## 5. Web 接續包（本 PR 未實作，不代表全部受 Native 阻擋）

Native 硬阻擋的是非測試角色的完整 GM 與指定角色 gone，不是既有觀察或所有玩家指令。
本機 session、部分玩家 API 接線、audit 與備份工具可獨立施工；本次停在完整能力的第一個斷點，這些項目仍未交付，不能說成技術上全都做不到。
派工允許 gone 的 Web 接口先做再列 Native 需求；本 PR 也尚未交付這個接口。

- 在既有 support-session 建立／驗證路徑接入 local operator；保持一般 support UI 權限不變。**每次使用**都須直連 loopback、本機 Host 與有效既有管理 token，拒絕 edge／代理／遠端、無 token 與僅有 cookie 的請求。
- 玩家 intent 仍送原玩家 API；使用既有 AST／headless client 與真正 command bus，Native push 為唯一 live／終態真相，不新增玩家功能路由、輪詢或第二套結果管線。
- CLI 不只固定三個 action；接上既有玩家指令登記與 Native 管理 transport，不用 raw SQL 代替玩家功能。
- audit 重用既有 ops 形狀，記時間、actor、工作、charId、操作與已去敏參數、commandId、admission／UNCERTAIN／Native terminal；CLI 可查。audit／備份失敗必須阻止寫入。
- 角色相關列須有明確 schema 與完整 scope 的備份及還原；重用成熟 MariaDB dump／client 與現有 hash／私有憑證／fsync 慣例，不把五表快照或整表 restore 宣稱角色還原完成。
- 新測試先 FAIL 並提交，再實作 PASS、關鍵變異 0 存活；notify manifest 與精確清單同位置同順序。新 dashboard import 登記 runtime policy、產生 handler pin；改靜態入口時重產 asset versions。新流程據實登記，不加 guard 例外。
- 先針對 is_test 做可重現的備份→變更→還原逐列／欄位一致性、鄰角未變、audit 及真實 gone→full；離線替身不算實機通過。

## 6. 本次驗證範圍與 N=1000

本次只新增本文件，沒有新增管理通道、CLI 功能、server import、路由、SQL、timer、Native frame 或測試。

| 派工項目 | 交付狀態 |
| --- | --- |
| 本機免玩家密碼管理通道／外部與無憑證拒絕 | NOT_IMPLEMENTED；既有元件可重用，無新通道安全證明 |
| 全玩家指令／真人 GM／DB | NOT_IMPLEMENTED；GM 有 Native 硬阻擋，其餘未施工 |
| audit 查詢／角色級備份還原 | NOT_IMPLEMENTED；未做 is_test 往返一致性測試 |
| 可控 gone 的 Web 接口 | NOT_IMPLEMENTED；Native 需求已列，但接口未交付 |
| 新測試與各登記／pin | N/A；未新增測試或 runtime 程式，不改既有清單或 pin |
| 不實際操作真人角色 | 遵守；沒有存取任何正式 DB 或呼叫 runtime |

既有邊界測試可證明既有元件的拒絕規則，不能證明尚未實作的新通道對外不可達。
未做 TDD／變異、備份還原、真人操作、runtime、完整 localci；沒有把「未做」算成 PASS。

本次文件差異的 runtime 增量為 0：N=1000 時額外 SQL／秒、frame／秒、連線、buffer 均為 0（靜態差異分析，非負載量測）。
未來工具負擔須在實作後量測；預期 status／watch 熱路徑 0 SQL、沒觀看者 0 推送。不能沿用此文件的零增量數字替未來實作背書。

## 7. 接續順序與停工選項

推薦拆包：A. Web 本機 session、玩家 API 接線與 audit；B. Native 管理權威／指定角色 lifecycle；C. 角色級備份還原與完整 CLI 整合。A 與 B 可獨立排程，不需等 B 才做 A；完整真人 GM／gone 驗收必須等 B。C 的離線備份還原元件可先做，但本次未做。各行為 PR 控制在 2,000 行內，產生檔另計；中控部署後先以 is_test 實機驗收。

不採用的替代：Web 先刪 gate 然後送舊 fixture（Native 必拒）；直接 SQL 改遊戲值或偽造 gone（錯誤真相）；把功能縮回 is_test-only 後宣稱完成（違反本案授權與範圍）。

這是工程前置阻擋，不需要重新詢問使用者是否授權真人 GM／DB。中控下一步是排 Native 前置包，不是部署本文件或合併半套擴權。
