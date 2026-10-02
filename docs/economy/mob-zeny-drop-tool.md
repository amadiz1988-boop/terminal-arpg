# CI-824 怪物掉落轉 Zeny 批次工具

狀態：工具、規則、測試與隔離輸出完成。預設輸出格式為 Design B（inline），只能由 G8L-105
Design B 原生版本載入；canonical 2c111748 與目前 Production 都不能載入。

    APPLICABLE_TO_CURRENT_NATIVE = NO
    DEFAULT_FORMAT = inline（Design B，Project Control 2026-10-03 選定）
    FALLBACK_FORMAT = sidecar（Design A，--format sidecar）
    NATIVE_RUNTIME_SUPPORT = DESIGN_B_SOURCE_CANDIDATE（未部署）
    PRODUCTION_TOUCHED = NO

## Design B inline 格式（預設）

規則 1.1.0 的轉換與保留判定不變，格式只影響輸出方式。每一筆轉換的普通掉落直接改寫成：

    - Zeny: <有效售價> # CI824-ZENY CI824-<怪物ID>-<來源位置>
      Index: <原 Index，有才保留>
      Rate: <原 Rate>
      SourceItem: <原道具 AegisName>

- 一列掉落仍是一次抽獎、一個結果。保留的列（卡片、NoSell、售價 0、精煉材料、Rate < 100 的
  Weapon／Armor／PetArmor／ShadowGear）原樣不動。
- SourceItem 為必填，只在伺服器載入時解析，用來沿用來源道具的倍率分類與 mob_item_ratio；
  擊殺時不查表、不查價。
- StealProtected、RandomOptionGroup 只屬於道具列；轉換列移除這兩行，原值寫入 provenance。
- 不產生 mob_zeny_drop.yml。輸出改為 inline-zeny-provenance.jsonl，逐列對應怪物、來源位置、
  來源道具、原 Rate、售價與輸出行號，執行期不讀取。
- verify 以 manifest 逐區塊重建候選檔並逐位元比對，再解析前後兩份 mob_db 逐列比對：
  轉換列一對一、保留列完全相同、不得出現同時有 Item 與 Zeny 或兩者皆無的列。
- restore 以 manifest 反向套用區塊，結果須等於來源雜湊；CRLF 依原檔保留。

舊的 sidecar 輸出（manifest 沒有 format 欄位）仍以 sidecar 規則驗證。

## 檔案

| 路徑 | 用途 |
| --- | --- |
| scripts/mob-zeny-drop.mjs | 命令列入口（plan、emit、verify、restore） |
| scripts/mob-zeny-drop/rules.v1.json | 規則設定，版本 1.1.0，雜湊寫入 manifest |
| docs/economy/mob-zeny-drop-native-slice-v1.md | 原生下一段實作規格（尚未實作） |
| scripts/mob-zeny-drop/rathena-yaml.mjs | rAthena YAML 嚴格子集解析器，遇到不支援語法即停止 |
| scripts/mob-zeny-drop/effective-db.mjs | 依原生載入語意重建有效 item_db／mob_db |
| scripts/mob-zeny-drop/engine.mjs | 規則判定、Zeny 清單、隔離輸出、驗證、還原 |
| scripts/test-mob-zeny-drop.mjs | 測試（node --test） |

## 指令

    # 1. dry-run（預設，唯讀）：統計、波利與邪惡箱對照
    node scripts/mob-zeny-drop.mjs plan --rathena-root C:/Users/Administrator/source/ghost-island-rathena

    # 2. 隔離輸出：目錄必須尚不存在；來源樹不會被寫入
    node scripts/mob-zeny-drop.mjs emit --rathena-root C:/Users/Administrator/source/ghost-island-rathena --out outputs/ci-824-mob-zeny-drop/<run-name>

    # 3. 安全還原：預設只預覽；加 --execute 才寫入。先核對輸出雜湊，被改過就回報 CONFLICT
    node scripts/mob-zeny-drop.mjs restore --manifest outputs/ci-824-mob-zeny-drop/<run-name>/manifest.json --execute

    # 驗證既有輸出（雜湊、逐行對照、Zeny 一對一、重算一致）
    node scripts/mob-zeny-drop.mjs verify --out outputs/ci-824-mob-zeny-drop/<run-name>

    # 容量預檢（AGENTS.md Storage Growth Containment）
    node scripts/mob-zeny-drop.mjs plan --storage-plan <plan.json> --out <dir> --owner <owner>
    node scripts/storage-budget-guard.mjs --plan <plan.json>

選項：--import-dir 指定 db/import 覆寫層目錄（例如以唯讀方式讀 Production 的覆寫檔）；
--rules 指定規則檔；--sample 指定對照怪物 ID（預設 1002,1191）；plan --report 另存完整報告。
結束碼：0 成功或 UP_TO_DATE；2 BLOCKED／驗證失敗；3 CONFLICT。

## 來源與載入順序

工具依原生程式碼重建有效資料，所有指標以 ghost-island-rathena 2c111748 為準。

- 載入順序：db/item_db.yml → Footer Imports（RENEWAL 編譯時略過 Prerenewal）→ db/re/item_db.yml →
  usable、equip、etc → db/import/item_db.yml。每個檔案先處理 Body 再處理 Imports。mob_db 同理。
  RENEWAL 由 src/config/renewal.hpp 判定。
- 價格（itemdb.cpp ItemDatabase::parseBodyNode 與 loadingFinished）：明確 Sell 優先，Sell=0 也算；
  只有 Buy 時 Sell=Buy/2 整數截斷；只有 Sell 時 Buy=Sell×2；Buy/124 < Sell/75 時 Sell 改為 1；
  超過 MAX_ZENY 截斷。hasPriceValue 在每次解析同一道具時都會重設，所以 import 覆寫若沒有寫價格欄位，
  該道具的衍生售價會變成 0。
- 出售限制：Trade.NoSell；import 只覆寫有寫出的欄位。
- 類型：Type 以 script_get_constant 解析，不分大小寫；DelayConsume 在載入結束時改為 Usable。
- 掉落：MobDatabase::parseDropNode。Index 等於目前長度時新增，小於時覆蓋，大於時略過；
  沒有 Index 時超過 MAX_MOB_DROP=10 筆略過；找不到道具時略過；Rate 必須是 1..10000，
  否則整隻怪物條目載入失敗。
- 倍率分類（mob.cpp，載入結束時）：Treasure 種族群組 → treasure；否則依道具類型分 heal、use
  （Usable、Cash）、equip（Weapon、Armor、PetArmor）、card、common，再依 Mvp／Boss 選擇對應倍率；
  mob_item_ratio 可針對道具覆寫倍率。Class Event 帶 MD_FIXEDITEMDROP。

重複鍵：原生 rapidyaml 取第一個值。工具記錄重複鍵，受影響的道具或怪物一律保留並列入報告。

## 兩種覆寫層

db/import 被 rAthena .gitignore 排除，內容不在 Git。2026-10-03 比對結果：

| 檔案 | 原生來源樹 | Production |
| --- | --- | --- |
| db/re/*.yml、db/item_db.yml、db/mob_db.yml、mob_item_ratio、drops.conf | 相同 | 相同 |
| db/import/item_db.yml | 沒有 Body | 601 蝴蝶翅膀、602 蒼蠅翅膀設 NoSell 並只覆寫 Trade 等欄位 |

因此 Production 覆寫層下，601／602 同時為 NoSell 與有效售價 0，掉落保留。

Project Control 決定（CI824 decision 1）：正式輸入以 ghost-island-rathena@2c111748 的來源語意為準，
包含該樹的 db/import。Production 未追蹤的 db/import/item_db.yml 只作比對與稽核證據
（REFERENCE_ONLY，SOURCE_AUTHORITY = NO），不得產生 release candidate。

## 規則 v1.1.0

只處理 mob_db 的 Drops。MvpDrops、偷竊、技能或裝備追加掉落、怪物撿取物品、地圖掉落與腳本
發放不在範圍內。

保留（原道具與原 Rate 不變，不產生 Zeny），全部成立的理由都會列出：

| 理由 | 條件 |
| --- | --- |
| UNRESOLVED_MOB／UNRESOLVED_ENTRY／UNRESOLVED_ITEM | 資料無法解析、重複鍵、未知類型、價格越界 |
| NOT_LOADED_BY_NATIVE | 原生載入時本來就會略過的條目（例如 Index 斷層、找不到道具） |
| DISABLED_RATE_ZERO | 來源 Rate=0 |
| CARD | Type Card |
| RARE_EQUIPMENT | Type Weapon、Armor（飾品屬 Armor）、PetArmor、ShadowGear，來源 Rate < 100；Rate=100 不受保護 |
| NO_SELL | 有效 Trade.NoSell |
| SELL_ZERO | 有效 NPC 售價 0 |
| PROTECTED_REFINE_MATERIAL | 756 Oridecon_Stone、757 Elunium_Stone、984 Oridecon、985 Elunium（ID 與 AegisName 都需相符，否則整批 BLOCKED） |

其他條目轉換：原道具紀錄的 Rate 改為 0，行尾加上 CI824-ZENY 標記；另產生一筆 Zeny 紀錄，
Amount 為有效售價，Rate 為來源 Rate。同一怪物的重複道具各自獨立，ID 為 CI824-<怪物ID>-<來源位置>。

## 輸出

    outputs/ci-824-mob-zeny-drop/<run-name>/
      manifest.json                    來源 commit、檔案雜湊、規則版本、每筆原始行與輸出行、輸出雜湊
      entries.jsonl                    每筆普通掉落的判定、理由、售價推導
      report.json                      統計、保留分類、待確認、問題清單、對照樣本
      rathena/db/re/mob_db.yml         候選 mob_db，只有被轉換的 Rate 行不同
      rathena/db/re/mob_zeny_drop.yml  MOB_ZENY_DROP_DB v1 Zeny 掉落清單

安全機制：輸出目錄必須是新目錄，且不能與來源樹重疊或位於 Production；先寫入暫存目錄，改名前
再次核對來源雜湊。同一計畫重跑回報 UP_TO_DATE；輸出被改過回報 CONFLICT；來源或規則改變時拒絕
覆蓋舊目錄。來源含 CI824-ZENY 標記時拒絕再次轉換。

## 原生執行契約（尚未實作）

現況缺口：

1. 目前 asUInt16Rate 拒絕 Rate 0，會讓整隻怪物條目載入失敗。候選 mob_db 不能直接使用。
2. 沒有 MOB_ZENY_DROP_DB 載入器。
3. mob_dead 沒有發放 Zeny 的分支。

未來原生層需要支援：

- 載入：普通 Drops 接受 Rate 0 並在套用倍率與最低掉率前略過，避免 item_drop_*_min 把 0% 拉高。
- Zeny 清單：以 Mob（AegisName）與 SourcePosition 對應原掉落；SourceItem／SourceItemId 必須等於
  候選 mob_db 該位置且 Rate 為 0 的道具，不符則拒絕載入。Amount 1..MAX_ZENY。
- 機率：套用來源道具原本的倍率分類（ItemRateClass、MobTier、該道具的 mob_item_ratio、
  drop_rateincrease、logarithmic_drops、最低／最高掉率），擊殺時沿用 mob_getdroprate 的
  LUK、VIP、加成、懲罰與 MD_FIXEDITEMDROP 規則。每筆 Zeny 條目獨立抽獎。
- 擊殺時不查售價、不掃背包、不模擬商店，也不交由 Web／OpenKore 轉換；金額在載入時固定。
- 一筆原掉落最多產生一次獎勵；道具與 Zeny 不可同時發放。
- 歸屬：沿用原掉落的歸屬與組隊分配規則，不直接交給最後一擊者；分配規則需另行驗證。
- 入帳：同一擊殺、同一收款人可在分配確定後合併；需處理整數溢位、MAX_ZENY 上限與入帳失敗，
  不可靜默吞錢。
- 待決定的副作用：偷竊（TF_STEAL）讀同一份 Drops，轉換後該道具不能再被偷；rare_drop_announce、
  自動拾取、Bubble Gum 類加成是否適用於 Zeny。Zeny 公告不在 v1 範圍。

規則版本紀錄：1.0.0 將 PetArmor／ShadowGear 列為待決定；1.1.0 依 CI824 decision 2 併入裝備保留規則。
倍率分類維持原生語意（ShadowGear 仍屬 common 倍率），不受保留規則影響。

## 已知限制

- 工具不執行原生程式，以原始碼語意重建；與原生 dump 的逐筆比對尚未進行。
- 只處理 renewal 與目前出現的 YAML 語法；遇到其他語法會整批停止。
- import 覆寫層若含怪物 Drops，v1 回報 BLOCKED（IMPORT_OVERLAY_DROPS_UNSUPPORTED_V1）。
