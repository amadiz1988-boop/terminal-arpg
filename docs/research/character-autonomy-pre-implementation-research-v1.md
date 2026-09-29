# Character Autonomy Pre-Implementation Research V1

```text
STATUS                    = RESEARCH / DECISION INPUT
IMPLEMENTATION_AUTHORIZED = NO
ROADMAP_ITEM              = M3 CHARACTER_AUTONOMY_V1 (docs/PROJECT_ROADMAP.md)
WEB_BASELINE              = b5cf63c5 (fix/post-exit-web-auto-v1)
NATIVE_BASELINE           = 6daacfe (ghost-island-rathena, clean)
LIFE_DIRECTOR_POC         = b5a5378 / f5a30f4 (terminal-arpg-life-director-v0, parked)
LAST_REVIEWED             = 2026-09-29
```

本文件是角色自主開工前的研究總結。目的是把 PA 開發期間反覆付出的代價轉成自主層的設計規則，核對自主層能實際呼叫的能力，找出會讓第一個自主角色失敗的架構缺口，並列出開工前必須完成的決策與驗證。本文件不修改 canonical roadmap，不授權任何實作。Canonical 方向仍為 `docs/character-life-social-simulation-roadmap.md` 與 `docs/roadmap/character-autonomy-player-agency.md`。

## 1. 結論摘要

| 項目 | 判定 | 依據 |
|---|---|---|
| 上層方向（Life Director → Social Director → PA → rAthena） | 成立 | 與 M3 gate、Constitution、PA action catalog 一致 |
| 立即開工條件 | 未滿足 | Roadmap 要求 M1 accepted、M2 Quest 連續流程；M1 = IN_PROGRESS |
| 會導致第一個自主角色失敗的缺口 | 8 項（第 4 節） | F1、F2、F3 屬架構級，需要先有設計決策 |
| 第一個 WORLD_OWNED 居民（狩獵、補給、恢復、閒置）技術可行性 | 高 | 執行能力已存在，缺權限柵欄、阻塞事實與容量量測 |
| 自主角色與真人玩家互動可行性 | 目前低 | fd=0 收不到任何社交封包，組隊與公會邀請在 session gate 被拒 |
| 玩家角色「按下自主」 | 中 | 需要控制權切換契約與 Web 權限退場，Native 目前沒有發令者欄位 |

## 2. PA 彎路教訓與自主層規則

| # | PA 教訓 | 證據 | 自主層規則 |
|---|---|---|---|
| L1 | 重複歸屬與重啟還原失敗造成大量隔離 | 2026-09-23 fleet 快照 65 角色中 15 隔離：DUPLICATE_OWNERSHIP 8、auto-farm restore invalid 3、supply unreachable 2、respawn navigation 1、navigation restore invalid 1 | 自主狀態 durable、帶 revision CAS，重啟後只從 DB 與 ledger cursor 重建 |
| L2 | 部分 MAP_RESTART 後 PA_REHYDRATION 是第一斷點 | Dashboard live status 研究（LIVE_STATUS_MAX_AGE_MS 15000） | PA 回報 resident 與 PERSISTENT_IDLE（或既有 intent 已恢復）前，Life Director 只觀察不發令 |
| L3 | 能力缺少 canonical resume owner，角色停在安全閒置 | 容量維護審計：OVERWEIGHT / INVENTORY_FULL → recovery_blocked_safe_idle，SIX_FIELD_ONLY_FIX_SUFFICIENT = NO | 每個中斷有唯一 resume owner；無法繼續時產生 GOAL_BLOCKED 事實交給上層 |
| L4 | 無進展迴圈（卡點、目標不死、補給重試） | navigation-stall-safety skill；b537717 NO_PROGRESS 15 秒放棄；0 Zeny buyAuto 重複失敗 | 每個 intent 有時間、次數、成本 budget；同原因重試有上限並帶冷卻 |
| L5 | 過時狀態被當作可行動狀態 | task_already_active 出現在隔離且 non-resident 角色（150069） | 決策輸入檢查 freshness 與 resident；stale 輸入只能產生 WAIT |
| L6 | 誤判 OpenKore 行為已等價 | OPENKORE_CAPABILITY_LAYERING_POLICY_V1；social.jsonl 在 OpenKore Exit 後無 producer | 只有已驗證 executor 可成為候選活動（Roadmap M3 已要求） |
| L7 | 後端 PASS 與玩家可用有落差 | Browser 驗收政策；G8L-70 聊天送出在 Production 回 501 | 驗收以 world 事實與可觀察行為為準，Web 觀察面另做 Browser 驗收 |
| L8 | 部署與交易治理成本高，一次失敗代價大 | CI-824 Successor 系列 | 自主層以獨立 process 加 kill switch 發布，可單獨停用，與 Native binary 分開部署 |

## 3. 自主層可呼叫的既有能力

### 3.1 PA 指令面（Native 6daacfe）

指令經 `persistent_agent_command`（command_id、char_id、action、payload、expected_revision、command_status、requested_at）排隊。Native 每次 poll 取最多 32 筆 QUEUED，poll 預設 1000 ms（PERSISTENT_AGENT_POLL_MS，範圍 250 到 10000）。

| 類別 | Actions | 自主層用途 | 狀態 |
|---|---|---|---|
| 歸屬 | claim_agent, release_agent, recover_quarantined_to_idle | 居民上線、下線、恢復 | 隔離恢復有 live 證據（6 角色） |
| 狩獵 | start_farm, stop_farm, prepare_farm_switch, resume_paid_farm_switch, configure_supply_policy | HUNT | M1 進行中；b537717、fef722d 未 merge、未 live |
| 移動 | start_navigation, world_map_teleport, service_transport | TRAVEL、回城 | 已有；stall safety 規則適用 |
| 任務 | start_quest, start_quest_sequence, talk_to_npc, dialog_* | QUEST | 部分；M2 未完成 |
| 城鎮服務 | service_enter, service_shop_buy/sell, service_storage_*, service_refine_item, service_save_point, set_saved_town | SUPPLY、生活活動 | Source / fixture PASS，live player 交易未全跑 |
| 角色 | use_item, equip_item, unequip_item, allocate_stat_point, allocate_skill_point | 成長決策 | 已有；需 Permission Policy 區分 PLAYER_EXCLUSIVE |
| 社交發話 | social_public/private/party/guild/map/global/trade/emotion 等 13 項 | SOCIAL_BREAK、回覆 | Native 已有；Web 未接線 |
| 停止 | stop, cancel_task | 中斷 | 已有 |

### 3.2 觀察面

| 來源 | 內容 | 缺口 |
|---|---|---|
| persistent_agent_state | ownership_state、runtime_state、revision、last_command_id | 沒有 control authority 與 authority epoch |
| persistent_agent_live_*（status、character、inventory、entity、quest、dialog、skill、storage、shop、refine） | 每秒投影 | 居民規模下的寫入成本未量測 |
| persistent_life_event（session_id、sequence、char_id、event_type、map、facts、importance、source） | MONSTER_KILL、LOOT_ACQUIRED、COMBAT_HIT、NPC_INTERACTION、QUEST_FAILED、ROUTE_FAILED、SERVICE_FAILED、SESSION_INTERRUPTED、QUARANTINE_* 等 | 沒有 GOAL_BLOCKED、沒有決策紀錄、沒有社交收訊事實 |
| persistent_agent_combat_event | 戰鬥事實 | 無 |
| 社交收訊 | 無 | fd=0 全部丟棄（pa-social-perception.md） |

## 4. 架構缺口

### F1 Native 不知道誰下的指令（嚴重）

`persistent_agent_command` 沒有 issuer 或 authority 欄位，`persistent_agent_state` 也沒有 control authority。目前「誰能控制角色」只由 Web 帳號歸屬把關。WORLD_OWNED 要求 Player Web 完全退出決策權威，這在執行權威層無法強制，任何能寫入指令表的元件都能驅動居民。玩家按下自主後，Web 舊指令與 Life Director 新指令也會互相覆蓋。

建議沿用 Baton 的 epoch fence 模式：

```text
persistent_agent_state   + control_authority (PLAYER_DIRECTED / AUTONOMOUS / WORLD_OWNED / ADMIN_OVERRIDE)
                         + authority_epoch
persistent_agent_command + issuer (WEB / LIFE_DIRECTOR / ADMIN / TEST_FIXTURE)
                         + authority_epoch
Native admission: issuer 與 control_authority 不相容，或 epoch 不符
                  → REJECTED (AUTHORITY_MISMATCH / STALE_AUTHORITY_EPOCH)
```

Authority 切換只透過一個 Native action（例如 set_control_authority），在自然邊界生效、epoch 加一，舊 epoch 的待執行指令全數拒絕。WORLD_OWNED 角色在 Web 只有唯讀投影，沒有任何 mutation route。

### F2 中斷歸屬重疊（嚴重）

Life Director V0 PoC 把 SUPPLY 與 RECOVER 建模成自己的中斷與 goal stack 項目。M1 的 PA 已經自行處理補給、死亡、恢復並保留 parent intent。兩邊都擁有同一個中斷，會出現重複決策、互相取消與 resume 錯位，也就是 L3 的來源。

| 中斷類型 | Owner | Life Director 的角色 |
|---|---|---|
| HARD：存活、補給、死亡、容量、權威失效 | PA reflex | 只觀察事實；PA 完成後自行 resume 原 intent |
| BLOCKED：PA 無法恢復 | PA 產生 GOAL_BLOCKED 事實 | 接手，選新 macro goal |
| SOFT：熟人、邀請、密語、機會 | Life / Social Director | 評估是否中斷，帶 Return Contract |
| NATURAL：活動完成、抵達、補給完成、排程 | Life Director | 重新評估，CONTINUE_CURRENT_ACTIVITY 為正式候選 |

Life Director 的 GOAL_STACK 只保存 macro goal（HUNT、QUEST、SOCIAL_BREAK、IDLE）。SUPPLY 與 RECOVER 從 stack 移出，改為觀察到的 PA 子狀態。

### F3 缺少 GOAL_BLOCKED 與 resume 權威（嚴重）

PA 無法繼續時停在 recovery_blocked_safe_idle 或 QUARANTINED，沒有給上層的正式事實，自主角色會一個個安靜停住。需要 Native 在放棄 intent 時寫入 `GOAL_BLOCKED`（reason_code、intent、map、attempts），並讓 PERSISTENT_IDLE 對上層可見。這一項同時屬於 M1 容量維護 P0，應在 M1 內解決，自主層直接重用。

### F4 感知缺口（阻擋真人互動）

fd=0 角色收不到密語、區域聊天、隊伍聊天；組隊與公會邀請在 session gate 直接被拒；被治療與復活沒有觀察者。Player Web 的收訊同樣沒有 producer。兩者共用一個解法：Native 在來源點加只觀察、有上限、有頻率限制的 hook，寫入每角色 bounded inbox，依 control authority 分流給 Web（PLAYER_DIRECTED）或 Social Director（AUTONOMOUS、WORLD_OWNED）。詳見 `docs/reference-mining/topics/pa-social-perception.md`。建議先為 Player Web 聊天完成這條管線，自主層之後直接共用。

### F5 沒有決策紀錄

Event Ledger 只有世界事實。自主角色做了什麼決定、為什麼、被拒原因都沒有紀錄，無法除錯、重播或寫日記。建議另設 decision record（decision_id、char_id、authority_epoch、trigger、candidates 摘要、chosen、reason_codes、issued_command_id、outcome），與世界事實分開，保存期限可短。

### F6 容量未量測

PA poll、live 投影與 ledger 寫入都是 map-server 主執行緒上的同步 SQL，每角色每秒一次 live status 匯出。Population Engine 上游量測約每個 shell 0.3 到 0.4 MB，CPU 是瓶頸（2000 shell 約單核 22 到 25%），但那是另一個 fork，沒有 PA 投影與 ledger。專案居民容量 = NOT MEASURED。人口規劃前必須在隔離 harness 用 canonical build 量測 10、50、100 個居民的 tick 延遲、SQL 量與 CPU。

### F7 對話來源與 Constitution 衝突

Constitution 規定 `LLM = NARRATOR ONLY`。自主角色與真人即時對話若用 LLM，就是 LLM 產生世界內行為，需要 Project Control 修訂憲章。修訂前的可行路線是模板加意圖分類（Population Engine 19 類 362 句、每角色 15 到 20 秒冷卻、每 tick 最多 10 人發話），LLM 只做日記與事後敘事。

### F8 決策頻率未定

CONTINUITY IS DEFAULT。PA 指令吞吐為每秒最多 32 筆。建議 Life Director 採事件驅動加自然邊界重評，另設 30 到 60 秒低頻 heartbeat 檢查 stale 與 BLOCKED，不做每秒重選。數值在 F6 量測後定案。

## 5. 開放決策與建議

下列建議供 Project Control 決定，未決前不施工。

| 決策 | 建議 | 理由 |
|---|---|---|
| D1 自主層 process 位置 | 獨立 Node worker（terminal-arpg ops），不進 map-server、不進 Dashboard process | 可單獨停用與部署（L8）；map-server 主執行緒已是瓶頸（F6） |
| D2 自主層與 PA 的 transport | 重用 persistent_agent_command 加 F1 欄位；讀 live 投影與 ledger | 沿用既有 CAS 與隔離語意，不建第二套 transport |
| D3 自主狀態儲存 | MariaDB 表 life_director_state（char_id、authority_epoch、current_macro_goal、goal_stack_json、ledger_cursor、revision） | 符合 L1；可重建；V1 不引入 Orleans 或 Redis |
| D4 V1 演算法 | 規則表加 reason codes，保留 Utility 介面 | 可測、可解釋；Utility 權重需要真實資料 |
| D5 中斷分層 | 採 F2 表 | 消除雙 owner |
| D6 控制權切換契約 | 採 F1 epoch fence；切換在自然邊界生效 | 防止 Web 與 Life Director 互相覆蓋 |
| D7 對話來源 | V1 模板加意圖；LLM 只做敘事 | 符合 Constitution |
| D8 聊天內容保存 | inbox 短期保存全文；ledger 只存意圖標籤與對象 | 隱私與儲存成本 |
| D9 第一批人口 | 1 個 WORLD_OWNED 居民，F6 量測後再定上限 | 容量未知 |
| D10 一帳號一角色與倍率 | 沿用 fef722d 的 pa_auto_max_farms_per_account 與倍率設定；同一人多帳號需產品決策 | 已有 battle config |

## 6. 第一個自主角色的路徑

```text
G0  M1 穩定：容量維護 P0、GOAL_BLOCKED 事實、b537717 / fef722d live 證明、24 小時 soak
    指標：隔離率、無進展放棄次數、resume 成功率
G1  權限柵欄：F1 欄位與 Native admission、set_control_authority、Web 對 WORLD_OWNED 唯讀
G2  容量量測：隔離 harness 10 / 50 / 100 居民
G3  First Resident：1 個 WORLD_OWNED 居民，HUNT / IDLE / SOCIAL_BREAK（城鎮漫步與表情）
    SUPPLY / RECOVER 由 PA reflex 處理；decision record 完整；重啟後正確接續
G4  感知管線：Native 收訊 hook 加 inbox，先供 Player Web 聊天，再給 Social Director
G5  模板回覆：居民回應密語與招呼；組隊邀請需先處理 session gate
G6  玩家 opt-in AUTONOMOUS：切換契約、Web 顯示自主狀態、PLAYER_EXCLUSIVE 權限表
G7  日記：PL1 Factual Diary 讀 ledger 與 decision record
```

G3 驗收條件（草案）：

- 連續 8 小時內，居民的 macro goal 變更全部有 reason code，沒有 1 分鐘內來回切換。
- 補給與死亡恢復後回到原 HUNT，resume target 與中斷前一致。
- 人為造成補給不可達時產生 GOAL_BLOCKED，Life Director 在一個重評週期內選出新 goal。
- map-server 重啟後居民從 durable state 接續，沒有 DUPLICATE_OWNERSHIP。
- 用 Web 帳號對居民送任何指令，Native 回 AUTHORITY_MISMATCH。
- Kill switch 停止 Life Director 後，居民停在安全狀態，PA 不受影響。

## 7. 開工前仍需完成的研究與驗證

| 項目 | 方法 | Owner（建議） |
|---|---|---|
| 兩角色聊天 Browser 測試 | A 發密語與一般聊天，觀察 B 的 Web | B / F |
| M1 soak 指標基線 | 唯讀讀取 Production ledger 與隔離統計 | A |
| F1 欄位與 migration 設計審查 | ADR，含 Web route 盤點 | D |
| 容量量測腳本設計 | 隔離 harness，不用 canonical runtime | H |
| 死亡恢復與外部復活競態 | Native source 研究（pa-social-perception 開放問題 2） | D |
| Permission Policy 初版表 | 從 action catalog 標記 AUTONOMY_ALLOWED / PLAYER_EXCLUSIVE | C |

## 8. 風險

| 風險 | 後果 | 對策 |
|---|---|---|
| M1 未穩定就開工 | 自主層掩蓋執行層缺陷，居民大量停住 | G0 hard gate |
| Life Director 重做 PA 反射 | 雙 owner、resume 錯位 | D5 |
| Web 仍可驅動居民 | WORLD_OWNED 名實不符 | D6 與 Native admission |
| 人口規模依外部數字 | map-server 延遲、玩家體驗下降 | G2 量測 |
| 聊天用 LLM | 違反 Constitution，安全與成本問題 | D7 |
| 把城鎮漫步加掛機當成自主宣傳 | 產品期望落差 | 驗收以決策紀錄與目標連續性為準 |

## 9. 證據指標

- Native action 分派：ghost-island-rathena `src/map/persistent_agent.cpp`；指令契約 `conf/persistent_agent_commands.json`。
- 指令佇列：`src/map/persistent_agent_state.cpp` 讀取 persistent_agent_command（LIMIT 32）；`persistent_agent.cpp` poll_ms = 1000。
- Event Ledger：`persistent_agent_state.cpp` INSERT INTO persistent_life_event。
- 社交發話：`persistent_agent.cpp` social_execute；收訊缺口：`docs/reference-mining/topics/pa-social-perception.md`。
- Web 聊天送出：`ops/ro-stack/dashboard.mjs` POST /api/social 在非 isolated-test 回 CAPABILITY_NOT_NATIVE。
- 外部參考與成本數字：`docs/reference-mining/topics/oss-autonomous-character-capabilities.md` §2.4、§2.8、§5、§6。
- M3 gate：`docs/PROJECT_ROADMAP.md` M3 CHARACTER_AUTONOMY_V1。
- LLM 邊界：`docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md`。
- 自主架構原文：`docs/roadmap/character-autonomy-player-agency.md` §14 到 §19、§31 到 §33。
- Life Director V0 PoC：b5a5378、f5a30f4。

Memory-derived（本輪未重新量測，可能過時）：2026-09-23 fleet 隔離分布、容量維護審計結論、PA_REHYDRATION 斷點。

