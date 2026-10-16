# G8L-211 FIX C ADDENDUM 交付

追加來源修正已推送：`40277a480022dc4221d23907b4e9a8fb1a2474c7`，分支 `fix/G8L-211-stream-waiting`，已核對 origin 同 SHA。保留前輪修正與 telemetry WIP ancestry。文件提交後的最終 branch SHA、CONTROL_LOG 與 Linear 同步結果寫入 `E:/codex-task-data/g211-fixC/done2.txt`，避免遞迴宣告文件自身 SHA。

完成所有重連／TCP 重送一律 SUB、不附 seq；同 token replay-null 有 mirror 立即 hotFull，無 mirror 僅在 attach 請求一次 snapshot；gap／等待中的 delta／drain／timer 不再請求 snapshot。保留前輪 waiting 30 秒上限、late full 套用、等待日誌、combat 409 page block 及 telemetry 8192-byte batching／409／413 不重送。

| 指定驗證 | 最終結果 |
| --- | --- |
| `npm run -s test:g211-notify` | PASS，402 total／401 PASS／1 既有 SKIP／0 FAIL，含真實 Native 元件測試 |
| `npx vitest run` | PASS，23 files／326 tests |
| `npm run -s lint` | PASS |
| `node scripts/check-no-state-polling.mjs` | PASS，0 polls／0 periodic rereads |
| `npm run -s test:structure-budget` | PASS，11/11 |

新增六項回歸在修改前 0 PASS／6 FAIL，修改後 6/6 PASS。真實 Native 元件測試另為 1/1 PASS：e5a39304 原始 TcpHubTransport／Notifier 確實忽略 RESUME，Web SSE 重連與兩個 entry TCP 重連仍收到 full。只編譯原始 headers 與本項 test adapter，使用 fixture SnapshotProvider，臨時 loopback 埠由 OS 配置，子程序正常退出。Native source／production／DB 未修改，未啟動 map-server 或第二套遊戲 runtime。

完整 map-server／100 viewers／正式 Browser／Production acceptance 為 NOT_RUN／NOT_MEASURED。可供重播的 Native exe、符號、固定來源 hash、build receipt 與本機測試記錄保存於 `.local/g211-control/`；headers、binary 與證據不入 Git。成功後清理本 run 的三個 compiler intermediates。沒有測試瀏覽器或本 run 的 harness 殘留。

額外實際結構預算 checker 唯一 FAIL 為既存 gacha 測試 868／800 行，前輪與原始基線相同，未修改。app.js 11810／11811、state-sse.mjs 799／800。所有命令、中途失敗、最終結果與 review 處置見 [PR.md](PR.md)。

整批 fix C 精確 runtime 部署清單，均為修改，須依正式 owner 的單項增量流程採用：

1. `ops/ro-stack/pa-notify-relay.mjs`
2. `ops/ro-stack/state-sse.mjs`
3. `ops/ro-stack/dashboard/app.js`
4. `ops/ro-stack/dashboard/state-delta.js`
5. `ops/ro-stack/dashboard/player-web-observability.js`
6. `ops/ro-stack/dashboard/index.html`

本輪 runtime 增量僅前兩檔；四個 client 檔沿用前輪 bytes 與 cache-busting 版本。其他檔案為 package.json、fixtures、測試、test adapter 及交付文件，不屬 runtime 部署清單。沒有 DB schema／資料變更。

[NATIVE.md](NATIVE.md) 已更新 Web 合約修正與真實 Native 元件驗證，保留角色 150069／150075 的前輪唯讀日誌證據。其正式重連精確時間、等待秒數與當時 Native source／exe 對應仍為【資料不足，無法確認】。目標 N≤100／首包≤1秒維持待正式驗收。[RESTARTS.md](RESTARTS.md) 保留前輪唯讀查核結果，本輪沒有重新讀正式日誌。

本輪未 force push、推 main、建立 PR、合併、部署、重啟服務、操作正式玩家、寫 DB 或連正式 notify port。PR 由 parent 建立。狀態為 SOURCE_CANDIDATE／LIVE_NOT_PROVEN。全專案進行中分支數未確認；既有 done.txt 與 .local 證據為本機項目，不納入產品提交。
