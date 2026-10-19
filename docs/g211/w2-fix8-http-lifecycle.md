# W2 fix8 HTTP 生命週期登記

日期：2026-10-18（台灣時間）。本分支沒有 `docs/g211/flow-registry.json`；依連線鐵律第 9 條，以下逐項供中控列入既有 PR 內文。沒有新增 API、SSE 類型、Native frame 或輪詢例外；不得用本文代替後續 P-GUARD 登記。

## 本次改動的流程

| 流程 | 入口（相對 `ops/ro-stack/dashboard/`） | 觸發與收尾 |
|---|---|---|
| 郵件重新開啟／手動整理恢復原指令 | `mail-panel.mjs:load`、`auction-client.mjs:reconcile/following` | 快照取得帳號＋角色後，以既有 `auction-command:<accountId>:<charId>` 找回原 commandId；無既有 observer 時讀該 ID 一次並接共用續等。有 observer 不搶走；畫面讀取不等待無期限的終態。不是新 ID，不 POST、不定時 GET。 |
| 轉蛋 POST headers＋JSON body 期限 | `poc/gacha-v1/gacha-client.mjs:submit`、`http-read.mjs:requestJson` | 沿用原 commandId/body；單次 12 秒 transport timer。成功、失敗、取消均清 timer/listener。timer 僅取消本地等候，不讀取、不重送、不清 pending。 |
| 轉蛋指令觀察與 HTTP 併入同一 bus | `poc/gacha-v1/app.js:liveTransaction` | 同步保存原 ID 後先註冊既有 `waitPastDeadline`，不等 POST。HTTP command 回覆與 push 走同一 monotone bus；既有 15 秒結果期限只放開忙碌並繼續等。終態或 scope 結束收尾，過期結果不播舊動畫。 |
| 接手失效 | `service-push.mjs:taken`、`poc/gacha-v1/app.js:refreshEntry/onTaken` | 現有 `taken` 事件取消 CommandTracking scopes 與轉蛋 live scope；writer 具有 `isCurrent`。舊 headers/body/catch 不可接管新 writer／UI。一般暫斷線不視為 takeover。 |
| 單次 JSON 回覆擁有者檢查 | `http-read.mjs:responseJson`、`state-write.mjs:stateFetch` | 請求開始捕捉 writer identity＋token，headers/body adoption 前檢查；caller scope 取消即結案，即使 transport 忽略 abort。409 clone body 晚回也只通知原 writer，不能通知下一位 writer。 |
| BFCache query 按鈕恢復 | `poc/gacha-v1/app.js:pageshow` | 已初始化時只重畫 UI；沒有 GET、POST、SSE 重開或新 timer。未初始化仍由明確手動操作恢復。 |
| 健康 SSE／BFCache 重複事件閘門 | `service-push.mjs:open` | 已有 stream 不重開；pagehide 真關閉後，pageshow 與 visibility 復原共用一次重新進場。健康 visibility 事件不送新 SUB。沿用既有退避，不新增 timer。 |
| 轉蛋明確 HTTP admission 拒絕 | `poc/gacha-v1/app.js:liveTransaction` | 400/401/403/404/422/429 結束本次 observer，顯示未受理；保留原 ID/body 供使用者明確查詢或原指令重試，不標期限、不自動重送、不偽造 Native 終態。其他含糊錯誤仍未定續等。 |
| 原指令快取角色隔離 | `state-delta.js:createCommandBus` | 既有 `seen` 改以 commandId＋charId 判 rank／去重，總上限仍64筆、既有TTL不變；wait／waitJoin／C8 pending只看觀察角色。錯角色即時列不進目前角色快取；join仍可依既有契約將錯收據明確結案。無新HTTP、timer、SQL或自動重試。 |
| 四服務 POST 期限 | `kafra-ui.mjs`、`merchant-ui.mjs`、`refine-session.mjs`、`card-synthesis-session.mjs` | 原 POST 經 `requestResponseJson`，單次 12 秒涵蓋 headers＋body，連結 controller detach signal。保留既有 HTTP envelope、商人 malformed JSON fallback；期限／取消保留 ID，Kafra 不因期限自動補 GET。POST 期限後 Kafra 接既有 observe，其餘接共用 follow（local QUEUED 只表示繼續等，不投 bus、不冒充 server ACK）；晚到 Native 終態正常結案，detach 取消 observer。 |

沒有改主畫面 `dashboard/app.js`，`g95-app-pin.mjs` 的主畫面 pin 不需改；改動的 `poc/gacha-v1/app.js` 不屬該 pin。沒有新增自動重試、focus/visibility/online 補讀、背壓重訂閱。

## N=1000 負擔估算

- INFERENCE：POST transport 每筆最多一個 timer、AbortController 與固定數量 listener；1000 筆同時在途為 O(1000)，完成／期限／取消後移除。無人操作則新增 timer=0、HTTP=0、SQL=0。沒有新增常駐歷史佇列。
- INFERENCE：1000 次 POST 仍為原來的 1000 次 HTTP 與原 payload；期限後新增 POST=0、GET=0，transport 修正本身 SQL 增量=0、JSON bytes 增量=0。這不是原端點總 SQL=0 的宣稱；端點的 Q 句／B bytes 未量，總量仍是原有 1000×Q／1000×B。
- INFERENCE：郵件原 pending 恢復在1000次明確開窗／手動整理、每人有待確認指令且尚無 observer 的情況，多至1000次已知 commandId 的一次 GET。若每次 command lookup 為 Qc 句、Bc bytes，增量上限為1000×Qc／1000×Bc；不是每秒1000次。已有 observer 或無 pending 則這項增量為0。既有終態需要的快照補讀不因期限觸發；其端點 SQL／bytes 尚未量。
- FACT，離線 N=1000 同條件 headers/body 永不回：改前基準 `1344adb46` 到合成12秒時各為1000次 POST、settled=0；改後各為1000次 POST、peak timer=1000、settled=1000、transport abort=1000、保留原 ID=1000、殘留 timer=0；沒有補 GET 或重送。證據在派工目錄 `post-measure-instrumented-{before,after}-{headers,body}.log`；method／重複ID／body bytes均由實際request參數計數，四輪皆額外GET=0、重送=0、JSON request body總和47,890 bytes（不含headers／response／TCP，非總wire bytes）。這只證明本地等候可收尾，不證明伺服器已受理或終態可交付。
- UNKNOWN／量測待補：Native／瀏覽器 p50、p95、long task、原端點 SQL、總 wire bytes。使用者本次明訂安靜時段禁止啟動 rAthena；即使鎖檔目前不存在也不視為解除授權限制。合成 clock／離線 fixture 不代表玩家300ms／500ms驗收通過。

## 全 repo 盤點與邊界

本批另外靜態盤點 classic app、登入／設定／語音／Admin、素材與休眠／封存入口。派工目錄 `http-audit.md` 列出未修 transport、owner、catch/finally 與需要權威契約的缺口；不能宣稱所有單次 HTTP 都已安全。尤其 item/chat 的 timeout catch 可能把未知結果誤當失敗，不能直接將所有 API 預設改成12秒而不先補指令續等與冪等終態。Admin rescue PENDING 與 auth cookie 世代也不能由前端自行偽造終態。詳細驗證與未完成項以派工目錄 REPORT.md 為準，本表不是全案 DONE 或合併核准。
