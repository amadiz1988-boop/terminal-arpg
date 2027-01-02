# G8L-300 裝備圖鑑 V1 第四版

每個裝備編號全帳號計一分，全職可收。整體進度只取已達最高階累計值。每卷指定裝備全部收齊，該卷永久加一次。重疊裝備共用一筆登錄。詳見[各卷獎勵](g8l-300-collection-recording.md)。

|能力|組合|整體 100%|合計|
|---|---:|---:|---:|
|傷害與治療|40%|10%|50%|
|生命與魔力上限|36%|14%|50%|
|自然恢復量|50%|0|50%|
|怪物減傷|15%|0|15%|
|移動速度|2%|10%|12%|
|六圍各項|25|2|27|

seriesPreview 只接收已確認的帳號登錄 ID。totals 中百分比以百分點表示，六圍以點數表示。階段與組合已合計，角色套用時不可重複相加。移速只作用於一般步行。分級為普通、稀有、傳說、傳說・首領。尚未接 Native 扣件與角色數值。

## 圖鑑與保底

世界樹上方為裝備圖鑑與一鍵收藏。道具欄保留容量及整理，狩獵另有倉庫和商店。圖鑑排在 G8L-298 的 bagPity 左側。缺件保留彩虹橋，按裝備編號另開保底。保底擁有選卡、交易與收據，圖鑑只保存返回位置。BAG 重新查詢背包和收藏資格，MAIL 等待實領，UNKNOWN 由保底查收據，CANCEL 原位返回。兌換品一律不觸發掛機自動登錄。已取得且通過保護檢查的裝備仍需手動預覽、確認。

圖鑑載入器需在 mountTidyCard 前提供 globalThis.equipmentCollection，具備 open()、preview(id?)、canRegister(id)、exchangeState(id)、refresh(id)。沒有開窗與預覽能力時保留原有服務。缺件面板用 bindCollectionItem 綁定，畫面保留在原處，交接只傳 {equipmentId, returnKey}。有配方且原窗口提供 openExchange 時才顯示兌換入口，READY 可去兌換，NEED_CARDS 可看卡片。返回鍵不符一律列為結果未明。尚無正式帳號端接線。

## 資料與重跑

Web [8266cc37](https://github.com/amadiz1988-boop/terminal-arpg/tree/8266cc370b9be97efe4acfc87ec06ca96125516a)，Native [e1f776b9](https://github.com/amadiz1988-boop/ghost-island-rathena/tree/e1f776b941b580f0b9557cc291226f5bdffb4ccc)。設定 RO_RATHENA_ROOT 指到 Native 來源，在 Web 根目錄執行以下指令。

```sh
node scripts/audit-equipment-collection.mjs
node scripts/test-equipment-collection-rewards.mjs
node scripts/test-equipment-collection-series.mjs
node scripts/test-equipment-collection-entry.mjs
```

1. [地圖投影測試](../scripts/test-player-world-map-projection.mjs) 列出 134 張野外、167 張洞穴。用 map-info、地圖位置、普通怪物、目的地類別、彩虹橋隱藏條件靜態交集得 301 張。舊 v3 掉落索引 298 張中相符 294 張。排除 einbech、moc_fild20、new_1-3、thor_v03 後，534 種扣掉僅見於 thor_v03 的 2678、2679，剩 532 種。
2. 另核對 7 張缺漏圖的 map-info 明細及 Native 普通 Drops。依腳本順序去重後 gl_cas02_ 新增 6、gl_chyard_ 新增 1、lhz_dun04 新增 7、nyd_dun01 新增 6，moc_prydn1、moc_prydn2、ver_tunn 無新增。ID、AegisName、怪物掉落及原始機率交叉核對，僅收 Weapon 與 Armor，不含 MvpDrops。暫計 281 種武器及 271 種防具。最佳原始掉率不高於萬分之五共 205 種。
3. 試算用的清單不作為扣裝白名單。鎖定 V1 前須以同版 Native 地圖快取、傳送落點、旗標和重建索引核對，尤其缺漏圖的 boss_monster 列。與 G8L-298 分開維護。

## 核准後的實測

同角色、地圖、技能、裝備、補給條件各測 0%、60%、90%、95%、100%。普攻、法術、遠攻、陷阱、召喚、混傷、治療及坦職逐項記錄傷害、治療、最大 HP/SP、死亡、耗藥、每小時擊殺。混傷與召喚只套一次，固定傷害、反傷、吸血和百分比回血先排除。以直線行走與固定移速反例測加速。核對切角、重連與重送後累計值不變。尚未實測玩家收益。
