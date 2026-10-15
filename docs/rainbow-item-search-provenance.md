# 彩虹橋道具搜尋資料來源（G8L-236）

彩虹橋清單的搜尋框只搜尋道具（中文名、英文名或道具編號），結果列出掉落地圖、掉落怪物與機率；點選結果沿用既有 `selectWorldMap` → `/api/grind-target` 傳送流程。

| 項目 | 來源 |
| --- | --- |
| 怪物生成 | rAthena `npc/re/scripts_main.conf` 載入樹的 `monster` 列，經 `public/ro/data/map-info/*.json`（`scripts/build-ro-map-info.mjs`） |
| 掉落與機率 | rAthena `db/re/mob_db.yml` + `db/import/mob_db.yml` 的 `Drops`；不讀 `MvpDrops` |
| 英文道具名 | rAthena `db/re/item_db_{equip,etc,usable}.yml` + `db/import/item_db.yml` 的 `Name` |
| 中文名 | map-info 既有 twRO 道具／怪物名；缺名時用 rAthena `Name` |

產生：`RO_RATHENA_ROOT=<Native checkout> RO_RATHENA_COMMIT=<sha> node scripts/build-rainbow-item-drop-index.mjs`，輸出 `public/ro/data/rainbow-item-drops.json`；加 `--check` 只比對。產生器逐地圖核對 map-info 的生成數量、掉落列與 MVP 旗標是否等於 rAthena，不一致即失敗，不發布其他數字。

機率規則：

- 卡片：全服設定 `item_drop_card_min = item_drop_card_max = 500`，rAthena `mob_drop_adjust()` 於載入時把 `IT_CARD` 夾在 min／max 之間，所以每張卡顯示 5.00%。Git 內 rAthena `conf/battle/drops.conf` 第 88–89 行仍是預設 1／10000；500 寫在未進 Git 的 `conf/import`。
- 其他道具：顯示 mob_db 原始 Rate。Git 內 `conf/battle/drops.conf` 第 57–112 行的 `item_rate_*` 都是 100；正式機 `conf/import` 是否另有倍率未在 Git 中確認。
- 擊殺時才套用的修正不計入：RENEWAL_DROP 等級差、VIP、道具／裝備加成、`pa_auto_drop_rate`。
- 排除：MVP 怪（`MvpExp > 0`）整隻排除；Rate 0 不列；只顯示伺服器投影中可選為掛機地圖的野外／洞穴目的地。
