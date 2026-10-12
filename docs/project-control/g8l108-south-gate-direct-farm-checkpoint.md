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

- 創角畫面的「一轉志願職業」：已由下節 PC 決定移除。
- 死亡、補給、回到掛機點沿用既有路徑，本階段只以元件與規則驗證，live 行為需 TEST_PLAYER 驗收。
- G104 HOLD 保持；部署、restart、reload、lease、Production DB 均未執行。

## 創角移除一轉志願（PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE）

PC 只針對此退場功能覆寫 G95／G103 創角凍結合約；登入、選角、名稱、性別、髮型、髮色、版面與玻璃樣式不變。

- `index.html`：整段 `fieldset.create-job`（一轉志願職業與 10 個選項）移除。`app.js` 建角 payload 移除 `targetJob`，
  G95 app 身分雜湊隨之更新，`app.js?v=g108-v1`。其他登入區塊位元組與 G95 基準（86430f46）去掉該 fieldset 後完全相同，由合約測試證明。
- `dashboard.mjs`：`createCharacter` 不再接收 targetJob；`/api/characters` 不讀取它。
- 舊資料：`terminal_target_job$` 不刪除。`noviceOnboardingRetired` 對所有角色回 true；advance／graduate／resume 回 `onboarding_retired`，
  1 秒新手任務協調器直接返回，`/api/job-target` 回 409 `first_job_intent_retired`，學院 route/talk 回 409 `first_job_route_retired`。
  世界樹轉職選項只來自 Native 規則表，不讀 targetJob。

| 範圍 | 結果 |
| --- | --- |
| G108 直接掛機元件（含舊 intent 忽略） | 11 PASS |
| 合約：登入區塊 = 基準去除 create-job、G95 app 身分 | 6 PASS |
| 新角色 Browser 桌面 + 390x844 | 16 steps PASS：無一轉志願 UI、payload 僅 name/sex/hair/hairColor、Base 8 只顯示差 2 級、10/10 顯示六個一轉、舊 thief intent 不影響、手動選劍士一次確認 |
| 世界樹 G108 / G107 完整 / G24 還原 Browser | 16 / 18 / 16 PASS |
| 轉職、卡片合成、服務入口、商人、倉庫、精煉、南門來源、同圖掛機等元件 | 全 PASS |
| `test-world-map-fog-eligibility`、`test-world-map-teleport` | ENV_BLOCKED：worktree 缺私有 `public/ro/data/map-info.json`，未修改相關檔 |
| `test-login-ui.mjs` | 斷言已改為 0 個 targetJob；需 live 8788，G104 HOLD 下 NOT_RUN |

既有限制：建角視窗的性別框、名稱欄與髮色按鈕在移除前就超出視窗右緣（凍結版面），本次依指示未改版面；頁面無水平捲動。

## 整合 CI-824 玻璃創角分支

使用者指示「直接將他的邏輯都追進來，在這邊整合」。以 merge 帶入 `codex/ci824-character-create-glass-v1` 全部 6 個提交
（`50871c80`、`80b8de74`、`835c50e9`、`12e58c83`、`a4a6929a`、`e4bce466`），保留其原始歷史，衝突逐段處理：

- `createCharacter`：採玻璃版的每帳號建立鎖、23 位元組名稱上限、保留名稱檢查；移除一轉志願必填與 `terminal_target_job$` 寫入。
  SQL 仍用 G108 `newCharacterSql`（南門出生、直接掛機標記），`status_point` 改為 `renewalStartStatusPoints` = 48。
- `index.html`：採玻璃創角卡，刪除 `fieldset.ro-create-jobs`。`app.js`：草稿、驗證、送出不含 targetJob。
- 角色選擇空白欄位、自願刪除角色（每帳號一次，需 Google＋Discord 綁定）、Google／Discord 登入與關閉密碼註冊照原樣併入。
- 測試：`test-character-create-contract` 改為驗證無志願與南門出生；外觀合約改為驗證無志願；
  `test-service-entry-admission` 補 `googleRouteHandler` 模擬；新角色 Browser 先走角色欄位頁再按「創造角色」。

未執行：48 點回填工具（預設 dry-run）、OAuth 憑證設定、live 登入／刪除角色、Production。
