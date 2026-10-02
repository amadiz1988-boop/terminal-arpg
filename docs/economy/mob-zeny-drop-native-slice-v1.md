# CI-824 Native Slice V1：普通掉落 Rate 0 與 Zeny 掉落

狀態：規格就緒，尚未實作、尚未部署。

    WORKLINE_ID = CI824_MOB_ZENY_DROP_V1 / NATIVE_SLICE_1
    OWNER = D（Native / PA）
    NATIVE_SOURCE = C:\Users\Administrator\source\ghost-island-rathena @ 2c111748
    INPUT_CANDIDATE = outputs/ci-824-mob-zeny-drop/source-authority-2c11174-rules-1.1.0（rules 1.1.0）
    DEPLOY = FORBIDDEN_IN_THIS_SLICE
    CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（沿用 rAthena mob_dead 權威，不新增第二套 runtime）

資料工具與規則見 [mob-zeny-drop-tool.md](mob-zeny-drop-tool.md)。

## 範圍

只改 src/map/mob.cpp、src/map/mob.hpp，以及必要時新增 Native 測試。以下不改：MvpDrops、偷竊、
rare_drop_announce、商店、任務、Web、PA 指令、Production。

## 現況錨點（2c111748）

| 主題 | 位置 |
| --- | --- |
| Rate 解析，0 被拒 | src/common/database.cpp YamlDatabase::asUInt16Rate；src/map/mob.cpp MobDatabase::parseDropNode |
| 載入後套倍率與最低掉率 | mob.cpp 載入結束的 dropitem 迴圈（rate==0 已 erase、item_dropratio_adjust、mob_drop_adjust） |
| 擊殺時機率 | mob.cpp mob_getdroprate(src, mob, base_rate, drop_modifier, md) |
| 普通掉落發放 | mob.cpp mob_dead 內「Regular mob drops」迴圈；mob_item_drop 以 dlist first/second/third_charid 決定歸屬 |
| 入帳 | pc.cpp pc_getzeny：超過 MAX_ZENY 會靜默截斷，回傳 0 |
| 記錄 | log.hpp LOG_TYPE_PICKDROP_MONSTER |

## 契約

1. Rate 0 安全載入：普通 Drops 接受 Rate 0，保留在槽位中作為停用條目（槽位與 Index 語意不變），
   在 item_dropratio_adjust 與 mob_drop_adjust 之前移除，最低掉率不得把它拉高。1..10000 以外的值
   維持現行拒絕。MvpDrops 不變。YAML 註解（CI824-ZENY）只供稽核，原生不讀。
2. MOB_ZENY_DROP_DB v1 載入器：讀 db/re/mob_zeny_drop.yml（加 db/import 覆寫），欄位
   Mob、MobId、Drops[Id, Amount, Rate, SourceItem, SourceItemId, SourcePosition, SourceSlot,
   SourceIndex?, ItemRateClass, MobTier, FixedItemDrop?, SourceStealProtected?, ItemRatio?]。
3. 嚴格對應：對應在 Rate 0 條目被移除之前完成。每列以 MobId 與 SourceSlot 對到 dropitem 槽位，
   該槽位道具必須等於 SourceItemId（AegisName 等於 SourceItem）且 Rate 為 0。任何一列對不上、
   重複 Id、同一槽位出現兩次、Amount 不在 1..MAX_ZENY、Rate 不在 1..10000，整份 Zeny DB 拒絕載入
   並記錄錯誤，原掉落保持停用，不得退回道具。沒有 Zeny 列的 Rate 0 條目維持停用。
4. 機率語意：倍率依來源道具的原分類計算（treasure，否則 heal、use、equip、card、common 再分
   Mvp／Boss／一般），套用來源道具的 mob_item_ratio、drop_rateincrease、logarithmic_drops 與
   最低／最高掉率；載入後與 ItemRateClass、MobTier 比對，不一致時拒絕載入。擊殺時呼叫同一個
   mob_getdroprate，沿用 LUK、VIP、加成、懲罰與 MD_FIXEDITEMDROP。
5. 每列獨立抽獎；同怪同道具的不同列各自擲骰。
6. 一列原掉落最多一次獎勵：停用的道具條目不會進入擲骰，因此道具與 Zeny 不會同時發放。
7. 歸屬：沿用 mob_dead 已計算的 dlist 歸屬順序（first、second、third charid），與 mob_item_drop
   取得收款人的方式相同，不改成最後一擊者。
8. 入帳：同一擊殺、同一收款人的金額在擊殺結束時合併，以 int64 累加。入帳前比較
   MAX_ZENY - 目前 Zeny；不足時只入帳可容納的部分，差額以 LOG_TYPE_PICKDROP_MONSTER 與錯誤日誌
   記錄怪物、收款人、應得與實得，不得靜默吞錢。pc_getzeny 回傳非 0 時同樣記錄。
9. 不在擊殺時查價、掃背包或模擬商店；不交由 Web、PA 或 OpenKore 轉換。

## 需 Project Control 決定（實作前）

### REFERENCE_CONFLICT（2026-10-03，實作前停止）

    REFERENCE_CONFLICT = YES
    FIRST_BROKEN_TRANSITION = 契約 7（歸屬／組隊）對不到單一原生語意
    NATIVE_EDITS = NONE

原生有兩條相關路徑，兩者都無法不改語意地套用到「一筆轉換掉落、一次抽獎、直接入帳」：

1. 道具掉落：mob.cpp mob_item_drop 以 dlist first、second、third charid 找第一位在線收款人；
   只有自動拾取時才呼叫 party.cpp party_share_loot，依組隊「道具分配」設定（party.item&2、
   party_share_type 輪流或隨機）挑選成員，並以 pc_additem 判定成功。其他情況道具落地，
   保護時間後任何人都能撿。Zeny 沒有落地物件，也沒有 party_share_loot 的金錢版本。
2. 怪物給錢（battle_config zeny_from_mobs，mob.cpp mob_dead 經驗值迴圈）：每位造成傷害者依
   傷害比例各得一份；組隊時累加到 pt[].zeny，再由 party_exp_share 依「經驗值分配」設定平分。
   這是每位貢獻者各得一份，與每筆掉落各抽一次的語意不同。另外 pt[j].zeny += zeny 沒有上限保護。

可選方案：

| 方案 | 收款規則 | 重用的原生程式 | 新增邏輯 |
| --- | --- | --- | --- |
| A | 只給 mob_item_drop 會選到的收款人，不分攤 | dlist 收款人解析 | 無分攤；與組隊道具分配不同 |
| B（建議） | 同 A 決定收款人；收款人所在隊伍若為經驗值平分，交給 party_exp_share 的 zeny 參數平分 | dlist 解析、party_exp_share | 只有呼叫端 |
| C | 依組隊道具分配設定輪流或隨機挑成員 | party_share_loot 的挑選規則 | 需要另寫金錢版挑選邏輯，等同第二套分配規則 |
| D | 依傷害比例分給所有貢獻者 | zeny_from_mobs | 改變抽獎語意，不建議 |

三位歸屬者都不在線時，道具會落地，Zeny 沒有對應做法；建議不入帳並記錄。
決定後即可依本文件實作 A 到 F，Rate 0、Zeny DB、機率、互斥與入帳安全不受此決定影響。

- PARTY_SHARE：組隊「道具平分」設定是否套用於 Zeny；未決定前預設不分攤，只入帳 dlist 收款人。
- NO_ONLINE_RECIPIENT：三個歸屬者都不在線時，金額不入帳也不落地，只記錄；或改為其他規則。
- OVERFLOW_REMAINDER：超出上限的差額只記錄（預設）或另行補償。
- STEAL：轉換後該道具無法再被偷，仍待 Production 驗收前決定，本 slice 不改偷竊。

## 測試（全部 headless，沿用既有 Native 測試方式）

- 載入：候選資料可載入；改壞任一欄位、重複 Id、來源道具不符、Rate 0 無對應時，整份 Zeny DB 拒絕載入。
- Rate 0 在最低掉率設定為 1 時仍為 0%。
- 倍率：item_rate_common、equip、heal、use、treasure、boss、mvp 與 mob_item_ratio 調整後，
  Zeny 列的有效機率等於原道具列。
- 波利兩筆蘋果分別抽獎；同一擊殺不同時產生道具與 Zeny。
- 入帳：一般、合併、接近 MAX_ZENY、收款人離線、組隊歸屬。
- 回歸：既有 PA restart、supply 與 Farm 測試不變。

## 停止條件

需要改動 mob_dead 以外的歸屬或組隊邏輯、需要新的 Web／PA 介面、需要部署或重啟 Production、
或上述決定未定而必須選擇行為時，停止並回報 Project Control。
