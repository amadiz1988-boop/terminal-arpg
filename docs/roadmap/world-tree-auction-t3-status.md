# 世界樹拍賣場 T3 來源驗證

日期：2026-10-08。範圍：Native 原始碼及隔離測試。Production 未部署、未套用 SQL。
工作樹：`C:/Users/Administrator/.codex/worktrees/g8l-auction-native`，分支 `codex/g8l-auction-native-v1`。
基線：`d5defcb`。本批提交：`4d253770d59156110fc2eb56d037aadfca9659c1`，local only。

## 範圍卡與結果

原始需求：接續已交棒的 T3，不改角色背包或 Zeny 的操作。
驗收：取消與到期只退一次；郵件、附件、流水失敗整筆回滾；滿箱保護附件；提供守恆稽核。
等級：正確。最小解：沿用 Native SQL 條件更新、單一交易、既有 PA CAS 及 SQLite harness。
不做：Production、UI 重新設計、改寫五個 session 動作。預估 8 至 12 檔，本批另有交棒及必要工具登記文件。

| 能力 | 實作與限制 |
| --- | --- |
| 下架 | 驗證角色、版本與 ACTIVE 狀態，原始 item_json 退回系統信；重送查永久流水 |
| 取消收購 | 有預留填單時拒絕；部分成交後只退剩餘押金，上架費保留 |
| 到期 | map-server 計時器每 60 秒掃描，兩個市場合計最多 100 筆，每筆獨立交易；RESERVED／有預留量跳過 |
| 管理員郵件 | Native callable function；request id 與永久流水防重，記錄操作者；檢查收件角色、附件形狀、金額及既有 unique_id |
| 信箱清理 | 系統／Admin 寄送交易內清理；public prune_mailbox 供後續整合。星號、UNCLAIMED、CLAIMING 保留；全部受保護時允許超過 100 |
| 稽核 | audit() 核對托管及未領附件總量與流水，回報重複 unique_id；有 EXECUTING／UNCERTAIN 意圖時回報 deferred，不能當 PASS |

## T4 接線注意

- `auction_cancel` payload：accountId、charId、listingId、listingVersion；`auction_order_cancel`：accountId、charId、orderId。由 Native record.char_id 驗證權屬，必須在世界樹且閒置。
- 成功收據 schema `g8l-auction-close-v1`：action、commandId、charId、targetId、outcome=CONFIRMED。
- `AUCTION_CLOSE_NOT_CONFIRMED` 表示尚無可確認成功的結果，包含 SQL 失敗與競爭失敗；Web 不可當成已退款或自行重送新 commandId。查詢原單、郵件與 durable ledger 後呈現狀態。
- `admin_mail_send` 未加入玩家指令白名單。Admin transport 尚待整合既有認證；呼叫端須用 Native item_db 驗證及產生合法物品完整身分。本函式是持久化層，不能直接接受 Browser 提供的 item_json。
- 玩家文字信後端寫入後須接 Native prune_mailbox；目前沒有新建玩家清理指令或 HTTP route。
- audit() 目前是可呼叫的唯讀稽核及告警，未接自動排程、持久化告警與相關交易凍結。產品規格中的「重複即凍結」仍須在正式啟用前完成；本輪不宣告此項通過。
- 稽核覆蓋既有 duplicate_unique_ids 查詢的 inventory、storage、cart_inventory、寄售及附件。沒有實機全域物品唯一性證明。
- 信件清理保留已領附件與流水以供稽核、防重；只刪可刪除的郵件列。

## 驗證

| 層 | 結果 |
| --- | --- |
| 規則核心／SQL | 121／146 checks，47 SQL 語句 PASS |
| 真正 durable layer + SQLite memory | 497 checks PASS，含失敗注入、重送、取消／購買序列、部分退款、到期、郵件保護、稽核漂移 |
| PA 指令契約 | PowerShell 756 checks；C++ 144 cases PASS |
| 來源契約 | auction 176 checks PASS；既有 refine 9 + 5 + 9 checks PASS |
| Release | map-server 與 map-server-generator 建置成功，MSBUILD_EXIT 0 |
| Browser | NOT RUN，本批未修改 UI |
| MariaDB／真實重啟／TEST_PLAYER | NOT RUN，部署授權另行取得 |

SQLite 的競爭案例是決定性操作順序與條件更新測試，未使用 MariaDB 多連線同時執行，不能當正式資料庫 concurrency PASS。
測試從已存在的合法隔離托管與郵件 fixture 開始；沒有啟動第二套 runtime，也沒有測試加速。
容量計畫：`%TEMP%/g8l-auction-t3-test-plan.json`（128 MiB）、`g8l-auction-t3-build-plan.json`（3 GiB），guard 均 PASS。
建置記錄：`%TEMP%/g8l-build.log`、`g8l-build.exit`；指令測試記錄 `g8l-auction-t3-contract-ps.log`、`g8l-auction-t3-contract-cpp.log`。
map-server SHA256：`242688cd6e719571a30b2b90310b69e522fa381bffcdb2709dd659b8cbac6798`。
generator SHA256：`83eea864eb7b0b2d5c9ab4b533b9f8a96afa7c2f8fbe5878722e91a53359358c`。
成功建置中間檔清理：HELD。自動核准審查以 `blocked by policy` 拒絕 Remove-Item 批次，未繞過；261 檔合計 1,636,673,511 bytes 保留。精確清單 `%TEMP%/g8l-auction-t3-intermediates.txt`。成品與符號檔保留。

## 來源沿用

沿用 `world-tree-auction-native-contract-v1.md` 第 1 節及 registry `rathena-auction-escrow-mail-v1` 的既有准入；不重開交易架構。
兩份 reference-index 已搜尋 auction/mail，無對應索引條目。OpenKore pinned `51de1ddfc4449ae5217f6886de702f87ca934030` 的 `src/Commands.pm::cmdMail` 是封包寄送入口；本案採使用者已核准的 Native 專案郵件與 PA，分類 REJECT_LEGACY_TRANSPORT／REUSE_PROJECT_CONTRACT。
OpenKore 不加入 runtime。參考查核及測試不構成 Production 玩家流程等價性驗收。

## Review 處置

| Finding | 處置 | 理由 |
| --- | --- | --- |
| PS 契約 expectedActions 漏列兩個新取消指令 | FIX_MINIMAL | 實際重現 2/756 失敗；補名單後 756 PASS |
| 管理員信刪除後 source_ref 消失 | FIX_MINIMAL | 重送須查永久流水；已加入刪信後重送測試 |
| audit 凍結接線未實作 | RETURN_TO_USER | 保留為正式啟用前必要缺口；不得以稽核函式 PASS 宣告自動凍結已完成 |

LAST_GOOD = Native d5defcb five boundary actions and SQLite 269 checks
CURRENT = T3 escrow/mail source functions and cancel/expiry PA wiring
FIRST_BROKEN_TRANSITION = Test-PaCommandContract expectedActions omitted auction_cancel and auction_order_cancel
ROOT_CAUSE = Static expected action set lagged the two new registered commands
MINIMAL_FIX = Add only those two action names and exercise strict payload cases
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_GAP_ID = GAP-AUCTION-NATIVE-ISOLATED-CONTRACT
DEBUG_TOOL_IDS = auction-native-isolated-contract-v1
DEBUG_TOOL_COMMAND = powershell -File C:/Users/Administrator/.codex/worktrees/g8l-auction-native/tools/pa-command-contract/Test-PaCommandContract.ps1
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = PA_COMMAND_CONTRACT_PS_PASS checks=756; C++ cases=144; SQLite checks=497
PRODUCTION_TOUCHED = NO
READY = YES_FOR_T3_SOURCE_CHECKPOINT_ONLY
DONE = NO_FOR_PRODUCT_LIVE_ACCEPTANCE_AND_AUDIT_FREEZE
DEBUG_TOOL_CHECK = PASS sha256:8c8e0ea2709fc2be
