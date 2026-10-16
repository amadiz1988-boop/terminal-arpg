# 部署工具檢討紀錄（G8L-154）

只新增條目，不改舊條目。時間為台北時間（UTC+8）。

## 2026-10-16 deploy-item.ps1 worker 在重啟 dashboard 前停住（再次發生）

- 事件：G8L-112 itemA（ops/ro-stack/auction-read-model.mjs，main b35d0efd，PR #212）單項部署。worker 07:48:51 記錄 `copied 3A26C215…` 後就沒有任何紀錄，沒有 `restart` 行、沒有 result.txt，也沒有 07:48 的 restart-dashboard run 目錄；事後查無殘留 worker 行程。
- 處理：07:49:36 直接以 detached 方式執行 restart-dashboard.ps1，舊 pid 25832 正常收到訊號退出，新 pid 42172；health 200、UDP 39111 為 node、state-sse rollout 仍開。itemB、itemC 也直接用 restart-dashboard.ps1，均 PASS。
- 根因（已用模擬目錄確認 `RD` 會被當成 Remove-Item）：舊版重啟函式取名 `RD`，但 PowerShell 內建別名 `rd` = Remove-Item，而且別名優先於函式。所以 `RD` 實際執行的是沒有 -Path 的 Remove-Item，它會要求輸入路徑，在隱藏視窗裡永遠等下去。這也說明為什麼每次都停在 `copied` 之後、重啟之前。
- 程式修正（本 PR，ops/ro-stack/deploy-item.ps1）：
  1. 重啟函式改名為 `Invoke-DashRestart`，不再撞到內建別名。
  2. 每一步先寫紀錄再執行，停住時可看出卡在哪一步。
  3. 重啟改用 `Start-Process` 加等待與檔案導向，不再用管線攔截，並加逾時（預設 180 秒，逾時只記錄、不強制結束、不再啟動另一次重啟）。
  4. `finally` 一律寫 result.txt；沒有 result 就代表 worker 已異常結束。
  5. 部署目錄改成參數 `-RunDir`，不再寫死。
  6. 審查 r1 後補強：還沒複製就失敗（如 PROD_CHANGED）不回滾、不重啟；重啟逾時不再啟動第二次重啟（避免重疊），結果記 RESTART_TIMEOUT 交人工處理；寫紀錄失敗不影響回滾和 result；回滾要重啟和檢查都通過才算 ROLLED_BACK；rollout 旗標改用 JSON 判斷。
  7. 審查 r2 後補強：重啟要結束碼 0 且輸出 `ok=True` 才算成功；health 要回應內容 `ok` 為 true；rollout 判斷與 StateSseRollout 相同（沒有檔案 = 開，格式錯誤、空檔或 null = 關，只有布林 false 才算關閉設定）。
- 沒有新增任何流程關卡；單項部署步驟不變。
