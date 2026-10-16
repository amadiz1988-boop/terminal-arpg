# G8L-211 fixture 指令 wake RCA 4.1 摘要

原始調查：`E:/codex-task-data/g211-cmd-wake/RCA.md` 第 4.1 節。
本摘要限於 Web 測試指令入列後缺少 command wake 的修正。

一般玩家指令在 INSERT 後呼叫 `notifyPersistentAgentCommand()`。
修正前，`createTestFixtureCommandTransport` 與 `createM1AcceptanceFixtureTransport`
在 INSERT 完成後直接讀回指令，未通知 Native 提前處理佇列。

兩個 transport 現在接受預設空函式的 `wake` 選項，在成功 await INSERT 後、讀回前呼叫一次。
Dashboard 共用的 transport 建構位置傳入既有 `notifyPersistentAgentCommand`，
沿用其 loopback UDP `PA_WAKE_V1` 通知。准入拒絕與 INSERT 失敗不呼叫 wake。
保留既有 INSERT IGNORE 行為；其忽略重複資料時仍會發送通知。

兩份 fixture 測試都已重現修正前缺少 wake，修正後驗證順序為
`insert → wake → read`，並涵蓋拒絕、INSERT 失敗與省略 wake 選項。
M1 測試的設定及 launcher 斷言同步目前 main；設定與 launcher 本身未變更。

本次未新增輪詢、DB 備援、重試或 Native 修改。
本機測試證明呼叫順序；Native 取指令延遲、Browser、Live 與 Production 未驗證。
