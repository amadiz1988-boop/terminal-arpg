# 辛德里與布洛克精煉：隔離來源候選與 Native handoff

日期：2026-09-27。工作線：FORGE_BROTHERS_REFINE_REAL_AUTHORITY_V1。

## 結論與界線

已建立保留指定基底的精煉呈現候選，移除瀏覽器擲骰、增加精煉值與刪除裝備。
真實精煉尚未接通，預設 adapter 停用。預覽交易僅存在於 loopback fixture server，
`/api/*` 一律拒絕，沒有轉送 Production。fixture 的金額與結果用於呈現驗證，沒有定義遊戲規則。

原報告的 reload 入口缺陷在本次操作中未重現。原 Prototype 首次載入及連續兩次 reload
都能由普隆德拉走到室內並開啟精煉。保留 UNKNOWN 根因，沒有宣稱修復歷史缺陷。

## 來源與最小依賴授權

- BASE：`e4db1238fb76c34156deb155cdc41d03b3d695f3`。
- BRANCH：`codex/forge-brothers-refine-server-wiring-v1`。
- WORKTREE：`C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-server-wiring-v1\terminal-arpg`。
- REPORT_READ：`C:\Users\Administrator\Pictures\ROIMG\SindriandBrok\FORGE_BROTHERS_REFINE_V1_REPORT.md`。
- Prototype：`C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-v1\terminal-arpg`，
  branch `codex/forge-brothers-refine-v1`，HEAD `2aefa4caf0ccfc6557d93f28c7e7f61eaaeb638e` 加報告三個檔案的 working tree 修改。
- 原工作樹另有 CURRENT_STATUS 修改及 untracked 地圖檔；全部保留。
- 指定基底沒有城鎮服務 UI 或其依賴。使用者另行明確授權「允許最小精煉依賴整合，保留指定基底」。
- 只抽出精煉 UI、共用視窗/marker helpers、精煉區域及既有預覽導航。沒有匯入 Merchant、Kafra 或其設定功能。
- `app.js` 只加入既有 paintMinimap 掛鉤與 requestMinimapPaint；`index.html` 只載入精煉 CSS/模組。

```text
PROTOTYPE_FILES = ops/ro-stack/dashboard/town-service-ui.js
                  ops/ro-stack/dashboard/town-service.css
                  ops/ro-stack/dashboard/town-service-assets.json
REFINE_ENTRY_SYMBOL = renderMarkers -> startIntent -> advance -> openSurface
REFINE_MODAL_PANEL_SYMBOL = refineSurface
SIMULATED_RESULT_SYMBOL = button click chance / Math.random; showResult local mutations (removed)
SUCCESS_PRESENTATION_SYMBOL = showResult / FORGE_REACTION.success / REFINE_SOUND.success
FAILURE_PRESENTATION_SYMBOL = showResult / FORGE_REACTION.fail / REFINE_SOUND.fail
REFINE_AUDIO_SOURCE = data0.grf data/wav/effect/refine/bs_refine_*.wav
DESKTOP_ACCEPTED_STATE = 原 Forge 場景、三格、左側清單、鐵砧下方按鈕
MOBILE_ACCEPTED_STATE = 場景下方按鈕及清單，保留 16:9 場景
DEPLOYMENT_PRECONDITIONS = D Native contract + private assets + canonical SHA release + real Player acceptance
```

## 入口生命週期

```text
ENTRY_BUG_REPRODUCED = NO (本次原 Prototype 首次載入及 reload x2 均開啟)
FIRST_BROKEN_TRANSITION_ENTRY = UNKNOWN
ENTRY_HANDLER_REGISTERED = YES (新 marker 建立時 addEventListener)
ENTRY_HANDLER_SURVIVES_RELOAD = YES (本次 Browser 重建後重新註冊並成功操作)
STALE_DOM_REFERENCE = NOT_OBSERVED (markerLayer 每次查詢當前 DOM)
DUPLICATE_BINDING = NOT_OBSERVED (既存 marker 按 key 重用；listener 僅於建立時加入)
ENTRY_STATE_INITIALIZATION = 每頁 intent/position/surface=null；paintMinimap 提供位置
ENTRY_OPEN_CONDITION = createServiceIntent -> NAVIGATING -> advanceServiceIntent inServiceZone -> OPEN
ENTRY_ROOT_CAUSE = UNKNOWN
MINIMAL_ENTRY_FIX = NONE; 歷史失敗缺乏重現證據
REFINE_ENTRY_AFTER_RELOAD = PASS_ISOLATED (candidate reload x2)
REFINE_ENTRY_REOPEN = PASS_ISOLATED (close/reopen 讀回 +5)
REFINE_ENTRY_MOBILE = PASS_ISOLATED (390x844 fresh/reload/reopen)
PAGE_SWITCH_RETURN = PASS_ISOLATED (系統 -> 掛機保留精煉畫面)
```

## 瀏覽器權威移除

Prototype 有三個結果權威位置：`Math.random() < chance`、`item.refine += 1`、
`items.splice(...)`。另移除 Web hardcoded safe limit 與必定損毀文案。
火花角度、距離與延遲的三處 Math.random 保留，僅為 PRESENTATION_ONLY。
費用與材料欄位取自 adapter snapshot。Native adapter 尚未建立，Production 不啟用。

`refine-session.mjs` 提供呈現測試 seam，沒有宣告新的正式 endpoint 或 Native JSON schema。
送出前鎖定 pending、保留選取時的 index/itemId/generation；成功與失敗均等待 readback。
無法確認的回覆、讀回失敗、generation 未前進時不播結果，停用同一 session 後續送出。
關閉會 dispose session、清除動畫 timer 並停止精煉音效。
拒絕時保留讀回的裝備清單及事實錯誤文字。

```text
CLIENT_REFINE_RESULT_AUTHORITY_COUNT_BEFORE = 3 (上述三個結果決定/修改位置)
CLIENT_REFINE_RESULT_AUTHORITY_COUNT_AFTER = 0
ANIMATION_IS_REFINE_AUTHORITY = NO
AUDIO_IS_REFINE_AUTHORITY = NO
REFINE_READBACK_IS_AUTHORITATIVE = BLOCKED_NATIVE
PLAYER_REFINE_REQUEST_COUNT = 1 in isolated double-click fixture; real Player NOT_RUN
DUPLICATE_CLICK_DOUBLE_REFINE = NO in presentation tests; Native NOT_PROVEN
REPLAYED_COMMAND_DOUBLE_REFINE = NO in fixture receipt test; Native BLOCKED
```

## rAthena 實際權威

Native source：`C:\Users\Administrator\source\ghost-island-rathena`，唯讀。
開始觀察 HEAD `dd62c0d274c695e599e0757db55d817b96126e6c`，當時 D 有 dirty 修改。
結束重新核對 HEAD `4e685bcba4607901049bcc16d90d564fa451df5c`；下列四檔 hash 相同，
相關已讀檔案狀態乾淨。D 下一棒仍須使用當時最新 canonical candidate。

| 檔案 | SHA-256 |
| --- | --- |
| src/map/clif.cpp | ee4d614d7f49367f6f2fe7148bcd5f86a7bc41affcc9176ccbd1feb6e51bdba8 |
| src/map/status.cpp | 663760b675852c97b40ee853a6fa92f66dbc15d5bbaed38405f2346912767793 |
| src/map/persistent_agent.cpp | 10ef438c6b2fc278abab7a6d22f7d18cf9523facc1fab74858829bfdd8b1bc46 |
| src/map/persistent_agent_state.cpp | d0aa0f45bed8b69b98e3868f4431b39ebfb749d66bc97f54e2c57cd84ef98ec8 |

| 權威 | 精確來源 |
| --- | --- |
| NPC 與路徑選擇 | npc/merchants/refine.txt:526，Hollgrehenn；feature.refineui 開啟時呼叫 refineui()，否則 refinemain |
| Eligibility | clif.cpp:22658 clif_parse_refineui_refine；status.cpp:453 RefineDatabase::findLevelInfoSub / :486 findLevelInfo |
| 物品種類/level | status.cpp:503 calculate_refine_info；武器 weapon_level、防具 armor_level、影子裝備分類 |
| 精煉值 | sd->inventory.u.items_inventory[index].refine |
| 費用、材料、成功率 | refine_db.findLevelInfo -> info->costs -> s_refine_cost；status.hpp:92 |
| 設定來源 | status.cpp:167 getDefaultLocation -> db/refine.yml，依模式匯入 db/re/refine.yml，另有 db/import/refine.yml |
| 結果 | clif.cpp:22770 附近 cost->chance >= rnd()%10000，沿用現行比較式，Web 不重建成功率 |
| 物品修改 | 同函式 item->refine、pc_delitem；結果後 clif_refineui_info |
| 失敗行為 | 同函式 blessing 保留；breaking_rate 分支損毀；downgrade_amount 分支降級；其餘保留 |
| 回覆 enum | clif.hpp:767 e_ack_itemrefining：SUCCESS=0, FAILURE=1, DOWNGRADE=2, FAILURE2=3 |

Production 的 feature.refineui、生效 import overrides、各物品實際費用與機率皆 NOT_MEASURED。
本次證明 source 的 Renewal UI authority 路徑，沒有證明 Production 正在採用哪個入口。

### 驗證與 mutation 順序

`clif_parse_refineui_refine` 檢查 UI open、index、item data、identified、未 broken、
refine level info/costs、材料存在、blessing 適用與数量、material 對應 cost。
接著 `pc_payzeny`，再 `pc_delitem` 材料，再刪 blessing，最後擲骰及修改目標裝備。
扣 Zeny 後刪材料/blessing 失敗直接 return，這段入口沒有 rollback。
此觀察表示零扣款不變量未證明，沒有宣稱本次發生實際玩家損失或證明失敗分支必然可達。

## D_NATIVE_HANDOFF

```text
NATIVE_BRIDGE_REQUIRED = YES
EXISTING_REFINE_COMMAND = NO (指定 Web ownershipActions 與 Native process_commands 未暴露 refine)
REQUEST_SCHEMA = NONE for real PA refine
RESULT_SCHEMA = NONE for PA refine; existing client enum e_ack_itemrefining above
AUTHORITY_PATH = Native refinement exists; Web/PA headless refine bridge absent
NATIVE_BASE_REQUIRED = 接手時最新 D canonical candidate; last observed 4e685bcba4607901049bcc16d90d564fa451df5c
```

EXACT_NATIVE_FILES / EXACT_SYMBOLS：

1. `src/map/clif.cpp`：clif_refineui_info、clif_parse_refineui_refine。抽取可供 headless 呼叫的原交易核心，
   保留成本與成功/失敗語意；不要偽造 fd、RFIFO 或 Native Client。
2. `src/map/clif.hpp`：e_ack_itemrefining。沿用已存在四種結果，將 command rejection 與執行後失敗分開。
3. `src/map/status.cpp` / `status.hpp`：RefineDatabase::findLevelInfo/Sub、calculate_refine_info、s_refine_cost。
   由 Native 輸出 eligibility、材料選項、費用、風險，Web 不保存玩法規則。
4. `src/map/persistent_agent.cpp`：process_commands、process_equipment_command、parse_equipment_payload、
   resolve_equipment_index、inventory_fingerprint、refresh_inventory_generation，及 :11962 起既有 read-model exporter。
5. `src/map/persistent_agent_state.cpp` / `.hpp`：persistent_agent_state_begin_player_mutation_command、
   persistent_agent_state_confirm_command、persistent_agent_state_reject_command_reason。
6. 唯讀契約核對：`npc/merchants/refine.txt` Hollgrehenn、`db/refine.yml` 與模式/import chain。

CURRENT_CONTRACT：Equipment 既有 itemId + inventoryIndex + optional inventoryGeneration；
index 缺省時可依 itemId 搜尋。refine 必須使用精確 index，禁止以 itemId 替換選中的另一件裝備。
Web 現有 read model：dashboard.mjs:2368 包含 inventory_index、inventory_generation、item_id、
amount、equip_mask、identified、refine、cards。unique_id 沒有直接暴露，但 Native fingerprint 包含它。

MISSING_REQUEST_FIELDS / ITEM_IDENTITY_REQUIREMENT：由正式身分推導 account/char；
必填 commandId、expectedRevision、inventoryIndex、itemId、inventoryGeneration 及已由 Native 提供的材料/操作選項。
需要由 D 定義 service context；quote/operation 名称由 Native 契約決定。
在執行前重新核對 generation、欄位型別、擁有者、角色狀態、數量、物品合法性與當前精煉等級。
不能以最新 generation 替換 Browser 觀察的 generation。需證明 restart、slot reuse、unique_id 變更仍拒絕 stale。

MUTATION_SAFETY_REQUIREMENT：所有可拒絕條件在扣款前驗證，正式拒絕的 Zeny/material/item delta 都為 0。
支付或刪材料中途失敗須具明確恢復/rollback 或不可重試的 uncertain receipt，禁止回覆乾淨 REJECTED。
逐一驗證一般材料與 blessing 失敗點、不可精煉、上限、未鑑定、破損、錯物品、死亡/所有權衝突。
實際成功/失敗成本、降級/損毀/保留均依 refine_db。

IDEMPOTENCY_REQUIREMENT：既有 begin_player_mutation 以 revision CAS 與 QUEUED -> ACCEPTED 交易准入。
這只證明既有 command admission，不等於 refine 跨重啟 exactly-once。
同一 commandId 重放必須回覆原 receipt，不再次消耗；並行不同 ID 使用同一舊 revision/generation 只能准入一次。
補齊 mutation 後、confirm/save 前崩潰的處理與有界測試，UNKNOWN 不自動重試。

MISSING_RESULT_FIELDS：commandId、command status/reason、原 enum outcome、選中 identity、
before/after refine/item存在狀態、ZENY/material實際 delta、對應 readback revision/generation，
並提供 ambiguous execution 與拒絕的區分。這是需求欄位清單，尚非已存在的 Native schema。

PROJECTION_REQUIREMENT：在成功、降級、損毀與保留失敗後，提供一致的 Equipment/Inventory/Zeny/material projection。
Web 等待匹配 receipt 的 snapshot 後再呈現。Native 對合法零成本且無物品改變結果如需允許 generation 不變，
應提供可核對的 transaction revision；目前呈現 seam 對未前進 generation 採 fail-closed。

D handoff 僅保存在本報告，沒有向其他對話送訊息，也沒有修改 Native。

## PRIVATE_ASSET_HANDOFF

`ops/ro-stack/dashboard/town-service-assets.json` 是此次精煉限定清單，包含 14 個 PNG、4 個 WAV，
以及 forgeArt 的 4 個影片/圖片 hash。每個檔案都有完整 SHA-256；WAV hash 與原報告 manifest 全數相符。

ASSET_SOURCE_PATH：PNG/WAV 為 Prototype root + `public` + `webPath`；forgeArt 各列提供完整 sourcePath。
PUBLIC_REPO_CURRENTLY_TRACKED=NO，PRIVATE_PROMOTION_REQUIRED=YES。
ASSET owner 需依 hash 將這份精確清單納入 `C:\Users\Administrator\source\ghost-island-assets` 的私有套件，
回覆 immutable private package/ref 與 materialization mapping。此工作線沒有修改私有 repo。
原 manifest 未完整涵蓋的 PNG 只核對 output hash/尺寸，sourceVerified=false；保留原始 BMP hash 的證據缺口。
所有音效 clientBehaviorVerified=false；本次沒有驗證原 Client 的播放時機。

```text
PUBLIC_LICENSED_BINARY_NEW_COUNT = 0
PRIVATE_ASSET_PROMOTION_REQUIRED = YES
REFINE_AUDIO_PRESENTATION_PRESERVED = YES (mapping + bytes); actual speaker listening NOT_MEASURED
```

## 測試與 Browser 證據

合法起點：loopback 靜態預覽 fixture，無登入、無正式角色、無第二套遊戲 runtime。
測試層級：component / presentation integration / isolated Browser。TEST_ACCELERATION=NO。
跨層正式 Synthetic/live scenario=NOT_RUN，本次未接 Native bridge。

| 檢查 | 結果 |
| --- | --- |
| node --test scripts/test-refine-authority.mjs | PASS 13/13 |
| Fixture HTTP receipt replay / stale identity | PASS；重放同 ID 請求計數 1、stale 後物品/金錢/材料不變；非 Native 證據 |
| test-world-map-map-only-intent.mjs | PASS 2 cases |
| test-player-world-map-projection.mjs | PASS |
| test-m1-config-capability-gate.mjs | PASS 46 fields / 9 sections |
| test-world-map-teleport-presentation.mjs | 10 PASS、1 blocked by missing public/ro/client/sfx/official/ready_portal.wav |
| test-minimap-terrain.mjs | BLOCKED missing .local/ro-stack/openkore/fields；沒有啟動 OpenKore |
| JavaScript syntax / git diff --check | PASS |
| Desktop 1440x900 | PASS_ISOLATED fresh、reload x2、重開、分頁返回、pending、雙擊、成功/失敗/拒絕 |
| Mobile 390x844 | PASS_ISOLATED fresh、reload、重開、pending、雙擊、成功/失敗/拒絕、無水平溢位 |
| 真實裝備讀回 / Native mutation / Production | BLOCKED_NATIVE / NOT_RUN |

Browser 成功：fixture 回覆後 +4 -> +5，請求 1、Zeny 1000 -> 950、材料 10 -> 9；
重開仍讀回 +5。拒絕：原 +4 清單保留，Zeny 1000、材料 10，無 success/fail 結果畫面。
桌機與手機保留已接受的場景、三格、成功/失敗圖片和按鈕位置。
手機場景依容器等比例呈現；一件 fixture 裝備較原五件清單少，捲軸與可用寬度隨內容變動。
候選預覽的原彩色小地圖素材缺件，顯示碰撞地圖；不能將它列為完整 minimap asset PASS。
原 Prototype 的 `public/ro/client/items/Knife.png` 與 `Phracon.png` 也不存在，fixture 沿用路徑時
裝備/材料小圖示缺件。已保留場景、槽位與結果圖，完整視覺素材驗收為 PARTIAL，交 ASSET 補齊既有 item icon package。
DESKTOP_VISUAL_REGRESSION=PARTIAL_ASSET_GAPS，MOBILE_VISUAL_REGRESSION=PARTIAL_ASSET_GAPS。

截圖保存於工作樹同層 `evidence/`，不提交含授權素材的截圖：
desktop-success.png、desktop-failure.png、desktop-rejection.png、mobile-ready.png、
mobile-success.png、mobile-failure.png、mobile-rejection.png、prototype-mobile.png。

## 參考與相容性

Atlas 已查 `docs/openkore-reference/reference-index.yml` 的 INVENTORY/EQUIPMENT 與
`docs/rathena-reference/reference-index.yml` 的 ITEM/INVENTORY。沿用 observed -> request ->
server-confirmed readback 原則，分類 ADAPT。沒有執行 OpenKore，沒有移植其規則。
精煉專用 OpenKore upstream/last-good transaction dossier 尚未建立，REFERENCE_GAP=NOT_CONFIRMED，
OPENKORE_REFERENCE_GATE=BLOCKED_FOR_GAMEPLAY_ACCEPTANCE；不宣稱真實玩法等價。
原 UI skill 指定的部分舊 baseline/index 文件在 e4db 基底不存在；此候選依使用者指定 Prototype 報告
與 exact assets 交接，不宣稱 Client fidelity 完整驗證。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY=PASS_SOURCE_BOUNDARY：呈現層沒有新的 gameplay executor，
正式意圖仍須由 PA/rAthena 執行，可供未來 Life/Social intent 重用。

## F_RECOMMENDED_LIVE_ACCEPTANCE（此輪不執行）

先取得 D 正式契約、私有素材 release、canonical source checkpoint 及受控部署授權。
TEST_SUPERUSER 建立可拋棄裝備/資源前置；TEST_PLAYER 走實際 Browser 精煉。

1. 成功：記錄 char/item identity、index/generation/refine、Zeny/material before；只按一次；核對
   Native receipt SUCCESS、各項 after、matching projection revision、桌機與手機成功呈現。
2. 失敗：僅在合法可安全重現且使用可拋棄裝備時測試；依 Native breaking/downgrade/blessing
   實際分支核對結果與成本，不強迫珍貴裝備失敗。
3. 拒絕：不足資源、舊 generation、換槽、錯擁有者各自核對三項 delta=0，Browser 只顯示事實錯誤。
4. 雙擊、同 ID 重放、不同 ID 同 revision、執行中關閉/重開與 receipt 不明時不重送。

## 最終狀態

```text
LAST_GOOD = 使用者接受的 Prototype 視覺/音效；非 gameplay PASS
CURRENT = isolated presentation candidate; real adapter disabled
FIRST_BROKEN_TRANSITION = Web/PA refine command missing; historical reload defect UNKNOWN
ROOT_CAUSE = no headless refine contract; Native payment/deletion rejection safety unproven
MINIMAL_FIX = refine-only import; remove client result authority; pending/readback/cleanup guard
REFINE_PROTOTYPE_IMPORTED = PASS_REFINE_ONLY
REFINE_DESKTOP_BROWSER = PASS_SOURCE_SUPPORTED_FIXTURES
REFINE_MOBILE_BROWSER = PASS_SOURCE_SUPPORTED_FIXTURES
REFINE_READBACK_IS_AUTHORITATIVE = BLOCKED_NATIVE
NATIVE_BRIDGE_REQUIRED = YES
PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
READY = SOURCE_REVIEW_AND_D_HANDOFF
DONE = NO
EXPECTED = real authoritative refinement + historical entry defect closure
ACTUAL = isolated presentation passes; real contract blocked; historical entry defect not reproduced
OWNER = REFINE source candidate; D Native bridge; ASSET private promotion
NEXT_REQUIRED_ACTION = D completes above bounded contract, then REFINE wires exact adapter and repeats acceptance
```

Git checkpoint 為包含本報告的提交；精確 SHA 與 push 狀態由工作線最終回覆提供。

隔離重現命令：

```powershell
node scripts/preview-refine-authority.mjs --port 18880 --prototype-root 'C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-v1\terminal-arpg'
node --test scripts/test-refine-authority.mjs
```

Browser 使用 `http://127.0.0.1:18880/` 走原預覽導航；`?previewAt=prt_in,63,60`
從精煉區開始。`result=failure`、`result=rejected`、`result=blocked` 僅選擇隔離 fixture，
沒有對應 Production endpoint。
