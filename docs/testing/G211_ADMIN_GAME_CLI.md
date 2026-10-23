# G8L-211 本機管理玩家 CLI（A）

管理者可指定任一角色槽的 charId，不需要玩家密碼。預設 [TEST_PLAYER CLI](G211_GAME_CLI.md) 的 is_test／主角色／保護角色限制保持不變。本工具只改登入權威；每個玩家操作仍經既有 HTTP API、StateDelta SSE parser 與 command bus，由原後端／Native 決定是否允許。沒有 GM fixture、DB 寫入、補給捷徑、輪詢、重送或自動重連。

## 啟動與憑證

Node 24.12（需既有 Node fetch／StateDelta headless 依賴）。由核准的環境安全注入，勿把憑證貼入命令列、stdin 或 log：

- `G211_GAME_ORIGIN`：明確 Dashboard origin，只接受數值 loopback `http://127.0.0.1:<port>`、`http://[::1]:<port>`（也可 HTTPS）；拒絕 localhost、外站、帳密、路徑與 query/hash。fetch 禁止 redirect／跨 origin。
- `RO_LOCAL_ADMIN_TOKEN`：僅用於建立 session 的 `x-ro-local-admin-token`，不存入 client、不帶到玩家 API／SSE／journal。伺服器另外要求已配置的 `RO_LOCAL_ADMIN_ACTOR_ID`，由 server 蓋章 actor，不能用 edge host 代替。
- `G211_ADMIN_JOB`：3～256 字的工作名稱，送作 support reason 並記錄於 journal。
- **`G211_ADMIN_AUDIT` 必填**：本 CLI 專用私有目錄的絕對路徑，不可指向共用資料夾、symlink／Windows junction。目錄可由工具建立；POSIX 0700、檔案 0600；Windows 請預先以目前操作者的私人 ACL 建立，Node mode 無法替代 NTFS ACL。

```sh
node ops/ro-stack/tests/player-tooling/admin-game-cli.mjs
```

stdin 逐行命令，stdout NDJSON。以下純格式範例，非可用角色／操作授權：

```text
help
login 190009
cmd item.use {"index":8,"amount":1}
cmd storage.deposit {"payload":{"index":8,"amount":2}}
audit 20
quit
```

`help` 列出目前 **COMMAND_TABLE 全部 id**，`cmd <id> <JSON object>` 使用該列現行 method/path/match；指定角色代入 `:id`，match 欄位由表覆蓋。參數完全依現有路由格式，工具不猜測 inventory／storage slot，不自動補讀、改造巢狀 payload 或繞過 backend refusal。一般指令由 CLI 產生 commandId；`command.abandon` 可帶既有 `commandId` 指向待結案的傳輸意圖，另有 operationId 區分本機操作。退休路由仍照原後端拒絕。

登入走 POST `/api/admin/local-player-sessions`，核對回傳 LOCAL_ADMIN_CLI profile、server actor、指定 charId，再用 ro_session GET entry session 複核 account/char/username。共用 GameClient 等 Native full 後才可發送；不以冷 DB HP 當即時值。support session 原有持久化、撤銷／到期及 server admission audit 仍適用。CLI quit 僅關閉本機連線及清除記憶體 cookie，不宣稱撤銷伺服器 session。共用 client 將 lifetime abort 傳到 parser body，取消待讀串流；不使用強制 process.exit。預設 session TTL 15 分鐘，過期需明確重新登入。角色必須已由 Native 駐留（不在 A 包代做 B 的 load）；連線沿用一角色一個 writer，可能讓同角色玩家頁收到 taken，部署驗收先用 is_test。

## 結果與等待語意

- 原指令 observer **先於 HTTP send** 註冊。`admission` 記 HTTP 准入，202 只代表接收；Native `result` 保留原 `status`、`reasonCode`、`receipt`／新值。先收到的 Native terminal 不會被較晚的 HTTP refusal 覆蓋，兩者分開留存。
- web-only 列（`kind:web`）成功非 202 HTTP 回應標作 **HTTP_COMPLETED**，絕不冒稱 Native CONFIRMED；202 仍不結案。`command.abandon` 只是 Web 傳輸結案，不證明遊戲成功。
- 60 秒單次 timer 只顯示／記錄 CHECKING，保持原 observer，不 GET、不 resend。hunt 路由回條仍由既有 bus 的 closedThrough/arv 規則處理。UNCERTAIN 不假造成功／失敗。
- 斷線、gap、靜默 watchdog、lost、換主控等關閉串流；未得 terminal 的操作記 UNKNOWN。只有 SENT／INTENT 的 crash 遺留也須解讀為 UNKNOWN，不能從程序中斷推論終態。重啟不自動查伺服器或重放操作。
- stdin 串行，等待指令時後續 `audit`／`quit` 也會排隊；用 SIGINT/SIGTERM 中斷，或**另開程序只輸入 audit** 查 journal。Native 先結案但 HTTP 還未收尾時，新 command 回 COMMAND_PENDING，避免未結 HTTP 無界累積。

## 本機 journal 與查詢

每次登入／指令在 send 前以 append＋fsync 寫 INTENT、SENT，記 timestamp、server actorAdminId、job、charId、command、實際 args、commandId／operationId；HTTP admission 與 result 分開 append＋fsync。第一個登入意圖尚無 server actor，actorAdminId:null，收到 server 蓋章後才有確定 actor。本機／後端拒絕、CHECKING、正常斷線 UNKNOWN 都有紀錄。敏感 key 不進 journal，帶 credential key 的指令參數直接拒絕，不回顯輸入／fetch exception。

`audit [1..100]` 對 `journal.jsonl` 單次有界讀取最新紀錄，無 server endpoint／網路，沒有 origin／token 也可離線或重啟查詢。輸出保留原紀錄狀態；這是事件記錄，缺 terminal 的 SENT 不等於已執行成功。末尾不完整寫入顯示 audit_incomplete/UNKNOWN，拒絕往該檔新增操作。

上限：檔案 16 MiB，每筆 64 KiB，每次新操作保留最多 8 筆的容量；快滿時在 send 前拒絕 AUDIT_FULL，沒有靜默輪替／丟棄。stdin 每行 8192 bytes，HTTP JSON 64 KiB，SSE frame 128 KiB，stdout 每行 64 KiB、待送 256 KiB。結果過大時保留 terminal／reasonCode 並明示 lost:1/RESULT_TOO_LARGE；不假造未知終態或隱藏丟失。

`.writer` 以排他建立鎖定單一寫入程序，查詢不用取得鎖。crash 可能留下鎖，**確認原程序已退出後**由操作者保存整份目錄、人工移除殘留 `.writer` 或改用新的私有目錄。滿檔也須先封存再換目錄，不刪舊紀錄換取亮綠燈。journal 屬 CLI 自己的操作證據，並非防竄改中心稽核；server 既有 admission audit 另存，仍不等同 Native 完成證據。

## 外部消費端流程登記

沿用 flow-registry F001 的外部 Node 消費端登記；checker 只掃 Dashboard import closure／前端，本工具不在掃描根，**未增加萬用豁免或假測試 marker**。新增 server session route 已由 server A 包登記。工具端 fetch／timer 如下：

| flow | 位置 | 觸發與上限 |
| --- | --- | --- |
| F126 | AdminGameClient.login | 每次明確 login 一次 POST local-player-sessions；token 只在此 |
| F019 | GameClient.connect | 登入一次 GET session?view=entry，核對指定角色 |
| F001 | GameClient.connect/receive | 每 session 一條既有 SSE，既有 full/delta/gone/heartbeat/resync/command/position/taken/reject/degraded |
| 各 COMMAND_TABLE.flow | AdminGameClient.command | 每次命令一個原 method/path；不新增玩法 route |
| F010 | request / connect / receive | 原 15 秒 HTTP deadline、15 秒 baseline、30 秒靜默 watchdog；0 read/retry |
| 各 COMMAND_TABLE.flow | command/checking | 60 秒單次確認中 timer；0 read/resend |

N=1000（INFERENCE）：未使用 CLI 時新增 SQL／連線／timer=0；人工登入沿用 server session 冷讀與寫入，每條指令仍是原玩家 API 的工作量，額外只有本機有限 append＋fsync，不隨遊戲 tick 放大。完整 notify／localci 與實機 Native 驗收由中控合併閘處理。

原廠對照：rAthena `atcommand.cpp` 以 sd 檢查發令者權限、ssd 作為目標呼叫原 handler，再以 sd 記 log；本 CLI 同樣分離 server actor 與 effective char，不刪原 Native gate。roBrowserLegacy MapEngine.js 使用原 packet 的 Network.sendPacket；本專案 HTTP/SSE 架構改用既有 COMMAND_TABLE／StateDelta，不另造世界執行器。此輪僅離線替身證據，不宣稱已驗證真人 Native 指令或正式部署。

```sh
node --max-old-space-size=512 --test --test-timeout=5000 scripts/test-admin-game-cli.mjs
node --max-old-space-size=512 --test --test-timeout=180000 scripts/test-admin-game-cli-mutations.mjs
```
