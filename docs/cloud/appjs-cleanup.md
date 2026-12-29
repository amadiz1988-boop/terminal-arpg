# app.js 收尾：查「開始掛機」的推送結果、刪掉不再用的處理

先讀 `cloud-common.md`。等 `appjs-m10-m14` 的 PR 合併後才開始。兩件各一個 PR。

## 1. 開始掛機為什麼沒採用推送的結果
- 事實：`scripts/no-polling-allowlist.mjs` 有一列 `A4_RESULT:farm.start`，期限 2027-01-15。意思是：伺服器已把指令結果推給頁面，但 `StateDelta.commands.latest` 沒記到。原因沒人查過。清單裡寫的「由 `settleAutomationCommand` 另行結算」只是推測。
- 要做：用 `scripts/lib/g211-tt/runner.mjs` 的測試架重現，找出結果在哪一步被丟掉或改走別條路。
- 如果是頁面漏接：改成和其他指令同一條路，刪掉那一列。
- 如果是測試架看錯地方：修測試架，附證明，再刪那一列。
- 完成條件：那一列消失；`test:g211-tt`、`check:no-state-polling` 沒有新紅；開始、停止、連按、斷線重連四種情況各有測試；每次結果後的讀取次數是 0。

## 2. 刪掉 `patch` 事件的處理
- 事實：伺服器已不送 `patch` 事件，流程登記標成沒有來源，期限 2027-01-31。頁面還留著 `app.js` 的 `addEventListener('patch', …)` 和 `state-delta.js` 的 `patchPartial`。
- 要做：先證明伺服器端確實沒有任何地方送；再刪頁面處理、只服務它的函式與測試、流程登記那列。`partial` 這條路別的事件（例如 `service`）也在用，**不可一起刪**。
- 完成條件：整個 repo 找不到 `patch` 事件的送與收；其他事件的測試沒有新紅。

不碰：`dashboard.mjs`、`odin-*`、`npc-chat*`。
