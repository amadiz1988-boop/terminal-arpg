# G8L-211 astra-wake 備援輪詢

2026-10-15 現行要求：後端 fallback polling 間隔嚴格大於 500ms，
通知為主要喚醒路徑。兩端修正分支為 `fix/G8L-211-fallback-poll-floor`。

PA 的啟動、正常重排及 char-server 斷線重排統一採用
`pa_wake::poll_interval(poll_ms) = max(poll_ms, 1000)`。1000ms 為安全下限，
沿用 Native 原設定預設，較長的自訂間隔保留。
通知埠停用、bind 失敗、關閉及通知遺失時，皆使用同一個備援排程。
有效通知沿用既有提前 timer、10ms debounce 與合併邏輯。

`PERSISTENT_AGENT_POLL_MS` 原解析維持：未設定預設 1000ms；有設定時
以 `atoi` 解析並限制於 250 至 10000ms，空字串或非數字得到 250ms。
有效排程取 1000ms 下限：250、500、1000ms 都排為 1000ms，
10000ms 仍排為 10000ms。原設定值保留，啟動日誌列出 configured 與 effective。
此下限在 wake 停用時同樣生效，無須新增環境變數。

採用既有完整 poll callback，保留 authority reconciliation 與 command dispatch
順序，權威檢查照常執行。無通知時，1000ms 下限的掃描頻率為每秒一次。
全域 `timer.cpp`、`socket.cpp`、
20ms dispatcher 下限及其他 PA timer 均保持原值。正式 DB 與完整 PA 工作量
的 CPU 及延遲均未量測。

本輪 harness 使用同一個 PA polling helper，執行實際 UDP 與 rAthena
socket/timer。每次備援樣本先重設 deadline，再立即 INSERT，涵蓋完整週期。
三種情境為 wake 300 次、封包遺失 40 次、埠關閉 40 次；另以啟動時 wake
port=0 及 poll=1000 測停用 40 次。DB、command pickup、CAS 與 stat 為模擬。
量測會記錄 p50/p95/max、原始樣本及五秒 idle 的 poll 次數與 process CPU。
判定採 wake max <50ms、備援每筆 >500ms，並與有效排程對照；
nearest rank 百分位定義不變。前輪 400ms 上限與 <=500ms 目標已被本次要求取代。

```powershell
node scripts/measure-pa-command-wakeup.mjs <harness.exe> <result.json> 500
node scripts/measure-pa-command-wakeup.mjs <harness.exe> <disabled-result.json> 1000 disabled
```

以下保留 G8L-227 來源、測試與部署準備的歷史紀錄。原 500ms 備援及
507.5318ms 量測是本輪修正前的證據，本輪結果以 G8L-211 的 RESULT.md 為準。

## G8L-227 原始開發紀錄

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
1000ms。G8L-227 當時沒有變更這些既有值；G8L-211 的現行下限見本文開頭。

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


## G8L-211 result wake contract

Native-to-Web uses the distinct `PERSISTENT_AGENT_RESULT_WAKE_PORT` environment
variable, decimal 1..65535 on both processes. Unset, zero or invalid disables
notifications. Choose a free port different from `PERSISTENT_AGENT_WAKE_PORT`.
This source change does not enable either variable in a deployed launcher.

The UDP payload is exactly ASCII `PA_RESULT_V1` (Native default) or `PA_RESULT_V2 <char_id>`
(one space, decimal id without leading zero, at most 10 digits, nothing after it), sent to and
received on 127.0.0.1. V2 names only the character whose state changed; the dashboard
then wakes only that character's state-stream viewers. V1 has no id and wakes only
characters with an in-flight command hint (no cid-less wake of every viewer). Any other
payload (extra bytes, trailing space/newline, leading zero, non-digit, two ids, oversized)
is ignored. Neither form contains a command ID, status, receipt or authority. A terminal
command write signals only after successful persistence; transaction notifications
are coalesced until COMMIT and discarded on rollback or failed COMMIT. All active
Web waiters may re-read their own authorized command row when a hint arrives.

Web subscribes before its first DB read and retains hints received during that
read. It always verifies CONFIRMED / REJECTED / CANCELLED through
getOwnershipCommand. Stat allocation uses a 1000ms fallback minimum and default;
longer requested intervals and the 12-second deadline remain. A shorter final
timeout only expires that deadline without another periodic DB read. Missing packets, disabled ports, bind
failure and Native send failure preserve fallback polling. No ACK, retries or
result cache are added to the notification transport.

Validation: `node scripts/test-pa-command-wakeup.mjs` exercises real loopback UDP
and injected command reads, including notification/read races, lost or malformed
hints, occupied port, concurrent waiters and cleanup. Native transaction tests use
actual extracted functions with SQL outcomes stubbed. These are local source and
component checks; Browser, TEST_PLAYER, deployed latency and Production are not
measured by them.
