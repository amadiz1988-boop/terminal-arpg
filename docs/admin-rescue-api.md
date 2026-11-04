# G8L-220 管理員救援 API

基底：6678ce857216781f798ae715fada05ddfdcb2f9e。
model=gpt-6.1-sol effort=ultra。
本規格供 Claude 的 server-ops.html/js 接線。本 run 僅 source 與 fixture，正式環境未操作。

## 共通契約

沿用 /api/admin 的認證與 origin/support 邊界：本機 x-ro-local-admin-token；既有 Admin Browser 認證同樣適用。JSON Content-Type。
POST 共同欄位 requestId 為 UUID，expectedRevision 為 Native PA 非負整數 revision。
回應 202 僅代表已排隊，state=QUEUED；成功須由 GET 結果確認 command.status=CONFIRMED、resultingRevision 及相符的權威 readback。
每次首次操作備份 char、persistent_agent_state、canonical config 與 inventory/storage 原始列及欄位清單，保存到 .local/ro-stack/admin-rescue/backups/:charId/:requestId.json 並 fsync 後，才提交 Native 指令或保存設定。備份 hook 失敗回 503 BACKUP_FAILED；稽核寫入失敗阻擋後續寫入。
管理員只提交 intent，Native 執行玩家資料變更。

## 端點

| 操作 | 路徑 | 方法 | 既有執行路徑 |
| --- | --- | --- | --- |
| 停止掛機 | /api/admin/characters/:charId/agent/stop | POST | stop_farm，取消既有 Web pending relocation/resume |
| 設定打怪地點 | /api/admin/characters/:charId/grind-target | POST | 既有 queueManualRainbowIntent 地圖選擇流程，會安全停止、補給、移動並開始指定地圖掛機 |
| 修改補給設定 | /api/admin/characters/:charId/supply-rules | POST | canonical config CAS 與 configure_supply_policy |
| 存倉 | /api/admin/characters/:charId/storage-deposit | POST | service_storage_deposit，每次一個精確物品 |
| 離線安全解除隔離 | /api/admin/characters/:charId/quarantine-recovery | POST | recover_quarantined_to_idle，Native 原子 CAS 與 request_load |
| 指令結果 | /api/admin/characters/:charId/rescue-commands/:requestId | GET | Native 指令與權威 readback |
| 隔離恢復結果 | /api/admin/characters/:charId/quarantine-recovery/:commandId | GET | 既有隔離恢復結果 transport |
| 救援前狀態 | /api/admin/characters/:charId/rescue-state | GET | PA revision、canonical config、Kafra snapshot |

### 停止掛機

```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":106}
```
```json
{"ok":true,"charId":150035,"action":"stop","state":"QUEUED","requestId":"12345678-1234-4234-8234-123456789abc","command":{"commandId":"12345678-1234-4234-8234-123456789abc","action":"stop_farm","status":"QUEUED","expectedRevision":106},"backupId":"12345678-1234-4234-8234-123456789abc"}
```

### 打怪地點

```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":107,"mapId":"prt_fild08"}
```
202 回應範例：
```json
{"ok":true,"charId":150035,"action":"grind-target","state":"QUEUED","requestId":"12345678-1234-4234-8234-123456789abc","command":{"commandId":"22345678-1234-4234-8234-123456789abc","action":"world_map_teleport","status":"QUEUED","expectedRevision":107},"operation":{"reason":"WORLD_MAP_TELEPORT_QUEUED","targetMap":"prt_fild08","cost":0,"cooldownSeconds":0},"backupId":"12345678-1234-4234-8234-123456789abc","configRevision":null,"resultUrl":"/api/admin/characters/150035/rescue-commands/12345678-1234-4234-8234-123456789abc"}
```
數值為格式示例，operation 與 cost/cooldownSeconds 由既有地圖流程回傳。此流程包含移動／開啟掛機；UI 使用此語意標示按鈕。未知地圖、未開放地圖及補給需求維持既有錯誤碼。地圖流程未確認前不可顯示救援完成。

### 補給規則

configRevision 是 canonical config 的 revision，獨立於 PA expectedRevision。
supply 為完整 canonical config.supply，保留其他設定。
```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":108,"configRevision":4,"supply":{"enabled":true,"weightTriggerPercent":80,"inventorySlotTrigger":95,"services":{"storage":{"enabled":true,"npc":"","npc_steps":"","distance":3,"minZeny":50,"keepOpen":false},"sell":{"enabled":false,"npc":"","npc_steps":"s","distance":3},"buy":{"enabled":true,"rules":[{"item":"501","disabled":false,"minAmount":10,"maxAmount":80,"batchSize":100,"npc":"","npc_steps":"b","distance":3,"standpoint":"","price":0,"zeny":"","isMarket":false,"onlyIdentified":false,"conditions":{"hp":"","sp":"","whenStatusActive":"","whenStatusInactive":"","timeout":0,"onAction":"","notOnAction":"","inInventory":"","aggressives":"","inLockOnly":false,"notInTown":false}}]},"withdraw":{"enabled":false,"rules":[]}},"tools":{"butterflyWing":{"itemId":602,"presenceBased":true,"nonConsumable":true,"weight":0,"required":true}},"loot":{"autoLoot":true,"autoStore":false},"itemRules":[{"item":"all","keepAmount":0,"pickup":1,"storage":true,"sell":false,"cartAdd":false,"cartGet":false},{"item":"501","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"502","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"503","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"504","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"601","keepAmount":1,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"602","keepAmount":1,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false}]}}
```
以上為完整 canonical supply 的有效範例。UI 從 rescue-state.config.supply 取得該角色完整物件後修改，保留未編輯的欄位。先停止 SERVICE_FAILED 至 PERSISTENT_IDLE；只有 PERSISTENT_IDLE 或 AUTO_FARM 能套用規則。
202 回應範例：
```json
{"ok":true,"charId":150035,"action":"supply-rules","state":"QUEUED","requestId":"12345678-1234-4234-8234-123456789abc","command":{"commandId":"12345678-1234-4234-8234-123456789abc","action":"configure_supply_policy","status":"QUEUED","expectedRevision":108},"operation":null,"backupId":"12345678-1234-4234-8234-123456789abc","configRevision":5,"resultUrl":"/api/admin/characters/150035/rescue-commands/12345678-1234-4234-8234-123456789abc"}
```
設定已保存與 Native 已套用分別判讀。

### 存倉

先停止掛機到 PERSISTENT_IDLE，從 rescue-state.kafra 選取當前可存倉物品。
NPC、accountId、storId、storageMenuIndex 由 server 的新鮮 snapshot 解決。
```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":109,"itemId":501,"inventoryIndex":0,"inventoryGeneration":21,"storageGeneration":7,"quantity":50,"itemIdentity":{"internalId":1,"itemId":501,"equip":0,"identify":1,"refine":0,"attribute":0,"expireTime":0,"favorite":0,"bound":0,"equipSwitch":0,"enchantGrade":0,"uniqueId":"0","cards":[0,0,0,0],"options":[{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0}]}}
```
202 回應範例：
```json
{"ok":true,"charId":150035,"action":"storage-deposit","state":"QUEUED","requestId":"12345678-1234-4234-8234-123456789abc","command":{"commandId":"12345678-1234-4234-8234-123456789abc","action":"service_storage_deposit","status":"QUEUED","expectedRevision":109},"operation":null,"backupId":"12345678-1234-4234-8234-123456789abc","configRevision":null,"resultUrl":"/api/admin/characters/150035/rescue-commands/12345678-1234-4234-8234-123456789abc"}
```
完成須 Kafra receipt=CONFIRMED、精確 intent 相符及 inventory/storage readback 相符。STALE 必須重新讀 snapshot，保留舊 requestId 僅用於相同 intent 重送。

### 安全解除隔離

```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":106}
```
202：
```json
{"ok":true,"charId":150103,"commandId":"12345678-1234-4234-8234-123456789abc","requestId":"12345678-1234-4234-8234-123456789abc","state":"QUEUED"}
```
同 requestId／角色／revision 冪等返回原 command；不同 intent 回 409 idempotency_conflict。
角色須 agentEnabled、SERVER_AGENT、離線、QUARANTINED、有效 lastMap／HP；仍有 ACCEPTED Native 指令時回 409 RECOVERY_NATIVE_COMMAND_PENDING，保留隔離與既有指令。
Native 才能核對 map entity、auth session、runtime 及 CAS，Web 不修改 lease/transaction 或 PA state。
GET 結果：200，state=RECOVERED、FAILED 或 PENDING；ok 僅在 Native CONFIRMED 且 SERVER_AGENT/ACTIVE/PERSISTENT_IDLE/resident、task/target 已清除時 true。
REJECTED invalid_transition 原樣回報，UI 不自動換 ID 重試。

## 錯誤回應

```json
{"ok":false,"error":"stale_revision","requestId":"12345678-1234-4234-8234-123456789abc"}
```

| HTTP | error | 意義 |
| --- | --- | --- |
| 403 | admin_auth_required / support_admin_boundary / origin_denied | 認證或來源拒絕 |
| 404 | character_not_found / command_not_found | 查無角色或指令 |
| 405 | method_not_allowed | 方法不符 |
| 422 | invalid_request_id / invalid_char_id / invalid_payload | 輸入不符 |
| 409 | stale_revision / CONFIG_REVISION_CONFLICT | CAS 衝突，重新讀狀態 |
| 409 | SUPPLY_REQUIRES_SAFE_STOP | 先停止 SERVICE_FAILED 等模式 |
| 409 | operation_in_progress / idempotency_conflict | 操作競爭或 ID intent 不符 |
| 409 | SERVER_AGENT_REQUIRED / agent_position_unavailable | 權威角色狀態不可用 |
| 409 | KAFRA_SELECTION_STALE / KAFRA_SERVICE_UNAVAILABLE | 存倉身分或服務不可用 |
| 409 | NOT_QUARANTINED / RECOVERY_PRECONDITION_BLOCKED / RECOVERY_NATIVE_COMMAND_PENDING | 安全恢復前提未成立 |
| 501 | CAPABILITY_NOT_NATIVE | Native 能力 gate 未啟用 |
| 503 | RESCUE_RESULT_UNKNOWN | 已保存 admission，操作結果待查核 |
| 503 | BACKUP_FAILED / AUDIT_FAILED / rescue_unavailable | 備份、稽核或依賴失敗 |

Native 拒絕／不確定結果、既有地圖流程 blocker 均原樣回傳，不換成功旗標。

## 稽核

沿用既有 web_admin_quarantine_recovery_events 欄位保存所有救援操作；不新增 DB schema。事件：
```json
{"adminIdentity":"LOCAL_ADMIN","source":"LOCAL_DEVELOPER_ACTION","requestId":"12345678-1234-4234-8234-123456789abc","charId":150035,"commandId":"12345678-1234-4234-8234-123456789abc","action":"stop_farm","beforeState":{"revision":106},"result":"QUEUED","afterState":{"backupId":"12345678-1234-4234-8234-123456789abc"},"timestamp":1791982800000}
```
記錄 ADMITTED、QUEUED、READBACK/FAILED 及拒絕，包含 actor、來源、request、character、command、前後狀態與 backupId，保留現有紀錄。

## 80% 規則與 Native 邊界

來源已確認：Native persistent_agent.cpp 的 M1 購買 planner 以 maxAmount-current 算數量，只檢查 weight+itemWeight*quantity <= max_weight。Web 不擁有每次自動購買的 planner。
本 run 保留 Native；RESULT.md 列出 Native 必要修正：整輪補給後 <= floor(max_weight*80/100)、容量內數量規劃、超重先存倉並確認 readback、再重算補給循環、不可轉入無界重試。Web 修改補給設定與單物品存倉不能證明全局 80% 規則已生效。

## 重送、部分完成與結果查詢

相同 requestId／完整 body 以本機 receipt 重送原回應；不同 body 回 idempotency_conflict。receipt 在玩家設定或指令寫入前保存。回應未知時保留 UNKNOWN 並阻擋自動重執行。設定已保存而 Native 拒絕時，GET 回傳 FAILED，保留 configRevision 與備份，UI 不顯示已套用。
隔離恢復沿用 Native command_id 冪等；舊 UI 只送 x-ro-developer-request-id 或空 body 的既有呼叫仍可用。新 UI 使用 body requestId/expectedRevision。
隔離恢復結果額外回傳 expectedRevision/resultingRevision；RECOVERED 須 live publication 的 revision 相符，且新鮮度在 Dashboard LIVE_STATUS_MAX_AGE_MS 內。Native 對 AUTO_FARM_START_CONFIRM_FAILED 的既有精確 repair 例外保留；其他 ACCEPTED 指令仍拒絕。
其他四項動作使用 POST 回傳的 resultUrl，路徑參數為 requestId。GET 回傳 ok、state、requestId、charId、command、afterState、backupId。state 為 CONFIRMED、FAILED、PENDING 或 UNKNOWN。原流程包含多個 Native 指令時，requestId 與 command.commandId 分開保存。
rescue-state 回應包含 charId、accountId、online、state（PA）、live、config（完整 canonical config）、kafra（帶 exact identity 與 generations）。kafra.inventory 每列含布林 storable：601、602、箭矢彈藥、裝備、藥水（Healing）及已裝備物品為 false，其餘為 true；分類取自 docs/ro-asset-index，僅供選取提示，存倉仍以 exact identity 與 generations 驗證。

```json
{"kafra":{"inventory":[{"inventoryIndex":0,"itemId":909,"amount":20,"name":"傑勒比結晶","storable":true},{"inventoryIndex":1,"itemId":602,"amount":3,"name":"蝴蝶翅膀","storable":false}]}}
```

範例省略 itemIdentity 等欄位。

## 真人角色生命週期（G8L-211）

把常駐的真人角色放回 DB（unload），之後再恢復常駐（reload）。與 `/api/admin/test-fixture/*` 分開：不讀 `is_test`、不經 GM allowlist，GM fixture 對真人仍拒絕。

| 操作 | 路徑 | 方法 | Native 動作 |
| --- | --- | --- | --- |
| 下線放回 DB | /api/admin/characters/:charId/unload | POST | admin_character_unload |
| 恢復常駐 | /api/admin/characters/:charId/reload | POST | admin_character_reload |
| 結果 | /api/admin/characters/:charId/lifecycle-commands/:requestId | GET | 指令狀態＋角色 readback |

本文只收 `{"accountId":2000102,"requestId":"<UUID，可省略>"}`，其他欄位 422。`accountId` 必填，與角色不符回 403 `account_mismatch`。

條件：unload 要 `SERVER_AGENT` 擁有、`runtime_state=ACTIVE`、`agent_enabled=1`、`online=1`、`resident=1`，否則 409 `resident_character_required`；有玩家開著可見頁面回 409 `character_being_watched`（拒絕不踢，隱藏分頁不算）；查不到觀看者一律 503 `viewer_registry_unavailable`。reload 要 `agent_enabled=0`、`online=0`、`resident=0`，否則 409 `unloaded_character_required`。同角色有未完成指令回 409 `command_pending`。

unload 排隊前先把 char／inventory／cart_inventory／skill／persistent_agent_state 寫到 `.local/ro-stack/admin-rescue/backups/<charId>/<requestId>.json`（`admin-rescue-backup-v1`），失敗回 503 `BACKUP_FAILED`，不排隊。audit 寫 `web_admin_quarantine_recovery_events`（ADMITTED／QUEUED／拒絕原因），寫不進去回 503 `admin_character_unavailable`，不排隊；Native 另寫 `persistent_agent_rollout_event`（`ADMIN_CHARACTER_COMMAND`）記執行結果。

回 202 只代表已排隊。GET 的 `state`：`UNLOADED` 要 CONFIRMED 且離線、非常駐、`agent_enabled=0`；`RELOADED` 要 CONFIRMED 且上線、常駐、`agent_enabled=1`；Native 拒絕時 `FAILED`＋`reasonCode`；其餘 `PENDING`。掛機意圖留在 `persistent_agent_state`，`afterState.agentMode／targetMap` 可對照。

```text
node ops/ro-stack/admin-character-lifecycle-cli.mjs unload --char-id <id> --account-id <id>
node ops/ro-stack/admin-character-lifecycle-cli.mjs reload --char-id <id> --account-id <id>
node ops/ro-stack/admin-character-lifecycle-cli.mjs status --char-id <id> --request-id <uuid>
```

CLI 一次只發一個請求（不輪詢），走 127.0.0.1:`RO_DASHBOARD_PORT`（預設 8788）與 `RO_LOCAL_ADMIN_TOKEN`。已知限制：reload 的狀態更新成功但載入失敗時，角色會是 `agent_enabled=1` 且沒有 runtime，再送 reload 被拒，要等 map 重啟依意圖載回（與 fixture_reload 相同）。

### 部署後驗收與玩家呈現

先部署 Native，再部署 Web。**先用已核實 is_test=1 的角色走上列新 `/api/admin/characters/:charId/unload|reload` 路由**，不是舊 `/api/admin/test-fixture/*`（舊路由會清掛機意圖，不能驗證本功能）。先備妥 resident、fd=0、account 相符、沒有可見觀看者與未完成指令的角色，記錄 agent_mode／target_map／target_rules。

1. unload 後手動查結果為 UNLOADED，核對 `char.online=0`、runtime 移除、備份五組角色列存在、Web／Native audit；重送同 UUID 應增加 REPLAY audit、不重複備份／排隊。
2. 下線期間再打開該角色的玩家頁，記錄實際文字與可操作項目；不把按「進入遊戲」當作已恢復常駐的證據。
3. reload 後手動查結果為 RELOADED，核對 resident 與原掛機意圖／實際掛機恢復；account 不符、無 admin 身分、非常駐、正在觀看等反向條件仍拒絕。
4. is_test 新路徑全部過關後，才由中控依真人授權與備份／audit 條件選真人重做同一流程；舊 GM fixture 對真人仍須 403。

**讀碼確認的呈現（未實機，不是新增 UI）**：角色仍留在選角列表，進入按鈕不依 online／resident 停用。新開遊戲頁尚無 Native 行為時，提示「正在讀取角色即時狀態」，開始／停止掛機停用，頂部狀態隱藏；不是固定顯示「離線」或「已卸載」（`dashboard.mjs:5390`、`dashboard/app.js:7916,8118,8622`、`dashboard/state-delta.js:780-800`）。原有頁面收到 gone 會保留先前行為（`dashboard/state-delta.js:368`），可能仍有舊狀態；`not_resident` 的原因文字是「角色目前不在線上，請稍後再試」，只有走到該原因分支才顯示。以上各情境都須在 is_test 階段實測，未證明整頁所有操作都被禁止，也不代表玩家可以自行 reload。
