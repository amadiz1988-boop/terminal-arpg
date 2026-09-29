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

## 白話總結（給決策者）

- 角色自主的大方向沒問題，但地基還沒好，現在不適合開工。
- 目前線上 20 個代管角色全部在發呆，沒有任何一個在長時間運作，所以「PA 能穩定跑很久」還沒被證明。
- 最急的四件事，做了對現在的玩家也有幫助：角色在路上死掉會一直躺著、角色卡住不留原因、伺服器每秒替每個角色寫太多資料、角色聽不到別人說話。
- 這四件事修好、量過伺服器能撐多少人之後，才建第一個自主居民。
- 需要你決定的事列在第 16.3 節。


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


## 10. 第二輪原始碼查核（2026-09-29）

本節以原始碼核對第 4 節的 F1、F3、F6 與 pa-social-perception 開放問題 2，並修正嚴重度。Web 基準 b5cf63c5，Native 基準 6daacfe。

### 10.1 指令寫入者盤點（F1）

| 寫入者 | 位置 | 權限檢查 |
|---|---|---|
| Player Web 共用入口 | `ops/ro-stack/dashboard.mjs` `queueOwnershipCommand`，約 50 個呼叫點，Quest Runtime bridge 也經由它 | `account.characterId === charId`、ownershipActions 白名單、rollout gate、release_agent 在 Production 退役 |
| Admin 隔離恢復 | `ops/ro-stack/dashboard/admin-quarantine-recovery.mjs` 直接 INSERT | Admin 邊界與隔離狀態檢查 |
| 測試 fixture | `scripts/test-admin-fixture-navigation-producer.mjs`、Native `tools/pa-command-contract` PowerShell builders、隔離 harness | 測試環境 |

修正判斷：

- WORLD_OWNED 居民若使用專屬系統帳號，玩家 Web 在結構上已無法對它下指令，因為共用入口要求 session 帳號擁有該角色。玩家路徑的風險低於第 4 節原先描述。
- 風險集中在兩處：玩家 opt-in AUTONOMOUS（同一帳號同時有 Web 與 Life Director 兩個發令者），以及 Admin 或 fixture 這類直接寫入者。
- 施工點因此很明確：Web 端在 `queueOwnershipCommand` 一處加 control authority 檢查即可覆蓋全部玩家路徑；Native admission 的 issuer 與 epoch 檢查作為第二道防線，涵蓋 Admin 與未來新寫入者。
- F1 嚴重度：WORLD_OWNED 從「嚴重」降為「中」；AUTONOMOUS 維持「嚴重」。

### 10.2 PA 放棄與受阻的可見度（F3）

Native 內有約 40 個受阻或放棄原因代碼，例如 SUPPLY_RETURN_FUNDS_BLOCKED、RECOVERY_BLOCKED_SUPPLY_UNREACHABLE、STUCK_RETRY_EXHAUSTED、PATH_RETRY_EXHAUSTED、INVENTORY_CAPACITY_BLOCKED、DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY、NPC_UNREACHABLE、QUEST_STEP_TIMEOUT、SERVICE_UNREACHABLE。

| 領域 | 受阻原因是否 durable | 位置 |
|---|---|---|
| Quest | 是 | persistent_agent_quest_checkpoint.blocked_reason |
| Farm、Supply、Death return、Navigation、Service | 否 | 只在 runtime 記憶體（例如 death_block_reason）與 ShowStatus／ShowWarning 日誌 |
| Live status | 部分 | persistent_agent_live_status 有 runtime_phase、supply_required、supply_reason，沒有 block reason |
| Event Ledger | 否 | FARM_SESSION_STOPPED 的 facts 只有 baseExp、jobExp，沒有停止原因 |

目前寫入 Event Ledger 的事件型別：SESSION_STARTED、FARM_SESSION_STARTED、FARM_SESSION_STOPPED、MONSTER_TARGET、MONSTER_ATTACK、MONSTER_HIT、MONSTER_KILL、LOOT_ACQUIRED、PLAYER_DEATH、MAP_CHANGED、NPC_INTERACTION、SOCIAL_ACTION_SENT、FLY_WING_RELOCATED、FLY_WING_REJECTED。

結論：F3 維持「嚴重」。最小做法是重用既有原因代碼，在 PA 放棄 intent 的少數出口寫一筆 GOAL_BLOCKED（reason_code、intent、map、attempts），並在 FARM_SESSION_STOPPED 加上 stop reason。不需要新增原因分類。

### 10.3 每位居民的固定伺服器負擔（F6）

| 項目 | 頻率 | 內容 |
|---|---|---|
| 指令 poll | 全域每 1000 ms | 1 次 SELECT，最多 32 筆 |
| Farm tick | 全域每 200 ms | 逐角色處理 |
| Navigation、NPC、Service、Quest tick | 全域每 250 ms | 逐角色處理 |
| Live status | 每角色每 1000 ms | 1 次 upsert |
| Read model | 每角色每 1000 ms（隨 live status） | character、inventory（批次）、skill、entity（DELETE 加每筆 INSERT，半徑 30、上限 48）、quest、shop catalog、refine、dialog，各自獨立交易 |

估算：每位在線居民每秒約 20 到 70 條同步 SQL，全部在 map-server 主執行緒。100 位居民約每秒 2000 到 7000 條。這是估算值，實際數字 = NOT MEASURED。

Native 沒有觀察興趣（interest）開關；Web 已有 ObservationInterest（NO_WEB、COMBAT_PAGE），但 Native 不論有沒有人觀看都完整輸出 read model。

結論：F6 由「未量測」升為「嚴重」。建議在量測前先定設計方向：沒有 Web 觀察者的居民只輸出 live status，完整 read model 改成有觀察者或內容變更時才輸出；entity 改為批次寫入。這同時降低現有玩家角色的負擔，屬於可以先做、全專案共享的改善。

### 10.4 死亡恢復與外部復活（pa-social-perception 開放問題 2）

AUTO_FARM 路徑已查核：

- `handle_death` 在第一次偵測死亡時設 runtime.dead，記錄 PLAYER_DEATH，等 respawn_delay_ms（預設 2000 ms）後呼叫 pc_respawn。
- 等待期間若被其他玩家復活，下一個 farm tick 看到角色存活，清掉 dead 與 respawning，就地繼續掛機，不會重生回城。
- 被復活這件事沒有任何事實紀錄，復活者身分也不會保留。
- 被復活後不設 post_respawn_recovery，低血量交給一般 survival 邏輯處理。

判定：AUTO_FARM 下的競態結果為 BENIGN_UNOBSERVED，復活優先、行為合理，缺的是事實紀錄。Navigation、NPC、Quest 路徑中的死亡處理（persistent_agent.cpp 11728、11752 附近）本輪未查核 = UNKNOWN。社交感知的 heal／resurrect hook 應同時補上 RESURRECTED_BY 事實。

### 10.5 修正後的優先順序

| 優先 | 項目 | 性質 | 為何先做 |
|---|---|---|---|
| 1 | Read model 觀察興趣開關與 entity 批次寫入 | 效能，全專案共享 | 現有玩家角色立即受益，也是居民容量前提 |
| 2 | GOAL_BLOCKED 事實與 FARM_SESSION_STOPPED reason | 可觀察性，M1 容量維護的一部分 | 目前受阻角色只能靠日誌發現 |
| 3 | 收訊 hook 與 inbox | 功能，先修 Player Web 聊天 | 玩家互動與自主社交共用 |
| 4 | Control authority 欄位與 queueOwnershipCommand 檢查 | 權限 | 玩家 opt-in 自主前必要；WORLD_OWNED 可先用專屬帳號 |
| 5 | 容量量測 | 驗證 | 在 1 完成後量測才有意義 |


## 11. 線上實況（唯讀，2026-09-29 12:03 台北）

來源：Developer Console `player fleet`、`player quarantine`、`player inspect`、`events recent`（Dashboard Admin read model 與 Event Ledger，唯讀）。

| 指標 | 數值 |
|---|---|
| 角色總數 | 65 |
| SERVER_AGENT 在線 resident | 19（另 1 位 150069 inspect 回傳過大，狀態同為 PERSISTENT_IDLE） |
| 隔離 | 2（150103、150104，E2E 測試角色） |
| 正在掛機、任務或移動 | 0 |
| PERSISTENT_IDLE | 20 / 20 |
| 停在城鎮且 HP = 1 | 7（150040、150056、150067、150070、150075、150099 等） |

觀察：

- 目前 Production 沒有任何長時間運作中的代管角色。M1「長時間掛機穩定」沒有即時證據可用，只能靠之後的 soak。
- 多個角色的最後一筆 Event Ledger 位置與目前位置不同（例：150067 最後紀錄 pay_dun01，現在 pay_arche；150040 最後紀錄 gef_fild02 停止掛機，現在 izlude），期間沒有 MAP_CHANGED、PLAYER_DEATH 或 SESSION_STARTED。掛機停止的原因也無從得知，符合 10.2 的判斷。
- 帳本空白的原因 = UNKNOWN。原始碼中的候選：`persistent_agent_life_start_session` 對 `web_account_flags.is_test = 1` 的帳號不開 life session，該角色從下一次 attach 起完全不寫帳本。本輪未讀取帳號旗標，無法逐一確認。

對自主層的直接要求：世界居民帳號不得標記為 is_test，否則帳本、日記與 Life Director 的事件觸發全部失效。

## 12. 新增缺口 F9：非掛機狀態死亡沒有 owner（嚴重）

原始碼事實（Native 6daacfe）：

- `pc_respawn` 只在 `handle_death` 內呼叫；`handle_death` 只有三個呼叫點：AUTO_FARM tick，以及 Quest sequence 的兩處（暫停後恢復）。
- Farm tick 對 `farm_active = false` 的角色直接略過。
- 單獨導航時死亡：`fail_navigation(NAVIGATION_DEAD)`，只記失敗，不重生。
- NPC 對話中死亡：`fail_npc(NPC_CHARACTER_DEAD)`；城鎮服務中死亡：`fail_service(SERVICE_CHARACTER_DEAD)`；單一 Quest 中死亡：`fail_quest(QUEST_CHARACTER_DEAD)`。
- 補給路線（relocation leg 4、5）導航死亡：`m1_switch_block(SUPPLY_SERVICE_ROUTE_FAILED)`，之後每 5 秒重試補給流程；死亡狀態下的重試行為 = UNKNOWN。
- 其他 relocation 死亡：`relocate_fail_safe` 不在掛機地圖時進入 SAFE_IDLE。

結論：角色若在「非掛機、非連續任務」的狀態死亡，Native 沒有任何路徑讓它重生，會維持死亡直到外力介入。自主角色會頻繁跨地圖移動，這個缺口必須在自主開工前補上。

建議：把死亡恢復從 farm tick 抽成全域反射，所有 SERVER_AGENT resident 都適用；完成後依原 intent 決定 resume 或寫 GOAL_BLOCKED。Quest sequence 已有「暫停、恢復、續行」的正確模型（CP3），可作為範本。

## 13. 新增缺口 F10：Event Ledger 連續性不足（中）

- 帳本以 life session 為單位，session 只在 attach 時開啟，is_test 帳號不開。
- 受阻、放棄、死亡外的恢復、被復活、停止原因都沒有紀錄（10.2、10.4、12）。
- 第 11 節顯示 Production 已有位置跳躍而無紀錄的情況。

建議：帳本新增 GOAL_BLOCKED、DEATH_RECOVERED、RESURRECTED_BY、FARM_SESSION_STOPPED.reason；Life Director 以「帳本加 live status」雙來源判斷狀態，帳本空白時以 live status 為準並記一筆 RECONCILED 決策紀錄。

## 14. V1 藍圖

### 14.1 元件與資料

```text
Player Web ──(PLAYER_DIRECTED / AUTONOMOUS 切換)──┐
                                                  ▼
Life Director worker (獨立 Node process, kill switch)
   讀：life_director_state, persistent_agent_live_status, persistent_life_event(cursor), agent inbox(G4 之後)
   寫：life_director_state (revision CAS), life_director_decision, persistent_agent_command(issuer=LIFE_DIRECTOR, epoch)
                                                  ▼
Persistent Agent (Native, 執行權威; HARD 中斷反射: 存活、補給、死亡、容量)
                                                  ▼
rAthena (世界權威)
```

新增資料（設計草案，未授權 schema）：

| 表 | 欄位 | 用途 |
|---|---|---|
| life_director_state | char_id, control_authority, authority_epoch, current_macro_goal, goal_stack_json, dwell_started_at, cooldowns_json, ledger_cursor, revision, updated_at | 決策主體狀態，重啟可重建 |
| life_director_decision | decision_id, char_id, authority_epoch, trigger, candidates_json, chosen, reason_codes, command_id, outcome, at | 決策紀錄，短期保存 |
| persistent_agent_state 增欄 | control_authority, authority_epoch | Native admission |
| persistent_agent_command 增欄 | issuer, authority_epoch | Native admission |
| persistent_agent_inbox（G4） | char_id, seq, kind, from_char_id, from_name, channel, text(≤80), at, expires_at | 收訊，每角色環形上限 |

### 14.2 決策循環

```text
觸發 = 自然邊界事件 (FARM_SESSION_STOPPED, GOAL_BLOCKED, QUEST 完成, 抵達, DEATH_RECOVERED)
     | heartbeat 60 s
1. 讀 state；epoch 與 persistent_agent_state 不符 → 停止並重新載入
2. live status 不新鮮 (>15 s) 或 resident = 0 → WAIT
3. PA 正在 HARD 反射 (supply / death / recovery / 服務途中) → OBSERVE
4. 有 GOAL_BLOCKED → 該 goal 進冷卻，從候選表選下一個 goal
5. 自然邊界 → 比較 CONTINUE_CURRENT_ACTIVITY 與其他候選
     未達最短停留時間 → CONTINUE
     新候選分數未超過目前 + hysteresis → CONTINUE
6. 每角色每次決策最多 1 個指令；寫 decision record；state CAS 更新
```

V1 候選：HUNT、IDLE、SOCIAL_BREAK（城鎮定點移動加表情）、QUEST（M2 完成後）。SUPPLY 與 RECOVER 由 PA 反射負責，不在候選表。Native 目前沒有「坐下」動作，SOCIAL_BREAK V1 以移動加表情實作，坐下列為後續小型 Native 動作。

### 14.3 控制權切換契約

| 狀態 | 允許發令者 | 進入方式 |
|---|---|---|
| PLAYER_DIRECTED | WEB | 預設 |
| AUTONOMOUS | LIFE_DIRECTOR | 玩家在 Web 開啟 |
| WORLD_OWNED | LIFE_DIRECTOR | Admin 設定，限專屬系統帳號 |
| ADMIN_OVERRIDE | ADMIN | Admin 暫時接管，結束後回原狀態 |

規則：切換一律透過單一 Native action（set_control_authority），epoch 加一，舊 epoch 的 QUEUED 指令全部拒絕；進行中的 PA 任務不被取消，新 owner 在下一個自然邊界接手；WORLD_OWNED 在 Web 只有唯讀投影；Web 在 `queueOwnershipCommand` 先擋，Native admission 再擋一次。

### 14.4 權限表初版（依 action catalog）

| 類別 | Actions | PLAYER_DIRECTED | AUTONOMOUS（玩家角色） | WORLD_OWNED |
|---|---|---|---|---|
| 日常執行 | start_farm, stop_farm, start_navigation, stop, cancel_task, configure_supply_policy, start_quest, start_quest_sequence, talk_to_npc, dialog_* | Web | Life Director | Life Director |
| 花費型移動與購買 | world_map_teleport, service_transport, service_enter, service_shop_buy（消耗品）, use_item（消耗品）, set_saved_town, service_save_point | Web | Life Director，需預算上限 | Life Director，需預算上限 |
| 社交發話 | social_public, social_private, social_party, social_emotion, social_map | Web | Life Director，模板與頻率上限 | Life Director，模板與頻率上限 |
| 玩家專屬 | equip_item, unequip_item, allocate_stat_point, allocate_skill_point, card_insert, service_shop_sell, service_storage_*, service_refine_item, social_trade, social_guild, social_clan, social_ally, social_global, social_battleground, social_support | Web | 拒絕（保留 Desire，寫決策紀錄） | 系統政策決定，V1 全部拒絕 |
| 生命週期與管理 | claim_agent, release_agent, recover_quarantined_to_idle, reset_character_*, service_status_reset, run_server_command, test_fixture_atcommand | Admin／系統 | Admin／系統 | Admin／系統 |
| PA 內部 | prepare_farm_switch, resume_paid_farm_switch, prepare_m1_* | PA | PA | PA |

## 15. 驗證方法

### 15.1 容量量測（隔離 harness，不用 canonical runtime）

| 項目 | 設定 |
|---|---|
| 規模 | 10、50、100 位 resident，各跑 30 分鐘，一半掛機一半閒置 |
| 對照 | read model 全開 vs 只輸出 live status |
| 指標 | map-server timer 延遲（p50、p95、max）、MariaDB Com_insert／Com_delete／Com_update 每秒差值、map-server CPU 與記憶體、指令 requested→accepted 延遲、live status 年齡 |
| 暫定門檻 | 指令接受 p95 < 2 s；live status 年齡 p95 < 3 s；map-server CPU < 單核 50%；timer 延遲 p95 < 50 ms |

### 15.2 First Resident 驗收（G3）

沿用第 6 節六項，另加：非掛機狀態死亡後 60 秒內重生並寫 DEATH_RECOVERED；帳本無空白區段（位置變化都有 MAP_CHANGED）；Kill switch 生效後 Life Director 不再寫入任何指令。

## 16. 最終結論

### 16.1 判定

```text
ARCHITECTURE_DIRECTION          = SOUND
SERIOUS_GAPS                    = F2 中斷雙 owner, F3 受阻無紀錄, F6 每角色 SQL 負擔, F9 非掛機死亡無 owner, F1(AUTONOMOUS)
MEDIUM_GAPS                     = F1(WORLD_OWNED), F4 收訊, F5 決策紀錄, F10 帳本連續性
POLICY_CONFLICT                 = F7 對話來源 vs LLM = NARRATOR ONLY
LIVE_EVIDENCE                   = 20/20 代管角色閒置，0 位長時間運作
READY_FOR_AUTONOMY_IMPLEMENTATION = NO
READY_FOR_SHARED_FOUNDATION_WORK  = YES（需 Project Control 授權）
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（所有建議重用 PA、command queue、Event Ledger，無第二 runtime）
```

### 16.2 施工順序（全專案共享優先）

| 階段 | 內容 | 受益 |
|---|---|---|
| S1 | 全域死亡恢復反射（F9） | 所有代管角色，立即 |
| S2 | GOAL_BLOCKED、DEATH_RECOVERED、停止原因寫入帳本（F3、F10） | 除錯、玩家網頁、日記 |
| S3 | Read model 觀察興趣開關與批次寫入（F6） | 伺服器效能 |
| S4 | 容量量測（15.1） | 人口規劃 |
| S5 | 收訊 hook、inbox、Web 聊天送出接線（F4） | 玩家聊天，之後自主社交 |
| S6 | 控制權欄位、切換契約、權限表（F1） | 玩家自主前提 |
| S7 | Life Director V1 與 First Resident（第 14 節） | 第一個自主角色 |

S1 到 S3 屬於 M1 穩定化範圍，可併入現有工作線；S5 與 F 線聊天問題同源；S7 需 M3 授權。

### 16.3 需要產品決策的事項

| # | 決策 | 建議 |
|---|---|---|
| P1 | 自主角色與真人對話是否使用 LLM（需修訂 Constitution） | V1 使用模板與意圖分類，LLM 維持只寫敘事 |
| P2 | 世界居民是否使用專屬系統帳號，且不標記 is_test | 是 |
| P3 | S1 到 S3 是否併入目前 M1 穩定化工作 | 是 |
| P4 | 同一個人多帳號是否受「一人一角色」限制 | 待定，影響 D10 |


## 17. 產品決策紀錄（使用者，2026-09-29）

| # | 決策 | 結果 | 設計影響 |
|---|---|---|---|
| P1 | 自主角色與真人對話 | 直接接 LLM，限制次數 | 見 17.1；需 Project Control 同步修訂 Constitution 的 LLM 條款 |
| P2 | 世界居民帳號 | 固定名稱的帳號系列 | 見 17.2 |
| P3 | S1 到 S3 併入 M1 穩定化 | 是 | S1 已開工（17.4） |
| P4 | 同一人多帳號 | 違反一人一角色 | 見 17.3 |

### 17.1 LLM 對話邊界（P1）

```text
LLM_ROLE_IN_DIALOGUE = 產生說話內容
LLM_DECIDES_ACTIONS  = NO（組隊、交易、移動、戰鬥仍由規則與 PA 決定）
FACT_SOURCE          = Event Ledger、live status、角色設定；LLM 不得宣稱未發生的事
DELIVERY             = social_private / social_public / social_party，經 Native 既有洗頻與長度檢查
FALLBACK             = 超過額度、逾時或服務不可用時改用模板
```

次數限制（初始值，可由設定調整）：

| 層級 | 限制 |
|---|---|
| 每位居民 | 每小時 20 次、每日 100 次 |
| 每位真人玩家對同一居民 | 每小時 10 次 |
| 全伺服器 | 每日總額度（依費用設定） |
| 冷卻 | 同一對話對象 10 秒內最多 1 次 |

輸出檢查：長度 ≤ 80 字元（Native social_message_valid 上限）、敏感詞過濾、不得包含帳號密碼或金錢承諾。每次呼叫寫 decision record（對象、token 數、是否 fallback），全文只存 inbox 短期。

Constitution 目前寫 `LLM = NARRATOR ONLY`。P1 已由使用者決定；條文修訂屬 Project Control 權責，本文件只記錄決策與邊界。

### 17.2 居民帳號系列（P2）

- 命名：固定前綴加流水號，例如 `gi_resident_001` 起，角色名另取世界內名稱。
- Dashboard 既有 `character_meta.character_origin` 允許 PLAYER、ADMIN、SYSTEM、UNKNOWN；居民使用 SYSTEM，不新增值。
- `web_account_flags.is_test` 必須為 0，否則 life session 不開、帳本空白（第 11 節）。
- 不綁 Discord、不可 Web 登入；control_authority = WORLD_OWNED。

### 17.3 一人一角色（P4）

- 「一個人」以 Discord 身分認定：`account_external_identity` 已強制一個 Discord 只能綁一個遊戲帳號（`discord_identity_already_linked`）。
- 帳號層已有 `pa_auto_max_farms_per_account`（fef722d），可限制每帳號同時代管角色數。
- 剩餘漏洞：只用密碼、未綁 Discord 的玩家帳號。要讓規則成立，玩家帳號需強制綁定 Discord 才能使用代管或自主功能；此項列為 S6 的一部分。

### 17.4 S1 施工紀錄

見第 18 節。

### 17.5 追加決策（使用者，2026-09-29）

```text
DISCORD_REQUIRED_FOR_AUTONOMY = YES
```

未綁定 Discord 的帳號不得啟用角色自主。雙重把關：Web 切換 AUTONOMOUS 前檢查 `account_external_identity`；Native 在 AUTONOMOUS 狀態下每條 Life Director 指令再檢查一次，解除綁定後以 DISCORD_IDENTITY_REQUIRED 拒絕。世界居民（WORLD_OWNED）不需要 Discord。

### 17.6 個性（Genesis）第一版（使用者選方案 A，2026-09-29）

5 項隱藏氣質：sociability、risk、diligence、curiosity、sensitivity。由 `char_id` 加產生器版本決定，種子保存，重讀不重骰；以中間值為主的有界常態分布，極端值稀少；V1 只有弱影響（社交傾向影響休息時機、長度與是否回應附近點名，勤奮影響最短停留），其餘三項先保存；不漂移、不顯示給玩家。背景、早期記憶、敏感點與人格漂移維持第 61 節 TBD。實作：terminal-arpg-life-director-v0 `d54fa8d7`（Life Director V1，20 項測試）。

### 17.7 放棄角色與因果（既有文件核對）

既有決策見 `docs/character-life-social-simulation-roadmap.md`「One Active Character / Permanent Release」「Karma / Fate System」與 `docs/roadmap/character-autonomy-player-agency.md` 第 8 到 11、56 節：玩家放棄角色為不可逆的 VOLUNTARY_RELEASE，角色不刪除，轉為 FREE_AGENT／WORLD_OWNED 繼續生活，原玩家永久不能收回，帳號釋放現役名額；帳號視為跨世代的 Soul，因果為多維度（abandonment_karma、memory_strength、resentment、gratitude、attachment、fate_affinity），只影響相遇機率與傾向，不寫死結果；新舊角色不具第四面牆知識。完整 schema、Self-Emancipation 時間尺度與 Finalization Gate 均為 TBD。

與目前實作的落差：控制權表（Native ed51cb1）只有 WORLD_OWNED，尚未區分「系統居民」與「玩家放棄的自由角色」；放棄流程、現役名額與因果欄位尚未實作。

### 17.8 決策（使用者，2026-09-29）

### 17.9 自主選擇與每日回顧（使用者選方案 C，2026-09-29）

| 項目 | 決定 |
|---|---|
| 方案 | C 混合：LLM 每日提出動機與偏好地圖，角色經驗規則決定細節，合法範圍永遠由固定規則把關 |
| 日記與計畫 | 同一次呼叫：回顧今天寫日記，並訂明天計畫（每角色每遊戲日一次） |
| 依據 | 角色參數：性格文字、情緒文字、個人經驗、當日事實、合法選項；不用隨機，規則備案不含任何隨機或種子變化 |
| 情緒 | 先做壓力、自信、寂寞、想社交 4 項，每日結算，不改先天性格；保留登記式擴充空間 |
| 背景與更多性格 | 維持 TBD（player-agency roadmap §61） |
| 憲章 | 補修訂：LLM 可提出受限的每日意圖（見憲章修訂 2026-09-29） |

實作在 `feature/world-owned-life-director-v0`（Life Director V1.1），只改原始碼，未部署。

### 17.10 裝備與世界樹（使用者，2026-09-29）

| 項目 | 決定 |
|---|---|
| 玩家開啟的自主 | 自主行為不包含裝備：不穿脫、不插卡、不精煉，也不賣、存、領裝備類物品 |
| 原生自主角色 | 應可自己處理裝備；先不實作（G8L-83） |
| 世界樹 | 自主角色可使用，分三步：社交休息、補給與非裝備交易、精煉最後；追蹤 G8L-82 |
| 傳送動畫 | 決定：自主角色（玩家開啟的與原生的）傳送一律立即完成，都不播放動畫；只在時間軸記一筆 |
| 自主時的介面 | 決定（修正）：玩家開啟自主後，Web 各頁都能看，但任何影響角色的操作（含聊天、倉庫、精煉、商店）都不能做，點擊時提示「角色自主中，請先停止自主」；只保留「停止自主」；伺服器端同步拒絕（規格：pa-social-inbox-web-and-capacity-spec.md §6） |
| 自主期間的呈現 | 決定：狀態列（自主中＋停止自主）、與戰鬥紀錄上下分窗的「角色意圖區」（意圖區在上、小黑窗在下；目前打算、想法、情緒文字，與小黑窗分開）、表情同步、日記頁按鈕紅點；不採用「你不在的時候」摘要、日記彈窗、角色語氣的按鈕與提示。依 DIEGETIC_IDENTITY_RULE，角色不知道被控制；意圖區文字由 Life Director 產生，Web 唯讀（規格 §6.1、§6.2） |
| 傳送守門人名稱 | 決定：畫面與文字統一寫「海姆·馬斯克·達爾」（前、中、後名以間隔號「·」分開，U+00B7）。F 線程式註解寫法「海姆.馬斯克.達爾」只在註解，玩家可見文字一律以本寫法為準（2026-09-29） |

| # | 決策 | 結果 |
|---|---|---|
| P1 補充 | LLM 服務 | DeepSeek（OpenAI 相容 API，預設模型 deepseek-flash；金鑰只從環境變數 DEEPSEEK_API_KEY 讀取） |
| P5 | 玩家放棄角色與系統居民 | 控制規則相同（WORLD_OWNED），另記原帳號供因果使用；放棄流程等第一位居民穩定後再做 |
| P6 | 第一位居民 | 由開發者決定：劍士 Aldric，40 級，佩特（payon）一帶，帳號 gi_resident_001 |
| P7 | 測試環境 | 新增與正式伺服器隔離的測試服；見 `ops/test-server/README.md` |

## 19. 分支與卡片對照（2026-09-29，全部已推上 GitHub，本機與遠端 SHA 一致）

| 工作線 | Linear | Repo | 分支 | 存檔點 | 依賴 |
|---|---|---|---|---|---|
| M1 掛機戰鬥 | G8L-60 | ghost-island-rathena | `codex/m1-combat-engagement-v1` | fef722d | 6daacfe |
| M1 PA 穩定基礎（S1 到 S3） | G8L-74 | ghost-island-rathena | `codex/m1-pa-stability-foundation-v1` | 0414a4c | 疊在 fef722d 上 |
| 收件匣（自主線用） | G8L-71 相關 | ghost-island-rathena | `codex/pa-social-inbox-v1` | 5f994ce | 疊在 0414a4c 上 |
| 收件匣（交給 G8L-71） | G8L-71 | ghost-island-rathena | `codex/g8l71-pa-social-inbox-receive` | 1a6ec10 | 疊在 G8L-71 的 414fbed 上，可快轉合併 |
| 控制權把關 | G8L-56 | ghost-island-rathena | `codex/pa-control-authority-v1` | ed51cb1 | 疊在 5f994ce 上 |
| Life Director V1 | G8L-56 | terminal-arpg | `feature/world-owned-life-director-v0` | 717d5095 | 獨立 |
| 研究與決策 | G8L-56／G8L-54 | terminal-arpg | `codex/l-autonomy-research` | 本分支 | dd1d433b |
| 測試服與守護程式放行 | G8L-75 | terminal-arpg | `codex/test-server-isolation-v2`（取代 `codex/test-server-isolation` 33d9fcd7） | f79ab72d | Production Web 0e80fafc |
| 資料表建表腳本補回（F11） | G8L-76 | terminal-arpg | `codex/project-schema-restore` | 9ac2273f | origin/main 94604916 |

同一份收件匣有兩條分支：自主線的疊加版本（5f994ce）與提供給 G8L-71 的版本（1a6ec10），內容相同（後者多一行註解）。收件匣的合併與部署由 G8L-71／F 負責；L 視窗不合併也不部署它。本機共用分支 `fix/post-exit-web-auto-v1` 上的同名存檔點保留不動，以本表的分支為準。


## 18. S1 到 S3 施工紀錄（Native 分支 `codex/m1-combat-engagement-v1`）

| 階段 | Commit | 內容 | 測試 |
|---|---|---|---|
| S1 | 61a3beb | `handle_idle_death`：非掛機、非任務時死亡，等 `pa_idle_death_respawn_delay`（預設 10000 ms，可重載，0 關閉）讓他人原地復活，逾時以 native pc_respawn 回儲存點；寫 PLAYER_DEATH（context IDLE）與 DEATH_RECOVERED；需 PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED | 15 policy、12 wiring |
| S2 | 5f29bb9 | `note_goal_blocked`：15 個 safe-idle 出口、quest_recovery_blocked、fail_quest、兩個導航失敗出口寫 GOAL_BLOCKED（intent、原因代碼、目標地圖），同原因同 revision 去重；FARM_SESSION_STOPPED 加 reason STOP_COMMAND；原狀態轉移不變 | 9 source |
| S3 | 0414a4c | Read model 寫入合併：技能、附近實體、任務改單一多列 INSERT；六種投影內容未變時略過，最長 30 秒強制重寫；失敗或清除時忘記快取；live status、商店、精煉、倉庫不變 | 11 policy、10 source |
| S5（Native 部分） | 5f994ce | 收訊：clif_wis_message、clif_GlobalMessage（區域）、clif_party_message 三個觀察點，把送到 SERVER_AGENT 的密語、附近聊天、隊伍聊天寫入 persistent_agent_inbox；每角色 10 秒最多 30 則、保留最新 200 則；原本送訊行為不變；pa_social_inbox 預設 1；無資料表時自動停用 | 18 policy、11 source |
| S6（Native 部分） | ed51cb1 | 控制權把關：persistent_agent_control_authority（預設 PLAYER_DIRECTED）加指令 issuer／authority_epoch；分派前檢查，Web 只能控制 PLAYER_DIRECTED，Life Director 控制 AUTONOMOUS（須綁 Discord）與 WORLD_OWNED，須帶目前 epoch；舊指令視為 Web；無資料表或 pa_control_authority_fence=0 時行為不變；讀取失敗一律拒絕 | 26 policy、8 source |

共同驗證：完整 Release x64 編譯 0 錯誤；Kafra、Merchant、Refine、M1 七組、farm engagement、combat SQL 48 項、command contract 673 項全數通過。

S5 的 Web 讀取與送出、S4 容量量測的規格見 `docs/research/pa-social-inbox-web-and-capacity-spec.md`。

未完成：未合併、未部署、無 live 證據。Native Production promotion 仍依 GitHub First 規則暫停；live 驗收需授權部署後以 TEST_PLAYER 執行（非掛機死亡重生、GOAL_BLOCKED 出現在帳本、同規模下 SQL 量下降）。S3 為估算改善，實際數字由 S4 量測。

尚未處理：S3 的「有人觀看才完整輸出」需要 Web 傳遞觀察興趣，本輪先做不需改 Web 的合併與略過；S4 容量量測、S5 收訊與 Web 聊天、S6 控制權與 Discord 強制綁定、S7 Life Director。

## 20. 第三輪研究：接上真實世界前的六個問題（2026-09-29，僅研究，未部署）

### 20.1 Life Director 怎麼拿到完整掛機規則

事實：Dashboard 的 `buildCanonicalFarmRules`（`ops/ro-stack/dashboard.mjs` 約 1845 行）由五個零件組成：`loadCanonicalConfig`、`resolveFarmExecutionProfile`（`dashboard/farm-execution-profile.mjs`）、`nativeSupplyPolicy`（`persistent-agent/native-supply-policy.mjs`）、補給點表 `SUPPLY_TOWN_SERVICES`／`SUPPLY_TOWN_STORAGE`（`persistent-agent/supply-town-services.mjs`）、路線 `buildTerminalRoute` 加傳點圖。前四個已是獨立模組；只有「讀存檔點」（一行 SQL）與「讀傳點圖」（`loadWarpGraph` 快取）寫在 Dashboard 內。

事實：payon 同時有道具商（`Tool Dealer#pay3`）與倉庫（`kaf_payon`，選單第 2 項），Aldric 存檔在 payon 可以走完整補給流程，不會觸發 `SUPPLY_HOME_REQUIRED`。

建議：把這段組裝抽成共用模組 `persistent-agent/canonical-farm-rules.mjs`，存檔點讀取與傳點圖以參數注入；Dashboard 與 Life Director 都呼叫同一份。放棄兩個替代方案：呼叫 Dashboard 內部端點會讓 Life Director 依賴 Web 行程，預先算好的固定設定會在規則更新後過期。抽模組會動到 `dashboard.mjs`（A／F 的檔案），所以等 M1 穩定後以小型重構派工，Life Director 先在自己分支用同一組模組呼叫，禁止複製規則內容。

### 20.2 依等級選狩獵地圖

事實：`public/ro/data/map-info.json` 已有每張圖的怪物等級範圍 `levelRange`（排除資源怪與 Boss，取出生數占 10% 以上的代表怪）。136 張已放行掛機地圖全部有這個欄位，不需要新資料。

事實：Aldric 基本等級 40。等級範圍與 30 到 45 重疊的已放行地圖有 27 張；payon 附近是 `pay_fild04`（30 到 37）、`pay_dun01`（34 到 53）、`pay_dun02`、`pay_dun03`。目前設定用的 `pay_dun00`（17 到 30）偏低。

建議規則（決定性、可重現）：候選 = 已放行 且 `levelRange.max` 介於 等級 減 10 到 等級 加 5；排序先看離存檔城鎮的路線成本，再看等級差；性格「冒險」只把上限往上或往下移 1 到 3 級，「好奇」只在同分時換圖。地圖只在回城補給完或死亡復原後重新挑選，狩獵途中不換圖，符合「延續是預設」。

### 20.3 組隊、治療、復活對無連線代理角色的限制

事實：`party_invite`（`src/map/party.cpp` 455 行）在被邀請者 `session_isActive(fd)` 為假時直接回 `PARTY_REPLY_REJECTED`。代理角色 fd 為 0，所以玩家邀請居民一定被拒，這是原版 rAthena 行為。

事實：反方向（居民當隊長邀請玩家）在 Native 內可行：訊息函式 `clif_displaymessage` 對無效連線直接略過，邀請封包送到的是玩家端。

建議：V1 先只做「居民邀請玩家」與「居民接受已知玩家的邀請」兩條。後者需要在 `party_invite` 對代理角色改成寫入收件匣事件，由 Life Director 決定後呼叫 `party_reply_invite`，這是新 Native 能力，排在收件匣（G8L-71）合併之後。治療與復活本身在伺服器端生效，與連線無關；缺的是觀察點（誰治療或復活了居民），同樣以收件匣事件補上，只記事實不改規則。

### 20.4 DeepSeek 費用估算

來源：DeepSeek 官方價目頁 https://api-docs.deepseek.com/quick_start/pricing/（2026-09-29 經網路搜尋取得）。deepseek-flash 每百萬 token：輸入未命中快取 尖峰 0.30 美元、離峰 0.15；輸出 尖峰 1.20、離峰 0.60。尖峰為週一到週五 UTC 01:00 到 04:00 與 06:00 到 10:00（台北 09:00 到 12:00、14:00 到 18:00）。價格會變，接線前再核一次。

假設：每次對話輸入約 400 token、輸出 80 token（`maxTokens = 80`）。全服上限每日 2000 次（`dialogue.mjs` globalDay），單日最多 80 萬輸入、16 萬輸出。

最壞情況（全部尖峰、全部未命中快取、每天打滿）：每日約 0.43 美元，每月約 13 美元。全離峰約每月 6.5 美元。上限寫死在程式，超過一律改用模板回覆，所以費用有封頂。

### 20.5 正式機資料表結構沒有進 Git（新缺口 F11，高）

事實：正式機 42 張專案表（結構快照 `C:\Users\Administrator\ghost-island-test\schema\production-project-schema.sql`，只有結構無資料）中，約 19 張在 Web 與 Native 兩個 Repo 都找不到建表語句，只有後續修改欄位的腳本（例如 `ops/ro-stack/sql/012`、`013` 對 `persistent_agent_live_status`）。包含 `persistent_life_session`、`persistent_life_event`、`persistent_agent_live_status`、`persistent_agent_live_character`、`persistent_agent_rollout_*`、`web_account_roles`、`web_quest_runtime`、`character_meta`。Native 啟動時只檢查表是否存在，不會建表。

影響：從 Git 乾淨重建資料庫做不到，違反「Production 已部署但 Git 無法 fresh-checkout 重建不算完成」。測試服這次是靠正式機結構快照才建起來。

建議：新增一條小工作線，把結構快照整理成「基準建表檔」放進 Git，之後的欄位修改腳本排在它後面，並加一個測試：空資料庫套用基準加全部修改後，結構與正式機快照一致。屬於 D／A 的資料庫範圍，L 視窗不自行施工。

處理結果（使用者指示在 L 視窗直接處理，G8L-76）：001 到 009 其實在 Git 歷史中，9 月 24 日重建 V6 時沒帶過來，已逐位元組還原；010 從未提交，依正式機結構重建；另發現 Dashboard 仍在使用但建立語句已被刪除的三個在線欄位與一個索引，補成 014。全新資料庫重建後 42 表、400 欄、89 索引與正式機一致，測試為 `scripts/test-project-schema-reproducible.mjs`。

### 20.6 決策紀錄與事實日記怎麼接

事實：事件帳本 `persistent_life_event` 記「發生了什麼」（session、sequence、事件類型、facts）；`life_director_decision` 記「為什麼這樣做」（原因碼、下達的 command_id）。PL1-A 事實日記規定每句都要能追到帳本事實，LLM 不得編造。

建議：兩張表以 `command_id` 串起來。日記投影只從帳本取事實；決策紀錄只能當「意圖說明」附在事實旁邊（例如「因為藥水不足回城補給」），沒有對應帳本事實的決策不得寫成已發生的事。Life Director 下指令時把 command_id 同時寫進決策紀錄與指令表即可，帳本不需改欄位。

### 20.7 本輪結論

六題沒有需要使用者做的新產品決策。新增一個缺口 F11（資料表結構未進 Git），建議獨立派工給資料庫 owner。其餘項目都排在既有依賴後面：F 釋放部署租約、G8L-71 收件匣合併、M1 穩定。

## 21. 目前進度與下一步（接手先讀這節，2026-09-29）

Linear 主卡 G8L-56 最上方的 CURRENT STATE 與本節一致；兩邊不一致時以 Git 存檔點為準。

| 項目 | 狀態 | 位置 |
|---|---|---|
| Life Director V1.1＋資料庫接線＋裝備權限＋角色內心話 | 原始碼完成，v1 47/47、資料庫 8/8 PASS，未部署 | `feature/world-owned-life-director-v0` @ 2072675a |
| 決策、憲章修訂 | 完成 | 本分支 §17.9、憲章「修訂紀錄」 |
| 資料表建表腳本補回（F11） | In Review | G8L-76，`codex/project-schema-restore` @ 9ac2273f |
| 測試服與守護程式放行 | 已交給 F 併入下一次受控發布，等待接收（29/29、11/11、12/12 PASS） | G8L-75，`codex/test-server-isolation-v2` @ f79ab72d |
| Native：M1 戰鬥、PA 穩定、收件匣、控制權 | 已推送，等合併與部署 | §19 |

下一步依序：

1. G8L-78 LD-1 資料庫轉接與常駐程式：完成，In Review
2. G8L-80 LD-3 路程成本：完成，In Review
2a. G8L-85 L 端：內心話句型（含海姆·馬斯克·達爾傳送儀式）與 life_director_thought 完成；Web 端待 A／B
2b. 可立即做的 L 工作已完成；下一個 L 工作等 G8L-75 測試服部署後做 G8L-81 live
3. G8L-79 LD-2 共用掛機規則模組（動到 dashboard.mjs，需與 A／F 協調）
4. G8L-81 LD-4 Aldric 測試服一日 live 驗收（等 LD-1 與 G8L-75）
