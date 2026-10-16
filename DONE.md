# G8L-211 FIX C 交付

來源修正已推送：`7b67684fd00fb9fb5b4b2edf6be443e24cbcea4b`。
分支：`fix/G8L-211-stream-waiting`，已設 upstream 並核對 origin 同 SHA。
保留既有 WIP `13725e1aa3c6ec084b664f5b11c353ea9b7a9dd1`。沒有推送 main、建立 PR、部署、重啟、DB 寫入或 notify-port 連線。

完成 degraded 等待及 30 秒上限、晚到 full 套用、等待次數與秒數日誌、fresh full 的 SNAP 缺口、combat rollout／409 停止重試、telemetry UTF-8 8192-byte 分批與 409／413 不重送。

指定驗證：

| 命令 | 最終結果 |
| --- | --- |
| `npm run -s test:g211-notify` | PASS，394 PASS／1 SKIP／0 FAIL，共 395 項 |
| `npx vitest run` | PASS，23 files／326 tests |
| `npm run -s lint` | PASS，exit 0 |
| `node scripts/check-no-state-polling.mjs` | PASS，0 state polls／0 periodic rereads |
| `npm run -s test:structure-budget` | PASS，11/11 |
| `node scripts/check-debug-tool-evidence.mjs --report PR.md --final` | PASS，sha256:26eb3f2ab145588c |
| `git diff --check` | PASS |

另執行實際結構預算 checker，唯一 FAIL 為基線即存在的 `scripts/test-gacha-transaction.mjs` 868 行，上限 800；基線與本項相同，未擴修。app.js 11810／11811 行，state-sse.mjs 800／800 行。施工中曾出現一次 616 ms 大於 600 ms 的 latency budget 失敗，最終完整重播全綠，門檻未變。全部驗證命令、基線紅燈與中途失敗見 [PR.md](PR.md)。

精確 runtime 部署清單，均為修改且須一起採用：

1. `ops/ro-stack/dashboard/app.js`
2. `ops/ro-stack/dashboard/state-delta.js`
3. `ops/ro-stack/dashboard/player-web-observability.js`
4. `ops/ro-stack/dashboard/index.html`
5. `ops/ro-stack/state-sse.mjs`

其餘改動：package.json；新增 `scripts/test-g211-stream-waiting.mjs`；更新 telemetry-413、review6／7／8、snapback-r12／r13／r13b／r14b／r14e／r14e2 的測試；PR.md、NATIVE.md、RESTARTS.md 與本交付文件。測試／文件不屬於 runtime 部署清單。

[NATIVE.md](NATIVE.md) 分列 Web 已確認的 SNAP 請求缺口及 Native 固定 ref 的 RESUME／owner／provider／budget 行為。角色 150069 的 11 次、150075 的 2 次 degraded 已列原始日誌行號；舊日誌缺少時間戳與起訖，精確重連時間、等待秒數及正式 Native 根因為【資料不足，無法確認】。N ≤ 100 viewers／首包 ≤ 1 秒保留為 Claude 的待驗收目標。

[RESTARTS.md](RESTARTS.md) 列 19:01、19:50、19:56、20:15 台灣時間的 stop／child_start／start 與 PID。指定 err/out 檔沒有未處理例外或無紀錄退出的證據；部署原因及完整 OS crash history 未驗證。

正式 Browser、首頁載入、主要 API p50／p95、操作延遲、long task／掉幀及 Production acceptance 均未執行。此為已推送的 source candidate，PR 及後續採用由 parent 處理。全專案進行中分支數未確認。

本文件提交後的最終分支 SHA、CONTROL_LOG／Linear 同步結果寫入本機 done.txt 及對話回報，避免在文件內遞迴宣告自身 SHA。
