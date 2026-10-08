# 【CI-824-TW】戰鬥／補給設定頁：R1 技術結案與 UI 修正待部署

## 目前狀態（2026-10-08）

本節為最新狀態。後面的 2026-10-07 通知、部署順序、來源 SHA 與測試數字保留作歷史記錄，不作本輪部署或開啟旗標的指示。

WORKLINE_ID = HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1
CURRENT_PHASE = R1_TECHNICAL_CLOSED / UI_FIX_LOCAL_SWEEP
R1_TRANSACTION = HUNT_SETTINGS_V3_20261007
R1_STATUS = FINALIZED
R1_FENCE = 25
R1_PRODUCT = false
R1_HUMAN = NOT_OBSERVED
R1_BROWSER = PARTIAL
R1_DISPOSITION = HUNT_R1_TECHNICAL_ONLY_SETTINGS_PARTIAL
R1_PROJECT_CONTROL_ACK = PC9_HUNT_R1_FINAL_RETURN_ACK_20261008
UI_FIX_CHECKPOINT = 2cbd7d273587602af16271c0d17aa560ed13eb3e
UI_FIX_DEPLOYED = NO
SWEEP_BRANCH = codex/hunt-settings-v3-ui-fix-20261008
SWEEP_PRODUCTION_TOUCHED = NO
FULL_PRODUCT_DONE = NO

R1 已技術結案；產品與人員驗收仍依上述狀態保留。UI 修正 `2cbd7d27` 包含 CSSOM 滑桿填色、70%／90% 負重提示與移除「新手可直接使用」，尚未部署。本輪只增加直接測試、各職業隔離頁截圖與本文件更新，commit 留在本地。

仍為 OPEN：

| 項目 | 現況 |
| --- | --- |
| 橙色／黃色藥水圖示 | 保留空白圖示，待原始資產擷取與私有資產准入 |
| 監控頁擊殺數 | 仍有擊殺數停在 0 的問題，屬 Dashboard read model 工作 |
| 手機寵物遮字 | 全域 petCompanion 圖層問題，本隔離頁未載入該圖層 |
| R2 | `WebHuntSafetyEnabled = false`，尚未開啟與驗收，本輪不改旗標 |

### 本輪驗證

- `node scripts/test-hunt-settings-model.mjs`：`HUNT_SETTINGS_MODEL_PASS checks=49`。
- 新增 `scripts/test-hunt-settings-ui.mjs`，以實際瀏覽器執行 `hunt-settings.js`：43 項檢查 PASS，涵蓋 render 後 CSSOM `--p`、滑桿兩端與中間值、70%／90% 提示、空副標不產生 `small`、保留進階副標、自動補給預設開啟。
- 初心者及六個一轉職業，1440×1000、390×844 viewport，戰鬥與補給各展開進階，共 28 張全頁截圖。每張戰鬥頁 12 個控制項、補給頁 21 個控制項；水平溢出 0，JavaScript exception 0，破圖 0。
- Console 並非零錯誤：戰鬥頁每張 4 筆、補給頁每張 5 筆，均為 CSP 拒絕 inline style。測試頁 body／root 與滑桿仍有 inline style；CSSOM 填色的計算與畫面驗證通過。本輪記錄問題，未修改產品 UI 原始碼。
- 手機全頁截圖中 sticky 儲存列覆蓋部分進階內容；另補 3 張實際捲到頁底的 viewport 截圖，進階文字與控制項無遮擋。此結果只涵蓋隔離頁，不能判定正式頁寵物問題已修復。
- fixture 沿用 `skills: []`、`inventory: []`、R2 capability 缺省。職業差異可見於弓箭手補給頁的箭矢；未涵蓋已學技能清單、真實角色或補給循環。
- 使用既有 8799 harness 的副本，只將 `getContext.classId` 改由 query 參數輸入；`/api/config` 仍為 stub，CSP 未放寬。測試完成已關閉 8799 與測試瀏覽器，清除本輪暫存 profile。

證據：`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/astra-sweep-20261008/`。
逐張控制項、Console 與 SHA256：`sweep-results.json`；補充手機檢查：`mobile-advanced-check.json`；完整截圖清單與雜湊：`screenshots.sha256`。
R1 與 UI 修正先前交件依據：同證據父目錄 `hunt-uifix-report.md`。本輪未查詢或操作 Production。

## 歷史通知（2026-10-07，以下狀態已由上節更新）

WORKLINE_ID = HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1
OWNER = 使用者直接指派的本工作視窗（Web 設定 schema／Player Web 設定頁）
PARENT_WORKLINE = M1_LOCAL_HUNTING_V1
CURRENT_PHASE = P5 驗收（P2～P4 source、Native build 與合約測試完成；部署與 live 驗收待主控）
CURRENT_BATON_OWNER = 本工作視窗；本檔未移轉任何其他工作線 ownership
MESSAGE_TYPE = NOTICE ＋ DEPLOY_SCOPE_HOLD_REQUEST
RECEIVER_ACK = YES（PC9 已收件；PC9_HUNT_SETTINGS_V3_SCOPE_HOLD_ACK_20261007）
PROJECT_CONTROL_ACK = RECEIVED_SCOPE_HOLD_ONLY（非完成驗收，未轉移 ownership）
LINEAR_SYNC = DEFERRED
PRODUCTION_TOUCHED = NO
NATIVE_TOUCHED = NO
GIT_CHECKPOINT = branch codex/hunt-settings-v3，基準 950a33d8（= codex/g106-presentation-integration-20261007 = 目前 Production Web）
WORKTREE = .tmp-hunt-settings-v3（sparse：ops/ro-stack、scripts、docs、public/ro/data；容量預檢 PASS）
READY / DONE = SOURCE_READY（Web）/ NO
NATIVE_CHECKPOINT = codex/hunt-settings-v3-native @ 8e3d505（基準 244e229 = 目前 Production Native）
P4_OWNER = 本工作線（使用者指示由本視窗完成 Native，不轉交 D）

## 1. 要請主控做的事

1. 之後的部署先**跳過第 4 節列出的戰鬥／補給設定範圍**，Production 維持現行內容，不回滾、不前進。
2. 其他工作線若需要修改這些檔案或程式區塊，請轉給本工作線處理，避免兩條線同時改同一份設定 schema。
3. 共用檔（例如 `app.js`、`index.html`、`dashboard.mjs`、`persistent_agent.cpp`）照常以 hunk 為單位處理；這些檔案裡屬於本範圍的 hunk 保持 Production 現況。混在一起無法拆開時標 `BLOCKED_BY_MIXED_FILE`，並通知本工作線。
4. 本工作線完成後，會交回一個可直接放進部署 manifest 的候選版本（exact SHA、測試結果、Browser 驗收證據），屆時直接採用這份成果。

## 2. 背景與決策

使用者已確認掛機流程 SOP：

```text
設定掛機地圖 → 判斷是否需要補給
  不需要 → 彩虹橋直接前往掛機地圖
  需要   → 世界樹補給 → 前往掛機地圖
狩獵 → 補給條件觸發（回復藥水不足／負重過高） → 世界樹補給 → 回原掛機地圖 → 重複
玩家手動用彩虹橋前往城鎮或世界樹 = 待機，可自由使用世界樹功能
角色死亡 → 回世界樹 → 補給 → 回原掛機地圖（使用者指出 2026-10-07 已有新版會直接回世界樹）
短時間頻繁死亡 → 停止掛機，在世界樹待機（玩家可關閉）
Zeny 不足無法補給 → 停止掛機，在世界樹待機
```

移動全面改用彩虹橋全域傳送，掛機系統不再負責走路導航。自動補給只存倉，不販售；販售由玩家自行到商店處理。

使用者已採用新的設定頁原型（`ops/ro-stack/dashboard/poc/hunt-settings-v3/`）：

- 戰鬥、補給各分「一般設定」與預設摺疊的「進階設定」。
- 每一項都有預設值，新手不改任何設定就能開始掛機與循環補給。
- 手機操作只用開關、滑桿、加減鈕、選項與底部選單，不需要輸入文字或數字。
- 樣式沿用正式 `game-glass.css`（Game UI Glass V1）。
- 正式版會移除原型專用元素：職業預覽切換、流程鏈卡片、接通狀態標籤。尚未接通的功能先隱藏，接通後再開放。

自動戰鬥研究結論（沿用 checkpoint `961ac3c` 的研究，並核對現行 Native source）：

- rAthena 本體沒有內建自動戰鬥指令。論壇外掛（Miraakol、Shakto V2、ROM:EL、Offline Battle）只涵蓋同地圖戰鬥，沒有公開證據支援跨地圖補給、回原地圖與補給後續掛。
- 架構維持既定方向：同地圖戰鬥由 rAthena 內 executor 負責，補給循環與傷害以外的流程由 PA 負責，不另引入外掛。
- 精簡重點放在設定層。現行 schema 42 個控制項中，攻擊距離、視線檢查、狙擊、路徑時間等 OpenKore 式參數改由 rAthena 依武器自動判定，從玩家 UI 移除。

## 3. 預設值

戰鬥一般設定：

| 項目 | 預設 | Native 現況 |
|---|---|---|
| 攻擊方式 | 依職業自動 | 已有 `attackMode` |
| HP 低於多少喝藥水 | 50% | 已有 `hpPotionRules` |
| 藥水使用順序 | 先喝便宜的 | 待接通 |
| HP 危急用蝴蝶翅膀 | 開，20%，回世界樹補給後返回 | 待接通 |
| 被圍攻用蒼蠅翅膀 | 開，3 隻 | 待接通 |
| 蒼蠅翅膀找怪 | 開，等 5 秒 | 開關已有；秒數待接通 |
| 遇 BOSS 自動避開 | 開 | 待接通 |
| 死亡後自動回補 | 固定：回世界樹補給後返回 | 使用者確認已有新版；需 live 驗證 |
| 頻繁死亡時停止掛機 | 開，10 分鐘內死亡 3 次（次數 2 到 5，時間 5／10／30 分鐘可選） | 待接通 |
| 輔助藥水（集中／覺醒／狂暴） | 關 | 待接通 |
| 拾取 | 全伺服器自動拾取，固定 | 既有政策 |

戰鬥進階設定（預設摺疊）：

- 攻擊技能：依職業給預設，例如劍士狂擊 Lv5、SP>30%。可設優先順序、等級、SP 條件。Native 已有 `attackSkillSlots`。
- 自身輔助與回復技能：例如服事治癒術 HP<60%、天使之賜福、加速術。Native 已有 `selfRecoverySkillSlots`。
- 待接通：SP 不足時改用普攻、優先反擊攻擊我的怪、不搶怪、追擊距離 20 格、每種怪攻擊／略過／避開。
- 隊伍模式（定位、跟隨隊長、攻擊隊長目標、輔助只放輔助技能、隊伍中不用蒼蠅翅膀找怪）：伺服器尚未支援，正式版隱藏，不在本次實作範圍。

補給一般設定：

| 項目 | 預設 | Native 現況 |
|---|---|---|
| 自動回世界樹補給 | 開 | 已有 `enabled` |
| 回復藥水少於 | 10 瓶，所有回復藥水合計；能喝的都會喝 | 已有 `buyRules.minAmount`；合計判定需確認 |
| 負重達到 | 開，80%（上限 89%） | 已有 `weightTriggerPercent` 1 到 89 |
| 補給清單（世界樹商店熱門） | 紅色藥水補到 100，其他 0 | 回復類已有；輔助類購買待接通 |
| Zeny 不足時 | 固定：停止掛機，在世界樹待機 | 待接通 |
| 蒼蠅翅膀、蝴蝶翅膀 | 伺服器配發，不消耗，0 重量，固定持有 | 既有政策 |
| 箭矢／子彈（弓箭手、槍手） | 不消耗，0 重量，至少持有 1 個並裝備 | 既有政策 |
| 其他戰利品自動存倉 | 開 | 已有 `storageEnabled`、`itemRules` |
| 不存倉 | 補給清單物品＋翅膀＋彈藥＋啟用的輔助藥水，自動保留 | 已有 `itemRules.keepAmount` |

補給進階設定（預設摺疊）：

- 指定不存倉物品，Native 已有。
- 背包格數達 95 格補給，Native 已有 `inventorySlotTrigger`。
- 自動補給不販售。Web 一律送 `sellEnabled = false`，玩家 UI 不提供販售選項。
- 戰利品分類處理（雜物、材料、裝備、卡片，各選存倉或保留，預設存倉），待接通，需要由 Web 展開成 `itemRules`。
- 先從倉庫提領再購買：規劃中，正式版隱藏。

## 4. 請部署暫時跳過的範圍

Web（`ops/ro-stack/dashboard/`）：

- `config-schema.mjs`、`config-capabilities.mjs`、`config-editor.js`、`config-setting-tabs.mjs`、`config-storage.mjs`
- `dashboard.mjs` 中 `/api/config` 與設定儲存相關 hunk
- `app.js`、`index.html` 中「設定」分頁的戰鬥／補給 hunk
- `game-glass.css` 中設定頁相關 selector hunk
- `ops/ro-stack/dashboard/poc/hunt-settings-v3/`（原型，不進 Production）

PA／Native：

- `ops/ro-stack/persistent-agent/native-supply-policy.mjs`、`ops/ro-stack/dashboard/farm-execution-profile.mjs`
- Native `src/map/persistent_agent.cpp` 的 `parse_m1_supply_policy`、combat profile 解析與存活判斷（喝水、翅膀）相關 hunk

不在跳過範圍：彩虹橋世界地圖、世界樹商店／倉庫／精煉服務、Odin's Eye、戰鬥紀錄、Login／Character Select。這些照原計畫部署。

## 5. 本工作線計畫

| 階段 | 內容 | 驗收 |
|---|---|---|
| P1 規格凍結 | 預設值表與第 6 節決策 | DONE：使用者已確認 |
| P2 設定 schema v3 | 在既有 canonical config 上新增玩家視圖轉換層，新預設值寫入 `defaultCanonicalConfig()` | DONE：模型測試 29 項＋既有 8 組設定測試 PASS |
| P3 正式設定頁 | `hunt-settings.js` 取代 `config-editor.js` 掛載於 `#configEditor`，隱藏未接通項目 | DONE（隔離 Browser）：390×844 與 1280 寬，實際點擊、存檔、server 審核與 Native 轉換 PASS |
| P4 Native 接通 | 蝴蝶翅膀 HP 門檻、圍攻用蒼蠅翅膀、BOSS 避開、頻繁死亡待機、Zeny 不足待機、輔助藥水使用與購買、回復藥水合計判定、SP 不足改普攻、目標偏好、個別怪物策略。依 owner routing 由 D 以 bounded child 執行 | Native policy 測試＋synthetic scenario |
| P5 驗收 | `player-scenario-runner` 跑補給觸發 → 世界樹 → 回原地圖、死亡 → 回補 → 回原地圖、頻繁死亡 → 待機；TEST_PLAYER Browser 最終驗收 | SOURCE／BACKEND／BROWSER_UI 分開回報 |
| P6 交件 | exact SHA checkpoint、測試證據、manifest 候選交回主控 | PROJECT_CONTROL_ACK |

隊伍協同、倉庫提領與自動販售不在本次範圍。

## 6. 使用者決策（P1 已凍結，2026-10-07）

1. 蝴蝶翅膀回世界樹後直接補給，再回掛機地圖。
2. 回復藥水以合計判斷補給；能喝的回復藥水都會喝。
3. 死亡後回世界樹補給，再回掛機地圖。戰鬥一般設定加入「頻繁死亡時停止掛機」，預設開啟。
4. Zeny 不足時待機。正常狩獵會累積 Zeny，只有反覆死亡與補給才會不足，代表玩家選的地圖不適合，因此待機。
5. 負重預設 80%。自動補給只存倉、不販售；雜物之後會自動轉換為 Zeny，販售由玩家自行處理。

## 7. 證據

- 原型：`ops/ro-stack/dashboard/poc/hunt-settings-v3/`，含 `RESULTS.md`。
- 原型驗證：JavaScript 語法 PASS；本機 headless Chrome 390×844 五個畫面 scrollWidth = clientWidth = 390，沒有橫向溢出。只寫 localStorage，Production API 呼叫數 0。
- Native 欄位依據：canonical Native `src/map/persistent_agent.cpp` 的 `parse_m1_supply_policy` 與 combat profile 解析（僅讀取）。
- 研究依據：`docs/reference-mining/topics/rathena-server-side-autocombat.md`、`git show 961ac3c:docs/reference-mining/rathena-autocombat-capability-matrix.yml`。

BROWSER_UI_PASS = NO（正式 Player Web 尚未整合）


## 8. P2／P3 實作摘要（2026-10-07）

資料層沿用同一份角色 canonical config、`/api/config`、`configWriteAdmission` 與 revision 防覆寫，沒有新增 API 或 schema 版本。

- 新增 `ops/ro-stack/dashboard/hunt-settings-model.mjs`：玩家設定與 canonical config 的雙向轉換，只寫入 Native 已接通欄位；沒改過的預設設定存回去時 config 完全不變。
- 新增 `hunt-settings.js`、`hunt-settings.css`：正式設定頁，沿用 `game-glass.css` 色票與主題配色。
- `config-schema.mjs` 新預設：自動補給開、負重 80%、背包 95 格、不販售、紅水低於 10 補到 100、紅橙黃白藥水永不存倉、HP<50% 依序喝四種藥水。只影響尚未存過設定的角色。
- `index.html` 改載入新模組；`app.js` 掛載函式改呼叫新設定頁並提供職業、已學技能、背包。`config-editor.js` 保留未刪除，不再載入。
- 七個既有測試只更新寫死舊預設值的斷言；`test-web-full-production-superset.mjs` 改斷言新模組（此測試在基準環境原本就因缺少未追蹤的 `skill-ui-assets.json` 失敗）。

正式版目前顯示的項目：攻擊方式（只用普攻／普攻＋技能／只用技能）、HP 喝水門檻與順序、蒼蠅翅膀找怪、死亡後自動回補（固定）、攻擊技能槽、自身回復技能槽；自動補給、藥水門檻、負重、四種回復藥水補給量、固定持有、存倉、指定保留、背包格數。

先隱藏、等 P4 Native：蝴蝶翅膀 HP 門檻、圍攻用蒼蠅翅膀、BOSS 避開、頻繁死亡待機、Zeny 不足待機、輔助藥水、找怪等待秒數、SP 不足處理、目標偏好、個別怪物策略、戰利品分類。

## 9. 發現與風險

- **Production 現行設定頁已失效**：`ae22df8b`（2026-10-07 fix(farm): admit native-compatible self-target skill intent）在 `attack-skill-profile.mjs` 頂層引入 `node:fs`，瀏覽器載入 `config-editor.js → config-capabilities.mjs → attack-skill-profile.mjs` 失敗，設定頁停在讀取中。隔離 Browser 已重現（dynamic import 失敗）。新設定頁不在瀏覽器引入 `config-capabilities.mjs`，部署本線即修復；未改動他線的 `attack-skill-profile.mjs`。Production 實際畫面尚未以 TEST_PLAYER 目視確認。
- **回復藥水合計判斷為過渡行為**：Native 目前每種藥水各自判斷低於門檻。UI 文案已寫明「有購買的回復藥水任一種低於此數量」。合計判斷列入 P4。
- **預設喝水規則需要 survivalEnabled**：世界地圖、自動恢復與 Admin 掛機路徑都帶 `survivalEnabled: true`；只讀 request body 的通用 `start_farm` 若未帶此值會回 409 `HP_POTION_REQUIRES_SURVIVAL`。Player Web 與情境工具都未使用該路徑。
- 技能樹視窗的「自動攻擊／恢復／維持」走 `/api/skill-automation`，Production 回 501 `CAPABILITY_NOT_NATIVE`；實際生效的是設定頁的技能槽。未修改該視窗。

## 10. 驗證

- Node：`test-hunt-settings-model.mjs` 29 項；`test-farm-execution-profile`、`test-m1-attack-skill-profile`、`test-m1-config-capability-gate`、`test-m1-hp-potion-profile`、`test-m1-self-recovery-skill-profile`、`test-native-supply-policy`、`test-openkore-config-schema`、`test-auto-farm-monitor-settings-ia` 全部 PASS。
- 隔離 Browser（headless Chrome，本機 harness 以同一套 `validateCanonicalConfig`、`configWriteAdmission`、`nativeSupplyPolicy`、`resolveFarmExecutionProfile` 模擬 `/api/config`）：390×844 無橫向溢出；console 錯誤 0；沒有按鈕被通用玻璃樣式覆蓋；戰鬥與補給各一次存檔成功，Native 轉換結果符合預期。
- 未執行：Production 部署、TEST_PLAYER 真實 Browser、live 掛機與補給循環。

BACKEND_PATH = SOURCE_PASS
BROWSER_UI_PASS = ISOLATED_HARNESS_ONLY（正式 Player Web 驗收待部署後）

## 11. P4 Native 契約（已由本工作線實作，見第 12 節）

Web 端會在 `start_farm` 的 farm payload 與 `supplyPolicy` 加入下列欄位；欄位缺省時 Native 維持現行行為。Native 接受後，Web 才把對應控制項從隱藏改為可用，並在 `M1_EXECUTOR_PATHS` 登記。

| 功能 | 建議欄位 | Native 行為 | 驗收 |
|---|---|---|---|
| 蝴蝶翅膀 HP 門檻 | `butterflyWingRule: { belowPercent: 5..50 }` | HP 低於門檻使用 602 回世界樹，沿用 `deathSupplyServicePlan` 補給後回原地圖 | synthetic：低 HP → 世界樹 → 補給 → 回地圖 → 命中 |
| 圍攻用蒼蠅翅膀 | `flyWingMobRule: { aggressorCount: 2..8 }` | 同時以本角色為目標的怪物數達門檻時使用 601 | 圍攻 fixture，瞬移後脫離 |
| BOSS 避開 | `bossAvoid: true` | 視野內出現 BOSS／MVP 時使用 601 | BOSS fixture，不進入交戰 |
| 頻繁死亡待機 | `deathGuard: { count: 2..5, windowMs }` | 時間窗內死亡達次數，回世界樹後轉 `PERSISTENT_IDLE`，記錄原因 `FREQUENT_DEATH` | 連續死亡 synthetic，第 N 次後不再出發 |
| Zeny 不足待機 | 固定政策，無欄位 | 補給購買因 Zeny 不足失敗時轉 `PERSISTENT_IDLE`，原因 `SUPPLY_ZENY_INSUFFICIENT` | Zeny 不足 fixture |
| 回復藥水合計 | `supplyPolicy.healTotalBelow: 0..100` | 以 buyRules 中回復類道具的持有量總和判斷補給 | 混合藥水 fixture |
| 輔助藥水 | `buffItemRules: [{ itemId }]`；購買允許 645／656／657 | 狀態消失時使用；職業不可用時略過；補給時購買 | 覺醒藥水 fixture |
| SP 不足 | `spEmptyFallback: 'attack' \| 'rest'` | 技能 SP 不足時改普攻或坐下回 SP | 純技能角色 fixture |

目標偏好、個別怪物策略、戰利品分類（Web 可展開成 `itemRules`）與隊伍協同另列後續，不在此契約內。

## 12. P4 實作結果（2026-10-07）

使用者指示 Native 也由本視窗完成，不轉交 D。研究後發現圍攻逃離與 MVP 避開 Native 早已存在（`pa_auto_mobbed_escape_count`、`pa_auto_mvp_avoid`），只是全域設定，所以改為每個角色可覆寫；SP 不足時改用普攻也是現行行為。原地休息、找怪等待秒數價值低，不做。

Native `8e3d505`：

- `start_farm.huntSafety`（新 `persistent_agent_hunt_safety.hpp` 解析與判斷）：`mobbedEscapeCount`、`mvpAvoid` 覆寫全域設定（含選怪略過 MVP）；`butterflyBelowPercent` 用蝴蝶翅膀回世界樹，沿用死亡回補流程回原座標；`deathGuard` 時間窗內死亡達次數就停在世界樹待機（`FREQUENT_DEATH_STANDBY`）；`buffItems` 維持 645／656／657 其中最高階的效果，職業與等級由 `pc_useitem` 判定，失敗 10 分鐘內不重試。缺省時行為與現在完全相同。
- `supplyPolicy.healTotalBelow`：回復藥水合計低於門檻才補給，到商店時全部補到目標量；輔助藥水可列入購買但不會單獨觸發補給。
- 補給時 Zeny 不足（`SUPPLY_RETURN_FUNDS_BLOCKED`）直接轉待機，不再重試三次。
- 指令契約 `start_farm` 新增 `huntSafety: object`（`strictUnknownFields` 為 true，舊 Native 會拒絕此欄位）。

Web（本分支後續 commit）：

- `combat.huntSafety` 存在欄位 schema 之外，舊設定檔不需遷移；缺少或不合法時使用產品預設（蝴蝶翅膀 20%、圍攻 3 隻、MVP 避開、10 分鐘死 3 次待機、輔助藥水關）。
- 功能旗標 `PA_HUNT_SAFETY_V1_ENABLED`（stack 設定 `WebHuntSafetyEnabled`，由 `dashboard-service.ps1` 帶入，預設關）同時控制：`start_farm` 是否帶 `huntSafety`、補給政策是否帶 `healTotalBelow`、伺服器是否認證 `combat.huntSafety` 可寫、設定頁是否顯示新控制項。旗標關閉時 Web 行為與 P3 相同。

部署順序（必須）：先部署 Native `8e3d505` 與其契約，確認健康後再把 `WebHuntSafetyEnabled` 設為 true 並重啟 Dashboard。反過來會讓所有 `start_farm` 因未知欄位被拒。Web 本身可先於 Native 部署，旗標維持關閉即可。

驗證：

- Native：Release x64 `rAthena.sln` 全量建置 0 錯誤，`map-server.exe` SHA256 `50A1FF6DF40FA87B752E7849E6ABE7A884FBE85A43C835A81CB93610596583E4`（建置檔不入 Git）。`pa-hunt-safety` 單元與接線 PASS；`pa-farm-engagement` PASS；指令契約矩陣 143 案例 PASS（含新增 2 案例）；`Test-M1SupplyAlignment` 20 項 PASS；`Test-M1DeathMaintenanceSource` 22 案例 PASS；`Test-M1CanonicalSource` PASS。`Test-M1StopContinuation` 失敗，以未修改的基準原始碼重跑同樣失敗（檢查字串與原始碼換行不符），屬既有問題。
- Web：模型測試 49 項與既有 8 組設定測試 PASS；隔離 Browser 於旗標開啟時操作頻繁死亡 30 分、關閉圍攻逃離、開啟覺醒藥水並補到 20 瓶後存檔，送出 `huntSafety` 與 `healTotalBelow` 正確，console 錯誤 0，390 寬無橫向溢出。
- 未執行：Native 部署與 live 行為（單一 runtime 政策下不能另起 map-server）、TEST_PLAYER 真實 Browser。蝴蝶翅膀、頻繁死亡、Zeny 待機、輔助藥水需部署後以 synthetic scenario 與 TEST_PLAYER 驗收。

LIVE_ACCEPTANCE = NOT_RUN
