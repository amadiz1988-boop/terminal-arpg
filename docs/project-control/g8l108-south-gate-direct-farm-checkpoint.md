# G8L-108 南門出生與直接 Auto Farm 來源交接點

PC 以 `G8L108-UI-ea099a41-04ae1c14-20261003` 關閉 UI 階段後開始本階段。使用者接受的
UI 最終版本為 `d7fa2f9b`（手機底部導覽與功能頁靠下對齊），本階段以它為基線。

```text
CURRENT_PHASE = FUNCTION_SOURCE_READY_FOR_PC_REVIEW
SOUTH_GATE_MAP = prt_fild08
SOUTH_GATE_X = 170
SOUTH_GATE_Y = 375
SOUTH_GATE_SAVE_POINT = prontera 150,33 (South Gate Kafra kaf_prontera2)
NOVICE_QUEST_USED = NO
AUTO_QUEST_USED = NO
SECOND_CONTROLLER_CREATED = NO
AUTOFARM_ENTRY_SEAM = existing world-map farm activation (queuePlayerWorldMapTeleport -> queueArrivedFarmActivation -> start_farm)
AUTOFARM_EXACTLY_ONCE = persisted activation commandId + ledger payload hash + in-flight refusal + done marker
DEATH_RECOVERY_PRESERVED = YES (canonical rules: deathRecoveryEnabled; save point = South Gate Kafra)
SUPPLY_PRESERVED = YES (canonical farm rules and existing supply preflight)
RETURN_TO_GRIND_PRESERVED = YES (existing relocation coordinator; grind target prt_fild08)
QUEST_UI_ACTIVATED = NO
NATIVE_SOURCE_CHANGED = NO
PRODUCTION_TOUCHED = NO
READY / DONE = FUNCTION_SOURCE_READY_FOR_PC_REVIEW / NO
```

## 南門座標證據

`scripts/test-south-gate-spawn-source.mjs --native-root <canonical Native>` 對 canonical
Native 原始檔逐項驗證，8 項 PASS：

1. `npc/warps/cities/prontera.txt:24`：`prontera,156,22,0 warp prt001 3,2,prt_fild08,170,375`。
   普隆德拉南門出城的 warp 目的地就是此格。
2. Renewal 載入鏈：`npc/re/scripts_main.conf` 匯入 `npc/scripts_warps.conf`，後者載入上述檔案；
   `npc/re/warps/cities/prontera.txt` 沒有覆寫 `prt001`。
3. `src/map/map.cpp` 的 `map_gat2cell` 可走格類型為 0/2/3/4/6，測試以原始碼比對。
4. `db/re/map_cache.dat`：prt_fild08 為 400x400，(170,375) 的 gat=0，周圍 8 格皆可走。
5. 此格不在 prt_fild08 任何 warp 觸發範圍內；最近的 `prtf004`（170,378，範圍 3x2）邊界距離 1 格，
   不會一出生就被傳回城內。
6. prt_fild08 不是 town mapflag，`npc/re/mobs/fields/prontera.txt` 有 21 行怪物生成（Poring、Lunatic、Fabre 等）。
7. 專案農場登記表：`farmable=true`、`farmSelectionAvailable=true`、`researchStatus=PROVEN_STANDARD_EXECUTION`。
8. 存檔點：`npc/kafras/kafras.txt` 南門卡普拉 `kaf_prontera2` 的 `savepoint "prontera",150,33`，
   Renewal 經 `npc/scripts_athena.conf` 載入，prontera 為 town。

## 流程

```text
CREATE_FLOW_BEFORE = create -> iz_int academy spawn + terminal_target_job$ -> claim_agent
  -> queueOnboardingAdvance (start_navigation / start_quest_sequence novice_onboarding, AUTO_QUEST)
  -> Web maybeAutoFirstJob advance/graduate + 1s reconcileNoviceOnboarding
CREATE_FLOW_AFTER = create -> prt_fild08 170,375 (save prontera 150,33), no first-job target,
  grant g8l108_direct_autofarm -> claim_agent (unchanged)
  -> 1s reconcileDirectAutoFarm: wait SERVER_AGENT + resident -> existing world-map farm activation
  on prt_fild08 once -> AUTO_FARM confirmed -> grant g8l108_direct_autofarm_done
```

「直接 Auto Farm」在現行架構的定義：沿用玩家在世界地圖選擇目前所在農場地圖的同一條路徑
（同地圖即直接 start_farm，不傳送、不收費、不冷卻），canonical 農場規則包含拾取、存活與死亡回復。
指令權限、ownership 與 rollout 驗證都走原本的 `queueOwnershipCommand`。
沒有新增 Auto Farm 引擎，也沒有新增控制器。

精確一次的保證層：

- 啟動 commandId、revision 與規則在送出前寫入持久化 relocation，重啟或不確定回應時只重送同一筆。
- 指令帳本以 payload hash 判定重複，不同內容會被拒絕。
- 已有進行中的搬移時，世界地圖路徑回 `farm_relocation_in_progress`，協調器視為同一個啟動，不重送也不計失敗。
- 確認 AUTO_FARM 後寫入 done 標記，之後不再處理。
- 玩家先動手（開世界樹服務或移到其他地圖）時，協調器記錄結果並退出，不覆蓋玩家。
- 失敗最多重試 5 次，每 5 秒一次。

新手任務退場：新角色不寫 `terminal_target_job$`。沒有這個值的角色呼叫
`/api/onboarding/advance`、`/api/onboarding/graduate` 時，在送出任何指令前回 `onboarding_retired`。
進度投影標示 `retired` 並回報 complete，前端既有的自動一轉就不會發出請求。
舊的 1 秒新手任務協調器只挑有 target 的角色，新角色不會被選中。
舊角色、Quest Runtime 與歷史 vertical slice 原封不動。

## 驗證

| 範圍 | 結果 | 層級 |
| --- | --- | --- |
| 南門來源證據 | 8 PASS | canonical Native 原始檔、map_cache、登記表 |
| G108 直接掛機元件 | 10 PASS | 真實 dashboard 函式抽出 + SQL／控制器 double |
| 既有農場路徑（同圖啟動、地圖意圖、協調分類、補給切換） | 全 PASS | 元件 |
| 新角色 Browser | 10 steps PASS（桌面 + 390x844） | 真實 index.html／app.js，合成 HTTP |
| G108 世界樹 Browser | 16 steps PASS | 同上 |
| G107 模板完整版 / G24 還原 Browser | 18 / 16 steps PASS | 同上 |
| 導覽合約、服務入口、商人、倉庫、精煉、卡片合成、轉職元件 | 全 PASS | 元件 |
| 真實 Native／MariaDB／TEST_PLAYER 創角與掛機 | NOT_RUN | — |

`test-first-job-change.mjs` 與 `test-expanded-first-job.mjs` 需要 live 伺服器與私有憑證，
此隔離環境無法執行（缺 `.local/ro-stack` 憑證與 `public/ro/data/skill-trees.json`）。

## 待決定

- **創角畫面仍顯示「一轉志願職業」。** 伺服器已不使用這個選擇。該區塊受 G95 凍結合約保護（登入／選角／創角需逐字不變），
  且屬 G103 創角工作線，本階段不修改。建議由 PC 決定是否授權在 G103 或 G108 UI 階段移除。
- 死亡、補給、回到掛機點沿用既有路徑，本階段只以元件與規則驗證，live 行為需 TEST_PLAYER 驗收。
- G104 HOLD 保持；部署、restart、reload、lease、Production DB 均未執行。
