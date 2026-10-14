# G8L-193 掛機循環修正

本次依 g191-193-fix2-run/PROMPT.md 與 PR #64 的 review 修正。Web 沿用 G8L-191 既有遠端分支；Native 拆為 G8L-191 與堆疊在其上的 G8L-193，兩條 Native 分支只提交本機。Production 寫入、部署、重啟及合併均未執行。前輪歷史證據保留於 afk-loop-fix-run/RESULT.md。

## 來源與範圍

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_ATLAS_SEARCHED = YES
RATHENA_ATLAS_SEARCHED = YES
PROJECT_LAST_GOOD_CHECKED = YES
CURRENT_PA_CHECKED = YES
OPENKORE_REFERENCE_INHERITED = YES
REFERENCE_DOSSIER = docs/debugging/g8l-191-stuck-farm-recovery.md；docs/openkore-reference/supply.md；docs/reference-mining/topics/reconnect-session-character-lifecycle.md
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_ATLAS_TOPIC = SHOP_BUY／STORAGE／SUPPLY_AUTOMATION／WEIGHT_THRESHOLDS／RECONNECT
OPENKORE_REFERENCE_SYMBOLS = buyAuto／storageAuto／shouldUseWarpToSaveMapForBuyOrSell／Network::connect
OPENKORE_CONFIG_KEYS = buyAuto／storageAuto／lockMap／saveMap_warpToBuyOrSell／reconnectDelay
OPENKORE_LAST_GOOD_BEHAVIOR = 保留原掛機目標；服務交易由伺服器裁定；失敗有界重試與 backoff；重連後核對世界狀態再恢復意圖
OPENKORE_BEHAVIOR_COMPARED = YES
RATHENA_AUTHORITY_CHECKED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES，部分購藥依本次使用者決策；免費旅費候選依10:45退休
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED
REUSE_CLASSIFICATION = ADAPT／REGRESSION_RESTORE
OPENKORE_REFERENCE_GATE = PASS，施工前來源比較；真實玩家結果另行驗收

Renewal 使用 src/config/renewal.hpp 的 RENEWAL；現行入口為 Web → SERVER_AGENT／PA → rAthena。重用 npc_buylist、原商店價格與折扣、storage_storageadd、pc_setpos、既有 revision CAS、Farm Restore 及 canonical relocation coordinator。保留原掛機圖、角色身份、旅費、冷卻、等級限制與交易回執。OpenKore 僅作歷史參考。

範圍限定為 H1、重試上限、revision/stage、deferred 持久化、存倉拒絕，以及已授權的道具群組。HP 80% 門檻由 G8L-196 owner 處理。沿用正常費用及容量權威。

## 修正與處置

| Finding | 處置 | 最小修正與界線 |
| --- | --- | --- |
| H1 重啟交易階段 | FIX_MINIMAL | STORING／SELLING_AND_BUYING 以現行 Native 背包、商店價格及旅費讀回；需求已滿足或零可負擔時恢復返場。未確定結果保存可接收 Stop／新指令的 BLOCKED，定時只讀回；不重送 NPC 交易。ARRIVED_PAID 沿用一次性付款 receipt；未驗證者保留原付款 stage 並讀回，禁止二次扣款。身份及 CAS 失敗仍維持安全隔離。 |
| H2 Native 任務分拆 | FIX_MINIMAL | 尚未推送的提交重新置於當次 origin/main，G8L-191 只含其切圖修復，G8L-193 接續 AFK；沒有改寫已推送歷史。Native 發布依 PROMPT 保留本機。 |
| M3 Native 超重 | FIX_MINIMAL，G8L-191 | weight 超過 maxWeight 時回 SUPPLY_REQUIRED，在付款與 warp 前進補給。 |
| M4／F5 無限重試 | FIX_MINIMAL | 同一 Native facts 最多三次，耗盡後保持五分鐘讀回等待，不重設 attempt；權威背包、Zeny、容量或政策變化才開始新一批。 |
| L5 revision | FIX_MINIMAL，Web | mayRetryFarmSwitch 比對有效 revision；新 revision 可替換耗盡意圖，無效 revision 拒絕。 |
| L6 stage | FIX_MINIMAL，Web | blockedSwitch 必須為 BLOCKED，RETURN_PENDING 仍保持 WORLD_MAP_BUSY。 |
| L7／F4 deferred | FIX_MINIMAL，Web | 發送前保存 characterId／revision／targetMap／attempts／retryAt；同 revision 六次上限跨程序重啟保留，新意圖可重試。 |
| 存倉拒絕 | FIX_MINIMAL | storage_storageadd 後背包與倉庫皆未改變，記錄被拒 ID、跳過並處理其他物品。返場採既有權威格數／重量安全條件；讀回部分不一致與 CAS 失敗仍阻擋。 |
| 道具規則 | FIX_MINIMAL，使用者 2026-10-14 11:11 台灣時間授權 | db/import/item_db.yml 只覆寫 601、602 與 Renewal Arrow／Bullet 共 52 ID：Weight=0、NoConsume=true；AFK storage 候選及執行均排除這些群組。現有 battle／skill 的 NoConsume 權威路徑沿用；Grenade、Shell 等未納入。完整 ID 列在 PR 及 run 的 NATIVE_PUSH_READY.md。 |
| F3 部分及零購藥 | NO_FIX，既有行為符合本次決策 | 新增回歸證明部分購藥、零可負擔返場均通過；保留現行返程費，不增加 SUPPLY_ZENY_INSUFFICIENT。 |
| HP 門檻與免費路徑 | NO_FIX | HP 屬 G8L-196；本次保留前輪免費傳送候選移除結果。 |
| base>66 旅費不足 | RETURN_TO_USER，DECISION_NEEDED | 現行付費返程資金不足維持 SUPPLY_RETURN_FUNDS_BLOCKED；本次沒有新增費用政策。 |
| 全套既有失敗 | NO_FIX | Native 十個入口在 e55725b6 的來源讀回比較均失敗；Web lint 九個錯誤的兩個檔案未修改。逐項原因及原始 log 列在本次 RESULT.md。 |

## 驗證

Web 相同測試修前 16 項中 3 FAIL，修後完整 npm test 9 檔 150 PASS；targeted 17 PASS，獨立 preflight 12 PASS。Native AFK 相同 38 項在 e55725b6 為 11 FAIL，修後 38 PASS；存倉拒絕 regression 修前 17 項中 1 FAIL，修後 17 PASS；G8L-191 指令 24 PASS。52 個 override 與原 Renewal subtype 集合精確相等。

Native 本機全套 49 入口初跑 38 PASS／11 FAIL；本次 storage-route fixture 缺少新 helper 的編譯問題已修正並重跑 17 PASS，其餘十個失敗為修前 baseline。最終結果為 39 入口 PASS／10 baseline FAIL，沒有宣稱全綠。兩個修改單元以 MSVC /Zs 檢查，不產生發布 binary。

所有上述結果屬 SOURCE／EXTRACTED_NATIVE_OFFLINE_DOUBLES。SQL、商店交易及 storage transport 為 double；H1 返程驗證只涵蓋現有服務函式的權威安全判斷及恢復分支，真實 NPC 交易、MariaDB durability 與 Navigation 未驗收。來源測試包含中途重啟模擬及無二次交易呼叫證據。

LIVE_ACCEPTANCE = NOT_RUN，真實補給循環 0/2；BROWSER_UI = NOT_RUN；首頁載入、主要 API p50/p95、操作反應與 long task／掉幀均 NOT_MEASURED。PRODUCT_DONE = NO。後續由中控先處理 Native slot／審查、exact release、rehearsal、部署與唯一 runtime 玩家驗收。
