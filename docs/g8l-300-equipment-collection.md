# G8L-300 裝備圖鑑 V1 獎勵試算

2027-01-02。已確認帳號共享、全職可收、每個裝備 ID 一分。使用者指定先規劃實質獎勵，稱號與外觀延後。下表為待拍板的候選值，沒有套用到角色。

## 建議採用的累計表

收藏成功後全帳號角色享有最高已達階段。每欄只取該列數值。六圍指 STR、AGI、VIT、INT、DEX、LUK 各自增加的點數，不含四轉特性。負重為玩家顯示單位。

| 收藏 | 件數試算 | 物理、魔法、治療 | 最大 HP、SP | 步行速度 | 最大負重 | 六圍各加 |
| --- | --- | --- | --- | --- | --- | --- |
| 5% | 28 | +0.5% | +1% | 0 | 0 | 0 |
| 10% | 56 | +1% | +2% | 0 | 0 | 0 |
| 20% | 111 | +2% | +3% | 0 | 0 | 0 |
| 30% | 166 | +3% | +4% | 0 | 0 | 0 |
| 40% | 221 | +4% | +5% | 0 | 0 | 0 |
| 50% | 276 | +5% | +6% | 0 | 0 | 0 |
| 60% | 332 | +6% | +8% | 0 | 0 | 0 |
| 70% | 387 | +7% | +9% | 0 | 0 | 0 |
| 75% | 414 | +8% | +10% | 0 | +200 | 0 |
| 80% | 442 | +8.5% | +11% | 0 | +200 | 0 |
| 85% | 470 | +9% | +12% | 0 | +400 | 0 |
| 90% | 497 | +10% | +14% | +3% | +400 | 0 |
| 95% | 525 | +10% | +14% | +6% | +600 | +1 |
| 100% | 552 | +10% | +14% | +10% | +1000 | +2 |

門檻為 V1 核准總數乘進度、無條件進位。上線時固定件數，後續新 ID 可補進度。地圖暫關不抹除已登錄紀錄。不同角色重複登錄同一 ID 不增加點數。以帳號的永久登錄重算，角色切換或重連不再疊加。

## 為什麼最後兩階值得收

* 90% 至 95% 需再收 28 種，95% 至滿圖鑑需再收 27 種。候選中有 56 種最佳原始掉率不高於萬分之一。即使先拿齊其餘 496 種，三階仍至少需要其中 1、29、56 種。這是品項下限，不代表個人掉率或所需時間。
* 保留原表 90% 的直接傷害與治療、HP 與 SP 加成，之後讓移動、攜帶與六圍一起成長。六圍也會間接改變戰力，需實測。比起降低技能消耗或共通延遲，六圍讓普攻、施法、補師與坦職都拿得到屬性。移速與負重對定點且先滿格的角色收益低，所以兩者不單獨作為滿圖鑑獎勵。
* 本批 552 種對應的 Renewal 裝備原始區塊中，直接出現 bAllStats 的只有 2357、2680、5119，三者皆為 +1。bSpeedRate、bSpeedAddRate、bAddMaxWeight 各為 0。這項統計只查單件腳本，排除卡片、套裝、技能和其他管道。滿圖鑑的六圍 +2 等同兩條 +1 詞條，無需占用裝備欄。
* 不增加掉落、卡片、貨幣倍率，避免把蒐集獎勵直接變成額外產出倍率。移速對每小時殺怪數的間接影響另測。

## 移速與負重怎麼算

[Native status.cpp](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/map/status.cpp#L8244-L8324) 的一般裝備加速與加速術取大值。若只填一般加速 10%，加速術的 25 仍勝出。提案把圖鑑速度獨立套在已結算的一般步行間隔上，四捨五入到毫秒，並遵守現有速度上限。公式為 max(最短間隔, round(原間隔 × 100 ÷ (100 + 圖鑑速度百分點)))。每次從原始狀態重算，不以先前加速結果再次套用。保留固定移速、限制移速狀態與特殊移動分支，魔導機甲需另測。只變更步行，不動攻速、詠唱與冷卻。

| 直線每格試算 | 未加成 | 90% | 95% | 100% |
| --- | --- | --- | --- | --- |
| 一般 | 112 ms | 109 ms | 106 ms | 102 ms |
| 已有加速術 | 84 ms | 82 ms | 79 ms | 76 ms |
| 加速術與勇敢藥水 | 70 ms | 68 ms | 66 ms | 64 ms |
| 已達範例上限 | 37 ms | 37 ms | 37 ms | 37 ms |

依 [基準 112](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/common/mmo.hpp#L94)、[藥水時間乘 5/6](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/map/potion.hpp#L36-L39)、[版本庫設定 300](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/conf/battle/player.conf#L92) 和 [整數換算](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/map/battle.cpp#L9155)，最短間隔示例為 37 ms。正式機覆寫值尚未核對。直行 100 格忽略路徑與戰鬥，未加速至滿圖鑑從 11.2 秒到 10.2 秒，已有兩種加速從 7 秒到 6.4 秒。

[負重](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/map/status.cpp#L3730-L3759) 每 10 內部單位為 1 顯示單位。建議在原負重結算後加固定量，滿圖鑑 +1000 相當於 5 級每級 +200 的負重加成，不增加格數。若啟用 [掛機拾取重量限制](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e1f776b941b580f0b9557cc291226f5bdffb4ccc/src/map/persistent_agent_farm.cpp#L4783-L4787)，以 89% 試算，負重上限 5000 提到 6000 時，停止拾取的重量線由 4450 變成 5340。實際仍受空格和單件重量限制。

## 資料與重跑

Web [8266cc37](https://github.com/amadiz1988-boop/terminal-arpg/tree/8266cc370b9be97efe4acfc87ec06ca96125516a)，Native [e1f776b9](https://github.com/amadiz1988-boop/ghost-island-rathena/tree/e1f776b941b580f0b9557cc291226f5bdffb4ccc)。設定 RO_RATHENA_ROOT 指到 Native 來源，在 Web 根目錄執行以下指令。

```sh
node scripts/audit-equipment-collection.mjs
node scripts/test-equipment-collection-rewards.mjs
```

1. [地圖投影測試](../scripts/test-player-world-map-projection.mjs) 列出 134 張野外、167 張洞穴。用 map-info、地圖位置、普通怪物、目的地類別、彩虹橋隱藏條件靜態交集得 301 張。舊 v3 掉落索引 298 張中相符 294 張。排除 einbech、moc_fild20、new_1-3、thor_v03 後，534 種扣掉僅見於 thor_v03 的 2678、2679，剩 532 種。
2. 另核對 7 張缺漏圖的 map-info 明細及 Native 普通 Drops。依腳本順序去重後 gl_cas02_ 新增 6、gl_chyard_ 新增 1、lhz_dun04 新增 7、nyd_dun01 新增 6，moc_prydn1、moc_prydn2、ver_tunn 無新增。ID、AegisName、怪物掉落及原始機率交叉核對，僅收 Weapon 與 Armor，不含 MvpDrops。暫計 281 種武器及 271 種防具。最佳原始掉率不高於萬分之五共 205 種。
3. 試算用的清單不作為扣裝白名單。鎖定 V1 前須以同版 Native 地圖快取、傳送落點、旗標和重建索引核對，尤其缺漏圖的 boss_monster 列。與 G8L-298 分開維護。

## 核准後的實測

同角色、地圖、技能、裝備、補給條件各測 0%、60%、90%、95%、100%。普攻、法術、遠攻、陷阱、召喚、混傷、治療及坦職逐項記錄傷害、治療、最大 HP/SP、死亡、耗藥、每小時擊殺。混傷與召喚只套一次，固定傷害、反傷、吸血和百分比回血先排除。以直線行走與固定移速反例測加速，以負重臨界與滿格反例測拾取。核對切角、重連與重送後累計值不變。尚未實測玩家收益。
