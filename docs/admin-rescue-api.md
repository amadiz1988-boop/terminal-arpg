# G8L-220 管理員救援 API

基底：6678ce857216781f798ae715fada05ddfdcb2f9e。
model=gpt-6.1-sol effort=ultra。
本規格供 Claude 的 server-ops.html/js 接線。本 run 僅 source 與 fixture，正式環境未操作。

## 共通契約

沿用 /api/admin 的認證與 origin/support 邊界：本機 x-ro-local-admin-token；既有 Admin Browser 認證同樣適用。JSON Content-Type。
POST 共同欄位 requestId 為 UUID，expectedRevision 為 Native PA 非負整數 revision。
回應 202 僅代表已排隊，state=QUEUED；成功須由 GET 結果確認 command.status=CONFIRMED、resultingRevision 及相符的權威 readback。
每次操作備份 char、persistent_agent_state、canonical config 與 relevant inventory/storage 原始列後，才提交 Native 指令或保存設定。備份 hook 失敗回 503 BACKUP_FAILED；稽核寫入失敗阻擋後續寫入。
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
202 回應共同欄位加 operation（既有地圖選擇流程回傳）、state=QUEUED。此流程包含移動／開啟掛機；UI 使用此語意標示按鈕。未知地圖、未開放地圖及補給需求維持既有錯誤碼。地圖流程未確認前不可顯示救援完成。

### 補給規則

configRevision 是 canonical config 的 revision，獨立於 PA expectedRevision。
supply 為完整 canonical config.supply，保留其他設定。
```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":108,"configRevision":4,"supply":{"enabled":true,"weightTriggerPercent":80,"inventorySlotTrigger":95,"services":{"storage":{"enabled":true,"npc":"","npc_steps":"","distance":3,"minZeny":50,"keepOpen":false},"sell":{"enabled":false,"npc":"","npc_steps":"s","distance":3},"buy":{"enabled":true,"rules":[{"item":"501","disabled":false,"minAmount":10,"maxAmount":80,"batchSize":100,"npc":"","npc_steps":"b","distance":3,"standpoint":"","price":0,"zeny":"","isMarket":false,"onlyIdentified":false,"conditions":{"hp":"","sp":"","whenStatusActive":"","whenStatusInactive":"","timeout":0,"onAction":"","notOnAction":"","inInventory":"","aggressives":"","inLockOnly":false,"notInTown":false}}]},"withdraw":{"enabled":false,"rules":[]}},"tools":{"butterflyWing":{"itemId":602,"presenceBased":true,"nonConsumable":true,"weight":0,"required":true}},"loot":{"autoLoot":true,"autoStore":false},"itemRules":[{"item":"all","keepAmount":0,"pickup":1,"storage":true,"sell":false,"cartAdd":false,"cartGet":false},{"item":"501","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"502","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"503","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"504","keepAmount":30000,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"601","keepAmount":1,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false},{"item":"602","keepAmount":1,"pickup":1,"storage":false,"sell":false,"cartAdd":false,"cartGet":false}]}}
```
supply 的完整 schema 與現有 config-schema.mjs 一致，以上為重點欄位範例；UI 從 rescue-state.config.supply 取得完整物件後修改。
202 回應共同欄位加 configRevision（保存後 revision）、command（configure_supply_policy）。設定已保存與 Native 已套用分別判讀。

### 存倉

先停止掛機到 PERSISTENT_IDLE，從 rescue-state.kafra 選取當前可存倉物品。
NPC、accountId、storId、storageMenuIndex 由 server 的新鮮 snapshot 解決。
```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":109,"itemId":501,"inventoryIndex":0,"inventoryGeneration":21,"storageGeneration":7,"quantity":50,"itemIdentity":{"internalId":1,"itemId":501,"equip":0,"identify":1,"refine":0,"attribute":0,"expireTime":0,"favorite":0,"bound":0,"equipSwitch":0,"enchantGrade":0,"uniqueId":"0","cards":[0,0,0,0],"options":[{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0},{"id":0,"value":0,"param":0}]}}
```
202 回應共同欄位加 command；完成須 Kafra receipt=CONFIRMED、精確 intent 相符及 inventory/storage readback 相符。STALE 必須重新讀 snapshot，保留舊 requestId 僅用於相同 intent 重送。

### 安全解除隔離

```json
{"requestId":"12345678-1234-4234-8234-123456789abc","expectedRevision":106}
```
202：
```json
{"ok":true,"charId":150103,"commandId":"12345678-1234-4234-8234-123456789abc","requestId":"12345678-1234-4234-8234-123456789abc","state":"QUEUED"}
```
同 requestId／角色／revision 冪等返回原 command；不同 intent 回 409 idempotency_conflict。
角色须 agentEnabled、SERVER_AGENT、離線、QUARANTINED、有效 lastMap／HP；仍有 ACCEPTED Native 指令時回 409 RECOVERY_NATIVE_COMMAND_PENDING，保留隔離與既有指令。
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
| 409 | SUPPLY_REQUIRES_SAFE_STOP | ??? SERVICE_FAILED ??? |
| 409 | operation_in_progress / idempotency_conflict | 操作競爭或 ID intent 不符 |
| 409 | SERVER_AGENT_REQUIRED / agent_position_unavailable | 權威角色狀態不可用 |
| 409 | KAFRA_SELECTION_STALE / KAFRA_SERVICE_UNAVAILABLE | 存倉身分或服務不可用 |
| 409 | NOT_QUARANTINED / RECOVERY_PRECONDITION_BLOCKED / RECOVERY_NATIVE_COMMAND_PENDING | 安全恢復前提未成立 |
| 501 | CAPABILITY_NOT_NATIVE | Native 能力 gate 未啟用 |
| 503 | RESCUE_RESULT_UNKNOWN | ??? admission???????? |
| 503 | BACKUP_FAILED / AUDIT_FAILED / rescue_unavailable | 備份、稽核或依賴失敗 |

Native 拒絕／不確定结果、既有地圖流程 blocker 均原樣回傳，不換成功旗標。

## 稽核

沿用既有 web_admin_quarantine_recovery_events 欄位保存所有救援操作；不新增 DB schema。事件：
```json
{"adminIdentity":"LOCAL_ADMIN","source":"LOCAL_DEVELOPER_ACTION","requestId":"12345678-1234-4234-8234-123456789abc","charId":150035,"commandId":"12345678-1234-4234-8234-123456789abc","action":"stop_farm","beforeState":{"revision":106},"result":"QUEUED","afterState":{"backupId":"12345678-1234-4234-8234-123456789abc"},"timestamp":1791982800000}
```
記錄 ADMITTED、QUEUED、READBACK/FAILED 及拒絕，包含 actor、來源、request、character、command、前後狀態與 backupId，保留現有紀錄。

## 80% 規則與 Native 邊界

來源已確認：Native persistent_agent.cpp 的 M1 購買 planner 以 maxAmount-current 算數量，只檢查 weight+itemWeight*quantity <= max_weight。Web 不擁有每次自動購買的 planner。
本 run 保留 Native；RESULT.md 列出 Native 必要修正：整輪補給後 <= floor(max_weight*80/100)、容量內數量规划、超重先存倉並確認 readback、再重算補給循環、不可轉入無界重試。Web 修改補給設定與單物品存倉不能證明全局 80% 規則已生效。


## ???????

?? requestId??? body ??? receipt ???????? body ? idempotency_conflict?receipt ????????????????????? UNKNOWN ??????????????? Native ????GET ?? FAILED??? configRevision ????UI ???????
?????? Native command_id ???? UI ?? x-ro-developer-request-id ?? body ?????????? UI ?? body requestId/expectedRevision?
?????????? expectedRevision/resultingRevision?RECOVERED ? live publication ? revision ???????? Dashboard LIVE_STATUS_MAX_AGE_MS ??Native ? AUTO_FARM_START_CONFIRM_FAILED ????? repair ??????? ACCEPTED ??????
