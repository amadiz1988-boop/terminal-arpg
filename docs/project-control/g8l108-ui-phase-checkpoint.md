# G8L-108 UI 階段來源交接點

PC 以 `G8L108-FUNCTIONAL-60502b2e-745504b9-20261003` 接受功能交接點後開始 UI 階段，
並追加卡片合成 UI 正式規則。本交接點完成世界樹入口、轉職畫面、卡片合成分階與一階批次，
以及 G24 還原修正的語意整合。G8L-108 整體仍未完成。

```text
JOB_POLICY_STATUS = CONFIRMED
FIRST_JOB_THRESHOLD = Base Lv 10 / Job Lv 10 (six ordinary first jobs)
SECOND_JOB_THRESHOLD = Base Lv 40 / Job Lv 40 (twelve ordinary second-job branches)
THIRD_AND_LATER = DISABLED / UNCONFIGURED
QUEST_TAB_REMOVED = YES; player-facing quest log retired, legacy DOM retained hidden for existing renderers
WORLD_TREE_TAB = G95 Quest slot renamed 世界樹; PC final IA: 9 top-level destinations, World Tree is the single service entry
MOBILE_NAV_CACHE_VERSION = /mobile-nav.js?v=g108-v1 (only changed JS asset bumped)
MOBILE_BAR_ORDER = 掛機 / 世界樹 / 道具 / 裝備 / 更多 (user decision 2026-10-03); desktop order unchanged
AUTO_FOCUS = any nav or World Tree service tap docks the panel bottom just above the nav bar, chat stays visible above; taller panels keep their title in view; 掛機 is not moved; short pages stay in place without padding
ASSET_VERSIONS = mobile-nav.js g108-v4, mobile-nav.css g108-v2, world-tree-portal.css g108-v2, card-synthesis-ui.css card-synthesis-g108-v3, job-change-ui.css g108-v3
WORLD_TREE_SERVICES = 商人 / 倉庫 / 精煉 / 卡片合成 / 轉職 in portal; generated template block moved into portal
JOB_CHANGE_UI = current job, Base Lv, Job Lv; legal Native branches only; one confirmation
ELIGIBILITY_UI = Native thresholds; Browser computes no eligibility
UNAVAILABLE_REASON_UI = "Base Lv 還需要 N 級" / "Job Lv 還需要 N 級" / "目前職業尚無可轉職職業"
CARD_TIER_UI = 一階／二階／三階 badges and colour; Tier 1 bulk button only; Tier 2/3 manual 3 cards, confirm each
CARD_TIER1_BATCH = Native batchCount 2..20, NORMAL only, one command / one receipt / one readback
DESKTOP_UI = ISOLATED_REAL_APP_BROWSER PASS (1440x900)
MOBILE_UI = ISOLATED_REAL_APP_BROWSER PASS (390x844), no horizontal overflow
G24_RESTORE_INTEGRATED = SEMANTIC_APPLY eb29e0b7 (service-entry session/view + tests); not merged wholesale
APP_JS_CHANGED = NO; G95 app identity pin unchanged
PRODUCTION_TOUCHED = NO
READY / DONE = UI_SOURCE_READY_FOR_PC_REVIEW / NO
```

## 產品行為

世界樹頁取代原「任務」頁，位於同一導覽欄位。依 PC 最終導覽決定，頂部只保留
掛機、世界樹、能力、技能、裝備、道具、地圖情報、排行榜、系統 9 個頁籤；
商店、精煉、倉庫與卡片合成的頂部頁籤移除，服務面板、API、綁定與 Native 權威不變，
全部由世界樹開啟並共用同一個服務入口、750ms 冷卻與 HUB_DIRECT／跨圖傳送流程。
G95「12 個標準頁籤」合約由 G108 產品 IA 取代。開啟世界樹內的服務時，
世界樹頁籤以 `aria-selected` 保持高亮，頁面關注度判斷維持不變。

轉職畫面只顯示目前職業、Base Lv、Job Lv。未達標時只列等級差距，
達標時只列 Native 回傳的合法分支（例如盜賊只見刺客、流氓）。確認一次後送出
`service_job_change`，以原 commandId、收據與職業讀回判定成功；重新整理時只重讀原命令。

卡片合成三個卡池以一階／二階／三階標籤與顏色區分。一階提供醒目的
「一鍵放入全部一階卡」：從可見、未鎖定的一階卡組成完整 5 張組，最多 20 組，
也受可負擔 Zeny 限制；不足 5 張的餘數留在背包。綁定與限時卡不列入，最愛卡只能手動投入。
確認視窗顯示「即將消耗 N 張一階卡／將進行 N 次卡片合成／總費用」，整批只確認一次，
送出單一 Native 批次命令。二階、三階沒有批次控制，每次手動選 3 張並各自確認。

## 本階段修正的既有缺陷

| finding | 證據 | 處置 |
| --- | --- | --- |
| 轉職交易 POST 送到只接受 GET 的 `/ownership` | dashboard 路由表；新增路徑測試 | FIX_MINIMAL，改為 `/ownership/commands` |
| 轉職快照缺 `map`，共用就緒判斷永遠不成立 | serviceEntryReady 需要 snapshot.map；新增真實快照測試 | FIX_MINIMAL，快照帶 live map |
| 手機 390 寬卡片清單被壓成 0 高度 | Browser 量測 holdings height 0 | FIX_MINIMAL，三池同列、清單最小高度、視窗可捲動 |
| 共用數量對話框橫向排版擠壓確認內容 | 390 截圖 | FIX_MINIMAL，卡片與轉職對話框限定直向排版 |
| 產生器範例 (14,24) 與轉職導師撞位 | test-world-tree-service-gen TILE_COLLISION | FIX_MINIMAL，範例改 (29,24) |
| G95 導覽合約期望值缺 G106 卡片頁籤，本輪前已失敗 | test-game-glass-contract | FIX_MINIMAL，期望 G95 12 欄只改世界樹名稱 |
| G107 A+B Browser 情境缺 #914 測試庫存，從未通過 | 三版 fixture 均無 914 | FIX_MINIMAL，僅測試資料 |
| Native 預期命令清單缺 service_job_change | Test-PaCommandContract 2/708 FAIL | FIX_MINIMAL |

## 驗證

| 範圍 | 結果 | 層級 |
| --- | --- | --- |
| Web component（12 組） | 235 PASS | 無 Browser／runtime |
| G108 世界樹／轉職／卡片 Browser | 10 steps PASS（桌面＋手機） | 真實 index.html／app.js，合成 HTTP authority |
| G107 模板服務 Browser 完整版 | 18 steps PASS | 同上，A 與 A+B 兩階段 |
| G24 還原 Browser（restore-only） | 16 steps PASS | 同上 |
| Native 轉職規則／dispatcher | 102 PASS | 真實 source，world/SQL doubles，含正式門檻表 |
| Native 卡片合成政策 | 49 PASS | 含一階批次與二三階拒絕 |
| Native 命令契約矩陣 | 708 PASS | 含 batchCount 案例 |
| Native 共享服務入口 | 85 PASS | 抽取 source，world/SQL doubles |
| persistent_agent.cpp、script.cpp | 語法 PASS | 實際 Release\|x64 include／define，非 binary link |
| 真實 Native／MariaDB／TEST_PLAYER／Production | NOT_RUN | — |

Browser 執行需要 `PLAYWRIGHT_MODULE` 指向本機 Codex runtime 內的 Playwright，
`WORLD_TREE_FIXTURE_PUBLIC_ROOT` 指向含私有 RO 素材的 `public`；未安裝新依賴。
假伺服器的轉職規則與卡片收據是測試鏡像，Native 權威不在此層驗證。
證據：`C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/ui-phase`。

## 仍待完成

南門出生與創角後直接 Auto Farm、真實 app 對 live Native 的 Browser 驗收、
完整 Native build／link、共用偵錯登記表債務分派、Production 驗收。
G104 HOLD 與 `GAP-G8L106-KRM-HUB-CARD-SYNTH` 保持；卡片合成正式准入仍屬 G104。
部署、restart、reload、lease、canonical ref move 均未執行。
