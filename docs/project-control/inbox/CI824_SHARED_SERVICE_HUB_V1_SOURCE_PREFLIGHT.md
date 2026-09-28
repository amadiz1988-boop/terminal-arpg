# 世界樹 Shared Service Hub V1：來源預檢與接續缺口

日期：2026-09-28。WORKLINE_ID = CI824_SHARED_SERVICE_HUB_V1。
Tracking：[G8L-27](https://linear.app/g8land/issue/G8L-27)。
本文件為來源預檢 evidence，從屬於 Git、既有治理契約及正式 release receipts。
本文件不提供 Baton ownership、PC ACK、部署或功能完成證明。

## 本次授權與結果

使用者本次附件已授權 Hub source + isolated validation，優先於工作卡較早的 Backlog 說明。
Production 由 F parent 保留；本輪未部署、finalize、rollback、清 lease 或建立交易。
Native source authority preflight = PASS，canonical Native 工作樹預檢時為 CLEAN。

```text
REPORT_TYPE = FINAL_RETURN
RETURN_DELIVERY = UNCONFIRMED
PROJECT_CONTROL_ACK_RECEIVED = NO
CURRENT_PHASE = SOURCE_PREFLIGHT / INTEGRATION_DEPENDENCY
MAP_INTERNAL_NAME = UNRESOLVED
MAP_DISPLAY_NAME = 伊格德拉希爾(世界樹)
SHARED_MAP = NOT_IMPLEMENTED
CHAT_PASS = NOT_TESTED
MERCHANT_PASS = NOT_TESTED_FOR_HUB
STORAGE_PASS = NOT_TESTED_FOR_HUB
REFINE_PASS = NOT_TESTED_FOR_HUB
RETURN_CONTEXT_PASS = FAIL_SOURCE_CONTRACT
MINIMAL_FIX = NOT_APPLIED
HUB_SOURCE_IMPLEMENTED = NO
BROWSER_ACCEPTANCE = NOT_RUN / REQUIRES_INTEGRATED_HUB
PERFORMANCE_BASELINE = NOT_MEASURED
PRODUCTION_TOUCHED = NO
READY_FOR_F_PARENT_INTEGRATION = NO
READY_FOR_F_PARENT_RECONCILIATION = YES
WORKLINE_DONE = NO
```

## 已核實的斷點

1. canonical Web 分支 `fix/post-exit-web-auto-v1`、HEAD `74b032cdb8d93a40fb3c9d802044eaa8cb1b4c72`。KRM service-entry 成果存在於同 repository 的 `0b231b5e`，包含 `service-entry.mjs`、session、contract、Heimdall adapter 及 frozen KRM 接線；尚未出現在此 canonical 工作樹。該 commit 是重用參考，沒有更換 source authority。
2. `ops/ro-stack/dashboard.mjs` 與 `ops/ro-stack/dashboard/app.js` 含本輪之前的 809 行新增、100 行刪除。不能以 F 檔案整檔覆蓋。新增 Hub 入口前須將適用 KRM hunks 與既有能力逐項對齊。
3. F「M1 KRM Service Release」仍在執行服務交替點擊、動畫重播及伺服器限流修正。其即時進度明示這三項工作。這與 Hub 的同圖服務切換及入口編排使用相同接線，需先取得不碰撞的接續基線與寫入範圍。本輪沒有向 F 傳訊或移轉 owner。
4. Native HEAD `101a46efb46c0c09e78d4c2db28742688eabed1e`：`src/map/persistent_agent.cpp:8079` 的 `resolve_service_entry` 仍先選 saved-town Merchant，之後只找 current-map Merchant；沒有固定 Hub resolver。
5. 同檔 `process_service_enter:8149` 的持久 rules 僅記錄服務種類、NPC 與目標地圖。`src/map/persistent_agent_state.cpp:2137` 的 `persistent_agent_state_complete_service` 在完成時清除 `target_rules`。這條路徑沒有保存 previous map/x/y、prior activity、resume permission，不能作為跨服務與重啟後的回程 context。
6. `tick_service_entry:11854` 只在距離 NPC 四格內選 ALREADY_NEAR。其餘情況仍能使用 `pc_setpos`，包括同圖遠端 NPC。Hub 同圖切換需明確選擇既有 bounded approach，保留原進度時鐘、deadline 與 retry budget。

FIRST_BROKEN_TRANSITION = service_enter intent -> fixed Hub resolution / durable return context。
另有 Web 前置整合與入口並行寫入邊界待核對；未將它們誤報為 ROUTING_STALE。

## 可重用證據與限制

- Native `tools/pa-command-contract/ServiceEntryNativeContract.md`：既有 service_enter 的 ownership、CAS、stop、合法傳送、arrival receipt、restart fail-closed 與 bounded walking。
- `docs/openkore-reference/reference-index.yml` 的 SHOP_BUY、KAFRA、SUPPLY_AUTOMATION；`docs/openkore-reference/supply.md` 的 pause、交易權威、bounded retry、保留需求與 return。其 SaveMap 主路徑已由本次固定 Hub 產品決策取代，實作驗收前保留舊路徑，不刪除一般 walking。
- `docs/rathena-reference/reference-index.yml`：MAP/MAPFLAG、KAFRA、STORAGE、SHOP。Native `npc/kafras/functions_kafras.txt` 的 F_KafStor、`npc/re/merchants/refine.txt` 的 refineui 與既有 PA 買賣／倉庫／精煉 bridge 保持交易權威。
- G8L-26 已接受研究；G8L-28 記錄 45 個條件來源 HOLD、5 組 marketshop 的 81 件商品排除、8 個非城鎮來源排除。候選數 348 並非正式准入數。
- CAT artifact：`C:/Users/Administrator/.codex/visualizations/2026/09/28/01a0e6d0-de27-7353-b984-5c60db183955/UNIFIED_TOWN_MERCHANT_CATALOG_V1.candidate.json`，來源 baseline `821fa657d14285e62fc765517cf26752d57a7665`。其候選包含 `NORMAL_PLAYER_ACCESS=UNVERIFIED`，須逐來源過濾和查核，不能直接作 runtime catalog。
- OpenKore reference、Quest Flow First 與 reuse 查核完成的是入口基線對照；Hub 地圖、目錄准入、聊天、跨服務與 return 的完整 gate 尚未通過。`OPENKORE_REFERENCE_GATE = BLOCKED_FOR_HUB_ACCEPTANCE`。未修改 gameplay source。

## 隔離驗證

在上述 Native HEAD 執行既有 `tools/pa-command-contract/test-service-entry.py`，編譯抽出的真實入口函式，world/SQL 邊界使用 doubles。

```text
TESTS = SERVICE_ENTRY 63 checks / 0 failed
EVIDENCE_LAYER = EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES
SOURCE_SHA256 = 1ca73f7e89be26a255b648addf458b91d856aaec9073ce0ed89e7635fcc3f8bd
GAME_RUNTIME_STARTED_BY_THIS_WORK = NO
TEST_ACCELERATION = NO
```

結果與編譯紀錄保存在本次 artifact 目錄 `C:/Users/Administrator/.codex/visualizations/2026/09/28/01a0e6ec-39a3-7a51-bbd0-5804ada2e6ba/service-entry-baseline/`。它們證明既有入口 component baseline，未證明 Hub 或真實 MariaDB/Player/Browser 行為。

2026-09-28T07:36:45Z 唯讀 process snapshot：Production login PID 35480、char PID 8520、map PID 54396，各一個；MariaDB PID 22792 一個；Dashboard process 一個；OpenKore process 零個。本輪未啟動、停止或修改服務。此快照不等於服務功能或效能驗收。

17 項驗收中：single-runtime process count 與 OpenKore=0 有當次快照；兩玩家同圖可見、聊天、無怪、PvP 關閉、禁止 AUTO_FARM、三項服務、同圖切換、頁面隔離、回程及 1440x900/390x844 Browser 均未驗收。players_on_map、map tick/CPU、service/chat/projection latency 全部 NOT_MEASURED。

## 原視窗接續所需的最小範圍

1. 核對 F 入口修正的 exact Web/Native checkpoint 與可用寫入範圍。保留使用者指定的 canonical Web/Native source；Web 依能力/hunk 整合，無法隔離才報 BLOCKED_BY_MIXED_FILE。
2. 決定並驗證可重現的 shared map 來源、walkable service positions、mapflags 與 NPC load chain；完成 G8L-28 正式准入 artifact。原城鎮 NPC 保持原內容。
3. 在既有 PA service_enter/transaction/state 路徑實作固定目的地、進 Hub 前持久 context、同圖 bounded approach 與合法 return。Browser 僅送服務意圖，等待 receipt/current readback，再 mount 原 frozen UI。
4. 從已合法的兩個 TEST_PLAYER 起點驗證；fixture 建立與玩家結果分開。Source/component 通過後由 F successor integration 完成真實雙玩家、服務交易、回程、桌機/手機 Browser 與效能基線。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A_NO_GAMEPLAY_CHANGE；接續必須沿用同一 PA/rAthena authority。
本次未建立或修改正式 Baton ledger；正式 ACK 仍待 Project Control。

## Context report

WORKSPACE_ROUTING_MATCH = YES。跨來源查核限使用者指定的 canonical Native、canonical Web 的 Git objects 與 G8L-26 明確 evidence artifact。沒有磁碟根目錄搜尋、sibling worktree 探索或未限定遞迴。前期 status／thread read 回傳過大，後續採 exact ranges、欄位選取及 compact wait snapshot。程式 source 零修改；本次 Git checkpoint 僅包含這份預檢紀錄。
