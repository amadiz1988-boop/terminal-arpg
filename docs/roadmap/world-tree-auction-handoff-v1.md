# 世界樹拍賣場 V1：交棒文件

狀態：ACTIVE。Tracking：[G8L-112](https://linear.app/g8land/issue/G8L-112)。產品決策：`world-tree-auction-mail-v1.md`；Native 契約：`world-tree-auction-native-contract-v1.md`。
授權範圍：Native source 與隔離測試。Production 部署、正式 SQL 套用、權限擴張皆未授權。

2026-10-08 T3 checkpoint：Native `4d25377`，下架、取消、到期計時器、Admin 郵件持久化函式、信箱清理及稽核函式已完成來源與隔離測試。SQLite 497、core 121、SQL 146、PA PS 756／C++ 144、source 176 PASS；Release 成功。
歷史結果及限制見 [T3 狀態](world-tree-auction-t3-status.md)。續作 Native `505ff6a` 已補持久化物品凍結及既有計時器稽核，SQLite 549、source 187 PASS，Release 成功。原報告的 audit RETURN_TO_USER 已由本批 FIX_MINIMAL 取代。
T4/T5 已接入 Dashboard 來源及共用 UI live 分支，18 個 Node tests、桌機／手機 32 controls PASS（fixture HTTP）。consumer 及部署限制見 [Web 接線狀態](world-tree-auction-web-integration-status.md)。[上一批續作狀態](world-tree-auction-continuation-status.md) 保留歷史。
2026-10-08 PC 已採納 [最小接線提案](world-tree-auction-wiring-proposal-v1.md) 的 A/B。Native `638e5f8` 已完成文字信 durable cleanup，Web 保存同 requestId 並區分寄達／清理待完成；571 Native SQLite、21 Node、36 isolated Browser controls PASS。A 的 Native 端點、投影、查詢及登記設定完成，共用 Web entry 受 HUNT lifecycle 基線交集阻擋，尚未接通。精確差異與下一步見 [本批狀態](world-tree-auction-entry-prune-status.md)。C Admin grant 與 D 任意地圖 claim 未授權，原五交易及 Hub gate 保留。Production 未動，Product Done = NO。

## 1. 目前完成到哪裡

會碰角色背包與 Zeny 的五個動作（高風險部分）已全部完成，剩下的工作不會改動角色 session。

| 層 | 位置 | Checkpoint | 驗證 |
| --- | --- | --- | --- |
| 規則核心 | `src/map/g8l_auction_core.hpp` | Native `d5defcb` | `Test-G8lAuctionCore.ps1`：core 121、SQL 142（42 條語句，含 MariaDB SET 順序檢查） |
| 資料庫層 | `src/map/g8l_auction_state.{hpp,cpp}`、`g8l_auction_sql.hpp` | 同上 | `Test-G8lAuctionReconcile.ps1`：真正的資料庫層程式跑在 SQLite，269 checks |
| PA 五個邊界動作 | `src/map/persistent_agent.cpp`（`process_auction_service`、`tick_auction`、`restore_auction`） | 同上 | `auction-source-harness.mjs` 162、契約 728（PS）＋138（C++）、Release map-server 與 generator 建置 0 錯誤 |
| UI 隔離預覽 | `ops/ro-stack/dashboard/poc/auction-v1/` | Web `263b1b2b` | `RESULTS.md`（手機 390×844、網頁 1280×720） |

Native worktree：`C:/Users/Administrator/.codex/worktrees/g8l-auction-native`，branch `codex/g8l-auction-native-v1`，base `18e7572`，local only。

測試指令（Native worktree 根目錄，依本批差異選直接相關測試，沿用仍適用的完整契約基線）：

```powershell
powershell -File tools/pa-command-contract/Test-G8lAuctionCore.ps1        # 核心 + SQL
powershell -File tools/pa-command-contract/Test-G8lAuctionReconcile.ps1   # 中斷點對帳與守恆
powershell -File tools/pa-command-contract/Test-PaCommandContract.ps1     # 指令契約
powershell -File tools/pa-command-contract/build-and-test-pa-contract.ps1 # C++ 契約
node tools/pa-command-contract/auction-source-harness.mjs                 # 步驟順序
node tools/pa-command-contract/refine-source-harness.mjs                  # 既有交易函式不得變動
```

Release 建置：`MSBuild rAthena.sln /p:Configuration=Release /p:Platform=x64 /m`，map-server 與 map-server-generator 都要 0 錯誤。

## 2. 不可違反的規則

1. 線上角色的背包與 Zeny 只能由 Native 在 session 上改；不得直接寫 `inventory`、`char` 資料表。
2. 會碰 session 的動作只有已完成的五個；新增或修改它們需要高推理模型，不屬於交棒範圍。
3. 托管、郵件、流水的狀態轉移只用 `g8l_auction_sql.hpp` 的條件更新，影響列數不為 1 視為競爭失敗；狀態轉移、郵件、流水放在同一個 SQL 交易。
4. UPDATE 的 SET 子句不得讀取同一句前面已賦值的欄位（MariaDB 由左到右使用新值）；SQL 測試會自動擋下。
5. UI 不決定價格、合法性、容量；只顯示 Native 收據與讀回。expected 欄位只是比對值。
6. Native 原始碼只用 ASCII。系統郵件文字用範本代碼（第 4 節），中文由 Web 呈現。
7. 單一 runtime：不得另起 login／char／map。Git 逐檔 add，不得 `git add .`／`-A`／reset／clean。
8. 不得修改 `process_service`、`execute_service` 等既有交易函式（`refine-source-harness.mjs` 會比對）。

## 3. 剩餘工作（交給 ASTRA）

### T3 不碰 session 的 Native 動作（已實作來源函式；整合限制見 T3 狀態）

已在 `g8l_auction_state.cpp` 實作下列函式，並於 `test-g8l-auction-reconcile.cpp` 加入情境與守恆檢查。T4 沿用現有介面，避免重寫。

| 函式 | 內容 |
| --- | --- |
| `cancel_listing(cmd, listing_id, version, seller_char, now)` | `listing_cancel` → 賣家物品退回信（範本 `@auction.listing_returned`，附件取 listing 的 item_json）→ 流水 ESCROW→MAIL |
| `cancel_order(cmd, order_id, buyer_char, now)` | `order_close`（狀態 CANCELLED，需 quantity_reserved=0）→ 剩餘押金退回信 `@auction.order_refund` → 流水 |
| `expire_sweep(now, limit)` | 逐筆處理到期的 ACTIVE 寄售與收購，每筆一個交易，內容同上（範本 `@auction.listing_expired`、`@auction.order_expired`）；RESERVED 與有預留量的收購單跳過 |
| `admin_mail_send(request_id, operator, dest_char, title, body, attachment)` | source_ref `ADMIN:<request_id>` 防重送；流水 from_kind `ADMIN` 記錄操作者 |
| `prune_mailbox(char_id)` | 用 `g8l_auction::auto_delete_selection` 選出要刪的信，逐封 `mail_auto_delete`；系統信寄出後與玩家信寫入後呼叫 |
| `audit()` | 守恆核對與 `duplicate_unique_ids`；重複物品寫入 g8l_auction_item_hold，commit 後告警；既有 60 秒計時器先稽核再掃到期 |

PA 接線：`auction_cancel`、`auction_order_cancel` 兩個指令（照 `service_status_reset` 這類不碰 session 的指令登錄，owner 檢查用 record.char_id），到期掃描用 map-server 計時器（每 60 秒，單次上限 100 筆）。

### T4 Dashboard（低風險）

來源接線：Dashboard 已 import `auction-service.mjs`／`auction-contract.mjs`／`auction-media.mjs`，沿用 authenticated ownership queue；新增 route 只存在來源，未部署。live.html 共用原型 app，沒有載入 fixtures。文字信及世界樹進入受現存 Native 缺口限制，詳見最新 Web 接線狀態。

- 唯讀投影 API：市場（ACTIVE 寄售）、收購（ACTIVE 收購單）、我的寄售與收購、郵件與附件、背包容量。
- 指令送出：五個邊界動作與兩個取消，payload 欄位見 `conf/persistent_agent_commands.json`。claimId 由 Web 產生 UUID v4 小寫，每個附件一個。
- expected 值：expectedFee = 5000；expectedTotal = listing 的 total_price；expectedDebit = 5000 + 單價×數量 + floor(單價×數量×3/100)；expectedUnitPrice = 收購單單價。
- 收據：`result_json` 的 `ops` 陣列逐筆列出 outcome、reason、前後數量與 Zeny、params；`outcome = UNCERTAIN` 時顯示「處理中，請稍候」，不得自動重送。
- 預覽 UI 改接真資料；追蹤表（Web 端資料表，每角色市場 10、收購 10，伺服器檢查上限）。
- 玩家文字信：Dashboard 後端寫入 `g8l_mail`（sender_kind `PLAYER`，不收附件欄位），套用 `text_mail_rejection` 的規則，寫入後清理信箱上限。
- 主選單郵件分頁（排行榜之後、系統之前；手機「更多」顯示紅點或驚嘆號）。

### T5 素材與資料（低風險）

七大罪影片、BGM、manifest 依 UI asset manifest 流程登記 hash；卡片效果自授權客戶端道具說明產生；洞數取 item_db `Slots`。
已登記 `docs/project-control/world-tree-auction-v1-private-assets.json`（22 檔），重建工具 `scripts/build-auction-private-asset-record.mjs`。道具投影沿用中央 resolver，保留逐張完整說明。authenticated 私有素材 delivery 與全域音量已接來源；素材發布、乾淨來源閉包及 TEST_PLAYER Browser 尚未驗收。

## 4. 系統郵件範本

sender_kind `SYSTEM`，sender_name `@auction`，title 為代碼，body 為 JSON。

| 代碼 | 收件人 | body 參數 | 附件 |
| --- | --- | --- | --- |
| `@auction.bought` | 買家 | listingId、nameid、amount、total、tax、net | 物品 |
| `@auction.sold` | 賣家 | 同上 | Zeny（net） |
| `@auction.order_filled` | 收購者 | orderId、nameid、amount、payment、tax | 物品 |
| `@auction.order_sold` | 出售者 | 同上 | Zeny（payment） |
| `@auction.order_refund` | 收購者 | orderId、zeny | Zeny |
| `@auction.listing_returned` | 賣家 | listingId、nameid、amount、listingFee | 原物品 |
| `@auction.listing_expired` | 賣家 | listingId、nameid、amount、listingFee | 原物品 |
| `@auction.order_expired` | 收購者 | orderId、zeny、listingFee | 剩餘押金 |

取消收購的 `@auction.order_refund` 另帶 listingFee，刊登費不退；收滿後的尾差退款維持原本 orderId、zeny。

## 5. 建議分工

| 工作 | 風險 | 建議 |
| --- | --- | --- |
| T3 | 中：純資料庫交易 | 一般模型；每個函式先寫 SQLite 情境與守恆檢查再接線 |
| T4、T5 | 低：接線、投影、素材登記 | 一般模型；Browser 最終驗收以 TEST_PLAYER 完成 |

Production 部署須另行授權，依 GitHub First Production 流程。部署前需要：正式 SQL 升級檔套用、Native 准入流程、TEST_SUPERUSER 建立測試條件、TEST_PLAYER 實機驗收（含真正 map-server 重啟後的對帳）。
