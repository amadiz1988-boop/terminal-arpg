# Merchant V1 權威交易接線交接

日期：2026-09-27。工作線：MERCHANT_REAL_TRANSACTION_AUTHORITY_V1。
狀態：BLOCKED_BY_NATIVE_CONTRACT。此 checkpoint 僅含來源稽核與交接，尚未交付可交易 UI。

## 路由與證據版本

- Web 工作樹：`C:\Users\Administrator\.codex\worktrees\merchant-ui-server-wiring-v1\terminal-arpg`
- 分支：`codex/merchant-ui-server-wiring-v1`
- 指定 Web 基準：`e4db1238fb76c34156deb155cdc41d03b3d695f3`
- Native 唯讀工作樹：`C:\Users\Administrator\source\ghost-island-rathena`
- 本輪 Native HEAD：`dd62c0d274c695e599e0757db55d817b96126e6c`，分支 `codex/m1-supply-policy-alignment-v1`。
- 本輪所讀 Native 五檔 status 無修改：`src/map/persistent_agent.cpp`、`persistent_agent_state.cpp`、`persistent_agent_state.hpp`、`npc.cpp`、`pc.cpp`。
- 使用者提供的 Production Native SHA：`2eae230904970c7368e1d1f8752bf4b1033cb2cd`。以本機 Git blob 確認此版本也使用 itemId 首筆販賣及扣物後 Zeny 增加檢查；未查驗 Production runtime。
- 沒有修改 Native、Production、玩家資料或其他工作線。

## 原型交接完整讀取

交接 authority：`C:\Users\Administrator\Pictures\ROIMG\商人\ro_style\商人UI設計與部署交接報告-20260927.md`。
素材清單：同目錄 `merchant-ui-assets-manifest.json`。
原型根目錄：`C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-v1\terminal-arpg`。

PROTOTYPE_SOURCE_FILES：

- `ops/ro-stack/dashboard/town-service-ui.js`：本輪 SHA256 `D10C4D067FE5A532D753AEF01D6FB660967E9F576628D1CFD0B741113C0CFA92`。
- `ops/ro-stack/dashboard/town-service.css`：本輪 SHA256 `B9662CF1C3977CB92D3F06BC93A7A66057E77C95481031231DD919A42BFD9E11`。
- 報告另列 `docs/CURRENT_STATUS.md` 為混合修改的現況紀錄，不作 Merchant 程式輸入。
- 既有依賴為報告列出的 `index.html`、`town-service-zones.mjs`、`town-service-fixtures.mjs`、共用 theme import 與 preview scripts。指定 Web 基準未追蹤 `ops/ro-stack/dashboard/town-service*`；不能整檔匯入混合其他服務的原型。

UI_ENTRY_POINT：`window.GhostIslandTownService.paintMinimap` → `startIntent` → `advance` → `openSurface` → SHOP builder `shopSurface(service)`。啟用條件為 `townServicePreview`。

CURRENT_SIMULATED_TRANSACTION_SYMBOL：`shopSurface` 的 confirm click handler。它無交易 request，固定寫入「預覽模式：交易尚未連接伺服器。」；依 fixture 價格計算 sum 大於零時呼叫 `merchantCheer`。商品、販賣清單、背包與 Zeny 均取自 `TOWN_SERVICE_PREVIEW`。未看到此 Merchant handler 修改背包或 Zeny，也未看到隨機決定 Merchant 成敗。

分類：layout、數量選擇、鏡頭、語音、關閉清理為 PRESENTATION_ONLY；fixture 作正式商品／價格／持有資料及 click 即播放交易成功效果為待移除的 INVALID_CLIENT_AUTHORITY。上述為兩類問題，未將其偽報為 AST 路徑計數。

DESKTOP_ACCEPTED_STATE：暖金半透明玻璃，商品左側、道具下方的 L 型配置，影片 cover，保留人物空間。報告驗證尺寸為 1280×900；本工作要求的 1440×900 尚未測。

MOBILE_ACCEPTED_STATE：520px 以下直向，640px 舞台，人物上方、清單中間、道具下方；16:9 全景，4.9 秒近景、6.7 秒退回，180ms 放大與 1000ms 退回。報告記載 390×844 觀察；本輪未重驗。

VOICE / ANIMATION：`merchantFilm`、`playMerchantVoice`、`merchantCheer`、`forgeSoundToggle`、`stopSurfaceMedia`、`video.merchantCleanup`。每次開店一段完整語音，影片獨立循環。後續只在權威成功後觸發 cheer，動畫完成不得定義成功。

## 素材核對及私有交付

以下三檔位於原型根目錄 `ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/`；本輪實際檔案大小及 SHA256 全數符合 manifest。沒有複製或提交二進位素材。

| 檔案 | Bytes | SHA256 |
| --- | ---: | --- |
| merchant-loop.mp4 | 1967036 | 53c10ee702ce0778d8e53213b30cb5ba27036b5a492daca1c7d7637f284a17d4 |
| merchant-poster.jpg | 205807 | 730388401eb4220eafb4debddf474bf407f4adb06092439643eb0aef06882690 |
| merchant-voice.mp3 | 802525 | 705d17b9933f8217fb10e540f245020e4bfd60a6ce6e758b298b7d400c8cd033 |

三檔需由私有資產 authority 封裝 promotion。素材解碼、影片 Range/seek、實際音訊輸出與新尺寸 Browser 驗收本輪 NOT_RUN。

## 現有契約及第一斷點

Web authority：`ops/ro-stack/dashboard.mjs::queueOwnershipCommand`，`getOwnershipCommand`。

既有提交：`POST /api/ro/agents/{charId}/ownership/commands`。
既有查詢：`GET /api/ro/agents/{charId}/ownership/commands/{commandId}`。
提交使用 `action`、`commandId`、`expectedRevision`、`npcName`、`targetMap`、`itemId`、`quantity`。
Web 已有角色擁有權、rollout gate、數量格式驗證、payload hash 及相同 command ID 衝突檢查。202 只代表排隊。

| 操作 | Native 執行鏈 | Zeny | Inventory |
| --- | --- | --- | --- |
| BUY | `process_service` → `parse_service_payload` → `execute_service` → `npc_buysellsel` → `npc_buylist` | `pc_payzeny` | `pc_additem`，寵物蛋另由 `pet_create_egg` |
| SELL | 同一 service 鏈 → `pc_search_inventory` → `npc_buysellsel` → `npc_selllist` | `pc_getzeny` | `pc_delitem` |

成功來源：`src/map/persistent_agent_state.cpp::persistent_agent_state_complete_service` 更新 CONFIRMED/resulting_revision。
失敗來源：`persistent_agent_state_fail_service` 更新 REJECTED/reason_code/resulting_revision。
讀回：Native `PersistentAgentLiveStatus.zeny`、`PersistentAgentLiveCharacter.inventory_generation`、`PersistentAgentLiveInventoryItem`；Web `readServerAgentReadModel` 所在讀模型段及 `serverAgentInventoryItems`。後者提供 inventoryIndex/inventoryGeneration/amount，沒有商店價格。

FIRST_BROKEN_TRANSITION 有兩層：原型 click 尚未送出 request；接線前的必要 Native 契約缺口如下。

1. **確切販賣身分缺失，FACT。** `PersistentServiceRequest` / `parse_service_payload` 未接收背包索引與世代。`execute_service` SELL 以 `pc_search_inventory(sd, itemId)` 選第一個同 ID 物品。UI 選定實例及 stale inventory 身分未跨此邊界。Web 在其他 item 指令已有 inventoryIndex/inventoryGeneration，商店分支只轉發 itemId/quantity。
2. **Native 商店 read model 缺失於所查契約，FACT。** `persistent_agent_state.hpp` 的既有 inventory/status/service-config exports 未提供當前 NPC 商品、折扣後售價及背包回收價。`PersistentAgentServiceConfig` 為 reset_npc/reset_npc_map/reset_stat_cost/reset_cost_currency/revision。實際 BUY 價格在 `npc_buylist` 從 `nd->u.shop.shop_item` 並經 `npc_shop_discount` / `pc_modifybuyvalue` 計算；SELL 在 `npc_selllist` 用 `pc_modifysellvalue`。Web fixture 不能替代此結果。此結論限定本輪追蹤的契約，沒有宣稱全專案不存在任何商店功能。
3. **失敗零異動不成立的來源分支，SOURCE INFERENCE。** `npc_selllist` 先 `pc_delitem` 再 `pc_getzeny`；`pc_getzeny` 在 MAX_ZENY 時將入帳截為零。`execute_service` 其後以 `zeny_after <= zeny_before` 回傳 SELL_CONFIRMATION_FAILED，`fail_service` 保存當下角色及 inventory。由此分支可推出：在已達 Zeny 上限且通過原生販賣驗證的條件下，物品已扣除仍回報失敗。這是程式控制流證據，未執行玩家交易，未主張已觀察 live 重現。
4. **原型多行確認與單物品指令不相容，FACT。** 原型 quantities Map 能同時選取多種商品；現有 service command 僅一個 itemId/quantity。逐行送出會違反一次意圖一個 request 並引入部分成交。需由 D 明確定義原生批次處理契約及其結果語義，或由產品 owner 明確收斂 UI 操作；本輪未自行改設計。

## D_NATIVE_HANDOFF

本段是待 D 審核實作的需求，新增欄位與 schema 尚未核定，不作既有 API 宣稱。

1. 在 `src/map/persistent_agent.cpp::PersistentServiceRequest`、`parse_service_payload`、`process_service`、`execute_service` 的 SHOP SELL 支線接入既有 inventory identity：inventoryIndex、inventoryGeneration 與 itemId 一致性。沿用 `refresh_inventory_generation`；接受時及真正執行前核對，失配於 mutation 前拒絕。保留 Supply 現有 caller 行為與 owner 邊界。
2. 在 `execute_service` SELL 呼叫 `npc_selllist` 前，處理零價格、Zeny 上限及選定物品合法性；來源已有 `m1_safe_sell_slot` / `m1_safe_sale_value` 可供 D 評估重用。不要把其 Supply 專用保護政策未經確認套給全部玩家交易。最終回傳拒絕須證明 inventory/zeny 均未異動，mutation 後對帳異常須與 mutation 前拒絕區分。
3. 以 `src/map/persistent_agent_state.hpp/.cpp` 既有 live projection 機制輸出 Native 商店 context、商品及實際角色價格；來源為 `npc.cpp::npc_buylist` / `npc_selllist` 相同權威邏輯。支援目前商人 NPC 是否在 allowlist、一般商店與 script-controlled shop 的適用範圍。UI 僅展示 read model。
4. 為原型多行購買／販賣保留單 command 意圖，由 Native 對選定清單完成驗證並重用 `npc_buylist` vector / `npc_selllist` list。D 需明定支援範圍及全單失敗零異動要求，禁止 Web 自建 rollback 或第二隊列。
5. 沿 `persistent_agent_state_complete_service` / `persistent_agent_state_fail_service` 明定結果與 projection freshness 關聯。以既有 commandId/resulting_revision/inventory_generation 為優先，讓 Web 等待對應 readback，並保留可稽核 before/after。目前 command 查詢只回 status/reason/revision/timestamps，不含前後數值。
6. D 提供 exact commit、核定 schema、source tests 與必要 migration 後，本工作樹續接 Web。上述為交接文件，尚未傳訊或另開 D 對話。

## 同視窗續作與 F 驗收

下一次從本工作樹及上述 FIRST_BROKEN_TRANSITION 續作，先讀 D 核定契約。按 Merchant capability 抽取原型 JS/CSS 與共用 helper，避免整份 town-service UI 帶入其他服務。保留上述視覺／素材，不重新審計 Farm、Supply 或其他服務。

Web 最小候選：Merchant presentation module、既有 ownership command transport adapter、權威 shop/inventory/zeny readback adapter、Merchant bounded tests、此交接文件。重用 commandId，送出前同步設 pending，延遲/斷線結果標示待確認並查詢同一 ID；關閉 UI 不取消已接受命令，重新開啟讀最新 authority，不能重播舊 intent。

測試起點：離線 component/contract fixtures；Browser 僅連隔離靜態 harness，測 presentation、request 次數、pending、late response、close/reopen。Harness fixture 回應僅證明 UI 契約，HARNESS_TRANSACTION 需真正 Native 權威證據。沒有 Test Acceleration，沒有額外遊戲 runtime，沒有正式玩家或 Production mutation。

F 在 source freeze、私有素材 promotion 及受控部署完成後，使用 TEST_PLAYER 與已授權 fixture：

1. 擷取同一玩家 Zeny、inventory index/generation/amount；一次商人意圖，記錄 commandId、最終 Server result、resulting_revision、權威前後數值及 Browser readback。
2. 製造合法可逆的資源不足拒絕；確認 Server 拒絕、Zeny/inventory 無異動及 Browser 正確訊息。補 Native source/harness 的上限 Zeny、stale identity、持有量不足、容量不足與 invalid merchant cases。
3. 1440×900 與 390×844 驗證入口、買賣頁籤、數量、單擊/雙擊/連點、pending、成功/失敗、讀回、關閉重開、語音、動畫與素材缺失降級。商人成功音只由 authoritative SUCCESS 觸發。

## 本輪驗收狀態

```text
LAST_GOOD = 交接報告的 LOCAL_PREVIEW_ONLY 設計；Atlas 記載歷史 Gate 2 BUY
CURRENT = 現有單物品 Native SHOP 指令可追蹤；完整 Merchant UI 契約未滿足
ROOT_CAUSE = preview 未接線；Native 缺少精確販賣身分、商店 projection 與多行意圖契約，SELL 失敗語義有 mutation 後拒絕分支
MINIMAL_FIX = 待 D 完成上述 exact Native 契約，再於本隔離 Web 工作樹接線
REPORT_READ = YES
SUPPORTED_TRANSACTION_OPERATIONS = 原型 BUY / SELL
MERCHANT_PROTOTYPE_IMPORTED = NOT_DONE
DESKTOP_VISUAL_REGRESSION = NOT_RUN
MOBILE_VISUAL_REGRESSION = NOT_RUN
CLIENT_TRANSACTION_AUTHORITY_COUNT_BEFORE = NOT_COUNTED；已記錄具體路徑
CLIENT_TRANSACTION_AUTHORITY_COUNT_AFTER = NOT_MEASURED；未修改原型
BUY_SERVER_AUTHORITY = npc_buylist，SOURCE_TRACED
SELL_SERVER_AUTHORITY = npc_selllist，SOURCE_TRACED_WITH_BLOCKERS
ZENY_AUTHORITY = rAthena pc_payzeny / pc_getzeny
INVENTORY_AUTHORITY = rAthena pc_additem / pc_delitem
TRANSACTION_RESULT_AUTHORITY = Native service command CONFIRMED / REJECTED
PLAYER_TRANSACTION_REQUEST_COUNT = NOT_RUN
DUPLICATE_SUBMISSION_ON_ONE_CLICK = NOT_RUN
MERCHANT_READBACK_IS_AUTHORITATIVE = NOT_WIRED
FAILED_TRANSACTION_AUTHORITATIVE_MUTATION_COUNT = NOT_MEASURED；source 分支已否定無條件零異動保證
ANIMATION_IS_TRANSACTION_AUTHORITY = 原型僅展示；正式接線 NOT_IMPLEMENTED
AUDIO_IS_TRANSACTION_AUTHORITY = 原型僅展示；正式接線 NOT_IMPLEMENTED
MERCHANT_DESKTOP_BROWSER = NOT_RUN
MERCHANT_MOBILE_BROWSER = NOT_RUN
SOURCE_CONTRACT = FAIL，缺口見上文
HARNESS_TRANSACTION = NOT_AVAILABLE，本輪未建置或啟動 Native harness
PRODUCTION_LIVE_TRANSACTION = NOT_RUN
NATIVE_CHANGE_REQUIRED = YES
D_NATIVE_HANDOFF = 本文件 exact symbols / contracts
PUBLIC_LICENSED_BINARY_NEW_COUNT = 0
FILES_CHANGED = docs/project-control/merchant-real-transaction-authority-v1.md
TESTS = 3/3 素材 bytes/hash 相符；Native source 與指定歷史 blob 比對；文件 diff 檢查
F_RECOMMENDED_LIVE_ACCEPTANCE = 上述三情境，待完整 source candidate
PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = 尚未實作；要求沿既有 PA authority 重用
READY / DONE = D_HANDOFF_READY / MERCHANT_NOT_DONE
EXPECTED = 一次 UI 意圖、Native 權威完整交易、失敗零異動及權威讀回
ACTUAL = 僅有單 item 指令；prototype 仍為 fixture，Native blockers 已定位
OWNER = D owns Native prerequisite；MERCHANT retains Web continuation；F owns eventual integration/deploy
NEXT_REQUIRED_ACTION = D 提供上述 Native 契約與 exact commit
```

Reference gate：rAthena Atlas topic 11、OpenKore Atlas SHOP_BUY/SHOP_SELL 與 project-last-good-map 已查閱。分類 ADAPT，保留 NPC authority、bounded intent 與 inventory/Zeny 確認。Atlas 為 2026-09-21 記錄，未當成當前 runtime PASS。OpenKore upstream pinned `51de1ddfc4449ae5217f6886de702f87ca934030` 本輪未另下載，REFERENCE_GATE=BLOCKED，PLAYER_FLOW_EQUIVALENCE=NOT_TESTED，CHANGE_APPROVED=NO。未修改 gameplay source。

CONTEXT_REPORT：僅使用指定隔離工作樹、報告列出的原型 exact files、canonical Native exact files。未掃描 C 槽、其他工作樹或 node_modules。初次 Native/Web 搜尋中壓縮 JSON 造成過量輸出，後續已改 exact ranges 及 max-columns；沒有依該截斷輸出作缺失判定。記憶 registry 查詢無 Merchant 命中，報告依據為本輪實際讀取來源。
