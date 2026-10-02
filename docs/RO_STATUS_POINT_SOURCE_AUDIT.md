# RO 能力與衍生屬性來源稽核

## Alpha 0.16 已實作規則

| 規則 | 實作 | 來源 |
| --- | --- | --- |
| 六項能力 | STR、AGI、VIT、INT、DEX、LUK，初始皆為 1，單項上限 99 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| 本作初始點數 | Lv.1 六圍皆為 1，另有 48 點可分配能力點 | rAthena `conf/inter_athena.conf` `start_status_points: 48`、`db/re/statpoint.yml` Level 1；使用者裁定 2026-10-02 |
| 升級取得點數 | 從等級 x 升至 x+1，取得 `floor(x/5)+3`；Lv.2 累積 3、Lv.6 累積 16、Lv.99 累積 1225 | [iRO Classic Stats](https://irowiki.org/classic/Stats) |
| 能力提升成本 | 從 x 升至 x+1，消耗 `floor((x-1)/10)+2` | [iRO Classic Stats](https://irowiki.org/classic/Stats)、[rAthena pc.cpp](https://github.com/rathena/rathena/blob/master/src/map/pc.cpp) |
| STR | 每 1 點近戰素質 ATK +1；每 5 點遠程素質 ATK +1 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| AGI | 每 1 點 FLEE +1；每 5 點素質 DEF +1；進入普攻與攻擊技能間隔 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| VIT | 每 1 點最大生命 +1%；每 2 點素質 DEF +1；每 5 點素質 MDEF +1 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| INT | 每 1 點 MATK +1.5、MDEF +1、最大魔力 +1%；可變詠唱權重為 DEX 的一半 | [仙境全書角色數值](https://ro.ntome.com/stat/attr)、[iRO Renewal Cast Time](https://irowiki.org/wiki/Cast_Time) |
| DEX | 每 1 點遠程素質 ATK、HIT +1；每 5 點近戰 ATK、MATK、MDEF +1 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| LUK | 每 1 點暴擊 +0.3；每 3 點 ATK、MATK、HIT +1；每 5 點 FLEE +1；每 10 點完全迴避 +1 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| 基礎等級 | 每 1 級 HIT、FLEE +1；每 2 級 DEF +1；每 4 級 ATK、MATK、MDEF +1 | [仙境全書角色數值](https://ro.ntome.com/stat/attr) |
| ASPD 顯示 | `200 - 50 / 每秒攻擊次數`，目前上限 190 | [iRO Classic ASPD](https://irowiki.org/classic/ASPD) |
| 可變詠唱 | `1 - sqrt((DEX*2+INT)/530)` | [iRO Renewal Cast Time](https://irowiki.org/wiki/Cast_Time) |

## 48 點來源與本作決策

本作 rAthena 為 Renewal、`PACKETVER 20211103`。這個版本的創角封包不帶六圍，char-server 以六圍皆 1 建立角色，並給予 `start_status_points` 48 點（`src/char/char_clif.cpp`、`src/char/char.cpp` `char_make_new_char`）。能力重置 `pc_resetstate` 以 `db/re/statpoint.yml` 的等級總點數回填，Lv.1 同為 48。

使用者於 2026-10-02 裁定改採原生規則：Web 創角寫入 `status_point=48`，與 rAthena 創角及重置一致。2026-09-06 的「Lv.1 為 0 點」從零成長規則已停用；該規則下建立的既有角色未自動補發 48 點，補發屬 Production 資料變更。使用者已於 2026-10-02 核准補發，執行時機與部署同批：以 `scripts/backfill-start-status-points.mjs` 先唯讀預覽，再對離線角色執行；在線角色由 map-server 存檔覆寫，需 Native 提供遊戲內補點方式後另行處理。創角六角形配點屬 `PACKETVER < 20120307` 客戶端，不適用本作版本。

## 跨系統對照

本作技能分類依 rAthena 技能資料與 OpenKore 戰鬥事件。普通攻擊使用 RO 物理攻擊與 AGI 間隔，魔法使用 RO MATK 與 Renewal 可變詠唱，弓箭使用 RO 遠程攻擊。INT 依 RO 規則影響最大 SP。配點與重置會立即重新解析戰鬥能力，進行中的地圖會在下一個戰鬥步更新生命與 SP 上限。
