# G104 卡片與倉庫延遲，第一批來源修正

基線：3316c7e3a8008951dde24f7b269cc5d3c62c3f23，G111b 產品來源候選。G111b 已套用，健康與正式驗收仍由 G111 負責，本文件不將它標為已接受基線。中控 durable 授權在 pc9-g31-next-admin-operation-package-20261004.md 的「PC player-visible latency acceleration authorized 20261007」。

範圍：卡片點擊回饋及倉庫存取的可避免等待。驗收為同條件前後比較、保留交易收據與雙向讀回、連點只送一筆。問題等級：正確。最小解：操作開始立即提示核對中，交易未確認且無 receipt 時省去倉庫讀回。預估 4～8 檔，本批 9 檔含診斷登記與證據摘要。Native、價格、冷卻、動畫內容及正式部署維持既有授權邊界。

## 實測與限制

證據根目錄：C:/Users/Administrator/Documents/Codex-Research/g104-latency-20261007/。

| 互動 | 類型／玩家等待 | 修正前 → 後 | 主要成本與處置 | 證據 |
| --- | --- | --- | --- | --- |
| 卡片確認點擊至首次 DOM 提示 | IMMEDIATE／是 | 桌機 805.8 → 2.0 ms，前後各 n=1；手機修正後 1.6 ms，n=1 | 最新資料讀取前未發出狀態；NOW_FIXABLE，立即 VALIDATING，不提前成功 | card-browser-measurement.json；card-mobile-feedback.jpg |
| 卡片確認點擊至已核對轉輪 DOM | INTERACTIVE／是 | 桌機 3143.2 → 3152.1 ms，各 n=1；手機修正後 3156.8 ms | 本批未改善完成等待；實際 authority 與投影成本待 live trace | 同上 |
| 倉庫存入／領出 | INTERACTIVE／是 | 每案 requests 7 → 5，projection 3 → 1；虛擬完成 3400 → 3000 ms | QUEUED/ACCEPTED 且無 receipt 時重複讀投影；NOW_FIXABLE | kafra-request-measurement.json |

卡片 Browser 使用 loopback fixture，每次卡片 GET 明定延遲 800ms；轉輪只在 fixture 收據及資料核對通過後出現。DOM observer 時戳不等於精確畫面呈現時戳。私有圖片未載入。倉庫使用相同每請求 200ms 虛擬成本與現行 polling 間隔，存入／領出各驗 1、5、10 次快速點擊，共 6 個決定性案例。這些值都不代表真實伺服器耗時。

p50／p95／p99：樣本不足；上述單次值同時為各組 observed max。冷／暖、public／local、trace off／on、click-to-authority、動畫最後完成：NOT_MEASURED。OpenKore dependency：兩個 controller 路徑無直接呼叫；本輪未驗正式 runtime count。

## 已實作與保留條件

- 卡片新 VALIDATING 提示在 await fresh read 前發出；busy 同步鎖住操作。fresh identity、inventory generation、revision、意圖比對及 pending-before-POST 均保留。1／5／10 連點只讀一次、送一次，核對期間零 POST。
- 倉庫只略過 QUEUED/ACCEPTED 且沒有 receipt 的投影讀取。帶 receipt、不確定、拒絕、CONFIRMED、錯誤後 reconciliation 均保留；確認後必須驗 receipt、revision、雙 generation 及 exact rows。
- 現有 polling 次數、間隔、退避與 timeout 不變。未新增 dependency、runtime、全量 refresh 或輪詢。
- 重用現有 card/Kafra contract、controller、fixture 及測試。參考既有 OpenKore inventory/storage dossier 的「命令接受不等於成功、結果由伺服器權威核對」；它的舊狀態記錄不能代表目前上線狀態。G106 93dbeeb4 仍在 CONFIRMED 時建立 reveal，本批相容，不納入該未部署分支。

## 驗證與後續

卡片直接測試 30 項 PASS，新增案例先 RED（沒有 VALIDATING）再 GREEN。倉庫 22 項 PASS，包含延遲 13 次投影、UNCERTAIN、雙 generation、revision 及快速連點。Browser 實際觀察修正前後提示、停用狀態、只送一筆與核對後轉輪，1280×720 及 390×844；倉庫 Browser 尚未執行。

NOW：本批兩項修正已做來源候選。下一步待 G111 釋放同一合法測試角色與 Browser 時段，先取得真實 baseline，逐段量測 authority／projection／DOM，針對最大等待作最小修正。
LATER：Merchant、Refine、其他服務須先證明共用瓶頸，尚未擴修。
AFTER_OPENKORE_EXIT：N/A，本批沒有 OpenKore transport 瓶頸證據。

| finding | 處置 | 理由 |
| --- | --- | --- |
| 卡片 fresh read 前無操作回饋 | FIX_MINIMAL | 直接測試及 Browser 重現 |
| 倉庫未確認即讀雙投影 | FIX_MINIMAL | 同條件 trace 重現兩次無助於終態的讀取 |
| 縮短所有 polling／提早轉輪 | NO_FIX | 缺正式分段耗時；任意改動增加負載或改變動畫／權威邊界 |
| 整段等待减半目標 | OPEN | 卡片完成等待未改善；倉庫只有 fixture 成本改善，正式效果未驗 |

PRODUCTION_TOUCHED = NO
LIVE_ACCEPTANCE = NOT_RUN; G111 exclusive test window
READY = SOURCE_CANDIDATE_ONLY
DONE = NO
