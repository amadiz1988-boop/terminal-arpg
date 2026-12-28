# 修好主線自動檢查（G8L-293）

一律用繁體中文。先讀 `AGENTS.md` 和 PR #1077 最後兩則留言（接手紀錄）。從最新 `main` 開 `ci/G8L-293-takeover`，合入 `ci/G8L-293-restore-main-ci`（`5fd4d43a4`）。

1. 重現 `ops/ro-stack/tests/player-tooling/test-tooling-protocol.test.ts` 的「倉庫存入 submit: REQUEST_SEQUENCE_INCOMPLETE」，判定是測試過時還是產品問題。過時就更新測試；是產品問題只寫證據，不改產品碼。
2. 逐項處理 CI fast job 紅燈（actions run 52195237061）：lint 四檔、測試登記孤兒、KRM 來源閉包、Native 輪詢、外觀快照、素材覆蓋。先在最新 `main` 重現，能在雲端修的才修。
3. 需要 Windows、顯示卡、私人素材、資料庫或 Native 才能判定的列清單；不得跳過、放寬或刪除檢查。

不改玩家看得到的行為，不 force push、不推 main、不合併、不部署，公開倉庫不得放私人資料。完成開一個 PR，列出每項原因、修法、修前修後結果。提交訊息結尾加 `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`。
