# 世界樹拍賣場 Native 介接契約 V1

狀態：ACTIVE。`IMPLEMENTATION_AUTHORIZED = YES`（使用者 2026-10-08 直接授權，範圍為 Native source 與隔離測試；
Production 部署與正式 SQL 套用未授權）。產品決策見 `world-tree-auction-mail-v1.md`。
Native 來源：`C:\Users\Administrator\source\ghost-island-rathena` HEAD `18e7572`（2026-10-08 唯讀核對）。

## 1. 參考與沿用判定

| 來源 | 判定 | 理由 |
| --- | --- | --- |
| rAthena `int_auction.cpp`、`intif.cpp` 拍賣流程 | REJECT_LEGACY（交易流程） | 上架失敗與出價失敗只退給在線角色（`intif_parse_Auction_register`、`intif_parse_Auction_bid` 以 `map_charid2sd` 為前提）；成交時寄兩封信再刪紀錄，三步不在同一交易，`mail_sendmail` 回傳值未檢查；沒有請求編號 |
| rAthena `auction_data` 欄位、`auction_maximumprice` | ADAPT | 沿用欄位概念與價格上限 |
| rAthena RODEX 郵件資料表 | NOT_USED | 不需要原版客戶端；避免 char-server 退信與刪信計時器作用於拍賣附件 |
| 專案 PA Kafra 倉庫交易（`persistent_agent.cpp` storage deposit／withdraw） | REUSE | commandId、精確身分、意圖先寫、逐格驗證、收據、UNCERTAIN 不自動重試、隔離與對帳 |
| 世界樹 service-entry（`persistent_agent_service_hub.hpp`） | REUSE | 進入世界樹的傳送與安全狀態檢查 |

## 2. 使用前提

- 角色由 SERVER_AGENT 控制，`safe_entry_state` 成立（存活、目前 owner、非戰鬥、非決鬥、指令版本最新）。
- 角色位於 `g8l_hub`。不在世界樹時先執行既有 `service_enter`；不需要接近或點擊 NPC。
- 每個會變更 session 的動作，執行當下再檢查一次地圖與 owner。

## 3. 資料表（新增，Native 專用寫入）

| 資料表 | 用途 |
| --- | --- |
| `g8l_auction_listing` | 寄售單：賣家、物品完整身分（含 unique_id）、數量、單價、總價、上架費、到期時間、狀態、版本 |
| `g8l_auction_order` | 收購單：買家、收購條件（itemId 與乾淨裝備條件）、單價、總量、已成交量、押金餘額、到期時間、狀態、版本 |
| `g8l_mail` | 郵件：收件角色、寄件類型（SYSTEM／ADMIN／PLAYER）、標題、內文、已讀、星號、建立時間、來源 commandId |
| `g8l_mail_attachment` | 附件：物品完整身分或 Zeny、狀態、領取 commandId |
| `g8l_ledger` | 守恆流水：commandId、操作、來源位置、去處位置、itemId、unique_id、數量、Zeny、時間；只增不改 |
| `g8l_boundary_intent` | 邊界操作意圖：commandId、角色、操作、before／after 快照、狀態、建立時間 |
| `g8l_auction_order_fill` | 每筆填單的預留數量、付款、稅與 commandId |
| `g8l_auction_item_hold` | 以 unique_id 為主鍵的持久化凍結、原因與偵測時間；不自動解除 |

所有狀態轉移以條件更新完成（`WHERE status = 預期狀態 AND version = 預期版本`），影響列數不為 1 即視為競爭失敗。

### 狀態機

寄售單：`PENDING_SAVE → ACTIVE → RESERVED → SOLD`；`ACTIVE → EXPIRED`；`ACTIVE → CANCELLED`；`PENDING_SAVE → VOID`；`RESERVED → ACTIVE`（付款未成立時釋放）。

收購單：`PENDING_SAVE → ACTIVE → (部分成交仍為 ACTIVE) → FILLED`；`ACTIVE → EXPIRED / CANCELLED`；`PENDING_SAVE → VOID`。

附件：`UNCLAIMED → CLAIMING → CLAIMED`；`CLAIMING → UNCLAIMED`（存檔未成立時還原）。

## 4. PA 服務動作

會碰角色 session 的動作（邊界操作），全部走 PA service 指令，與 `service_storage_deposit` 同框架：

| 動作 | 邊界方向 | 主要欄位 |
| --- | --- | --- |
| `service_auction_list` | 背包物品 → 托管；扣上架費 | itemId、inventoryIndex、inventoryGeneration、itemIdentity、quantity、unitPrice |
| `service_auction_buy` | Zeny → 托管 | listingId、listingVersion、expectedTotal |
| `service_auction_order_create` | Zeny 押金 → 托管 | itemId、unitPrice、quantity、expectedDebit |
| `service_auction_order_fill` | 背包物品 → 托管 | orderId、expectedUnitPrice、itemId、inventoryIndex、inventoryGeneration、itemIdentity、quantity |
| `service_mail_claim` | 附件 → 背包 | attachments（1～20 筆，每筆 attachmentId、version、claimId） |

2026-10-08 實作註記（Native `d5defcb`）：

- 收購填單改用 expectedUnitPrice 防價格變動；收購單版本會隨每次填單改變，不適合作為填單條件，數量由 `order_reserve_fill` 的條件更新保護。
- 一鍵領取：一筆指令帶多個附件，每個附件各自一個意圖（claimId，UUID 小寫）。開始前以 `claim_admission` 一次檢查全部附件的格數、重量、堆疊與 Zeny，不足就整筆拒絕；途中某個附件失敗時，已確認的附件保留，收據列出逐筆結果。
- 每個請求的金額欄位（expectedFee、expectedTotal、expectedDebit、expectedUnitPrice）只用來比對，Native 重新計算，不一致即拒絕。
- 系統郵件標題與內文為範本代碼與 JSON 參數，Native 原始碼維持 ASCII，中文由 Web 呈現（代碼見交棒文件）。

不碰 session 的動作（只改托管與郵件），由 Native 計時器或 Native 指令執行：

| 動作 | 說明 |
| --- | --- |
| `auction_cancel`、`auction_order_cancel` | 賣家下架、買家取消收購；退回物品或剩餘押金皆以系統郵件 |
| `auction_expire_sweep` | 到期處理；每筆一個交易：狀態轉移 + 退回郵件 + 流水 |
| `admin_mail_send` | Admin 發獎勵；request id 防重送、記錄操作者 |

玩家純文字信沒有價值移動，由 Dashboard 後端寫入 `g8l_mail`，套用標題 40 bytes、內文 500 bytes、每日 100 封、間隔 1 秒、拒絕任何附件欄位。

每個請求帶 commandId（UUID），同一 commandId 只執行一次，重送回傳原收據。

## 5. 邊界操作的兩段式確認

以 `service_auction_list` 為例；其他邊界操作相同：

1. 檢查前提、精確身分與背包版本、物品可交易性（`NoAuction`／`NoTrade`、綁定、租借）、金額（64 位元計算，總價不超過 500,000,000）。
2. 寫入 `g8l_boundary_intent`（before 快照：該格物品與數量、Zeny）與寄售單 `PENDING_SAVE`，同一 SQL 交易。
3. 在 session 上執行 `pc_delitem` 與 `pc_payzeny`，逐格驗證 after 狀態與預期一致；不一致 → UNCERTAIN、隔離。
4. `chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART)`。
5. 讀回資料庫：`inventory` 該格與 `char`.`zeny` 等於 after 快照時，在同一 SQL 交易內：寄售單 `PENDING_SAVE → ACTIVE`、意圖完成、寫流水，回傳 CONFIRMED 收據。
6. 逾時未讀回 → UNCERTAIN、隔離角色，交給對帳；不自動重試。

rAthena 對背包存檔有回報（`intif.cpp` `TABLE_INVENTORY`）但未使用，Zeny 的一般存檔沒有回報；因此以資料庫讀回作為確認依據。

`service_auction_buy` 的順序：寄售單 `ACTIVE → RESERVED`（帶 commandId）→ 意圖 → 扣 Zeny → 存檔 → 讀回確認 → 同一 SQL 交易：`RESERVED → SOLD`、建立買家物品信與賣家 Zeny 信、流水。扣款失敗則 `RESERVED → ACTIVE`。

## 6. 重啟與異常對帳

角色有未完成的意圖時，PA 先隔離該角色，完成對帳前不接受新的變更指令。對帳只看資料庫實際內容：

| 資料庫狀態 | 處置 |
| --- | --- |
| 等於 before 快照 | 存檔未成立：寄售單或收購單 VOID、RESERVED 釋放回 ACTIVE、附件 CLAIMING 還原為 UNCLAIMED |
| 等於 after 快照 | 存檔已成立：完成第 5 步的確認交易 |
| 兩者皆非 | UNCERTAIN：保持隔離，列入 Admin 對帳清單，人工處理 |

## 7. 守恆稽核

- 每筆價值移動在 `g8l_ledger` 留下來源與去處。
- 稽核器核對：進入托管的總量 = 托管中 + 郵件附件未領 + 已領取；每種物品與 Zeny 分開核對。
- 非堆疊物品以 `unique_id` 全域唯一（rAthena 對非堆疊物品自動產生，`pc.cpp` `pc_generate_unique_id`）；同一 unique_id 同時出現在背包、倉庫、托管或附件中兩處以上即告警，並凍結該物品相關拍賣操作。

Native `505ff6a` 已在新交易意圖建立前檢查持久化凍結；購買、附件領取用資料庫目標列的 unique_id。正常 EXECUTING／UNCERTAIN 邊界重疊回報 pending，不建立誤凍結，既有意圖仍依原契約對帳。取消、到期及 Admin 發送也受同一物品限制；其他物品與純 Zeny 操作不受這個 item hold 影響。
稽核目前覆蓋 inventory、storage、cart_inventory、拍賣寄售與未領附件。有任一未完成邊界時全域稽核 deferred；個別物品的新交易准入仍執行。此覆蓋不等於全伺服器所有儲存位置的唯一性證明。

## 8. 可行性結論

| 問題 | 結論 |
| --- | --- |
| 伺服器端能否觸發拍賣核心 | 可以，但原生流程不符防複製要求；改以 PA 服務框架與新資料表實作 |
| 系統郵件 | 改用專案郵件資料表，由 Native 在成交交易內建立；不受 rAthena 信箱上限與退信計時器影響 |
| 買家不在線 | 扣款在買家操作時由 Native 完成；賣家收款與退款一律走郵件，不需要在線 |

## 9. Native 缺口

1. 新資料表的 SQL schema 與升級檔。（完成，source only）
2. 五個邊界 PA 服務動作與指令契約登錄。（完成，Native `b3c2b83`、`d5defcb`）
3. 資料庫讀回確認工具：讀取 `inventory` 相同物品數量與 `char`.`zeny`。（完成）
4. 對帳器：啟動與角色恢復時處理未完成意圖；線上只在 session 等於資料庫時結算。（完成）
5. 計時器：到期處理。（T3 `4d25377`，source + SQLite；60 秒／100 筆，未部署）
6. 下架、取消收購 PA 指令及 Admin 郵件持久化、信箱上限清理、稽核函式。（T3 `4d25377`；`505ff6a` 補稽核排程及持久化凍結。Admin transport、玩家文字信清理接線待 T4）
7. Dashboard：拍賣與郵件的唯讀投影、指令送出、收據解析。（T4 模組與隔離測試完成，正式入口接線未完成。見 `world-tree-auction-continuation-status.md`）

## 10. 驗收測試

- 連點 1／5／10 次，每個邊界動作。
- 兩人同時購買同一寄售單；購買與到期同時發生；兩人同時填同一收購單最後的數量。
- 每個邊界動作在第 3、4、5 步之間強制中斷，重啟後對帳結果正確且守恆成立。
- 金額上限、64 位元計算、Zeny 上限時附件保留於郵件。
- 綁定、租借、`NoAuction` 物品上架被拒。
- 角色不在 `g8l_hub`、非 SERVER_AGENT owner 時被拒。
- 稽核器在人工注入重複 unique_id 時告警。

Fixture 以 TEST_SUPERUSER 建立；玩家流程驗收以 TEST_PLAYER 完成。
