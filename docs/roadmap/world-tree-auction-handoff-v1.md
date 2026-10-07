# 世界樹拍賣場 V1：交棒文件

狀態：ACTIVE。Tracking：[G8L-112](https://linear.app/g8land/issue/G8L-112)。產品決策：`world-tree-auction-mail-v1.md`；Native 契約：`world-tree-auction-native-contract-v1.md`。
授權範圍：Native source 與隔離測試。Production 部署、正式 SQL 套用、權限擴張皆未授權。

## 1. 目前完成到哪裡

| 層 | 位置 | Checkpoint | 驗證 |
| --- | --- | --- | --- |
| 規則核心 | `src/map/g8l_auction_core.hpp` | Native `8c1f354` | `Test-G8lAuctionCore.ps1`：121 checks |
| SQL 語句與 7 張資料表 | `src/map/g8l_auction_sql.hpp`、`sql-files/upgrades/upgrade_20261008_g8l_auction.sql` | 同上 | SQLite 87 checks／35 statements |
| 資料庫層（意圖、托管、讀回、對帳） | `src/map/g8l_auction_state.{hpp,cpp}` | 同上 | `Test-G8lAuctionStateCompile.ps1`（map-server 旗標單檔編譯） |
| UI 隔離預覽 | `ops/ro-stack/dashboard/poc/auction-v1/` | Web `263b1b2b` 之後 | `RESULTS.md`（手機 390×844、網頁 1280×720 實測） |

Native worktree：`C:/Users/Administrator/.codex/worktrees/g8l-auction-native`，branch `codex/g8l-auction-native-v1`，base `18e7572`，local only。

測試指令（Native worktree 根目錄）：

```powershell
powershell -File tools/pa-command-contract/Test-G8lAuctionCore.ps1          # 核心 + SQLite
powershell -File tools/pa-command-contract/Test-G8lAuctionStateCompile.ps1  # 資料庫層編譯
```

## 2. 不可違反的規則

1. 線上角色的背包與 Zeny 只能由 Native 在 session 上改；不得直接寫 `inventory`、`char` 資料表（autosave 會覆蓋，造成複製或遺失）。
2. 每個碰 session 的動作順序固定：`list_begin` 類函式成功 → session 變更並逐格驗證 → `chrif_save` → 每 tick `readback` 直到等於 after 快照 → `list_confirm` 類函式。任一步失敗走 `mark_uncertain` 並隔離角色，不自動重試。
3. 角色有未完成意圖時，先 `reconcile_char`，結果為 `clean` 或 `settled` 才接受新指令；`uncertain` 保持隔離。
4. 托管內部狀態轉移只用 `g8l_auction_sql.hpp` 的條件更新，影響列數不為 1 視為競爭失敗。
5. UI 不決定價格、合法性、容量；只顯示 Native 收據與讀回。
6. Native 原始碼只用 ASCII（MSVC 以系統字碼頁讀檔，中文註解會讓 `/WX` 失敗）。
7. 單一 runtime：不得另起 login／char／map。Git 逐檔 add，不得 `git add .`／`-A`／reset／clean。

## 3. 剩餘工作（依序）

### T1 寄售上架 PA 接線 `service_auction_list`（高風險，第一個範本）

照 Kafra 存入（`service_storage_deposit`）的結構接線，觸點：

| 觸點 | 位置（`src/map/persistent_agent.cpp`，base 18e7572） | 內容 |
| --- | --- | --- |
| 指令契約 | `conf/persistent_agent_commands.json` 約 641 行的 storage 條目 | 新增 action；欄位 accountId、charId、itemId、quantity、inventoryIndex、inventoryGeneration、itemIdentity、unitPrice、expectedFee |
| 受理解析 | `parse_service_payload` 約 1784 行 | 解析與範圍檢查；目標地圖必須是 `g8l_hub` |
| 端點 | `persistent_agent_service_hub.hpp` | 決定無 NPC 互動的端點做法（建議新增隱藏端點 kind `AUCTION`，沿用 service_enter／安全狀態檢查，不接近、不點擊） |
| 執行 | storage 區塊約 5562 行 | 精確身分比對（`storage_item_identity`）→ `listing_rejection`（item_data 交易限制旗標）→ `quote_listing` → `g8l_auction_state::list_begin` → `pc_delitem` + `pc_payzeny` → 逐格驗證 → `chrif_save` → 進入等待存檔 phase |
| 每 tick | 約 12923 行 storage 等待段 | 生命週期失效 → `reconcile_char` + quarantine；`readback` 等於 after → `list_confirm`；逾時 → `mark_uncertain` + quarantine |
| 收據 | 約 5050 行 `service_entry_receipt` 一帶 | commandId、listingId、itemIdentity、quantity、fee、zeny before/after、outcome |
| 重啟恢復 | PA resident 恢復路徑 | 角色恢復時先 `reconcile_char` |
| 測試 | `tools/pa-command-contract/contract-test-matrix.json`、新 source harness | 契約矩陣、連點 1／5／10、各步驟間中斷後 `reconcile_char` 結果 |

驗收：契約矩陣與 harness PASS；map-server Release 全量建置 0 錯誤；每個中斷點的對帳結果符合契約第 6 節表格。

### T2 其餘四個邊界動作（照 T1 範本）

`service_auction_buy`（RESERVED → 扣款 → 存檔讀回 → SOLD + 買家物品信 + 賣家 Zeny 信，同一交易）、`service_auction_order_create`（押金）、
`service_auction_order_fill`（`order_reserve_fill` + `fill_insert_pending` → 扣物品 → 讀回 → `order_commit_fill` + 郵件）、
`service_mail_claim`（`claim_admission` → `attachment_claim_begin` → `pc_additem`／`pc_getzeny` → 讀回 → confirm／revert）。
每個動作需在 `g8l_auction_state` 補對應 begin／confirm／void 與 `reconcile_char` 的 operation 分支，並在 SQLite 測試補流程。

### T3 不碰 session 的動作

下架、取消收購、到期掃描計時器（每筆一個交易：狀態轉移 + 退回郵件 + 流水）、Admin 發獎勵（request id、操作者）、守恆稽核與 `duplicate_unique_ids` 告警。

### T4 Dashboard

唯讀投影 API（市場、收購、我的寄售／收購、郵件、背包容量）、指令送出與收據解析（對齊 `ops/ro-stack/dashboard/merchant-contract.mjs`）、
預覽 UI 改接真資料、追蹤表（Web 端資料表，每角色市場 10、收購 10，伺服器檢查上限）、玩家文字信 API（只收收件角色、標題、內文）、
主選單郵件分頁（排行榜之後、系統之前；手機「更多」紅點／驚嘆號）。

### T5 素材與資料

七大罪影片、BGM、manifest 依 UI asset manifest 流程登記 hash；卡片效果自授權客戶端道具說明產生；洞數取 item_db `Slots`。

## 4. 建議分工

| 工作 | 風險 | 建議 |
| --- | --- | --- |
| T1、T2 | 高：session、存檔時序、複製與遺失 | 能力最強的模型，高推理；每個動作完成後跑全部測試再進下一個 |
| T3 | 中：純資料庫交易 | 一般模型即可，照 SQL header 與 SQLite 測試擴充 |
| T4、T5 | 低：接線、投影、素材登記 | 一般模型即可；Browser 最終驗收以 TEST_PLAYER 完成 |

Production 部署須另行授權，依 GitHub First Production 流程。

