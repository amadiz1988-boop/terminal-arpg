# G8L-125 Web 交易路由基礎 V1

本地來源基礎，無部署。規格依 world-tree-gacha-v1-report.md §6、card-gacha-currency-design-v1.md 及 2026-10-14 19:43 裁定。Native 契約採本批 persistent_agent_gacha.hpp 與 conf/persistent_agent_commands.json。

## 通道與停用邊界

登入後 POST /api/gacha/draw、POST /api/gacha/redeem，沿 queueOwnershipCommand → persistent_agent_command → 單一 Native process_commands。HTTP 202 表示入列；GET /api/gacha/commands/:commandId 與原 ownership command GET 都讀原 row/result_json。UUID、角色、action、expectedRevision 及固定順序 payload 形成原有 SHA-256；相同 UUID 相同內容讀原 row，變更內容回 idempotency_conflict。重送已存在指令先讀原 row，無需重新取得地圖 admission；新指令必須有 fresh=true、map=g8l_hub 及 Native admission。

Web 旗標 GACHA_TRANSACTIONS_ENABLED 僅字串 true 開啟，預設關閉。Native 另有 PERSISTENT_AGENT_GACHA_ENABLED=1 與 policy_ready=false 硬鎖。Native 本批未提供可用的 wallet/prices/admission 讀模型，readGachaEntry 的預設 readNative 回 null，故 Web 即使開旗標仍 available=false。不得以背包、自訂數值、舊 receipt 或 Web 環境變數製造 Native availability。未來補 Native snapshot adapter 後才能開放，需另驗收。

Draw 精確 payload：machineId、drawCount（1／10）、poolVersion（g8l125-pools-v1）、非零 inventoryGeneration。Redeem 精確 payload 只有非零 inventoryGeneration；不接受扣卡／batch／背包或倉庫來源欄位。Web 拒絕額外價格、獎品、結果欄位。Native 再核 resident／account／revision／generation／實際位置／live freshness。

2026-10-14 21:23 使用者裁定：兌換卡片可直接從倉庫扣用，不必先領到背包；來源政策已確認為 inventory／storage，記錄於 [QUESTIONS.md](QUESTIONS.md) 與 `GACHA_REDEEM_SOURCES`。這是來源政策，實際兌換仍 BLOCKED：Native `persistent_agent_gacha.hpp::request_valid` 只接受 generation placeholder，`policy_ready=false`，沒有扣卡／發幣 executor 或成功收據。倉庫 item identity／index／generation、帳號 scope、原子扣卡與發幣、before/after 權威讀回需由 Native 契約提供；Web 不先領卡、不自行改倉庫或組合兩筆交易。已插卡裝備、可兌卡片清單、批次與比例仍未裁定。

收據 schema=g8l125-gacha-receipt/1、operation=GACHA_DRAW／GACHA_REDEEM。本批只接受 REJECTED、mutated=false、currencyDelta=0 與空 prices/rewards，逐一核對 command、account、character、resultingRevision 與 status。confirmedAt 在拒絕上表示終態時間。Native 貨幣候選 ID=60000，Web 不發貨幣。CONFIRMED 的成功收據、庫存與餘額權威讀回契約尚未實作，UI 不呈現成功。

LIVE 錢包／價格／計數只顯示 Native 欄位，缺值顯示待同步；Preview 數據與抽獎只在本地 preview 分支。Native 決定兌換比例和成功結果。瀏覽器 sessionStorage 保留原 UUID／revision／payload，網路逾時及 reload 讀回同一指令；改動 pending 意圖先回待確認。

## 29 件能力時裝參考清單

來源為私有 ROIMG/gacha-lucky-gods/pools.json。schemaVersion=1；Native 參考 poolVersion=g8l125-pools-v1；原檔 bytes=107855；SHA-256=ea021868d4e828e359c2bdbc04db498c3abe1f159f3ba9fcd531ea31f0e98cf9。本文件僅記錄 ID／等級／評分，無圖片、整份時裝池或啟用決策。A 9 件、B 9 件、C 11 件。

| 道具 ID | 等級 | 評分 |
|---|---|---|
| 19538 | A | 15 |
| 19599 | A | 15 |
| 19627 | A | 30 |
| 19779 | A | 20 |
| 19919 | A | 20 |
| 19976 | A | 28 |
| 19982 | A | 20 |
| 31319 | A | 20 |
| 31320 | A | 31 |
| 19529 | B | 8 |
| 19539 | B | 10 |
| 19675 | B | 10 |
| 19733 | B | 10 |
| 19764 | B | 10 |
| 19856 | B | 8 |
| 19917 | B | 8 |
| 19920 | B | 10 |
| 31262 | B | 10 |
| 19542 | C | 4 |
| 19555 | C | 4 |
| 19556 | C | 4 |
| 19569 | C | 4 |
| 19683 | C | 5 |
| 19686 | C | 5 |
| 19742 | C | 1 |
| 19918 | C | 6 |
| 20010 | C | 5（權重反推） |
| 20762 | C | 5（權重反推） |
| 31195 | C | 7 |

20010 與 20762 的說明沒有直接列分數；表中 5 依已記錄規則「權重=100/評分」及兩筆 weight=20 反推，不代表重新評估套裝強度。其餘分數逐筆取 pools.shared[].e 的評分文字，避免從四捨五入權重反算。

## 頭上 A／B 分配演算法

採 manifest-passthrough：先核 exact pools.json SHA-256 與 schemaVersion，再按 machines.head_top_a／head_top_b 的 D、E 陣列原順序讀 item.id，保留所屬機台和級別，不重新排序或洗牌。Native 與 Web 對相同私有檔案讀相同 mapping。頭上 A：D=4、E=426；頭上 B：D=11、E=432。JSON.stringify({head_top_a:{D:ids,E:ids},head_top_b:{D:ids,E:ids}}) 以 UTF-8 計 SHA-256=000b8409f3ac9d1573cc4ecba2bf8d385493b18dd573ffc958c0636ee49035ec。這是派工 #16 的現成成員映射演算法，實作狀態為參考資料。

歷史 seed=20261009 的 RNG 類型與原始 shuffle ordering 未記錄，【資料不足，無法確認】。本批 Native 草稿同樣明示 UNKNOWN_SOURCE_NOT_RECORDED，不宣稱重建該 RNG。TODO(G8L-125 待使用者裁定 #15)：有效六台內容／版本未定，整份時裝池維持停用。

## 待裁定

- TODO(G8L-125 待使用者裁定 #2)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #5)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #6)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #7)：背包／倉庫來源已裁定；已插卡裝備政策維持 null，Native policy hard-lock。
- TODO(G8L-125 待使用者裁定 #8)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #9)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #10)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #12)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #14)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #15)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #17)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。
- TODO(G8L-125 待使用者裁定 #19)：gacha-transaction.mjs 對應 null placeholder，Native policy hard-lock；不採用舊 preview 的數值或內容。

#25 唯讀查證：此 Web main 未含 ops/ro-stack/auction-service.mjs；無法確認舊文件所述 NoAuction 行為，維持 UNKNOWN，修正另開卡。#26 屬 Native run。#27 精鍊 UI 不在範圍。#28 測試貨幣由 GM 另發給測試帳號並記 CONTROL_LOG；本 run 不操作正式機。

## 重用與驗證邊界

OPENKORE_REFERENCE_REQUIRED=YES；REFERENCE_GATE=PASS（本批 transport scope）。已比較 pinned OpenKore 51de1ddfc4449ae5217f6886de702f87ca934030 INVENTORY／SHOP_BUY／STORAGE、docs/reference-mining/topics/item-loot-inventory-storage-weight.md 與 supply.md 的觀測／確認／失敗邊界；rAthena pc_additem 與 PA service_result_json 保留結果權威。分類 ADAPT：原有 queue/hash/readback，Web 不改物品或餘額，停用與未知回覆保留原意圖。GHOST_ISLAND_OPTIMIZATION_REVIEWED=YES，OPTIMIZATION_APPLIED=NO_NOT_NEEDED。無新 dependency 或 OpenKore runtime。

本地 SQL/HTTP fixture 驗 transport、拒絕、冪等、併發 INSERT IGNORE、逾時／reload；fixture 不代表 Native runtime、資料庫 durability、picklog 或玩家交易成功。Native 成功路徑、crash atomicity、LIVE_ACCEPTANCE、BROWSER_UI、Production 皆未驗收，PRODUCT_DONE=NO。

2026-10-14 本地驗證（程式碼 522f8a73）：Vitest 133/133、gacha-web 6/6、route/client 5/5，結構／scenario planner 通過。完整 KRM 610 項：本地 607 PASS／2 FAIL／1 SKIP；固定 main 1fa61ab1 為 609 PASS／0 FAIL／1 SKIP。兩項本批差異為 tooling-only continuation self-check 與 HP60-shaped rehearsal，皆因本批 runtime 差異正確回 NOT_TOOLING／REHEARSAL_REAL_DIFF_NOT_TOOLING，NO_FIX，保留發布門檻。Lint／types 錯誤與 main 同文；canonical offline 同樣五項失敗（缺技能素材、Native 舊 supply 斷言、Admin fixture 變數未定義），NO_FIX，超出範圍。ALL_LOCAL_CHECKS_PASS=NO；玩家體驗量測 NOT_MEASURED。日誌及逐項結果保留本地 RESULT.md 與 .g125-evidence，未納入 Git。
