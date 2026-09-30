# G8L-97 canonical cutover continuation

REVIEWED_AT = 2026-10-01 Asia/Taipei
WORKLINE = G8L-97 / UNIFIED_TEST_PLATFORM_V1
CURRENT_PHASE = LIVE_ADMISSION_HARD_STOP_AFTER_SOURCE_CLOSURE
REMOTE_SOURCE_VERIFIED = YES; original checkpoint published first, unchanged
REMOTE_REF = refs/heads/codex/g8l97-unified-test-platform-v1-source
REMOTE_SHA = 1485db137fe5a23d517cae4f8322548098a0b4e3
CONTINUATION_SOURCE_REF = refs/heads/codex/g8l97-unified-test-platform-v1-1
CONTINUATION_SOURCE_SHA = 07e17a17653b69e482c6801679441b05fcec9515
EXECUTOR_VERSION = 1.1.0
EXECUTOR_SHA = ed5035778659b45a3b97ba3b3035655a6a51c4833fe4a6b47ed13b88e326bcd4
TEST_SPEC_SCHEMA = ghost-island.test-spec.v1
REPORT_SCHEMA = ghost-island.test-report.v1
RECEIPT_SCHEMA = ghost-island.test-receipt.v1
REPLAY_SCHEMA = ghost-island.test-replay.v1
EVIDENCE_SCHEMA = ghost-island.test-evidence.v1
REFINE_MIGRATION = PARTIAL; legacy source PASS; dedicated live BLOCKED_BY_PRODUCT_DEPLOY
STORAGE_MIGRATION = PARTIAL; legacy source PASS; dedicated live BLOCKED_BY_PRODUCT_DEPLOY / FIXTURE_CONTRACT
MERCHANT_MIGRATION = PARTIAL; legacy source PASS; dedicated live identity/profile NOT_ADMITTED
TELEPORT_MIGRATION = PARTIAL; legacy source PASS; dedicated live identity/profile NOT_ADMITTED
AUTOFARM_MIGRATION = PARTIAL; existing source 83 PASS; dedicated fixture / first-cycle trace / live lifecycle NOT_READY
GENERIC_FEATURE_PROOF = NOT_RUN_AFTER_MIGRATIONS; prior local navigation does not satisfy the new cutover requirement
FIRST_REAL_BROWSER_E2E = NOT_RUN; gameplay admission HARD_STOP
BROWSER_E2E = TOOL_BROWSER_PASS 1440/390/360; PRODUCT_TRANSACTION_NOT_RUN
VISUAL_REGRESSION = structural + targeted capture PASS; exact/region/mask/tolerance source tests PASS; approved product baseline NOT_ESTABLISHED
REPLAY = positive Browser capture PASS; stale projection reproduces FAIL at projection; historical L3 only
EVIDENCE_CHAIN = schema/integrity/order/rejection tests PASS; Browser-command-receipt-Native-readback-Browser live chain NOT_RUN
PLATFORM_TESTS = 56/56 PASS, including 19 continuation checks
LEGACY_REGRESSION = Farm 83 PASS; 5 source-adapter cases PASS; npm baseline 103 PASS / 1 FAIL; lint baseline 4 errors
G96_INTEGRATION = receipt reader/source contract READY; actual G96 adoption and release acceptance NOT_RUN
TEST_RECEIPT_SAMPLE = .local/unified-test-g8l97-live-admission-07e17a17/test-receipt.json
PRODUCTION_TOUCHED = READ_ONLY_METADATA_REGISTRY_BINARY_HASH; no runtime operation
GAMEPLAY_MUTATION = NO
FIXTURE_MUTATION = NO
LEASE_ACQUIRED = NO
RUNTIME_HEALTH = NOT_MEASURED; no new OpenKore process-count claim
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; rAthena authority and single runtime retained
CANONICAL_CUTOVER_READY = NO
READY / DONE = NO / NO

## 跨 owner 阻擋證據

最後唯讀准入 run `4ee98ddc-2826-4c28-a97b-6c5ff5eb157f`，UTC `2026-09-30T17:51:50.179Z`。五個案例均 BLOCKED，沒有登入、fixture setup 或 gameplay command。

Production Web `c8232daf7809d90a7147fd5ebaa2d4a8fd47f5c6`；Native `5b8c789e1192d24ccfa75b1fb390116493210735`；asset `591f755faef9cc235c2d4d5f009ca072dbcbf7e9`。Native binary 實際 SHA256 `cb977f5481ac6c9ce17df3f81dd28c1aa819d430d984fe9088e538580712ba09` 與 deployment state 一致。

G95 transaction `G95_GLASS_20260930T161414Z_39bb4b80`、lease `078fda75-2148-4f2d-9305-2d495aecc322` 仍 ACTIVE，owner task `01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4`，drift OPEN。該 Web-only candidate 的 Native SHA 同為 `5b8c789e`。

已部署 `canonical-test-fixtures.json` 只有 TEST_SUPERUSER 2000164/150106 與 TEST_PLAYER 2000163/150105，缺少 CI824_REFINE_TEST 2000165/150107 與 CI824_STORAGE_TEST 2000166/150108。兩者 credential 檔僅核對存在，沒有讀取秘密。

精確核對 `git show 5b8c789e1192d24ccfa75b1fb390116493210735:src/map/m1_acceptance_fixture.hpp`，部署版本只有 legacy 150105 fixture；Refine 專用 setup/cleanup 位於 Native `d29ee97cc4dac714c843ec0f9a77dec27851fd8d`，尚未在該部署版本。`merge-base --is-ancestor d29ee97... 5b8c789...` exit 1。以源碼確認的 profile 為 `M1_REFINE_SETUP_V1` / `M1_REFINE_CLEANUP_V1`，不以任意 GM 操作替代。

解除第一個 live blocker 需要 PC／既有 release owner 完成含 dedicated registry、Web fixture transport 及 Native dedicated fixture 的正式准入與部署，並提供不衝突的測試時段。G97 接續綁定現有合法 transport，執行 150107 的 setup、精煉、清理與三寬度 Browser/authority chain。G97 保留本工作線；本輪沒有 takeover、handoff 或 DONE/PC ACK 宣告。

Storage 的完整 setup/restore contract 與合法 ticket/40 Zeny 條件仍待既有 owner 證據；Merchant／Teleport 需要各自核准 dedicated identity/profile。Farm 需 G93 的 dedicated supply fixture、HP 狀態、baseline restore、first-cycle/decision trace，之後才執行 21/20/19/0、low-HP-0 與真實 supply/return/Stop/death/restart 鏈。

## Source closure 與重建

原始 checkpoint 的 `unified-test-platform-source-closure-v1.json` 列出 66 個 Git blob 路徑、SHA256、22 個 executor 靜態 closure 檔案、adapters、legacy entrypoints、schema、spec、lockfile 與外部資料邊界。原始 executor digest `b0ef791d8e340c4948e8f85bd557c9aa25cc61d5b047447fe409d626ea6597c8` 與前次來源證據一致。

1.1.0 receipt checkpoint `f444ec07b558d178a1928b5f9cf56f1e2afaac26` 保存於 `refs/heads/codex/g8l97-unified-test-platform-v1-receipts`，closure 見 `unified-test-platform-source-closure-v1-1.json`。最終 replay 修正 checkpoint `07e17a17...` 的 73 檔 closure 見 `unified-test-platform-source-closure-v1-1-final.json`；digest `3eec13a6d2a4099a846055c7237d3e6330857ef0deb0b93f12c30279592e845b`。

獨立受控 worktree 從原始 SHA 還原 lockfile 依賴，再切至本輪 checkpoint。Windows `core.autocrlf=true` 的預設 checkout 使原始 executor 位元組 digest 成為 `21bb1d3b...`；它不能冒充 Git blob digest。重建時將 closure 明列檔案以該 SHA 的 `git show` 原始位元組寫入隔離樹，逐檔核對雜湊，再執行測試。最終實際 executor digest 與 Git closure 完全一致。新建重現工作樹需在 checkout 設 `core.autocrlf=false`，並再次核對每個原始 blob 位元組；未更動使用者全域 Git 設定。

Cross-worktree reads/writes 限於本輪建立的 `C:/Users/Administrator/.codex/worktrees/g8l97-locked-test-restore/terminal-arpg`。關鍵 log、Browser artifacts 與 receipts 已複製到 canonical workspace `.local/g8l97-continuation-proof/`，隔離樹已提出 managed archive。原工作樹既有 mixed/dirty 內容維持原狀。

Native map/warp/flag、私有 Merchant icons、legacy Dashboard/Native parity 的動態讀取及 Production DB/API/log 仍為 `LEGACY_MANAGED_NOT_FULLY_HASHED`。此處只有平台 closure 重建 PASS，沒有宣稱所有 legacy 外部資料均可從公開 fresh checkout 重建。Node 本次為 v24.12.0；Browser 使用已安裝 Chromium，版本未納入封閉 source hash。

## Lockfile 依賴與既有失敗

| 套件 | 分類 | 核對結果 |
| --- | --- | --- |
| vitest | ALREADY_LOCKED | 5.0.0，直接宣告 ^5.0.0 |
| oxlint | ALREADY_LOCKED | 1.76.0，直接宣告 1.76.0 |
| playwright | NOT_DECLARED | 無 lock entry，未新增 |
| cypress | NOT_DECLARED | 無 lock entry，未新增 |
| fast-check | NOT_DECLARED | 無 lock entry，未新增 |
| pixelmatch | NOT_DECLARED | 無 lock entry，未新增 |
| ajv | ALREADY_LOCKED | 間接依賴 8.20.0，平台未 import |

僅在隔離樹執行 `npm ci --no-audit --no-fund`，未新增依賴或修改 package/lockfile。`npm test` 共 104 tests，103 PASS、1 FAIL：`tests/ops/native-combat-log.test.ts:10` 的舊 event census 缺 `FLY_WING_RELOCATED`。`npm run lint` 有同檔 41、63、111、115 行四項 `string | null` TS2345。

這是 checkpoint 前已存在的 source baseline failure，沒有改動產品行為或測試以消除它。該 test 在 `1485db13` 與 parent 的 blob 都為 `b22c63602c40f35bc24d3b665b5a8eb52e62cc16`；`ops/ro-stack/web-observation.mjs` 兩版本 blob 同為 `b76c15ce0bc7cb7f613a23d3303ae072e9656b10`。原始完整輸出保留於 proof 目錄。

## 可核對執行證據

| 證據 | 路徑與結果 |
| --- | --- |
| 最終隔離平台 56 PASS | `.local/g8l97-continuation-proof/g8l97-cont-unit-final-output.log` |
| 隔離 Farm 83 PASS | `.local/g8l97-continuation-proof/g8l97-cont-farm-output.log` |
| 三寬度真實工具 Browser | `.local/g8l97-continuation-proof/browser/positive/report.json`；SHA256 `e6df6566dc9ae7c113b6612d8bde036dbd05891e66f19fa01c9bc04477c530f4` |
| targeted captures / residual | `browser-verification.json`；三張 117×18、116×18、116×18，均可解碼；所有 Browser profile residual 0 |
| stale projection | `.local/g8l97-continuation-proof/browser/negative/report.json`；正確 FAIL at projection；SHA256 `ee905674d316be9e77e7df6b19c50c54c6799f150a8e797201aae0a4271eb02d` |
| 正向 capture replay | `.local/g8l97-continuation-proof/replay-positive-v2/report.json`；PASS / L3，SHA256 `21974116f8931aa6618dd6d45baf194c7a0efbab3c47df44449e3f806ae73315` |
| 負向 capture replay | `.local/g8l97-continuation-proof/replay-negative-final/report.json`；FAIL / L3 at projection，SHA256 `6a4cea69e92d75fa25945d47cdc145a924811035f8d7424bd58d35b5a82fdf6c` |
| 五個 source adapters | `.local/unified-test-g8l97-legacy-final/report.json`；5/5 PASS，SHA256 `15fb02a27594f5232751e89f747f3b17ecc04f016e832f68b73bee27f639c7b2` |
| 最終 live admission receipt | `.local/unified-test-g8l97-live-admission-07e17a17/test-receipt.json`；5 BLOCKED；檔案 SHA256 `f9c5ce4a770310565df147c806e7d2aabc0597c3d9ee0166c2eab6504159b0ef`；內部 digest `2498931cd2b3356e2ed59ee10fe4e329528037eb56d61fa77588092dc24c152c` |

Browser capture/source-adapter 證據在 `f444ec07` 的 executor `8c028dfd...` 產生，最後 replay/平台回歸與 live admission 在 `07e17a17` 的 executor `ed503577...` 核對。兩 checkpoint 之間只修改 replay 截圖封裝及其回歸測試，沒有修改 Browser transport。capture 與 replay 的 executor 身分各自保留。

G96 資料介面見 `unified-test-deployment-acceptance-v1.md`。所有 canonical 規則保留 pending；三種完整 migration、遷移後新 feature、產品 visual baseline 與正式 deploy acceptance 不足。

## 偵錯工具與 checkpoint

LAST_GOOD = 1485db13 source platform and approved feature-specific authority contracts
CURRENT = exact remote source closure, verified receipts, replay and bounded tool Browser evidence; live admission blocked
FIRST_BROKEN_TRANSITION = deployed dedicated registry/Native fixture -> legal Refine setup; before any auth or mutation
ROOT_CAUSE = deployed 5b8c789e lacks 150107 dedicated fixture; G95 active Web-only release retains that Native SHA
MINIMAL_FIX = fixed evidence/receipt schemas and hashes, data-only acceptance reader, readonly admission probe, scoped capture and historical screenshot replay
FILES_CHANGED = exact G97 files in f444ec07 and 07e17a17; source closures and this evidence summary
TESTS = platform 56 PASS; Farm 83 PASS; legacy source 5 PASS; tool Browser 3 viewports PASS; stale/replay negative detected; known baseline failures retained
LIVE_ACCEPTANCE = GAMEPLAY_NOT_RUN; no claim of first real product Browser E2E
GIT_CHECKPOINT = SOURCE 07e17a17653b69e482c6801679441b05fcec9515; evidence summary in containing commit
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = unified-test-platform-v1
DEBUG_TOOL_COMMAND = node scripts/unified-test-executor.mjs --spec specs/unified-test/live-admission.test-spec.json --observe --out .local/unified-test-g8l97-live-admission-07e17a17
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = five case-bound receipt entries retain deployed identity, Native binary/source hashes, release owner and exact blockers; evidence table above

LINEAR_SYNC = REMOTE_SOURCE_VERIFIED milestone posted on G8L-97, comment 64a035c6-7389-4e38-b52b-1a00ef20d921; later live/cutover milestones not attained, no small-progress comments
DEBUG_TOOL_CHECK = PASS sha256:193e211253f1fd3a
