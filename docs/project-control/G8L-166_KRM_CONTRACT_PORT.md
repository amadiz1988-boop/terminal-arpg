# G8L-166 KRM 契約內容移植

本輪為來源修正，停在單一 PR。沒有讀取或修改正式機，沒有發布 admission、改動 lease、執行 lifecycle 或部署。先前發布阻擋報告保留為當時觀測，不能當作本輪即時正式狀態。

## 範圍卡

- 原始需求：將 56ba8214 必要 KRM 契約以內容移植帶回既有 G8L-166 分支，保留 exact SHA、hash、owner、lease、fence、rollback 與 exact-digest 檢查。
- 驗收：完整 Native snapshot、CI824 lease gate、固定 APPLIED fence40→Native successor fence41；指定測試全過，push 一條任務分支，PR base=main。
- 問題等級：正確。最小解為重用既有函式、contract、forward verifier 與 pin 機制。
- 邊界：不嫁接或 merge 舊 tooling 歷史，不更動玩法、config.toml、主資料夾、正式紀錄；不發布 authority 或執行正式驗收。
- 原估約 10 檔／800 行。補齊既有 fingerprint 的缺檔及它們直接 dot-source 的 helper 後超過兩倍，已先說明再續作。新檔上限維持 800 行，沒有放寬 structure budget。

## 來源與分支

- model=gpt-6.1-sol effort=xhigh；本 session 的 turn_context 已核實兩項值，非推測或設定檔改寫。
- 分支：https://github.com/amadiz1988-boop/terminal-arpg/tree/chore/G8L-166-hp60-native-web-release
- START 前已 fetch／push d30ac7353abcefda75c407585ad06e670e3b591f；當時最新 main 33647b66280087652c093470e0e90d1f134273dd 已是祖先。
- 提交前 main 新增 G8L-167 規則，已用 merge 納入 c8239ffb87eada99449341619f54a095a3e0e7cf；merge commit ce68b6b5dc4737cafbb3c9fe6829fec6cfa70e31 已 push。沒有 rebase 或 force push。
- 移植來源：https://github.com/amadiz1988-boop/terminal-arpg/tree/56ba8214de58dd246f2a3d32bb91408fd9ae148e/ops/ro-stack
- main 原有 HP60 build profile、receipt import、collector undefined.path 修正完整保留。

| 來源檔 | 移植內容與限制 |
| --- | --- |
| native-runtime-adapter.ps1 | Get-Snapshot 完整函式；CI824 lease 分流及 native-gate subprocess；普通 start 的 detached launcher 與 ownership receipt。保留 main 舊 lease 分流與 150 秒 launcher 上限；沒有帶入其他歷史 recovery 特例。 |
| job-breakaway-launch.ps1 | 原內容，僅 BOM／換行正規化；提供 job identity、CIM detached launch、launch evidence。 |
| krm-session-runner.ps1 | 原內容，僅 BOM／換行正規化；既有 fingerprint 強制列入但 main 缺檔。 |
| krm-dashboard-phase.ps1 | 原可執行 token 及字串完整保留，僅刪 29 行空行／獨立註解，798 行；既有 fingerprint 強制列入但 main 缺檔。 |
| dashboard-caller-job.ps1 | 上述 phase 的直接依賴，原內容保留；新增至 fingerprint，避免未綁 hash 的 dot-source。 |

新增 provenance 回歸測試固定來源 helper hash、phase token hash 與 snapshot 函式 token hash。Fresh checkout 不依賴舊 Git object 或本機原檔。

## 契約與安全理由

1. Snapshot 補 host_boot、services、native_port_owners、processes.*.in_any_job、launcher_pids、lifecycle_lock_present、counts.dashboard／database。無法觀測的 host／job identity 保留 null，交由現有 collector 拒絕；沒有偽造 PASS。
2. CI824 分支先做 ordinal owner／lease／ACTIVE／transaction id／start-stop 範圍檢查，再呼叫既有 `krm-release-executor.mjs --action native-gate`。該 gate 仍驗證正式 authority、bundle hash、fence、stage 與 rollback。adapter 要求 eligible 為 boolean true，無效 JSON、非零 exit 或 timeout 均拒絕。
3. 新 `krm-hp60-successor.mjs` 僅綁固定 HP60 Native forward：PC10_NATIVE_E783_WEB742_RECOVERY_20261012、APPLIED rev12、journal 9DCF7A44B96AF6213DB2A30B092C5B249E9AA450FBBFBE819936DFA0637C2E1C、fence40、lease 90a7785d-c967-40e0-963e-249b3ec2a6b9、既有 HUNT owner、原 Native e783ec59ec552f70e7fe1f99b7734810302aec56。
4. successor id 固定 PC10_G8L162_HP60_NATIVE_FORWARD_20261012，Native SHA 固定 208b9d6a707b12015e4f155e7a628b782a25b94b；mutation_scope 僅 NATIVE，native_mode=APPLY、config=ADOPT、evidence_closure=CURRENT_BASELINE_V1、無 Web overlays。保留既有 `verifyAppliedForwardPredecessor`，以原 ACTIVE lease 推導下一 fence=41，沒有另設接管路徑。
5. 對此 exact scope，contract／authority 的 tooling_ref 改為 refs/heads/main。現有 pin 仍要求 clean HEAD、release.cutover.executor_exact_sha、authority.tooling_sha、remote main SHA、executor fingerprint 相同；admission 必須明列 release id、owner、manifest_digest、product_version。移動 ref、wildcard 或重新 seal 後未更新 admission 均拒絕。
6. 歷史 release 的 tooling ref 保留。後續 Web-only 即使保留 Native208，也不被誤判為本次 HP60 successor。沒有取消原 pin 或給任意 release main authority。
7. authority 發布 ref 仍為既有 refs/heads/codex/canonical-deployment-authority-v2，本 PR 不改它。合併後由中控按既有流程，以已 reviewed 的實際 main merge SHA 綁 executor_exact_sha／tooling_sha，重算完整 fingerprint 及 release digest，登記 exact admission，再執行既有 precheck。現在不先填猜測的 merge SHA，也不自行發布 admission。

## 驗證結果

| 檢查 | 結果與界限 |
| --- | --- |
| npm test | 8 files，133/133 PASS；包含 pretest structure budget。 |
| 全部 test-krm-*.mjs ＋ test-seal-once-v2-timing.mjs | 176/176 PASS，0 skip；KRM_HP60_INPUT 指向既有原始證據，真實 Native build importer 重新驗證通過。 |
| HP60 binding | 31/31 PASS；包括實際 APPLIED forward verifier、既有 lease、40→41 及 owner／lease／fence／pending／stage hash 反向測試。 |
| 新 Native contract 入口 | 17/17 PASS；內含實際 PowerShell 函式 AST 的 38 項隔離檢查、gate subprocess double、provenance 與 fingerprint。 |
| PowerShell parse／內容比對 | 所有移植 PS 檔 parse PASS；三個 helper 正規化 SHA、phase token SHA、snapshot token SHA 對 56ba 完全一致。 |
| structure-budget | PASS，AGENTS 399 行、0 violations；phase 新檔 798 行。 |
| structure-budget 自測 | 10/10 PASS。 |
| 容量 preflight | PASS，測試計畫預留 3 GiB、maxAttempts=1、finallyCleanup=true；沒有建立完整 runtime 副本。 |
| 正式機／Browser／部署 | NOT_RUN；本輪沒有 Production 證據或新 final-receipt。 |

本機測試結果保留任務工作樹 `.local/g8l166-npm-test.log`、`g8l166-all-krm-final.log`、`g8l166-contract-wrapper.log`、`g8l166-structure-final.json`、`g8l166-structure-selftest.log`；檔案不加入 Git。

Debug report checker 在此 pinned main 未收錄，本輪唯讀重用 canonical 主資料夾的既有 checker exports，以本任務兩個 registry entry 的 projection 和本任務 root 驗證 tracked path、報告欄位與 final digest。這是任務範圍的 checker PASS，沒有宣稱整份歷史 registry 全部有效。主資料夾沒有修改。

## Review 處置與未推送項目

| Finding | 處置 | 理由 |
| --- | --- | --- |
| fingerprint 缺 krm-session-runner／krm-dashboard-phase 及直接 helper | FIX_MINIMAL | 保留強制 hash 清單，移植所需來源，不能靠移除清單讓 seal 假綠。 |
| 普通 start 尚未留下 KRM ownership receipt | FIX_MINIMAL | 保留 sole lifecycle 及 job／port／process proof，移植既有 start proof；只在 CI824 gate 通過後寫入，保留 main 舊 lease 分流。 |
| 舊 tooling 歷史不在 main，不能用新 main 取代舊 ref 而維持精確 pin | FIX_MINIMAL | 固定 HP60 scope 採 reviewed main pin，既有 exact SHA／digest admission 繼續拒絕不相符輸入。 |
| 先前報告將 dashboard-service 差異 21 行稱 service helper | NO_FIX | 比對後是 AuctionAssetRoot 功能，非本輪 KRM helper；不移植、不修改 service。舊報告保留為歷史，新判定以本節為準。 |
| timing 測試留副本 | FIX_MINIMAL | 改系統 temp 加 after 清理；重跑 176 項後不再新增 repository fixture。 |
| 本輪第一次測試留下的舊暫存 | NO_FIX | 工具政策拒絕精確清理指令，沒有提供更細原因；保留且排除提交，未繞過。 |

保留的 untracked 項目僅本輪首次測試的 `scripts/__pycache__/local_ingest_policy.cpython-311.pyc`（1593 bytes）與 `timing-persistence-test-SiQAvK/`（三個 fixture JSON 共 1006 bytes）。沒有 Production、密鑰或 runtime binary。後續 Python 測試使用 PYTHONDONTWRITEBYTECODE=1，timing fixture 已有 after 清理。

本任務工作分支數為 1，另用既有共用 control-log 分支記錄。全案活躍分支數沒有本輪已核實的 ownership 清冊，維持 UNKNOWN。

LAST_GOOD = 56ba 的 Native KRM 契約與 main 的 HP60 exact build binding。
CURRENT = 必要內容移植進同一 G8L-166 分支，隔離測試 PASS；等待中控 review／merge。
FIRST_BROKEN_TRANSITION = main Native snapshot／CI824 lease gate／executor fingerprint 依賴不完整。
ROOT_CAUSE = main 未保留必要 adapter 欄位與直接 helper，且正式 pin 固定舊 tooling 歷史。
MINIMAL_FIX = 本報告列出的內容移植、固定 HP60 main exact pin 與回歸測試。
FILES_CHANGED = Native adapter、4 個直接 PS helpers、HP60 scope pin、identity／authority／fingerprint、測試、registry 與本報告。
TESTS = npm 133/133；KRM 176/176；structure budget PASS；budget selftest 10/10。
LIVE_ACCEPTANCE = NOT_RUN，source-only 停在 PR。
GIT_CHECKPOINT = 本任務分支提交並 push，PR 不自行合併。
PRODUCTION_TOUCHED = NO。
READY / DONE = SOURCE_READY／SOURCE_DONE；DEPLOYMENT_NOT_RUN。
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l166-krm-native-contract-port g8l162-hp60-krm-binding
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-g8l166-native-contract.mjs ops/ro-stack/tests/test-krm-hp60-binding.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = SOURCE_AND_ISOLATED_FIXTURE：176 項 KRM、實際 PS AST 38 檢查與 exact build import；沒有正式機結果。
DEBUG_TOOL_CHECK = PASS sha256:f89db3d58724311a
