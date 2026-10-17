# Grok Bot 測試工具能力與說明書索引

GitHub 固定入口：[main/docs/control/GROK_TEST_TOOL_INDEX.md](https://github.com/amadiz1988-boop/terminal-arpg/blob/main/docs/control/GROK_TEST_TOOL_INDEX.md)。設計與素材背景見 [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md)。本機根目錄與 P5／U97 版本保留盤點當時的意義；新工作先核當前 main 與對應 Linear。

核對日期：2026-10-16，Asia/Taipei。G8L-255 修正路徑，逐項處置及額外缺檔見 [路徑稽核](../debugging/G8L-255-path-audit.md)。下文 G8L-178 交接盤點維持原 Done 狀態；其當時範圍限文件，沒有工具測試、SQL fixture、玩家操作、Browser、build、runtime 控制或部署。

這份文件回答「工具做得到什麼、在哪裡、讀哪份說明書、結果能證明到哪裡」。能力以讀到的原始碼與手冊為準；歷史 PASS 保留日期，不代表目前正式環境通過。開工仍先讀當前 main 的 AGENTS.md 與對應 Linear。

## 0. 最高規則：測試工具 GM 權限全開（2026-10-15 01:18 使用者規則）

> **測試工具包含完整 GM 權限，人類指令全部開放。** 為了開發，可自由建立測試帳號與測試角色，任意設定等級、能力、裝備、道具，也可使用不死、無敵等指令，**不需事先詢問使用者**。**測試角色問題不得阻擋部署。** 若舊說明書或規定與此衝突，以此規則為準。

本規則只在本文件宣告；下列舊說明書本體未修改，閱讀時遇到衝突處一律依本節。

### 與新規則衝突的舊規定（SUPERSEDED）

| 檔案 | 衝突內容（原文摘錄） | 狀態 |
| --- | --- | --- |
| `docs/control/GROK_TEST_TOOL_INDEX.md` 第 3 節 C | 「實際 GM 執行仍走已准入 `test-fixture-command.mjs`」「寄信／不死／任意技能的現行可用性【資料不足，無法確認】」 | SUPERSEDED：開發用 GM 指令不需另行准入或詢問；可用性以實際執行結果為準 |
| `docs/control/GROK_TEST_TOOL_INDEX.md` 第 4 節 | 「不能套用手冊歷史角色 150094 當成本次准入」（live 操作需另行准入的前提） | SUPERSEDED：測試角色可自由建立／使用，不需逐次准入 |
| `docs/control/GROK_TEST_TOOL_INDEX.md` 第 10 節步驟 2 | 「GM／SQL 只準備條件」 | SUPERSEDED（限制部分）：GM 可自由調整測試角色；被測核心行為仍應真跑以取得有效證據 |
| `docs/testing/TEST_TOOL_MANUAL.md` 第 68 行 | 「`gm-plan` 只輸出已查命令的計畫……本工具不修改 Native group／allowlist，也不假設該契約已部署」 | SUPERSEDED：不死／任意技能／寄信等開發用 GM 指令可直接使用，不待另行授權 |
| `docs/testing/TEST_TOOL_MANUAL.md` 第 126 行 | 「Native GM／寄信……未完成」列為缺口 | SUPERSEDED（作為阻擋條件時）：測試角色或 GM 準備問題不得阻擋部署 |
| `docs/project-control/developer-diagnostics-console.md` 第 40 行 | 「Operators must satisfy the normal Production gate and approval before invoking it.」 | 部分衝突：若對象為測試角色，依新規則不需事先詢問；涉及真實玩家／Production runtime 的部分不在本規則範圍 |

## 1. 優先入口與版本

1. 新的測試工具先讀 **G8L-184 手冊：`docs/testing/TEST_TOOL_MANUAL.md`**，CLI 是 `ops/ro-stack/tests/player-tooling/test-tooling.mjs`。涵蓋 C 測試身分、A 無瀏覽器協定、B 延遲／趨勢、D Browser 最後。
2. 掛機與補給定位讀 `docs/player-scenario-harness.md`、`docs/player-action-trace-foundation.md`，合法測試前置讀 `docs/project-control/cr-supply-config-test-entry.md`。
3. runtime、PA、command 與事件查詢讀 `docs/project-control/developer-diagnostics-console.md`。
4. 歷史完整 executor／spec／replay 在 G8L-97 保留 Git 版本，見第 8 節。現行 main 沒有該 executor，不能當成已安裝入口。
5. UI、素材及原工作窗背景讀 [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md)；本文件不複製素材或復活舊工作線。

### 路徑根與來源標記

表內 `H/`、`T184/`、`N/`、`M/`、`R/` 接相對路徑即可展開。`P5:path`、`U97:path` 是 Git object 定位，須在 terminal-arpg repo 使用 `git show` 讀取。

| 標記 | 完整路徑／版本 | 本次核對結果 |
| --- | --- | --- |
| H | `C:/Users/Administrator/.codex/worktrees/g8l178-handoff` | 本交接文件；既有 `docs/G8L-178-pc10-handoff`，本輪父提交 `952fefc396791a77000fdd4cda35182d8e3ddcfc` |
| P5 | terminal-arpg main `5d5cbe7dbef66a35a455213cedb9046b6eef7796` | 開始盤點時已核 GitHub main tip 相符；本索引的現行工具來源固定於此 SHA |
| T184 | `C:/Users/Administrator/.codex/worktrees/merchant-handoff-align` | HEAD `55c76954a82c82b5fdc33bfbdb28ba62c9c58be8`，分支 `fix/G8L-28-merchant-handoff-align`；player-tooling 子樹及手冊與 P5 的 Git diff 為空，這兩個路徑的工作區 status 為空 |
| M | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg` | HEAD `80457695b7673768d9d75e310d9fc70c47fc6ef1`，`fix/post-exit-web-auto-v1`；是舊 checkout，缺 G8L-184 新入口／手冊 |
| N | `C:/Users/Administrator/source/ghost-island-rathena` | HEAD `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`，`codex/g8l108-direct-job-native`；Native 工具與合約實體位置，不等於已部署 Native SHA |
| R | `C:/Users/Administrator/.codex/worktrees` | 歷史／候選工具工作樹根，逐份核 SHA 與前置，避免跨版本拼裝 |
| U97 | `38152224e51ac99a2e5c0c62eacbd8d739337c25` | G8L-97 evidence checkpoint 的 Git tree，本機 object 可讀；未重新查核同名遠端 tip |

T184 是現有檔案定位，沒有轉交該 worktree 的寫入 ownership。需要實際執行時，先核該工具與被測 Web 的版本、工作區、依賴及已授測試條件；本輪未查完整工作樹的乾淨度，也未替接手者建立新 checkout。

H 缺 G8L-184 CLI／手冊、debug checker／policy；P5 都有。M 有 debug checker／policy，仍缺 G8L-184 CLI／手冊。別依 H 或 M 的缺檔直接判定成果不存在。

G8L-184 手冊 blob：`6a9197db3af5e2b0c3197721e882def848d314f5`；CLI blob：`0d9459ef3ce2d4ac47817691dc6595b07798ebff`，均取自 P5。

## 2. 能力快速選擇

以下路徑標記 P5 表示已確認在該 Git tree，實際 checkout 的存在性另按第 1 節判斷。這張表提供定位，不表示本次執行過工具。

| 要查的問題 | 工具位置 | 能力與執行邊界 | 說明書 |
| --- | --- | --- | --- |
| 玩家 Web 有哪些可測入口 | T184／P5 `ops/ro-stack/tests/player-tooling/test-tooling.mjs inventory\|generate` | AST 盤點、sourceHash、NEEDS_SCENARIO 模板；產生報告會寫輸出檔 | P5 `docs/testing/TEST_TOOL_MANUAL.md`，A 節 |
| client request、callback、狀態投影 | 同 CLI `protocol --mode source` | 真 client 原始碼搭配 mock server；source PASS 無 Native live authority | 同手冊 A 節；`lib/protocol-check.mjs`、`headless-client.mjs`、`service-actions.mjs` |
| 帳號、角色、前置與還原 | 同 CLI `accounts` | memory 或限定離線 SQL；SQL default dry-run，execute 才寫測試資料庫 | 同手冊 C 節；`lib/account-pool.mjs`、`sql-fixture.mjs` |
| 操作慢、部署前後變慢 | 同 CLI `latency\|trend\|summary` | 樣本與 p50/p95/max、前後比較；source 與 live 分列 | 同手冊 B 節；`lib/latency.mjs` |
| 桌面／手機按鈕與畫面 | 同 CLI `browser-last` | 有效 TEST_PLAYER lease、同來源 A/B 報告與已定義操作；execute 啟 Chrome/CDP | 同手冊 D 節；`lib/browser-last.mjs` |
| 掛機、換圖、翅膀、補給、戰鬥 | P5／H `scripts/player-scenario-runner.mjs` | default dry-run；已授 live 情境走既有認證，觀察 FIRST_BROKEN_TRANSITION | H `docs/player-scenario-harness.md` |
| 哪一層先斷掉 | P5／H `scripts/lib/player-scenario/trace-*.mjs` | 分層 checkpoint、分析、bounded store；目前不是全鏈持久化 trace | H `docs/player-action-trace-foundation.md` |
| TEST_PLAYER 快速觸發補給（原 CR1／CR2，G8L-211 移除真人目標） | P5／H `ops/ro-stack/cr-supply-config-test.mjs` | Admin-only PREPARE／RESTORE 補給設定，會改資料；不產生被測補給結果 | H `docs/project-control/cr-supply-config-test-entry.md` |
| Native fixture 指令合法入口 | P5／H `ops/ro-stack/test-fixture-command.mjs` | Admin→command ledger→Native 權限／終態；會改測試角色 | [Native fixture 手冊](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/main/docs/test-fixture-atcommand-adapter.md)；P5 `docs/project-control/canonical-test-fixtures.json` |
| 經濟專用玩家情境 | P5／H `scripts/economy-test-player.mjs` | default read-only preflight；execute 會 setup、設定、掛機與 cleanup | P5 `docs/project-control/m1-v15-normal-player-economy-preflight-2026-09-26.md`、`scripts/lib/economy-test-player.mjs` |
| runtime／PA／命令／事件 | P5／H `ops/ro-stack/ghost-island-dev.mjs` | 查詢多為唯讀；recover 的 execute 會改狀態 | H `docs/project-control/developer-diagnostics-console.md` |
| source 回歸批次 | P5／H `scripts/test-canonical-web-offline.mjs` | 16 個子程式的 source／fixture 批次；有測試輸出，無正式功能驗收 | 該腳本固定 programs 清單；各子測試 |
| 卡片／商人 UI 區域 | P5／H `scripts/test-card-synthesis-*.mjs`、`test-merchant-*.mjs`、`*-browser-fixture.mjs` | source doubles／本機 mock HTTP Browser fixture；私有素材及 source pin 另核 | [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md)，卡片／商人章；第 7 節 |
| release 後 TEST_PLAYER Browser | P5 `ops/ro-stack/krm-test-player-browser.mjs` | APPLIED identity／scenario hash 綁定；execute true，正常玩家登入與畫面 | P5 `docs/project-control/G8L-171_WEB_ONLY_PREREQS.md` |
| 舊 executor、spec、replay／evidence | U97 [unified-test-executor.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/unified-test-executor.mjs) | 歷史平台來源；readiness、adapter 與 live admission 分開 | U97 [unified-test-platform.md](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/docs/project-control/unified-test-platform.md) |
| Native 狀態／parser／restart source | N `tools/pa-command-contract/test-*.py` | C++ source extraction／stubs／SQLite；不是整個 map-server 或 MariaDB | N 對應 `*NativeContract.md`、腳本及 P5 debug registry |

## 3. G8L-184 現行工具手冊

主入口完整路徑：`T184/ops/ro-stack/tests/player-tooling/test-tooling.mjs`。說明書：`T184/docs/testing/TEST_TOOL_MANUAL.md`。11 個子命令：inventory、generate、protocol、latency、trend、summary、browser-last、native-reference、gm-plan、accounts、production-gate。

下列是手冊中的用法摘錄，本輪未執行。路徑以經核對的 source root 為 cwd；輸出檔與 lease 放 Git 外的核准資料夾，不覆蓋既有證據。

```powershell
# 盤點 client 入口與待填情境；只讀 source，寫指定報告
node ops/ro-stack/tests/player-tooling/test-tooling.mjs inventory --output <inventory.json>
node ops/ro-stack/tests/player-tooling/test-tooling.mjs generate --output <definitions.json>
# 執行 client 源碼的 mock 回覆情境，不接正式 gameplay
node ops/ro-stack/tests/player-tooling/test-tooling.mjs protocol --mode source --output <protocol.json>
node ops/ro-stack/tests/player-tooling/test-tooling.mjs latency --mode source --samples 20 --output <latency.json> --summary-output <SUMMARY.md>
node ops/ro-stack/tests/player-tooling/test-tooling.mjs trend --current <latency.json> --previous <previous.json> --output <trend.json>
# SQL default dry-run；不加 --execute 不寫資料
node ops/ro-stack/tests/player-tooling/test-tooling.mjs accounts --mode sql --database g8l_test_local --operation acquire --role TEST_PLAYER --output <lease-plan.json>
node ops/ro-stack/tests/player-tooling/test-tooling.mjs gm-plan --scenario <scenario.json>
```

### C 身分與合法前置

測試帳號／角色前綴 `jobtest_t184_`，核 `is_test=1`、ownership、role、group；TEST_PLAYER group 0，TEST_SUPERUSER group 99。SQL 只用既有 `g8l_test_*` schema，拒絕 `--production`，不建立 schema、不啟 rAthena。不能用這個離線 SQL fixture 直接改正式 ragnarok。

SQL execute 需要 `G8L_TEST_DB_HOST`／`PORT`／`USER`／`PASSWORD`、`G8L_TEST_PASSWORD` 程序環境；秘密值只留既有 `.ro-secrets`，不放命令、Git、報告或 Linear。pool 預設在使用者 `.ro-secrets/g8l184-account-pool.json`，lease 預設 15 分鐘。離線／非 resident PA 條件、baseline 保存及 cleanup readback 全部維持；cleanupError 身分不重用。

`pool.withFixture(request, execute)` 在 finally 還原角色、背包、技能及 EXP。單獨 acquire 的呼叫端需 finally release。`SUPPLY_RETURN_FIXTURE` 只建立 HP60、免疫關閉等前置；回城、購買、返程、AUTO_FARM 結果必須由被測 Native 產生。

`native-reference` 讀 N 的 groups／atcommands／imports／atcommand.cpp 並 hash；`gm-plan` 只出計畫。實際 GM 執行仍走已准入 `test-fixture-command.mjs`。本地 group 設定、GM 計畫、G8L-187 授權紀錄都不能證明 Native 新契約已部署；寄信／不死／任意技能的現行可用性【資料不足，無法確認】。

### A、B、D 的證據邊界

- A inventory 含結構入口，同一流程可有多筆；READY 是情境定義，covered 另需 hash 相符及每個變體執行成功。NEEDS_SCENARIO、UNCOVERED、INCOMPLETE_COVERAGE 保留，不能報全綠。
- source 模式使用真 request builder／parser／callback／controller，但 server 是 mock。商店／倉庫本版 controller 有明確 state assertions；回覆中的 Native receipt 為 fixture，不能算真交易。
- B 預設每情境 20 次，上限 100；nearest-rank p50/p95，空樣本 null／NOT_MEASURED。source/mock 與 live 不混比；計時版本或 actionId 不同維持 NOT_COMPARABLE／PARTIAL_COMPARISON。
- live 僅明確 definitions、同 origin `/api/` GET 與既有認證；沒有 server trace 時 server processing 仍未量測。`--deployed-sha` 必須與實際 deploymentState 相符。
- 退化預設門檻是增加超過 20 ms 且超過前值 1.2 倍；它是工具門檻，不能取代正式體感。完整缺口在 JSON，SUMMARY.md 最多列 15 項。
- D 先核同來源 A/B、有效 TEST_PLAYER lease、合法 Web session；scenario 定義 actionId、selector 與可見條件。execute 後使用 Chrome/CDP，量 1440×1000、390×844、API p50/p95、操作可見反應、long task、fps、掉幀估算及 screenshot。
- 已測常用範圍 `PRIORITY_COVERED` 與完整入口 coverage 分列；完整動作覆蓋仍有缺口。
- 部署後 latency 明確呼叫才有報告，手冊記 `OPT_IN_NOT_ADOPTED`；不要宣稱 release 已自動採用。

工具自測入口：`node node_modules/vitest/vitest.mjs run --config ops/ro-stack/tests/player-tooling/vitest.config.mjs`，測 accounts／protocol／latency／Browser driver／Native-reference／SQL 負例。這個指令是定位，本輪未跑。package scripts 接線仍列在 G8L-215。

## 4. 掛機、補給與 Action Trace

CLI／manual：`H/scripts/player-scenario-runner.mjs`、`H/docs/player-scenario-harness.md`。核心模組在 `scripts/lib/player-scenario/`，包括 scenario-core、action-registry、trace-adapter／analyzer／schema／store、supply-cycle-recognizer、native-combat-observer。

```powershell
node scripts/player-scenario-runner.mjs --help
node scripts/player-scenario-runner.mjs --matrix --source moc_pryd01 --dry-run --json
```

支援 start-farm、stop-farm、change-farm-map、use-fly-wing、use-butterfly-wing、supply-return、combat-cycle。live 操作需要 `--execute`、已認證 session、正確角色 ownership；不能套用手冊歷史角色 150094 當成本次准入。CLI 還有 support-session 入口，support 證據與普通 TEST_PLAYER 證據分列。

`supply-return` 是 bounded 觀察，不會幫角色缺水或按設定地圖。P5 第 611 行要求既有 AUTO_FARM，第 652 行要求 SUPPLY phase，第 666 行以 `before.map` 作返程地圖比較。它不能單獨驗收「從待機改新掛機地圖，先補給，再回新目標」；那個案例需另外綁定原待機狀態、新目標及真實按鈕流程。

P5 `eventScenarioReady()` 第 35～39 行用事件名稱 Set 判斷；checkpoint 名稱齊全不能單獨證明全部事件先後順序。接手者需保留同角色、同開始命令與新鮮觀察窗，逐步核觸發條件→前往世界樹→正確補給→返程目標→取得目標→正傷害 HIT，以及 UI 提示／傳送動畫終止。ATTACK、到達世界樹或單獨 AUTO_FARM 都不足以宣告整圈 PASS。

PA mode 從 `questJournal.ownership.agentMode`／SERVER_AGENT／fresh revision 查核，保留權威 map、位置、phase 與設定地圖；不把 `liveStatus.mode` 或地點名稱單獨當權威模式。TEST fixture Life 排除情境有 Native observation 分支，EXPECTED_EXCLUSION 不等於漏事件。

Trace analyzer 找第一個 FAIL／TIMEOUT／BLOCKED，之後 NOT_RUN 不算新 bug。bounded store 是 process-local；`x-scenario-trace-id` 全鏈持久化仍有 `TRACE_PROPAGATION_GAP`，不以 header 存在宣稱完整 Native/ledger correlation。Source assertion 與真實有序補給鏈各自列結果。

### CR1／CR2 合法快速前置

檔案：`H/ops/ro-stack/cr-supply-config-test.mjs`；手冊：`H/docs/project-control/cr-supply-config-test-entry.md`；source regression：`scripts/test-cr-supply-config-test.mjs`。

（G8L-211 2026-10-18：CR1 150069 是真人，CR1／CR2 已移除；現在 role 只有 TEST_PLAYER 2000163／150105，且每次確認 is_test=1。以下為歷史紀錄）CR1 賴清德 account 2000102／char 150069，CR2 蕭美琴 account 2000111／char 150075，是這份契約限定的測試身分。Admin API `/api/admin/test-fixture/cr-supply-config` 透過 requestId、expectedRevision、snapshotId 與 Native 終態／CAS readback 做 PREPARE／RESTORE；開關 `RO_TEST_FIXTURE_COMMANDS_ENABLED=1` 是否已在正式載入，本次未查。

前置只調受限 supply config，HP60 行為保留。直接建立低庫存觸發條件，保留 preimage 與 restore；無須等待紅水自然用完。PLAYER_ACTIONS support 身分沒有 Admin fixture 權限，不能繞過認證。PREPARE 成功後仍由正常 TEST_PLAYER 觸發、購買、返程與 Browser 證明結果。

## 5. 診斷 console、fixture transport 與經濟 runner

診斷入口 `H/ops/ro-stack/ghost-island-dev.mjs`；讀 `H/docs/project-control/developer-diagnostics-console.md`。`help`、`capabilities [domain] --json` 不接觸 Production。runtime health／processes／identity／logs、deployment state／receipt、player inspect／fleet／quarantine／commands、events recent、incident latest／procdump、config diff 為讀取。

player 查詢重用 loopback `127.0.0.1:8788` 的既有 Admin transport，必要時使用已存在 `RO_LOCAL_ADMIN_TOKEN` 環境變數；固定 bounded SQL，不收任意 SQL／host／shell。config diff 的 effectiveRuntime 仍 UNRESOLVED，200-row roster 觸頂為 STALE。

`action recover-quarantined <id> --preflight` 只查 roster／transport，無 Native eligibility PASS。`--execute` 會改 runtime/player 狀態，需該次合法授權與 native confirmation，不屬本輪盤點。

fixture transport 是 `H/ops/ro-stack/test-fixture-command.mjs`，合約 `N/docs/test-fixture-atcommand-adapter.md`。TEST_SUPERUSER 只建立前置，TEST_PLAYER 證明功能；Native 檢查 Admin session、test flag、actor/resident identity、已載入 group 及 command allowlist。Native 舊手冊寫「future Web producer」，P5 已有 producer 源碼；兩者日期不同，不能據舊文推斷現場已載入。

`scripts/economy-test-player.mjs`／`scripts/lib/economy-test-player.mjs` 固定 account 2000163／char 150105。default 唯讀 eligibility、狀態／背包 preimage；`--execute` 會呼叫 M1_ECONOMY_SETUP_V1／CLEANUP_V1、設定與掛機並讀回差額。profile 支援只證明 source，執行前另核 deployed Native／registry、隔離條件與原角色使用時段。測試程式 `scripts/test-economy-test-player.mjs`。

## 6. Browser 與體感量測

一般 Web 先走 G8L-184 D。KRM release 驗收入口另為 P5 `ops/ro-stack/krm-test-player-browser.mjs`；手冊 `docs/project-control/G8L-171_WEB_ONLY_PREREQS.md`，輔助 `krm-player-live-binding.mjs`、`krm-player-browser-evidence.mjs`、`krm-web-live-acceptance.mjs`。

KRM runner 必須 `--execute true`、APPLIED transaction identity、identity／scenario SHA256、普通 Player host、真 isTest／group0／正常登入選角；每個 viewport 前後核 identity／lease／journal。它使用已裝 Chrome raw CDP，會建立正常玩家 session 與 Browser profile，不能標唯讀／offline。

輸出到指定新的非 Production 目錄：`functional.json`、`browser.json`、`browser-results.json`、1440×1000／390×844 圖片、checkpoint PNG 與 performance JSON。p50/p95、long task、fps、heap 都附原始樣本；缺值保持 null／失敗。`functional.json` 的名稱不能把已審 Web scenario assertions 擴成所有 Native gameplay 已驗收。

P5 可讀的體感模組還有 `ops/ro-stack/web-latency-trace.mjs`、`web-experience/experience-health.mjs`、`player-web-observatory.mjs`、`production-telemetry.mjs`、`telemetry-aggregator.mjs`。它們處理 Server-Timing、事件／rolling read model；有 source 模組不等於現場 Browser 收集與 consumer 已採用。

Action Trace 延遲查核使用現存 `docs/testing/TEST_TOOL_MANUAL.md` B 節、`ops/ro-stack/web-latency-trace.mjs` 與 `scripts/test-dashboard-state-latency.mjs`；被撤下的缺檔引用及理由見 [G8L-255 路徑處置](../debugging/G8L-255-path-audit.md)。上述入口的能力各依手冊，完整端到端 trace 仍保留既有缺口。

## 7. Source、區域 UI fixture 與 Native contract

`scripts/test-canonical-web-offline.mjs` 固定跑 16 個子程式，每個 timeout 120 秒，輸出 `OFFLINE_SOURCE_ONLY`／各 exitCode／failures。覆蓋 manifest／superset／promotion governance、換圖補給、same-map start、技能樹／圖示、Admin控制、active Web entrypoint、service route、supply synthetic、attack profile、runtime asset materialization。Native source／私有資料／素材依賴仍需準備，不能以這個批次代表全 repo 或正式玩家驗收。

卡片相關入口：`scripts/test-card-synthesis-web.mjs`、`test-card-synthesis-reveal.mjs`、`test-card-synthesis-effects.mjs`、`diagnose-card-synthesis-contract.mjs`、`card-synthesis-browser-fixture.mjs`；商人相關：`scripts/test-merchant-web.mjs`、`test-merchant-service-identity.mjs`、`merchant-browser-fixture.mjs`；另有 refine／kafra／world-tree／service-entry Browser fixtures。先按 [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md) 找 accepted UI／private manifest／原回件包。

`*-browser-fixture.mjs` 是本機 mock HTTP UI，執行會啟測試頁面／服務，與真正 Player Browser 分列。`diagnose-card-synthesis-contract.mjs` 有嵌入 Web／Native pin，P5 有檔案不能取代該 runner 的 source prerequisites。G106 回饋／商人 request-count tests 多是 candidate 注入成本或 doubles，無正式 p95 改善聲明。

Native 實體工具在 `N/tools/pa-command-contract/`：test-authority-read.py、test-parser-boundary.py、test-teleport-restart-predicates.py、test-authority-reconnect.py、test-cr3-direct.py。另有 combat-observation、service-entry、refine-fixture、teleport-map-attach 等 source 測試，合約見同目錄 MerchantNativeContract.md／RefineNativeContract.md／KafraNativeContract.md／CombatObservationNativeContract.md／ServiceEntryNativeContract.md。

CR3 選 case `f1|f6|f8|g141|f5|f10|g138|g138_schema`、`--output <fresh-nonproduction-evidence>`。source-extract C++ 用 MSVC／SQL-engine stubs，restart predicate 可用 in-memory SQLite。`g138` PASS 包含重現 open defect；`g138_schema` 是未啟用 admission 的 source 測試，不能報已修 live durability。

Hub package 說明書 `N/tools/shared-service-hub/README.md`；`test_hub_package.py`、`run_cpp_contract_test.py` 可將 package／compile.log／tests.log／result.json 寫到新的非 source、非 Production 目錄。這些是 source package／C++ contract 證據，不能代替 Native reload、商店購買／倉庫／精煉真交易。

## 8. G8L-97 舊統一平台與服務工具保存入口

原工作窗 G8L-97：`01a0f332-b8d8-7982-87b1-827d901c3c6d`。保留來源：

| 角色 | 保留 ref | 完整 SHA |
| --- | --- | --- |
| 原 source candidate | `origin/codex/g8l97-unified-test-platform-v1-source` | `1485db137fe5a23d517cae4f8322548098a0b4e3` |
| 1.1 continuation | `origin/codex/g8l97-unified-test-platform-v1-1` | `07e17a17653b69e482c6801679441b05fcec9515` |
| evidence／狀態，U97 | `origin/codex/g8l97-unified-test-platform-evidence` | `38152224e51ac99a2e5c0c62eacbd8d739337c25` |
| receipt checkpoint | `origin/codex/g8l97-unified-test-platform-v1-receipts` | `f444ec07b558d178a1928b5f9cf56f1e2afaac26` |

G8L-255 已核 evidence ref 的遠端 SHA 為 U97，並 fetch／核對下列八個歷史檔案；其他 ref 的現況與現場採用【資料不足，無法確認】。沒有找到可直接指向的 G97 專用現行 worktree，不新增。

說明書：U97 的 [unified-test-platform.md](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/docs/project-control/unified-test-platform.md)、[continuation-status](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/docs/project-control/unified-test-platform-continuation-status.md)、`unified-test-deployment-acceptance-v1.md`、`unified-test-platform-source-closure-v1-1-final.json`。程式：[unified-test-executor.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/unified-test-executor.mjs)、`unified-test-acceptance-gate.mjs`、`unified-test-source-closure.mjs`、`scripts/lib/unified-test/`。

規格：`specs/unified-test/` 有 login、merchant、refine、storage、teleport、auto-farm、navigation、live-admission、source-regression、tool-browser JSON。Schema 在 `schemas/unified-test/`：executor.json、test-spec.schema.json、report.schema.json、evidence.schema.json、receipt.schema.json、replay.schema.json。

能力包含 API、CDP Browser、receipt、DB/readback、Native observation、Event Ledger、trace、visual、clock／network fault fixture、health、contract、model、legacy allowlist 及 replay。default 只驗 spec，NOT_RUN；observe 才啟指定讀取／Browser／source adapter；execute 意圖仍不能建立未准入 gameplay transport。這套 L1／L3 等級與 Action Trace 層名稱不同，按原 schema 解讀。

```powershell
# 在目前 terminal-arpg checkout 先取得 U97 object，再直接讀取歷史檔案
git fetch --no-tags origin 38152224e51ac99a2e5c0c62eacbd8d739337c25
git show 38152224e51ac99a2e5c0c62eacbd8d739337c25:docs/project-control/unified-test-platform.md
git show 38152224e51ac99a2e5c0c62eacbd8d739337c25:docs/project-control/unified-test-platform-continuation-status.md
git show 5d5cbe7dbef66a35a455213cedb9046b6eef7796:docs/testing/TEST_TOOL_MANUAL.md
```

2026-10-01 原狀態記平台 56/56、Farm source 83、legacy adapter 5/5、工具 Browser 1440／390／360 PASS；保留當時 1 個 Vitest baseline failure、4 個 lint errors。五個 live admission 仍 BLOCKED，沒有 fixture／gameplay mutation。這些只屬原日期證據，不是本輪重跑或正式驗收。

Replay 保留 `HISTORICAL_CAPTURE`／L3，不重送 gameplay commands，不能升成 fresh live PASS。source closure 用原 Git blob hash；legacy private data 是 `LEGACY_MANAGED_NOT_FULLY_HASHED`，standalone 重建仍有缺口。

U97 的 [legacy.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/lib/unified-test/legacy.mjs) 固定入口：Merchant [test-diagnose-merchant-catalog.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/test-diagnose-merchant-catalog.mjs)、Teleport [test-teleport-validation.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/test-teleport-validation.mjs)、Auto Farm [test-auto-farm-validation.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/test-auto-farm-validation.mjs)、Storage／Refine [test-service-scenarios.mjs](https://github.com/amadiz1988-boop/terminal-arpg/blob/38152224e51ac99a2e5c0c62eacbd8d739337c25/scripts/test-service-scenarios.mjs)。這些固定版本連結只供歷史閱讀；現行 main 的工具改讀 `docs/testing/TEST_TOOL_MANUAL.md`，不把 U97 當成本機可執行入口。

歷史查核工作窗：G89 Teleport `01a0ed3c-b41a-7651-8e7a-3a181d9ea0d6`；G90 Merchant audit `01a0ed3d-aea9-7570-a71b-a9c8cf1bc398`；G91 Refine `01a0ed3d-f0ac-7461-bad5-1fb17606456a`；G92 Storage `01a0ed3e-2e22-7ce2-b534-f0a872950d10`；G93 Farm `01a0ed3e-5c76-7b20-b93b-2e54cc2bd196`。按 session id 讀 `C:/Users/Administrator/.codex/sessions` 的對應 JSONL／JSONL.ZST，只取原工具回件，不喚醒舊任務。

## 9. Registry、說明書與採用缺口

P5：`docs/debugging/debug-tool-registry.json`、`docs/debugging/debug-tooling-policy.md`、`scripts/check-debug-tool-evidence.mjs`。checker 支援 `--registry-only`、`--report <file|->`、`--require`、`--final`、`--json`。PASS 的 sha256 綁報告內容，改報告後需重驗；它檢查工具證據格式／登記，不驗真實遊戲行為。

| 已核對差異／待確認 | 接手處理方式 |
| --- | --- |
| P5 registry 45 tools／27 gaps；H 舊 registry 48／24 | 以 exact source 讀取，不跨版本覆蓋 shared registry；工具數不作可用率或功能完成率 |
| P5 仍帶 `candidateOnly=true`、`registrationScope=G108_G104_G106_CANDIDATE_FRAGMENT`、`sharedAdoption=PENDING_PC_SEMANTIC_APPEND` | READY row 不能證明 shared/canonical 採用；本輪不修 registry |
| 多列硬編舊 R／`.tmp-*` 絕對路徑，policyDoc／checker 指向 M | 執行前核檔案及 source pin，缺失明示 TOOLING_MISSING；不複製舊 producer 到正式機 |
| G184 完整 coverage、SQL fixture 真實設定、TEST_PLAYER／Native補給／GM寄信／Browser、部署 latency 採用未完整驗收 | 讀 G184／G187 最新證據；本索引只核工具 source，不宣稱完成 |
| G97 現行 main 缺 executor，歷史 live cutover 未完成 | 保留原 source／manual；要採用另走既有任務及准入，不從歷史 PASS 推斷 live |
| 卡片診斷嵌入 source pins；舊 latency manual／audit CLI 缺路徑 | 原 owner／Git source 定位後再用；本輪不修工具或擴建測試平台 |

Server Manager 是 runtime 管理／讀取入口，不是功能測試 executor。手冊 `H/ops/ro-stack/server-manager/README.md`；Headless Status／Health／Monitoring／Deployment 唯讀，StartAll -DryRun 只出計畫，啟停／restart 才是 runtime 操作。runtime healthy、runner exit 0、GUI 綠燈都不能代替玩家驗收。

runtime-guard／sentinel 與 `scripts/storage-budget-guard.mjs --plan <exact-plan.json>` 保留既有安全／容量條件。source test 可使用受控 fixture 輸出；禁止第二套 rAthena、OpenKore runtime、任意正式 SQL 或用 fixture 製造預期交易結果。

## 10. 接手最小步驟與本輪交付

1. 在第 1 節定位 exact source 與手冊；讀對應 Linear，先確認被測版本及來源是否改動。
2. 說清玩家流程與驗收結果，挑最小工具及合法最近前置；GM／SQL 只準備條件，核心行為真跑。
3. HTTP 202／QUEUED／ACCEPTED 只記排隊。交易核原 commandId、CONFIRMED、revision／inventoryGeneration、receipt 與 authoritative readback；逾時先查原命令，不自動重送交易。
4. 真實補給逐步核同角色、條件、world-tree 補給、設定目標返程、target／HIT，再做桌面／手機 Browser、UI 條件提示與體感量測。
5. SOURCE／MEMORY／SQL／LIVE_READ_ONLY／TEST_PLAYER／Browser／Production 各自寫結果；未執行就是 NOT_RUN，未知前置保留【資料不足，無法確認】。

本輪已完成能力、位置、manual、版本及採用缺口索引，並連回記憶總索引。測試、runtime、fixture、Browser、production health／evidence_closure、部署及功能驗收全部 NOT_RUN／NOT_MEASURED；沒有新分支或 worktree。


## 11. G8L-184 正式機單項部署驗收入口（Playwright 情境）

入口：`ops/ro-stack/tests/prod-accept/prod-accept.mjs`。以獨立 headless Chromium 對 `https://play.g8land.com` 執行真實 Player 登入、選角與指定操作；供單項部署後驗收使用。本工具本身只執行驗收，不取得 KRM transaction 或 deployment lease，不部署、不重啟服務。證據層級為 `REAL_PLAYER_PATH`；Native 交易與候選版本上線狀態須由對應權威證據另行確認。

在 repo 根目錄執行以下命令；`--out` 最後一層目錄必須全新，父目錄須存在且位於 Git 工作樹外：

```powershell
npm ci --prefix ops/ro-stack/tests/prod-accept --ignore-scripts --no-audit --no-fund
npx --prefix ops/ro-stack/tests/prod-accept playwright install chromium
node --test ops/ro-stack/tests/prod-accept/*.test.mjs
node ops/ro-stack/tests/prod-accept/prod-accept.mjs --scenario ops/ro-stack/tests/prod-accept/scenarios/eris-theme.json --out E:/codex-task-data/g184-prod-accept-run/eris-accept-20261015-230000
```

依賴鎖定於該目錄的 `package.json`／`package-lock.json`，不修改根 package 或要求安裝整個 Web 專案。Linux 執行機須具備 Playwright Chromium 的系統相依套件。

### 憑證與 step 0

僅從執行者家目錄 `.ro-secrets` 讀取檔案；本機路徑為 `C:/Users/Administrator/.ro-secrets`。`test-player.env` 使用 `RO_TEST_PLAYER_USERNAME`、`RO_TEST_PLAYER_PASSWORD`；`db-backup.json` 使用 `databaseUser`、`databasePassword`、`databaseHost`、`databasePort`、`databaseName`。讀取後只載入本程序的 `RO_ACCEPT_*` 環境變數，結束時移除；不接受情境內直接填入憑證，不輸出原值。

DB 帳號必須為既有唯讀 `ro_backup`。瀏覽器啟動前與每個 viewport 開始前，執行參數化 `SELECT`，以登入帳號連接 `login`、`char`、`web_account_flags`；要求唯一角色、`is_test=1`、`group_id=0`，後續核對同一 char ID。角色缺失、多角色、非測試帳號、GM、連線或查詢失敗均為 step 0 FAIL，立即中止整輪。全程 SQL 僅 SELECT。按 `#selectEnter` 前另以同一瀏覽器 session 的 `GET /api/session?view=entry` 核對 accountId／characterId，進入遊戲後再核對玩家頁面身分。

截圖政策在填寫帳密前建立：所有 input／textarea／contenteditable 與登入憑證文字均遮罩，失敗截圖沿用同一政策。報告及 console 訊息過濾登入憑證與 DB 密碼；不保存 trace、影片、HAR、request body、cookie 或 storage-state。step 0 尚未開啟瀏覽器，沒有畫面時記錄空截圖陣列。

### JSON 情境

`version=1`、`name`、固定 `baseUrl=https://play.g8land.com`、`viewports`、`steps`。省略 viewports 時使用 desktop1280（1280×800，is_mobile=false）與 phone390（390×844，is_mobile=true、has_touch=true）；兩者 `device_scale_factor=1`。情境可列自訂尺寸，但 scale 固定 1。

每個 step 有唯一 `id`、`action`、選用 `timeout`（毫秒，預設 15000，上限 120000）、選用前置 `wait: {target, state}`。`target` 使用 `{selector: "CSS / Playwright selector"}` 或 `{text: "完整可見文字"}`，可加 `hasText` 過濾；多筆符合時取第一筆。文字／屬性／數值斷言會等待符合期待，逾時 FAIL。

| action | 欄位與行為 |
| --- | --- |
| goto | `url`，固定 Player origin 內的路徑或網址；等到 domcontentloaded |
| click | `target`，真實點擊 |
| fill-secret | `target`、`secret=username或password`，值只由憑證檔提供 |
| press | `target`、`key`，例如 Enter／Tab |
| wait_for | `target`、`state=visible/hidden/attached/detached`，預設 visible |
| assert_text | `target`、字串 `expected`；預設去除首尾空白後全等，`contains=true` 可含字串 |
| assert_attr | `target`、`attr`、字串 `expected`，嚴格全等 |
| assert_number | `target`、有限數字 `expected`、`compare=eq/gte/lte`；選填 `attr`，否則讀文字；接受一致的千分位（`,`／空白／NBSP／窄空白／全形空白），拒絕不一致或畸形分組；空值與非數字失敗 |
| eval_assert | `expression`，回傳嚴格布林 true；可讀 `identity.characterId` 與 DOM，遵守站台 CSP |
| screenshot | 安全檔名 `name`；選填 `target` 先捲動至該元素，保存原生 viewport PNG |
| navigate_tab | `target`、`more`；目標未顯示時先點更多，再點目標分頁 |
| latency_probe | `stream=events_poll\|state_poll`、僅 `target.selector`、`samples` 1–200；選填 `minSamples`／`domWaitMs`（≤10000）；被動觀察輪詢 state→畫面更新（server／recv／DOM／frame），寫入 REPORT Latency 表；樣本不足 FAIL |

`{include: "common/login.json"}` 與 `{include: "common/character-select.json"}` 展開共用步驟。include 路徑以情境所在目錄為根，只接受根內 JSON 陣列，拒絕循環及逃逸。情境屬須事先審核的可執行測試程式碼，`eval_assert` 只撰寫讀取斷言；情境檔不作不可信上傳入口。

`scenarios/eris-theme.json` 執行：登入 → 選角 → 系統（手機經更多）→ 介面 → 艾莉絲 → 檢查 `uiTheme=heroine-eris` 與 radio `aria-checked=true` → 掛機分頁 → 再檢查主題並記錄 `uiThemeVariant`。另有 `g211-latency-baseline.json`（掛機後 `latency_probe`）、`g211-afk-stop.json`（停掛機）、`g178-draw-*.json`（轉蛋拉霸與真實播放音效）、`skill-point.json`。本入口不呼叫管理員／GM API；網路攔截阻擋明示的 Admin、KRM、deployment、lease 路徑。新增情境時維持普通測試玩家操作範圍。

### 輸出與限制

每輪新目錄包含 `report.json`、`REPORT.md` 與 `<viewport>-<checkpoint>.png`；含 `latency_probe` 時 REPORT 另附 Latency（state→frame p50/p95/max 等）表。逐步欄位：viewport、id、action、PASS／FAIL、三位小數秒數、error、該步 console.error／pageerror、screenshots；失敗會保存 `<viewport>-FAIL-<step>.png`，截圖本身失敗時另記 screenshotError。步驟秒數涵蓋該步操作與截圖耗時。console errors 是觀察資料，獨立列出，步驟判定依動作／斷言結果。

JSON 另含台灣時間、source HEAD、執行器檔案 SHA256、展開後情境 SHA256、唯讀准入身分、viewport 實際 innerWidth／innerHeight／devicePixelRatio、最終 uiTheme／uiThemeVariant。執行中狀態為 RUNNING；全部結束才產生最終 PASS。任一步 FAIL 退出碼 1；當前 viewport 停在失敗點，其餘 viewport 繼續，step 0 身分查核失敗則全部中止。輸入／輸出目錄錯誤同樣回傳非零退出碼。

本工具驗證現場頁面提供的真實玩家路徑，不代表變更已部署、不取代 Native receipt／交易 readback，也不量測完整 p50／p95 或負載穩定性。登入與選角會建立正常玩家 session；直接 DB 操作維持 SELECT-only。
