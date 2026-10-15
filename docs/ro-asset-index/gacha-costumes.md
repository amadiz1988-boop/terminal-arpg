# G8L-171 轉蛋服飾索引與穿脫修復

本項限來源、本機測試及本機提交。正式版 patch 與完整交接報告位於
`E:/codex-task-data/g171-costume/`；未推送、開 PR、合併、部署或執行 DB 寫入。

## 來源與生成

- 來源分支：`fix/G8L-171-costume-equip`，base `1e651fa76cf5bc660b3729db91f50faaf84217fc`。
- Renewal DB：`C:/Users/Administrator/source/ghost-island-rathena/db/re/item_db_equip.yml`。
- Native HEAD：`41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`，該 YAML 無本機修改。
- YAML SHA256：`0ded923764d64ad81ad6fae14880f6c0946d91a91ab931d18cce7d4dbcf75f5f`。
- 原始稽核：`E:/codex-task-data/g171-acc/audit-full.tsv`，SHA256 `9c1611f8d2fc77f3b6bba54ac48fd5b88bd41ba92dde2ef903533ba7ac3f0366`。
- 原始獎池：`E:/codex-task-data/g171-acc/pool.tsv`，SHA256 `6105334c11aa82a442c71afb0ed70141ea7dfc2a3a4acb1aa5275664ad3427d2`。
- 已提交 `gacha-costume-pool.tsv` 保留上述稽核的 ID 與名稱，依 ID 排序，共 2,118 個唯一 ID。

```powershell
node scripts/generate-gacha-costume-index.mjs --item-db C:/Users/Administrator/source/ghost-island-rathena/db/re/item_db_equip.yml
```

可用 `--pool <原始 pool.tsv 或 audit-full.tsv>`、`--index-dir <目錄>` 覆寫來源及輸出。
生成器以既有中文名稱優先，其次稽核名稱，稽核缺名或僅數字時保留 AegisName。
每份索引只追加缺少的 ID，保留原有 entries、排序及 metadata；重跑不改寫檔案。
既有 `coverage` 為歷史查核快照，本批覆蓋以 committed pool 與自動測試為準。
欄位依 Renewal YAML，包括 Type、Locations、EquipLevelMin、Jobs、Classes、Gender、View。
未指定 Jobs／Classes 依 DB header 預設 All，EquipLevelMin 預設 0。
只解析指定 ID 的裝備 metadata，略過 Script／Trade，避免該快照重複 Trade key 阻擋本批生成。
未修改 Native YAML，原有索引 1,048 筆 items 與 274 筆 equipment 全部保留。

## 圖示與權威

圖示 URL：`/api/gacha/assets/gods/item-icons/<id>.png`。
既有 `handleGachaRequest` 已要求登入，並呼叫 `serveGachaMedia`；讀圖不依賴轉蛋交易啟用旗標。
`GACHA_PRIVATE_ASSET_ROOT` 指向包含 `gods/item-icons/` 的私有根目錄；預設為
`ops/ro-stack/gacha-private-assets/`，相對於執行中的 `gacha-media.mjs`。
正式預設實體路徑為 `C:/Users/Administrator/ghost-island-production/ro-stack/ops/ro-stack/gacha-private-assets/`。
服務端依 `world-tree-gacha-v1-private-assets.json` 檢查路徑、bytes 與 SHA256，失配回 503。
本項沿用現有服務與設定，不複製 PNG 至 Git；不使用拍賣資產根目錄。
索引標為 private-gacha／item-icon，verificationGrade=X；原始 GRF 身分證據未補造。

| rAthena Location | bit | Web slot |
| --- | ---: | --- |
| Costume_Head_Top | 1024 | costumeHeadTop |
| Costume_Head_Mid | 2048 | costumeHeadMid |
| Costume_Head_Low | 4096 | costumeHeadLow |
| Costume_Garment | 8192 | costumeGarment |

Web 僅投影格位、名稱、圖示與必要詳情標記；多部位服飾顯示各占用格位。
穿脫沿用 `queueItemAction → queueOwnershipCommand → equip_item / unequip_item`。
payload 僅含伺服器解析的 itemId、inventoryIndex 及呼叫者觀察的 inventoryGeneration。
UI 不傳入 slot 裁決；Native `execute_equip_item` 使用 `pc_equippoint`、`pc_equipitem`，
`execute_unequip_item` 使用 `pc_unequipitem`。QUEUED 與 CONFIRMED、狀態回讀分開。

## 參考與驗證邊界

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_BEHAVIOR_COMPARED = YES
OPENKORE_CAPABILITY_EXISTS = YES
OPENKORE_ATLAS_TOPIC = EQUIPMENT，reference-index.yml topic 16
OPENKORE_REFERENCE_SOURCE = .tmp-openkore-full/src/Commands.pm:cmdEquip、cmdUnequip；src/Actor/Item.pm:slots
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_LAST_GOOD_BEHAVIOR = 選持有物品，提交穿脫意圖，以伺服器狀態確認；拒絕後重讀格位。
CURRENT_GHOST_ISLAND_BEHAVIOR = 同一正常 item-action 路徑；缺索引與服飾 bit 阻斷 Web 投影。
REUSE_CLASSIFICATION = ADAPT；復用既有 Native 穿脫，保留 revision／generation／身份驗證。
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED；本批只補資料、bit 與詳情連結。
RESULT_EQUIVALENT_OR_BETTER = 離線 source/transport/DOM doubles PASS；Live Player 未驗證。
SYNTHETIC_FIRST_TRIGGERED = YES；先重現 catalog／slot failure，再修正並重播。
FIRST_BROKEN_TRANSITION = pool ID → catalogEntry → equipment classification／slot projection。
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g171-costume-equipment
DEBUG_TOOL_GAP_ID = GAP-G171-COSTUME-EQUIPMENT
DEBUG_TOOL_COMMAND = node --test --test-timeout=15000 scripts/test-costume-equipment.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = E:/codex-task-data/g171-costume/tests-final.json

自動測試覆蓋全池、20516／20521、四 bit、多格位、Native queue 身份、generation、revision、
生成器保留既有資料及重跑一致性、登入限制與實際 PNG 雜湊、詳情與卸裝後清理。
既有彈藥／重量測試只補近期依賴與 SQL 欄位的替身，同一測試可執行。
Live Player、正式 Browser、首頁載入、主要 API p50/p95、操作反應、long task／掉幀：NOT_RUN／NOT_MEASURED。
正式版 `dashboard.mjs` 需最小 patch 與 Dashboard 重啟，完整 swap list 依最後本機提交與正式檔 SHA256 計算。

DEBUG_TOOL_CHECK = PASS sha256:2ec7258a6adc6903
