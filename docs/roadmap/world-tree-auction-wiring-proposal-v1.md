# G8L-112 拍賣場最小接線提案

2026-10-08。回應 `PC9_AUCTION_B6B90_SOURCE_RECEIVED_20261008`，原拍賣場視窗保留 owner。
本文件為具體待採納提案，沒有新增 Native 指令、修改准入、執行 SQL 或部署。
`b6b90b7afde5d03249c15c1c00c50419738847fe` 是來源里程碑，沒有 Product Done ACK。

## 範圍卡

- 原始需求：查證目前世界樹 generator checkpoint，列出 AUCTION 入口、prune、Admin transport、任意地圖領取的最小接線與交集。
- 驗收：每項有既有符號、產品來源、精確路徑與限定測試；保留五個交易；一份可供 PC 採納的方案。
- 問題等級：正確。最小解：唯讀核對 Git objects、函式與契約，使用現成傳輸，不重建服務框架。
- 明確不做：本輪不施工 proposal 中的 action／grant／gate，不改 Production、SQL、service、lease、release ref，不重製影音。
- 規模：一份提案約 160 行，加交棒文件連結。產品與權限調整僅列待採納，不藉文件自行生效。

## 已核對來源

| 來源 | 精確 checkpoint 與意義 |
| --- | --- |
| Auction Web | `b6b90b7afde5d03249c15c1c00c50419738847fe`，目前原工作視窗 HEAD，既有來源接線及隔離測試 |
| Auction Native | `505ff6a73cb8a36ed54ecec1877323d1700c7c50`，`C:/Users/Administrator/.codex/worktrees/g8l-auction-native`，本輪未修改 |
| World Tree generator | `scripts/world-tree-service-gen.mjs` 最後修改 `999819fd4ffd69d844f8d353f032e8a3f27806ce`；已包含於下面 G106 checkpoint |
| G106 Web 整合 | `635f1385bb1ce728222523aeb099a0e028d6e0ba`，base `0b5eedd68fc673effeadc2b19625efa951040c0c`，`C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007` |
| Native 後繼整合 | `244e22974690e55cdc531dd5cecb79b56abe8461` 已含 generator endpoints、五服務、same-Hub 直開與 G112 supply；G105 `44ec3ba1c203b8c00eaba103e3599ab7ef37c7b5` 包含它 |
| Native root 差異 | canonical source 目錄 HEAD `18e7572ba0b2bfe7263193a043fb30bde0af2206` 未包含 `244e229`；目錄名稱不能替代 successor source adoption |

上表是 Git 來源證據。正式發布採用 SHA 仍由唯一 release owner 決定；本輪沒有查證或更動目前 Production deployment receipt。
G106 的 `world-tree-ui/web-batch-proposal.json` 是 non-executable proposal，不能當部署 manifest。

**更正舊 checkout 結論**：世界樹 generator、`.agents/skills/world-tree-service-npc/SKILL.md`、`dashboard/mobile-nav.js` 全部存在於 `635f1385`。
該版 `world-tree/registry.generated.mjs` 登記五個 `WORLD_TREE_LEGACY_KINDS`，模板服務陣列為空。
`service-entry-contract.mjs::SERVICE_KINDS` 與 Native `service_entry_kind_valid` 已包含 CARD_SYNTHESIS、JOB_CHANGE 及 generated endpoints；AUCTION 尚未登錄。

## 產品授權及保留線

依 [產品決策](world-tree-auction-mail-v1.md) 的「入口」「郵件」「防複製設計」，以及 [交棒文件](world-tree-auction-handoff-v1.md)：

1. 使用者要求世界樹內直接開啟，其他地圖先傳送與播放動畫；不需要觸碰 NPC。這授權接通入口，沒有授權改寫五個 session 交易。
2. 信件上限 100、保護星號及未領附件、自動清理由 Native 負責；文字信只收文字，PA 玩家寄信白名單維持不加入。
3. 管理員可發獎勵，必須記錄操作者與 requestId；玩家不能上傳附件內容。
4. 郵件章節寫「任何地圖收信、領取與寫信」，防複製條款第 5 點寫「每次 Native 變更重新確認 g8l_hub」。兩條相互衝突。既有五動作 gate 保持，任意地圖 claim 單列待 exact adoption。
5. 上架／直購／建收購／填單／claim 的 intent、session mutation、save/readback、finalize、restart reconciliation、容量與 UID hold 均不因入口接線改變。

## A. AUCTION 世界樹入口

### 現存路徑

- Web：`dashboard/service-entry.mjs::registerServiceEntry` → `service-entry-session.mjs::ServiceEntrySession.enter` → 既有 ownership command endpoint，`serviceKind=AUCTION`。
- Native 後繼：`persistent_agent.cpp::service_entry_kind_valid`、`service_entry_npc_valid`、`resolve_service_entry`、`process_service_enter`、`tick_service_entry`。
- 端點：`persistent_agent_service_hub.hpp::endpoint / endpoint_position`；`tools/shared-service-hub/hub.json` 登記固定端點。same-Hub 已有 `HUB_DIRECT`，跨圖沿既有合法落點及傳送限制。
- Web 入口成功仍需 CONFIRMED receipt、controller freshness、相同 revision 與 `/api/auction` service descriptor。現有拍賣查詢只有 `/api/auction/snapshot`；不能只加按鈕後導向 live.html。

### 建議最小方案，待 PC 採納

以既有 `LEGACY_MANUAL` + `fee.status=EXTERNAL` 登記拍賣場，沿用自有交易與封版 UI。
generator 執行 registry／ID／位置漂移檢查；入口按鈕、service binding 依另外五服務的 manual 路徑接入。
這是「generator 登記 + 手動服務入口」的明確適配，請 PC 採納後施工。原 priced-command-service 模板只支援單 action、固定正數費用，不能填假費用，也不能套用到購買／退款／claim。
Native 新端點名稱提議 `G8L_HubAuction`；位置、sprite 從現有 Hub 空格及授權 NPC 常數選定後由 generator 檢查。尚未把提議名稱或位置當已存在端點。

限定路徑：

- Web 新 `ops/ro-stack/world-tree-services/services/auction.json`，重新生成 `ops/ro-stack/dashboard/world-tree/registry.generated.mjs`，不手改 body hash。
- `ops/ro-stack/dashboard/service-entry-contract.mjs` 的 kind／readiness mapping；`service-entry.mjs` 的 title；`auction-shell.mjs` 的 register binding。
- `ops/ro-stack/dashboard/index.html` 的世界樹第六服務及既有郵件入口；`mobile-nav.js` 的 mail icon／更多徽章，保留 G108 排列與 dock 行為。
- `ops/ro-stack/auction-service.mjs` 及 `dashboard.mjs` 增加 entry snapshot consumer，讀 Native 合法服務投影，提供 service-entry 期待的 `services` 描述，不由 Web 偽造 NPC ready。
- Native：`tools/shared-service-hub/hub.json`、`npc/custom/g8l_service_hub.txt`、`src/map/persistent_agent_service_hub.hpp`、`src/map/persistent_agent.cpp` 的上述 entry／服務投影符號；`conf/persistent_agent_commands.json` 的 service_enter kind 契約。修改 Native hub 產物須跟隨既有 build.py 流程。
- 若 generator 重跑要求更新其管理 index blocks／generated Native registry，只接受 dry-run 列出的精確差異；不加入新框架模式。

驗證：generator dry-run/check、Native endpoint／entry fixture、舊五種服務回歸；AUCTION 同 Hub 遠離 NPC 直開、跨圖合法傳送、受限地圖拒絕、舊 revision／重複 commandId／動畫關閉後原命令 readback。Browser 桌機及 390×844，入口 READY 前不可交易，郵件更多徽章可見。固定五交易測試在實際 Native 整合改動後重跑。

## B. 玩家文字信的 Native prune

現存函式是 auction `g8l_auction_state.cpp:699::prune_mailbox`，內部 `prune_mailbox_rows` 在條件 DELETE 再檢查星號與未領附件。
Web `auction-web-store.mjs::sendText` 先在同一 transaction 寫信與 `web_auction_text_request`，再呼叫注入 callback；`auction-service.mjs` 未注入，所以實際送信 fail closed。
既有 Native queue loader 只取契約 admitted actions，每次上限 32，沒有 resident JOIN；可沿用給 DB-only 工作，不能套上角色必須在線的 session dispatcher。

建議採納一個內部 prune action，沿現有 `persistent_agent_command`，不新增 daemon、HTTP server 或玩家附件權限：

1. Web 寄文字信 transaction 同時寫入清理 command，命令綁定已提交的文字信 requestId、sender char 與 recipient；UUID 保存在既有 text receipt。不能先寄完才只在記憶體 enqueue。
2. Native 專用 dispatcher 重新讀 `web_auction_text_request` 的 committed receipt，檢查命令 ID、發件身分及 recipient membership。只接受該 durable text request 授權的信箱，輸入沒有 mailId、附件或 SQL。
3. 綁定成立才呼叫原 `prune_mailbox`；沒有可刪信是成功，允許保護信超過 100。重播只做同一保護式清理，沒有再次寄信或發物。
4. command 收據單獨標示清理結果；文字信寄達與 cleanupPending 分開。失聯可查同一命令，Web 不把清理失敗描述成未寄達。

新 action 名稱及驗證契約仍為 proposal。它不加入公開 ownership action allowlist，不使用玩家要求去 mint Admin grant。
限定改動：`auction-web-store.mjs`、`auction-service.mjs`、`dashboard.mjs` 的注入點；Native `conf/persistent_agent_commands.json`、`persistent_agent.cpp::process_commands` 的專用 dispatch、`g8l_auction_state.cpp/.hpp` 的 request binding／收據接點；既有 SQL schema 不在本輪套用。
驗證：離線 recipient、同 request 重送、寄信 commit 後程序中斷、Native 清理後回應遺失、偽造 recipient／commandId、全部保護信、並行星號、不能刪未領附件。原 sendText 每日限額／公會長／純文字規則全部保留。

## C. Admin 獎勵

現存 DB-only 函式 `g8l_auction_state.cpp:705::admin_mail_send(const AdminMail&, uint64)` 已有 requestId replay、附件身分、UID 檢查、流水與清理；註解明定 caller 認證 Admin。
可重用權威：G106 `dashboard.mjs::adminActorFromRequest`、`adminRecoveryTransportContext`、`grantNativeQuarantineRecovery` 所使用的 `web_admin_sessions` 短效 Native grant；`dashboard/admin-quarantine-recovery.mjs::authorizeAdminRecovery` 的 origin／support boundary；Native `persistent_agent_state_admin_session_active` 與 `process_quarantine_idle_recovery` 的 grant 檢查模式。
這些 grant 是後端命令授權，不是另建 Browser login。現有 grant helper 含 DDL，本提案不直接呼叫它來偷偷建表；正式 schema 先走既有 migration 准入。

建議新增專用 Admin mail command，沿原 queue：Admin host 或受認證本機 transport → 短效、限定用途 grant → Native dispatcher → 原 `admin_mail_send` → 原 command receipt／ADMIN ledger。
Native 執行時檢查未撤銷、未過期及 mail 用途，操作者從 durable grant 取得；Browser 不能指定 operator、uniqueId、item_json 或 senderKind。
獎勵只送可驗證的 itemId／amount 或 Zeny 意圖，由 Native item_db 建立合法物品身分及 UID；先限乾淨物品，任意精煉／插卡／隨機屬性發獎不納入本包。
原 grant 支援的 actor 可超過 `AdminMail.operator_name` 現有限制 30 bytes，接線時必須明確拒絕超限或採既有穩定 actor ID；不得截斷造成操作者碰撞。此項無 live 事故數據，來源是已核對的欄位契約。

限定改動：Native `conf/persistent_agent_commands.json`、`persistent_agent.cpp` 專用 dispatcher、`persistent_agent_state.cpp/.hpp` 的限定用途 grant reader；Web 新 `ops/ro-stack/auction-admin-transport.mjs` 與 `dashboard.mjs` 受認證 Admin route／grant／audit hunk。沿用 `admin_mail_send`，不改五個 session handlers，不擴張一般 Player API。
驗證：Player host、support、無認證、過期／撤銷／錯用途 grant 全拒絕；操作者偽造、同 request 不同 payload、離線收件人、回應遺失、已有 UID、mail＋ledger 守恆。TEST_SUPERUSER fixture transport 不作正式發獎路徑。

## D. 任意地圖領取

現況精確限制：auction `persistent_agent.cpp:1885` 固定 `request.target_map=g8l_hub`；`process_auction_service` 仍進原 `process_service`；`tick_auction:13689` 在 APPROACHING 再查 Hub。
`auction_admission:13474`、`auction_claim_all_admission`、`auction_execute`、`tick_auction` 的 WAITING_AUCTION_SAVE 及 `restore_auction` 共同保護附件移動。
只改 Web 顯示或移除單一 Hub 比對不能完成任意地圖 claim。

本包保留現行 gate。若 PC 明列採納，另由 Native 交易 owner 做 claim-only 目標／准入適配，仍禁止移動中、戰鬥／死亡、其他 active service、過期 revision 或未結 intent 領取；其餘四交易仍只限 Hub。
限定檔案為 `persistent_agent.cpp` 的 claim payload／dispatch／APPROACHING gate 與 `tools/pa-command-contract/auction-source-harness.mjs`、Native fixture；Web 只改對應 capability／提示。
驗證需包含非 Hub idle、claim 前後跨圖、存檔中斷、超重／滿格／Zeny 上限／20 附件、重領，以及其餘四交易在非 Hub 拒絕。不得改 intent→session→save/readback→finalize 順序來簡化。

## Owner 與 hunk 交集

| 範圍 | 已確認交集／處理 |
| --- | --- |
| Auction 505ff6a 與 Native 244e229 | common base `2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1`；共同改 `tick_service_entry` 的同圖／approach hunk、`persistent_agent_state.cpp::service_entry_admission`。另在 attach、activate_service_runtime、process_commands、service tick、char-ready 有相鄰新增；須逐 symbol 整合，不能整份覆蓋 |
| G105 44ec3ba | 已含 244e229；相對 244e229 的相關差異只在 `persistent_agent_combat_observe_kill` 與 `persistent_agent_combat_record_event`。AUCTION entry 沒有同 hunk，仍需保留其 drop／kill 日誌修改 |
| G106 635f1385 | 8 runtime 檔中 `service-entry.mjs` 與本方案同檔；`service-entry-session.mjs` 以現版為底，保留 mount-before-ready 與 local pending；其餘六個商人／精煉／倉庫／合成／轉職 UI 檔不改 |
| G108／G106 首頁 | `index.html` 世界樹 portal、`mobile-nav.js` icon／更多與 dock 為既有 UI，必須把 auction／mail 精確 hunk 接到所採 baseline，不能用舊 index 蓋掉 |
| HUNT 2cbd7d2 | 對本提案的 index／Dashboard／service-entry／mobile-nav 比對無差異；不因此宣稱所有後續排隊來源無衝突 |
| 資產 owner | 舊 checkout 的 items／equipment／equipment-classification 是 untracked；635f1385 已 tracked items／equipment，該版 resolver 尚未引入 equipment-classification。必須採來源 owner 的整套 resolver＋index 契約，不把本機 untracked 索引盲目 commit |

建議先由 PC 選定同時包含 G106／G105／G112 所需能力的 source baseline，再在原 auction 工作線精確整合；不 whole-branch cherry-pick、不改 refs、不改其他 owner 的 dirty tree。
新 Native action 與 grant binding 屬本提案的明確待採納項；本輪不以 UI 交棒授權自行改 security contract。

## T5 獨立證據與驗證界線

重新呼叫現有 `buildAuctionAssetRecord`，只讀 `C:/Users/Administrator/Pictures/ROIMG/auction-sins`，與已提交 `docs/project-control/world-tree-auction-v1-private-assets.json` 整份比對一致。
22 檔，51,926,082 bytes；tree SHA256 `67f45d8dd6640620b4723bb404eaa2bae132cf0564794070c0d390679c4b1cc1`。包含星期、首曲、七首循環與 gain 檢查。沒有副本、轉碼、上傳。
`MEDIA_DECODE=NOT_MEASURED`，`REDISTRIBUTION_LICENSE=NOT_VERIFIED`；中央卡片效果／洞數仍以 resolver 的已准入來源為準。
本輪只改文件，不重跑前輪 18 Node／32 isolated Browser 或 Native build；上述測試留作 b6b90／505ff6a 歷史基線。實際新 wiring 的測試尚未執行。

## Review 與交付

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 舊 checkout 缺檔被當 generator 不存在 | FIX_MINIMAL | 以 635f1385／999819fd Git object 更正來源，歷史報告及其 digest 保留 |
| 固定費用模板套用到七操作拍賣 | NO_FIX | 採既有 LEGACY_MANUAL 提案，無來源要求重建 generator |
| Native entry／prune／Admin 新接線 | RETURN_TO_USER | 按 PC 要求交付這一份可採納提案；原 owner 不變，尚未施工新 action／grant |
| 任意地圖 claim 與 Hub gate 衝突 | RETURN_TO_USER | 需 exact adoption 與 Native 交易 owner，先保留五操作 admission |
| 音影片重製／全量重跑舊測試 | NO_FIX | 本輪無素材與執行程式差異，精確 hash 比對已滿足 provenance 範圍 |

CURRENT_PHASE = MINIMAL_WIRING_PROPOSAL_READY_FOR_PC_ADOPTION
CURRENT_BATON_OWNER = ORIGINAL_G8L112_WINDOW
LAST_CONFIRMED_GOOD = Web b6b90b7; Native 505ff6a; current generator located in G106 635f1385
FIRST_BROKEN_TRANSITION = AUCTION kind not registered in current successor; prune/Admin callers not connected
MINIMAL_FIX = Proposed reuse of service entry, existing command queue, Native functions and scoped Admin grant
TESTS = Read-only Git symbol/ancestry/hunk inspection; private asset record exact match 22 files
LIVE_ACCEPTANCE = NOT_RUN
PRODUCTION_TOUCHED = NO
READY = YES_FOR_PROPOSAL_REVIEW_ONLY
DONE = NO_FOR_PRODUCT
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪只查證 pinned Git source 與寫接線提案，未修改 runtime 或執行 control-flow 驗收。

Native build 中間檔清理沿用原 HOLD；先前自動核准審查以 blocked by policy 拒絕批次刪除，本輪沒有重試或繞過。

DEBUG_TOOL_CHECK = PASS sha256:18cdacb906f98907
