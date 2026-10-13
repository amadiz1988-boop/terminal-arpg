# G8L-170：RO 物品硬編碼偏差稽核

查核日期：2026-10-13，Asia/Taipei。Linear：[G8L-170](https://linear.app/g8land/issue/G8L-170/terminal-arpg-硬編碼物品資料與原版-ro-類別屬性偏差掃描僅報告)。本報告只記錄差異，遊戲資料調整留待使用者核准後另開任務。

## 範圍與版本

- 掃描工作樹：`C:/Users/Administrator/.codex/worktrees/g8l170-ro-item-scan/terminal-arpg`。
- 報告分支：`docs/G8L-170-ro-item-deviation-report`。
- 被稽核 Web SHA：`92b0fe50cb8777ebe24e3bdad5d30d86e03d49ed`。行號固定於此 SHA，報告自身後續提交不改變被稽核資料。
- RO 比對基準：`rathena/rathena@e985006171d2eb320ee512a653f4c83aea3d81b6` 的 Renewal `db/re/item_db*.yml`。此版本由 [game/ro/source.ts](../../game/ro/source.ts) 與 [RO_SOURCE_BASELINE.md](../RO_SOURCE_BASELINE.md) 明定。
- 本機唯讀來源：`C:/Users/Administrator/source/ghost-island-rathena`，HEAD `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`。其三份 item_db、item_db 載入檔及 mob_db 的原始 bytes，均與上述上游 SHA 下載內容一致。
- 「原版 RO 值」在本報告專指使用者指定的 rAthena Renewal 基準。指定地區官方伺服器、其他 Client 版本的規則：`【資料不足，無法確認】`。
- 最小交付：此報告與報告 PR。HP60／KRM 部署檔、G8L-166 分支、Production、遊戲資料、分支刪除均未列入變更範圍。

| 比對檔案 | SHA256 |
| --- | --- |
| `db/re/item_db.yml` | `3c90cdea4b4384b460b7d36271210d8543936c8f03d8020e49acad1cc1952eb3` |
| `db/re/item_db_equip.yml` | `0ded923764d64ad81ad6fae14880f6c0946d91a91ab931d18cce7d4dbcf75f5f` |
| `db/re/item_db_usable.yml` | `fb49acd7d7b81ae3075bece7cfa4baf3be1c0d68c0da35240496b933db9d473e` |
| `db/re/item_db_etc.yml` | `385e14a6ce2a943ee847cc6ae876390cc4aeac484e77491eaf83962f44cac137` |
| `db/re/mob_db.yml` | `fe79480381a98953a0281edafd775486926b5e186feec0a99816a95433907136` |

## 比對方法與覆蓋

以 Item ID 優先定位，AegisName 用於交叉核對。YAML 使用完整巢狀解析，檢查已明確填值的 Type、SubType、Locations、Slots、Attack、MagicAttack、Defense、Weight、EquipLevelMin、WeaponLevel、ArmorLevel、Refineable；另核對 catalog、文字說明、職業限制、消耗效果、掉落與卡片池。

`item_db.Weight` 每 10 單位等於畫面重量 1；索引的結構化 weight 採 DB 單位，地圖與 description 採畫面單位。未填值依 [item_db 欄位預設](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db.yml#L25-L46) 解讀。JSON `null` 保持資料缺口，未當成數值 0。角色 Base Level 最低 1，因此文字「要求等級 1」與 EquipLevelMin 未填的預設 0 不列為實質偏差。地圖 Type 的繁中別名依 `scripts/build-ro-map-info.mjs:138` 正規化。

| 資料面 | 覆蓋與結果 |
| --- | --- |
| `docs/ro-asset-index/items.json` | 930 筆。ID、AegisName、Type 與已填 equipLocations 一致；文字重量有 2 項偏差，見 I 表。 |
| `docs/ro-asset-index/equipment.json` | 150 筆。已填類型、subtype、完整 equipLocations、數值及 requiredLevel 一致；文字有 11 項欄位偏差，見 I 表。 |
| `public/ro/data/map-info/*.json` | 393 份，14,450 筆 drop。ID、AegisName、Type、ATK、DEF、重量、slots 一致；每個 monster 的 drop Item／Rate／順序與 mob_db 一致。文字有 21 組偏差，共 479 次欄位出現，見 M 表及完整位置附錄。 |
| `game/ro/content/items.ts`、`equipment.ts` | Apple、Fly Wing、27 筆重量及 5 筆裝備定義，已填數值一致。Guard 的最低等級 1 與原始預設 0 在此初心者模擬器可達狀態等價。 |
| `game/ro/content/poring.ts`、`monsters.ts` | PORING、LUNATIC、FABRE、PUPA、LITTLE_PORING 各 8 筆，共 40 筆 drop，其 Item／Rate／StealProtected 與 mob_db 一致。 |
| `ops/ro-stack/dashboard.mjs` | 獨立 equipmentCatalog、inventoryCatalog 的 8 組映射／分類／slots 偏差及 1 組 Jobs 限制，見 C、J 表。 |
| `ops/ro-stack/dashboard/card-synthesis-pools.json` | NORMAL 592、BOSS 60、MVP 57 筆，共 709 筆成員 ID 均存在且 Type=Card。NORMAL／BOSS／MVP 是專案池分類；未當成 rAthena item Type。 |
| 商店／精煉／交換資料面 | merchant／refine contract 解析 Native snapshot；world-tree merchant 設定引用 Native `npc_buylist/pc_modifybuyvalue`，未查到可與 item_db 對比的本地商品屬性表。交換 example 與 test fixture 保持測試分類。實際 Native 商店清單、售價、正式掉落倍率：NOT MEASURED。 |

## 現行 Dashboard catalog 偏差

catalog 的 AegisName 碰撞會把不同 ID 指向不同 slots／ATK／重量的物品身分。以下列出的目前值均為 source literal；括號中的屬性說明以該別名所指 item_db 為依據。`resolveItemAsset(itemId)` 仍以數字 ID 取得索引資料，因此此處不宣稱 Native 已套用錯誤數值。

`catalogEntry()` 在 `ops/ro-stack/dashboard.mjs:7514` 優先使用硬編碼 inventoryCatalog；inventory category 在 `:2458`、`:7611`、`:7642` 使用此結果。C08 的 Ammo 分類偏差具有來源可見的裝備呈現影響；Browser／live 重播未執行。

| 編號／物品／欄位 | file:line | 目前值 | rAthena 原值 | 來源 |
| --- | --- | --- | --- | --- |
| C01 1201，短劍身分 | `ops/ro-stack/dashboard.mjs:7361`、`:7414` | `aegisName=Knife_`，指向 1202 的 4 槽版本。 | `Knife`；3 槽。 | [Id 1201](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L2582-L2617)、[Id 1202](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L2618-L2653) |
| C02 1243，新手短劍身分 | `ops/ro-stack/dashboard.mjs:7363`、`:7417` | `aegisName=Knife_`，該別名的 ATK=17、slots=4、Weight=400。 | `Novice_Knife`；ATK=45、slots=0、Weight=1。 | [Id 1243](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L4024-L4046)、[Id 1202](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L2618-L2653) |
| C03 13041，新手短劍身分 | `ops/ro-stack/dashboard.mjs:7385`、`:7487` | `aegisName=Knife_`，該別名的 ATK=17、slots=4、Weight=400。 | `N_Main_Gauche`；ATK=63、slots=3、Weight=0。 | [Id 13041](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L60452-L60484)、[Id 1202](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L2618-L2653) |
| C04 2101，盾牌身分 | `ops/ro-stack/dashboard.mjs:7369`、`:7434` | `aegisName=Guard_`，指向 2102 的 1 槽版本。 | `Guard`；slots=0。 | [Id 2101](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L22974-L22985)、[Id 2102](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L22986-L22998) |
| C05 2302，棉襯衫身分 | `ops/ro-stack/dashboard.mjs:7373`、`:7438` | `aegisName=Cotton_Shirt`，指向 2301 的無槽版本。 | `Cotton_Shirt_`；slots=1。 | [Id 2302](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L26701-L26712)、[Id 2301](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L26690-L26700) |
| C06 1702，弓插槽文字 | `ops/ro-stack/dashboard.mjs:7367`、`:7428` | `name=弓 [3]`。 | `Bow_`；slots=4。 | [Id 1702](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L15894-L15894) |
| C07 13101，手槍身分及插槽文字 | `ops/ro-stack/dashboard.mjs:7382`、`:7481` | `aegisName=Six_Shooter`、`name=六輪發手槍 [1]`。 | `Six_Shooter_`；slots=2。13100 的 `Six_Shooter` 才是 1 槽。 | [Id 13101](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L62472-L62491)、[Id 13100](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L62452-L62471) |
| C08 13200，子彈分類 | `ops/ro-stack/dashboard.mjs:7482` | `category=etc`；此結果優先於集中索引。 | Type=`Ammo`、SubType=`Bullet`、Locations=`Ammo`；本專案正確索引 category=`equipment`（`docs/ro-asset-index/equipment.json` 的 Id 13200）。 | [Id 13200](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L32326-L32339) |

## 現行職業限制偏差

| 編號／物品／欄位 | file:line | 目前值 | rAthena 原值 | 來源 |
| --- | --- | --- | --- | --- |
| J01 1243／2112／2352／2414／2510／5055，required job | `ops/ro-stack/dashboard.mjs:7517`、`:7518`、`:7522` | 只允許 jobId `[0,23,4190]`。 | Jobs=`Novice:true,SuperNovice:true`，Classes 預設 All；同家族 High／Baby 也通過原始 job mask，細節見下方證據鏈。 | [Id 1243](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L4032-L4032)、[Id 2112](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L23187-L23187)、[Id 2352](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L27606-L27606)、[Id 2414](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L29094-L29094)、[Id 2510](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L31293-L31293)、[Id 5055](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L41786-L41786) |

J01 的證據鏈：item_db 的 Jobs 以職業家族 mask 表示；`pc_job_can_use_item()` 只核對 `MAPID_FIRSTMASK` 與一／二轉索引，Baby／Upper flag 不改變同一家族 bit。Classes 未限制時採 All。對這六件物品，Web 僅接受 `[0,23,4190]`，排除同家族 `JOB_NOVICE_HIGH=4001`、`JOB_BABY=4023`、`JOB_SUPER_BABY=4045`、`JOB_SUPER_BABY_E=4191`。數字來自鎖定 mmo.hpp enum 的明定值及連續編號。Web 的 `equipmentRestriction()` 也在 `dashboard.mjs:7829` 的裝備提交檢查生效。

來源：[itemdb job mask](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/map/itemdb.cpp#L3201-L3231)、[pc 職業判定](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/map/pc.cpp#L1771-L1791)、[職業轉 mask](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/map/pc.cpp#L7519-L7659)、[家族與 Baby mask](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/map/map.hpp#L99-L235)、[職業 ID enum](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/common/mmo.hpp#L922-L1037)。此結論是 source 限制差異；相關職業的現行建立流程及 live 可用狀態未驗收。

## 集中索引的屬性文字偏差

I 表的結構化欄位與 DB 相符，差異存在 `description` literal。重量均為畫面單位；原始 Weight=1 對應 0.1，Weight=50 對應 5。description 經 resolver 原樣帶出；實際畫面呈現未執行 Browser 驗收。

| 編號／物品／欄位 | file:line | 目前值 | rAthena 原值 | 來源 |
| --- | --- | --- | --- | --- |
| I01 601 Wing_Of_Fly，重量 | `docs/ro-asset-index/items.json:2096` | description：0。 | 5（DB Weight=50）。 | [Id 601](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_usable.yml#L1081-L1081) |
| I02 602 Wing_Of_Butterfly，重量 | `docs/ro-asset-index/items.json:2178` | description：0。 | 5（DB Weight=50）。 | [Id 602](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_usable.yml#L1091-L1091) |
| I03 1243 Novice_Knife，重量 | `docs/ro-asset-index/equipment.json:1850` | description：0。 | 0.1（DB Weight=1）。 | [Id 1243](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L4029-L4029) |
| I04 2111 Herald_Of_GOD，重量 | `docs/ro-asset-index/equipment.json:5308` | description：140。 | 160（DB Weight=1600）。 | [Id 2111](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L23166-L23166) |
| I05 2112 Novice_Guard，重量 | `docs/ro-asset-index/equipment.json:5413` | description：0。 | 0.1（DB Weight=1）。 | [Id 2112](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L23185-L23185) |
| I06 2213 Cat_Hairband，DEF | `docs/ro-asset-index/equipment.json:6138` | description：2。 | 3。 | [Id 2213](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L25296-L25296) |
| I07 2352 Novice_Plate，重量 | `docs/ro-asset-index/equipment.json:10295` | description：0。 | 0.1（DB Weight=1）。 | [Id 2352](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L27604-L27604) |
| I08 2414 Novice_Boots，重量 | `docs/ro-asset-index/equipment.json:10799` | description：0。 | 0.1（DB Weight=1）。 | [Id 2414](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L29092-L29092) |
| I09 2510 Novice_Hood，重量 | `docs/ro-asset-index/equipment.json:11719` | description：0。 | 0.1（DB Weight=1）。 | [Id 2510](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L31291-L31291) |
| I10 2624 Glove_，重量 | `docs/ro-asset-index/equipment.json:12827` | description：10。 | 20（DB Weight=200）。 | [Id 2624](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L33678-L33678) |
| I11 5008 Puppy_Love，DEF | `docs/ro-asset-index/equipment.json:13268` | description：0。 | 1。 | [Id 5008](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L41019-L41019) |
| I12 5055 Novice_Egg_Cap，DEF | `docs/ro-asset-index/equipment.json:14104` | description：3。 | 6。 | [Id 5055](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L41785-L41785) |
| I13 5055 Novice_Egg_Cap，重量 | `docs/ro-asset-index/equipment.json:14104` | description：0。 | 0.1（DB Weight=1）。 | [Id 5055](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L41784-L41784) |

## 地圖掉落物品說明偏差

M 表依「ID＋欄位＋目前值＋原值」去重；代表位置直接指向 description 行。每組的全部 file:line 見附錄。同一 literal 的跨地圖複本保持逐位置可追溯。結構化 drop 數值、類型及機率均與基準一致。

| 編號／物品／欄位 | file:line | 目前值 | rAthena 原值 | 來源 |
| --- | --- | --- | --- | --- |
| M01 601 Wing_Of_Fly，重量 | `public/ro/data/map-info/alde_dun01.json:129`；共 406 處 | description：0。 | 5。 | [Id 601](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_usable.yml#L1081-L1081) |
| M02 2111 Herald_Of_GOD，重量 | `public/ro/data/map-info/moc_fild20.json:92`；共 3 處 | description：140。 | 160。 | [Id 2111](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L23166-L23166) |
| M03 2210 Hair_Band，DEF | `public/ro/data/map-info/tha_t04.json:1240`；共 8 處 | description：1。 | 2。 | [Id 2210](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L25263-L25263) |
| M04 2211 Bandana，DEF | `public/ro/data/map-info/treasure02.json:593`；共 1 處 | description：1。 | 2。 | [Id 2211](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L25274-L25274) |
| M05 2213 Cat_Hairband，DEF | `public/ro/data/map-info/ayo_fild01.json:241`；共 5 處 | description：2。 | 3。 | [Id 2213](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L25296-L25296) |
| M06 2217 Biretta_，DEF | `public/ro/data/map-info/gl_cas02.json:523`；共 6 處 | description：4。 | 8。 | [Id 2217](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L25350-L25350) |
| M07 2287 Pirate_Bandana，DEF | `public/ro/data/map-info/treasure01.json:327`；共 3 處 | description：3。 | 4。 | [Id 2287](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L26496-L26496) |
| M08 2425 Black_Leather_Boots，DEF | `public/ro/data/map-info/abbey01.json:327`；共 4 處 | description：4。 | 16。 | [Id 2425](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L29370-L29370) |
| M09 2624 Glove_，重量 | `public/ro/data/map-info/gl_dun01.json:93`；共 5 處 | description：10。 | 20。 | [Id 2624](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L33678-L33678) |
| M10 5008 Puppy_Love，DEF | `public/ro/data/map-info/pay_dun04.json:1227`；共 1 處 | description：0。 | 1。 | [Id 5008](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_equip.yml#L41019-L41019) |
| M11 6244 Gun_Powder，重量 | `public/ro/data/map-info/ein_dun01.json:456`；共 7 處 | description：1。 | 0.1。 | [Id 6244](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L17886-L17886) |
| M12 6245 Black_Powder，重量 | `public/ro/data/map-info/mag_dun01.json:636`；共 6 處 | description：1。 | 0.1。 | [Id 6245](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L17894-L17894) |
| M13 6246 Yellow_Powder，重量 | `public/ro/data/map-info/nif_fild02.json:159`；共 3 處 | description：1。 | 0.1。 | [Id 6246](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L17902-L17902) |
| M14 6247 White_Powder，重量 | `public/ro/data/map-info/nif_fild01.json:321`；共 5 處 | description：1。 | 0.1。 | [Id 6247](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L17910-L17910) |
| M15 23256 Elixir_Bandage，重量 | `public/ro/data/map-info/gl_cas02.json:571`；共 3 處 | description：5。 | 0（Weight 未填，預設 0）。 | [Id 23256](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_usable.yml#L62462-L62468) |
| M16 25809 Ein_REDIUM，重量 | `public/ro/data/map-info/ein_dun03.json:598`；共 2 處 | description：0.5。 | 0（Weight 未填，預設 0）。 | [Id 25809](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37574-L37580) |
| M17 25810 Ein_RINDIUM，重量 | `public/ro/data/map-info/ein_dun03.json:475`；共 2 處 | description：0.5。 | 0（Weight 未填，預設 0）。 | [Id 25810](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37581-L37587) |
| M18 25811 Ein_ODIUM，重量 | `public/ro/data/map-info/ein_dun03.json:400`；共 3 處 | description：0.5。 | 0（Weight 未填，預設 0）。 | [Id 25811](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37588-L37594) |
| M19 25812 Ein_PURDIUM，重量 | `public/ro/data/map-info/ein_dun03.json:844`；共 2 處 | description：0.5。 | 0（Weight 未填，預設 0）。 | [Id 25812](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37595-L37601) |
| M20 25813 Ein_WHIDIUM，重量 | `public/ro/data/map-info/ein_dun03.json:721`；共 2 處 | description：0.5。 | 0（Weight 未填，預設 0）。 | [Id 25813](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37602-L37608) |
| M21 25815 Ein_SOLIDDUST，重量 | `public/ro/data/map-info/ein_dun03.json:94`；共 2 處 | description：0.1。 | 0（Weight 未填，預設 0）。 | [Id 25815](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_etc.yml#L37617-L37620) |

## 封存模擬器消耗效果偏差

| 編號／物品 | file:line | 目前值／行為 | rAthena 原值／行為 | 來源 |
| --- | --- | --- | --- | --- |
| L01 Apple 512，回血效果 | `game/ro/world/simulation.ts:481`、`:487` | 只把 `rand(16,22)` 結果上限裁切後加到 HP；沒有 VIT、恢復技能、藥水知識、物品 bonus 或狀態修正。 | item_db 使用 `itemheal rand(16,22),0`；`pc_itemheal` 的 HP 係數含 `100+2×VIT+10×SM_RECOVERY+5×AM_LEARNINGPOTION`，再套物品與狀態效果。例如 VIT=20、技能／bonus／狀態均 0、原始 roll=20、缺血至少 28 時：本地回 20，rAthena 回 28。 | [Apple Script](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/db/re/item_db_usable.yml#L203-L212)、[pc_itemheal](https://github.com/rathena/rathena/blob/e985006171d2eb320ee512a653f4c83aea3d81b6/src/map/pc.cpp#L10695-L10778) |

L01 的 20／28 是以上兩段 source 的算式結果，未執行正式角色測試。`archive/legacy-vinext-demo/README.md:5` 將 `app/`、`game/`、`db/` 標為封存入口；此差異不作為現行 Native 回血故障證據。

## 判定邊界與處置

| Finding 群組 | 處置 | 理由 |
| --- | --- | --- |
| C01～C08、J01、I 表、M 表、L01 | `RETURN_TO_USER` | 使用者明定此次只產報告。改 catalog、文字、職業限制或效果皆留待核准後另開任務。 |
| 未改變類別／屬性的 Aegis 拼法別名，如 `Scorpion_Tail`、`Animal_Skin` | `NO_FIX` | 只記別名觀察；本次偏差清單聚焦 item 類別、屬性及其文字。 |
| `null` MATK／element／Jobs metadata、複雜條件式效果的全面等價性 | `NO_FIX` | 資料缺口與未驗證行為保持 UNKNOWN，未填值未判成錯值。 |

卡片 description 中可直接對照的 STR／AGI／VIT／INT／DEX／LUK／HIT／CRITICAL／FLEE／DEF／MDEF／ATK／HP／SP 數值，及有明確 MagicAttack 的武器 MATK literal，未查到可確認的數值衝突。77 筆卡片具 description；條件式 Script、autobonus、套裝、狀態／元素與區域版本差異無完整執行證據，整體效果等價性標為 UNKNOWN。本次未發現足以列入表中的已確認 element literal 偏差。

測試 fixture、PoC、移動／職業任務的道具需求 ID、專案服務費與卡片合成機率，均未當成原版 item 屬性。Native `db/import` 自訂覆寫、實際載入後的 item_data、正式商店與掉落倍率均未量測；本報告不宣稱 Production item_data 全部一致。

驗證為固定版本檔案 hashes、完整 JSON／YAML 解析、索引／drop 欄位比對、來源 symbol 與逐行位置核對。此次只有文件變更，採文件與證據檢查；BROWSER_UI、LIVE_ACCEPTANCE、延遲量測皆為 NOT RUN，Production 寫入／部署為 NO。

## 完整地圖 description 位置附錄

每列前綴 `public/ro/data/map-info/` 加上檔名為完整路徑。`檔名.json:行號,行號` 表示同檔案每一個列出的 description 行；各行皆對應 M 表同 ID／欄位／現值。原值與來源沿用 M 表，未抽樣刪除位置。

| 組別／物品／欄位 | 檔名:description 行號 |
| --- | --- |
| M01 / 601 / 重量 | `alde_dun01.json:129` |
| M01 / 601 / 重量 | `alde_dun03.json:135` |
| M01 / 601 / 重量 | `alde_dun04.json:123` |
| M01 / 601 / 重量 | `ama_fild01.json:105,264` |
| M01 / 601 / 重量 | `anthell01.json:111,345,468,591,714,837,984` |
| M01 / 601 / 重量 | `anthell02.json:123,357,480,603,726,849,996` |
| M01 / 601 / 重量 | `ayo_dun01.json:117` |
| M01 / 601 / 重量 | `ayo_dun02.json:123` |
| M01 / 601 / 重量 | `ayo_fild01.json:265,388,475,646` |
| M01 / 601 / 重量 | `beach_dun2.json:147` |
| M01 / 601 / 重量 | `beach_dun3.json:147,270,393,480` |
| M01 / 601 / 重量 | `bra_dun01.json:277,376,499,634` |
| M01 / 601 / 重量 | `bra_dun02.json:400,499,622,757` |
| M01 / 601 / 重量 | `c_tower4.json:137` |
| M01 / 601 / 重量 | `cmd_fild02.json:117,252,315,438,609,744` |
| M01 / 601 / 重量 | `cmd_fild04.json:117,252,339,462,609,744` |
| M01 / 601 / 重量 | `cmd_fild07.json:129,228,351,498,633` |
| M01 / 601 / 重量 | `cmd_fild08.json:358,481,604,727` |
| M01 / 601 / 重量 | `cmd_fild09.json:210,333,456` |
| M01 / 601 / 重量 | `einbech.json:123` |
| M01 / 601 / 重量 | `gef_dun00.json:793,892` |
| M01 / 601 / 重量 | `gef_dun01.json:535,646` |
| M01 / 601 / 重量 | `gef_dun02.json:388` |
| M01 / 601 / 重量 | `gef_fild00.json:136,505,628,739` |
| M01 / 601 / 重量 | `gef_fild01.json:255,354,453` |
| M01 / 601 / 重量 | `gef_fild02.json:628,775,850,1021,1144` |
| M01 / 601 / 重量 | `gef_fild03.json:271,322,493,616` |
| M01 / 601 / 重量 | `gef_fild04.json:259,382,493,628,751` |
| M01 / 601 / 重量 | `gef_fild05.json:388,499,598,721,868` |
| M01 / 601 / 重量 | `gef_fild07.json:148,640,775,886,997` |
| M01 / 601 / 重量 | `gef_fild09.json:376,499,622` |
| M01 / 601 / 重量 | `gef_fild10.json:406,457,580,751` |
| M01 / 601 / 重量 | `gef_fild11.json:141,276,327,450,585` |
| M01 / 601 / 重量 | `gl_cas01.json:150` |
| M01 / 601 / 重量 | `gl_sew01.json:123,222` |
| M01 / 601 / 重量 | `gl_sew04.json:129` |
| M01 / 601 / 重量 | `hu_fild06.json:382,505,640,751` |
| M01 / 601 / 重量 | `in_sphinx1.json:141,264` |
| M01 / 601 / 重量 | `in_sphinx2.json:141` |
| M01 / 601 / 重量 | `iz_dun00.json:277,376,499,622,757,880` |
| M01 / 601 / 重量 | `iz_dun01.json:283,382,505,640,763,886,1009` |
| M01 / 601 / 重量 | `iz_dun02.json:289,364,535,658` |
| M01 / 601 / 重量 | `iz_dun03.json:165` |
| M01 / 601 / 重量 | `iz_dun04.json:153` |
| M01 / 601 / 重量 | `lasa_dun01.json:93` |
| M01 / 601 / 重量 | `lasa_fild01.json:253,376,487` |
| M01 / 601 / 重量 | `lasa_fild02.json:147,246,357` |
| M01 / 601 / 重量 | `lhz_fild01.json:511,634,757` |
| M01 / 601 / 重量 | `mal_dun01.json:131,254,389` |
| M01 / 601 / 重量 | `mjo_dun01.json:135,246,333,492` |
| M01 / 601 / 重量 | `mjo_dun02.json:153,276,399,522,633` |
| M01 / 601 / 重量 | `mjo_dun03.json:141,264,387,510,609` |
| M01 / 601 / 重量 | `mjolnir_01.json:511,610,769,892,979` |
| M01 / 601 / 重量 | `mjolnir_02.json:505,652,727,850,973` |
| M01 / 601 / 重量 | `mjolnir_06.json:370,529,652,763` |
| M01 / 601 / 重量 | `mjolnir_09.json:400,487,610` |
| M01 / 601 / 重量 | `mjolnir_10.json:394,517` |
| M01 / 601 / 重量 | `mjolnir_11.json:394` |
| M01 / 601 / 重量 | `moc_fild01.json:334,457,592` |
| M01 / 601 / 重量 | `moc_fild02.json:463,598,709` |
| M01 / 601 / 重量 | `moc_fild03.json:241,364,511,646` |
| M01 / 601 / 重量 | `moc_fild07.json:247,370,493,751,862` |
| M01 / 601 / 重量 | `moc_fild11.json:99,234,357,492` |
| M01 / 601 / 重量 | `moc_fild12.json:265,523,634,757,844` |
| M01 / 601 / 重量 | `moc_fild13.json:358,505,640,763` |
| M01 / 601 / 重量 | `moc_fild18.json:237,372,507,630` |
| M01 / 601 / 重量 | `moc_pryd01.json:111,246` |
| M01 / 601 / 重量 | `moc_pryd02.json:141,264,399,534` |
| M01 / 601 / 重量 | `moc_pryd03.json:135` |
| M01 / 601 / 重量 | `mosk_dun01.json:123` |
| M01 / 601 / 重量 | `orcsdun01.json:364,511,646` |
| M01 / 601 / 重量 | `orcsdun02.json:400,535` |
| M01 / 601 / 重量 | `pay_dun00.json:406,517,604,763,862` |
| M01 / 601 / 重量 | `pay_dun01.json:388,511,646,781` |
| M01 / 601 / 重量 | `pay_dun02.json:529,652,775,922,1021,1168` |
| M01 / 601 / 重量 | `pay_dun03.json:769,916` |
| M01 / 601 / 重量 | `pay_dun04.json:561` |
| M01 / 601 / 重量 | `pay_fild01.json:130,364` |
| M01 / 601 / 重量 | `pay_fild02.json:394,481,640,763` |
| M01 / 601 / 重量 | `pay_fild03.json:136,517,616,739` |
| M01 / 601 / 重量 | `pay_fild04.json:159,528,651,774,885` |
| M01 / 601 / 重量 | `pay_fild06.json:523,646,733,892` |
| M01 / 601 / 重量 | `pay_fild07.json:259,358,517,604,727` |
| M01 / 601 / 重量 | `pay_fild08.json:394,481,640` |
| M01 / 601 / 重量 | `pay_fild09.json:406,529,604,775` |
| M01 / 601 / 重量 | `prt_fild00.json:376,475,562,697` |
| M01 / 601 / 重量 | `prt_fild01.json:136,505,628,739` |
| M01 / 601 / 重量 | `prt_fild02.json:273,396,495,630` |
| M01 / 601 / 重量 | `prt_fild03.json:382,529,604,727` |
| M01 / 601 / 重量 | `prt_fild04.json:247,469,592` |
| M01 / 601 / 重量 | `prt_fild05.json:406,529,775` |
| M01 / 601 / 重量 | `prt_fild06.json:130,376,487,610` |
| M01 / 601 / 重量 | `prt_fild07.json:235,370,493` |
| M01 / 601 / 重量 | `prt_fild08.json:123,369,492,615,738,861,984,1119,1218` |
| M01 / 601 / 重量 | `prt_fild10.json:370,517,592,715,886` |
| M01 / 601 / 重量 | `prt_fild11.json:271,406,457,628,703,838` |
| M01 / 601 / 重量 | `prt_maze01.json:186,1170,1305,1416,1527,1662,1797,1920,2019,2178,2289,2388,2523,2670,2745,2916,3039,3126,3273,3408` |
| M01 / 601 / 重量 | `prt_maze02.json:105,240,363` |
| M01 / 601 / 重量 | `prt_maze03.json:1062,1185` |
| M01 / 601 / 重量 | `prt_sewb1.json:270,381,468,591` |
| M01 / 601 / 重量 | `prt_sewb2.json:105,399,522,633,720,843,978` |
| M01 / 601 / 重量 | `prt_sewb3.json:264,387,498,585,744,831,966` |
| M01 / 601 / 重量 | `prt_sewb4.json:276,399,486,621,756` |
| M01 / 601 / 重量 | `ra_fild01.json:111,234` |
| M01 / 601 / 重量 | `ra_fild08.json:111` |
| M01 / 601 / 重量 | `ra_fild12.json:364` |
| M01 / 601 / 重量 | `treasure01.json:141,240,351` |
| M01 / 601 / 重量 | `treasure02.json:161,260,383,470` |
| M01 / 601 / 重量 | `tur_dun01.json:159` |
| M01 / 601 / 重量 | `xmas_dun01.json:144,267,390,489,612,747,969,1263` |
| M01 / 601 / 重量 | `xmas_dun02.json:105,339,462,597` |
| M01 / 601 / 重量 | `xmas_fild01.json:105,228` |
| M02 / 2111 / 重量 | `moc_fild20.json:92,302` |
| M02 / 2111 / 重量 | `moro_vol.json:220` |
| M03 / 2210 / DEF | `tha_t04.json:1240` |
| M03 / 2210 / DEF | `tha_t07.json:891` |
| M03 / 2210 / DEF | `tha_t08.json:891` |
| M03 / 2210 / DEF | `tha_t09.json:751` |
| M03 / 2210 / DEF | `tha_t10.json:739` |
| M03 / 2210 / DEF | `tha_t11.json:727` |
| M03 / 2210 / DEF | `tha_t12.json:633,756` |
| M04 / 2211 / DEF | `treasure02.json:593` |
| M05 / 2213 / DEF | `ayo_fild01.json:241,364` |
| M05 / 2213 / DEF | `gef_fild05.json:844` |
| M05 / 2213 / DEF | `mjolnir_06.json:739` |
| M05 / 2213 / DEF | `prt_maze01.json:2265` |
| M06 / 2217 / DEF | `gl_cas02.json:523` |
| M06 / 2217 / DEF | `gl_church.json:291,414` |
| M06 / 2217 / DEF | `gl_chyard.json:422` |
| M06 / 2217 / DEF | `lhz_dun01.json:626` |
| M06 / 2217 / DEF | `lhz_dun02.json:353` |
| M07 / 2287 / DEF | `treasure01.json:327` |
| M07 / 2287 / DEF | `treasure02.json:446,569` |
| M08 / 2425 / DEF | `abbey01.json:327` |
| M08 / 2425 / DEF | `abbey02.json:89` |
| M08 / 2425 / DEF | `abbey03.json:89` |
| M08 / 2425 / DEF | `nameless_n.json:456` |
| M09 / 2624 / 重量 | `gl_dun01.json:93` |
| M09 / 2624 / 重量 | `gl_sew03.json:204,327` |
| M09 / 2624 / 重量 | `moc_pryd04.json:690` |
| M09 / 2624 / 重量 | `moc_pryd06.json:579` |
| M10 / 5008 / DEF | `pay_dun04.json:1227` |
| M11 / 6244 / 重量 | `ein_dun01.json:456,579` |
| M11 / 6244 / 重量 | `ein_fild03.json:610` |
| M11 / 6244 / 重量 | `ein_fild04.json:856` |
| M11 / 6244 / 重量 | `ein_fild05.json:468` |
| M11 / 6244 / 重量 | `tur_dun03.json:480` |
| M11 / 6244 / 重量 | `tur_dun04.json:357` |
| M12 / 6245 / 重量 | `mag_dun01.json:636` |
| M12 / 6245 / 重量 | `nif_fild01.json:123` |
| M12 / 6245 / 重量 | `niflheim.json:129` |
| M12 / 6245 / 重量 | `oz_dun01.json:81` |
| M12 / 6245 / 重量 | `ra_fild10.json:465` |
| M12 / 6245 / 重量 | `ra_fild11.json:661` |
| M13 / 6246 / 重量 | `nif_fild02.json:159` |
| M13 / 6246 / 重量 | `niflheim.json:252,375` |
| M14 / 6247 / 重量 | `nif_fild01.json:321,444` |
| M14 / 6247 / 重量 | `ra_fild03.json:231` |
| M14 / 6247 / 重量 | `ra_fild08.json:360,483` |
| M15 / 23256 / 重量 | `gl_cas02.json:571` |
| M15 / 23256 / 重量 | `gl_church.json:339` |
| M15 / 23256 / 重量 | `gl_chyard.json:470` |
| M16 / 25809 / 重量 | `ein_dun03.json:598,1225` |
| M17 / 25810 / 重量 | `ein_dun03.json:475,1237` |
| M18 / 25811 / 重量 | `ein_dun03.json:400,991,1249` |
| M19 / 25812 / 重量 | `ein_dun03.json:844,1261` |
| M20 / 25813 / 重量 | `ein_dun03.json:721,1273` |
| M21 / 25815 / 重量 | `ein_dun03.json:94,229` |
