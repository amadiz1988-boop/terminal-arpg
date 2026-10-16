# G8L-211 FIX C Native 首包交接

目標：N ≤ 100 viewers，重連第一個有效 Native full ≤ 1 秒。這是交接驗收目標，本次未量測正式環境或 100 viewers。前輪僅讀取來源及既有 Dashboard 日誌；本輪另使用 e5a39304 原始 notify 元件的獨立 C++ harness。未登入、操作角色 150069／150075，未連接正式 notify port。

## Web 端已確認並修正

`ops/ro-stack/state-sse.mjs:attach()` 在同 token 已有 channel、replay 為 null 時，現在優先用有效 mirror 呼叫 hotFull；沒有 mirror 才請求一次 SNAP。前輪「有 mirror 改送 SNAP」已由 ADDENDUM 取代。SNAP 的自動呼叫點僅保留 attach，gap／等待中的 delta／drain／timer 均不發送。

`app.js` 原本在 `degraded` 關閉 SSE，會立即 UNSUB，最後一個 viewer 離開時 relay 刪掉 channel 及 mirror。後續重連又從空鏡像開始。現在保留同一條 SSE，等待上限為收到 `degraded` 後 30 秒，late full 直接套用。逾時才關閉並回登入；onerror／gone 維持真實斷線流程。

Dashboard 重啟後，`PaNotifyRelay` 的 `channels` 從空集合開始。`mirror()` 在 channel 不存在、awaitingFull 或 epoch 尚未建立時回 null。`TcpHubTransport` 斷線會清除輸出佇列；重新連線時對所有 entry 重送 SUB，Web resume intent 也使用 SUB，不附 seq。`requestSnapshot()` 受每角色 `snapshotRetryMs` 限速，未連線時 transport 回 false，沒有持久化 SNAP，也沒有定時重取。這些是 Web 來源確認的生命週期，無法單憑它們判定某個正式 Native 封包未送達的原因。

來源：`ops/ro-stack/state-sse.mjs` 的 attach／tick／close、`ops/ro-stack/pa-notify-relay.mjs` 的 subscribe／unsubscribe／requestSnapshot／hubState、`docs/g211/notify-wire-protocol.md`。

## ADDENDUM 真實 Native 元件重連驗證

固定來源 `e5a39304cd9c60cf61c6770c8f0b354b87037c6e` 的 `persistent_agent_notify.hpp` 與 `persistent_agent_notify_tcp.hpp` 從 Git object 逐位元讀出並驗證 SHA256。以 `scripts/g211-native-notify-harness.cpp` 呼叫原始 TcpHubTransport／Notifier，使用 fixture SnapshotProvider；Native headers 未修改，沒有啟動 map-server、login、char、DB 或第二套遊戲 runtime。

`node --test scripts/test-g211-native-reconnect.mjs` 在指定 `G211_NATIVE_NOTIFY_HARNESS` 後 PASS：raw RESUME 後僅收到 PONG，證明原始 parser 丟棄未知指令；Web SSE 關閉再 resume 收到 full；TCP 斷線後兩個 fixture cid 700001／700002 均經 SUB 收到新 full。首次測試臨時埠 58289，完整 notify 重播臨時埠 53739。每次 harness 經 stdin 正常停止，listener 隨 transport 析構關閉。此結果證明 Native 元件與 Web 線路相容，完整 map-server／正式 gameplay／100 viewers 首包效能仍為 NOT_RUN／NOT_MEASURED。

來源與 build receipt、headers／exe hash、符號及中間檔清理清單保存於 `.local/g211-control/native-e5/record.json`；詳細重現命令見 PR.md。SUB 在多 Web node 情境會重新取得 ownership，取代舊測試預期的 RESUME 非搶占行為，這是 ADDENDUM 指定的線路語意；正式多 node 行為未驗證。

## Native 端來源查核，與正式因果分開

唯讀查核來源為 `C:/Users/Administrator/source/ghost-island-rathena` 內固定 ref `fix/G8L-211-step6-native`，SHA `e5a39304cd9c60cf61c6770c8f0b354b87037c6e`。工作目錄 HEAD 是 `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`，其檔案未含同版 notify 模組，因此以 Git object 讀取上述固定 ref，未改動 Native。此 ref 與正式 exe 的來源對應為 UNKNOWN，以下只描述該版本的確切行為。

| 查核項目 | 固定來源證據 | 正式事件歸因 |
| --- | --- | --- |
| RESUME 協定 | `persistent_agent_notify_tcp.hpp:handle_line()` 有 SUB／UNSUB／SNAP／PING 分支，沒有 RESUME 分支；追加修正前 Web 會送 RESUME，現在一律 SUB | Claude 須對照正式來源確認，現有證據無法證明正式 exe 缺同分支 |
| SNAP ownership | 同檔約 375 行，只有 owners 中同一 connection 的角色可排 SNAP，其他請求增加 ignored | 正式 ignored／owner 狀態沒有逐請求證據，UNKNOWN |
| Native admission／輸出 | 同檔約 100 行，8 個 Web node connection 上限，786432 bytes 每 node buffer；overflow 丟棄 node；heartbeat silence 15 秒釋放 ownership | viewers 與 node connection 為不同分母；正式計數 UNKNOWN |
| Resident provider | `persistent_agent_notify_glue.inc:notify_provider()` 檢查 runtimes、resident、auth_pending、sd、map_id2sd 與 fd；不符合時回 false，Core 送 gone | 兩位角色當時 provider 狀態 UNKNOWN；未查 DB |
| 啟用條件及排程 | glue 的 enabled／port gate、notify tick 100 ms；`persistent_agent_notify.hpp` 的 debounce 200 ms、每 tick full count 250、bytes 393216 與 owner buffer room gate | source 常數無法證明實際排程延遲；正式 queue age／provider duration UNKNOWN |

Claude 的最小下一步：先對照正式 source／exe receipt 確認 RESUME handler；以既有測試角色記錄 SUB／RESUME／SNAP 收到、owner 判斷、provider 開始／完成、full 入佇列／送出，使用同一 cid／epoch／seq 與單調時鐘。再以 N=1、10、100 viewers 驗證 Dashboard restart 和 overlap reconnect 的首包上限，另記 node 數、queue depth、ignored／reject／overflow。完整 full 到達前維持等待期限及原有 authority，沿用單一 runtime。

## 兩位角色的既有日誌

共同根目錄：`C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/dashboard/`。2026-10-16 的唯讀檔案查核如下。表中行號為原始 err.log 的 1-based 行號。

| 角色 | 檔案及行號 | 次數 | 精確重連時間 | 實際等待秒數 | no-mirror 來源 |
| --- | --- | --- | --- | --- | --- |
| 150069 | `20261016-201544-742-2ae904327fe34c4393cd3f01a26152bd.err.log`，100、107、120、133、134、141、148、202、203、242、243 | 11 | UNKNOWN | UNKNOWN | 每行為 `STATE_SSE_FULL_DEGRADED`，reason=`resubscribe` |
| 150075 | 同檔，1、2 | 2 | UNKNOWN | UNKNOWN | 同上 |
| 150075 | `20261016-190158-884-587b3493712945df865f5a5d146a19a9.err.log`，20、22、33、35、46 | 5 | UNKNOWN | UNKNOWN | 同上 |

這些 `degraded` 行沒有時間戳、viewer token、等待起訖或 mirror 狀態。檔名前綴表示檔案建立批次，不能當作個別重連時間；相鄰 safety-miss 的 detectedAt 也不能替代重連時間。舊 broker 的 `fullWaitMs=1500` 是程式門檻，不能填成實測等待。舊 client 無條件把事件 reason 設為 `no_mirror`，已有 mirror 但缺 fresh full 的路徑也會觸發，所以實際 Native no-mirror 根因為【資料不足，無法確認】。

同日 `web-experience-telemetry-2026-10-16.ndjson` 的既有 aggregate rows 沒有 characterId／charId，也沒有可直接歸屬兩人的 reconnect metric；未用匿名資料猜測身分。

本次新增 `STATE_SSE_FULL_DEGRADED` 的 at／count／waitedSeconds／mirrorAvailable／hubHealthy，以及結束時 `STATE_SSE_FULL_WAIT` 的 waitedSeconds／outcome，無新增 DB 查詢。離線結果：延遲 3 秒及 10 秒的 full 分別記錄 1.5 秒及 8.5 秒等待；30 秒逾時關閉記錄 30 秒。這些是隔離時鐘驗證值，正式採用與正式量測均為 NOT_RUN。
