# HTTP handler Native 等待守門

G8L-211／P-ASYNC-1。依 2026-10-18 中控「守門改兩層」決策；本文件說明檢查契約，不代表已完成部署或玩家驗收。

## 兩層責任

- 靜態 AST 呼叫圖：只報可解析的直接／間接等待呼叫與既有等待值傳遞。未知 callback、未知屬性、動態載入或 eval 本身不是違規；能證明實際目標會等待，才是靜態證據。不能因屬性同名污染其他 receiver。
- 執行期主守門：HTTP 邊界建立 AsyncLocalStorage 範圍，等待函式在入口讀取當前範圍。測試模式以 `HANDLER_NATIVE_WAIT_FORBIDDEN` 拋錯；正式模式只記錄，不改變原等待結果。不得受延遲追蹤開關影響。
- `call`／`apply`／`bind`、optional call、解構、計算屬性、callback、動態 import 等只是呼叫方式；都要經過相同等待入口。範圍須跨 await／callback 保留，不能用同步 stack 代替。

## 邊界與等待來源

真正 HTTP 邊界是 `dashboard.mjs` 的 Dashboard server 與 `krm-source-browser-runner.mjs` 的 source server。舊靜態 roots 另含四個 TCP connect callback，不應因此建立 HTTP 範圍：`dashboard/public-world-health.mjs`、`ops-control-plane.mjs`、`pa-notify-relay.mjs`、`dev-console/providers.mjs`。

依 P-ASYNC 設計 §3 及真實來源盤點，守門涵蓋：

| 等待入口 | 必要檢查位置 |
| --- | --- |
| Dashboard `waitForResetCommand` 及 `awaitLiveRevision` 包裝 | 委派之前 |
| `persistent-agent/stat-command-queue.mjs#waitForCommandResult` | 訂閱、SQL 及終態快取返回之前 |
| `persistent-agent/await-live-revision.mjs#awaitLiveRevision` | 讀 mirror、fast return、訂閱及 timer 之前 |
| `persistent-agent/command-wakeup.mjs#subscribe().wait()` | 每次 wait 呼叫；訂閱在背景建立也不例外 |
| result-wake `listen` 與 relay／transport `onEvent` | handler 手工組 Promise 等結果時不可漏過；背景註冊仍合法 |
| 可傳遞至上述等待的既有 wrapper | 入口不可讓新的動態 caller 借用內部舊例外 |

## 既有例外不是新通行證

`scripts/handler-native-wait-allowlist.json` 的原始 54 列只可縮減；本次剩 53 列。移除 admin-rescue 的 `saveConfig`：真實注入是 `config-storage.mjs#saveCanonicalConfig`，只寫設定檔，不是等 Native 的 `savePlayerConfig`。每列仍附原拆除批次；不能改 `site`、`removeIn` 或 `why` 擴充用途。位置格式遷移不是新增例外，遷移後 `at` 也固定；原始 metadata 與遷移位置以離線 hash 多重集合測試釘選，不依賴 CI 的 Git 歷史深度。

例外綁定精確呼叫，不得豁免整個路由、函式名稱、屬性名稱或整段 async 子樹。包裝函式原有的 leaf 等待獲准，不代表新的 caller 可以呼叫該包裝。permit 必須一次消耗，callee 本體不得繼承可重用 permit；複製舊列 ID、新增 sibling wait、在舊 wrapper 插入等待都必須拒絕。跨 await 的授權依 ALS provenance，不依事後 stack 猜測。工廠注入的 `pass` 列只驗證原建構呼叫，不發等待票；單純建立 closure 不算等待，真正呼叫回傳 handler 仍需自己的精確呼叫票。

離線 generator 掃描所有登記來源，只把有 entry 的來源及精確邊（縮減中的 allowlist＋三個內部橋）寫入 JSON manifest。v3 契約保存 `path`、依 `site/at` 排序的 `site/at/targetKind/scope/branch/source`，以及按穩定 scope 分組的**有序** `(site,at)` 清單。`scope`／`branch` 沿用靜態圖的 AST identity helper：完整具名函式／類別／宣告路徑及分支，不是任意祖先同名。三個內部橋另須精確符合既有 scope；即使保留舊祖先，搬入新的具名 helper 也不合法。不同 scope 群組可排序，但群組內 edge 不排序，因此同函式內不同 edge 的先後改變仍須重產並審核。

`source` 是完整 AST CallExpression（含 callback 及參數）。generator／verify 與 runtime import 同一個正規化模組，單次將 CRLF 與 bare CR 轉成 LF，保留 U+2028、U+2029；轉換冪等，CR＋CRLF 保留兩個換行，canonical／raw line starts 將座標對回原始 UTF-16 source。透明括號及適用的 TS expression wrappers 不得使具名 binding owner 消失；helper 支援 TS AST 不表示 `.mjs` 可包含 TS-only 語法，generator 另用官方 syntactic diagnostics 拒收。不得離線接受而 runtime 拒絕。不提交整檔 sha256 或絕對 line/column；無關來源移位不改契約。`--verify` 比對完整契約，新增、刪除、targetKind、具名 scope、分支、同 scope 順序或登記式漂移仍失敗。靜態呼叫圖仍必須執行，不能只跑產生器取代它。

runtime 首次 legacy 使用時讀取各來源一次，要求每個完整 `source` 錨在該檔唯一出現，且每個 scope 的有序清單完整覆蓋 entries、沒有重複、對應當前 source offset 嚴格遞增；缺失、重複（即使複本在註解／字串內）、換序或 schema 錯誤都不授權。由目前來源按 ECMAScript 換行規則重算 line/column，再以即時同步 issuer 的 stack 座標及三個身分欄位匹配；只知道 site 字串或複製不同寫法的呼叫不能借票。完整 lexical scope／branch 的語意驗證由離線 AST generator/verify 負責，runtime 不引入 parser；發布前必須跑真 verify，不能把 runtime 的字串定位當作 AST scope 驗證。ALS scope、票的一次消耗與 pass 不發票保持不變。

發布 policy 精確納入 context、共用 source 正規化模組與此 JSON，沒有 JSON 萬用規則；不釘不出貨的 source-browser 工具。須將 context、其共用 source 模組與產生的 manifest 同批發布／回退；不相容配對會 fail closed，不能只換其中一份。呼叫點驗證只擷取即時同步 issuer 的最多兩框 stack，還原全域設定；無法解析時不授權，正式模式仍記錄並執行原操作。

## 本機與 CI

```text
npm run test:handler-native-wait
node --max-old-space-size=2048 scripts/check-no-handler-native-wait.mjs --base origin/main
```

完整 notify 回歸由 `npm run test:g211-notify` 執行。執行期 suite 不匯入會啟動服務的 Dashboard 頂層；改抽取真實函式／HTTP callback，配合真實等待模組與記憶體假資料。舊 opaque fixtures 必須實際執行，分辨真正呼叫 Native 等待與只回傳函式的陰性案例，不能刪除困難案例換綠燈。

測試限制：一次一組、Node heap ≤2048 MB、外部逾時與整台可用記憶體 <6.4 GiB 即停。改前 FAIL、改後 PASS、關鍵行變異 FAIL、獨立審查與同條件前後量測均須在派工證據報告列出；命令存在不等於已通過。

## 流程登記及千人負擔

本變更不新增 HTTP 路由、SSE 事件、前端 fetch／EventSource、輪詢計時器、Native frame 或 wake 種類；只在既有 HTTP／等待入口加入本機檢查。此分支尚無 `docs/g211/flow-registry.json`，依鐵律 9 在 PR 交接列出這份差異，不建立萬用略過。

INFERENCE（僅本守門新增量，不包含尚待後續批次拆除的舊等待成本）：N=1000 個同時 handler，新增 SQL 0 句／秒、網路 payload 0 bytes／秒；ALS 狀態依活躍 async scope 存在，不新增每秒掃描或重讀 DB。來源完整性資料應只在載入時有上限地讀取並快取；不得每個指令讀檔或查 DB。違規記錄不得形成無上限記憶體佇列。純 ALS 與每次兩張精確 permit 的合成量測都不等於真 HTTP、Native 或玩家端 p95；後者以每批 1000 個同時 handler 量到同步 stack 驗證的整批競爭成本，不能當成單次孤立呼叫成本。
