# Eden Next Tier Source Audit

查核日期：2026-09-13

查核範圍：Course A `7128 -> 7129 -> 7130 -> 7131 -> 7132` 完成後，固定版 rAthena Renewal 中下一批 Eden 裝備任務。本文只記錄 source mapping，不代表 runtime 驗收或實作完成。

## Active Renewal Source

| 項目 | 查核結果 |
| --- | --- |
| rAthena | `e985006171d2eb320ee512a653f4c83aea3d81b6` |
| Renewal quest script | `npc/re/quests/eden/eden_quests.txt`，已由 `npc/re/scripts_athena.conf` 載入 |
| Membership helper | `npc/re/quests/eden/eden_common.txt`，已由 `npc/re/scripts_athena.conf` 載入 |
| Quest DB | `db/re/quest_db.yml` |
| iRO variant | `npc/re/quests/eden/eden_iro.txt` 在 Renewal import 中維持註解，不列入本稽核 |
| twRO item name source | 固定 OpenKore `51de1ddfc4449ae5217f6886de702f87ca934030` 的 `tables/twRO/items.txt` |

共享工作樹曾存在未追蹤的 `ops/ro-stack/patches/eden-equipment-no-upper-level.patch` 與啟動 wiring，但兩者均不在 PR14 final SHA `440d752ac9d98d1237bcf69505bedc04e2198ae6` 或本 Phase 1 commit 內，因此不屬於本次正式鎖定 source。Phase 1 依鎖定 rAthena `S_Quest2` 原始條件，Haunted Cave 適用 Base Lv.26 至 32；Base Lv.33 至 39 進 Ant Hell `7142`。

共享工作樹的 Lv.40 overlay 同樣不在本 Phase 1 正式基準。下表保留為先前候選 mapping；本次 commit 不導入或驗證該 overlay：

| Base Level | 原始 `S_Quest3` 分支 | Quest chain |
| --- | --- | --- |
| 40 以上 | Conquer Orc Village | `7147 -> 7148 -> 7149 -> 7150 -> 7151` |
| 50 至 59 | 原生替代分支 Orc Dungeon；專案補課入口不採用 | `7152 -> 7153 -> 7154 -> 7155` |
| 60 以上 | 原生替代分支 Ocean City；專案補課入口不採用 | `7156 -> 7157 -> 7158 -> 7159` |

本輪指定的「Lv26 Eden equipment」與「Lv40 Eden equipment」均存在。依目前專案規則，Lv26 表示最低 Base Lv.26 的 Haunted Cave tier；Lv40 表示最低 Base Lv.40 的 Orc Village 補課鏈，沒有上限。

## Course A Baseline

| 欄位 | Source 結果 |
| --- | --- |
| 正式名稱 | `The training course 'conquer the desert!'` |
| Quest chain | `7128 -> 7129 -> 7130 -> 7131 -> 7132` |
| 完成後角色變數 | Michael 發完第一套裝備後為 `para_suv01 = 12`、`para_suv02 = 1` |
| 下一階段入口 | 持有 Eden Group Mark，與 `Instructor Boya#para01` 對話；Base Lv.26 以上進 Haunted Cave tier |

## Next Equipment Quest

### Haunted Cave tier

| 欄位 | Source 結果 |
| --- | --- |
| 1. 正式名稱 | Quest DB：`The training course 'conquer the haunted cave!'`；Karl 對話：`Conquer Ghost Cave` |
| 2. 等級條件 | 原始固定版範圍 Base Lv.26 至 32。專案 patch 後入口為 Base Lv.26 以上；後續 tier 仍由完成後的 `para_suv01 = 23` 與 `S_Quest3` 再做等級分流 |
| 3. Job 條件 | 接任務與完成狩獵沒有 Job gate。Michael 的武器獎勵依 `Class` 分支 |
| 4. Eden membership / Mark | Boya 入口要求 item `6219` 或 `22508`，兩者的 twRO 名稱均為「伊甸園徽章」；階段前置為 `para_suv01 = 12` |
| 5. Quest ID chain | `7138 -> 7139 -> 7140 -> 7141` |
| 6. NPC 名稱 | `Instructor Boya#para01`、`Eden Member Karl#para05`、`Administrator Michael` |
| 7. NPC map / location | Boya：`moc_para01 (25,35)`；Karl：`pay_arche (41,136)`；Michael：`moc_para01 (112,96)` |
| 8. Dialog / menu sequence | Boya：初始說明後選 `Absolutely, I will.`，index 2，接受 `7138`。Karl：純 `next` 對話，依序把 `7138` 換成 `7139`、`7139` 換成 `7140`、`7140` 換成 `7141`。Boya 完成 `7141`。Michael：選 `To get supplies`，index 1；庫存確認選 `I have got enough space.`，index 2；有雙武器選項的職業再選武器 |
| 9. 目標地圖 | `pay_dun00`，Payon Cave 1F；Karl 位於洞口村 `pay_arche` |
| 10. Mob ID / mob name | `1076 Skeleton`；`1031 Poporing` |
| 11. 數量 | Skeleton 15；Poporing 10 |
| 12. Collect item objective | 無 |
| 13. 回報 NPC | 每段回報 Karl；最終回 Boya；裝備向 Michael 領取 |
| 14. Reward item ID | 固定 `2457`、`15010`，另加一把職業武器；正常 Course A 前置不重發 `5583`、`2560` |
| 15. Reward twRO 名稱 | `2457 伊甸園短靴 Ⅱ`、`15010 伊甸園制服Ⅱ`，武器名稱見 Reward Mapping |
| 16. EXP reward | 0。相關 NPC chain 沒有 `getexp`，Quest DB 也沒有 reward 欄位；狩獵怪物本身 EXP 不列為 quest reward |
| 17. Job EXP reward | 0，理由同上 |
| 18. Zeny reward | 0。相關 NPC chain 沒有增加 Zeny 的命令 |
| 19. 一次性限制 | `para_suv01` 由 12 推進至 23，final quest `7141` 由 Boya 執行 `completequest`；無重複入口 |
| 20. 使用的角色變數 | `para_suv01`、`para_suv02` |
| 21. completion state | Karl 將 `7140` 換成 active `7141`；Boya 把 `7141` 設為 `Q_COMPLETE`，數值 2，並把 `para_suv01` 設為 22；Michael 發獎後設為 23 |
| 22. 是否存在分支 | 有。原始 source 依 Base Level 在 Haunted Cave 與 Ant Hell 間分支；專案 patch 固定 Base Lv.26 以上走 Haunted Cave。Michael 另有庫存確認與武器分支 |
| 23. 是否有職業差異 | 狩獵流程無差異；武器獎勵有差異 |
| 24. 是否有 reward choice | Swordman 系、Merchant 系、Acolyte 系有兩把武器可選；其他已列入分支的職業為固定武器 |

## Following Equipment Quest

### Orc Village tier

| 欄位 | Source 結果 |
| --- | --- |
| 1. 正式名稱 | `The training course 'conquer the orc village!'` |
| 2. 等級條件 | `para_suv01 = 23` 時，Boya 先要求 Base Lv.40；專案 patch 後 Orc Village 補課分支為 Base Lv.40 以上 |
| 3. Job 條件 | 接任務與完成狩獵沒有 Job gate。Michael 的武器獎勵依 `Class` 分支 |
| 4. Eden membership / Mark | Boya 入口要求 item `6219` 或 `22508`；階段前置為 `para_suv01 = 23` |
| 5. Quest ID chain | `7147 -> 7148 -> 7149 -> 7150 -> 7151` |
| 6. NPC 名稱 | `Instructor Boya#para01`、`Eden Member Hooksha`、`Administrator Michael` |
| 7. NPC map / location | Boya：`moc_para01 (25,35)`；Hooksha：`in_orcs01 (38,175)`；Michael：`moc_para01 (112,96)` |
| 8. Dialog / menu sequence | Boya：選 `I want to join training.`，index 1，通過 Lv.40 gate 後接受 `7147`。Hooksha：純 `next` 對話，依序把 `7147` 換成 `7148`、`7148` 換成 `7149`、`7149` 換成 `7150`、`7150` 換成 `7151`。Boya 完成 `7151`。Michael：選 `To get supplies`，index 1；庫存確認選 `I have enough room.`，index 2；有雙武器選項的職業再選武器 |
| 9. 目標地圖 | `gef_fild10`，Orc Village；Hooksha 位於 `in_orcs01` 建物內 |
| 10. Mob ID / mob name | `1686 Orc Baby`；`1023 Orc Warrior`，Quest DB Aegis 名為 `ORK_WARRIOR`；`1273 Orc Lady` |
| 11. 數量 | Orc Baby 10；Orc Warrior 10；Orc Lady 10 |
| 12. Collect item objective | 無 |
| 13. 回報 NPC | 每段回報 Hooksha；最終回 Boya；裝備向 Michael 領取 |
| 14. Reward item ID | 固定 `2458`、`15011`，另加一把職業武器。未被武器分支涵蓋的職業只收到固定防具 |
| 15. Reward twRO 名稱 | `2458 伊甸園短靴 Ⅲ`、`15011 伊甸園制服 Ⅲ`，武器名稱見 Reward Mapping |
| 16. EXP reward | 0。相關 NPC chain 沒有 `getexp`，Quest DB 也沒有 reward 欄位；狩獵怪物本身 EXP 不列為 quest reward |
| 17. Job EXP reward | 0，理由同上 |
| 18. Zeny reward | 0。相關 NPC chain 沒有增加 Zeny 的命令 |
| 19. 一次性限制 | `para_suv01` 由 23 推進至 38，final quest `7151` 由 Boya 執行 `completequest`；無重複入口 |
| 20. 使用的角色變數 | `para_suv01`、`para_suv02` |
| 21. completion state | Hooksha 將 `7150` 換成 active `7151`；Boya 把 `7151` 設為 `Q_COMPLETE`，數值 2，並把 `para_suv01` 設為 37；Michael 發獎後設為 38、`para_suv02 = 3` |
| 22. 是否存在分支 | 有。`S_Quest3` 依 Base Level 在 Orc Village、Orc Dungeon、Ocean City 間分支；Michael 另有庫存確認與武器分支 |
| 23. 是否有職業差異 | 狩獵流程無差異；武器獎勵有差異，未涵蓋職業不獲得武器 |
| 24. 是否有 reward choice | Swordman 系、Merchant 系、Acolyte 系有兩把武器可選；其他已列入分支的職業為固定武器 |

## Quest ID Chains

| Tier | Start | Objective progression | Final report | Final native state |
| --- | --- | --- | --- | --- |
| Haunted Cave | `7138` | `7139` Skeleton 15，`7140` Poporing 10 | `7141` | Boya `completequest 7141` |
| Orc Village | `7147` | `7148` Orc Baby 10，`7149` Orc Warrior 10，`7150` Orc Lady 10 | `7151` | Boya `completequest 7151` |

兩條 chain 都使用 `changequest` 替換當前 Quest ID，不會同時保留整串 active Quest ID。

## NPC / Menu Mapping

### Haunted Cave

1. Boya `moc_para01 (25,35)`：持 Mark、`para_suv01 = 12`、Base Lv.26 以上。
2. 選 `Absolutely, I will.`，index 2。
3. Karl `pay_arche (41,136)`：所有狩獵階段都由連續 `next` 推進，沒有 menu choice。
4. Boya：完成 `7141`，把 `para_suv01` 由 16 改成 22。
5. Michael `moc_para01 (112,96)`：`To get supplies` index 1，庫存確認 index 2，接著進職業武器分支。

### Orc Village

1. Boya `moc_para01 (25,35)`：持 Mark、`para_suv01 = 23`、Base Lv.40 以上。
2. 選 `I want to join training.`，index 1。
3. Hooksha `in_orcs01 (38,175)`：所有狩獵階段都由連續 `next` 推進，沒有 menu choice。
4. Boya：完成 `7151`，把 `para_suv01` 由 28 改成 37。
5. Michael `moc_para01 (112,96)`：`To get supplies` index 1，庫存確認 index 2，接著進職業武器分支。

對話的每一個 `next` 都需以 runtime 的 `WAIT_NEXT` 狀態逐步驅動。本文未執行 NPC 對話，因此逐封包時間與實際 UI 文本呈現為【資料不足，無法確認】。

## Mob / Collect Objectives

| Tier | Quest ID | Target map | Mob ID | Mob name | Count | Collect item |
| --- | --- | --- | ---: | --- | ---: | --- |
| Haunted Cave | `7139` | `pay_dun00` | 1076 | Skeleton | 15 | 無 |
| Haunted Cave | `7140` | `pay_dun00` | 1031 | Poporing | 10 | 無 |
| Orc Village | `7148` | `gef_fild10` | 1686 | Orc Baby | 10 | 無 |
| Orc Village | `7149` | `gef_fild10` | 1023 | Orc Warrior | 10 | 無 |
| Orc Village | `7150` | `gef_fild10` | 1273 | Orc Lady | 10 | 無 |

Quest DB 只綁 Mob ID 與數量，沒有綁定擊殺地圖。表中的 target map 來自 NPC 對話與 active Renewal spawn script。

## Reward Mapping

### Fixed armor

| Tier | Item ID | rAthena name | twRO name | Count |
| --- | ---: | --- | --- | ---: |
| Haunted Cave | 2457 | Eden Team Boots II | 伊甸園短靴 Ⅱ | 1 |
| Haunted Cave | 15010 | Eden Team Uniform II | 伊甸園制服Ⅱ | 1 |
| Orc Village | 2458 | Eden Team Boots III | 伊甸園短靴 Ⅲ | 1 |
| Orc Village | 15011 | Eden Team Uniform III | 伊甸園制服 Ⅲ | 1 |

正常 Course A 流程已有 `para_suv02 = 1`。只有 `para_suv02 == 0` 的異常或跳階角色會額外收到 `5583 伊甸園圓帽` 與 `2560 伊甸園斗篷`。

### Haunted Cave weapon branch

| Class branch | Reward choice | Item ID and twRO name |
| --- | --- | --- |
| Swordman、Swordman High、Knight、Crusader | 2 選 1 | `1192 P.雙手劍Ⅰ`；`13423 P.騎兵劍Ⅰ` |
| Thief、Thief High、Assassin、Rogue、Ninja、Novice、Novice High | 固定 | `13050 P.短劍Ⅰ` |
| Merchant、Merchant High、Blacksmith、Alchemist | 2 選 1 | `13423 P.騎兵劍Ⅰ`；`16004 P.鐵錘Ⅰ` |
| Archer、Archer High、Hunter、Dancer、Bard | 固定 | `1747 P.弓 Ⅰ` |
| Acolyte、Acolyte High、Priest、Monk | 2 選 1 | `16004 P.鐵錘Ⅰ`；`1650 P.魔杖Ⅰ` |
| Mage、Mage High、Wizard、Sage | 固定 | `1650 P.魔杖Ⅰ` |
| Gunslinger | 固定 | `13112 P.左輪手槍Ⅰ` |
| Summoner | 固定 | `1699 狐尾草Ⅰ` |
| 其餘 Class | fallback | `13050 P.短劍Ⅰ` |

已列入 Michael 分支的職業會進 `S_Select`。`S_Select` 先把 `para_suv01` 改為 23，再用 `para_suv01 == 22` 決定 `para_suv02`，該條件此時為 false，因此 source 靜態結果為 `para_suv02 = 3`。未列入分支的 fallback 路徑把 `para_suv02` 設為 2。這是固定版 source 的實際程式順序，未以 runtime 角色驗證。

### Orc Village weapon branch

| Class branch | Reward choice | Item ID and twRO name |
| --- | --- | --- |
| Swordman、Swordman High、Knight、Crusader | 2 選 1 | `13424 P.騎兵劍Ⅱ`；`1193 P.雙手劍 Ⅱ` |
| Thief、Thief High、Assassin、Rogue、Novice、Novice High、Super Novice、Soul Linker、Ninja | 固定 | `13051 P.短劍 Ⅱ` |
| Acolyte、Acolyte High、Priest、Monk | 2 選 1 | `16005 P.鐵錘 Ⅱ`；`1651 P.魔杖 Ⅱ` |
| Archer、Archer High、Hunter、Dancer、Bard | 固定 | `1748 P.弓 Ⅱ` |
| Mage、Mage High、Wizard、Sage | 固定 | `1651 P.魔杖 Ⅱ` |
| Merchant、Merchant High、Blacksmith、Alchemist | 2 選 1 | `13424 P.騎兵劍Ⅱ`；`16005 P.鐵錘 Ⅱ` |
| Gunslinger | 固定 | `13113 P.左輪手槍Ⅱ` |
| Summoner | 固定 | `26100 狐尾草Ⅱ` |
| 其餘 Class | 無武器 | 只收到 Boots III 與 Uniform III |

## Character Variables

| Tier | Variable progression | Meaning |
| --- | --- | --- |
| Course A reward baseline | `para_suv01 = 12`、`para_suv02 = 1` | 已領第一套裝備，可進 Haunted Cave tier |
| Haunted Cave | `12 -> 13 -> 14 -> 15 -> 16 -> 22 -> 23` | Boya start，Karl 兩段狩獵，Boya complete，Michael reward |
| Orc Village | `23 -> 24 -> 25 -> 26 -> 27 -> 28 -> 37 -> 38` | Boya start，Hooksha 三段狩獵，Boya complete，Michael reward |

`para_suv01` 同時承載 tier、NPC 對話階段與領獎狀態。`para_suv02` 承載裝備發放紀錄及後續 Hat upgrade gate。Quest state 仍由 rAthena quest log 裁定。

## Executor Compatibility

### Haunted Cave compatibility matrix

| Step / Requirement | 現有 Executor 支援狀態 | Source audit 判定 |
| --- | --- | --- |
| `GO_NPC` | SUPPORTED | 可表達 Boya、Karl、Michael 的 allowlisted route 與 NPC interaction range |
| `TALK_NPC` | SUPPORTED | 可點擊固定 NPC |
| `DIALOG_NEXT` | SUPPORTED | 可核對 `WAIT_NEXT` 並逐步 `npc_scriptcont` |
| `DIALOG_MENU_SELECT` | NEEDS_EXTENSION | 固定 index 已支援；Michael 的職業分支與玩家 weapon choice 尚無 sequence-level 條件解析 |
| `ACCEPT_QUEST` | SUPPORTED | 可核對 `7138`、`7139` 的 native active state |
| `WAIT_QUEST_STATE` | SUPPORTED | 可核對 active、hunting complete 與 final quest replacement |
| `GO_MAP` | SUPPORTED | 可路由至 `pay_dun00`，仍需建立並 allowlist 實際 route |
| `KILL_MONSTER` | SUPPORTED | `7139/1076/15`、`7140/1031/10` 符合 Quest DB 第一 objective 驗證模型 |
| `COLLECT_ITEM` | SUPPORTED | primitive 存在；本 chain 無 collect objective，不需使用 |
| `RETURN_NPC` | SUPPORTED | 可返回 Karl、Boya、Michael |
| `COMPLETE_QUEST` | SUPPORTED | 可核對 Boya 完成後 `7141 = Q_COMPLETE` |
| `CONFIRM_REWARD` | NEEDS_EXTENSION | 固定 expected item list 已支援；職業武器與 choice 造成 expected reward set 動態變化 |
| Base Lv.26 gate | NEEDS_EXTENSION | typed sequence payload 沒有最低等級欄位，C++ executor 只保存 level baseline 供 EXP delta 計算 |
| Eden Mark gate | NEEDS_EXTENSION | 現有 typed step 沒有 item possession precondition；NPC 會拒絕未持 Mark 的角色，但 sequence 無前置拒絕理由 |

### Orc Village compatibility matrix

| Step / Requirement | 現有 Executor 支援狀態 | Source audit 判定 |
| --- | --- | --- |
| `GO_NPC` | SUPPORTED | 可表達 Boya、Hooksha、Michael 的 allowlisted route 與 NPC interaction range |
| `TALK_NPC` | SUPPORTED | 可點擊固定 NPC |
| `DIALOG_NEXT` | SUPPORTED | 可核對 `WAIT_NEXT` 並逐步 `npc_scriptcont` |
| `DIALOG_MENU_SELECT` | NEEDS_EXTENSION | 固定 index 已支援；Base Level branch、職業分支與玩家 weapon choice 尚無 sequence-level 條件解析 |
| `ACCEPT_QUEST` | SUPPORTED | 可核對 `7147`、`7148` 的 native active state |
| `WAIT_QUEST_STATE` | SUPPORTED | 可核對三段 hunting complete 與 Quest ID replacement |
| `GO_MAP` | SUPPORTED | 可路由至 `gef_fild10` 與 `in_orcs01`，仍需建立並 allowlist 實際 route |
| `KILL_MONSTER` | SUPPORTED | 三個 objective 均符合 Quest DB 第一 objective 驗證模型 |
| `COLLECT_ITEM` | SUPPORTED | primitive 存在；本 chain 無 collect objective，不需使用 |
| `RETURN_NPC` | SUPPORTED | 可返回 Hooksha、Boya、Michael |
| `COMPLETE_QUEST` | SUPPORTED | 可核對 Boya 完成後 `7151 = Q_COMPLETE` |
| `CONFIRM_REWARD` | NEEDS_EXTENSION | 固定 expected item list已支援；職業武器、無武器 fallback 與 choice 造成 reward set 動態變化 |
| Base Lv.40 以上 gate | NEEDS_EXTENSION | typed sequence payload 沒有最低 Base Level gate |
| Eden Mark gate | NEEDS_EXTENSION | sequence 沒有 item possession precondition |

兩條 chain 的固定導航、NPC、對話、Quest state 與擊殺 primitive 均已存在。現有 Executor 無法直接以單一通用 sequence 完成正式領獎分支，因此整條 chain 的結論為 `NEEDS_EXTENSION`。

Repository 預設設定仍為 `PersistentAgentQuestEnabled = $false`，所有 Persistent Agent quest、navigation、NPC、mob、sequence 與 reward allowlist 均為空。上述 `SUPPORTED` 表示 typed primitive 已存在；正式執行前仍需另案加入受控 allowlist 與 rollout 設定。PR13 的進行中狀態不在本輪查核範圍。

## Missing Executor Capabilities

| Capability | 判定 | 本輪影響 |
| --- | --- | --- |
| Reward choice | NEEDS_EXTENSION | 三個職系各有兩把武器，需保存玩家 choice 並轉成固定 menu index 與 expected reward |
| Job-based branch | NEEDS_EXTENSION | Michael 依 `Class` 走不同對話與物品集合 |
| Item turn-in | NEEDS_EXTENSION | 現有 `COLLECT_ITEM` 只核對相對 baseline 的 inventory 增量，沒有明確的交付或消耗 step；本輪兩條 chain 無 item turn-in |
| Level gate | NEEDS_EXTENSION | 需在 sequence 啟動前核對 Base Level 與 `para_suv01`；現有 baseline 只供 reward EXP delta 計算 |
| Repeatable quest | NEEDS_EXTENSION | 現有 sequence 以 final reward 已存在阻止重啟，沒有 repeatable policy；本輪兩條 chain 均為一次性 |
| Conditional menu | NEEDS_EXTENSION | 現有 `DIALOG_MENU_SELECT` 只接受固定 index，沒有依 Base Level、Class、變數或使用者 choice 分支 |
| Equipment replacement | NEEDS_EXTENSION | 現有 Executor 可確認新物品，沒有處理舊裝備卸下、穿上新裝備或 replacement policy；rAthena 本 chain 只發新物品，不刪舊物品 |
| Mark possession precondition | NEEDS_EXTENSION | 啟動 sequence 前需核對 item 6219 或 22508 |
| Character variable precondition | NEEDS_EXTENSION | 啟動前需核對 `para_suv01 = 12` 或 23，現有 typed schema 沒有 variable predicate |

`COLLECT_ITEM`、item turn-in、repeatable quest 與 equipment replacement 對本輪兩條 source chain 都沒有必要性。它們仍是通用 Executor 能力缺口。

## Recommended Implementation Order

1. 第一個正式實作目標選 Haunted Cave `7138 -> 7141`。它緊接 Course A，只有兩段擊殺，沒有 collect objective，沿用 Boya、Michael 與現有多 Quest ID 模型。
2. 先加入 sequence start preflight：Eden Mark、`para_suv01 = 12`、Base Lv.26 以上、Quest state 與 inventory 空間。
3. 將 `Class` 解析成受驗證的 reward branch。對固定武器直接生成固定 dialog steps；對雙武器分支先取得使用者 choice，再生成固定 `DIALOG_MENU_SELECT` 與 `CONFIRM_REWARD`。
4. 完成 Haunted Cave 後，再接 Orc Village `7147 -> 7151`。開始前需核對 `para_suv01 = 23` 與 Base Lv.40 以上。
5. Ant Hell、Orc Dungeon、Ocean City 依各自等級分支另立 source audit 或擴充本文後再排入實作。

下一條最適合正式實作的 Eden 任務為 Haunted Cave tier，Quest chain `7138 -> 7139 -> 7140 -> 7141`。

## Source Evidence

| Evidence | Path and lines |
| --- | --- |
| Renewal import 啟用與 iRO 停用 | `../.tmp-rathena-full/npc/re/scripts_athena.conf:199-217` |
| Boya、tier gates、branch selection | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:23-35`、`:177-355`、`:459-600` |
| Haunted Cave NPC progression | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:1030-1165` |
| Orc Village NPC progression | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:1363-1515` |
| Michael reward and `S_Select` | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:1772-1990`、`:2076-2155` |
| Mark function | `../.tmp-rathena-full/npc/re/quests/eden/eden_common.txt:436-438` |
| Quest titles、targets、counts | `../.tmp-rathena-full/db/re/quest_db.yml:3621-3672` |
| Haunted Cave active spawns | `../.tmp-rathena-full/npc/re/mobs/dungeons/pay_dun.txt:19-26` |
| Orc Village active spawns | `../.tmp-rathena-full/npc/re/mobs/fields/geffen.txt:167-175` |
| Mob names and IDs | `../.tmp-rathena-full/db/re/mob_db.yml:1095-1100`、`:1470-1475`、`:3651-3656`、`:13187-13192`、`:29622-29627` |
| Quest completion enum | `../.tmp-rathena-full/src/common/mmo.hpp:278-283` |
| twRO reward names | `../.tmp-openkore-full/tables/twRO/items.txt:524-525`、`:886-887`、`:917`、`:960-961`、`:1464-1465`、`:1542`、`:3312`、`:5960-5961`、`:5999-6000`、`:6186-6187`、`:6760-6761`、`:6946-6947`、`:10677` |
| Project level patch | `ops/ro-stack/patches/eden-equipment-no-upper-level.patch:1-22` |
| Patch persistence in stack setup | `ops/ro-stack/ro-stack.ps1:193-201` |
| Dashboard typed step schema | `ops/ro-stack/dashboard.mjs:449-588` |
| Default capability and allowlists | `ops/ro-stack/stack.config.psd1:20-21`、`:36-57` |
| C++ typed step enum and payload validation | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:65-125`、`:854-1064` |
| C++ reward、collect、quest-state checkpoints | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:1131-1241` |
| C++ typed step execution | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:3386-3697` |

未執行 runtime、未啟動 server、未建立角色、未跑 Eden 任務。對話封包時序、路線可達性、allowlist 完整性、各職業 reward 分支的實機結果與產品層領獎後自動穿裝行為均為【資料不足，無法確認】。

2026-09-13 後續實作已在 Dashboard 與 OpenKore bridge 加入 Orc Village `7147 -> 7151` 執行鏈及靜態 regression。此段尚未重載至執行中服務，滿等隔離角色 runtime 結果仍為【資料不足，無法確認】。

## Haunted Cave Integration Design

### Design boundary

本章只定義通用 typed condition、branch 與 reward contract。Haunted Cave 的 Quest ID、NPC、職業與物品均屬 sequence data，Executor core 只解析條件、選擇單一合法分支、執行已解析步驟及核對權威狀態。Orc Village 及後續 Eden chain 可使用同一 contract，不需新增 quest-specific step type。

權威讀值統一在 rAthena map session 執行：

| State | Authoritative read |
| --- | --- |
| Base Lv. / Job Lv. | `sd->status.base_level` / `sd->status.job_level` |
| Job / Class | `sd->status.class_` |
| Item quantity | map-server inventory，複用 `inventory_item_amount()` |
| Quest state | `quest_check()` |
| Native character variable | 僅允許 allowlisted 永久角色變數，以 `pc_readreg2()` / `pc_readglobalreg()` 讀取 |

Dashboard 快照可用於呈現與建立 request，不用於通過 gate。Gate 於 sequence admission 執行；branch、conditional menu 與 reward 等不可逆步驟前再核對當下 rAthena state。條件無符合或同時符合多個分支時回絕，不使用推定分支。

### Generic gates

#### `LEVEL_GATE`

```json
{
  "type": "LEVEL_GATE",
  "baseLevel": { "min": 26 },
  "jobLevel": null,
  "authority": "RATHENA_SESSION"
}
```

Contract：`min` 與 `max` 皆為 inclusive 且可獨立省略；`jobLevel: null` 表示 source 沒有 Job Lv gate。Haunted Cave 在本專案 active patch 下為 Base Lv. min 26、max 省略、Job Lv 省略。Boya 入口原生檢查 `BaseLevel > 25`，專案 patch 將 `S_Quest2` 改為 `BaseLevel >= 26`。

#### `ITEM_GATE`

```json
{
  "type": "ITEM_GATE",
  "match": "ANY",
  "items": [
    { "itemId": 6219, "minQuantity": 1 },
    { "itemId": 22508, "minQuantity": 1 }
  ],
  "authority": "RATHENA_INVENTORY"
}
```

`match: ANY` 是 OR condition；每個 item predicate 都有獨立數量。Haunted Cave 使用 Eden Mark `6219` 或 `22508` 任一種至少 1 個，對齊 `F_HasEdenGroupMark`。

#### `CHARACTER_VARIABLE_GATE`

```json
{
  "type": "CHARACTER_VARIABLE_GATE",
  "variable": "para_suv01",
  "scope": "CHARACTER_PERMANENT",
  "expected": { "equals": 12 }
}
```

Contract 允許 `equals`、`min`、`max`，`equals` 不與 range 同時使用。變數名稱必須通過 schema pattern 及 server-side allowlist，Executor 只讀取不寫入。Haunted Cave 新任務 admission 要求 `para_suv01 = 12`；後續 checkpoint 使用精確值 13、14、15、16、22、23。

#### Haunted Cave admission gates

| Gate | Required state | Status |
| --- | --- | --- |
| Level | Base Lv. `>= 26`；Base max 省略；Job min/max 省略 | NEEDS_EXTENSION |
| Eden membership item | item `6219 >= 1` OR item `22508 >= 1` | NEEDS_EXTENSION |
| Native variable | `para_suv01 = 12` | NEEDS_EXTENSION |
| Quest consistency | `7138`、`7139`、`7140`、`7141` 均為 `ABSENT` | NEEDS_EXTENSION；現有 `WAIT_QUEST_STATE` 可做序列 checkpoint，admission predicate 需複用同一 state reader |

Quest consistency 是 production admission invariant，用於阻止 native variable 與 quest log 不一致的新 request。Restart 恢復沿用已持久化 sequence 與 checkpoint，不重跑 `para_suv01 = 12` 的新任務 admission。

### Data-driven branch model

`JOB_BRANCH` 使用 sequence data 中的 case 選擇 typed sub-steps：core 只執行 `JOB_IN`、`ALL`、`ANY`、`QUEST_STATE`、`CHARACTER_VARIABLE` 與 request choice 等通用 predicate。

```json
{
  "type": "JOB_BRANCH",
  "branchKey": "reward_branch",
  "requireExactlyOneMatch": true,
  "cases": [
    {
      "branchId": "content_defined_branch",
      "when": { "type": "JOB_IN", "classIds": [1, 2] },
      "steps": []
    }
  ],
  "defaultBranch": { "branchId": "content_defined_fallback", "steps": [] }
}
```

`classIds`、`branchId`、分支步驟、menu index 與 reward item ID 全部來自 sequence definition。上例數字只表示 schema 形狀，與 Haunted Cave 職業表無關。實際 authoring layer 以鎖定 rAthena 的 `Job_*` 常數解析為 class ID。

分支在到達 Michael reward section 且 `Class`、quest `7141 = COMPLETE`、`para_suv01 = 22` 均通過時解析。解析結果至少持久化 `branchKey`、`branchId`、`choiceId`、權威 class ID 與 sequence definition version，保證 restart 後不重選分支。Restore 時 class 與 protected gate 不同即 fail closed。

Haunted Cave 共有 8 個明示 `Class` predicate 分支與 1 個 fallback，合計 9 個 branch。其中 3 個為二選一，展開後為 12 個 branch-choice outcome，涉及 8 個唯一 weapon item ID。

### Conditional menu model

```json
{
  "type": "CONDITIONAL_MENU",
  "expectedDialogState": "WAIT_MENU",
  "requireExactlyOneMatch": true,
  "cases": [
    {
      "when": {
        "type": "ALL",
        "conditions": [
          { "type": "JOB_IN", "classIds": [] },
          { "type": "QUEST_STATE", "questId": 1, "state": "COMPLETE" },
          { "type": "CHARACTER_VARIABLE", "variable": "content_variable", "equals": 1 },
          { "type": "REQUEST_CHOICE", "choiceKey": "content_choice", "choiceId": "option_a" }
        ]
      },
      "index": 1
    }
  ]
}
```

Schema 中的條件值均是 content data。Executor 在選單前核對 `WAIT_MENU`、NPC identity、實際 option count、rAthena 權威條件與已持久化的 user choice。只有一個 case 可匹配，index 仍受 1 至 254 和 `sd->npc_menu` 限制。

Haunted Cave menu mapping：

| Menu | Legal condition | Resolution |
| --- | --- | --- |
| Boya training offer | Base Lv. `>=26`、Mark gate passed、`para_suv01=12`、chain quests absent | `Absolutely, I will.` index 2 |
| Michael top menu | `7141=COMPLETE`、`para_suv01=22` | `To get supplies` index 1 |
| Michael inventory menu | 同上，且對話狀態為 `WAIT_MENU` | `I have got enough space.` index 2 |
| Swordman weapon menu | Swordman branch 與 persisted choice | 1192 為 index 1；13423 為 index 2 |
| Merchant weapon menu | Merchant branch 與 persisted choice | 13423 為 index 1；16004 為 index 2 |
| Acolyte weapon menu | Acolyte branch 與 persisted choice | 16004 為 index 1；1650 為 index 2 |
| 單武器明示分支 | 各自 `JOB_IN`、`7141=COMPLETE`、`para_suv01=22` | `S_Select` 只使用 `DIALOG_NEXT`，無 weapon menu |
| fallback | 無明示 class case 匹配 | 不進入 `S_Select`，依 fallback 對話直接發 13050 |

### Job / reward matrix

| Source `Class` predicate | Branch type | Weapon Item ID | twRO name | Source evidence |
| --- | --- | --- | --- | --- |
| `Job_Swordman`、`Job_Swordman_High`、`Job_Knight`、`Job_Crusader` | choice 1 | 1192 | P.雙手劍Ⅰ | `eden_quests.txt:1840-1843`；`items.txt:524` |
| 同上 | choice 2 | 13423 | P.騎兵劍Ⅰ | `eden_quests.txt:1840-1843`；`items.txt:6186` |
| `Job_Thief`、`Job_Thief_High`、`Job_Assassin`、`Job_Rogue`、`Job_Ninja`、`Job_Novice`、`Job_Novice_High` | fixed | 13050 | P.短劍Ⅰ | `eden_quests.txt:1845-1847`；`items.txt:5960` |
| `Job_Merchant`、`Job_Merchant_High`、`Job_Blacksmith`、`Job_Alchemist` | choice 1 | 13423 | P.騎兵劍Ⅰ | `eden_quests.txt:1849-1852`；`items.txt:6186` |
| 同上 | choice 2 | 16004 | P.鐵錘Ⅰ | `eden_quests.txt:1849-1852`；`items.txt:6946` |
| `Job_Archer`、`Job_Archer_High`、`Job_Hunter`、`Job_Dancer`、`Job_Bard` | fixed | 1747 | P.弓 Ⅰ | `eden_quests.txt:1854-1856`；`items.txt:960` |
| `Job_Acolyte`、`Job_Acolyte_High`、`Job_Priest`、`Job_Monk` | choice 1 | 16004 | P.鐵錘Ⅰ | `eden_quests.txt:1858-1861`；`items.txt:6946` |
| 同上 | choice 2 | 1650 | P.魔杖Ⅰ | `eden_quests.txt:1858-1861`；`items.txt:886` |
| `Job_Mage`、`Job_Mage_High`、`Job_Wizard`、`Job_Sage` | fixed | 1650 | P.魔杖Ⅰ | `eden_quests.txt:1863-1865`；`items.txt:886` |
| `Job_Gunslinger` | fixed | 13112 | P.左輪手槍Ⅰ | `eden_quests.txt:1867-1869`；`items.txt:5999` |
| `Job_Summoner` | fixed | 1699 | 狐尾草Ⅰ | `eden_quests.txt:1871-1873`；`items.txt:917` |
| 其餘 `Class` | fallback fixed | 13050 | P.短劍Ⅰ | `eden_quests.txt:1875-1882`；`items.txt:5960` |

上表只收錄 active script 的精確 `Class` predicate。表外職業一律使用 source fallback，不建立推導對應。

### Dynamic reward confirmation

```json
{
  "type": "CONFIRM_REWARD",
  "fixedRewards": [
    { "itemId": 2457, "count": 1 },
    { "itemId": 15010, "count": 1 }
  ],
  "oneOfRewards": [
    {
      "groupId": "weapon",
      "selection": "RESOLVED_BRANCH_CHOICE",
      "cardinality": "EXACTLY_ONE",
      "candidates": [],
      "rejectUnexpectedCandidateDelta": true
    }
  ],
  "minimumBaseExpDelta": 0,
  "minimumJobExpDelta": 0,
  "minimumZenyDelta": 0
}
```

`candidates` 由 sequence data 提供，每個 candidate 包含 `branchId`、可選 `choiceId`、`itemId`、`count`。Haunted Cave 的 candidate universe 為 `1192`、`13423`、`13050`、`16004`、`1747`、`1650`、`13112`、`1699`。

Admission baseline 必須同時快照 fixed rewards 與 candidate universe。完成核對使用 inventory delta：

1. `2457` 與 `15010` 各增加至少 1。
2. 已解析的 job branch 與 choice 只能得出一個 expected weapon。
3. expected weapon 增加至少 1。
4. candidate universe 中其餘武器的 delta 為 0，以阻止錯誤職業武器也通過。
5. `7141=COMPLETE`、`para_suv01=23` 同時通過。明示職業分支的 source 靜態後置為 `para_suv02=3`；fallback 為 `para_suv02=2`。

此模型核對一把符合當下職業與選擇的武器，不要求全部候選武器存在。現有 `expectedRewards[]` 只能核對固定 all-of 最低 delta，因此狀態為 `NEEDS_EXTENSION`。

### Equipment replacement policy

Haunted Cave Michael reward block 使用 `getitem` 直接發放新武器、Boots II 與 Uniform II。該 block 及 `S_Select` 內沒有舊 Eden equipment 數量條件、`delitem`、替換或自動穿裝命令。Source policy 可精確表示為：

```json
{
  "equipmentReplacementPolicy": {
    "mode": "GRANT_ONLY",
    "requiredPriorItems": [],
    "consumedPriorItems": [],
    "removeExisting": false,
    "autoEquip": false
  }
}
```

結論：rAthena 發新裝，不要求舊裝，不刪除或替換舊 Eden equipment，不自動穿裝。若產品層要在領獎後自動穿裝，必須作為獨立 opt-in post-reward policy，不標示為 rAthena source-equivalent replacement。

### Haunted Cave typed sequence mapping

| Step | Quest ID | NPC | Map | Action | Menu | Gate | Mob objective | Completion condition | Reward branch |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 7138-7141 | | | `LEVEL_GATE` + `ITEM_GATE` + `CHARACTER_VARIABLE_GATE` + quest consistency | | Base `>=26`；Mark 6219 OR 22508；`para_suv01=12`；chain absent | | admission accepted from rAthena state | |
| 1 | 7138 | Instructor Boya#para01 | `moc_para01 (25,35)` | `GO_NPC`、`TALK_NPC`、`DIALOG_NEXT` x1 | `CONDITIONAL_MENU` index 2 | step 0 gates remain valid | | enters accepted training dialog branch | |
| 2 | 7138 | Boya | `moc_para01` | `DIALOG_NEXT` x7 | | `para_suv01=12` | | script closes；`para_suv01=13`、`7138=ACTIVE` | |
| 3 | 7138 | | | `ACCEPT_QUEST` / `WAIT_QUEST_STATE` | | `para_suv01=13` | | `7138=ACTIVE` | |
| 4 | 7138 -> 7139 | Eden Member Karl#para05 | `pay_arche (41,136)` | `GO_NPC`、`TALK_NPC`、`DIALOG_NEXT` x8 | 無 | `para_suv01=13`、`7138=ACTIVE` | | `7138=ABSENT`、`7139=ACTIVE`、`para_suv01=14` | |
| 5 | 7139 | | `pay_dun00` | `GO_MAP`、`KILL_MONSTER` | | `7139=ACTIVE`、`para_suv01=14` | Mob 1076 Skeleton x15 | `7139=HUNTING_COMPLETE` | |
| 6 | 7139 -> 7140 | Karl | `pay_arche (41,136)` | `RETURN_NPC`、`TALK_NPC`、`DIALOG_NEXT` x5 | 無 | `7139=HUNTING_COMPLETE`、`para_suv01=14` | | `7139=ABSENT`、`7140=ACTIVE`、`para_suv01=15` | |
| 7 | 7140 | | `pay_dun00` | `GO_MAP`、`KILL_MONSTER` | | `7140=ACTIVE`、`para_suv01=15` | Mob 1031 Poporing x10 | `7140=HUNTING_COMPLETE` | |
| 8 | 7140 -> 7141 | Karl | `pay_arche (41,136)` | `RETURN_NPC`、`TALK_NPC`、`DIALOG_NEXT` x3 | 無 | `7140=HUNTING_COMPLETE`、`para_suv01=15` | | `7140=ABSENT`、`7141=ACTIVE`、`para_suv01=16` | |
| 9 | 7141 | Boya | `moc_para01 (25,35)` | `RETURN_NPC`、`TALK_NPC`、`DIALOG_NEXT` x2、`COMPLETE_QUEST` | 無 | `7141=ACTIVE`、`para_suv01=16` | | `7141=COMPLETE`、`para_suv01=22` | |
| 10 | 7141 | Administrator Michael | `moc_para01 (112,96)` | `RETURN_NPC`、`TALK_NPC`、`DIALOG_NEXT` x1 | top menu index 1 | `7141=COMPLETE`、`para_suv01=22` | | enters supply branch | pending |
| 11 | 7141 | Michael | `moc_para01` | `DIALOG_NEXT` x5 | inventory menu index 2 | 同上，inventory space 由 native NPC 對話確認 | | enters job reward section | pending |
| 12A | 7141 | Michael | `moc_para01` | `JOB_BRANCH`；`DIALOG_NEXT` x3 | 二選一職系使用 `CONDITIONAL_MENU` index 1/2 | current Class、`7141=COMPLETE`、`para_suv01=22`、persisted choice | | unique branch and choice resolved | Swordman、Merchant、Acolyte |
| 12B | 7141 | Michael | `moc_para01` | `JOB_BRANCH`；`DIALOG_NEXT` x4 | 無 weapon menu | current Class、`7141=COMPLETE`、`para_suv01=22` | | unique fixed branch resolved | Thief、Archer、Mage、Gunslinger、Summoner |
| 12C | 7141 | Michael | `moc_para01` | fallback branch | 無 weapon menu | no explicit class case matched；`7141=COMPLETE`、`para_suv01=22` | | fallback resolved | item 13050 |
| 13 | 7141 | Michael | `moc_para01` | reward-producing `DIALOG_NEXT` x2，然後 `CONFIRM_REWARD` | 無 | persisted branch/choice unchanged | | `7141=COMPLETE`、`para_suv01=23`；fixed armor delta 與 exactly-one correct weapon delta 通過 | fixed 2457 + 15010 + resolved weapon |

Step 12A 與 12B 把 `S_Select` 在 weapon choice 或 fixed announcement 之前的對話列出；Step 13 包含 source 實際發獎前後的剩餘 `next`。Fallback 不進入 `S_Select`，使用專屬對話路徑。逐封包 timing、navigation `route[]`、mob leash 與 inventory-full 失敗時的實機行為為【資料不足，無法確認】。

### Executor gaps

| Capability / requirement | Status | Required generic extension |
| --- | --- | --- |
| `GO_NPC`、`TALK_NPC`、`DIALOG_NEXT`、`GO_MAP`、`KILL_MONSTER`、`RETURN_NPC` | SUPPORTED | 後續只需加入本 chain 的受控 route、NPC、map 與 mob data |
| `ACCEPT_QUEST`、`WAIT_QUEST_STATE`、`COMPLETE_QUEST` | SUPPORTED | 現有 native quest checkpoint 可表示 7138-7141 狀態 |
| Fixed `DIALOG_MENU_SELECT` | SUPPORTED | Boya、Michael top 與 inventory 的固定 index 已可執行 |
| `LEVEL_GATE` | NEEDS_EXTENSION | inclusive Base/Job min/max schema、map-session 讀值、拒絕 reason |
| `ITEM_GATE` | NEEDS_EXTENSION | item quantity predicate、`ANY` OR group、inventory authority |
| `CHARACTER_VARIABLE_GATE` | NEEDS_EXTENSION | variable scope、equals/range、name allowlist、server-side read-only resolver |
| `JOB_BRANCH` | NEEDS_EXTENSION | mutually exclusive data cases、fallback、branch persistence、restore revalidation |
| Quest-state predicate inside branch/menu | NEEDS_EXTENSION | 複用現有 quest-state parser，擴充為 condition atom |
| `CONDITIONAL_MENU` | NEEDS_EXTENSION | condition cases、persisted user choice、single-match validation、resolved index |
| Fixed reward all-of confirmation | SUPPORTED | 現有 inventory baseline delta 可核對 2457 與 15010 |
| Dynamic one-of reward confirmation | NEEDS_EXTENSION | branch-bound candidate、exactly-one cardinality、unexpected candidate delta rejection |
| Equipment replacement source mapping | SUPPORTED | `GRANT_ONLY`，舊裝無條件、無消耗、無刪除、無自動穿裝 |
| Typed equipment policy metadata | NEEDS_EXTENSION | 加入可重用 `mode`、required/consumed items、remove/auto-equip 欄位；Haunted Cave 不觸發 replacement action |
| `COLLECT_ITEM` | SUPPORTED | primitive 已存在；本 chain 無 collect objective，不使用 |
| Item turn-in | NEEDS_EXTENSION | 通用 Executor 尚無明確交付或消耗 step；Haunted Cave 無 turn-in，不列入本 chain 最小必備項 |
| Source certainty for listed capabilities | SUPPORTED | 上述 gate、branch、menu、reward 與 grant-only 皆有 active source；本章無 `SOURCE_UNCLEAR` 項目 |

#### Minimal extension list

1. 建立通用 condition AST 與 rAthena authority reader，覆蓋 level、item、character variable、job/class 與 quest state。
2. 將 `LEVEL_GATE`、`ITEM_GATE`、`CHARACTER_VARIABLE_GATE` 加入 typed schema、payload parser、server-side allowlist 與穩定拒絕 reason。
3. 加入 `JOB_BRANCH` 的 exactly-one resolver、fallback、resolved branch/choice/version 持久化與 restore revalidation。
4. 將固定 menu step 泛化為 `CONDITIONAL_MENU`，以同一 condition AST 解析合法 index，對二選一分支使用已持久化 user choice。
5. 擴充 `CONFIRM_REWARD` 為 fixed all-of 加 branch-bound one-of，保存全 candidate baseline 並阻止非預期 candidate delta。
6. 加入 typed `equipmentReplacementPolicy`；Haunted Cave 定義 `GRANT_ONLY`，Executor 不進行舊裝刪除、替換或自動穿裝。

### Recommended implementation order for this design

1. Condition AST 與三種 admission gate。
2. Job branch、choice input 與 restart-stable resolution。
3. Conditional menu 與對話後 native checkpoint。
4. Dynamic reward baseline、exactly-one 及 unexpected reward rejection。
5. `GRANT_ONLY` equipment policy metadata。
6. 以 Haunted Cave sequence data 加入受控 allowlist 與後續隔離驗證。本設計回合不執行該驗證。

### Integration design source evidence

| Evidence | Path and lines |
| --- | --- |
| Boya Mark gate、Lv.26 gate、menu 與 completion | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:25-27`、`:177-228` |
| Active project Lv.26 無上限 patch | `ops/ro-stack/patches/eden-equipment-no-upper-level.patch:12-22` |
| Haunted Cave start and level branch | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:459-530` |
| Karl Quest ID 及 variable progression | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:1030-1165` |
| Michael menus、Class predicates、fallback 與 direct grants | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:1772-1902` |
| Michael `S_Select`、choice index、reward 與 `para_suv02` | `../.tmp-rathena-full/npc/re/quests/eden/eden_quests.txt:2076-2155` |
| Eden Mark OR condition | `../.tmp-rathena-full/npc/re/quests/eden/eden_common.txt:436-438` |
| Quest titles and kill objectives | `../.tmp-rathena-full/db/re/quest_db.yml:3621-3634` |
| twRO item names | `../.tmp-openkore-full/tables/twRO/items.txt:524`、`:886`、`:917`、`:960`、`:1464`、`:3604`、`:5960`、`:5999`、`:6186`、`:6760`、`:6946`、`:8802` |
| Existing Dashboard typed schema | `ops/ro-stack/dashboard.mjs:449-588` |
| Existing C++ step model and parser | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:80-139`、`:887-1069` |
| Existing reward baseline and all-of matcher | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:1149-1214` |
| Existing authoritative sequence execution | `../.tmp-persistent-agent-pr1/src/map/persistent_agent.cpp:3450-3669` |
| Character registry read API | `../.tmp-rathena-full/src/map/pc.hpp:1564-1578`、`../.tmp-rathena-full/src/map/pc.cpp:11659-11680` |

本章未修改 Quest Executor、rAthena script、quest DB、runtime 設定或 PR13 檔案，也未執行 compile、runtime、server 啟動或角色任務。

## Generic Executor Extension Runtime Evidence

### Scope and isolation

- 驗證日期：2026-09-13。
- 隔離 checkout：`../.tmp-haunted-condition-poc`。
- 隔離 branch：`poc/haunted-condition-branch`。
- 正式 7138 至 7141 未執行；測試 NPC、角色、資料庫與 checkpoint quest 均為隔離 fixture。
- A 工作線的 Persistent Agent、Dashboard、SQL migration、stack config、patch 與 roadmap 未由本輪修改。

### Implemented typed model

| Capability | Result | Runtime or implementation evidence |
| --- | --- | --- |
| Condition AST `AND`、`OR`、`NOT` | PASS | `ITEM_GATE` 執行 `OR`；fallback menu 執行 `NOT(OR(...))`；`AndRange` case 執行 `AND` |
| `LEVEL` atom | PASS | 直接讀 `map_session_data.status.base_level/job_level`，支援 inclusive min/max |
| `ITEM` atom | PASS | 直接加總原生 inventory item amount；item ID 另受 condition allowlist 約束 |
| `CHAR_VAR` atom | PASS | 只接受 allowlist 中未加 scope prefix 的永久角色數值變數；從 `sd->regs.vars` 驗證 key 存在並讀值 |
| `JOB` atom | PASS | 直接讀 `status.class_`；payload class ID 必須存在於 `job_db` |
| `QUEST` atom | PASS | 直接呼叫 `quest_check`；`QuestMenu` runtime 以 `QUEST 999901=COMPLETE` 加 `JOB class 1` 選出 native menu index 1；支援 `ABSENT`、`ACTIVE`、`COMPLETE`、`HUNTING_COMPLETE` |
| AST safety bounds | PASS | 最大深度 8、最大 node 128、logical node children 1 至 64；item、variable、job、quest reference 均受 server allowlist 或 DB 驗證 |
| `LEVEL_GATE` | PASS | gate step 僅允許 logical nodes 加 `LEVEL` leaves |
| `ITEM_GATE` | PASS | gate step 僅允許 logical nodes 加 `ITEM` leaves |
| `CHARACTER_VARIABLE_GATE` | PASS | gate step 僅允許 logical nodes 加 `CHAR_VAR` leaves |
| `JOB_BRANCH` | PASS | branch data 含 condition、branch ID 與單一 fallback；解析結果與 class ID 寫入 `_resolvedBranches` |
| `CONDITIONAL_MENU` | PASS | condition to index 由 sequence data 提供；送出前核對 exactly one、native script state、NPC identity 與 `sd->npc_menu` option count |
| Branch-bound reward | PASS | admission 時快照 fixed items 與全部 candidate universe；完成時只接受 persisted branch 對應武器，拒絕其他 candidate delta |
| `equipmentPolicy: GRANT_ONLY` | PASS | parser 僅接受該 metadata；Executor 沒有 grant、consume、remove 或 auto-equip 動作 |

`CHAR_VAR` 的 missing 與 value `0` 分開處理。若 registry key 不存在，condition 回傳 false。`@`、`#`、`$`、`.`、`'` prefix 與 string variable suffix `$` 均在 payload admission 被拒絕。

### Gate runtime matrix

| Case | Authoritative fixture state | Result |
| --- | --- | --- |
| Base Lv. 25，min 26 | native Base Lv. 25 | `LEVEL_GATE_REJECTED` |
| Base Lv. 26，min 26 | native Base Lv. 26 | PASS |
| Base Lv. 27，min 26 | native Base Lv. 27 | PASS |
| Base Lv. 41，max 40 | native Base Lv. 41 | `LEVEL_GATE_REJECTED` |
| Mark 6219 x1 | native inventory x1 | PASS；完成後仍為 x1 |
| Mark 22508 x1 | native inventory x1 | PASS；完成後仍為 x1 |
| Mark 均不存在 | native inventory 無 6219/22508 | `ITEM_GATE_REJECTED` |
| 6219 x1，condition quantity x2 | native inventory x1 | `ITEM_GATE_REJECTED` |
| `para_suv01=22`，equals 22 | permanent char registry | PASS |
| `para_suv01=22`，min 22/max 22 | permanent char registry | PASS |
| `para_suv01=21`，equals 22 | permanent char registry | `CHARACTER_VARIABLE_GATE_REJECTED` |
| `para_suv01` missing | registry key 不存在 | `CHARACTER_VARIABLE_GATE_REJECTED` |

### Job branch and reward runtime matrix

每列都經過真實 `select` 對話、原生 `getitem` 與 admission baseline 後的 inventory delta confirmation。Fixed reward 均為 2457 x1 與 15010 x1。

| Fixture class | Persisted branch | Expected weapon | Result |
| --- | --- | ---: | --- |
| Swordman, class 1 | `swordman` | 1192 | PASS |
| Thief, class 6 | `thief` | 13050 | PASS |
| Merchant, class 5 | `merchant` | 13423 | PASS |
| Archer, class 3 | `archer` | 1747 | PASS |
| Acolyte, class 4 | `acolyte` | 16004 | PASS |
| Mage, class 2 | `mage` | 1650 | PASS |
| Gunslinger, class 24 | `gunslinger` | 13112 | PASS |
| Summoner, class 4218 | `summoner` | 1699 | PASS |
| Fallback, class 0 | `fallback` | 13050 | PASS |

此 fixture 對 Swordman、Merchant、Acolyte 各選一個合法武器，用來驗證 job branch 與 branch-bound reward。正式 Haunted Cave 的玩家二選一仍需要 persisted reward choice condition；本輪未加入該 input type。

### Conditional menu negative matrix

| Case | Native menu | Result |
| --- | --- | --- |
| 0 matching case | 9 options | `CONDITIONAL_MENU_NO_MATCH` |
| 2 matching cases | 9 options | `CONDITIONAL_MENU_MULTIPLE_MATCHES` |
| selected index 10 | 9 options | `CONDITIONAL_MENU_INVALID_MENU` |
| 9 job/fallback positive cases | 9 options | exactly one selection，各自 PASS |

### Dynamic reward negative matrix

| Case | Actual native reward | Expected | Result |
| --- | --- | --- | --- |
| Wrong branch weapon | Swordman fixture 增加 1699 | 1192 | `REWARD_BRANCH_MISMATCH` |
| Missing branch weapon | fixed 2457/15010 已增加，weapon 未增加 | 13050 | `REWARD_MISSING` |
| Correct branch weapon | fixed 2457/15010 加 persisted branch weapon | branch matrix | PASS |

所有候選武器都在 start command admission 時建立 before snapshot。候選集合內任一非 selected item 出現正 delta 都會得到 `REWARD_BRANCH_MISMATCH`。

### Restart checkpoints

隔離 `HC Restart` 使用 Mage class 2，persisted result 全程維持 `weapon=mage,classId=2`。四個 synthetic quest 999901 至 999904 只用於讓 runtime 停留在可重現 checkpoint，未取代 branch、menu 或 reward 的原生執行。

| Restart boundary | Persisted phase before shutdown | Restore evidence | Outcome |
| --- | --- | --- | --- |
| LEVEL/ITEM/VAR gates 後 | `STEP_003`, revision 56 | restore fast-forward 至 branch，revision 61 | branch 仍為 `mage/class 2` |
| JOB_BRANCH 後 | `STEP_005`, revision 62 | restore fast-forward 至 `TALK_NPC`，revision 67 | branch 未切換 |
| CONDITIONAL_MENU 前 | `STEP_008`, revision 69 | restore `dialog_replay=yes`，從最近 `TALK_NPC` 重建原生 script VM | menu index 6，selection count 1 |
| reward confirmation 前 | `STEP_010`, revision 78；shutdown 後 2457、15010、1650 各 x1 | restore 依權威 inventory 快轉至 step 12，revision 83 | complete revision 84；三件 reward 仍各 x1 |

Dialog replay 是通用恢復規則。若 saved step 需要已消失的 native dialog context，Executor 回放同一 sequence 最近一次 `TALK_NPC` 段。若 `CONFIRM_REWARD` 已由權威 inventory 證明完成，直接向前恢復；若完全無 reward delta，才允許回放；若存在 partial delta，保留 confirmation 路徑並拒絕重送領獎選單。

### Build and stability evidence

- `MSBuild rAthena.sln /m /t:Build /p:Configuration=Release /p:Platform=x64`：PASS，0 errors，2 個既有 third-party `fast_float_all.h` codepage warnings。
- 隔離 login、char、map 使用 6905、6127、5127；正式 A runtime 與 port 未操作。
- 所有受測 task 最終狀態與預期一致，未觀察 map-server crash。
- 完成任務後持續觀察隔離 map-server 319 秒：Working Set 462,311,424 bytes、Private Memory 480,899,072 bytes、handles 136；相較 75 秒前的 462,229,504、480,903,168、137，未觀察持續成長趨勢。
- 每次 graceful shutdown 均輸出 `Memory manager: No memory leaks found.`。
- `git diff --check`：PASS；僅顯示 checkout 既有 LF/CRLF conversion warning。

### Readiness and merge boundary

本 PoC 已具備本輪指定的 authoritative gates、restart-stable job branch、conditional menu、branch-bound dynamic reward 與 `GRANT_ONLY` metadata。正式 7138 至 7141 runtime 仍需在 A 完成後處理以下項目：

1. 將隔離 C++、project wiring 與 allowlist environment keys 對 A 最新 Persistent Agent 做人工重放與衝突整合。
2. 在 Dashboard typed schema 加入 condition AST、gates、branch、conditional menu、branch reward 與 equipment policy validation。
3. 新增 persisted reward choice condition，覆蓋 Swordman、Merchant、Acolyte 的 source 二選一。
4. 建立正式 7138 至 7141 sequence data、route、NPC、quest、mob、reward allowlist；先做隔離 rollout，完成後才進 production gate。
5. 重新執行 A 的 Course A regression、limited rollout policy 與 restart regression。

因此，通用前置 executor PoC 為 PASS；正式 Haunted Cave 7138 至 7141 端到端 runtime readiness 為 `NEEDS_INTEGRATION`。

### PoC evidence paths

| Evidence | Isolated path |
| --- | --- |
| Condition AST | `../.tmp-haunted-condition-poc/src/map/persistent_agent_quest_condition.hpp` |
| Executor implementation | `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp` |
| Native dialog/reward fixture | `../.tmp-haunted-condition-poc/npc/custom/persistent_agent_condition_poc_test.txt` |
| Character/database fixture | `../.tmp-haunted-condition-poc/sql-files/tools/haunted_condition_poc_fixture.sql` |
| Reproducible command variants | `../.tmp-haunted-condition-poc/tools/haunted-condition-poc-command.ps1` |
| Synthetic restart checkpoint definitions | `../.tmp-haunted-condition-poc/db/import/quest_db.yml` |
| Earlier redirected server logs | `../.tmp-haunted-condition-poc/runtime-evidence/haunted-condition-poc/` |

## Haunted Cave Production Integration Manifest

### Integration boundary

- Production target: Haunted Cave `7138 -> 7139 -> 7140 -> 7141` as data-driven `AUTO_QUEST` sequence.
- Donor checkout: `../.tmp-haunted-condition-poc`, branch `poc/haunted-condition-branch`, base rAthena SHA `e985006171d2eb320ee512a653f4c83aea3d81b6`.
- A baseline: PR14 Active AUTO_QUEST Char-server Restart Recovery must finish first. Its final merged SHA is currently `【資料不足，無法確認】`.
- Transfer policy: create a clean integration worktree from the post-PR14 mainline and manually replay only the `Production required` entries below. Do not merge or cherry-pick the PoC branch as a unit.
- Current comparison: A and B copies of `persistent_agent.hpp`, `persistent_agent_state.cpp/.hpp`, `chrif.cpp/.hpp`, `map.cpp`, and the four Visual Studio project files are byte-identical. `persistent_agent.cpp` differs by 499 insertions and 13 deletions. This establishes the present overlap boundary; repeat the comparison after A completes.
- Runtime activation remains disabled until every test gate in this manifest passes.

### Haunted Cave Production Mapping Table

The production contract keeps source authority in rAthena and persists only deterministic executor decisions inside the existing versioned `target_rules` document. No row below authorizes a production edit during this preparation task.

| PoC node or capability | Production target | Persisted field | Source of truth | Migration | Restart behavior | Replay behavior | Rollback behavior |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AND` | New generic condition header plus the production sequence validator | Canonical condition tree in `target_rules`; no result cache | Child authority sources | No SQL migration | Validate the complete tree again; evaluate children in stored order | Pure evaluation; no mutation | Old binary must not resume active payloads using an unsupported schema version |
| `OR` | Same condition header and validator | Canonical condition tree | Child authority sources; Haunted Mark gate reads inventory | No SQL migration | Re-evaluate against current authoritative values | First matching child may short-circuit only after full-tree validation | Disable Haunted admission and release active tasks before binary rollback |
| `NOT` | Same condition header and validator | Canonical single child | Child authority source | No SQL migration | Re-evaluate the child | Negate only `MATCH` or `NO_MATCH`; authority `ERROR` remains an error | Same payload-version rollback guard |
| `LEVEL` | Generic `LEVEL_GATE` evaluator | Gate declaration only | Live `status.base_level` and `status.job_level` | No SQL migration | Re-evaluate only when the current checkpoint still requires the level gate | Read-only and idempotent | Remove Haunted allowlist; native level state is untouched |
| `ITEM` | Generic `ITEM_GATE` evaluator | Gate declaration only | Live server inventory for item and amount | No SQL migration | Mark gate is rechecked when admission or its current checkpoint is retried | Read-only and idempotent; the gate never consumes an item | Native inventory is untouched |
| `CHAR_VAR` | Generic `CHARACTER_VARIABLE_GATE` evaluator | Gate declaration and current sequence checkpoint | Permanent numeric character registry | No SQL migration | Validate the expected value for the current checkpoint; do not replay the initial `para_suv01=12` test after native progression | Read-only; checkpoint advancement requires native state evidence | Native variables are untouched |
| `JOB` | Generic condition evaluator and `JOB_BRANCH` resolver | `_resolvedBranches[branchKey]` with `branchId` and admitted `classId` | Live authoritative class/job plus active `job_db` | No SQL migration | Revalidate stored branch against the current authoritative class before any branch-dependent action | Same class and payload resolve the same branch; mismatch fails closed | Release the task; class and inventory are untouched |
| `QUEST` | Generic condition evaluator and quest-state checkpoints | Quest condition in sequence plus step index/checkpoint in existing payload | rAthena quest log and objective state | No SQL migration | Fast-forward only from authoritative `ABSENT`, `ACTIVE`, `HUNTING_COMPLETE` or `COMPLETE` evidence | Completed native state prevents repeated dialog/reward actions | Native quest state is preserved |
| `CHOICE`, absent from PoC AST | Add a production-only persisted choice predicate and admission schema | `_resolvedChoices[choiceKey]` | Validated user selection intersected with authoritative job branch and active-source legal values | No SQL migration; use `target_rules` | Restore exactly the stored immutable choice and revalidate its branch and declaration hash | Same command and choice are idempotent; changed choice or stale revision rejects | Active new-schema tasks must be released before reverting the reader |
| `JOB_BRANCH` | Generic data-driven branch step in `persistent_agent.cpp` | `_resolvedBranches` | Authoritative job/class and sequence conditions | No SQL migration | Restore and revalidate before branch-dependent menu/reward work | Resolution is deterministic and never embeds Haunted item IDs in core | Disable Haunted and preserve native results already granted |
| `CONDITIONAL_MENU` | Generic menu selector | No new independent field; consumes `_resolvedBranches` and `_resolvedChoices` | Current native NPC menu plus job, quest, character variable and stored choice | No SQL migration | Resume from the nearest safe `TALK_NPC`; re-read current menu before selecting | Never resend an index after authoritative post-menu state proves advancement | Stop admission; never reverse native dialog effects |
| Dynamic reward confirmation | Choice-aware `CONFIRM_REWARD` | Inventory baseline, resolved branch and resolved choice in existing sequence payload | Authoritative inventory deltas and native quest/variable completion state | No SQL migration | After restart, compare baseline and current inventory before any reward-producing dialog | Require fixed all-of rewards and exactly the selected one-of weapon; reject wrong, missing, multiple or partial candidate deltas | Granted native items remain; rollback only executor code and admission |
| `GRANT_ONLY` metadata | Typed equipment policy object | Policy declaration in normalized `target_rules` | Active Renewal script behavior | No SQL migration | Restore the same immutable policy | Metadata performs no grant, delete, replacement or equip action | No item reversal is authorized |

Persistence boundary evidence: the PoC normalizes `_resolvedBranches` before `persistent_agent_state_start_quest`, and that state transition stores the full document in `target_rules` through the existing revision/CAS path. Production `_resolvedChoices` must join that same transaction. A separate SQL column or migration is outside this design.

### Formal Condition AST Specification

#### Envelope and deterministic semantics

1. Each node is a JSON object with exactly one required string `type` plus the properties allowed for that type. Unknown and duplicate semantic properties are rejected during normalization.
2. Parse and validate the entire tree before any evaluation. A short-circuited child cannot hide an invalid node.
3. Maximum root-inclusive nesting depth is 8, maximum total nodes is 128, and maximum direct children for `AND` or `OR` is 64. Exceeding any limit rejects the command before state mutation.
4. Object property order has no meaning. `conditions[]` order is preserved. Evaluation is left to right in serialized array order after successful full-tree validation.
5. Evaluation returns `MATCH`, `NO_MATCH` or `ERROR`. A missing authoritative value is `NO_MATCH` only where the leaf contract defines absence. Authority lookup failure, invalid scope, unavailable registry or inconsistent data is `ERROR` and fails closed.
6. Evaluation is pure. It cannot change quest state, inventory, variables, class, menu state, equipment or ownership.
7. Unknown `type` or operator returns the stable validation error `CONDITION_TYPE_INVALID`. Any malformed known node returns a stable type-specific validation error. Admission rejects before task creation; restore quarantines/releases according to the post-PR14 failure contract and sends no NPC input.

#### Node grammar

| Type | Required properties | Optional properties | Validation and evaluation |
| --- | --- | --- | --- |
| `AND` | `conditions` | None | Array length 1 to 64. `MATCH` only when every child matches. Stop at the first `NO_MATCH` or `ERROR` after full validation. |
| `OR` | `conditions` | None | Array length 1 to 64. Evaluate left to right; return `ERROR` immediately on authority failure, `MATCH` on the first matching child, and `NO_MATCH` only when every child is `NO_MATCH`. |
| `NOT` | `condition` | None | Exactly one child. `MATCH` and `NO_MATCH` invert; `ERROR` is propagated. |
| `LEVEL` | At least one bound | `baseMin`, `baseMax`, `jobMin`, `jobMax` | Inclusive unsigned 16-bit bounds. Each min is at most its corresponding max. Compare with live authoritative Base and Job levels. |
| `ITEM` | `itemId`, `quantity`, `possession` | None | Positive allowlisted item ID; quantity 1 through the production inventory amount limit; boolean possession. `possession:true` requires at least the amount. `possession:false` requires less than the amount. |
| `CHAR_VAR` | `variable`; exactly one comparison form | `equals`, or `min` and/or `max` | Name length 1 to 64. Only allowlisted permanent numeric character variables are valid. Prefixes `@`, `#`, `$`, `.`, `'` and string suffix `$` reject. Missing variable is distinct from stored zero and evaluates `NO_MATCH`. |
| `JOB` | `classIds` | None | Array length 1 to 64, unique unsigned 16-bit IDs, all present in active `job_db`. Match the live authoritative class ID. |
| `QUEST` | `questId`, `state` | None | Positive allowlisted ID. State is one of `ABSENT`, `ACTIVE`, `HUNTING_COMPLETE`, `COMPLETE`; compare with rAthena quest authority. |
| `CHOICE` | `choiceKey`, `value` | None | Production extension required by reward menus. Match only an immutable value already stored in `_resolvedChoices`, with the same declaration hash and legal resolved job branch. It cannot read an unpersisted Dashboard value. |

The external condition operators are `AND`, `OR`, `NOT`, `LEVEL`, `ITEM`, `CHAR_VAR`, `JOB`, `QUEST` and `CHOICE`. Haunted Cave requires `CHOICE` for native two-option weapon menus even though it is absent from the isolated PoC header. Core evaluation remains generic and receives all class, quest, item and reward values from validated data.

### Persisted Weapon Choice Specification

#### Admission schema

```json
{
  "choiceInputs": [
    {
      "choiceKey": "weapon",
      "allowedValues": ["source-defined-symbolic-values"],
      "availableWhen": { "type": "JOB", "classIds": [1] },
      "immutableAfterAdmission": true
    }
  ],
  "choices": {
    "weapon": "source-defined-symbolic-value"
  }
}
```

Production sequence data maps symbolic values to menu cases and reward item IDs. Core code validates declarations and never contains Haunted class IDs, menu indices or weapon IDs.

#### Persisted field

```json
{
  "_resolvedChoices": {
    "weapon": {
      "value": "source-defined-symbolic-value",
      "schemaVersion": 1,
      "branchKey": "weapon_job",
      "branchId": "source-defined-branch",
      "classId": 1,
      "choiceSetHash": "sha256-of-canonical-sequence-choice-declaration",
      "selectedFromRevision": 42
    }
  }
}
```

| Requirement | Frozen production rule |
| --- | --- |
| Field name | Top-level internal object `_resolvedChoices`; Haunted key `weapon`. Reserved underscore fields cannot be supplied directly by an untrusted client. |
| Write timing | Resolve authoritative job branch, validate the requested value and canonical sequence declaration, then place `_resolvedChoices` in normalized `target_rules` before task start. Persist it in the same `persistent_agent_state_start_quest` SQL transaction and CAS as task admission. |
| Revision relationship | `selectedFromRevision` equals the accepted command's expected revision. The successful start transition produces state revision `selectedFromRevision + 1`. Later checkpoints may raise the state revision; restore requires it to remain at least that value. |
| Restart recovery | Parse the stored field, verify schema version, declaration hash, branch ID and current authoritative class. Restore the exact value. A mismatch or unavailable authority fails closed before NPC input. |
| Replay idempotency | Retrying the same command ID with the same canonical payload returns the existing accepted result. A different value, changed payload hash, stale revision or second active start is rejected. |
| Invalid choice | Reject missing, unknown, unavailable, branch-incompatible, duplicated or ambiguous values before state mutation with stable `QUEST_SEQUENCE_CHOICE_INVALID`. Invalid stored data on restore enters the post-PR14 controlled failure/release path and never opens a menu. |
| Reselection | Once admission succeeds, reselection is forbidden for the active task. After controlled cancellation, a new admission may select again only when authoritative quest/reward state remains eligible and the current sequence contract allows it. |
| Crash before reward | Resume the same persisted choice, revalidate it, reconstruct authoritative inventory baseline/checkpoints and return to the nearest safe `TALK_NPC`. |
| Crash after native grant and before confirmation CAS | Detect fixed reward deltas plus exactly the selected weapon delta, fast-forward reward confirmation and never replay the reward-producing menu. Partial, wrong or multiple weapon deltas fail closed for incident review. |
| Crash after confirmation CAS | Restore the advanced or completed checkpoint; no reward dialog is replayed. |
| `GRANT_ONLY` | Choice data selects and confirms native script output only. Executor metadata cannot grant, delete, replace or auto-equip equipment. Existing Eden equipment remains authoritative inventory state. |

### Production Identifier Reservation

| Identifier | Reserved value | Rule |
| --- | --- | --- |
| `taskId` | `7113002` | Eden production namespace `7113NNN`; `7113001` is Course A, `7113002` is Haunted Cave, and `7113003` onward remain unallocated for later audited tiers. Retired IDs are never reused. |
| `sequenceId` | `eden_haunted_cave_v1` | `eden_<active-source-stage-slug>_v<contract-major>`. Contract-breaking data changes allocate a new major suffix. |
| Rollout `course_key` | `eden_haunted_cave_v1` | Equal to the validated sequence ID so allowlist admission cannot drift from loaded sequence data. |

Repository search found no existing `7113002` or `eden_haunted_cave_v1` reference at freeze time. These values are reserved by this document only and are not yet present in production sequence data, Dashboard, server allowlists or rollout rows. Fixture IDs `999901` to `999904` and all PoC names are permanently excluded from the `7113NNN` namespace and production allowlists.

### Production Route Checklist

| Route segment or guard | Source identity | Production requirement | Freeze status |
| --- | --- | --- | --- |
| Boya admission | `Instructor Boya#para01`, `moc_para01,25,35` | Reach Boya, prove Base Lv, Mark and `para_suv01=12`, and follow the source menu/dialog into Quest 7138 | Source identity confirmed; exact route array and leash are `【資料不足，無法確認】` |
| Karl handoff | `Eden Member Karl#para05`, `pay_arche,41,136` | Route from Boya to Karl and verify native handoff `7138 -> 7139`, `para_suv01 13 -> 14` | Source identity confirmed; exact transit route is `【資料不足，無法確認】` |
| Skeleton objective | `pay_dun00`, Skeleton `1076 x15` | Route to the legal monster map, remain within approved combat area, then return to Karl | Objective confirmed; exact entry, combat polygon and return array are `【資料不足，無法確認】` |
| Poporing objective | `pay_dun00`, Poporing `1031 x10` | After Karl starts 7140, return to the legal map and return to Karl on hunting completion | Objective confirmed; exact arrays and leash are `【資料不足，無法確認】` |
| Boya completion | `Instructor Boya#para01`, `moc_para01,25,35` | Route Karl to Boya after 7141 and verify native progression through `para_suv01=22` | Source identity confirmed; exact return route is `【資料不足，無法確認】` |
| Michael reward | `Administrator Michael`, `moc_para01,112,96` | Route Boya to Michael, select the job/choice-legal native menus, confirm `para_suv01=23` and rewards | Source identity confirmed; exact approach/leash is `【資料不足，無法確認】` |
| Hooksha exclusion guard | `Eden Member Hooksha#para05`, `in_orcs01,38,175` | Assert that Haunted data contains no Hooksha or `in_orcs01` step. Active source assigns this NPC/map to the later Orc Village chain beginning at Quest 7147 | Confirmed out of scope for 7138 to 7141 |
| Required maps | `moc_para01`, `pay_arche`, `pay_dun00` | Every route map and transit map must be server-allowlisted and source-equivalent | Core maps confirmed; transit maps are `【資料不足，無法確認】` |
| Return routes | `pay_dun00 -> Karl` twice, `Karl -> Boya`, `Boya -> Michael` | Each return has arrival, NPC identity, retry budget, timeout and ownership checks | Logical destinations confirmed; route payloads are `【資料不足，無法確認】` |
| Restart checkpoints | Admission, each route boundary, each safe `TALK_NPC`, both kill completions, Boya completion, choice resolution and reward boundary | Persist checkpoint and revision; restore authoritative quest, variable, inventory and branch/choice state before continuing | Contract defined; post-PR14 route API verification remains required |
| Unreachable or missing NPC | Every expected route and NPC | Bounded retry, stable error, no blind menu input, controlled ownership release, no stale callback mutation | Required failure contract; exact post-PR14 error codes are `【資料不足，無法確認】` |

The route checklist is structurally complete. Production route arrays, transit maps, leash coordinates, retry values and final post-PR14 callback/error contracts remain an explicit integration blocker until captured against the final route executor API.

### Integration Execution Checklist

Execute only after every Production integration start condition is `MET`:

1. Create a clean worktree from the recorded post-PR14 mainline.
2. Verify the exact PR14 final SHA, clean status and accepted regression evidence.
3. Copy and manually review the bounded AST into the new production header.
4. Add persisted choice validation, normalization and same-CAS storage.
5. Replay only the generic gate, branch, conditional-menu and reward-confirmation executor extensions onto PR14 source.
6. Add the new header to all required build-project inventories.
7. Extend Dashboard typed schema, strict normalization and sequence loading.
8. Generalize the rollout gate while preserving Course A and PR14 telemetry.
9. Add Haunted sequence data using reserved `7113002` and `eden_haunted_cave_v1`.
10. Add disabled-by-default config plus exact server-side quest, condition, item, variable, class, map, NPC, mob, reward, task and sequence allowlists.
11. Regenerate `persistent-agent.patch` from the reviewed changed-file allowlist.
12. Compile the post-PR14 production integration checkout.
13. Run AST, schema, mapping, fixture-exclusion, Course A and PR14 static tests.
14. Run isolated authoritative gate, branch, menu and reward tests.
15. Run the native Haunted Cave 7138 to 7141 end-to-end test.
16. Run map-server and char-server restart matrix at all declared checkpoints.
17. Run ownership claim/release, stale callback, duplicate controller, replay and reward-duplicate regressions.
18. Review evidence and make the limited-rollout decision; keep Haunted disabled until approval.

The isolated helper `../.tmp-haunted-condition-poc/tools/haunted-post-pr14-preflight.ps1` performs step 2 read-only checks for exact HEAD, clean status, frozen donor hashes, PR14 shared-file changes and fixture markers. It does not create a worktree or copy code and remains outside production commits.

### Do Not Merge

The following material is evidence or test infrastructure only and is prohibited from every production commit, patch, package, allowlist and runtime configuration:

| Prohibited material | Identifiers or isolated paths |
| --- | --- |
| Synthetic quests and checkpoints | Quest `999901`, `999902`, `999903`, `999904`; `../.tmp-haunted-condition-poc/db/import/quest_db.yml` |
| Synthetic NPC and import | `PAHC_PoC`; `../.tmp-haunted-condition-poc/npc/custom/persistent_agent_condition_poc_test.txt`; its `npc/scripts_custom.conf` import |
| SQL fixture | `../.tmp-haunted-condition-poc/sql-files/tools/haunted_condition_poc_fixture.sql` and every seeded account, character, item, registry, state or allowlist row |
| Test accounts and characters | Accounts `3001101` to `3001121`, users `hc_sword` to `hc_restart`, characters `1601101` to `1601121`, names `HC Swordman` to `HC Restart`, and fixture credentials |
| Isolated runtime configuration | `../.tmp-haunted-condition-poc/conf/import/`, database identities and ports `6905`, `6127`, `5127` |
| PoC command and test helper | `../.tmp-haunted-condition-poc/tools/haunted-condition-poc-command.ps1`, direct command-row inserts, payload mutations and synthetic checkpoint orchestration |
| B preflight helper | `../.tmp-haunted-condition-poc/tools/haunted-post-pr14-preflight.ps1`; keep it in the isolated donor only and do not package it with production runtime |
| Runtime evidence | `../.tmp-haunted-condition-poc/runtime-evidence/haunted-condition-poc/`, all logs and `RESULTS.md` |
| Reward shortcuts | `poc_reward_mode`, preselected single-weapon fixtures, synthetic grants, wrong/missing reward modes and fixture-only menu cases |
| Whole donor branch or files | No wholesale merge, cherry-pick, donor `persistent_agent.cpp`, fixture patch, runtime database or generated evidence bundle |

### File manifest

#### A. Production required

| Purpose | Transfer source | Production target | Transfer method | Depends on final PR14 SHA | Regenerate `persistent-agent.patch` |
| --- | --- | --- | --- | --- | --- |
| Provide the bounded generic Condition AST and authoritative evaluator. | `../.tmp-haunted-condition-poc/src/map/persistent_agent_quest_condition.hpp`, plus the manifest's missing persisted `CHOICE` contract. | rAthena `src/map/persistent_agent_quest_condition.hpp` as a new file. | `MANUAL_REWRITE`; copy the proven AST structure, then add and review `CHOICE`. Direct cherry-pick is prohibited because the donor file does not contain `CHOICE`. | YES; add only in a clean worktree created from the recorded PR14 SHA. | YES; the new rAthena header must appear in the regenerated patch. |
| Execute gates, branch resolution, choice restore, conditional menus and branch-bound reward confirmation without weakening PR14 lifecycle behavior. | Reviewed hunks from `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp`. | rAthena `src/map/persistent_agent.cpp`. | `MANUAL_REWRITE`; replay capability-level hunks onto A's final file. Whole-file replacement and direct cherry-pick are prohibited. | YES; this is the primary shared-core dependency. | YES. |
| Keep the normal map-server Visual Studio project header inventory complete. | Existing persistent-agent header entries in A plus the new production condition header. | rAthena `src/map/map-server.vcxproj`. | `MANUAL_EDIT`; add one `ClInclude` entry after rechecking A's final project file. | YES; current A/B files match, and the post-PR14 file remains authoritative. | YES. |
| Keep the normal map-server Visual Studio filter inventory complete. | Existing persistent-agent filter entries in A plus the new production condition header. | rAthena `src/map/map-server.vcxproj.filters`. | `MANUAL_EDIT`; add the matching header filter entry. | YES. | YES. |
| Keep the generator Visual Studio project header inventory complete. | Existing persistent-agent header entries in A plus the new production condition header. | rAthena `src/map/map-server-generator.vcxproj`. | `MANUAL_EDIT`; add one `ClInclude` entry. | YES. | YES. |
| Keep the generator Visual Studio filter inventory complete. | Existing persistent-agent filter entries in A plus the new production condition header. | rAthena `src/map/map-server-generator.vcxproj.filters`. | `MANUAL_EDIT`; add the matching header filter entry. The PoC build did not contain these four condition-header listings. | YES. | YES. |
| Validate the complete typed contract and queue only normalized production sequence data. | Current `questSequenceStepTypes` and `normalizeQuestSequenceStep` in `ops/ro-stack/dashboard.mjs`, the PoC C++ payload grammar, and this manifest's choice-aware schema. | `ops/ro-stack/dashboard.mjs`. | `MANUAL_REWRITE`; extend A's final schema and loader while preserving PR14 command, restart and rollout behavior. No donor Dashboard file exists. | YES; A owns the current Dashboard integration surface. | NO; this file is outside the rAthena patch. |
| Supply the source-faithful 7138 to 7141 data without quest-specific executor code. | Active Renewal source and the `Haunted Cave typed sequence mapping` above. | New `ops/ro-stack/persistent-agent/quest-sequences/eden-haunted-cave.json`. | `NEW_AUTHORING`; create from audited source, final route capture, reserved IDs and accepted typed schema. No fixture sequence may be copied. | NO for source content; admission testing still waits for the post-PR14 contract. | NO. |
| Apply the existing rollout tables to the requested sequence/course key. | Current `rollout-gate.mjs`, existing `persistent_agent_rollout_allowlist.course_key`, and the manifest rollout model. | `ops/ro-stack/persistent-agent/rollout-gate.mjs`. | `MANUAL_REWRITE`; generalize the validated course key while preserving Course A and PR14 telemetry. | YES; restart telemetry and gate behavior must match A's final version. | NO. |
| Declare disabled-by-default Haunted controls and narrow allowlists. | Current production config keys plus the audited quest, item, variable, map, NPC, mob and reward values in this document. | `ops/ro-stack/stack.config.psd1`. | `MANUAL_EDIT`; add Haunted-specific enable/account/character lists and the two generic condition allowlists. | YES; edit A's final shared config. | NO. |
| Project all new config safely and maintain Haunted-specific allowlist rows. | Current environment save/set/restore block, existing Course A rollout setup and the PoC environment key names. | `ops/ro-stack/ro-stack.ps1`. | `MANUAL_REWRITE`; add symmetric environment handling and course-key row maintenance to A's final script. | YES; shared stack and rollout setup belongs to A's final baseline. | NO. |
| Preserve a reproducible production rAthena delta. | The fully reviewed post-PR14 integration checkout; the PoC branch is evidence only. | `ops/ro-stack/patches/persistent-agent.patch`. | `REGENERATE_LAST`; generate from the accepted rAthena changed-file allowlist. Never splice or cherry-pick donor patch content. | YES; its base is the recorded PR14 production source state. | YES; this row is the regeneration output. |

Required allowlist values for Haunted Cave:

| Allowlist | Values |
| --- | --- |
| Quest IDs | `7138, 7139, 7140, 7141` |
| Condition items | `6219, 22508` |
| Character variables | `para_suv01` and `para_suv02` only if the final confirmation contract reads it |
| Reward items | fixed `2457, 15010`; candidates `1192, 13423, 13050, 16004, 1747, 1650, 13112, 1699` |
| Quest mobs | Skeleton `1076`, Poporing `1031` |
| Maps | `moc_para01`, `pay_arche`, `pay_dun00`, plus only the source-equivalent route transit maps captured for the final sequence |
| NPCs | `Instructor Boya#para01`, `Eden Member Karl#para05`, `Administrator Michael`, plus only the route NPCs used by the final sequence |
| Sequence and task | Reserved `taskId 7113002`, `sequenceId/course_key eden_haunted_cave_v1`; not yet implemented or allowlisted |

Required sequence data:

1. Admission: Base Lv. `>=26`; Mark `6219 x1 OR 22508 x1`; `para_suv01=12`; official chain consistency for 7138 to 7141.
2. Boya and Karl: native NPC identities, maps, dialog states, legal menu indices, quest state checkpoints, and `para_suv01` progression `12 -> 13 -> 14 -> 15 -> 16`.
3. Objectives: Quest 7139, Skeleton `1076 x15` on `pay_dun00`; Quest 7140, Poporing `1031 x10` on `pay_dun00`.
4. Completion: Boya completes 7141 and advances `para_suv01` to 22; Michael's native reward flow advances it to 23.
5. Reward: fixed `2457 x1` and `15010 x1`; exactly one weapon selected from the eight-item candidate universe according to authoritative class plus persisted legal choice.
6. Equipment policy: `GRANT_ONLY`, no old-item requirement, consumption, deletion, replacement or automatic equip.
7. Exact transit route arrays and leash coordinates require isolated capture and approval: `【資料不足，無法確認】`. Production identifiers are reserved in this document as `7113002` and `eden_haunted_cave_v1`.

#### Preflight integration gap register

| Formal integration gap | Frozen status | Required closure evidence |
| --- | --- | --- |
| Persisted weapon choice | `OPEN_REQUIRED_WORK` | Implement and test the typed `CHOICE`, `choiceInputs[]` and `_resolvedChoices` contract before any reward-producing menu. Swordman, Merchant and Acolyte must each cover both source-legal weapon values across restart. |
| Formal task and sequence ID | `RESERVED_IN_DOCUMENT` | Use `taskId 7113002` and `sequenceId/course_key eden_haunted_cave_v1`. Re-run collision checks against the post-PR14 tree, then add them to Dashboard data and server allowlists during formal integration. No production file currently consumes them. |
| Production route data | `UNCAPTURED` | Capture and review legal route arrays, route NPCs, transit maps, arrival conditions, retries and leash coordinates against the post-PR14 route API. Exact values are `【資料不足，無法確認】`. |
| Rollout and allowlist wiring | `DESIGNED_NOT_IMPLEMENTED` | Generalized validated `course_key` lookup, disabled Haunted flag, dedicated account/character allowlists, condition item/variable keys and complete quest/task/sequence/reward/map/NPC/mob allowlists must pass static and isolated gates. |

These four entries are explicit production-integration work. They are not evidence gaps in this manifest and they prevent runtime enablement until closed.

#### Required typed contracts

| Contract | Minimum production schema |
| --- | --- |
| Condition AST | Bounded recursive `AND.conditions[]`, `OR.conditions[]`, `NOT.condition`; leaf types `LEVEL`, `ITEM`, `CHAR_VAR`, `JOB`, `QUEST`, `CHOICE`. Keep maximum depth 8, node count 128 and logical children 64. |
| `LEVEL` | Optional inclusive `baseMin`, `baseMax`, `jobMin`, `jobMax`; at least one bound; min must not exceed max. Haunted Cave uses `baseMin: 26` and no source upper bound. |
| `ITEM` | `itemId`, positive `quantity`, boolean `possession`; item ID must be in the server condition-item allowlist. Mark admission is an `OR` of 6219 and 22508, each quantity 1. |
| `CHAR_VAR` | Allowlisted permanent numeric character variable plus either `equals` or inclusive `min/max`. Reject temporary, account, global, NPC, instance and string scopes. |
| `JOB` | Non-empty `classIds[]`; every class must exist in active `job_db`. The core evaluates IDs supplied by sequence data and contains no reward IDs. |
| `QUEST` | Positive allowlisted `questId` and state in `ABSENT`, `ACTIVE`, `COMPLETE`, `HUNTING_COMPLETE`. |
| `CHOICE` | `choiceKey` and allowlisted `value`; value must come from an admitted sequence-level choice declaration and be persisted before the first reward-producing menu. This contract is absent from the PoC and is required for Swordman, Merchant and Acolyte two-option weapon menus. |
| Gate steps | `LEVEL_GATE`, `ITEM_GATE`, `CHARACTER_VARIABLE_GATE`, each with `condition`; each gate limits leaf type to its matching authority source. |
| `JOB_BRANCH` | `branchKey`, two or more unique `branches[]`, exactly one fallback, non-fallback `condition`; exactly one legal result, persisted as `_resolvedBranches[branchKey] = {branchId, classId}` and revalidated after restore. |
| Choice declaration | Top-level `choiceInputs[]` with `choiceKey`, legal values and condition-controlled availability; admitted value persisted as `_resolvedChoices[choiceKey] = {value, schemaVersion}`. Missing, unavailable or changed values reject admission or restore. |
| `CONDITIONAL_MENU` | `expectedDialogState` and `cases[]` of `{index, condition}`; exactly one match; selected index must be within the native `sd->npc_menu` option count. Cases may combine job, quest, variable and persisted choice predicates. |
| Dynamic `CONFIRM_REWARD` | `expectedRewards[]` for fixed all-of items; `branchRewards[]` keyed by resolved job branch and optional choice key/value; baseline every candidate; require the selected candidate delta and reject positive delta for all other candidates. |
| Equipment policy | `equipmentPolicy: {mode: "GRANT_ONLY", requiredPriorItems: [], consumedPriorItems: [], removeExisting: false, autoEquip: false}`. Executor performs no grant, delete or equip action from metadata. |

The PoC's `equipmentPolicy` is a string and its `branchRewards` are keyed only by job branch. Production must normalize these to the typed object and choice-aware reward contract above before Haunted Cave data is admitted.

#### B. Production optional

| Candidate file | Classification | Purpose |
| --- | --- | --- |
| `ops/ro-stack/persistent-agent/quest-sequences/index.json` | Production optional | Generic sequence registry to remove per-sequence path constants from Dashboard. Adopt only if the integration intends to register multiple sequence files in this change. |
| `scripts/test-persistent-agent-haunted-cave.mjs` | Production optional, recommended before rollout | Static contract/source mapping tests for AST bounds, official IDs, branch coverage, choice coverage, rewards and fixture exclusion. The exact test filename has not been allocated: `【資料不足，無法確認】`. |
| `package.json` | Production optional | Add a named script only if the preceding test file is accepted. Direct `node` execution remains available. |
| rAthena condition unit-test target | Production optional | A dedicated unit target would isolate AST parser/evaluator regression. A matching project test convention was not found in the inspected integration files: `【資料不足，無法確認】`. |

No production change is required in `persistent_agent.hpp`, `persistent_agent_state.cpp`, `persistent_agent_state.hpp`, `chrif.cpp`, `chrif.hpp`, `map.cpp`, Eden NPC scripts, Renewal quest DB or SQL migrations for the demonstrated PoC model. Branch and choice state stays inside the existing versioned `target_rules` payload; this is valid only after restore compatibility is tested against post-PR14 code.

#### C. Test-only / fixture, prohibited from production

| Excluded material | Exact isolated source | Exclusion rule |
| --- | --- | --- |
| Synthetic quest IDs | `../.tmp-haunted-condition-poc/db/import/quest_db.yml` | Exclude IDs `999901`, `999902`, `999903`, `999904` and all checkpoint titles. Do not add them to production quest DB or allowlists. |
| Test NPC | `../.tmp-haunted-condition-poc/npc/custom/persistent_agent_condition_poc_test.txt` | Exclude `PAHC_PoC`, its nine-option menu, synthetic grants and `poc_reward_mode`. |
| NPC fixture import | `../.tmp-haunted-condition-poc/npc/scripts_custom.conf` | Exclude the `persistent_agent_condition_poc_test.txt` import and do not remove or replace A's existing test imports through this donor diff. |
| SQL fixture | `../.tmp-haunted-condition-poc/sql-files/tools/haunted_condition_poc_fixture.sql` | Exclude all account, character, inventory, registry, agent-state and rollout seed rows. No production migration is derived from this file. |
| Test accounts | same SQL fixture | Exclude account IDs `3001101` through `3001121`, users `hc_sword` through `hc_restart`, and fixture credentials. |
| Test characters | same SQL fixture | Exclude character IDs `1601101` through `1601121` and names `HC Swordman` through `HC Restart`. |
| Runtime configs | `../.tmp-haunted-condition-poc/conf/import/` | Exclude isolated login, char, map and inter settings, database identities and ports `6905`, `6127`, `5127`. |
| Command/test helper | `../.tmp-haunted-condition-poc/tools/haunted-condition-poc-command.ps1` | Exclude direct command-row insertion, fixture payload mutation, negative-case mutation and synthetic checkpoint orchestration. |
| Logs | `../.tmp-haunted-condition-poc/runtime-evidence/haunted-condition-poc/*.log` | Exclude every isolated login, char and map log from runtime packaging and patch generation. Retain only as isolated audit evidence. |
| Results summary | `../.tmp-haunted-condition-poc/runtime-evidence/haunted-condition-poc/RESULTS.md` | Exclude the PoC result artifact from production source and runtime packaging. It remains isolated evidence. |
| PoC reward shortcuts | test NPC, SQL and command utility above | Exclude preselected single weapons for Swordman, Merchant and Acolyte, wrong/missing reward modes and fixture-only class/menu cases from production sequence data. |

### Conflict matrix

| File or group | Status | Evidence and required handling |
| --- | --- | --- |
| rAthena `src/map/persistent_agent.cpp` | `MANUAL_REBASE_REQUIRED` | B differs from the current A copy by 499 insertions and 13 deletions. PR14 owns restart, restore, lifecycle and reward-adjacent paths. Replay reviewed condition/branch hunks onto A's final file; do not replace the file. |
| rAthena `src/map/persistent_agent.hpp` | `NO_CONFLICT` | A and B are currently byte-identical; the PoC adds no interface delta. Repeat the hash comparison after A completes. |
| rAthena `src/map/persistent_agent_state.cpp` | `NO_CONFLICT` | A and B are currently byte-identical; the PoC adds no SQL/state-layer delta. Keep A's final file unchanged. |
| rAthena `src/map/persistent_agent_state.hpp` | `NO_CONFLICT` | A and B are currently byte-identical; the PoC adds no record-field delta. Keep A's final file unchanged. |
| rAthena `src/map/chrif.cpp` and `src/map/chrif.hpp` | `NO_CONFLICT` | A and B are currently byte-identical. The PoC adds no condition/branch delta to char-server hooks. Any PR14 change found after freeze triggers the shared-core stop condition. |
| rAthena `src/map/map.cpp` | `NO_CONFLICT` | A and B are currently byte-identical. The PoC adds no initialization or lifecycle delta here. Any post-freeze PR14 change requires reclassification before integration. |
| rAthena `src/map/persistent_agent_quest_condition.hpp` | `SAFE_AFTER_A` | New generic file with no A counterpart. Add only after branching from A's final SHA. |
| Four rAthena Visual Studio project files | `SAFE_AFTER_A` | A and B copies are currently byte-identical. Add only the new header listing after A completes. |
| rAthena `npc/scripts_custom.conf` | `DO_NOT_TOUCH` | B differs only to load `PAHC_PoC`; that import is fixture-only and prohibited. Preserve A's final imports. |
| rAthena `conf/login_athena.conf`, `conf/char_athena.conf`, `conf/map_athena.conf`, `conf/inter_athena.conf` | `DO_NOT_TOUCH` | A owns these current tracked changes and B requires no production edit. Isolated `conf/import` files and ports remain excluded. |
| `ops/ro-stack/patches/persistent-agent.patch` | `MANUAL_REBASE_REQUIRED` | It serializes the complete production C++ integration and overlaps A's patch output. Regenerate last from the reviewed post-PR14 checkout. |
| `ops/ro-stack/dashboard.mjs` | `MANUAL_REBASE_REQUIRED` | Existing schema, Course A sequence loader, rollout gate and command queue share the integration surface. Apply typed additions to A's final version by reviewed hunks. |
| `ops/ro-stack/persistent-agent/rollout-gate.mjs` | `MANUAL_REBASE_REQUIRED` | The existing module hardcodes the Course A allowlist key and exposes restart telemetry. Generalize its course key after A's final restart telemetry changes are fixed. |
| `ops/ro-stack/stack.config.psd1` and `ops/ro-stack/ro-stack.ps1` | `MANUAL_REBASE_REQUIRED` | Existing agent environment lifecycle and allowlists are shared. Add new keys with symmetric save, set and restore handling after A. |
| `ops/ro-stack/persistent-agent/quest-sequences/eden-haunted-cave.json` | `SAFE_AFTER_A` | New sequence file. It stays inert until its sequence, task and rollout entries are allowlisted. |
| SQL migrations | `DO_NOT_TOUCH` | The PoC uses existing `target_rules` persistence and requires no production schema change. Fixture SQL is prohibited. |
| Eden NPC scripts and Renewal quest DB | `DO_NOT_TOUCH` | Active source remains authoritative and supplies the native quest/reward behavior. No production change belongs to this executor integration. |
| `docs/persistent-server-agent-roadmap.md` | `DO_NOT_TOUCH` | Explicitly outside this task and owned by the concurrent A work line. |

`SAFE_AFTER_A` means the file can be added from a clean post-PR14 baseline after rechecking that A did not add a same-path artifact. `MANUAL_REBASE_REQUIRED` means hunk-level review and conflict resolution by the formal integration task. No automated conflict resolution is authorized by this manifest.

### Production integration start conditions

Production integration may start only when every row is `MET`.

| Start condition | Freeze status | Required evidence |
| --- | --- | --- |
| PR14 PASS | `NOT_MET` | A's final compile, static, Course A, char-server restart, ownership and duplicate-controller evidence is accepted. Current completion evidence is `【資料不足，無法確認】`. |
| PR14 commit SHA recorded | `NOT_MET` | Record A's final production commit SHA. Current A checkout HEAD is upstream base `e985006171d2eb320ee512a653f4c83aea3d81b6`, not a recorded PR14 completion SHA. |
| Course A regression remains PASS | `NOT_MET` | Run the accepted Course A regression against the final PR14 artifact. Pre-PR14 evidence does not satisfy this post-PR14 gate. |
| Clean post-PR14 worktree exists | `NOT_MET` | Create a new integration worktree from the recorded SHA, with no inherited runtime, fixture or unrelated modifications. |
| A has no uncommitted changes | `NOT_MET` | Current A checkout reports tracked and untracked changes in agent, config, NPC and evidence paths. A must publish or otherwise freeze its accepted artifact, and the integration worktree must be clean. |
| Haunted PoC source snapshot fixed | `MET` | Donor branch `poc/haunted-condition-branch`, HEAD `e985006171d2eb320ee512a653f4c83aea3d81b6`; `persistent_agent_quest_condition.hpp` SHA-256 `e8b95479fb6f341229c726bf28fdfb4771e9a47ac6165a7c4d5712493f1c30bd`; `persistent_agent.cpp` SHA-256 `f3fd8c2ae69ede84510d10aa0c0a5906c9af29f5383c9a3a797de659867a63a4`. These content hashes, not the dirty branch name alone, identify the donor snapshot. |

Freeze state: `WAITING_FOR_A`. B produces no further production-core drift while any start condition remains unmet.

### Stop Conditions

Stop production integration immediately and do not continue manual transfer when any condition below is true:

1. PR14 changed a shared production-core file absent from this manifest's conflict matrix.
2. PR14 ownership, char-server restart, map-server restart, restore, callback or controller semantics differ from the PoC assumptions.
3. Persisted choice cannot join the existing revision/CAS and `target_rules` restore model without weakening atomicity, replay validation or backward compatibility.
4. Reward replay protection, partial-delta handling or completion fast-forward differs from the accepted Course A behavior.
5. The post-PR14 route executor API, navigation payload, callback ownership or arrival contract changed.
6. `persistent-agent.patch` cannot be regenerated cleanly from the approved changed-file allowlist and pinned source state.

After a stop condition, update the conflict matrix and integration design from current source evidence before resuming. Do not resolve it through whole-file replacement, fixture transfer, direct cherry-pick or weakened validation.

### Merge order

1. Wait for A PR14 completion; record its merged SHA and passing restart/ownership baseline. Current merged SHA is `【資料不足，無法確認】`.
2. Create a fresh integration branch and worktree from that SHA. Preserve B as a read-only donor. A wholesale B merge, cherry-pick or file replacement is excluded.
3. Re-diff A against B and transfer `persistent_agent_quest_condition.hpp`; add the persisted `CHOICE` contract and its AST tests before wiring runtime behavior.
4. Manually replay the minimal `persistent_agent.cpp` changes: authoritative context, gate steps, job branch, persisted choice, conditional menu, dynamic reward confirmation and `GRANT_ONLY` parsing. Preserve every PR14 restart/lifecycle hunk.
5. Add the condition header to the four Visual Studio project files.
6. Extend Dashboard typed validation and sequence loading, then generalize `rollout-gate.mjs` to query the validated sequence/course key. Reject unknown fields, out-of-bound ASTs, invalid class IDs, unallowlisted references, ambiguous branches/menus and incomplete choices.
7. Add `eden-haunted-cave.json`, including complete job and choice coverage. Keep the new rollout control disabled.
8. Add stack config/environment projection and the narrow server-side allowlists. Recheck and apply the reserved production `taskId` and `sequenceId` before validation.
9. Regenerate `persistent-agent.patch` from the final reviewed source delta and verify it applies cleanly to pinned rAthena SHA/base state.
10. Compile the post-PR14 integration checkout.
11. Run static schema, AST, source mapping, fixture-exclusion, Course A and PR14 regression tests.
12. Run isolated authoritative gate/branch/menu/reward tests without direct SQL quest-state or quest-progress edits.
13. Run the native Haunted Cave 7138 to 7141 end-to-end flow on an approved isolated representative character.
14. Run char-server restart, map-server restart, ownership release, replay and duplicate-reward regressions at the defined boundaries.
15. Enable only the limited-rollout gate for the approved allowlist; keep global enablement disabled until evidence review passes.

This order adjusts the proposed sequence in three places: production uses a clean post-A branch instead of merging the donor branch; persisted reward choice lands before Dashboard schema and sequence data; the reproducible patch is regenerated after all source/build changes and before build validation.

### Integration test gate

No test in this section was executed during this manifest task.

| Order | Gate | Required proof |
| ---: | --- | --- |
| 1 | Patch and fixture exclusion | Clean apply to pinned post-PR14 source; changed-file allowlist contains only approved production files; no `999901-999904`, `PAHC_PoC`, `poc_reward_mode`, `hc_*` account/character, fixture SQL, isolated port or runtime-evidence reference. |
| 2 | Static typed schema | Accept all declared condition/step shapes; reject malformed AST, depth/node overflow, empty/multiple fallback, duplicate branch IDs, invalid menu index, invalid quest state, missing choice, unknown choice and non-`GRANT_ONLY` Haunted policy. |
| 3 | Build | Release x64 build passes from the post-PR14 integration checkout with the new header registered in both map-server projects and filters. |
| 4 | Lv gate | Base 25 rejects; Base 26 and above pass. No source upper bound is applied. Optional Job Lv bounds receive independent boundary tests. |
| 5 | Mark gate | `6219 x1` passes, `22508 x1` passes, neither rejects, insufficient quantity rejects, and either Mark remains unconsumed. |
| 6 | Character variable gate | `para_suv01=12` admits; missing, 11, 13 and unrelated scopes reject. Native progression checkpoints 13, 14, 15, 16, 22 and 23 match their sequence steps. |
| 7 | Job and choice branches | Every explicit active-source job/class case resolves exactly one job branch. Swordman, Merchant and Acolyte each exercise both legal weapon choices; Thief, Archer, Mage, Gunslinger, Summoner and fallback exercise their source branch. Restart preserves both job branch and choice. |
| 8 | Conditional menu | Boya, Michael top and inventory menus select their source indices. Weapon menus derive indices from authoritative job, quest state, character variable and persisted choice. Zero match, multiple match, stale choice and native option-count mismatch reject before sending selection. |
| 9 | Kill objectives | Quest 7139 reaches `HUNTING_COMPLETE` only after Skeleton `1076 x15`; Quest 7140 reaches it only after Poporing `1031 x10`; wrong mob, wrong map and insufficient count do not advance the typed checkpoint. |
| 10 | Dynamic reward | Inventory baseline proves fixed `2457 x1` and `15010 x1`, plus exactly one correct job/choice weapon. Missing weapon, wrong weapon, multiple candidate weapons and unexpected positive candidate delta reject. |
| 11 | Native completion | Quest 7141 is `COMPLETE`, `para_suv01=23`, and the source-specific `para_suv02` post-state matches the selected explicit or fallback branch. Equipment remains `GRANT_ONLY`; prior Eden equipment is untouched and no automatic equip occurs. |
| 12 | Replay protection | Reissuing start after authoritative completion rejects; replay at reward boundary never reopens a reward-producing menu once the authoritative inventory delta proves completion; partial reward delta fails closed. |
| 13 | Restart recovery | Restart after gates, job branch, choice resolution, conditional menu boundary, each kill checkpoint, Boya completion and reward production. Include PR14 char-server disconnect/reconnect and map-server restart cases. |
| 14 | Ownership release | Cancel, failure, disconnect and successful completion each restore the documented owner exactly once; no active `AUTO_QUEST` row or resident entity remains after release. |
| 15 | Ownership claim and stale-controller safety | Claim succeeds through the post-PR14 CAS path exactly once. Stale callback after disconnect/release, duplicate controller, concurrent start, old revision and late dialog/navigation callback cannot mutate the active task or reclaim ownership. |
| 16 | Regression | Course A, PR14 restart recovery, quest journal, reward duplicate protection, stale callback and duplicate-controller tests all pass unchanged. |
| 17 | Limited rollout | Only Haunted-specific approved account and character entries under its `course_key` can start the sequence; disabling the config-controlled row population and clearing those rows stops new starts; global emergency disable remains available. Metrics/logs identify gate, branch, choice, menu, reward and release failures without sensitive fixture data. |

### Rollback plan

1. Disable the Haunted Cave rollout flag and remove its sequence/task from the live allowlists. Reject all new starts while leaving Course A and PR14 controls unchanged.
2. Enumerate active Haunted Cave tasks. Use the existing controlled cancel/release path, verify `PERSISTENT_IDLE` or `OPENKORE` ownership, and confirm no resident Haunted executor remains. Do not downgrade a binary while an active task contains the new branch/choice payload.
3. Preserve authoritative native quest, inventory and character-variable state. Do not delete granted items, rewrite Quest 7138 to 7141, or decrement `para_suv01/para_suv02` as an automated rollback action. A partial native reward requires incident review.
4. Restore `dashboard.mjs`, `stack.config.psd1`, `ro-stack.ps1` and sequence registration to the recorded post-PR14 baseline. The sequence JSON may remain inert in source only if no loader or allowlist can admit it; the preferred code rollback removes the integration commit as a unit.
5. Restore `persistent-agent.patch`, the rAthena C++ source and four project files to the recorded post-PR14 artifacts; rebuild and deploy through the standard controlled process.
6. Run PR14 char-server restart, ownership release, Course A and reward-duplicate regression gates before reopening the existing production allowlist.
7. No SQL rollback runs because this integration adds no migration. After every active new-format task is released, stale inactive `target_rules` remain audit data and must not be replayed by the post-rollback binary.

### Manifest source evidence

| Evidence | Path and current location |
| --- | --- |
| PoC AST and limits | `../.tmp-haunted-condition-poc/src/map/persistent_agent_quest_condition.hpp:1-228` |
| PoC typed steps and branch/reward structures | `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp:82-156` |
| PoC environment allowlists | `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp:605-662` |
| PoC payload, branch and reward parser | `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp:990-1285` |
| PoC runtime gate/menu execution | `../.tmp-haunted-condition-poc/src/map/persistent_agent.cpp:3885-3951` |
| Existing Dashboard typed schema | `ops/ro-stack/dashboard.mjs:449-600` |
| Existing Course A sequence data pattern | `ops/ro-stack/persistent-agent/quest-sequences/eden-course-a.json` |
| Existing rollout policy and per-course allowlist contract | `ops/ro-stack/persistent-agent/rollout-gate.mjs:1-46`, `ops/ro-stack/sql/004-persistent-agent-rollout.sql` |
| Existing config and environment projection | `ops/ro-stack/stack.config.psd1:13-58`, `ops/ro-stack/ro-stack.ps1:359-444` |
| Active Haunted source mapping | `Haunted Cave Integration Design` and `Generic Executor Extension Runtime Evidence` sections above |
| Fixture identities and synthetic IDs | `../.tmp-haunted-condition-poc/sql-files/tools/haunted_condition_poc_fixture.sql:1-76`, `../.tmp-haunted-condition-poc/db/import/quest_db.yml` |

### Preflight freeze conclusion

- Manifest status: `COMPLETE` for pre-integration planning.
- Current production-integration blockers: PR14 PASS is unconfirmed, PR14 final SHA is unrecorded, post-PR14 Course A regression is unrun, no clean post-PR14 worktree exists, and A still has uncommitted changes.
- Planned implementation gaps: persisted weapon choice, production route data and rollout/allowlist wiring remain open; production task/sequence IDs are reserved in this document and remain unimplemented. No additional unmarked shared conflict file was found in the current A/B status and hash comparison.
- Readiness: after every start condition becomes `MET`, formal integration can start directly from a clean post-A worktree using this manifest. Full Haunted Cave rollout remains closed until all four planned gaps, compile/static gates, isolated native E2E and restart/ownership/reward regressions pass.

## Haunted Cave Post-PR14 Integration Phase 1

This section supersedes only the earlier `WAITING_FOR_A` start-condition snapshot. It does not supersede the source audit, design, fixture exclusions, test gate or rollback plan.

### Pinned baseline and isolated worktrees

| Item | Phase 1 evidence |
| --- | --- |
| PR14 final SHA | `440d752ac9d98d1237bcf69505bedc04e2198ae6` |
| Formal branch | `integration/haunted-cave-post-pr14-phase1` |
| Formal worktree | `.tmp-haunted-post-pr14-phase1` |
| Formal worktree base | Exact PR14 final SHA above; no merge, rebase or cherry-pick was used |
| Materialized rAthena branch | `integration/haunted-post-pr14-rathena-phase1` |
| Materialized rAthena worktree | `.tmp-haunted-post-pr14-rathena` |
| Pinned rAthena base | `e985006171d2eb320ee512a653f4c83aea3d81b6` |
| Audit disposition | This document is included in the formal Phase 1 index together with the sequence and regenerated patch |

### Post-PR14 Navigation Reality Check

| Contract surface | Actual post-PR14 behavior | Source evidence |
| --- | --- | --- |
| Typed navigation | `GO_NPC`, `GO_MAP` and `RETURN_NPC` share `route[]`, retry and timeout parsing. `GO_NPC` and `RETURN_NPC` require `NPC_INTERACTION_RANGE`; `GO_MAP` requires final `MAP_POSITION` | rAthena `src/map/persistent_agent.cpp:1304-1340`, `4123-4203` |
| Route bounds | Route length is bounded by parser validation; Phase 1 data has 19 route-bearing steps, maximum 14 entries, and no terminal mismatch | rAthena `src/map/persistent_agent.cpp:767-802`; `eden-haunted-cave.json` static contract check |
| Checkpoint and restore | Navigation persists `NAV_%03u`; restore resumes from a route step on the authoritative current map and rejects an absent current-map segment | rAthena `src/map/persistent_agent.cpp:1694-1703`, `2469-2523`, `2928-2955` |
| Progress and retry | Tick interval is 250 ms. The progress clock advances only on authoritative movement. Retry is bounded and cannot exceed the step limit or timeout | rAthena `src/map/persistent_agent.cpp:4905-5028` |
| Active request discipline | A walk is not reissued while its movement remains active. Path invalid and stuck outcomes consume bounded retries | rAthena `src/map/persistent_agent.cpp:5001-5026` |
| Portal contract | A declared `portalTo` must resolve to an actual warp. Missing portals, invalid destinations, unexpected maps and missing same-map destinations fail closed | rAthena `src/map/persistent_agent.cpp:4947-4981` |
| NPC contract | NPC destination is resolved by name and map, followed by a passable interaction-range approach. Missing target fails `QUEST_SEQUENCE_NPC_MISSING` | rAthena `src/map/persistent_agent.cpp:4123-4203`, `4319-4330` |
| Stale callback safety | Runtime token, task, sequence, step, phase and owner context must match. Stale navigation completion/failure is discarded | rAthena `src/map/persistent_agent.cpp:3111-3148`, `3159-3197` |
| Char-server disconnect | Active navigation token is invalidated and walking is stopped without advancing the task | rAthena `src/map/persistent_agent.cpp:5430-5455` |
| Reconnect | State is reloaded and reconciled against owner, runtime instance and revision. Failure quarantines with `CHAR_RECONNECT_RECONCILE_FAILED`; navigation clocks restart from the recovered checkpoint | rAthena `src/map/persistent_agent.cpp:5341-5382` |
| Failure destination | Dead, timeout, invalid route/map/portal, missing NPC, retry exhaustion and reconciliation mismatch terminate through the existing safe failure or quarantine path | rAthena `src/map/persistent_agent.cpp:3131-3148`, `4926-5026`, `5375` |

Navigation conclusion: the existing post-PR14 API supports the Haunted route contract without a major lifecycle rewrite. Phase 1 preserves PR14 token, ownership, reconnect and CAS behavior.

### Production Route Contract

| Segment | Production data and source truth | Restart and failure contract |
| --- | --- | --- |
| Payon to Eden | Reach `Eden Teleport Officer#12` at `payon (177,111)`, execute native dialog and menu index 1, then arrive at `moc_para01 (31,14)` | The active route starts on `payon`; missing officer, stale dialog or absent Eden arrival fails closed. `npc/re/quests/eden/eden_common.txt:252`, `279-316` |
| Eden to Boya | Native walk from `(31,14)` to `Instructor Boya#para01 (25,35)` | Restore selects a current-map route checkpoint; NPC identity and interaction range are revalidated |
| Boya to Karl | Use native `#eden_out`, which returns this Payon route to `payon (161,58)`, then walk to portal `payon (228,330)` and through `pay_arche (81,22)` to Karl `(41,136)` | The route does not consume or invoke the item 22508 warp. Portal and destination remain authoritative. `npc/warps/cities/payon.txt:29` |
| Karl to Haunted Cave | Enter at `pay_arche (36,131)` to `pay_dun00 (21,183)`, split at `(29,111)`, then walk to the approved objective anchor `(73,78)` | Split keeps every route under the 16-entry parser limit. Missing portal fails. `npc/warps/cities/payon.txt:85` |
| Haunted Cave return | Walk to `pay_dun00 (21,186)`, use the native reverse warp to `pay_arche (39,131)`, and approach Karl | Both Skeleton and Poporing return paths use the same verified native portal. `npc/warps/dungeons/pay_dun.txt:17` |
| Karl to Eden | Walk to `pay_arche (81,18)`, return to `payon (228,326)`, walk to Officer `#12`, and use the native Eden entry | Route checkpoint and native arrival are revalidated. `npc/warps/cities/payon.txt:30` |
| Boya to Michael | Complete Quest 7141 with Boya, pass through native `#warp_2_pass`, and approach `Administrator Michael (112,96)` | Missing internal portal or Michael fails closed; reward steps cannot run before authoritative quest and variable gates |
| Objective map | `pay_dun00` contains Skeleton `1076` and Poporing `1031`; sequence requires 15 and 10 respectively | Counts are read through the authoritative Quest 7139 and 7140 objective state. `npc/re/mobs/dungeons/pay_dun.txt:22,24` |
| Explicit exclusion | `Eden Member Hooksha` and `in_orcs01` are absent | They belong to the later Orc Village tier and cannot enter this sequence |

The route uses normal navigation, native portals and native NPC dialogs. It contains no admin teleport, direct `@warp`, fixture arrival, synthetic NPC or reward shortcut. Exact live pathability and leash behavior remain a Phase 2 isolated runtime gate: `【資料不足，無法確認】`.

### Generic Condition and Branch Integration

| Capability | Phase 1 result |
| --- | --- |
| Condition AST | `AND`, `OR`, `NOT`, `LEVEL`, `ITEM`, `CHAR_VAR`, `JOB`, `QUEST` plus production `CHOICE` predicate are implemented in `persistent_agent_quest_condition.hpp` |
| Validation | Exact property allowlists, 8-level nesting, 128 total nodes, 64 logical children and typed numeric/string validation |
| Evaluation | Deterministic child order with tri-state `MATCH`, `NO_MATCH`, `EVALUATION_ERROR`; missing authority and invalid nodes fail closed |
| Typed steps | `LEVEL_GATE`, `ITEM_GATE`, `CHARACTER_VARIABLE_GATE`, `JOB_BRANCH` and `CONDITIONAL_MENU` are generic and data-driven |
| Optional branch steps | A generic `when` condition skips a nonmatching step by CAS checkpoint advancement; authority errors fail the task |
| Haunted hardcoding | Core contains no Quest 7138 to 7141, Haunted NPC, mob, reward item or class-to-item hardcode |

Source evidence: rAthena `src/map/persistent_agent_quest_condition.hpp:15-355` and `src/map/persistent_agent.cpp:945-1552`, `4238-4309`.

### Persisted Weapon Choice

The sequence declares immutable `choiceInputs[]`. Admission receives `choices`, resolves exactly one legal option for the authoritative job branch and writes `_resolvedChoices[choiceKey]` into normalized `target_rules` inside the existing start transaction. No SQL column or migration is added.

Persisted fields are `value`, `schemaVersion`, `branchKey`, `branchId`, `classId`, `choiceSetHash` and `selectedFromRevision`. Restore requires the same declaration hash, branch, class and value, plus a record revision at least one greater than `selectedFromRevision`. Client-supplied `_baseline`, `_resolvedBranches` or `_resolvedChoices` is rejected. Changed, missing, stale or illegal choices fail `QUEST_SEQUENCE_CHOICE_INVALID`.

Reward confirmation verifies fixed all-of rewards and exactly one selected branch reward. Any positive delta for another weapon candidate fails closed. `GRANT_ONLY` requires no prior or consumed items, does not delete equipment and does not auto-equip. A restart before native reward resumes the same immutable choice. A restart after native reward relies on the existing baseline and authoritative deltas to prevent duplicate reward traversal. Runtime confirmation remains Phase 2 work: `【資料不足，無法確認】`.

Source evidence: rAthena `src/map/persistent_agent.cpp:1097-1178`, `1403-1464`, `1844-1919`, `3797-3834`.

### Identifier and Sequence Gate

The pre-write collision scan found no `7113002` or `eden_haunted_cave_v1` in the formal post-PR14 tree outside this audit, or in materialized rAthena `src`, `conf`, `npc`, `db` and `sql-files`. Phase 1 therefore uses:

| Identifier | Value |
| --- | --- |
| `taskId` | `7113002` |
| `sequenceId` | `eden_haunted_cave_v1` |

`eden-haunted-cave.json` contains 110 typed steps after the Phase 2 Officer dialog reconciliation, the official `7138 -> 7139 -> 7140 -> 7141` chain, Base Lv.26 through 32, Mark `6219 OR 22508`, `para_suv01` gates `12 -> 13 -> 14 -> 15 -> 16 -> 22 -> 23`, 9 job branches, 12 legal weapon outcomes, Skeleton `1076 x15`, Poporing `1031 x10`, no collect objective, fixed rewards `2457 + 15010`, one selected weapon, zero quest EXP, zero Job EXP and zero Zeny.

Static contract result is `PASS`: valid JSON, unique choice values, one fallback, complete choice-to-reward coverage, 19 bounded routes, maximum route length 14, no GO_MAP terminal mismatch, and zero prohibited fixture marker.

### Build and Patch Reproduction

The cumulative `ops/ro-stack/patches/persistent-agent.patch` was regenerated from the pinned rAthena base plus PR14 and Phase 1 C++ delta. `git apply --check` and actual scratch application pass against a fresh detached worktree at `e985006171d2eb320ee512a653f4c83aea3d81b6`. All 12 reproduced files match the materialized integration source after line-ending normalization.

Full `rAthena.sln` Release x64 build is `PASS`. `map-server.exe` and `map-server-generator.exe` linked successfully with the new condition header registered in both project and filter files. The compiler emitted existing third-party code-page C4819 warnings; exit code was 0 and no Phase 1 compile or link error remained.

### Phase 1 Boundary

Phase 1 changed the formal project only by adding this audit, `eden-haunted-cave.json` and the regenerated cumulative patch. The materialized rAthena delta contains the approved PR14 integration surface plus the new generic condition header and reviewed executor extensions. No fixture, SQL migration, Eden source, Dashboard, rollout gate, stack config, Athena config or runtime state is included.

Phase 1 status is `PASS`. Phase 2 runtime remains closed until Dashboard typed schema, rollout gate, server-side allowlists and environment wiring are implemented and statically verified. No runtime, Haunted E2E, restart matrix or limited rollout was executed in Phase 1.

### Source-Truth Reconciliation

#### Hooksha classification

`Eden Member Hooksha` at `in_orcs01 (38,175)` is active in the locked Renewal script, but is not active for Haunted Cave Quest 7138 through 7141. The active import is `npc/re/scripts_athena.conf:213`; the iRO variant remains commented at line 217. Hooksha's script begins at `npc/re/quests/eden/eden_quests.txt:1363` and its first quest transition requires `para_suv01 == 24`, then executes `changequest 7147,7148` at lines 1386 through 1424. The same NPC later handles Quest 7148 through 7155. No Hooksha block reads or writes Quest 7138, 7139, 7140 or 7141.

Earlier sections listed Hooksha under `Following Equipment Quest`, meaning the subsequent Orc Village tier. Any reading that places Hooksha inside Haunted Cave is superseded by this reconciliation. The Phase 1 sequence exclusion is correct.

Classification for Quest 7138 through 7141: `NOT_ACTIVE`. This label is scoped to the Haunted chain. Hooksha itself remains an active locked-source NPC for later tiers.

#### Locked 7138 through 7141 chain

| Quest | Accept and report source | Map and coordinate | Objective and item | Required native state | Transition and reward | Branch |
| --- | --- | --- | --- | --- | --- | --- |
| 7138 | Accept from `Instructor Boya#para01`; report to `Eden Member Karl#para05` | Boya `moc_para01 (25,35)`; Karl `pay_arche (41,136)` | No quest objective and no collected item. Boya requires Eden Mark 6219 or 22508 through `F_HasEdenGroupMark` | `para_suv01=12`; Base Lv.26 through 32 under locked `BaseLevel > 25` plus `S_Quest2 BaseLevel < 33` | Boya sets `para_suv01=13` and `setquest 7138`; Karl sets 14 and changes 7138 to 7139. No reward | No job branch. Level selects Haunted versus Ant Hell |
| 7139 | Created and reported at Karl | Karl `pay_arche (41,136)`; objective on Payon Cave first floor `pay_dun00` | Skeleton, mob 1076, count 15; no item objective | `para_suv01=14`; Quest 7139 must return `checkquest(7139,HUNTING)==2` | Karl sets `para_suv01=15` and changes 7139 to 7140. No reward | No job branch |
| 7140 | Created and reported at Karl | Karl `pay_arche (41,136)`; objective on `pay_dun00` | Poporing, mob 1031, count 10; no item objective | `para_suv01=15`; Quest 7140 must return `checkquest(7140,HUNTING)==2` | Karl sets `para_suv01=16` and changes 7140 to 7141. No reward | No job branch |
| 7141 | Created by Karl; completion reported to Boya; equipment claimed from `Administrator Michael` | Karl `pay_arche (41,136)`; Boya `moc_para01 (25,35)`; Michael `moc_para01 (112,96)` | No quest objective or turn-in item. Boya still requires Eden Mark because the entire Boya script is membership-gated | Boya requires `para_suv01=16`, sets 22 and `completequest 7141`; Michael reward requires 22 | Michael sets `para_suv01=23`; grants fixed 2457 and 15010 plus one source-selected weapon. No next quest is created | Michael branches by Class. Swordman, Merchant and Acolyte have two choices; listed single-weapon classes receive their fixed weapon; unmatched class receives 13050 fallback |

NPC evidence is `npc/re/quests/eden/eden_quests.txt:23-228`, `470-493`, `1030-1154` and `1772-2149`. Quest DB evidence is `db/re/quest_db.yml:3621-3634`. Monster identity evidence is `db/re/mob_db.yml:1470-1473` and `3651-3654`.

#### Quest DB reconciliation

Quest 7138 and 7141 have no `Targets` block. Quest 7139 declares `SKELETON x15`; Quest 7140 declares `POPORING x10`. Locked Renewal mob DB maps these names to 1076 and 1031. This exactly matches Karl's dialog and `checkquest(...,HUNTING)==2` transitions. Quest DB adds no collect item, EXP, Job EXP, Zeny or reward field for these four IDs.

#### Route source reconciliation

The sequence has no mandatory NPC omission. Its NPC set is Officer `#12`, Boya, Karl, `#eden_out`, `#warp_2_pass` and Michael. Each identity and coordinate exists in active Renewal imports. Hooksha is excluded because his first applicable state is `para_suv01=24` and Quest 7147.

All cross-map transitions now match active source exactly:

| From | Source destination | Evidence |
| --- | --- | --- |
| `Eden Teleport Officer#12`, Payon | `moc_para01 (31,14)` and `nak_warp=12` | `eden_common.txt:212-233`, `252` |
| `#eden_out`, `moc_para01 (30,10)` | `payon (161,58)` for `nak_warp=12` | `eden_common.txt:279-316` |
| `payon (228,330)` | `pay_arche (81,22)` | `npc/warps/cities/payon.txt:29` |
| `pay_arche (36,131)` | `pay_dun00 (21,183)` | `npc/warps/cities/payon.txt:85` |
| `pay_dun00 (21,186)` | `pay_arche (39,131)` | `npc/warps/dungeons/pay_dun.txt:17` |
| `pay_arche (81,18)` | `payon (228,326)` | `npc/warps/cities/payon.txt:30` |
| `#warp_2_pass` | `moc_para01 (106,14)` | `eden_common.txt:320-331` |
| `moc_para01 (113,32)` | `moc_para01 (105,92)` | `npc/re/warps/other/paradise.txt:22` through active `npc/re/scripts_main.conf` and `npc/re/scripts_warps.conf` imports |

The previous Michael route ended with same-map `portalTo` and omitted its landing entry. It has been corrected to walk from `(106,14)` to `(113,32)`, traverse to `(105,92)`, then approach Michael `(112,96)`. The locked OpenKore field permits both in-map walk segments. No route endpoint references an inactive NPC, no cross-map edge lacks a matching active portal or scripted warp, and no required Haunted NPC is omitted. Live pathability remains `【資料不足，無法確認】` until Phase 2 runtime.

#### Reconciliation result

The Phase 1 sequence had 108 typed steps. Phase 2 runtime reconciliation added two source-required Officer dialog continuations, one for each Eden entry, so the current sequence has 110 typed steps. Source reconciliation changed the admission gate to Base Lv.26 through 32 and corrected the Michael same-map portal landing. Hooksha and `in_orcs01` remain excluded.

Post-reconciliation validation is `PASS`: the full Release x64 solution rebuilt successfully; the materialized rAthena source delta passes `git diff --cached --check`; the formal document and sequence pass `git diff --cached --check` when the generated unified-diff artifact is excluded; the artifact itself passes reverse apply validation and reproduces all 12 source files exactly after line-ending normalization. A whole-tree `git diff --cached --check` reports unified-diff context marker spaces inside `persistent-agent.patch`; these are required patch syntax and do not occur in the materialized source delta.

## Haunted Phase 2 Route Failure Root-Cause

### Step 14 runtime reconstruction

The failed run stored character `1601101` at `payon (186,120)`, task status `FAILED`, revision 26 and reason `QUEST_SEQUENCE_ROUTE_FAILED`. No reconnect was active. The preceding navigation used callback token 2; the failed `GO_NPC` did not allocate a new navigation token because route activation rejected the current map before navigation began.

The locked Officer source has three continuation boundaries before the warp takes effect: `next` at lines 220 and 226, then menu index 1, then the selected branch presents another message and executes `close2` before `warp "moc_para01",31,14` at lines 229 through 233. The 108-step sequence had only the first two `DIALOG_NEXT` steps and the menu. Its next typed action therefore ran while the native dialog remained in `WAIT_NEXT`, before `close2` and `warp` executed.

Source evidence:

| Fact | Locked evidence |
| --- | --- |
| Officer implementation | `npc/re/quests/eden/eden_common.txt:216-239` |
| Payon Officer identity | `npc/re/quests/eden/eden_common.txt:252`, `Eden Teleport Officer#12` at `payon (177,111)` |
| Exact scripted warp | `npc/re/quests/eden/eden_common.txt:229-233`, destination `moc_para01 (31,14)` |
| Boya identity | `npc/re/quests/eden/eden_quests.txt:23`, `Instructor Boya#para01` at `moc_para01 (25,35)` |

There is no random landing range in the scripted warp. During three concurrent corrected runs, the authoritative standing cells after transfer were `moc_para01 (34,17)`, `(28,14)` and `(28,11)`. rAthena placed occupied arrivals on nearby passable cells. The route checkpoint at `(31,14)` accepted each authoritative current-map position and then traversed `(22,22)`, `(14,30)`, `(18,34)`, `(23,34)` into Boya interaction range.

### Expected versus actual executor behavior

| Surface | Expected | Failed run | Corrected run |
| --- | --- | --- | --- |
| Officer dialog | Advance the post-menu `WAIT_NEXT`, close the dialog and execute the native warp | Post-menu continuation was absent | Added one generic `DIALOG_NEXT` after each Officer menu selection |
| Step 14 current map | `moc_para01` | `payon` | `moc_para01` |
| `GO_NPC` activation | Current map matches the route's first map, then same-map pathfinding starts | `route.front().map != current_map`; activation returned false before callback creation | Same-map route activated and reached Boya with retry 0 |
| Failure classification | No failure | `WRONG_CURRENT_MAP_ASSUMPTION`, surfaced as `QUEST_SEQUENCE_ROUTE_FAILED` | Boya route passed 3 of 3 |

The bottom-level subtype is a wrong-current-map precondition caused by the omitted native dialog continuation. It is not a no-route, pathfinding, portal, timeout, leash, NPC lookup, checkpoint, retry exhaustion or stale callback failure.

### Targeted route gates

Three isolated production-sequence characters completed the corrected Officer transfer, authoritative arrival reconciliation, Boya `GO_NPC`, `TALK_NPC` and the following dialog step. Result: `PASS 3/3`.

Negative route validation also passed. A Boya step with a deliberately wrong `payon` endpoint failed closed as `QUEST_SEQUENCE_ROUTE_FAILED`. An unreachable `payon (0,0)` route produced `PATH_INVALID`, consumed the bounded retry budget and terminated with `PATH_RETRY_EXHAUSTED`. Cancelling three active navigations invalidated their tokens; after three seconds every character remained `PERSISTENT_IDLE` with unchanged revision and coordinates, proving pending work did not advance after cancellation.

### Stack and E2E result

The isolated stack started cleanly after all `PERSISTENT_AGENT_*` environment variables were removed. Login, character and map services reached ready state, the 110-step JSON loaded through static contract validation, and map server logged `PersistentAgent: disabled`. Formal configuration parses successfully with global persistent agent OFF, Course A OFF, Haunted Cave OFF and empty Haunted account and character allowlists. The static Course A rollout contract remains accepted by the shared rollout test; no Course A runtime regression was run in this scoped task.

The resumed normal Haunted E2E passed the corrected Boya route, Quest 7138 admission, Karl handoff and navigation to `pay_dun00`. It then reached the next first failure at step 47, `KILL_MONSTER` Skeleton 1076: natural progress reached 8 of 15 before the 120000 ms quest step timeout produced `QUEST_STEP_TIMEOUT`. Testing stopped at that failure. This timeout is the current Phase 2 blocker and was not changed in this route-only task.

Changed formal files for this root-cause task are the sequence JSON, its static expected step count, this audit and `docs/CURRENT_STATUS.md`. No executor core, source patch, Dashboard, rollout, allowlist, SQL or stack implementation was changed. The cumulative source patch SHA-256 remains `76C600F099542E4EFB64D5B3A00350F5FE519A45FB94AB44727644B39AA1384A`; reverse apply check passes and a fresh `git diff --cached --binary --full-index` is byte-for-byte identical.

## Haunted Phase 2 Kill-Step Timeout Semantics

### Timeout authority and original behavior

The executor default is `60000` ms in `src/map/persistent_agent.cpp:432`. Production stack configuration sets `PersistentAgentQuestTimeoutMilliseconds = 120000` in `ops/ro-stack/stack.config.psd1:58`; `ops/ro-stack/ro-stack.ps1:386-387` exports it as `PERSISTENT_AGENT_QUEST_TIMEOUT_MS`, and `persistent_agent.cpp:548-550` reads and bounds it. The failed Skeleton step therefore used the configured 120000 ms value.

Before this change, the timeout was one fixed absolute timer for the current typed step. The timer started when the step became current. Kill progress, combat, movement, target reacquisition, no-target waiting and respawn waiting did not refresh it. Map restore and character-server reconnect recreated the in-memory tick. No elapsed time, deadline or last-progress timestamp was persisted.

The failed production-sequence timeline was:

| Event | Timestamp | Progress |
| --- | --- | --- |
| Step start | `2026-09-14 08:25:01.721` | 0/15 |
| Natural kills | `08:25:03.982`, `08:25:07.153`, `08:25:10.753`, `08:25:18.508`, `08:25:25.689`, `08:25:27.810`, `08:25:31.174`, `08:25:35.873` | 1/15 through 8/15 |
| Last acquired target before eighth kill | `08:25:32.687` | 7/15 |
| Fixed timeout | `2026-09-14 08:27:01.756` | 8/15 |

Eight authoritative kills completed within approximately 34 seconds. The executor then remained alive without a route or target-reacquisition error until the fixed deadline. The evidence classification is `NORMAL_PROGRESS`: valid progress occurred, then natural local target availability was insufficient for the fixed whole-step deadline.

### Locked Skeleton spawn truth

The active Renewal spawn source is `npc/re/mobs/dungeons/pay_dun.txt:21-26`. On `pay_dun00`, Skeleton 1076 has 35 map-wide spawns with a 5000 ms respawn delay. The same map also has Zombie 1015 x40, Familiar 1005 x15, Poporing 1031 x15, Red Plant 1078 x15 and Black Mushroom 1084 x3. The Skeleton spawn declaration uses `0,0`, so it is distributed across the map rather than confined to the executor's local scan area. Quest 7139 requires `SKELETON x15` in `db/re/quest_db.yml:3623-3627`.

The current generic farm loop scans only within range 60 of the standing cell and waits in place when no matching target is found. It does not roam the map. Consequently, 15 natural kills can exceed 120 seconds even with healthy combat, and a bounded no-progress timeout can still fail when all locally visible targets are exhausted.

### Selected generic timeout contract

`KILL_MONSTER` now accepts an optional data-driven policy:

```json
{
  "timeoutPolicy": {
    "mode": "NO_PROGRESS",
    "noProgressMs": 120000,
    "absoluteMs": 600000
  }
}
```

Validation is fail-closed. The object is legal only on `KILL_MONSTER`, contains exactly the three documented fields, requires `NO_PROGRESS`, bounds `noProgressMs` to 5000 through 300000 ms, and requires `absoluteMs` to be at least `noProgressMs` and no more than 1800000 ms. A legacy kill step without this object retains the configured absolute step timeout.

The executor persists `_killTiming` inside the existing `target_rules` state under the current revision/CAS path. It stores schema version, sequence step, Quest ID, mob ID, target count, last authoritative quest count, wall-clock start time and wall-clock last-progress time. Only an increase in the authoritative quest objective count updates `lastProgressAtMs`. Target selection, movement, combat attempts, no-target waiting and wrong-mob activity cannot extend the window. Wall-clock timestamps remain unchanged across map and character-server restart, so downtime counts against both limits. No SQL migration is required.

The two distinct terminal reasons are `KILL_MONSTER_NO_PROGRESS_TIMEOUT` and `KILL_MONSTER_ABSOLUTE_TIMEOUT`. The implementation is generic and contains no Haunted Cave, Skeleton or Quest 7139 condition.

### Targeted verification

| Gate | Result | Evidence |
| --- | --- | --- |
| Full Release x64 compile | `PASS` | `rAthena.sln` linked with zero errors; only pre-existing third-party C4819 warnings remained |
| Static timeout-policy contract | `PASS` | Haunted and Course A sequence policies accepted; invalid absolute less than no-progress rejected |
| Bounded no-progress failure | `PASS` | A zero-target run failed as `KILL_MONSTER_NO_PROGRESS_TIMEOUT` after the configured window |
| Natural progress beyond the former absolute limit | `PASS` | Skeleton count advanced to 10/15, including progress at approximately 106 seconds after start; the old whole-step 120-second failure did not occur |
| Natural Skeleton 15/15 | `FAIL` | The run stopped at 10/15 after 120 seconds without a locally visible target |
| Map restart semantics | `PASS` | Persisted start and last-progress timestamps survived clean shutdown; restore immediately enforced the already elapsed no-progress window |
| Character-server restart semantics | `PASS` | The task reconciled and continued with unchanged start timestamp; only subsequent authoritative kills advanced last progress |
| Stale revision protection | `PASS` | A stale command was rejected without task mutation; subsequent atomic cancel used the current revision |
| Crash and leak check | `PASS` | Isolated map-server shutdown completed and reported `Memory manager: No memory leaks found` |
| Patch reproduction | `PASS` | Fresh-base apply succeeded and all 12 materialized source file hashes matched |

The fresh cumulative patch SHA-256 is `124E7086CB19495A65952477FD31A985F8DCA3AFD94D0637C79894175D3F30E0`.

### Regression and gate result

Course A runtime regression is `FAIL`. Its 93-step production sequence is rejected at the final `CONFIRM_REWARD` because the current generic parser requires `equipmentPolicy`, while the Course A step supplies only `expectedRewards`. This is a pre-execution typed-contract compatibility defect and is independent of the kill timeout change. Course A normal E2E, kill, restart, reward and ownership gates therefore did not complete.

Haunted E2E was not resumed because the required Skeleton 15/15 targeted gate failed at 10/15. Phase 2 remains `NO_GO`. The immediate blockers are the generic farm loop's fixed local scan with no roaming and the Course A `CONFIRM_REWARD` contract incompatibility. Both are outside this timeout-semantics task and remain unchanged.

## Haunted Phase 2 Course A Compatibility and Generic Bounded Roaming

### Reward contract compatibility

The regression was caused by the new `CONFIRM_REWARD` parser treating `equipmentPolicy` as mandatory for every reward step. Course A uses four fixed rewards, 5583, 2560, 2456 and 15009, and has no selectable equipment branch. The generic contract now requires `equipmentPolicy` only when `branchRewards` is present. If supplied, the policy is still validated strictly as `GRANT_ONLY`. A fixed legacy reward may omit it.

Static contract gates pass for the legacy Course A reward, Haunted branch reward with `GRANT_ONLY`, missing policy rejection on selectable rewards, invalid policy rejection, valid `GRANT_ONLY`, and unchanged completed-replay handling. Current outputs are `PERSISTENT_AGENT_QUEST_JOURNAL_CONTRACT_PASS` and `HAUNTED_CAVE_PHASE2_STATIC_PASS`, with 110 Haunted steps and 11 branch definitions.

Before roaming was added, an isolated Course A run completed all 93 steps. It granted exactly one each of 5583, 2560, 2456 and 15009, completed Quest 7132, survived a clean map-server restart during its first kill step, released ownership at revision 144 and reported no memory leak.

### Generic bounded roaming

An optional `searchPolicy` is defined only for `KILL_MONSTER` steps:

```json
{
  "mode": "BOUNDED_ROAMING",
  "anchorX": 73,
  "anchorY": 78,
  "scanRadius": 60,
  "maxRadius": 100,
  "ringStep": 25,
  "maxAttempts": 32,
  "searchIntervalMs": 1000,
  "movementTimeoutMs": 15000
}
```

The executor delegates each movement to the existing navigation primitive. A pure helper generates a deterministic eight-sector expanding-ring waypoint from the policy and attempt number. Before movement, the candidate is bounded by the anchor radius, map limits, passable-cell checks and `path_search_long`. A target reacquisition cancels the current search token and resumes combat. Search attempts and movement time are bounded. Exhaustion waits for the existing no-progress policy to fail closed.

Only an increase in the authoritative quest count updates `last_progress_at`. Waypoint arrival, movement, target scanning and stale completion tokens do not refresh the kill-progress clock or the 600000 ms absolute ceiling. Quest progress, start time, last-progress time and absolute deadline remain persisted by the existing `_killTiming` state. A restart may recompute a waypoint, while the persisted clocks remain unchanged.

Targeted natural-spawn verification completed Skeleton 1076 at 15/15 without fixture spawns. A narrow-scan run proved nearby-target exhaustion starts deterministic roaming, a new legal target resumes combat, 32 attempts exhaust, and movement cannot prevent `KILL_MONSTER_NO_PROGRESS_TIMEOUT`. Clean map restart restored the kill step and advanced persisted progress from 6 to 7. Character-server restart reconciled revision 12 and retained progress. The helper test rejected a stale movement token. Clean shutdown reported no memory leak.

### Final Course A regression and stop result

The final Course A run on the roaming-enabled binary loaded successfully and passed the former `equipmentPolicy` rejection point at sequence start. It reached step 40, Quest 7129, and advanced Condor 1009 from 0 to 5 of 10. Multiple remaining matching targets within scan range 60 were repeatedly rejected as `UNREACHABLE`; no further authoritative progress occurred, and revision 62 failed with `KILL_MONSTER_NO_PROGRESS_TIMEOUT`.

This final regression is `FAIL`. Course A has no `searchPolicy`, so the new roaming path was not active for this legacy sequence. In accordance with the task stop gate, no further executor or Course A sequence change was made and Haunted E2E was not resumed. Phase 2 remains `NO_GO`. The blocker is a data-contract decision for legacy Course A kill steps: either explicitly opt those steps into the generic bounded search policy and re-run the full regression, or provide equivalent bounded target-reacquisition semantics through a separately reviewed generic default.

The cumulative patch applies cleanly to a fresh detached `e985006171d2eb320ee512a653f4c83aea3d81b6` worktree. Reproduced C++ content matches the materialized integration source after line-ending normalization. Patch SHA-256 is `5D9CFFBAD6F66A22A64CB79447FCFB381F5B045D0F822318409C3A3B9FACEDB7`.
