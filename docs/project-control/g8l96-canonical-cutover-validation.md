# G8L-96 Canonical Cutover 驗證紀錄

日期：2026-10-01，Asia/Taipei。MODE = SOURCE CUTOVER；Production certification 尚未執行。

## Lineage 與完成界線

- 原 checkpoint `8cffdde31537c7c20817527e4edc7be1f582340e` 原樣公布於 `codex/g8l96-safe-deployment-v2`。
- accepted base `4827769a1244580439ee8cba22adf0c3efe3766c` 的 G95 inherited-MP4 guard 原函式內容保留，新增 V2 入口另行共用同一 pins 與 payload engine。
- 本 source checkpoint 是上述兩者的 semantic merge。唯一工具 ref 為 `refs/heads/codex/canonical-deployment-tooling-v2`。
- 工具 commit 後另立 metadata commit，將工具 exact SHA 寫入 `canonical-deployment-tooling-v2-authority.json`，公布於 `refs/heads/codex/canonical-deployment-authority-v2`。無 commit 自身 SHA 循環。
- authority 的 release_admissions 初始為空。未核准的 release 即使工具 SHA 正確仍被拒絕。此文件不核准任何 Production payload。
- 原 SOURCE ONLY 報告保留歷史狀態；現行 contract 見 [canonical deployment tooling V2](canonical-deployment-tooling-v2.md)。

## 驗證矩陣

| 範圍 | 最終結果 | 證據 |
| --- | --- | --- |
| 完整 KRM Node 與 recovery continuation | 797/797 PASS，0 fail，0 skip | g8l96-cutover-validated-source.log |
| 原 research acceptance cases | 17/17 PASS，包含於完整 suite | A01 至 A17 |
| 新 cutover cases | 41/41 PASS，包含於完整 suite | g8l96-cutover-contract-entry-final.log |
| G95 inherited-MP4 guard 與 G95 executor suite | 含於完整 suite；使用真實 21 檔 fixture，不跳過 private-byte checks | g8l96-cutover-validated-source.log |
| KRM Windows PowerShell payload phase／executor | 42 + 3 PASS | g8l96-cutover-powershell.log |
| Native Python builder | 33/33 PASS | g8l96-cutover-builder-python.log |
| 完整 Web manifest／manifest amendment | 48 + 8 PASS | g8l96-cutover-manifest.log |
| Dashboard manifest PowerShell 7 | 28/28 PASS | g8l96-cutover-manifest-powershell7.log |
| 舊 Native adapter retirement | 6/6 PASS；合法 KRM 正例保留 | g8l96-cutover-legacy-native-gate.log |
| 舊 Native／Web amendment、config reconciliation | 196/196 PASS，7 個 script | g8l96-cutover-legacy-validated.log |
| 歷史 command contract | 28/28 PASS，使用既有不可變封存 image | g8l96-cutover-historical-command-contract.log |
| Native artifact／start-farm／supply／teleport contracts | 15 + 6 + 9 + 5 PASS | g8l96-cutover-contract-entry-final.log |
| 已登記 composite／retired assets 診斷 | 31/31 PASS | g8l96-cutover-debug-tool.log |

結果包含同一固定工具連續兩次不同 Web release、真實 PowerShell temp filesystem 的 ADD／DELETE／re-add、完整 preimage rollback、ACL／attributes／times、private bytes、wrong source/schema/digest/tool SHA、active lease、stale fence、protected composite Web、各 durable interruption、finalize retry、DB retained-schema policy與失敗不晉升產品。

Deployment engine 沿用既有 KRM。Release data 不帶可執行 script、callback 或 secret。
TestMode 與注入 adapter 只准用隔離 temp root；正式模式核對 clean exact tooling SHA、remote authority、owner 與已核准 digest。歷史低層 mutator 的非 temp root 或直接 Production CLI 一律拒絕。

EVIDENCE_INDEX_SHA256 = 1F633C6078577849149561671439BFE95D6B40D2F1214C4C1A64946B05229F7D
EXECUTOR_FINGERPRINT = D1F63540B365313EBD21EDC7DEF64FCAF01478CB8B2ECCC781859246987F7ECE；44 個固定檔案，raw bytes 含 checkout EOL

## 原始輸出與重現

原始 logs、完整 diff 與逐檔 hash index 存於：
`C:/Users/Administrator/Documents/Codex-Research/g8l96-canonical-cutover-20261001/`。
raw logs、私有素材、Native binaries、runtime receipts 均未加入 Git。

完整 Node 重現命令：

```powershell
$env:G95_PRIVATE_MP4_FIXTURE_ROOT = '<合法既有 private-candidate 的絕對路徑>'
$cases = @(Get-ChildItem -LiteralPath 'ops/ro-stack/tests' -Filter 'test-krm-*.mjs' -File | ForEach-Object FullName)
node --test --test-concurrency=2 $cases scripts/test-krm-recovery-continuation.mjs
python scripts/test-krm-native-builder.py
```

Node 24.12.0、既有 lockfile 相容 acorn 8.18.0。隔離 worktree 以既有本機 npm cache 的 acorn 經 NODE_PATH 解析，沒有安裝或下載新 deployment stack。PowerShell phase/executor 使用既有 windowsPowerShellEnv()；Dashboard manifest 歷史 fixture 使用 PS7 的 UTF8 無 BOM writer。

先前失敗均保留，不列入最終 PASS：

1. Injection rejection 的檢查順序先遇到 Production root 錯誤，已將 TEST_ONLY 拒絕移至第一個 gate。
2. 舊 adapter 測試仍期待已退役 first-promotion bypass 成功，依本次明確 cutover 要求改成拒絕；合法 KRM stop/start 正例保留。
3. Windows PowerShell 5.1 的歷史 manifest fixture writer 產生 UTF8 BOM；同一既有 test 在 PS7 執行 28/28 通過，Production JSON reader 未放寬。
4. 新 guard 共用模組初次引入 ESM cycle，改為無 dependency 的 krm-entry-boundary。額外 artifact import 一次插在 shebang 前，已移回 shebang 後並重跑。
5. historical command-contract test 預設讀取現行 Native source，與歷史 pinned hash 不符。使用 test 原有 positional image input；從既有 `native-command-contract-amendment-869f1725-dbd0-452d-b9dd-37ee79cc3f9a-668bb9db42dd/contract-image.json` 唯讀複製到 temp。SHA256 `4DA600DCF955D3510EE1289C0F28D257D1D5C1BAB03D90B9E28DCEC3789E73A0` 與原 policy 完全相符，未改來源或降低 pin。

## 證據界線與 certification HARD STOP

本次進行 source、isolated filesystem、synthetic Native/SQL/Browser adapter 驗證。
沒有實際 Native restart、MariaDB migration、Production Browser acceptance 或 host power-loss 測試。
SOURCE PASS 不構成正式 release 成功。沒有倍速或零停機保證。

2026-10-01 01:19:20 +08 唯讀 state：成功 product `CI824_WEB_LOGIN_SELECT_20260930_15`、fence 13、lease RELEASED、pending null、drift CLOSED；此為當時 snapshot，不作後續即時健康證明。
同時 G95 thread `01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4` 為 active owner，已在其 apply 流程。G96 不接管、不重送、不以 G95 舊流程收據充當 V2 certification。
G90、G94 tracking 資料未提供另一筆已授權、可立即套用的 exact release。下一筆 certification 必須有真實未 apply release、合法 owner、immutable release data 與 accepted source。不得捏造 no-op release。

LAST_GOOD = G95 accepted 4827769a 與 G96 source 8cffdde3
CURRENT = 固定 V2 admission 共用既有 KRM executor，受控版本演進；source final suite 另見上表
FIRST_BROKEN_TRANSITION = source-only V2 contract 尚未成為正式 exact-SHA admission 與既有 KRM mutation gate
ROOT_CAUSE = 舊入口可持有歷史 lease，缺少 V2 release digest 與已公布工具 exact SHA 的共同約束
MINIMAL_FIX = 版本化 authority/data 驗證，綁定既有 KRM Web/Native path，封鎖 legacy direct mutation，保留歷史 reader
EXECUTOR_SCHEMA = krm-fixed-executor-v2
RELEASE_MANIFEST_SCHEMA = krm-release-data-v2
STATE_MODEL = 同一 canonical state 的成功 product 與最新 transaction/journal pointer 分離
COMPOSITE_PREDECESSOR = FINALIZED KRM base + verified accepted Web overlays + consumed failed fence
STALE_RECOVERY = 既有 owner/fence/journal/intent reconciliation；不提供 force 或盲目重送
READ_ONLY_PREFLIGHT = deterministic offline snapshot PASS；正式 precheck 不建立 Production lease/pending/journal
EVOLUTION_MODEL = VERSIONED / CONTROLLED
SELF_MODIFYING_EXECUTOR = FORBIDDEN
EXTERNAL_DEPENDENCY_REQUIRED = NO
PRODUCTION_TOUCHED = NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
CERTIFICATION_RELEASE = UNASSIGNED；G95 已由原 owner 進行 apply
CERTIFICATION_STATUS = BLOCKED_BY_ACTIVE_RELEASE_OWNER_AND_NO_NEXT_ADMITTED_RELEASE
CANONICAL_ADOPTION_DONE = NO
LIVE_ACCEPTANCE = NOT_RUN
READY / DONE = YES / NO；SOURCE_READY，整體待合法 certification 與 PC acceptance
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = krm-composite-predecessor-review
DEBUG_TOOL_COMMAND = node --test .local/pc-release-tooling-89-92/ops/ro-stack/tests/test-krm-composite-predecessor.mjs .local/pc-release-tooling-89-92/ops/ro-stack/tests/test-krm-retired-login-assets.mjs；cwd canonical shared terminal-arpg
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/Documents/Codex-Research/g8l96-canonical-cutover-20261001/g8l96-cutover-debug-tool.log；31/31；hash 見 evidence-index.json
DEBUG_TOOL_CHECK = PASS sha256:1a446a2c04a8548c
