---
name: world-tree-service-npc
description: 在 terminal-arpg 新增或修改世界樹（g8l_hub）功能 NPC（商店、兌換、拆卡、卡片合成等收費服務）時使用。以設定檔與 world-tree-service-gen 產生 NPC 腳本、Native 端點表與 Web 註冊；同類 NPC 只加設定，新服務類型才產生 handler 骨架。不負責部署、reload、重啟或定價。
---

# 世界樹功能 NPC 模板

目的：新增世界樹收費服務時，重用既有入口、交易紀律與 UI，不再每一位從零開發。

## 何時使用

- 在世界樹新增一位服務 NPC，或替既有服務類型再加一位 NPC。
- 新增一種服務類型（例如拆卡），需要 handler 骨架與 Native 實作清單。
- 修改世界樹服務的名稱、位置、對話、費用狀態或開放狀態。

不適用：MERCHANT／REFINE／KAFRA／CARD_SYNTHESIS 的交易邏輯。它們以 `LEGACY_MANUAL` 登記，只參與 ID 與位置衝突檢查；交易仍由原工作線維護。

## 先讀

1. `AGENTS.md` 的 World Tree Service NPC 規則。
2. `ops/ro-stack/world-tree-services/services/*.json`：正式設定（現況）。
3. `references/config-reference.md`：欄位、錯誤碼、輸出檔。
4. Native：`tools/pa-command-contract/ServiceEntryNativeContract.md`（入口）、`tools/card-economy/README.md` 的三池合成段落（收費交易的參考實作）、`tools/shared-service-hub/README.md`（Hub 打包）。

## 三層責任

| 層 | 負責 | 不做 |
| --- | --- | --- |
| 設定（`world-tree-services/*.json`） | serviceId、npcId、名稱、外觀、位置、對話、費用狀態、開放狀態、handler、params | 交易邏輯、價格計算 |
| Native（rAthena PA） | 身分、資格、物品、Zeny、容量、負重、結果、冪等收據、重啟隔離；端點與費用讀自產生的端點表 | UI |
| Web（`dashboard/world-tree/`） | 選擇、費用預覽、確認、處理中、揭曉與跳過、錯誤、待核對；送出意圖並核對收據與回讀 | 決定費用、結果、獎勵或合法性 |

前端鎖按鈕只是體驗。重複扣款與重抽的保障來自 Native 的 commandId CAS 與收據；Web 從不自動重送。
`RESULT_UNKNOWN`、無法核對的成功收據或尚未完成的權威回讀維持 `PENDING_VERIFICATION`，保存原 commandId。
已記錄結果含糊的請求，即使後續回報普通 REJECTED 也不解鎖；只有同一請求的有效收據與回讀完成才結案。

## 選擇模板

1. 同類 NPC（handler 已存在且 `status: 'READY'`）：只新增一份設定檔。核心、UI、Native handler 全部共用。
2. 新服務類型：在設定寫新的 `handler`，執行產生器。它只在 handler 不存在時建立骨架（Web contract、Web UI、測試、Native 標頭），已存在的檔案一律不覆蓋。骨架狀態為 `SKELETON`，產生器拒絕把它設為 ENABLED。
3. 特殊畫面：handler 的 `renderSelection` 自己畫內容區；外框、費用、確認、揭曉與錯誤仍由共用 `ui.mjs` 提供。

參考實作：`handlers/item_exchange.mjs`、`handlers/item_exchange-ui.mjs`（交出指定物品 + Zeny，由伺服器決定結果）。

## 使用者需提供的最少資訊

serviceId、NPC 顯示名稱（英數，≤23 bytes）、分頁標題、位置、外觀、對話、服務類型、費用（Zeny 或「待定」）、所需物品與數量。缺費用時一律 `fee: {"status": "PENDING"}` 與 `open: "DISABLED"`，不自行定價，不開免費服務。

## 指令

在 terminal-arpg 根目錄執行；Native 指向隔離的 Native 工作目錄。
固定順序：建立／修改設定 → dry-run → 檢查預期註冊差異（`--json` 可讀 plan 的 content）→ `--execute`
→ 檢查 `git diff` → `--check` → bounded tests → 交付部署檔案白名單與證據。同類第二位 NPC 不建立新核心。

```text
# 預設 dry-run：列出 CREATE / UPDATE / NOOP / SKIP_EXISTS / CONFLICT 與 MANUAL 步驟
node scripts/world-tree-service-gen.mjs --native-root <native>
# 套用
node scripts/world-tree-service-gen.mjs --native-root <native> --execute
# 檢查已提交的輸出是否最新（CI 用；過期 exit 1，錯誤 exit 2）
node scripts/world-tree-service-gen.mjs --native-root <native> --check
# 測試服務只在 test profile 與額外目錄；Native 輸出寫到沙盒
node scripts/world-tree-service-gen.mjs --profile test --services <dir> --native-root <native> --native-out <sandbox>
```

Dry-run 範例（兩位同類 NPC 加一個待定價服務）：

```text
  service exchange_test_a  kind=EXCHANGE_TEST_A handler=item_exchange OPEN TEST_ONLY
  service exchange_test_b  kind=EXCHANGE_TEST_B handler=item_exchange OPEN TEST_ONLY
  service card_removal     kind=CARD_REMOVAL    handler=card_removal  DISABLED PRODUCTION
  UPDATE      FULL        web:.../world-tree/registry.generated.mjs
  UPDATE      BLOCK       web:.../index.html#tabs
  CREATE      CREATE_ONCE web:.../handlers/card_removal.mjs  (NEW_HANDLER_TYPE card_removal)
  SKIP_EXISTS CREATE_ONCE web:.../handlers/item_exchange.mjs
  UPDATE      FULL        native:src/map/persistent_agent_service_hub_registry.generated.hpp
  UPDATE      FULL        native:npc/custom/g8l_hub_services.generated.txt
  MANUAL      NATIVE_HANDLER card_removal: implement the 5 steps ...
  MANUAL      DEPLOYMENT_ONLY exchange_test_a: add G8L_WtExchangeA to PersistentAgentServiceNpcAllowlist ...
```

## 註冊與衝突

產生器在寫入前檢查：serviceId／npcId 重複、與既有 NPC 腳本的 npcId 衝突、Hub 地圖邊界、與其他 NPC／接近格／抵達區的格子衝突、分頁 ID 與 `/api/<kind>` 路由衝突、外觀常數存在、LEGACY 設定與 `hub.json` 漂移、費用規則、handler 契約。受管理檔案帶 `@generated` 標頭與 body hash；被手改即回 `CONFLICT_MANUAL_EDIT`，不覆蓋。任何錯誤時不寫任何檔案。

## 新服務類型的人工步驟

產生器列出的 `MANUAL NATIVE_HANDLER` 依 Native 骨架標頭的 5 步完成：指令契約、parse、同 tick 驗證後才變更、CAS 收據欄位、重啟標 UNKNOWN 不重放。收據至少含 `operation, commandId, npcName, targetMap, zenyCost, zenyBefore, zenyAfter, inventoryGenerationBefore, inventoryGenerationAfter, resultingRevision`；共用核心據此核對，`zenyCost` 必須等於設定費用。Web handler 實作 contract 六個函式後把 `status` 改為 `READY`。

## 測試與交付

```text
node scripts/test-world-tree-service-gen.mjs --native-root <native>      # 產生器 16 項
node scripts/test-world-tree-service-core.mjs                            # 核心／控制器／伺服器掛鉤
PLAYWRIGHT_MODULE=<playwright> node scripts/test-world-tree-browser.mjs --output <dir>   # 隔離 fixture 桌機＋手機
WORLD_TREE_FIXTURE_PUBLIC_ROOT=<canonical Web public> PLAYWRIGHT_MODULE=<playwright> node scripts/test-world-tree-real-app-browser.mjs --output <dir>
python -B tools/shared-service-hub/run_generated_registry_test.py --registry <hpp> --output <dir>   # Native 端點表
```

新 handler 另補自己的 contract 測試（骨架已產生 `scripts/test-world-tree-handler-<id>.mjs`），涵蓋選擇、收據、回讀、拒絕原因。交付時分開報告 SOURCE／SYNTHETIC／BROWSER_FIXTURE／LIVE；fixture PASS 不等於玩家驗收。
實際首頁 fixture 沿用提交的 index.html 與 app.js，mock authority 只存在 loopback 程序；素材從 canonical Web public 唯讀供應。
它要求首次登入、服務入口、重新整理後還原均完成，FAIL 需保存 evidence.json，不能以元件 Browser PASS 代替。
測試副本與嘗試上限依 Storage Growth Containment；額外驗證先保存容量計畫。

## 部署邊界

產生流程只改原始碼與產生檔。以下屬部署或 runtime，必須走既有治理流程，不得混入：

- 把 npcId 加入 `PersistentAgentServiceNpcAllowlist`、載入 NPC 腳本、map-server reload 或重啟。
- Native binary 替換、Dashboard 部署、正式費用上線。隔離來源的編譯／link 是 source 驗證，可獨立執行。
- 任何 Production 路徑；產生器拒絕含 `ghost-island-production` 的 root。

部署交付白名單列出實際生成的 registry、NPC 腳本、index 三個管理區塊及首次新增的 handler 檔案，
附來源 SHA、設定／模板版本、dry-run 與 check 輸出、各層 PASS／FAIL／NOT_RUN。部署 owner 另做准入，產生器不部署。

## 卡片合成對接

卡片合成由其工作線維護（Native `service_card_synthesis`、Web `card-synthesis-*.mjs`）。它的收據已含共用核心需要的基礎欄位；要使用共用揭曉與跳過，從 `dashboard/world-tree/ui.mjs` 匯入 `revealResult(host, resultNode, {durationMs})`：結果節點先由已確認收據建立，跳過只結束動畫。本模板不修改卡片合成檔案。
