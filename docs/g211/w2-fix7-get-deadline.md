# W2 fix7 單次 GET 期限登記

STATUS = OFFLINE VERIFIED / PR REGISTRATION REQUIRED。fix7 單次 GET 與初始化恢復反例及關鍵行變異已完成；最終套件／獨審／推送結果見派工目錄 REPORT.md。以下是待中控同步至 PR 的逐項登記，不是 Browser／Native／正式環境驗收聲明。

日期：2026-10-18（台灣時間）。本分支尚無 `docs/g211/flow-registry.json`；依連線鐵律第 9 條的合併前規則，以下是供 PR 內文逐項列入的流程表。不得建立萬用略過或放寬 P-GUARD。這不是新增 API、SSE 或 Native frame。

## 流程與收尾

| 流程 | 實作入口 | 觸發／界線 |
|---|---|---|
| 轉蛋啟動目錄、抵達／手動重讀、原指令查看 | `poc/gacha-v1/app.js`、`poc/gacha-v1/gacha-client.mjs` | 原有一次 GET；同世代在途讀取合併；舊世代取消後不可共用舊 promise。錯誤有白話提示及一次手動重讀，不自行再次排程 |
| 拍賣／郵件開窗、重新整理、原指令查詢／確認後補讀 | `auction-client.mjs`、`poc/auction-v1/live-bootstrap.mjs`、`mail-panel.mjs` | 原有一次 GET；取消傳入 scope；timeout 保留已接受快照及原 pending；初讀失敗新增「重新讀取」按鈕，防連點、每次手動動作只再讀一次；timeout 不開 SSE，手動成功後才正常進場一次 |
| 精煉、卡片、商人、卡普拉、通用世界樹交易 | `refine-session.mjs`、`card-synthesis-session.mjs`、`merchant-ui.mjs`、`kafra-ui.mjs`、`world-tree/core.mjs` | 原有預設 GET transport；開窗／查看結果／既有終態補讀；detach 取消，HTTP error envelope 不變；timeout 不啟動 fallback 第二讀 |
| 轉蛋未初始化切頁／BFCache 返回 | `poc/gacha-v1/app.js:renderPages/pageshow` | 只顯示白話錯誤與手動按鈕；事件本身 0 GET／0 SSE 重開。缺 manifest、catalog、entry 或兌換 snapshot 時，由使用者按鈕讀一次；預覽頁不要求 LIVE 資料 |
| 轉蛋合成目錄失敗／Kafra 補讀失敗 | `poc/gacha-v1/app.js:loadGachaPage/refreshEntry/onService` | 目錄失敗不替換抽卡頁、不擋原 draw 指令查詢；兌換仍 fail closed 並有手動出口。Kafra 真失敗保留 recovery，僅有效同角色／帳號 readback 或手動成功讀可清除；取消／在途不冒稱失敗 |
| GET transport deadline | `http-read.mjs:readResponseJson` | 每次在途 GET 至多一個 12,000ms 單次 timer；涵蓋 headers 與 JSON body。timer 只 reject 與 abort，**不讀 API／DB、不重送、不輪詢**。成功、失敗、取消均清 timer/listener |

所有相對來源均位於 `ops/ro-stack/dashboard/`。通用世界樹 registry 目前未啟用，不能將其測試當成現行玩家入口驗收。沒有新增輪詢、focus/visibility/online 補讀、重訂閱、Native 命令或伺服器處理器。POST admission 與推送等待期限的既有語意不改：HTTP GET 逾時不等於 Native 拒絕，不清除原 commandId，不自動 POST。

## N=1000 負擔估算

- FACT（離線量測）：真 `createAuctionClient().refresh()` 入口、1,000 次卡住 headers／body 各一輪；改前 0/1000 結案，改後到合成的 12 秒 deadline 時 1000/1000 結案並 abort。各輪仍只有 1000 次 GET，逾時後新增 GET=0、POST=0，峰值 timer=1000、結束殘留 timer=0。完整原始數字見派工目錄 `get-measure-before.log`／`get-measure-after.log`。
- INFERENCE：每個在途讀取 O(1) timer/controller/listener；1,000 個同時單次讀取為 O(1000)，完成即移除，不新增常駐佇列、歷史補載或定時 SQL。轉蛋啟動原有 3 個 manifest 並行，因此 1,000 viewer 同時啟動可有 3,000 個在途 timer；無人開窗則 0 timer。一次手動 entry 重讀至多 2 GET（gacha＋條件 kafra）；bootstrap 本體手動重讀至多 6 GET（3 manifest、合成目錄、gacha、條件 kafra）。若另有原 pending，既有 queryPending 另讀原 command 一次；非過期的 CONFIRMED 既有結算最多再讀 gacha＋條件 kafra 兩次，因此含既有結果恢復的整個動作上限為 9 GET（不是 6）。catalog 失敗仍走原指令查詢；沒有 timeout 自動重試。
- INFERENCE：本修正的 SQL 增量=0、自動請求頻率增量=0、遊戲 JSON payload 增量=0。若原端點一次操作需要 Q 句 SQL、回 B bytes，1,000 個手動動作仍為既有的 1000×Q 句與 1000×B bytes，**Q/B 未量，不宣稱端點總 SQL 為 0**。merchant/kafra 的 cache:no-store 可能增加 HTTP header bytes，尚未量測。
- UNKNOWN／量測待補：真瀏覽器／Native p50、p95、long task、總 wire bytes、原端點 DB 句數。本任務禁止啟動 runtime；合成 clock 的 fixture 執行時間不是玩家延遲，也不代表 300ms／500ms 驗收通過。

## 範圍外盤點

`service-entry-session.mjs`／轉職真 UI／回世界樹已使用既有 12 秒 AbortController，本輪不宣稱其底層忽略 abort 情況已驗收。Dashboard 與 standalone 的 C8/C9 事件恢復讀取、拍賣偏好 GET、POST admission 永不返回不在本輪使用者單次 GET 修補範圍；不得描述成「全 Web GET 已有期限」。I-52 安全網問題由中控另案，沒有納入本修正。
