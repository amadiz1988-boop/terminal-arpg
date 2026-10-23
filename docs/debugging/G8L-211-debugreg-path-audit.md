# G8L-211：清除 debug registry 的失效外部路徑

2026-10-23（台灣時間）。基準 `6caebaba3d636b263eed50640759544100e20eb7`。

## 原廠對照

- rAthena 原碼 `src/map/CMakeLists.txt:4,12-22,35-41`：以 `CMAKE_CURRENT_SOURCE_DIR` 發現當前來源並註冊至同一 build target，不硬綁其他工作樹。已親讀本機 Native HEAD `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a` 的乾淨檔案；[上游同類來源](https://github.com/rathena/rathena/blob/master/src/map/CMakeLists.txt#L4-L41)。這是工具來源定位的類比，不宣稱原廠有本專案的 debug registry。
- roBrowser [固定 SHA 的 tools/build/worker.js:51,60-61](https://github.com/vthibault/roBrowser/blob/e4b5b53aa1f8b7e429bfa987ab321c96502ba1da/tools/build/worker.js#L51-L61)：`baseUrl: '../../src/'`，text/jquery 使用相對來源根的模組位置。已親讀原碼；不虛構閉源 RO 官方客戶端的內部工具實作。
- 本專案差異：registry 同時登記 Web repo 與外部 Native 工具，所以不能全面禁止絕對路徑。此差異不妨礙原廠「從當前來源樹定位」的做法；本次直接照做，不另造設計、欄位、例外或驗證器。

## 失效項與處置

以下行號均為 `docs/debugging/debug-tool-registry.json` 的 `path` 行（本次只替換字串，行號不變）。每一項原路徑均經 `existsSync` 確認不存在；對應相對路徑均存在且已被 Git 追蹤。這些工具也供既有 gap 的 `closedBy` 作來源／測試證據入口，因此移除失效的外部位置、改指 repo 內對應來源，而不是刪工具 ID 破壞歷史關聯。

| 檔:行／工具 | 失效的原路徑（完整） | 原因與 repo 內等價來源 |
| --- | --- | --- |
| `debug-tool-registry.json:558` `krm-composite-predecessor-current-v2` | `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-rollover-admission.mjs` | 外部工作樹來源不存在；改 `ops/ro-stack/krm-rollover-admission.mjs`；同檔 `:604` 仍提供 `precheckCompositePredecessor`，`:649` 呼叫 `assertCompositeState`。 |
| `debug-tool-registry.json:849` `hunt-live-weight-projection` | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3/scripts/test-hunt-live-weight-projection.mjs` | 外部工作樹來源不存在；改 `scripts/test-hunt-live-weight-projection.mjs:37-51`，現行 Native frame 重量投影／零值／下一 frame 回歸。 |
| `debug-tool-registry.json:913` `g104-card-feedback-cost` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/diagnose-card-synthesis-feedback.mjs` | 外部工作樹來源不存在；改 `scripts/diagnose-card-synthesis-feedback.mjs:1`，既有 controller 注入成本診斷，非真實延遲。 |
| `debug-tool-registry.json:930` `g104-kafra-request-cost` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-kafra-web.mjs` | 外部工作樹來源不存在；改 `scripts/test-kafra-web.mjs:94,109`，快速連點／pending projection request cost 回歸。 |
| `debug-tool-registry.json:950` `g104-card-browser-feedback` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/card-synthesis-browser-fixture.mjs` | 外部工作樹來源不存在；改 `scripts/card-synthesis-browser-fixture.mjs:179,189`，同類 DOM／reel 顯示時間 fixture。 |
| `debug-tool-registry.json:970` `g104-merchant-entry-request-cost` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-merchant-web.mjs` | 外部工作樹來源不存在；改 `scripts/test-merchant-web.mjs:190,213`，避免多餘 catalog GET 且保留 pending identity 回歸。 |
| `debug-tool-registry.json:989` `g106-master-volume-preferences` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-master-volume-preferences.mjs` | 外部工作樹來源不存在；改 `scripts/test-master-volume-preferences.mjs:1`，實際 preference functions 與隔離 SQL adapter。 |
| `debug-tool-registry.json:1008` `g106-presentation-isolated-browser` | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-g106-presentation-browser.mjs` | 外部工作樹來源不存在；改 `scripts/test-g106-presentation-browser.mjs:79-100,136-140`，volume／card reels 呈現 fixture。 |
| `debug-tool-registry.json:1029` `hunt-r2-native-observer` | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3/scripts/hunt-r2-native-observer.mjs` | 外部工作樹來源不存在；改 `scripts/hunt-r2-native-observer.mjs:15,31`，既有 beginWindow／collectWindow 證據擷取入口。未執行正式 log 讀取。 |

不宣稱歷史候選和現在來源逐位元組相同。現有 `status`、`limits`、`unavailableReason`、`gapIds`、gap `closedBy`／`resolutionScope` 均原樣保留；本次不重新授予歷史候選的驗收資格。前例：`docs/debugging/G8L-255-path-audit.md:5,41` 保留歷史限制、完整檢查不放寬；`debug-tool-registry.json:892-905` 已採 repo 相對來源並明記不代表舊 pin 或診斷 PASS。

## 工具選擇與修改界線

沿用既有 Node checker、`node:assert`、Git tracking 與共用 localci，未新增依賴／檢查引擎。Playwright、DB 與 Native runtime 無法代替檔案存在／Git tracking 契約，此次不用。原始故障已由既有 `scripts/test-check-debug-tool-evidence.mjs:27-29` 抓到，直接重跑該回歸，不改任何既有測試或期望。

只改 9 個 `path` 值及新增本稽核文件。checker、schema、localci 旗標、command/test、工具狀態與 gap 關聯均不變。其他有效外部 Native／證據路徑保持原狀。不碰正式機、設定、DB、runtime、UI、通訊流程或流程 registry。

## 改前實際輸出

直接 `node scripts/check-debug-tool-evidence.mjs` 為 usage error（exit 2，`--report is required`；`scripts/check-debug-tool-evidence.mjs:320-321`）。以下完整 registry 檢查不帶 `--repository-paths-only`：

```text
$ node --max-old-space-size=2048 scripts/check-debug-tool-evidence.mjs --registry-only
DEBUG_TOOL_REGISTRY = FAIL
  - TOOL krm-composite-predecessor-current-v2: path not found C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-rollover-admission.mjs
  - TOOL hunt-live-weight-projection: path not found C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3/scripts/test-hunt-live-weight-projection.mjs
  - TOOL g104-card-feedback-cost: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/diagnose-card-synthesis-feedback.mjs
  - TOOL g104-kafra-request-cost: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-kafra-web.mjs
  - TOOL g104-card-browser-feedback: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/card-synthesis-browser-fixture.mjs
  - TOOL g104-merchant-entry-request-cost: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-merchant-web.mjs
  - TOOL g106-master-volume-preferences: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-master-volume-preferences.mjs
  - TOOL g106-presentation-isolated-browser: path not found C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-g106-presentation-browser.mjs
  - TOOL hunt-r2-native-observer: path not found C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3/scripts/hunt-r2-native-observer.mjs
DEBUG_TOOLING_MANDATORY_V1 = FAIL
EXIT_CODE=1
```

既有 checker 回歸改前在第一個 `canonical registry is valid and every path exists` 斷言 FAIL（exit 1）；repository-only 模式改前 PASS。

## 改後與變異實際輸出

```text
$ node --max-old-space-size=2048 scripts/check-debug-tool-evidence.mjs --registry-only
DEBUG_TOOL_REGISTRY = PASS
DEBUG_TOOLING_MANDATORY_V1 = PASS
EXIT_CODE=0

$ node --max-old-space-size=2048 scripts/check-debug-tool-evidence.mjs --registry-only --repository-paths-only
DEBUG_TOOL_REGISTRY = PASS
DEBUG_TOOLING_MANDATORY_V1 = PASS
EXIT_CODE=0

$ node --max-old-space-size=2048 scripts/test-check-debug-tool-evidence.mjs
DEBUG_TOOLING_CHECKER_TESTS = 25 PASS
EXIT_CODE=0
```

變異使用 checker 既有 `--registry <暫存JSON>`，每次只加回原 9 項之一的不存在外部路徑，執行真實完整 CLI（每個 child 15 秒 timeout、2048 MiB heap、1 MiB 輸出上限）；不修改 repo 或既有測試。9/9 都只命中被加回的那項、exit 1；每個 mutant 的 repository-only 模式仍 exit 0，證明沒有偷改兩種模式的界線。

```text
MUTATION 1: krm-composite-predecessor-current-v2
DEBUG_TOOL_REGISTRY = FAIL
  - TOOL krm-composite-predecessor-current-v2: path not found C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-rollover-admission.mjs
DEBUG_TOOLING_MANDATORY_V1 = FAIL
EXIT_CODE=1
REPOSITORY_ONLY_EXIT_CODE=0
MUTATIONS killed=9 survived=0
```

完整原始輸出與可重跑變異膠水：`E:/codex-task-data/g211-debugreg/{pre-exact-command.log,pre-full.log,pre-repository.log,pre-tests.log,pre-inventory.json,post-full.log,post-repository.log,post-tests.log,mutations.log,verify-mutations.mjs}`。最終 HEAD 綁定、完整 localci、送審清單與 PR 結果由同資料夾 `REPORT.md` 記錄，避免在提交內遞迴記錄自身 SHA。

## N=1000 與待實機測試

INFERENCE：此檔為開發期 registry，不加入遊戲熱路徑；N=1000 時 runtime 增量為 0 SQL／0 requests／0 bytes，沒有新 route、SSE、frame、timer 或重試。不宣稱實測玩家延遲或 live 功能 PASS。

角色準備／待實機測試：不適用。驗收只涉及離線路徑資料及真實 checker；不需也未觸碰正式機。
