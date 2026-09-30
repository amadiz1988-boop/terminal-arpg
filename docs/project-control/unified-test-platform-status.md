# G8L-97 第一階段來源交付

REVIEWED_AT = 2026-10-01 Asia/Taipei
WORKLINE = G8L-97 / UNIFIED_TEST_PLATFORM_V1
CURRENT_PHASE = SOURCE_CANDIDATE_REVIEW / LIVE_ADMISSION_PENDING
RESEARCH_REPORT = docs/project-control/unified-test-platform-research.md
RESEARCH_STATUS = DONE_FOR_BOUNDED_SCOPE; upstream revisions and licenses recorded
EXISTING_TOOL_INVENTORY = G8L-75/86/87/89/90/91/92/93 source, authority, fixture, Browser, replay and limitations inventoried in research report
ARCHITECTURE = FIXED_EXECUTOR + DECLARATIVE_SPEC + CAPABILITY_ADAPTERS; PC_ACCEPTANCE_PENDING
TEST_EXECUTOR_SCHEMA = schemas/unified-test/executor.json; version 1.0.0
TEST_SPEC_SCHEMA = schemas/unified-test/test-spec.schema.json; ghost-island.test-spec.v1
ADAPTERS_IMPLEMENTED = API GET, Browser, receipt classifier/verifier, Native command observation, existing DB reader, Event Ledger/log observation, trace, visual, contract, model, replay, clock, isolated network fault, health, legacy source-test allowlist; fixture transport seam requires independently admitted transport
BROWSER_ENGINE = installed Chrome/Edge CDP; extracted existing Auto Farm harness into shared transport
BROWSER_E2E = GUEST_READ_ONLY_PASS 3 viewports; LOCAL_HTTP_FIXTURE_PASS 3 viewports; GAMEPLAY_TRANSACTION_NOT_RUN
VISUAL_REGRESSION = exact/region/mask/channel-tolerance/structural source tests PASS; guest structural checks PASS; approved product pixel baseline NOT_ESTABLISHED
CONTRACT_TESTING = strict bounded JSON Schema subset and envelope/delta assertions PASS; full Ajv/provider contract certification NOT_RUN
MODEL_BASED = shared Auto Farm graph + declarative graph/observed-state invariants PASS
PROPERTY_BASED = seeded legal/reject sequence generation + legality-preserving shrinking PASS; fast-check NOT_INSTALLED
REPLAY = captured redacted steps + hashes, same executor, HISTORICAL_REPLAY L3; no live resend; regression PASS
MERCHANT_MIGRATION = PARTIAL; declarative legacy-source spec PASS; transaction Browser/Native chain NOT_RUN
TELEPORT_MIGRATION = PARTIAL; declarative legacy-source spec PASS; transaction Browser/Native chain NOT_RUN
AUTO_FARM_MIGRATION = PARTIAL; shared Browser transport, seeded generator, graph and minimizer reused; source spec PASS; live combat/supply chain NOT_RUN
STORAGE_MIGRATION = PARTIAL; declarative shared service-source spec PASS; transaction Browser/Native chain NOT_RUN
REFINE_MIGRATION = PARTIAL; declarative shared service-source spec PASS; transaction Browser/Native chain NOT_RUN
GENERIC_FEATURE_PROOF = navigation.test-spec.json; real click, keyboard, navigation/history/refresh through existing executor; LOCAL_HTTP_FIXTURE PASS; no feature-specific executor
EVIDENCE_MODEL = separate L0-L8, run/case/identity, executor/spec hashes, ordered command correlation, first broken transition, every retry, cleanup/residual and timing; unknown product/Native/asset SHA remain null
REPORT_SCHEMA = schemas/unified-test/report.schema.json; ghost-island.test-report.v1
EXTERNAL_DEPENDENCIES = NONE_ADDED; Playwright/fast-check/pixelmatch/Ajv proposals require PC install approval
REGRESSION = platform 37/37, existing Auto Farm 83 checks, source-wrapper matrix 5/5, active Web entrypoint PASS; npm test/lint NOT_RUN because vitest/oxlint unavailable
PRODUCTION_TOUCHED = READ_ONLY_GUEST_BROWSER_AND_GET; GAMEPLAY_MUTATION=NO; DEPLOYMENT=NO; NATIVE_CHANGE=NO
LEASE_ACQUIRED = NO
GIT_CHECKPOINT = containing commit of this report; exact SHA is returned in chat and Linear milestone
BRANCH = fix/post-exit-web-auto-v1
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; PA/rAthena execution authority preserved
SOURCE_CANDIDATE_READY = YES
CANONICAL_CUTOVER = PENDING_PROJECT_CONTROL_ACK
READY / DONE = NO / NO

## 可核對證據

Executor source digest：`b0ef791d8e340c4948e8f85bd557c9aa25cc61d5b047447fe409d626ea6597c8`。以下 Browser 與來源矩陣報告記錄同一 digest。source baseline 為 `3cf962046edd904919b44d5cca862dc5505288bb`，執行時的新來源以完整檔案雜湊綁定，沒有當成已部署版本。

| 範圍 | 結果 | 本機證據，均相對於 Web repo |
| --- | --- | --- |
| 平台回歸 | 37/37 PASS | `.local/g8l97-platform-unit.log` |
| Git 暫存區原始位元組重建 | 匯出 51 個明列來源；平台 37/37、Auto Farm 83 PASS | `.local/g8l97-source-export-manifest.json`、`.local/g8l97-index-test-unified-test-platform.mjs.log`、`.local/g8l97-index-test-auto-farm-validation.mjs.log` |
| 匯出來源 Browser 正常流程 | 1440×900、390×844、360×800 PASS | `.local/g8l97-index-proof-v2/.local/unified-test-browser/1790788398330/positive/report.json`，SHA256 `45aa86230fd1de25dd7d9c2eb5863b7b37490841e734ef4881c721bd7a929127` |
| 新功能 spec | navigation PASS | 同上根目錄 `generic-navigation/report.json`，SHA256 `81bc4ff60e5dde26263b64adbc008e295ec985066ce904f271ab3f29fbe6279c` |
| 注入 stale projection | 正確回報 FAIL，FIRST_BROKEN_TRANSITION=projection；負向驗證 PASS | 同上根目錄 `negative/report.json`，SHA256 `e34b09751b4d92335dd3ecf86baaf72a8f050cec2755e2342dfaf6c440d2bc1c` |
| 實際玩家訪客入口 | 三種寬度 PASS，Browser `/api/session` 與直接 GET 均為 guest；DOM、截圖、錯誤及清理紀錄齊備 | `.local/unified-test-g8l97-login-checkpoint-v2/report.json`，SHA256 `4d196e48959d9999cfa08d9b2b29aedcf1f27dc2658e6de897293b23a4eafd6e` |
| 五項舊來源測試 | 5/5 PASS；Storage/Refine 共用 service suite，不重複計算產品覆蓋率 | `.local/unified-test-g8l97-migration-checkpoint-v2/report.json`，SHA256 `6891a98ff8f38dcdd4b57b705756222c93314e62ccd580a6c01545e813b45048` |
| 專案預設驗證 | vitest/oxlint 未安裝，兩命令無法啟動；未安裝新依賴 | `.local/g8l97-npm-test.log`、`.local/g8l97-lint.log` |

訪客三案例 page/console error 均為 0，Browser profile residual 均為 0。network failures 分別為 4、3、3，全部是唯讀攔截器阻擋 `/api/web-experience/telemetry` POST，錯誤 `ERR_BLOCKED_BY_CLIENT.Inspector`；保留原始紀錄，未計為產品缺陷。未送出登入、交易或角色控制。

Legacy 子程序來源與 static import closure 已逐檔雜湊，執行前後一致才通過；其 runtime data 為 `LEGACY_MANAGED_NOT_FULLY_HASHED`。Merchant icon 為本機私有資料，Teleport 使用本機 Native/map 資料，service parity 使用現有 Dashboard/Native contract。這五項 workspace PASS 不宣稱為獨立 fresh checkout 全數 PASS。平台與 Browser 工具本體另以 Git 暫存區來源完成重建驗證。

## 未完成項目與 authority 邊界

1. 完整 Merchant/Teleport/Farm/Storage/Refine 實際交易鏈尚未執行。CLI 的 fixture 與 game mutation writer 維持未准入，`--execute` 無法略過權限。需要逐項綁定既有合法 transport、同一 character/command/trace 的 Native event、readback 與 Browser projection。
2. 本輪唯讀核對 Native `conf/persistent_agent_commands.json` 的 `prepare_m1_acceptance_fixture`：150107/2000165 限 Refine setup/cleanup；未發現可供本平台任意切換的通用 fixture profile。`.local/ro-stack/ci824-autofarm-credentials.json` 不存在。既有 150105 與 Refine credential 檔存在，本輪未讀取秘密或用來登入。
3. 最新可見 G8L-91、G8L-93 決策仍為 STANDBY；G8L-93 缺 dedicated supply fixture/Native first-cycle trace。G8L-75 test-server admission 尚未完成。G8L-92 S16 已 FAILED_CLOSED/FAILED_NOT_APPLIED，不能當成 Storage gameplay PASS。對應 Linear evidence 指標收錄於研究報告。
4. G95 與 G96 正在執行准入／release 工作。本輪未取得 lease、未啟動第二套遊戲 runtime、未變更 OpenKore runtime。canonical runtime/OpenKore process count 未另行測量，故不回報新的 health PASS。
5. 下一步由 PC 決定第一個合法 live migration identity/profile/transport 及 release 不衝突的執行時段，再於同一平台完成 Browser→command→receipt→Native event→readback→Browser 鏈。外部套件依使用者派工第 27 節另需批准；當前 source slice 沒有安裝需求。跨引擎、共享 cookie 多分頁、影片、完整 a11y、真實網路恢復及長時間 soak 仍未驗收。

## 偵錯工具證據

LAST_GOOD = existing feature-specific source tests and accepted receipt/readback contracts
CURRENT = versioned shared executor source candidate with real Chrome evidence; product transaction acceptance remains pending
FIRST_BROKEN_TRANSITION = injected local stale response -> Browser projection detected; real gameplay fixture/Native admission remains an explicit gap
ROOT_CAUSE = local negative fixture intentionally retains stale DOM; no Production root cause claimed
MINIMAL_FIX = shared evidence/layer gates, transport extraction, failure capture, bounded retries and source identity verification
FILES_CHANGED = unified platform/spec/schema/docs, three bounded existing reuse changes, exact registry additions
TESTS = 37 platform tests; 83 existing farm checks; 3 local Browser viewports; 1 generic flow; 1 negative stale-projection detection; 3 canonical guest viewports; 5 legacy source cases
LIVE_ACCEPTANCE = canonical guest read-only PASS; gameplay transaction NOT_RUN
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = unified-test-platform-v1
DEBUG_TOOL_COMMAND = node --test scripts/test-unified-test-platform.mjs; node scripts/test-unified-test-browser.mjs; node scripts/unified-test-executor.mjs --spec specs/unified-test/login.test-spec.json --observe --out .local/unified-test-g8l97-login-checkpoint-v2
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = evidence table above; local Browser negative case reports projection as FIRST_BROKEN_TRANSITION and preserves screenshot/cleanup
DEBUG_TOOL_GAP_ID = GAP-G8L97-UNIFIED-EVIDENCE
DEBUG_TOOL_CHECK = PASS sha256:e4941da807f2ef0f
