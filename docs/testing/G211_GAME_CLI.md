# G8L-211 TEST_PLAYER 遊戲 CLI

不開瀏覽器，使用玩家現行 `/api/account`、`/api/session?view=entry`、`/api/state-stream` 與玩家指令 API。不是 GM、管理通道或第二套遊戲協定。**只支援 is_test=1 主角色**；150069、150075 固定拒絕。真人範圍另案。

管理者指定任意角色且不使用玩家密碼的獨立工具見 [本機管理玩家 CLI](G211_ADMIN_GAME_CLI.md)；本 TEST_PLAYER CLI 的限制不變。

## 啟動

在 Web repo 執行 `npm ci` 安裝既有 TypeScript AST 依賴；Node 22.13+（本次使用 24.12）。由既有安全測試環境預先注入：

- `G211_GAME_ORIGIN`：核准的 Dashboard origin，沒有預設正式站。HTTPS，或僅限 loopback 的 HTTP；不得含帳密、路徑、query/hash。
- `G211_TEST_PASSWORD`：既有測試帳號密碼；不要貼入 shell 命令、stdin、文件或 log。密碼、session cookie、stream token 僅留記憶體。

```sh
node ops/ro-stack/tests/player-tooling/game-cli.mjs
```

stdin 每行一命令，stdout 每行一筆 JSON（NDJSON）。不印 prompt，也不回顯輸入或原始 HTTP body。可互動執行，或以受控檔案／pipe 提供下列非秘密命令：

```text
login g8l_cli_test
status
cmd 開始掛機
watch 15
cmd 停止
status
quit
```

帳號名稱只是範例，**不是預設可用的實機帳號**。伺服器必須已部署本 PR 的 opt-in `testOnly:true` 驗證；舊版沒有 verified marker 時 `TEST_PLAYER_REQUIRED` 並關閉，不會訂閱或送玩家指令。一般玩家未傳 `testOnly:true` 的登入路徑不變。

## 命令

| 指令 | 意義 |
| --- | --- |
| `login <username>` | 同一帳號登入 API，先查 DB 持久旗標，再沿用密碼／session 流程；CLI 複核 marker 與 entry session 身分，等 Native full 才完成登入 |
| `status` | 只看已接收的 Native 記憶體；不 GET、不讀 DB |
| `cmd start` / `cmd 開始掛機` | 一次 POST `/api/automation`，等推送終態；hunt routing receipt 不算掛機到場 |
| `cmd stop` / `cmd 停止` | 同一玩家 automation API，等推送結果 |
| `cmd tree` / `cmd 回世界樹` | 一次 POST `/api/world-map-teleport`，目標 `g8l_hub`；沿用 Web 的推送 map＋mode 到場會合；已知在世界樹待機時不送 POST |
| `cmd supply` / `cmd 補給` | 回 `MANUAL_SUPPLY_UNAVAILABLE`；現有玩家通道沒有「立即完整補給」指令，不能用 GM／自創 action 代替。Native 自動補給仍會推「補給中」 |
| `watch [seconds]` | 0～3600 秒，預設 30；觀察同一串流，不新開連線。watch 結束不關串流 |
| `help` / `quit` | 顯示命令／關閉本 session |

命令按 stdin 順序執行；`cmd` 等結果時，後面的行不會搶跑，`watch` 同理。**待確認時以 SIGINT/SIGTERM 中止，不是把 `quit` 排在尚未完成的命令後面。** 不建 daemon、不將 cookie 寫入檔案。不自動重新登入、重連或重送。斷線、gap、接手、身分錯誤、明示 lost 都鎖寫；重新 login 是使用者明確操作。

## NDJSON 欄位與語意

- `event`：`login`、`status`、`submitted`、`accepted`、`push`、`checking`、`result`、`arrival`、`admission`、`noop`、`watch`、`watch_end`、`disconnected`、`error`。
- 狀態：`charId`、`epoch`、`seq`、`nativeId`、`state`（掛機中／補給中／待機中）、`reason`、`map`、`hp:[current,max]`、`sp:[current,max]`。
- 不可用：`state/map/hp/sp/epoch/seq=null`；不把離線偽裝成待機。新 full 不沿用省略欄位的舊 HP/SP/map。
- `command`：本次串流已觀察到的最近 command row 摘要；登入前未推送的在途指令不會自動補讀，因此可以是 null。`pendingCommandId` 是本 CLI 正在等待的指令；HTTP acceptance 不會生成 Native command row。
- `commandId`：一次意圖的 UUID；`commandSeq`：指令自身 durable seq。`epoch/seq` 是**最近已接收的 Native 狀態 frame**，不是 command seq，也不是該 command 專屬因果 frame。
- `accepted` 只代表 HTTP 接收；`result` 才是同角色、同 commandId 的推送終態。start 到場使用現行 `closedThrough`＋`arv` 規則，不自行推理。
- `arrival` 的 `status:ARRIVED` 是已收到 Native `map=g8l_hub, mode=PERSISTENT_IDLE` 的到場投影，不假造 CONFIRMED command row。無 command row 時 `commandSeq:null`。
- `admission` 是 HTTP 准入／結束請求資訊，不是推送結果。世界樹 `closed` 使用既有 `settledTravelRow` 解譯成 `UNKNOWN_CLOSED`，不誤報失敗或已抵達。HTTP body 不用於改寫角色三態或 HP/SP。
- 指令期限只輸出「結果確認中」並繼續等推送。心跳持續時沒有自動失敗／重送／整包重讀；連線本身靜默 30 秒則 `PUSH_SILENT,lost:1`，狀態失效。
- 入站 SSE 每 frame ≤128 KiB、stdout 待送 ≤256 KiB、stdin 每行 ≤4096 bytes。超限明示錯誤／lost 並關閉；不悄悄丟結果。

以下是**格式範例，不是實機驗收結果**：

```jsonl
{"event":"status","charId":190001,"epoch":"example","seq":12,"nativeId":"example:12","state":"掛機中","reason":null,"map":"example_field","hp":[40,40],"sp":[10,10],"command":null,"pendingCommandId":null}
{"event":"checking","commandId":"example-command","message":"結果確認中，繼續等候推送"}
```

## 流程登記

`docs/g211/flow-registry.json` F001 的 owner 登記本外部消費端及本表；沿用既有 flow，不新增 route、SSE event、Native frame、例外或 guard allowance。**現有 registry checker 只掃 Dashboard server import closure 與 dashboard 前端；tests/player-tooling 的外部 Node CLI 不在掃描根。以下是明列的工具端登記，不宣稱 checker 自動涵蓋它。**

| flow | 消費位置 `lib/game-client.mjs` | 觸發／上限／讀取 |
| --- | --- | --- |
| F021 | `login` → POST `/api/account` | 明確 login 一次；`testOnly:true` gate 額外一個 indexed LIMIT SELECT；非 test 拒絕等同錯誤密碼並沿用失敗計數 |
| F019 | `login` → GET `/api/session?view=entry` | 登入 bootstrap 一次；角色綁定，不取冷 HP 當即時值 |
| F001 | `login` → StateEventSource GET `/api/state-stream?delta=1&token=UUID` | 每 session 一條；實際 Web parser／DeltaClient；full/delta/gone/heartbeat/resync/command/position/taken/reject/degraded |
| F010 | `request` 的 `AbortSignal.timeout(15000)` | 單次 HTTP I/O 期限，不讀 API、不重送；stream 本身不用 request 期限 |
| F010 | `login` 的 15000 ms baseline timer | 單次等 first full；未到關閉；不重讀 |
| F010 | `receive` 的 30000 ms watchdog | 每次推送重設單次 timer；靜默關閉；不 fetch、不重連、不決定遊戲結果 |
| F110 | `command` start/stop → POST `/api/automation` | 明確命令一次；UUID＋同 stream 的 x-state-token |
| F103/F101 | `command` tree → POST `/api/world-map-teleport` | 明確命令一次；等待同一推送 map/mode；無 controller GET |
| F110/F103 | `command` 的 60000 ms timer | 單次「結果確認中」，繼續 command wait；0 fetch |
| F001 | `watch` 的 duration timer | 單次結束觀察視窗；不關／重開串流；0 fetch |

實作不使用 `setInterval`、C8 replay、狀態輪詢、post-command GET、自動 resend/reconnect。看著狀態本身不寫遊戲狀態。登入原有 session 寫入未增加；本 PR 新增的 SQL 只有准入 SELECT。

## 驗證與部署後實跑

離線（不讀正式 conf／DB、不啟動服務）：

```sh
node --max-old-space-size=512 --test --test-timeout=15000 scripts/test-g211-game-cli.mjs
node --max-old-space-size=512 --test --test-timeout=180000 scripts/test-g211-game-cli-mutations.mjs
```

兩支皆登記 notify manifest；變異使用既有 structured reporter 與 Node ESM load hook（需 Node 22.15+／24），只改子程序載入記憶體；每子程序 512 MiB、30 秒上限，只把匹配 AssertionError 算 killed。

部署由中控排程，不由此工具部署或重啟。實跑前 Step 0 由既有核准 DB 工具 SELECT：帳號 flag=1、char_num=0、角色不在保護名單、地圖／等級符合掛機門檻、HP>0、可用武器／彈藥、負重／背包空間、補品與補給設定、金錢／耗材；不足先按既有測試準備程序備份並補齊。不要從正式 conf 找帳密，不得選真人。

以該帳號跑上方 login→status→start→watch→stop→status，保存 stdout NDJSON。PASS 必須實際看見 AUTO_FARM 的「掛機中」、stop 推送終態後 Native IDLE 的「待機中」及其 epoch/seq。HTTP 202、離線 fixture JSON、等滿 watch 秒數都不算實機 PASS。不要為了得到 PASS 輪詢或讀整包。當前 PR 的實機證據另列於任務 REPORT；沒有實跑就明記 NOT RUN。
