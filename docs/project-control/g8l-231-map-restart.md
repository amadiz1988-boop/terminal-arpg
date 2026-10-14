# G8L-231 map 換 exe 重啟工具

不確定事項：正式排程延遲、Ctrl+C 送達、Native 載入時間與正式停機秒數未量測。本批僅交付來源及離線 mock 證據。

本工具配合 [單項部署 v2](single-item-deploy-v2.md)。來源為 `ops/ro-stack/restart-map.ps1`、`restart-map.lib.ps1`、`map-launcher.ps1` 與 `graceful-console-signal.ps1`；改用排程路徑，取代 restart-map 原先直接啟動 exe 的實作。套用至正式機及重啟須另有部署授權，本次未執行。

## 操作契約

- `GhostIslandRO-CanonicalMap` 維持 `MultipleInstances=IgnoreNew`，唯一 action 經 PowerShell `-File` 指向同目錄的 `map-launcher.ps1`。工具檢查設定，保留正式排程。launcher 沿用唯讀取得的正式 PA 環境映射、工作目錄、hidden 啟動與 state.json 的 login／char 條目。
- 本批採 Linear 卡允許的「等舊排程 Ready 再啟動」路徑。launcher 一次擁有一個 map；子程序結束後每 100ms 偵測並退出，供排程回到 Ready。遇既有 map 或埠占用就報錯。此路徑無自動重啟迴圈，人工停機無須 stop-file。
- restart 先持有 lifecycle.lock，核對唯一 canonical 路徑、舊 PID、session 0、CreationDate 與 5122 擁有者。stale state、錯誤排程、重複程序均在停止前拒絕。
- 選用候選 exe 時，停機前核對指定 SHA256，先複製至目標同槽的唯一 `.pending` 並再次核對。只有舊 PID 結束、5122 釋放且舊 launcher 的排程 Ready 後，才原子替換 exe，立即 Start-ScheduledTask。
- Ctrl+C 由一次性 `GhostIslandRO-MapSignal-<GUID>` 排程送出，SYSTEM／ServiceAccount 執行於 session 0。helper 核對路徑、PID 世代及 session，再附加目標 console；結果以原子 JSON 發布。finally 註銷該任務並清除本次暫存結果；成功及失敗均執行清理。helper 任務禁止 hard terminate，無執行時限。
- 5122 由新 PID 擁有、本次唯一新 log 同時含 char 登入成功與 ready，以及新程序路徑、建立時間、二次身分核對全部成立，才回報 `ready:true`／`MAP_READY`。舊 PID、舊 log、只有 ready 字樣或其他 PID 的 listener 均無法通過。
- 從送出停止請求至驗證 ready 共用最多 30 秒的 Stopwatch 預算，輪詢 100ms。只有嚴格小於預算才成功。OS 呼叫本身為同步呼叫；呼叫返回超時時拒絕成功，未保證每次 OS 查詢在固定時間內返回。
- 逾時拋錯並保留失敗 receipt，不送 Stop-Process、Stop-ScheduledTask 或其他強殺。launcher 遇 readiness 失敗寫 `MAP_LAUNCH_FAILED`，繼續等待自身子程序結束，保留排程的程序擁有權。服務存活但尚未 ready 的情況交部署者依 v2 查核。

## 命令與權限

部署者先依 v2 列清單、確認正式基線、備份本項 exe，並完成來源／建置紀錄；這個工具只負責 map lifecycle，沒有 DB、其他服務、整體 health、傳送 smoke 或回滾權限。只讀 preflight：

```powershell
powershell -NoProfile -File ops/ro-stack/restart-map.ps1 -Action preflight
```

另獲正式部署授權後，在正式來源已採用這四個相依工具檔時，執行：

```powershell
powershell -NoProfile -File ops/ro-stack/restart-map.ps1 -Action restart `
  -CandidatePath '<本項已備妥的map-server.exe>' -CandidateSha256 '<SHA256>'
```

不帶 CandidatePath／CandidateSha256 時僅重啟目前 exe。`-ReadyTimeoutSeconds` 預設 30、上限 30；調低只供本機負向測試。`-ProductionRoot` 供隔離 fixture 使用；測試對所有程序、排程與網路命令採 mock。回傳及 `.local/ro-stack/logs/<EvidenceName>-<GUID>.json` 包含新舊 PID、ready、forced_termination=false、上界量測秒數或錯誤。失敗停報後，部署者依 v2 決定本項回復，不重複發送停止或重啟。部署後仍需 v2 的 `/api/health`、各埠、新 map connected 與傳送功能驗證。

## 離線驗證

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/ro-stack/tests/test-restart-map.ps1
```

測試層為 unit／部署流程整合 mock，合法起點是 GUID Temp 下的假 state／exe／log。沿用既有 g217-map-restart-mock，擴充實際 entry 與 launcher；不啟動遊戲、不連 DB、不建立 OS 排程、不開 socket。真實 Windows 排程及 console 投遞維持未驗證。沒有 gameplay Test Acceleration，未執行 Full E2E。

量測執行真正 restart entry 五次，以 Stopwatch 計算「送停止請求至 ready」牆鐘秒數。mock 舊程序退出延遲 100ms、舊 launcher 再延遲 200ms、replacement listener 延遲 100ms；實際等待及檔案替換仍執行。此數字為模擬停機的保守上界，包含停止請求至埠關閉前的時間；正式停機小於 30 秒維持 NOT_MEASURED。每次執行輸出 JSON 附全數 samples。case 同時涵蓋 IgnoreNew 丟棄早送、stale PID／世代／log、錯誤 owner、缺 connected、stop／port／task／start／ready 逾時及 finally 清理。

Windows 排程及 Ctrl+C 語義參照 Microsoft：
[New-ScheduledTaskSettingsSet](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset)、
[GenerateConsoleCtrlEvent](https://learn.microsoft.com/zh-tw/windows/console/generateconsolectrlevent)。本批不據文件推定正式機已驗收。