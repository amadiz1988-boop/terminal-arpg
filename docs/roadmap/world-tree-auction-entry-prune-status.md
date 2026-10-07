# G8L-112 文字信清理與入口來源續作

2026-10-08。依 `PC9_AUCTION_8130_ENTRY_PRUNE_SOURCE_COMMIT_20261008`，原 owner 保留。
本批 B 文字信清理完成來源與隔離驗證；A 完成獨立 Native／查詢／登記部分，共用 Web 入口尚未接通。
Native checkpoint `638e5f8`，parent `505ff6a`。Web 本文件所在 checkpoint 的 parent 為 `8130ddb3`。

## 範圍卡

- 原始需求：依已採納 A/B 接通世界樹入口及玩家文字信 Native 清理。
- 驗收：沿用既有 service entry／command queue；文字信 durable binding、離線與重播安全；直接隔離驗證及精確 checkpoint。
- 問題等級：正確。最小解：新增內部 DB-only action，重用原清理與既有投影，不改五個角色交易。
- 明確不做：C Admin grant、D 任意地圖 claim、角色交易改寫、HUNT 整批移植、Production／SQL／服務／push／seal。
- 規模：原估約 20 功能與測試檔，加直接相依與文件；本批 Native 12、Web 功能測試 9，未擴建框架。

## B 已完成

`auction-web-store.mjs::sendText` 在同一 transaction 寫文字信、`web_auction_text_request` 收據及
`persistent_agent_command` 的 `auction_mail_prune`。每個收件者都有持久化 commandId。
同 requestId 回傳舊收據；不同 payload 重用 requestId 拒絕。公會長、每日限額、頻率與純文字限制保留。

Native 專用 dispatcher 不載入角色 session。`prune_text_mail` 重新驗證 sender account／char、
已提交 requestId、recipient 與 commandId，再呼叫原 `prune_mailbox_rows`，清理與 CONFIRMED 收據同交易。
收據更新失敗整筆回滾；CONFIRMED 重播不再次清理。沒有可刪信時仍確認，保護信可超過 100。
`auction_mail_prune` 沒有加入公開 Player action allowlist，沒有取得 Admin 發物權限。

Browser 在送出前以角色別 sessionStorage 保存同一份文字與 requestId。
回應遺失及重開寫信沿用原請求；已確認寄達後，清理待完成及重新整理失敗都不改稱寄送失敗。
UI 顯示「信件已寄達，信箱整理待完成」。既有正式 SQL 尚未套用。

## A 已完成的獨立部分與停止範圍

Native 固定端點 `G8L_HubAuction`，位置 `(24,12)`、接近格 `(24,13)`、sprite `4_F_01`。
常數由 `script_constants.hpp` 確認。Hub 原入口及其他服務座標保留；拍賣場加在 services 最後，
避免既有 `build.py` 以 services[0] 取商人時產生錯誤 NPC。
AUCTION 經原 allowlist、地圖／NPC／schema 驗證，沿既有 same-Hub／cross-map 流程。
沒有改 entry fee，交易費用仍由拍賣 Native 決定。

`export_refine_options` 在原 atomic read model 附加 `auctionServices`，只有合法且同 Hub 的 Native 端點可出現。
`readAuctionEntry` 只接受 Native 投影、正確帳號角色、相同 revision／generation 與 15 秒內資料。
`auction.json` 採 `LEGACY_MANUAL / EXTERNAL`。沒有重寫 generator。

**尚未接通**：`GET /api/auction` 路由、`service_enter` 共用 Dashboard consumer、AUCTION Web kind／binding、
世界樹第六入口、手機更多 mail badge，以及正式工作樹的 generated registry。
目前 `hubEntry=false` 保留。來源 helper 未接到 HTTP，不能把這批稱為可用拍賣場入口。

受保護交集的具體證據：

1. 原 Web `8130ddb3` 及目前 mixed working tree 沒有 `queueServiceEntryCommand`、`farmOperations` 或 service-entry 模組。
2. 指定參考 `635f1385` 的 `queueServiceEntryCommand` 首先呼叫 `farmOperations.assertCurrent()`；
   其 `queueOwnershipCommand` 還有 `supportContext`／`serviceEntryPermit`，入佇列前再次 assert，並記錄 farm activation。
3. `createFarmOperationLifecycle` 同時包住 `queueCanaryAutomation`、relocation reconciliation、stop/cancel 與 activation。
   只搬一個空 lifecycle 或刪 assert 無法保留指定 HUNT 保護。整批移植將跨出本次入口 hunk。
4. 指定參考相對原 Web HEAD 的 Dashboard 為 1866 新增／424 刪除，app 為 1587／514、index 為 293／243。
   這三個檔案在共享工作樹已有他人修改。本批未改它們，hash／blob mapping 見 `world-tree-auction-entry-prune-baseline.json`。
5. Native `638e5f8` 沿原拍賣分支提交，尚未成為 `c17e0af9` 的完整 superset。
   `persistent_agent_state.cpp`、`mob_db.yml`、HUNT 功能沒有改動；沒有匯入 44ec LOG。

停止的是共用 Web entry / protected baseline adoption。下一步須把精確拍賣 patch 整合進已包含 HUNT 的來源，
保留 `c17e0af9`、4D725 材料、G106 mount-before-ready/local-pending，再接上述 consumers。
PC 本次准許 protected conflict 停止該部分；獨立 B 及 A helpers 已完成，沒有把整批工作擱置。
正式 allowlist 及 NPC load chain 仍待 release owner 的既有准入，這次沒有改 runtime config。

## 驗證

| 層 | 結果與界線 |
| --- | --- |
| 真正 Native 資料庫函式＋隔離 SQLite | 571 checks PASS，包含原交易、清理綁定偽造、回滾、離線、重播、全保護信箱；沒有 live MariaDB |
| Native entry 函式抽取編譯 | 93 checks PASS，原三服務＋AUCTION 的同圖、跨圖、限制、收據、stale/replay；世界／SQL 為 doubles |
| SQL 實際語句 | 147 checks PASS；候選選出後加星再 DELETE 的受控交錯保留信件，未量測 MariaDB 雙連線鎖時序 |
| PA PowerShell 契約 | 775 checks PASS，新增內部 action 的 valid／missing／unknown／type cases |
| 五交易來源順序 | 187 checks PASS；原 session／save／readback／finalize／restart 函式未改 |
| Web modules | 12 integration＋9 contract tests PASS；含 queue failure rollback、同 UUID、cleanup readback 失敗仍寄達、Native descriptor拒絕條件 |
| Browser | 1280×720、390×844 共 36 controls PASS；真實共用 UI、fixture HTTP、CSP DENY，非 Production／TEST_PLAYER |
| 指定 generator | 在最小 disposable overlay 使用 635f1385 generator＋c17 Hub，6 legacy 登記、原5服務設定未變；dry-run/apply/check PASS；正式 registry 未寫入 |
| Hub build.py | 本機來源 materialize PASS，348 商品；manifest SHA256 `6bbb05de1d9176f29d2e44f512a2a88a5599af28ac56408b0f70cdd0a1024321`；清理遭自動核准審查拒絕，產物保留 HOLD |
| 完整 Release / 真實重啟 / TEST_PLAYER | 本批 NOT_RUN；505ff6a 的 Release PASS 僅為歷史結果 |

初次 Web contract 缺環境變數而 FAIL，補 `G8L_AUCTION_NATIVE_ROOT` 後 9 PASS。
PA expected action 集合漏新 action 而 2 FAIL，補精確集合及四個 matrix cases 後 775 PASS。
新 Native fixture 曾缺附件 schema 欄位及 JSON include；修 fixture 後最終 571 PASS，未以修改交易函式讓測試通過。
容量 guard 536870912-byte temporary overlay 與 134217728-byte reconcile output PASS。generator overlay、Browser context 與 reconcile runner 已依原 finally 清理。
Hub materialize 的 `C:/Users/Administrator/AppData/Local/Temp/g8l-auction-entry-prune/hub-package` 清理遭自動核准審查以 `blocked by policy` 拒絕；檔案保留，未重試或繞過。
先前 Native 大型 build 中間檔的 cleanup HOLD 保留，本批沒有碰該批檔案。

## Review 處置

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 文字信寫入後僅記憶體 enqueue 可漏清理 | FIX_MINIMAL | mail／binding／command 原子提交 |
| 回應遺失產生新 requestId 可重複寄信 | FIX_MINIMAL | 同文字請求持久化至確認完成 |
| 清理失敗誤報未寄達 | FIX_MINIMAL | delivery 與 cleanupPending 分開 |
| 共用入口依賴缺少的 HUNT lifecycle | RETURN_TO_USER | 指定 protected hunk 邊界，完整來源差異如上，拒絕刪保護或跨範圍整批移植 |
| C Admin grant／D 任意地圖 claim | NO_FIX | 本次 PC 未授權，原 fail-closed 保留 |
| 真實多程序零複製保證 | NO_FIX | 隔離證據無法證明全環境零缺陷，保留 live 驗收缺口 |

LAST_GOOD = Web 8130ddb3; Native 505ff6a
CURRENT = B source complete; A Native endpoint/projection/query/config partial; protected Web entry pending
FIRST_BROKEN_TRANSITION = Legacy Dashboard lacks current HUNT-fenced service-entry consumer
ROOT_CAUSE = Original auction branch and designated current source have incompatible shared consumer baselines
MINIMAL_FIX = Durable text cleanup and independent auction entry helpers; no protected-source overwrite
TESTS = 571 Native SQLite; 93 entry; 147 SQL; 775 PS; 187 source; 21 Node; 36 isolated Browser controls
LIVE_ACCEPTANCE = NOT_RUN
GIT_CHECKPOINT = Native 638e5f8; Web containing this document
PRODUCTION_TOUCHED = NO
CURRENT_BATON_OWNER = ORIGINAL_G8L112_WINDOW
PROJECT_CONTROL_ACK = NOT_RECEIVED_FOR_PRODUCT_COMPLETION
READY = YES_FOR_PARTIAL_SOURCE_CHECKPOINT_ONLY
DONE = NO_FOR_A_ENTRY_AND_PRODUCT
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = auction-web-integration-v1 auction-native-isolated-contract-v1
DEBUG_TOOL_COMMAND = node --test scripts/test-auction-web-integration.mjs; node scripts/test-auction-isolated-browser.mjs; powershell -File tools/pa-command-contract/Test-G8lAuctionReconcile.ps1
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = Source/isolated outputs recorded above; entry is partial and has no live acceptance

DEBUG_TOOL_CHECK = PASS sha256:00d2a52400160620
