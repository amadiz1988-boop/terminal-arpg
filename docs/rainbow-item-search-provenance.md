# 彩虹橋道具搜尋資料來源（G8L-236）

彩虹橋清單的搜尋框只搜尋道具（中文名、英文名或道具編號），結果每張開放地圖一列，列出該圖所有掉落此道具的怪物（含 MVP），MVP 的 `MvpDrops` 另列為「MVP 獎勵」；卡片顯示固定 5.00%，其他道具不顯示機率，只標「會掉」；地圖依掉落怪物的 rAthena `Level` 由低到高排序（同圖多隻怪取最低等級，同等級再依地圖名、地圖 ID）；搜尋結果以顯示名（中文名或英文名，正規化後）完全相符者優先，再來是 Aegis 名完全相符、名稱開頭、名稱包含（例：「Baphomet Card」先列巴風特卡片 #4147，再列 Aegis 名 `Baphomet__Card` 的小巴風特卡片 #4129）；點選結果沿用既有 `selectWorldMap` → `/api/grind-target` 傳送流程。

| 項目 | 來源 |
| --- | --- |
| 怪物生成 | rAthena `npc/re/scripts_main.conf` 載入樹的 `monster` 列，經 `public/ro/data/map-info/*.json`（`scripts/build-ro-map-info.mjs`）；同一載入樹的 `boss_monster` 列（MVP／Boss）由產生器直接讀取 |
| 掉落與機率 | rAthena `db/re/mob_db.yml` + `db/import/mob_db.yml` 的 `Drops`；`MvpExp > 0` 怪物的 `MvpDrops` 另存為 `mvpDrops`。兩者由產生器的 `parseMobDropLists` 依段落分開讀取（共用的 `scripts/lib/ro-yaml-records.mjs` 會把 `MvpDrops` 併入 `Drops`，map-info 也因此是兩者合併，稽核時以合併後比對） |
| 英文道具名 | rAthena `db/re/item_db_{equip,etc,usable}.yml` + `db/import/item_db.yml` 的 `Name` |
| 中文名 | map-info 既有 twRO 道具／怪物名；`boss_monster` 怪物用 `public/ro/data/monster-names-tw.json`；缺名時用 rAthena `Name` |
| 開放地圖 | 伺服器投影 `destinationList.wild`（NORMAL_FIELD）＋`destinationList.caves`（NORMAL_DUNGEON，含 MVP 地圖），即 `ops/ro-stack/persistent-agent/world-map-destination-list.mjs` 的 farmRows，再扣除 `RainbowWorldMap.hidden`（`ops/ro-stack/dashboard/world-map-grid.js` 第 5 行） |

產生：`RO_RATHENA_ROOT=<Native checkout> RO_RATHENA_COMMIT=<sha> node scripts/build-rainbow-item-drop-index.mjs`，輸出 `public/ro/data/rainbow-item-drops.json` 與其 gzip 檔 `rainbow-item-drops.json.gz`（level 9、MTIME 0、OS byte 255）；加 `--check` 只比對，gzip 以標頭與解壓內容核對。Dashboard 靜態檔不帶 Content-Encoding，前端抓 `.gz` 後用 `DecompressionStream('gzip')` 解壓；瀏覽器不支援（iOS Safari 16.4 以前）或 `.gz` 讀取失敗時，改抓 `.json`。產生器逐地圖核對 map-info 的生成數量、掉落列與 MVP 旗標是否等於 rAthena，不一致即失敗，不發布其他數字。

機率規則：

- 卡片：全服設定 `item_drop_card_min = item_drop_card_max = 500`，rAthena `mob_drop_adjust()` 於載入時把 `IT_CARD` 夾在 min／max 之間，所以每張卡顯示 5.00%。Git 內 rAthena `conf/battle/drops.conf` 第 88–89 行仍是預設 1／10000；500 寫在未進 Git 的 `conf/import`。MVP 獎勵若是卡片，依產品規則同樣顯示 5.00%（目前開放地圖上沒有這種 MVP 獎勵卡；rAthena 的 MVP 獎勵實際走 `item_rate_mvp`／`item_drop_mvp_min/max`，見 `conf/battle/drops.conf` 第 93–95 行）。
- 其他道具：畫面不顯示機率，一般掉落只標「會掉」，MVP 獎勵只標「MVP 獎勵」（2026-10-15 11:11 規格）。索引仍保存 mob_db 原始 Rate 供追溯。Git 內 `conf/battle/drops.conf` 第 57–112 行的 `item_rate_*` 都是 100。
- 擊殺時才套用的修正不計入：RENEWAL_DROP 等級差、VIP、道具／裝備加成、`pa_auto_drop_rate`。
- MVP／Boss：普通 `Drops` 照列（卡片同樣 5.00%）；`MvpDrops`（給最高傷害者的 MVP 獎勵）只收 `MvpExp > 0` 的怪，標「MVP 獎勵」，與一般掉落分行。`MvpExp` 為 0 的 Boss 怪不給 MVP 獎勵，其 `MvpDrops` 不列。
- 排除：Rate 0 不列；不開放的地圖（不在上述開放清單）不顯示。
