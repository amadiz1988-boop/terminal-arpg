# G8L-217 restart-map 就緒判定

來源為本機 `cardrate5d-deploy-run/restart-map-5d.ps1`，原始 SHA256：
`40a724883e7462da1207f70f204cdc21f7bb92fa169193ac087ce85c87a6baf3`。
原檔未納入兩個 repo 的 main；本次納入 `ops/ro-stack/restart-map.ps1`。
保留原有 map-only graceful signal、lifecycle lock、狀態及 sibling identity 檢查。

log 由 FileStream 以 ReadWrite,Delete share 開啟，reader 與 stream 在 finally 關閉。
每次 replacement 使用含 GUID 的獨立 log。就緒須同時具備新 PID、正確 executable、
當次 log 的 Char Server 登入與 ready 訊息，以及該 PID 持有的 MapPort Listen。
helper exit code 保留在診斷證據；GRACEFUL_SIGNAL_SENT 與舊 PID 結束仍須確認。
新 map 就緒後才寫 ready 收據。逾時保留已追蹤的新 PID，不強制終止或自動重試。

修正版命令列如下，僅記錄供中控後續審核使用，本次未執行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Administrator\.codex\worktrees\restart-fix-run\repo\ops\ro-stack\restart-map.ps1" -Action restart -EvidenceName g8l217-map-restart -ReadyTimeoutSeconds 60
```

本次只執行以下測試：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ops/ro-stack/tests/test-restart-map.ps1
```

測試以 GUID Temp 目錄、假 log、mock process 與 mock network 執行。
包含寫入 handle 未關閉及背景 runspace 追加時讀取、缺 log、錯誤／消失 PID、
錯誤 executable、缺訊息、舊 log、錯誤 port owner、無 listener 逾時，
及實際入口的非零 helper exit 成功與零 exit 缺 listener 拒絕。
fixture 在 finally 只清除自身目錄；不建立 process、socket 或 rAthena runtime。

驗證僅證明本機 source／模擬行為。Production、部署及 live restart 均為 NOT_RUN。
