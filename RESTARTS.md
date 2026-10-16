# G8L-211 FIX C Dashboard 重啟唯讀查核

2026-10-16 台灣時間的四次指定重啟，都有明確 `stop → child_start → start` 紀錄。所查五個程序批次的 err/out 檔未發現未處理例外、FATAL、ERR_UNHANDLED、heap out of memory 或 SyntaxError。沒有符合「程序 crash」條件的證據，本分支沒有新增 crash 修正。

證據根目錄：`C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/dashboard/`。`lifecycle-audit.log` 尾端四組事件如下，時間全部為 UTC+8。

| stop 時間 | 舊 PID | child_start 時間 | 新 PID | start 完成時間 | caller parent |
| --- | --- | --- | --- | --- | --- |
| 19:01:55.3806310 | 33324 | 19:01:59.1325749 | 50864 | 19:02:01.5700802 | stop=43104，start=2832 |
| 19:50:30.4501048 | 50864 | 19:50:33.3649642 | 40348 | 19:50:35.2903333 | stop=44972，start=2832 |
| 19:56:16.3848585 | 40348 | 19:56:18.9582409 | 4724 | 19:56:20.8489344 | stop=11232，start=2832 |
| 20:15:42.2444498 | 4724 | 20:15:44.9791384 | 36696 | 20:15:46.7231595 | stop=17500，start=2832 |

逐批讀取的 err.log 與 out.log 檔名使用以下共同前綴，後綴各為 `.err.log`／`.out.log`：

- `20261016-160620-845-685fd8f95eb645f39ef16a14a50ebb1c`
- `20261016-190158-884-587b3493712945df865f5a5d146a19a9`
- `20261016-195033-145-4a2f3568e48c4eedbc3ce0992906b89a`
- `20261016-195618-723-b2eda6b6d7ef48d2bced95d236a8ef9e`
- `20261016-201544-742-2ae904327fe34c4393cd3f01a26152bd`

out.log 為啟動監聽訊息。err.log 含已捕捉的 `Dashboard request failed: HttpError`，包括 telemetry 413、combat_sse_unavailable 409，以及 SSE safety miss／degraded。這些請求錯誤有 statusCode，日誌後續仍持續寫入，沒有未處理例外的證據。413／409 的 client 問題由本分支修正。

本次未查部署 receipt 或程序 exit code，因此每次 stop 的部署任務對應為 UNKNOWN；`stop` 紀錄能證明有明確停止動作，無法據此聲稱已驗證部署原因或完整 OS crash history。未啟停任何程序、排程或服務，未寫 DB，未操作正式玩家。
