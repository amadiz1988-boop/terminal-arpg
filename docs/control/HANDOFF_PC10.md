# PC10 交接給 Grok Bot

G8L-178，唯讀交接報告。查核時間：2026-10-13 14:12 至 14:22，台灣時間。本文件於 14:49 提交為 `91ce771c` 並以 PR #40 送審。程式、正式機、角色、憑證均未修改。本文件記錄查核當時狀態，接手時須讀最新交易與 Linear。

**快照後的 main 變更（2026-10-13 20:01 依 Git 核對）：** `origin/main` 已由 `e45ee02f`（PR #38）前進到 `0813dcd8`。期間合併 PR #39（14:36，Cloudflare 來源 console error 依使用者決策忽略並留證）、#42（18:10，G8L-179 部署工具：KRM v2 bundle 監控、非 Production rehearsal、CI、精簡輸出、tooling-only 延續）、#43（18:49，`.gitignore` 加入 `.serena/`）、#44（19:14，G8L-180 AGENTS.md 模型分工與安全／流程規則）、#45（19:55，G8L-169 HP60 Browser 情境計畫）。下文受影響段落已標明更新；正式機欄位仍是 14:22 快照，未重讀。

**當前重點（2026-10-13 20:10 依 CONTROL_LOG 更新）：HP60 Native 交易已於 19:46:35 FINALIZED rev13，lease released、drift CLOSED（CONTROL_LOG 19:48:20），G8L-169 已於 19:56 設為 Done。依使用者 19:49 決策（CONTROL_LOG 19:50:13），下一步依序為 G8L-181（bundle 重驗加速）、G8L-177；Web 6b189292 移到 G8L-171，只做準備與 rehearsal，不做 Production deploy（gacha 需使用者核准）。工具 PR 合併、服務有 listener、Linear source 卡 Done，均不能替代正式驗收。**

## 1. 工具、路徑、執行方式與使用規則

### 1.1 路徑與來源權威

下列縮寫只供閱讀，執行時使用完整路徑；所有 repo 相對路徑以各自根目錄為準。

| 名稱 | 路徑／來源 | 本次查核 |
| --- | --- | --- |
| W，本交接 worktree | `C:/Users/Administrator/.codex/worktrees/g8l178-handoff` | 分支 `docs/G8L-178-pc10-handoff`，查核時 HEAD `e45ee02fd048fe47dea3333633ef5452de803407`；分支基底仍為此 SHA，不含快照後的 main 工具修正 |
| Web 主資料夾 | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg` | 歷史 canonical 工作目錄；不能據此假定 checkout 就是最新 main |
| Web GitHub | `https://github.com/amadiz1988-boop/terminal-arpg.git` | 查核時 `origin/main` 為 `e45ee02fd048fe47dea3333633ef5452de803407`（PR #38）；20:01 核對為 `0813dcd8ac38bcd68c1dc6fcd5e5a12a45af61e6`（PR #45）。執行工具一律用最新 main，不用 W 的舊 checkout |
| N，Native 原始碼 | `C:/Users/Administrator/source/ghost-island-rathena` | clean，分支 `codex/g8l108-direct-job-native`，HEAD `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`，同名 origin tip 相同 |
| Native GitHub | `https://github.com/amadiz1988-boop/ghost-island-rathena.git`，PRIVATE | `origin/main` 為 `953340a867b90d0f19de301ba146a70225e059b3`；N 的目前 HEAD 與 main 不同 |
| P，正式機 | `C:/Users/Administrator/ghost-island-production/ro-stack` | 原始碼 repo 與 runtime 分開；禁止直接拷檔升版 |
| 正式交易與狀態 | `P/.local/ro-stack/` | state、lease、pending、journal、receipt 是判定依據 |

部署來源必須是授權 GitHub exact SHA、clean/tracked payload、已審 tooling 與正式 admission。歷史 `.tmp-*`、任意目前 HEAD、舊報告與本機副本不授予發布權。授權素材由 private immutable release 提供，不把 licensed binary 或 secret 放入公開 Git。

### 1.2 (a) 部署後無瀏覽器功能測試

| 工具 | 入口 | 能證明／限制 |
| --- | --- | --- |
| 開發診斷 Console | `ops/ro-stack/ghost-island-dev.mjs`；`docs/project-control/developer-diagnostics-console.md` | 固定 runtime、deployment、player、ledger 查詢；依命令分辨唯讀與 mutation |
| Synthetic Player Scenario | `scripts/player-scenario-runner.mjs`；`scripts/lib/player-scenario/`；`docs/player-scenario-harness.md` | API／controller／Native command／authoritative readback／ledger 的 FIRST_BROKEN_TRANSITION；不包含 Browser 畫面證明 |
| 補給 fixture 入口 | `ops/ro-stack/cr-supply-config-test.mjs`；`docs/project-control/cr-supply-config-test-entry.md` | 限定 CR1／CR2 的合法 PREPARE／RESTORE，建立即時補給條件；fixture 本身不能計入玩家循環 PASS |
| APPLIED 身分綁定 | `ops/ro-stack/krm-player-live-binding.mjs` | 核 transaction、owner、lease、fence、journal、bundle／manifest 與來源 SHA，產生 hash-bound identity |

從最新 main checkout 執行下列閱讀／規劃指令，先看 help，避免把 mutation 命令當成查詢：

```powershell
node ops/ro-stack/ghost-island-dev.mjs help --json
node scripts/player-scenario-runner.mjs --help
node scripts/player-scenario-runner.mjs --matrix --source moc_pryd01 --dry-run --json
```

Console 提供 runtime health／processes／identity／logs、deployment state／receipt、player inspect／commands／live-inventory／economy、events、incident、config diff。`action recover-quarantined --preflight` 與實際 execute 必須區分；config 檔差異不能自動證明 effective runtime 已採用。

需要實際 Player 行為時，先取得既有合法 TEST_PLAYER session、固定角色與原 owner scope，依 runner help 提供 `--char`、`--username`／`--credentials`、`--origin` 等輸入。`--execute` 才執行；`--dry-run` 不等於 live PASS。命令形式範例，接手時由 owner 補齊身份與輸入：

```powershell
node scripts/player-scenario-runner.mjs --scenario supply-return --char <charId> --username <testUser> --execute --json
node scripts/player-scenario-runner.mjs --scenario change-farm-map --char <charId> --source <map> --target <map> --username <testUser> --execute --json
```

`supply-return` 是有界觀測，不替角色造低庫存。不要等紅水自然用完：使用已存在、已授權的 Admin fixture 設定需求門檻，再從正常 Player 設定掛機地圖。CR1 為賴清德 account `2000102`／char `150069`；CR2 為蕭美琴 account `2000111`／char `150075`。

fixture 使用 `/api/admin/test-fixture/cr-supply-config`，GET 指定 role，POST PREPARE／RESTORE 依文件傳 fresh requestId、expectedRevision 與 snapshotId；CR2 文件範例門檻 `301`、購買 `501:333`，不改 HP60 規則。`RO_TEST_FIXTURE_COMMANDS_ENABLED=1` 是既有入口啟用條件，未啟用會 fail closed；本次沒有改環境或啟用。Admin 與 Support Player 權限分開，Support session 的 PLAYER_ACTIONS 不包含 Admin fixture。

最小完整循環：待機且補給條件成立 → 設定掛機地圖 → 正確顯示觸發條件與前往世界樹 → 傳送 → 正確購買與 authoritative readback → 回設定地圖 → combat／MONSTER_HIT／kill／loot。核對每個狀態切換的時間、角色、Native receipt、PA ownership／revision；人在世界樹但 PA 還停 combat、動畫結束長黑畫面、補給後未回狩獵，分開記錄 first broken transition。

runner exit `0=PASS`、`1=FAIL`、`2=BLOCKED`。HTTP 202 只代表排隊；必須等 final command status、revision、receipt 與 Native readback。bounded timeout 如實保留，不能改寫成成功。測完依 snapshot／CAS 恢復 fixture，保留 concurrent 設定；不用 direct SQL、假 teleport、第二套 rAthena 或 OpenKore runtime 繞過入口。

### 1.3 Browser 與驗收文件產生器

`ops/ro-stack/krm-test-player-browser.mjs` 是現行 KRM live TEST_PLAYER Browser runner，使用 raw CDP，與前述無瀏覽器 runner 分工。需明確 `--execute true`，使用 identity／scenario 的 exact SHA256、普通 Player host、固定 isTest／groupId 0 身份；Output 必須是 fresh、非 Production 的空目錄。

完整參數與接續範例見 `docs/project-control/G8L-171_WEB_ONLY_PREREQS.md`。入口參數為 `--origin`、`--production-root`、`--identity`、`--identity-sha256`、`--scenario`、`--scenario-sha256`、`--char-id`、`--output`、`--chrome`、`--sample-ms`、`--execute`。不照搬舊交易 fence 或 SHA。

輸出 `functional.json`、`browser.json`、`browser-results.json`、desktop 1440×1000／mobile 390×844 截圖、checkpoint PNG 與 performance JSON。量測首頁、API p50／p95、操作、long task、FPS、JS heap，缺測保留 null／失敗。Native 由 `krm-acceptance-generator.mjs` 核 health＋functional＋browser；WEB_ONLY 由 `krm-web-live-acceptance.mjs` 轉成原 consumer schema。不能只交一張截圖或手填 PASS。

PR #38 已修好等 `#loginSubmit` enabled 且有尺寸後再點擊。**Cloudflare console 阻擋（快照後已由 PR #39 處理）：** G8L-169 的 13:59 紀錄指出 Cloudflare Web Analytics beacon 遭 strict CSP 阻擋，zero-console-error gate 會失敗；當時關閉 RUM 自動注入的 connector 寫入被 `10000: Authentication error` 拒絕。之後使用者 2026-10-13 改為保留 Cloudflare Web Analytics，PR #39（14:36 合併）讓 console gate 只忽略來源為 `static.cloudflareinsights.com`、`challenges.cloudflare.com` 或本站 `/cdn-cgi/` 的 console error；CSP 文字只接受 `Log.entryAdded` 且 source=security，忽略項以 `CLOUDFLARE_ORIGIN_USER_DECISION_20261013` 記入 `ignored_console_errors` 並由下游 gate 重驗。其他錯誤照常失敗。本交接未操作 Cloudflare。

HP60 Browser 驗收情境計畫已由 PR #45（19:55 合併）加入 `ops/ro-stack/plans/G8L-169-hp60-browser-scenario.json`，`target_web_sha` 為 `74290a56`，沿用 a-gacha 至 g-health 七個 slot id，各 slot 實際意義見 `slot_meaning`，不測 gacha。

### 1.4 (b) RO Server Control Center

`ops/ro-stack/server-manager/` 六個檔案均在 Git：`RoServerManager.ps1`、`RoServerManager.Core.psm1`、`RoServerManager.Observability.psm1`、`Install-RoServerManager.ps1`、`deployment-monitor.mjs`、`README.md`。

這是既有桌面「鬼島 Server Control Center」，G102 GUI、G31 observability、G104 deployment read model 的分工已在 PC9 紀錄確認。控制沿 `ro-stack.ps1`、`dashboard-service.ps1` 與服務 `GhostIslandROMariaDB`；AUTO_RECOVERY、AutoStart 預設關閉。部署中鎖控制，duplicate 只警告，不自動殺程序。

從最新 main checkout 查詢的完整指令（W 的舊 checkout 不含 #42 監控修正）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/ro-stack/server-manager/RoServerManager.ps1 -Headless -Action Status -Json
powershell -NoProfile -ExecutionPolicy Bypass -File ops/ro-stack/server-manager/RoServerManager.ps1 -Headless -Action Deployment -Json
node ops/ro-stack/server-manager/deployment-monitor.mjs C:/Users/Administrator/ghost-island-production/ro-stack
```

其他入口為 `-Action Health`、`Monitoring`、`StartAll -DryRun`。安裝捷徑為 `Install-RoServerManager.ps1 -Action InstallShortcut`，需管理員；本交接未安裝、啟停或重啟。OS／本機檔案監控與 Player／Admin 登入是不同權限面。

E 分頁開啟時每 15 秒唯讀更新，讀不到顯示 UNKNOWN；RUNNING 只代表心跳，exit 0 不等於產品成功，關閉 GUI 不終止 runner。Manager log：`%LOCALAPPDATA%/GhostIslandRoServerManager/manager.log`。GUI Backup 歷史標示 Future，不能把 GUI 存在視為已有可還原玩家備份。

**14:22 實測限制（快照後已由 PR #42 修正 read model）：** 當時用 W 的舊 checkout 跑 deployment-monitor，exit 0，但 HP60 顯示 UNKNOWN／RECOVERY_REQUIRED，原因包含 `REQUIRED_DEPLOYMENT_EVIDENCE_ABSENT`、`FINAL_MANIFEST_UNVERIFIED`；舊 read model 只讀 transaction-root manifest。PR #42 的 `ops/ro-stack/dashboard/deployment-status-read-model.mjs` 改為對 `krm-executor-journal-v1` 讀 `bundle/bundle.json` 及其綁定 manifest，並辨識 Native KRM finalize 終結序列（final receipt、`lease-released.json`、`closed.json`、lease 與 pending 皆不存在）。修正後尚未對正式機重跑；接手時用最新 main 重跑，結果仍不能覆蓋 journal，也不能依 GUI 自行 restart。

## 2. 部署流程、正式機與核收快照

### 2.1 現行流程

Native candidate 使用 `scripts/build-native-candidate.py`、`scripts/prepare-native-candidate.mjs`、`ops/ro-stack/deploy-native-candidate.mjs`。KRM 核心為 `krm-release-executor.mjs`、`krm-release-bundle.mjs`、`krm-executor-contract.mjs`。Web 使用 `web-complete-v1`，一個完整 promotion payload、一個 manifest、lease 與 receipt。

接續鏈：非 Production rehearsal 全綠 → GitHub source／exact ref／tooling authority → fresh 必要 precheck／容量與 rollback → construct／seal／readback／admit／正式 authority 發布 → owner／lease／fence／drift／preimage 核對 → apply → health → headless TEST_PLAYER → 最後 Browser 與體驗量測 → acceptance → finalize／final receipt／基線推進／釋放 lease／close drift。

APPLIED 中途交易使用其已審 successor／authority continuation，不能另建交易重跑 apply。每階段 readback 對同一 transaction／bundle／lease／fence；停止條件由現行 owner 與中控處理。有效 build／tests／fullreader／seal 沿用，新差異只核一次；普通 ACK、checkpoint、容量 PASS 不中斷完整已授鏈。

PR #44 後 AGENTS 規定：正式部署前一律先用部署工具的非正式預演（rehearsal／fixture／CI，不另起第二套 runtime）跑到全綠，部署期間凍結 main，只允許已記錄的例外。PR #42 提供的入口：

- `node ops/ro-stack/krm-rehearsal.mjs`：temp-root fixture 一次跑 pin 至 web_only 共 19 個 stage，列出全部失敗與 hint；拒絕 Production root／cwd，exit 0=PASS、2=其他。
- executor `v2-preflight` 加 `--collect-all true`：唯讀 collect-all preflight 報告，每項失敗附 hint，不取 lease、不寫證據。
- `.github/workflows/ci.yml`：PR 與 main 跑 `ops/ro-stack/tests/test-krm*.mjs`、結構預算與 player scenario dry-run matrix。
- 部署工具 CLI 預設只印一行摘要，完整 JSON 寫入 `KRM_OUTPUT_DIR` 或 tmpdir；`--verbose`／`--full` 或 `KRM_VERBOSE=1` 恢復完整輸出。輸出目錄指向 Production 時改寫入 tmpdir。
- `krm-tooling-continuation.mjs`：release 封存的 `executor_exact_sha` 之後若只有 tooling 路徑的 main commit，可延續同一 release；改到 release content 則不行。`MAIN_EXACT_PIN` 改為「已發布 main 祖先」即可。已知缺口（gb-r45 F1，併入 G8L-181）：`ops/ro-stack/plans/` 不在 `TOOLING_PATHS_V1`，pinned 在 `f5f2ce37`／`9f69180d`／`34153726`／`3f23382c` 的 release 在 #45 之後無法延續。

source、lease、drift、資料保存、capacity、rollback、health 與真 Browser 不省略；不要人工改 journal／receipt／lease、直接拷 Production 或修改 sealed bytes。`deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1` 禁止正式使用。

### 2.2 2026-10-13 本次讀取值

| 欄位／證據 | 值 | 意義 |
| --- | --- | --- |
| state.current_deploy_id | `PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012` | 已接受舊基線，不能當成最新 HP60 finalized |
| state.current_web_git_sha | `b634297d32e85be19e2399e4f2fe50639607f6f6` | state 的基線值 |
| state.current_native_git_sha | `b5fb1dfa1c9860f3b235c5c7fe8dbd16ce344b24` | state 的基線值 |
| 舊基線 journal | FINALIZED，revision 13 | 存在 final-receipt |
| 舊基線 final-receipt SHA256 | `587E98EC86B787B696B21F8FEC63E058F0ACE655ADAF7C1757A4AADFB86CF90C` | 本次核對檔案 hash |
| state.pending_krm_transaction | `PC10_G8L162_HP60_NATIVE_FORWARD_20261012` | 目前在途交易 |
| HP60 journal | APPLIED，revision 12，fence 41 | 尚未完成 acceptance／finalize |
| HP60 bundle SHA256 | `C32E7F08D8E5A01A58E9ED22C2623ACF7C8F65BDB80191085301CC57CECA7A4D` | journal、lease 與 bundle 綁定 |
| HP60 bundle release | Web `74290a56ce7015c9b951f713f326bd6625ef9e22`；Native `208b9d6a707b12015e4f155e7a628b782a25b94b`；asset `9db78ab0fe3dc974835494c14167578526c538a1` | Web／config ADOPT；不能用 state 舊值否認在途 apply |
| HP60 predecessor | `PC10_NATIVE_E783_WEB742_RECOVERY_20261012`，`evidence_closure=CURRENT_BASELINE_V1` | 當前 bundle 實值；不要誤寫為 accepted finite closure |
| owner_task_id | `HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1` | 舊名仍是目前 durable owner tuple |
| lease | ACTIVE，`90a7785d-c967-40e0-963e-249b3ec2a6b9`，fence 41 | 不另搶 owner／lease |
| production_drift | OPEN | 在途狀態，不能自行 close 或以 cleanup 處理 |
| HP60 acceptance 與 final | transaction-root `acceptance.json`、`final-receipt.json` 及 `acceptance/` 未存在 | 沒有完整正式驗收收尾證據 |
| TCP listeners | login 6901 PID36828；char 6122 PID13668；map 5122 PID28808；Dashboard 8788 PID37376 | Native exe 路徑已核對 canonical；listener 不等於完整 health PASS／載入 SHA 證明 |

state：`P/.local/ro-stack/production-deployment-state.json`；lease：`P/.local/ro-stack/production-deployment-lease/lease.json`；pending：`P/.local/ro-stack/krm-successor.pending.json`；交易：`P/.local/ro-stack/krm-transactions/<transaction>/journal.json`、`bundle/bundle.json`、`stages/*.json`。

HP60 journal 已引用 sql-0 至 sql-5、config、native、assets、web stages。transaction-root `health.json` 未存在，不能據此排除其他 owner 目錄內的 health report；本次沒有執行正式 health 或完整驗證所有 stage bytes。OpenKore=0 是硬規則，本次未獨立量測其全域程序數。

### 2.3 部署工具整理與計時

G8L-154 PR #3 已合併，merge `ecebfe32abffb1aa4971987730563bae7e3b6316`。舊聊天中的「待合併／等容量決策」已過時。實際採用 plan≤limits；同 process 依 bundle SHA256 快取 frozen 結果；apply／upgrade／rollover／resume 強制完整重驗引用檔。formal seal 仍做容量驗證。

`ops/ro-stack/deployment-wrappers/web742-skill516/` 為歷史版本 wrapper，v1 `seal-once.mjs`、`bind-finite-limits.mjs` 已移入其 `archive/`，正式使用 v2。`archive-plan-only.mjs` 留作 diagnostic，不作每次正式前置。wrapper 固定路徑／舊身份不能直接套用新 release。

14 支 wrapper 的目前位置為：`archive-plan-only.mjs`、`bind-finite-limits-v2.mjs`、`concentrate-review.mjs`、`formal-admit-once.mjs`、`formal-apply-once.mjs`、`formal-health-once.mjs`、`prepare-apply-capacity.mjs`、`prepare-named-admission.mjs`、`publish-named-authority-once.mjs`、`qualify-preapply.mjs`、`read-seal-and-cutover.mjs`、`seal-once-v2.mjs`、`archive/bind-finite-limits.mjs`、`archive/seal-once.mjs`。三核心與依賴的原始來源／blob 紀錄見 `docs/control/G8L-154_TOOL_SOURCES.md`、`G8L-154_DEPENDENCY_INVENTORY.json`；後續 main 已有修正，不能把現行工具說成仍是 56ba8214 原樣。

`ops/ro-stack/krm-timing.mjs` 存 `KRM_TIMING_SUMMARY-<timestamp>-<PID>-<UUID>.json`，預設在 process cwd 的 `.local/ro-stack/deployment-records/timings/`，可用 `KRM_TIMING_DIR` 指定；PR #42 後目標為 Production root 或 cwd 為 Production 時改寫入 tmpdir 的 `krm-timings/`。stderr 預設只印一行 `KRM_TIMING total_ms=… unmeasured_ms=… steps=… slowest=…` 與 `KRM_TIMING_FILE`；`--verbose`／`--full` 或檔案寫入失敗時才印完整 `KRM_TIMING_SUMMARY`、step 與 `UNMEASURED_GAP` 表。apply 另有 `markPhase` 分段計時。history traversal 有獨立計時，尚未改為不讀整份 history。跨 process 各表須依 wall clock 對齊，不能只相加 nested span。

PR #3 歷史離線測試 95/95 PASS；本交接未重跑，亦未取得新的完整部署分段表。`docs/control/G8L-154_REVIEW_FOLLOWUP.md` 的舊待決策敘述不代替現行程式與已合併 PR。下次 owner 完整部署後交時間表，再依測得瓶頸決定優化。

## 3. 未完工作、HP60／Native／Web／char＋map 與憑證

### 3.1 順序與現有工作

| 卡片 | Linear 查核狀態 | 接手要做的事／停止線 |
| --- | --- | --- |
| G8L-162 | Done | HP60 source 修正已完成；不代表正式交易 finalized。原因為內部 stop 清空 hp_potion_rules 後走舊 fallback；保留 internal pause 的既有規則，真正 Stop 行為不改 |
| G8L-169 | Done（19:56） | HP60 已於 19:46:35 FINALIZED rev13，desktop＋mobile 9/9、ACCEPTANCE_VERIFIED、lease released、drift CLOSED（CONTROL_LOG 19:48:20）；不再收尾 |
| G8L-171 | In Progress | Web `6b18929200250339f9e32c60787006377b5fc0cb` 只做準備與 rehearsal，**NO production deploy**（使用者 19:49 決策 (2)，gacha 需使用者核准）；ref 已改名為 `chore/G8L-171-web-6b189292-ref`，舊 `release/web-6b189292` 已刪除 |
| G8L-175 | Done | WEB_ONLY kind 限定修正已交 PR #35，沿用現行 main，不重作 |
| G8L-181 | 新卡 | 三次 full-bundle 重驗加速；排在 G8L-177 之前（使用者 19:49 決策 (4)），併入 gb-r45 F1 |
| G8L-182 | 新卡（20:00） | HP60 supply-return fixture |
| G8L-177 | Backlog | G8L-181 之後，處理 Native main `953340a8` char＋map 一致版本（使用者 19:49 決策 (5)） |
| G8L-178 | In Progress | 本份 PC10 唯讀交接；已提交為 PR #40（分支 `docs/G8L-178-pc10-handoff`），待中控審查合併 |

G8L-169 的 f23 START 與後續 Browser 驗收已由 HP60 FINALIZED 取代（CONTROL_LOG 19:48:20）；不重派、不把該段 START 擴成任何部署授權。

G8L-169 13:59 merge 紀錄明示兩 repo merge freeze 持續，PR #38 是當時唯一已授例外。快照後 Web repo 又合併 #39、#42、#43、#44、#45；freeze 目前範圍與例外以 CONTROL_LOG 最新紀錄為準，本交接未核對。CONTROL_LOG 19:59:40 已記錄 #44 在 finalize 期間合併屬 VIOLATION，並新增規則：production finalize 進行中不得合併 main。Web 後續仍排除 G8L-158 assets，維持 exact source、完整 payload、已審 source/browser/formatter evidence。

**G8L-177 最新人類決策優先於卡片較早備選：** 2026-10-13 12:00 台灣時間，char-server＋map-server 必須同次換成 `953340a8` 同版本，保持 G138 V2 原設定，禁止把 V2 改成 0。涉及 G174 F5 rollout read fail/quarantine/startup retry，以及 G173 R5 char/map 格式不一致破壞 legacy save；rolling 一邊先換未獲安全證明。需有完整 rollback、資料保存與 restart gate，沿唯一 canonical runtime 執行。

### 3.2 歷史成果與已知陷阱

HUNT 舊 `HANDOFF.md` 記錄 CR1 ammo 100→110、回 `prt_fild10`、Native 22 kills；CR2 244→333、回 `mjolnir_06` 與 MONSTER_HIT，fixture 已恢復。CR2 runner 仍 BOUNDED_OBSERVATION_TIMEOUT，不能寫成完整 PASS。該文件的 E783／fence40 已被 HP60／fence41 接續；只用作 last-good 與問題背景。

使用者曾回報蕭美琴：換掛機地圖觸發補給、動畫後長黑畫面、到了世界樹後未回狩獵。後續核收要同時證明補給條件文字、動畫／黑畫面時間、地圖、PA mode/revision、補給結果與回設定地圖實際 combat，不只查 source 或單次購買。

`docs/ARCHITECTURE.md` 保留 OpenKore 歷史描述，現行 AGENTS 指定 SERVER_AGENT／PA、OpenKore runtime=0。debug registry 已在本 checkout，但 `docs/debugging/debug-tooling-policy.md`、`scripts/check-debug-tool-evidence.mjs` 未存在，GitHub PR #2 尚未合併；不能宣稱 checker 已在 main 啟用。本次不補工具或開新 scope。

### 3.3 Token 與身份邊界

- 普通 Player：`https://play.g8land.com`；Admin Browser：`https://admin.g8land.com`，身份權威為 Cloudflare Access Edge。Player／support session 不得讀 Admin data。無憑證 loopback `/api/admin/server/status` 的 403 屬明定健康邊界。
- Console 使用既有 `RO_LOCAL_ADMIN_TOKEN`；scenario support 使用 `SYNTHETIC_SUPPORT_ADMIN_TOKEN`／`SYNTHETIC_SUPPORT_SESSION_COOKIE`；Browser 使用 `RO_TEST_PLAYER_USERNAME`／`RO_TEST_PLAYER_PASSWORD`。只讀已有 secret provider／process env，不在報告、命令參數、commit、截圖或 log 展示值。
- token 權限不足時記 exact拒絕與 owner；本次沒有讀出 secret 值、建立身份、刷新 token 或測試登入。Cloudflare Web Analytics 的 write denial 是既有紀錄；console gate 阻擋改由 PR #39 依使用者決策處理，未經由 Cloudflare 寫入。
- TEST_SUPERUSER 建條件，TEST_PLAYER 證明玩家功能；固定 account／char、普通 GM=false、command／receipt／revision 與 Native authority，不以 Admin fixture PASS 取代。

## 4. 中控慣例、commit／Linear／CONTROL_LOG 與接手第一步

### 4.1 工作與回報

以目前 AGENTS 最上方優先規則及 decision log 為準：main 是唯一主線；一個 G8L 任務一條分支；先用現有 worktree，不自行新增。Grok Bot 負責中控技術決策；PR #44 後判斷與審查用 Opus 5.5 medium（先用 Cursor CLI 額度，用完改 Claude Code CLI），粗工實作用 Codex CLI `gpt-6.1-sol`（effort 由中控派工指定並記錄），Opus 5.5 推理上限 medium；遊戲內容／玩法／數值改動先問人類。同批另定：禁止 `wip/` 分支；合併 PR 前先推 CONTROL_LOG MERGE START 並同步 Linear；禁止用本機儲存的 git 憑證或 token 直接呼叫 GitHub API；不終止非本次 run 啟動的程序或 git；CLI 與長時間工作隱藏視窗背景執行；時間一律台灣時間。新任務先核 routing、scope card、必要 skills 與既有工具，不以架構整理取代玩家功能。

worker 一次交完整 source／tests／checkpoint／metadata／hash／命令；中控核新差異一次續鏈。正常 active／已知等待不重 poll、不逐步 ACK、不轉貼同義回報；unexpected idle 先看原因。重大故障、人類功能決策與實質成果才主動通知，工程內真阻擋由中控協調。

每段 READY 逐檔 stage、檢查 cached diff，commit `G8L-<編號>: 中文說明` 並 push 同名 origin；不 `git add .`／`git add -A`，不夾帶他人修改、runtime log、secret、DB、binary 或 fixture。禁 force push、已推分支 rebase、reset --hard、未授刪除與合併。既有部署 scope、freeze、停在 PR 的要求持續有效。

每項開始／完成／中止／卡住：在 `docs/control/CONTROL_LOG.md` 最上方新增當下台灣時間，列 task、工作、branch/SHA、已知推送結果、部署、測試、下一步、待決策；不改舊紀錄或造過去事件。日誌獨立提交到 `origin/control-log`，相對父 commit 只能改這個檔；push/readback 成功後把原文留言到同一 Linear，再核內容。高風險動作先完成 START 兩處同步。

紀錄自身 SHA／push 結果寫完才產生，當次對話回報即可，不遞迴記錄「回報的回報」。開始條目記實際 model／effort，依 session，不猜測；本 session 記錄為 `model=gpt-6.1-sol effort=ultra`。全專案 active branch 數本次未盤點，明示未確認。

Windows UTF-8：`Get-Content -Encoding utf8`；不要將中文字直接經舊 PowerShell pipeline 傳 `python -`。本次首筆 START `a05b1476` 因此成問號，已保留，另以當下 14:14:10 新增可讀 START `a9f45a0dbd5e3a30037e1bcd684e87bb7cf3aa55` 並同步 G8L-178。共享 control-log 需先讀最新 remote parent，以獨立 index／commit 保留並行紀錄；不切換或覆蓋其他 worker 的 dirty tree。

### 4.2 接手第一件事

1. HP60 已 FINALIZED（CONTROL_LOG 19:48:20），G8L-169 Done；不再核其 owner／lease／journal，也不重跑其驗收。先讀 CONTROL_LOG 最新紀錄與 G8L-171／181／182／177 卡片，確認目前 freeze 與 owner。
2. Cloudflare console 阻擋依 PR #39 的使用者決策處理（保留 Web Analytics，只忽略 Cloudflare 來源錯誤並留證），不另改 CSP 或放寬其他 console gate。任何正式部署前，先以最新 main 跑非 Production rehearsal 全綠。
3. 依使用者 19:49 決策（CONTROL_LOG 19:50:13）先做 G8L-181（三次 full-bundle 重驗加速，含 `ops/ro-stack/plans/` 延續缺口），再做 G8L-177 char＋map；G8L-182 supply-return fixture 依中控排程。每批單獨驗收、保留可恢復證據。
4. Web 6b189292 屬 G8L-171，只做準備與 rehearsal，NO production deploy（gacha 需使用者核准）；ref 為 `chore/G8L-171-web-6b189292-ref`。不喚醒舊窗、不回舊任務、不新造工作窗或排程。

### 4.3 證據入口

| 來源 | 路徑／連結 | 用途 |
| --- | --- | --- |
| 現行規則 | `W/AGENTS.md`、`docs/project-control/deployment-scope-stop-rules.md`、`docs/project-control/agents-debugging-acceptance.md` | authority、scope、DoD；上方最新條款優先 |
| 部署工具與介面 | 本文件第 1／2 節列出的 Git tracked 入口；`docs/project-control/G8L-171_WEB_ONLY_PREREQS.md`、`G8L-169_HP60_METADATA_CAPACITY.md` | 參數、正式 prerequisites、source／fixture 與 live 分界 |
| 現行卡片 | [G8L-169](https://linear.app/g8land/issue/G8L-169)、[G8L-171](https://linear.app/g8land/issue/G8L-171)、[G8L-177](https://linear.app/g8land/issue/G8L-177)、[G8L-178](https://linear.app/g8land/issue/G8L-178) | 最新 scope、決策與 owner；本次已讀 |
| 工具整合 PR | [Web PR #3](https://github.com/amadiz1988-boop/terminal-arpg/pull/3)、[PR #38](https://github.com/amadiz1988-boop/terminal-arpg/pull/38)、[PR #39](https://github.com/amadiz1988-boop/terminal-arpg/pull/39)、[PR #42](https://github.com/amadiz1988-boop/terminal-arpg/pull/42)、[PR #45](https://github.com/amadiz1988-boop/terminal-arpg/pull/45) | 已合併工具、登入等待、Cloudflare console 處置、部署工具可用性與 HP60 情境計畫，無完整玩家部署完成推論 |
| HUNT 歷史交接 | `C:/Users/Administrator/.codex/worktrees/hunt-settings-v3-native/HANDOFF.md` | E783 循環成果／HP60 問題背景，本次核對存在 |
| HP60 原因報告 | `C:/Users/Administrator/.codex/worktrees/control-log/.local/g8l117-hunt-closeout-20261012/hp60-review-report.md` | 本次核對存在；source 與當前正式驗收分開 |
| PC9 session | `C:/Users/Administrator/.codex/sessions/2026/10/03/rollout-2026-10-03T16-47-21-01a100f2-47a5-7ca0-bc94-d3eaed71e052.jsonl` | 已讀相關段落，確認既有 GUI／部署成本／備份限制；不整份重展歷史 |
| 中央歷史操作單 | `C:/Users/Administrator/Documents/Codex-Research/pc9-backup-migration-20261003/pc9-g31-next-admin-operation-package-20261004.md`；同目錄 `pc9-to-next-control-handoff-20261011.md` | 只讀相關最新章，第三次准入與舊交易不得當成當前 FINALIZED |

本次檢查：Git／來源／路徑存在、CLI help 與 Server Manager 部署監控唯讀執行；正式狀態、journal、lease、pending、bundle 欄位與 listeners 查核。未跑功能 regression、fixture、Player 登入、Browser、部署、restart、acceptance／finalize。沒有證據的項目維持 UNKNOWN／NOT_RUN，不宣稱 DONE。
