# 世界樹拍賣場來源續作 checkpoint

2026-10-08，G8L-112。同一 Native worktree 與 Web checkout 續作。Production 未動、正式 SQL 未套用。
Native checkpoint：`505ff6a`，branch `codex/g8l-auction-native-v1`，local only。
上批 T3 `4d25377`／Web `ce07b973` 保留為歷史；原 T3 報告中凍結缺口的 RETURN_TO_USER 已由此批 FIX_MINIMAL 取代。

## 範圍卡

- 原始需求：補既有產品規格的重複物品凍結，接續已定義 T4/T5 來源準備。
- 驗收：item hold 持久化、只限制同物品的新拍賣操作；正常存檔重疊可繼續對帳；Web 模組拒絕錯誤權屬及未確認成功；私有素材有精確檔案雜湊。
- 問題等級：正確。最小解：既有 Native 計時器、SQL/SQLite harness；獨立 Dashboard 契約及 SELECT builder；讀取原始素材產生 metadata。
- 明確不做：改寫五個 session 交易順序、Production、SQL 套用、服務重啟、重新設計 UI、新建監控器、發布私有音影片。
- 預估：Native 6 至 9 檔；T4/T5 5 至 8 個來源／測試／素材登記檔，另更新直接相關 checkpoint 文件。實際 Native 8 檔，Web 新增 5 個來源／測試／素材檔與此報告。

## 本批結果

| 層 | 結果 |
| --- | --- |
| Native item hold | 新增第八張 additive table g8l_auction_item_hold；交易准入與 audit 寫入，item 級持久化，無自動解凍 |
| 凍結邊界 | 上架／填單用既有 Native 物品身分；購買／領附件取 SQL 目標列；取消、到期、Admin 同樣限制。confirm／void 順序不變 |
| 正常交易 | open intent 的暫時雙位置屬於 pending，不寫 hold；UID 0 不用 unique-item hold；其他同角色物品繼續 |
| 稽核排程 | 既有 60 秒到期 timer 先 audit；持久化 hold commit 後告警。held 寄售在 LIMIT 前排除，避免阻塞其他到期單 |
| T4 模組 | 嚴格指令封裝、收據判讀、讀回門檻、8 種系統信中文範本、只讀查詢與中央道具投影。尚未接正式 route 或 UI |
| T5 | 22 個私有原檔的存在／大小／SHA256／星期與曲序驗證。未複製、轉碼或發布 |

## 驗證與限制

- `Test-G8lAuctionReconcile.ps1`：549 checks PASS。含同張有效收購單的 held／healthy 對照、item hold 新連線讀回、正常 CLAIMING／inventory 重疊、同角色其他物品與 Zeny、held expiry 不餓死正常單。
- `test-g8l-auction-sql.py`：146 checks、51 SQL 語句 PASS。`auction-source-harness.mjs`：187；`refine-source-harness.mjs`：9 + 5 + 9 PASS。
- Release map-server 及 generator：MSBUILD_EXIT 0。紀錄 `%TEMP%/g8l-build.log`、`g8l-build.exit`。
- map-server SHA256 `934013d766ee76fc298d5519a3d6f72f1b4f5791c23cdffa820b91be2303bb20`；generator `10127c96f3793d80a4a4048a5bc922e2c28aa9b650784832c5666e087046ab53`。
- PA PS 756／C++ 144 與 core 121 沿用上批有效結果：本批未改 action 登錄、parser 或 core，未重跑整套。
- Web `node --test scripts/test-auction-web-contract.mjs`：9 tests PASS；需設 `G8L_AUCTION_NATIVE_ROOT` 指向既有 Native worktree。SQL SELECT 在 memory SQLite 執行，驗證市場狀態／新到舊、mail 隔離及 uint64 字串。無真實 DB 連線。
- 中央資產 index validator PASS。四張卡各自保留完整中央說明，未改寫倍率或合算效果；洞數沿用中央 rAthena 索引。
- 此道具測試使用目前本機中央素材索引。items.json／equipment.json 尚屬既有 untracked 素材，resolver 有其他工作線變更；本批未收編這些檔案，尚未證明乾淨 checkout 的素材閉包。正式整合需沿用該素材工作線的准入與來源 checkpoint。
- 素材共 51,926,082 bytes；tree SHA256 `67f45d8dd6640620b4723bb404eaa2bae132cf0564794070c0d390679c4b1cc1`。此批未重做影音 decode 或畫面驗收。
- Native test／build 容量 guard 沿用本批執行的 T3 plan PASS；T5 record plan `%TEMP%/g8l-auction-t5-record-plan.json` PASS，新增 metadata 上限 1 MiB。
- SQLite 新連線僅證明 component persistence。MariaDB 多連線競爭、真正 map-server 重啟、TEST_PLAYER、正式 Browser 都是 NOT RUN。
- 中間檔清理保持 HOLD：上一批自動核准審查以 `blocked by policy` 拒絕批次 Remove-Item，未改用其他方式刪除。清單 `%TEMP%/g8l-auction-t3-intermediates.txt`；舊基線 261 檔／1,636,673,511 bytes，本批未重新統計。

## 下一段精確接線

CURRENT_PHASE = T4_SOURCE_INTEGRATION_PENDING
LAST_CONFIRMED_GOOD = Native 505ff6a; Web contract 9 tests; private asset record
OWNER = ORIGINAL_G8L112_WINDOW
PRODUCTION_TOUCHED = NO

1. 沿用 `ops/ro-stack/dashboard/auction-contract.mjs`。從既有 `sessionAccount` 取得 account，再用 `auctionCommandRequest` 產生 payload，交給既有 `queueOwnershipCommand`；保留 owner、revision、rollout、去重。expectedFee／expectedTotal／expectedDebit 都只是 Native 比對值。不得把此純函式當授權檢查。
2. 入口精確點：`ops/ro-stack/dashboard.mjs::getOwnershipCommand` 的 receipt 分支、`queueOwnershipCommand` 的 action/payload 驗證、`/api/merchant` 旁現有 authenticated read route。以 `parseAuctionReceipt` 綁定 commandId/action/account/char；取消成功需原單與永久流水讀回。
3. `ops/ro-stack/auction-read-model.mjs::auctionReadQuery` 只產生 SELECT，交給既有 sql transport；`decodeAuctionRows` 解 HEX JSON。查詢 scope 有 market/orders/myListings/myOrders/mail/attachments/mailSummary，預設新到舊。所有帳號參數由 session 取得。
4. 查詢目前支援 itemId、分頁與固定新到舊；完整分類／洞數／插卡篩選與其他排序尚待與已接受 UI 接線。列表 ID、version、uniqueId 以十進位字串保真；轉指令參數前檢查 safe integer，禁止靜默 rounding。`itemJson` 保留原始字串，不能當 Browser 發送物品的權威。
5. UI 原型 `dashboard/poc/auction-v1/` 保留 fixture 隔離，尚未接 Production。整合沿用其畫面，逐控制項切換真實 projection／Native receipt。不要把 localStorage 示範扣款當正式結果。
6. 玩家文字信、星號／已讀／刪除、伺服器追蹤表、主選單郵件、Admin authenticated reward transport 未完成。Native `prune_mailbox` 與 `admin_mail_send` 是既有持久化函式；禁止 Browser 直接傳入 reward item_json。
7. Native 一筆 claim 上限 20 附件；UI 不可自動拆批並宣稱一次完整容量准入。逐筆結果可能部分確認，已領附件需保留顯示，不可把 REJECTED 當整筆回滾。擴大 claim 數量另走 Native 契約審查。
8. `scripts/build-auction-private-asset-record.mjs --assets <private root> --out <metadata file>` 可重建素材紀錄。正式 delivery 仍需既有私有素材准入；22 檔不能進 public Git。每日 BGM／輪播已在紀錄中，沿用全域 audioPrefs 接線。

ALLOWED_PATHS = existing auction Native files; dashboard auction modules and exact integration points; auction docs/tests/private metadata
DO_NOT_TOUCH = Production; other worklines; sealed UI layout; five session mutation sequences
STOP_CONDITIONS = actual owner/security/source conflict or missing product decision; formal deployment needs separate authority
NEXT_TESTS = affected contract tests; authenticated read/write integration; final TEST_PLAYER desktop/mobile Browser after authorized deployment

## Review 處置

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 舊 audit 只告警未凍結 | FIX_MINIMAL | 既有規格第 7 節有來源需求；新增 item hold，未凍結無關角色 |
| 正常存檔期間形成暫時雙位置 | FIX_MINIMAL | open intent 優先回 pending，並驗證原始 reconcile 正常完成 |
| held fill 測試原先未先建有效收購單 | FIX_MINIMAL | 修正 fixture，並以同單 healthy fill 成功作對照，排除假綠 |
| held 最舊到期單占滿 LIMIT | FIX_MINIMAL | SQL 在 LIMIT 前排除 hold；加入 healthy expiry 測試 |
| 全服／MariaDB 實機保證 | NO_FIX | 本輪來源與隔離範圍不構成此證據；清楚保留 NOT RUN |

FIRST_BROKEN_TRANSITION = Audit detected duplicate ownership but did not persist an item-scoped admission hold
ROOT_CAUSE = T3 implemented detection without the existing product-required freeze
MINIMAL_FIX = Durable exact unique_id hold plus admission checks and existing timer integration; keep original settlement sequence
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = auction-native-isolated-contract-v1
DEBUG_TOOL_COMMAND = powershell -File C:/Users/Administrator/.codex/worktrees/g8l-auction-native/tools/pa-command-contract/Test-G8lAuctionReconcile.ps1
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = G8L_AUCTION_RECONCILE_PASS checks=549; source checks=187; MSBUILD_EXIT 0
READY = YES_FOR_SOURCE_CHECKPOINT
DONE = NO_FOR_T4_PRODUCT_INTEGRATION_AND_LIVE_ACCEPTANCE
DEBUG_TOOL_CHECK = PASS sha256:f0d8284cb75c2851
