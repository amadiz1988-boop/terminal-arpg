# G8L-96 Formatter path candidate validation

日期：2026-10-01，Asia/Taipei。SOURCE / ISOLATED TESTS。

BASE_TOOLING_SHA = 313c6fecfb1a3b748727f0715db95e92118cc5bd
BASE_AUTHORITY_SHA = ed1e5ba2adb02a9793868f4992557d019fbd8553
HISTORICAL_READER_SOURCE = e359f6cc0ad32abdd6658ca5d67b154f96e87e15
FORMATTER_TEST_SOURCE = 3b51746a1201ceb56673d7e452c56527fc7815a1
NEW_EXECUTOR_FINGERPRINT = 208B1DDB6F11696722C8CDD9C5CEA4154FB14B2F6DAB00C4013252DD9FDFA98D
FIXED_EXECUTOR_FILE_COUNT = 47

## Final regression

| Suite | Result | Raw evidence |
| --- | --- | --- |
| Full KRM / V2 / G95 / historical / builder / continuation Node | 938/938 PASS, 0 fail, 0 skip | full-node-materialized-final.log |
| New exact-path / formatter cases, included above | 22/22 PASS | test-krm-runtime-support-path.mjs in full Node log |
| Original research A01–A17, included above | 17/17 PASS | full Node log |
| Complete manifest / amendment | 48 + 8 PASS | manifest-materialized-final.log |
| KRM PowerShell phase / executor | 42 + 3 PASS | ps-phase-materialized-final.log / ps-executor-materialized-final.log |
| PowerShell manifest | 28/28 PASS | ps-manifest-materialized-final.log |
| Python builder | 33/33 PASS | python-builder-materialized-final.log |
| Source-policy diagnostic | PASS, 7 checks | diagnostic.json |
| Existing actual fence13/14/15 receipt chain | PASS, consumed=3, next=16, state hash unchanged | historical-readonly-final.log |

原始 evidence root：
`C:/Users/Administrator/Documents/Codex-Research/g8l96-formatter-path-20261001/`。
完整 raw log hash index 為同目錄 `final-evidence-index.json`。
EVIDENCE_INDEX_SHA256 = b43843c14015081bc2e4beeb9c414e468ca1180efd1256b583aac104e924139c
Private fixture 檔案、raw receipts、Native binary、runtime logs、secret 均未入 Git。

## Required A–Q matrix

| Cases | Proof |
| --- | --- |
| A / B / C | exact dashboard-db GIT_SOURCE accepted；arbitrary sibling、traversal、absolute、case collision、duplicate rejected；原 dashboard paths 保留 |
| D / E / F | complete inventory、Git filtered materialization、preimage／size／source class；實際 AST import closure，缺少 dependency 拒絕 |
| G / H | 真實 PowerShell 對 temp target 部署與 rollback；bytes、ACL、attributes、creation／modified time 還原；ADD／DELETE tombstone round trip |
| I / J | payload hash、reparse junction、metadata backup 竄改拒絕；PowerShell traversal／sibling 較早由共用 schema gate 拒絕 |
| K / L / M / N | Native／SQL／Config／Asset flags 拒絕；database RETAIN、same schema、Native／Asset SHA 固定；唯讀 preflight deterministic |
| O / P | 原 V2 receipts；既有 G95 failed-closure / postapply reader；真實既有 fence13/14/15 chain 唯讀確認16，不寫 fence |
| Q | 缺 source/live formatter contract、錯身份、hash drift、case mismatch、缺 API readback 或降低 mobile gate 均拒絕 finalize |

Formatter seven-case assertions 使用 G93 immutable Git blob，沒有修改 formatter
或 registration。accepted=1、rejected、normal、header-first、empty、
malformed、unexpected shape 全部驗證。Policy 固定 expected outputs，
證據發送方無法自行改 expected 來通過檢查。

G95 21 pinned MP4 使用既有 private candidate 真實 bytes，未 skip。
Glass source guard、Login/Select protection、legacy fail-closed、
composite predecessor、stale recovery、read-only preflight 均在完整 suite。

Dashboard PID before/after 與 Native PID 不變由 canonical PowerShell TestMode
驗證；檔案 mutation / rollback 為真實 temp filesystem，service topology、
Browser、API 與 DB adapters 為 isolated/synthetic。
沒有正式 Dashboard restart、Browser、formatter API、SQL 或 Native 驗收。
正式 release 必須由其 owner 提供真實 deployed hash 與 bounded readback。

## Reproduction and earlier findings

沿用本機既有 acorn 8.18.0，無安裝或下載第三方 deployment stack。
Node 24.12.0；PowerShell payload tests 使用既有 Windows PS 環境；
legacy manifest fixture 使用 PS7。正常 checkpoint checkout 的 CRLF
materialization 納入 raw-byte fingerprint，fresh Git-filtered source 需一致。

重現時先 fetch 已發布 formatter source 3b51746a，再設定：

```powershell
$env:NODE_PATH = Join-Path $env:TEMP 'g8l96-existing-deps/node_modules'
$env:G95_PRIVATE_MP4_FIXTURE_ROOT = '<existing authorized private candidate>'
$cases = @(Get-ChildItem ops/ro-stack/tests -Filter 'test-krm-*.mjs' -File | ForEach-Object FullName)
node --test --test-concurrency=2 $cases scripts/test-krm-recovery-continuation.mjs
node --test ops/ro-stack/tests/test-web-full-manifest.mjs ops/ro-stack/tests/test-web-manifest-amendment.mjs
powershell.exe -NoProfile -File ops/ro-stack/tests/test-krm-dashboard-phase.ps1
powershell.exe -NoProfile -File ops/ro-stack/tests/test-krm-dashboard-executor.ps1
pwsh -NoProfile -File ops/ro-stack/tests/test-dashboard-manifest-deploy.ps1
python scripts/test-krm-native-builder.py
node ops/ro-stack/diagnose-web-runtime-support-path.mjs
node scripts/check-debug-tool-evidence.mjs --report docs/project-control/g8l96-formatter-path-admission-validation.md --final
```

早期結果保留但不納入 final regression：
1. 已重現 V2_WEB_ONLY_BOUNDARY，原 HARD STOP 正確。
2. 初始測試讀錯 PowerShell stdout wrapper 的 receipt 欄位，修正 fixture
   後驗證實際 receipt。metadata negative case 改為竄改 sealed backup
   metadata，匹配既有安全契約。沒有放寬 gate。
3. authority tree 與 tooling tree 不等價，早期821項結果只屬舊 source。
   本次 patch 已搬到313c，938項 final suite 全數重跑。
4. 313c 缺 fence15後續 reader，精確共用e359原 source。第一次唯讀
   composite probe 缺 final_receipt.path，補齊 probe 參數後通過，
   Production 和 reader contract 均未因此修改。

5. Fresh Git materialization 發現12個繼承檔案的 LF/CRLF 與新 checkout 不同。
   LF-normalized bytes 全部相同。以 Git filters 對齊後無 Git source diff，
   fingerprint 更新為208B1DDB…FDFA98D；全套938 Node、manifest、PowerShell
   與Python再次通過。早期證據另存 pre-fresh-materialization/；
   eol-materialization-delta.json 與 fresh-materialization-proof.json 保留比對。

## Closure fields

LAST_GOOD = canonical tooling313c / authorityed1；G93 source report33d03710
CURRENT = bounded source candidate；exact source policy + additive evidence + reused fence15 historical reader
FIRST_BROKEN_TRANSITION = WEB_ONLY_SOURCE_CLASSIFICATION rejects dashboard-db.mjs
ROOT_CAUSE = support file sits outside dashboard directory；313c also predates the existing fence15 reader
MINIMAL_FIX = shared fixed policy + existing evidence-array contract；reuse published history readers
FILES_CHANGED = policy/diagnostic, release-data, Web executor, PowerShell gate comment, historical reader/fixture/tests, canonical debug registry/checker, status/contract/validation docs
TARGETED_TESTS = 22/22 PASS
FULL_REGRESSION = Node938；manifest48+8；PowerShell42+3+28；Python33；0 FAIL / 0 SKIP
HISTORICAL_READERS = PASS；original receipts unchanged
NEXT_FENCE_DERIVATION = 16 from verified consumed history；no allocation
PATH_POLICY = one exact runtime support path；GIT_SOURCE
ACCEPTANCE_POLICY = health / desktop / mobile retained + formatter source/live hash-bound evidence
EXECUTOR_SCHEMA = krm-fixed-executor-v2
RELEASE_SCHEMA = krm-release-data-v2
EXTERNAL_DEPENDENCY_REQUIRED = NO
PRODUCTION_TOUCHED = NO
PRODUCTION_READ_ONLY = exact historical receipts and state hash only
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
CANONICAL_REF_MOVED = NO
LIVE_ACCEPTANCE = NOT_RUN
GIT_CHECKPOINT = tooling commit containing this report, followed by separate exact-SHA authority candidate metadata
READY / DONE = YES / NO；source candidate ready，等待 PC exact SHA ACK
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g8l96-web-runtime-support-path
DEBUG_TOOL_GAP_ID = GAP-G8L96-WEB-RUNTIME-SUPPORT-PATH
DEBUG_TOOL_COMMAND = node ops/ro-stack/diagnose-web-runtime-support-path.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = diagnostic.json and full-node-materialized-final.log in the evidence root above
DEBUG_TOOL_CHECK = PASS sha256:236fb3a53e9ed719

## Context boundaries

WORKSPACE_ROOT = C:/Users/Administrator/.codex/worktrees/g8l96-safe-deployment-v2/terminal-arpg
BRANCH = codex/g8l96-formatter-path-admission-v1
WORKSPACE_ROUTING_MATCH = YES
SOURCE_OF_TRUTH = pinned Git commits / exact canonical governance paths
PROJECT_ROOT_SEARCH_PERFORMED = NO
C_DRIVE_SEARCH_PERFORMED = NO
UNBOUNDED_RECURSIVE_SEARCH_PERFORMED = NO
CROSS_WORKTREE_SEARCH_PERFORMED = NO；shared governance exact reads and explicit immutable Git provenance only
LARGE_OUTPUT_COMMAND_USED = YES；historical receipt contained a long encoded line; subsequent probes emitted selected JSON fields only
CONTINUATION = STOP_FOR_PC_EXACT_SHA_ACK；no canonical ref movement or release admission
