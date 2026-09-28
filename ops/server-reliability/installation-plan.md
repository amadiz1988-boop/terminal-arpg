# 安裝計畫

PHASE1_APPLY = NO。下列順序只在 Project Control 授權 Phase 2 之後執行。

## 安裝前

1. 再讀 WinSW、Prometheus、Alloy、blackbox_exporter 的 LICENSE，把 SPDX 補進 tool-version-lock.md。未知授權停在 REFERENCE_ONLY。
2. 從官方 release 下載鎖定版本，核對 SHA256，二進位檔放在 C:\ProgramData\GhostIsland\reliability\bin。不進 Git。
3. 執行 config/health/single-runtime-precheck.ps1 -Mode PreStart。任一遊戲 exe 已在跑，或 6901、6122、5122 已被占用，就停止安裝。腳本不負責結束程序。
4. 停用 ro-stack.ps1 這條遊戲伺服器啟動路徑，並留下操作紀錄。本輪不改那個檔案。
5. 確認 Dashboard 仍只由 ops/ro-stack/dashboard-service.ps1 管理。
6. 用當時的 netstat 或 Get-NetTCPConnection 覆核 login、char、map 埠。conf 與 launcher 註解不一致，覆核前不啟用告警。
7. MariaDB 生效埠是 3307。基底 inter_athena.conf 的 3306 已被 conf/import/inter_conf.txt 覆蓋。本輪不改 conf。

## 目錄

Phase 2 建立 C:\ProgramData\GhostIsland\reliability\ 與子目錄 logs、dumps、textfile、backup、identity、services、bin。

dump 目錄的 ACL 必須讓服務帳號可寫。WER 文件說明，服務 crash 時 dump 會受到服務帳號 profile 影響。Phase 2 用實際服務帳號寫入一次測試 dump 的權限檢查，測試本身另案授權。

## 服務安裝順序

1. windows_exporter 使用官方 MSI 或官方 exe 註冊成單一服務，只聽 127.0.0.1:9182。收集器見 monitoring-plan.md。不要執行 lodctr。
2. Prometheus、Loki、blackbox_exporter、Alloy 各用一份改名後的 WinSW v2.12.0。XML 與 exe 同名、同目錄。
3. Grafana 使用官方 Windows 安裝器的服務，http 只綁 127.0.0.1:3000。不對公開網路開埠，也不再包第二層 WinSW。
4. 三個遊戲服務使用 config/winsw 的 XML。安裝前把 XML 複製到 services 目錄並改名為與 wrapper exe 相同。
5. GhostIslandROMariaDB 維持現有服務名稱。Phase 2 若要把 StartType 從 Manual 改成 Automatic，那是單獨的服務變更，要寫在當次操作紀錄。

WinSW 安裝命令在服務目錄執行，XML 與 exe 同名：

```text
.\GhostIslandLogin.exe install
```

不使用 v2.12.0 上已回報會忽略外部 XML 路徑的全域安裝寫法。

## 服務帳號

模板不寫密碼，也不把 LocalSystem 寫死成最終選擇。Phase 2 建立專用本機帳號，密碼放在 Windows 認證存放區，再把 serviceaccount 加進一份不進 Git 的本地 XML。Git 裡的模板維持沒有密碼。

## 驗證

安裝後只做讀取檢查：

- 每個新服務的 SCM 狀態。
- Prometheus 能抓到 windows_exporter 與 blackbox。
- Loki 能收到一筆 WinSW 測試列。測試列不得含密碼。
- Grafana 只在 127.0.0.1 回答。
- single-runtime-precheck.ps1 -Mode PostStart 對每個遊戲 exe 回報數量 1。
- 遊戲埠與 Dashboard health 的 probe_success。

遊戲服務目前是停止狀態。Phase 2 第一次啟動它們屬於程序啟動，要另有當次授權。本安裝計畫不把「安裝模板」解釋成「立刻啟動 production 遊戲服務」。

## 回滾

Phase 2 的回滾是解除新註冊的觀測服務與三個遊戲 WinSW 服務，並保留 logs、dumps、backup。解除服務前先確認沒有第二套 launcher 會把遊戲程序再拉起來。回滾不刪除 restic repository，不刪除資料庫。
