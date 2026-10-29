# G8L-125 Web 交易對接 V1

接續 `700d4e1cccdfd362c3eada234f4340def87f25e3`，無部署。規格以 `C:/Users/Administrator/.codex/gacha-final-spec.md` 頂部 2026-10-15 00:04／00:12 定案為準，Native 單格扣卡契約來自 `4d0d77b6ae66ed31521fc1c108752f531dea6ea3` 的 `docs/contracts/g8l125-gacha-native-storage-payout.md`。Native 的政策修正由另一窗維護，未提交內容不作已接受版本。

## 通道與停用邊界

登入後 POST /api/gacha/draw、POST /api/gacha/redeem，沿 queueOwnershipCommand → persistent_agent_command → 單一 Native process_commands。HTTP 202 表示入列；GET /api/gacha/commands/:commandId 與原 ownership command GET 都讀原 row/result_json。UUID、角色、action、expectedRevision 及固定順序 payload 形成原有 SHA-256；相同 UUID 相同內容讀原 row，變更內容回 idempotency_conflict。重送已存在指令先讀原 row，無需重新取得地圖 admission；新指令必須有 fresh=true、map=g8l_hub 及 Native admission。

Web 旗標 GACHA_TRANSACTIONS_ENABLED 僅字串 true 開啟，預設關閉。Native 另有 PERSISTENT_AGENT_GACHA_ENABLED=1。`readGachaEntry` 的 `readNative` 預設回 null；現行 Dashboard 已透過 `readGachaNativeModel` 接入 wallet／prices／admission 讀模型。開旗標仍須通過角色身分、世界樹位置、freshness 與 Native admission；卡池、背包、receipt 與環境變數都不能單獨建立 Native admission。

G8L-171 公告修正：LIVE 抽取與兌換各自讀取 `/api/gacha` 的 `available`、`reason` 及 `native.admission.service_gacha_draw`／`service_gacha_redeem`。抽取另讀選定機台的 `available`、`reason`／`tenReason`；可用時清除停用公告，缺少訊號顯示狀態待同步。Pending 僅限制新指令，不代表服務停用。Web 未使用 `decisionSource` 決定可用性；`GACHA_COSTUME_LOCKED` 僅在機台實際不可用且 API 回傳該原因時顯示。離線測試重播真實 render 函式，覆蓋全開、全關、雙向部分開放、服飾解鎖與貨幣不足。此為來源修正，部署及正式 Browser／Player 驗收未執行。

Draw 精確 payload：machineId、drawCount（1／10）、poolVersion（g8l125-pools-v3）、非零 inventoryGeneration。Redeem 保留 legacy placeholder 供舊指令讀回；新 UI 傳單一來源格位：inventoryGeneration、source、itemId、amount（1～50）、itemIdentity，再帶 inventoryIndex 或 storageIndex／storageGeneration。Web 拒絕額外價格、獎品、結果欄位。Native 再核 resident／account／revision／generation／實際位置／live freshness。

來源為 inventory／storage，倉庫卡片直接扣用。清單沿 `dashboard/card-synthesis-pools.json` 的 709 張：NORMAL 592／BOSS 60／MVP 57；顯示比例 1／10／50。`GACHA_POLICY` 記錄 60000、1～50 張、無每日與每週上限、已鑲卡裝備／綁定／租借排除。前端由同帳號 `/api/kafra` 的 consistent snapshot 選格位，Native 再決定資格、容量、幣額及扣卡／發幣；Web 不先領卡或組合兩筆交易。預覽十抽逐抽累計跨 70／140 級距，週一 00:00 台灣時間重置；LIVE 不計算應付價格。

收據 schema=g8l125-gacha-receipt/1。REJECTED 需 mutated=false／currencyDelta=0；REDEEM 的 CONFIRMED 驗扣卡量、發幣量、前後餘額、generation 與兩筆 N 類 picklog，再核同 UUID、account／character／revision、完整巢狀 itemIdentity、原 payload。最後從 `/api/kafra` 核對庫存 generation、倉庫 generation、來源餘量與 60000 餘額，才清除 pending 並顯示兌換完成。ACCEPTED／UNCERTAIN 跨 reload 保留，禁止重送及普通 REJECTED 解鎖。G8L-235 接入 DRAW 成功契約：核扣幣、逐抽價格總和、週計數與 generation；保存送出前 Native inventory，刷新 /api/gacha 後核 exact slot identity 與獎品增量，再清 pending、更新錢包並由原 reveal 顯示 Native rewards。

LIVE 錢包／價格／計數只顯示 Native 欄位，缺值顯示待同步；Preview 數據與抽獎只在本地 preview 分支。Native 決定兌換比例和成功結果。瀏覽器 sessionStorage 保留原 UUID／revision／payload，網路逾時及 reload 讀回同一指令；改動 pending 意圖先回待確認。

## 29 件能力時裝參考清單

來源為私有 ROIMG/gacha-lucky-gods/pools.json。schemaVersion=1；Native 參考 poolVersion=g8l125-pools-v3；原檔 bytes=140579；SHA-256=ded8ffdfaf06dc8f99b8aaea6cf19e8c93aa3bdb8ce0f4a1bb7294d5bd801813。本文件僅記錄 ID／等級／評分，無圖片、整份時裝池或啟用決策。A 9 件、B 9 件、C 11 件。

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

歷史 seed=20261009 的 RNG 類型與原始 shuffle ordering 未記錄，【資料不足，無法確認】。採最終 pools.json 的 exact manifest 成員，無須重建該 RNG；六台的執行器與 admission 未交付時持續停用。

## 工程缺口

G8L-235 將 /api/gacha GET 與 queue admission 同接 persistent_agent_live_gacha。SQL server 時鐘核 0 至 15000ms 年齡與台灣週界，並與 Native owner／live status／live character／inventory 核身分、revision、generation 與 wallet。單抽／十連依各自 Native admission 開啟，Native 另發布 draw／redeem 頂層准入。Source／offline fixture 不代表部署或 Player 驗收。背包容量沿 Native 既有預檢與拒絕規則；私有池沿 SHA-256 `ded8ffdfaf06dc8f99b8aaea6cf19e8c93aa3bdb8ce0f4a1bb7294d5bd801813`，不重新選池或改獎品。

#25 唯讀查證：此 Web main 未含 ops/ro-stack/auction-service.mjs；無法確認舊文件所述 NoAuction 行為，維持 UNKNOWN，修正另開卡。#26 屬 Native run。#27 精鍊 UI 不在範圍。#28 測試貨幣由 GM 另發給測試帳號並記 CONTROL_LOG；本 run 不操作正式機。

## 重用與驗證邊界

OPENKORE_REFERENCE_REQUIRED=YES；REFERENCE_GATE=PASS（本批 transport scope）。已比較 pinned OpenKore 51de1ddfc4449ae5217f6886de702f87ca934030 INVENTORY／SHOP_BUY／STORAGE、docs/reference-mining/topics/item-loot-inventory-storage-weight.md 與 supply.md 的觀測／確認／失敗邊界；rAthena pc_additem 與 PA service_result_json 保留結果權威。分類 ADAPT：原有 queue/hash/readback，Web 不改物品或餘額，停用與未知回覆保留原意圖。GHOST_ISLAND_OPTIMIZATION_REVIEWED=YES，OPTIMIZATION_APPLIED=NO_NOT_NEEDED。無新 dependency 或 OpenKore runtime。

本地 SQL/HTTP fixture 驗 transport、拒絕、冪等、併發 INSERT IGNORE、逾時／reload；Browser fixture 驗桌機與手機選卡、50 張邊界、CONFIRMED 正確文字與讀回、UNCERTAIN 重新整理保留。fixture 不代表 Native runtime、資料庫 durability、picklog 或玩家交易成功。Native live 成功路徑、crash atomicity、LIVE_ACCEPTANCE 與 Production 皆未驗收，PRODUCT_DONE=NO。

2026-10-14 本地驗證（程式碼 522f8a73）：Vitest 133/133、gacha-web 6/6、route/client 5/5，結構／scenario planner 通過。完整 KRM 610 項：本地 607 PASS／2 FAIL／1 SKIP；固定 main 1fa61ab1 為 609 PASS／0 FAIL／1 SKIP。兩項本批差異為 tooling-only continuation self-check 與 HP60-shaped rehearsal，皆因本批 runtime 差異正確回 NOT_TOOLING／REHEARSAL_REAL_DIFF_NOT_TOOLING，NO_FIX，保留發布門檻。Lint／types 錯誤與 main 同文；canonical offline 同樣五項失敗（缺技能素材、Native 舊 supply 斷言、Admin fixture 變數未定義），NO_FIX，超出範圍。ALL_LOCAL_CHECKS_PASS=NO；玩家體驗量測 NOT_MEASURED。日誌及逐項結果保留本地 RESULT.md 與 .g125-evidence，未納入 Git。
