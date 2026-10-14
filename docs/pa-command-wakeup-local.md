# G8L-227 astra-wake 本機開發

Native 來源：`58350bcbca56f737aa8cd8974a6ccbe5ba822a61`，分支
`origin/fix/G8L-227-native-on-208b9d6`。Web 來源：
`581af4c2aa6d3f229f996717f7b661a3b5f4d850`，`origin/main`。
此次僅開發、本機測試與功能分支 push。

Dashboard 的唯一 PA producer `queueOwnershipCommand()` 在 INSERT 成功後
送出 `PA_WAKE_V1`。通知使用 Node builtin UDP，送往固定 `127.0.0.1`；
失敗由 notifier 處理，既有指令回應照常完成。通知內容只代表重新檢查 DB。

Native `make_loopback_datagram()` 沿用 rAthena socket dispatcher，綁定
`127.0.0.1`，檢查來源屬於 `127/8`，每次 dispatch 最多讀取 64 個 datagrams。
PA 檢查固定封包後，以 `settick_timer()` 提前既有 poll timer。連續通知合併，
兩次 poll 之間保留至少 10ms 目標間隔；已排得更早的 timer 保持原時間。
DB 操作仍由原 poll callback 在同一個 event loop 執行。啟用限於 PA ready，
char-server 斷線與 shutdown 時停止通知觸發，shutdown 關閉 socket。

兩端設定 `PERSISTENT_AGENT_WAKE_PORT`，十進位 1 至 65535；空值、0、無效值
停用通知。Native bind 失敗維持輪詢。`PERSISTENT_AGENT_POLL_MS` 原本的
250ms 下限保留；stack config 設為 500ms，Native 未設定 poll env 的預設為
1000ms。此次沒有變更這些既有值。

能力值 producer 使用現有 `withStatCommandLock()`。前一筆取得終態後，下一筆
才讀取 DB revision。等待讀回以 10ms 間隔進行，上限沿用 12 秒；重置服務
仍使用原本 200ms 間隔。逾時保留 QUEUED 狀態，下一次請求先檢查 DB 中的
QUEUED/ACCEPTED stat 指令，仍未完成時回覆 `stat_command_pending`。
相同 commandId 使用原 revision 與既有 payload hash 檢查，保持冪等。

本機測試命令：

```powershell
# Native worktree，等候其他 MSBuild/cl 結束後循序編譯
MSBuild.exe rAthena.sln /m:1 /p:Configuration=Release /p:Platform=x64 /p:MultiProcessorCompilation=false
& tools/pa-command-wake/build.ps1 -OutputDirectory <local-output>
# Web worktree
node scripts/test-pa-command-wakeup.mjs
node scripts/measure-pa-command-wakeup.mjs <local-output>/pa-command-wake-harness.exe <result.json>
npm test
npm run lint
npm run test:active-web-entrypoint
```

Harness 連結實際 `socket.cpp`、`timer.cpp` 與 PA wake header。其測試 INSERT
由另一個 loopback UDP 埠注入記憶體佇列，revision CAS、DB 及 stat 執行皆為
模擬；沒有啟動 map runtime、Dashboard 或 DB。量測採 Node monotonic clock，
從送出通知到收到 Native command ACK，包含回傳 UDP 行程。
300 次結果：p50 31.6179ms、p95 32.1700ms、max 33.3214ms。
100 個並發 stat 由實際 Dashboard INSERT producer、角色鎖與 C++ harness
執行，100 個 CONFIRMED，stale_revision 0。封包丟失 max 506.4000ms；
埠關閉 max 507.5318ms。500ms timer deadline 的 deterministic test 通過；
外部 wall-clock 量測包含既有 20ms dispatcher 粒度，硬性 <=500ms 未達成。
真實 DB、角色加點與正式負載的延遲沒有量測。

Native Release x64 編譯通過。Web Vitest 12 檔 203 tests 與新增 7 tests 通過。
完整 lint 有 27 個既有錯誤，lint 的 app/game/tests 範圍與來源 commit 完全
相同。額外 service-entry 腳本的 21 個失敗在來源 commit 亦重現，包含缺少
`handleAdminRescueRequest` mock。這兩項保留為驗收阻擋。

未來部署準備需包含 `map-server.exe`、`dashboard.mjs`、
`persistent-agent/command-wakeup.mjs`、`persistent-agent/stat-command-queue.mjs`。
exe 須從核定的 Native SHA 重新建置並封裝；本機檔案只作編譯與測試證據。
Launcher 尚未修改，未來 owner 需完成：

1. `stack.config.psd1` 增加 `PersistentAgentWakePort`，預設 0 停用；
   啟用時兩端使用同一個已核對無占用的本機 UDP port。
2. `ro-stack.ps1` 在 `$previousAgentPoll`、`PERSISTENT_AGENT_POLL_MS` 設定及
   finally 還原三個位置，加入 wake env 的保存、設定與還原。
3. `map-launcher.ps1` 的 PA env mapping 增加
   `PERSISTENT_AGENT_WAKE_PORT = 'PersistentAgentWakePort'`，與 poll key 相鄰。
   本次參考該檔案於 Web 分支 `fix/G8L-227-world-tree-combat-entry` 的
   `0c46a6524f421ed80071c724934c393a1d976e6a`；origin/main 尚未收錄該檔。
4. `dashboard-service.ps1` 在 `$previousNativeSupplyPolicy` 附近保存 wake env，
   Start-Process 前由 stack config 設定，finally 還原。

此次沒有部署、重啟、PR、合併、正式 DB 存取或其他程序終止。
