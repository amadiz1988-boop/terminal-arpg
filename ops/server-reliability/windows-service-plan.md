# Windows 服務計畫

PHASE1_APPLY = NO。

## 服務

| SCM 名稱 | 程序 | 依賴 | Start | 本輪狀態 |
| --- | --- | --- | --- | --- |
| GhostIslandROMariaDB | mysqld.exe | 無 | 維持 Manual，直到 Phase 2 另案 | 已存在，Running |
| GhostIslandLogin | login-server.exe | GhostIslandROMariaDB | Automatic | 不存在 |
| GhostIslandChar | char-server.exe | GhostIslandLogin | Automatic | 不存在 |
| GhostIslandMap | map-server.exe | GhostIslandChar | Automatic | 不存在 |

依賴只提供啟動順序。char 仍要以日誌中的 login 連線結果與 TCP 6122 探針確認。map 仍要以 TCP 5122 探針確認。

## 路徑

工作目錄與 exe：

```text
C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\rathena
```

模板指向這個目錄裡的 login-server.exe、char-server.exe、map-server.exe。Phase 2 安裝當下重新計算 SHA256，並把結果寫進 identity。模板不保存設計日雜湊。本輪不改這些 exe。

rathena 目錄裡還有 web-server.exe。它不在這三個服務內，Phase 2 不得順便啟動它。

## 失敗動作

三個遊戲服務使用同一組 WinSW 設定：

```xml
<onfailure action="restart" delay="10 sec"/>
<onfailure action="restart" delay="20 sec"/>
<onfailure action="none"/>
<resetfailure>1 day</resetfailure>
```

官方範例的第三個動作是 reboot。本套件排除 reboot。最後一個動作是 none，避免清單用盡後無限重啟。

exit code 0 不在 onfailure 範圍。服務會停住，探針與服務狀態告警要響起。

stoptimeout 不寫入 XML，沿用文件預設 15 秒。Phase 2 要測量 rAthena 收到停止訊號後完成存檔的時間。測量值高於 15 秒時，才在另一次變更提高 stoptimeout。

## 日誌

每個服務的 logpath 分開：

```text
C:\ProgramData\GhostIsland\reliability\logs\login
C:\ProgramData\GhostIsland\reliability\logs\char
C:\ProgramData\GhostIsland\reliability\logs\map
```

模式是 roll-by-size，sizeThreshold 10240 KB，keepFiles 8。stdout、stderr 與 wrapper log 都留在該目錄。

## 單一 runtime

安裝與每次啟動前執行 single-runtime-precheck.ps1。

- 同名 exe 數量大於 1：失敗。
- PreStart 時數量已是 1，或埠已被占用：失敗，不結束既有程序。
- PostStart 時數量必須是 1，且監聽程序就是該 exe。

Phase 2 停用 ro-stack.ps1 的遊戲伺服器啟動職責。dashboard-service.ps1 保持 Dashboard 的唯一生命週期。

既有 ops/ro-stack/demo-watchdog.ps1、dashboard-supervisor.ps1、tunnel-supervisor.ps1 不接入這條恢復鏈。

## 觀測服務的失敗動作

Prometheus、Loki、Alloy、blackbox_exporter 若由 WinSW 包裝，使用同一組 restart、restart、none。它們的 SCM 不再另設 recovery。

windows_exporter 與 Grafana 若由官方安裝器註冊，WinSW 不再包一層。Phase 2 只在該服務尚未有失敗動作時，設定兩次 restart 後停止。已有動作就不疊加。

## 身分

每次安裝或更換 exe 時，record-runtime-identity.ps1 寫下一筆 JSON：服務名、exe 完整路徑、SHA256、檔案版本、檔案寫入時間、UTC 時間。秘密不得進入這一列。

程序啟動時間改變時，同一支腳本再追加一列。它只讀程序與檔案，不啟動、不停止任何程序。
