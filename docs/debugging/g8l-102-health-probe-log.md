# G8L-102 health 探針失敗紀錄

本批只交付來源候選。`/api/health` 保留 HTTP 200 與 `{ ok: boolean }`，
`ok` 仍由 database、login、character、map 四個 TCP 探針共同決定。
連接埠依序維持 3307、6901、6122、5122，timeout 維持 500ms，
公共世界健康快取維持 1000ms 並共用未完成請求。
SQL 查詢失敗維持 `onlinePlayers=0`，不改變 `ok`。

既有 health 區塊移至 `ops/ro-stack/dashboard/public-world-health.mjs`，
Dashboard 大檔減少 41 行，結構基線維持原值。
每個新取樣的失敗探針以 `console.warn` 輸出一筆 JSON；共用或快取命中不重複紀錄。
取樣由 `/api/health` 或既有公共世界健康讀取入口觸發，內部 `serviceHealth()` 保持原回應形狀。
紀錄包含 `event=PUBLIC_HEALTH_PROBE_FAILED`、台灣時間 `timestamp`、`probe`、`reason`。
timeout 固定摘要為 `TCP_TIMEOUT_500MS`；socket error 僅保留六種白名單錯誤碼，
其餘固定為 `TCP_CONNECTION_ERROR`。原始 message、連線位址、帳密及 token 均不進紀錄。

## 驗證與界線

- `node scripts/check-structure-budget.mjs`：PASS，0 violations。
- `node node_modules/vitest/vitest.mjs run`：13 檔、218 測試 PASS。
- 新增 health 測試：15 項 PASS，涵蓋全部 16 種探針組合、timeout、晚到錯誤、
  錯誤摘要白名單、成功安靜、快取、SQL fallback、HTTP status 與公開回應形狀。
- `node node_modules/oxlint/bin/oxlint tests/ops/public-world-health.test.ts`：PASS。
- `npm run lint`：FAIL，27 個既有錯誤，分布於 `local-ingest-exclusion.test.ts`、
  `rainbow-map-double-tap.test.ts`、`map-zoom.test.ts`、`native-combat-log.test.ts`。
  四檔與起始 main `5d5cbe7dbef66a35a455213cedb9046b6eef7796` 的 Git blobs 全相同；
  排除新增測試重跑既有 lint 的 27 條診斷與全量結果完全相同。
- `node --check` 兩個 health 程式檔及 `git diff --check`：PASS。
- 未部署、未重啟、未連正式機或 DB、未開 PR、未改部署工具及收據。
- Live API、Browser、首頁載入、API p50/p95、操作反應、long task／掉幀：NOT MEASURED。
- 使用既有 node_modules junction；未建立工作樹、複製 runtime 或新增套件依賴。

## Review 處置

| finding | 證據 | 處置 | 理由 |
| --- | --- | --- | --- |
| 新測試型別推導錯誤 | 初次 lint 的 5 條 health 診斷 | FIX_MINIMAL | 加上 cache 型別註記與 fixture Socket 型別，已消除 |
| main 既有 27 條 lint 錯誤 | 四檔 Git blobs 一致，排除新測試後診斷一致 | RETURN_TO_USER | 修改其他工作線超出本卡範圍；CI 通過後 push 條件尚未成立，回中控處理 |

LAST_GOOD = 起始 main 的既有 health 判斷與快取，沒有探針原因紀錄。
CURRENT = 來源與離線回歸通過，全量 lint 維持既有失敗。
FIRST_BROKEN_TRANSITION = TCP timeout/error 直接轉成 false，探針名稱與原因未留存。
ROOT_CAUSE = testPort 只回傳布林值，沒有失敗診斷輸出。
MINIMAL_FIX = 抽出既有 health 區塊、白名單摘要與一次取樣失敗紀錄。
FILES_CHANGED = dashboard.mjs、public-world-health.mjs、public-world-health.test.ts、本文件。
TESTS = structure PASS；vitest 218/218 PASS；新增測試 lint PASS；全量 lint FAIL 27，與 main 一致。
LIVE_ACCEPTANCE = 未執行，來源候選不代表正式環境驗收。
GIT_CHECKPOINT = 本卡本機提交，最終 SHA 見 run RESULT.md。
PRODUCTION_TOUCHED = NO
READY / DONE = NO / NO
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l184-player-test-tooling
DEBUG_TOOL_COMMAND = node ops/ro-stack/tests/player-tooling/test-tooling.mjs inventory --output ../health-inventory.json
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/.codex/worktrees/health-log-run/health-inventory.json；API AST 盤點含 /api/health，另以本卡 15 項離線測試驗證原因紀錄。
DEBUG_TOOL_CHECK = PASS sha256:fd2d2ed8a78ac277
