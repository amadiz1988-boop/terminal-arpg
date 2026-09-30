# G8L-31 Observability V1 continuation return

WORKLINE = G8L-31
OWNER = 原 G8L-31 視窗
CURRENT_PHASE = PRODUCTION_ADOPTION_READINESS_REVIEW
REMOTE_REF = refs/heads/codex/g8l31-unified-observability-v1
REMOTE_SHA = f94c9bcda24f5f4e003388cf076cedfabefad26e
REMOTE_EXACT_SHA = PASS; git ls-remote exact match; original checkpoint unchanged
CONTINUATION_REF = codex/g8l31-adoption-readiness-v1
SOURCE_CHECKPOINT = 71750c2e5312b02e8ff8c303007cbdfa0db0e6a2
CLEAN_TREE = PASS at source checkpoint; isolated checkout, shared concurrent changes preserved

INCIDENT_BUNDLE_SCHEMA = incident-bundle-v1; 18 required source entries, hashes and collection/history statuses
INCIDENT_TRIGGER = 14 types; SOURCE_SIMULATION_READY; resident watcher NOT_ACTIVATED
INCIDENT_DEDUP = bounded pure simulation PASS; 500 repeat signals coalesce; explicit dependency/generation grouping; ROOT_CAUSE UNKNOWN
COLLECTION_WINDOW = PRE 300s / POST 120s proposed; one-shot has HISTORY_UNAVAILABLE and no scheduled post-window
TIME_MODEL = UTC event/observed storage, raw source_time, sequence, clock_domain; Asia/Taipei display; browser arrival never server time
FIRST_BROKEN_TRANSITION = UNKNOWN for actual read-only capture
ROOT_CAUSE = UNKNOWN for Production; isolated initial timestamp assertion failure was equivalent ISO formatting
MINIMAL_FIX = source-only bundle contract, trigger reducer, G8L-97 adapter, inventory and adoption/restore contracts
G8L97_ADAPTER = OBSERVABILITY_INCIDENT_ADAPTER + INCIDENT_REPLAY_ADAPTER; existing executor/replay/receipt utilities reused
G8L97_REPLAY_PROOF = PASS for synthetic expected signature PA_COMMAND_SENT -> RECEIPT_MISSING; contradictory HEALTHY expectation preserves FAIL in capture and replay
BACKUP_VISIBILITY = BOUNDED_INVENTORY_COMPLETE; declared pipeline MISSING; Web/Native PARTIAL_ROLLBACK_ARTIFACTS; global backup/restore health UNKNOWN
DB_BACKUP_RECOMMENDATION = installed mariadb-dump 12.3.3.0 first; engine/schema/DDL consistency and resource admission before enabling
FILE_BACKUP_RECOMMENDATION = restic 0.19.1; encrypted separate-failure-domain destination NEEDS_PC_DECISION
RESTORE_TEST_SPEC = ops/server-reliability/restore-test-spec.json
RESTORE_TEST = NOT_RUN; approved isolated environment unavailable
SUPERVISION_RECOMMENDATION = existing launcher/Sentinel remains game owner; WinSW only for newly admitted observability tools; MariaDB existing SCM service retained
METRICS_STACK = windows_exporter + Prometheus + Grafana
LOG_STACK = Alloy + Loki in second admitted capacity phase
PROBE_STACK = blackbox_exporter + existing canonical health evidence
CRASH_STACK = accepted map ProcDump 12.01 retained; other per-exe WER coverage absent in inspected keys; hang/crash integration plan only
ADOPT = proposed Prometheus, Grafana, windows_exporter, blackbox, Alloy, Loki, restic, observability-only WinSW
BORROW_PATTERN = OpenTelemetry time/resource/correlation envelope
KEEP_CURRENT = Sentinel, ProcDump, KRM, Event Ledger, PA/Native authority, G8L-97, installed dump tool
REJECT = Uptime Kuma/Kopia for this deployment; duplicate supervisor, executor, TSDB, backup engine and raw live-datadir-copy-as-success
AUTO_RECOVERY_BOUNDARY = capture durable → ownership/singleton → authorization → existing execute → verify → receipt; Native/DB/uncertain transaction/manual recovery only; NOT_ACTIVATED
G8L96_INTEGRATION = PRE/POST snapshot ID/hash/generation/receipt-reference contract; no G95 transaction or KRM state edits
TESTS = original29 + continuation18 = 47 PASS; PowerShell inventory parser PASS; actual read-only collector/inventory PASS
REGRESSION = full affected104/104 PASS, including G8L-97 platform/continuation/isolated Browser self-tests; debug checker23/23 PASS
LIVE_ACCEPTANCE = READ_ONLY_COLLECTION_PASS; Production incident, automatic triggering, install, gameplay, final product Browser, crash and restore NOT_RUN
EXTERNAL_INSTALL_REQUIRED = YES_FOR_FUTURE_ADOPTION; NONE_INSTALLED
PRODUCTION_MUTATION_REQUIRED = YES_FOR_FUTURE_INSTALL; NOT_AUTHORIZED_THIS_PHASE
PRODUCTION_INSTALL_READY = NO; capacity/destination/restore environment/security artifact admission and PC approval pending
PRODUCTION_TOUCHED = READ_ONLY_INSPECTION_ONLY; MUTATION=NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
MARIADB_RESTART = NO
NEEDS_PC_DECISION = tool/version install admission, capacity, off-host destination/key custody, proposed RPO24h/RTO4h, retention, restore environment and notification owner
READY / DONE = SOURCE_AND_PLAN_REVIEW_READY / NO
PROJECT_CONTROL_ACK_RECEIVED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = unified-incident-bundle-v1 observability-incident-replay-adapter observability-backup-inventory
DEBUG_TOOL_COMMAND = node --test ops/server-reliability/test-incident-bundle.mjs ops/server-reliability/test-incident-adoption.mjs scripts/test-unified-test-platform.mjs scripts/test-unified-test-continuation.mjs scripts/test-unified-test-browser.mjs; node ops/server-reliability/incident-bundle.mjs --capture --db-char 150105 --name g8l31-adoption-readonly-20261001; powershell.exe -NoProfile -NonInteractive -File ops/server-reliability/collect-backup-inventory.ps1
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/g8l31-full-regression.txt; .local/observability/g8l31-closure-proof.json; .local/observability/g8l31-backup-inventory-20261001.json; .local/observability/g8l31-adoption-readonly-20261001/manifest.json

## 可審閱成果

- [導入方案與每項工具安裝／回退契約](g8l31-observability-adoption-plan.md)
- [trigger、dedup、window、time、G8L-97 與 G8L-96 契約](../../ops/server-reliability/incident-trigger-contract.md)
- [restore 規格](../../ops/server-reliability/restore-test-spec.json)
- [source adapter](../../ops/server-reliability/incident-replay-adapter.mjs)
- [reuse delta](g8l31-reuse-delta.md)

## 證據索引

所有下列路徑相對隔離 checkout：
C:/Users/Administrator/.codex/worktrees/g8l31-adoption-readiness/terminal-arpg。
本機 runtime/evidence JSON 留在 .local，不放 Git；這份文件保存摘要及digest。SHA256證明完整性，未證明外部來源真實性。

| Evidence | SHA256 | 結果 |
| --- | --- | --- |
| g8l31-closure-synthetic/manifest.json | b20ff165e822323194f31b2cfb7e650082e1b4d09632f348263ef253d83fc4cc | 最終source checkpoint離線fixture |
| g8l31-closure-regression/capture/test-receipt.json | 8e9c406bc282321b1cf5d0ce6ede0571a68ab7acb32232bc9c294759c5c72978 | expected-signature PASS |
| g8l31-closure-regression/replay/test-receipt.json | ab5981d3adbf0bc8d740de99e50fbad16ffb9f26bf58e0480301907eac1a7987 | G8L-97 historical L3 PASS |
| g8l31-closure-reproduction/capture/test-receipt.json | 63d728fa8c9f54a2b5b3a9b0c2e20e73dc1c7967d2541a9e1f114af84475e373 | healthy-expectation FAIL |
| g8l31-closure-reproduction/replay/test-receipt.json | 0802533d35a0f0bc0a0ff735ace5ee5ed53b5ed6a1a259fa4dc97feb8caa1594 | 保留 ASSERTION:expected-failure-signature |
| g8l31-adoption-readonly-20261001/manifest.json | 4b65e333be1db2e847564cf59ecf6a3705f9caab7d35fdc7a75abd4a6d6590f5 | 25 payloads integrity PASS；actual diagnosis UNKNOWN |
| g8l31-backup-inventory-20261001.json | 98df9a24dce5fccb0e02a7575b3bf7e48f855272a8411c7ebf6d627b848aee2e | 7 targets bounded inventory |

唯讀health sample：2026-09-30T18:51:47.702Z，HTTP200、32ms；單次值不作percentile、readiness或gameplay成功證明。真實capture保留其source-identity，後續純EOF格式整理不覆寫歷史證據。最終synthetic proof則從71750c2e已提交source重新產出。

## 備份盤點結論

| BACKUP_TARGET | STATUS（限定既定pipeline） | LAST_BACKUP / LAST_SUCCESS / AGE | SIZE / HASH | DESTINATION | ENCRYPTED / RETENTION / RESTORE_TESTED |
| --- | --- | --- | --- | --- | --- |
| MariaDB | MISSING | null / null / null | unavailable | 未設定 | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| Web | PARTIAL_ROLLBACK_ARTIFACTS | null / null / null | 682584 bytes；4檔hash符合manifest receipt | 同機C: | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| Native | PARTIAL_ROLLBACK_ARTIFACTS | null / null / null | 12496896 bytes；2份map exe，hash見inventory | 同機C: | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| configs | MISSING | null / null / null | unavailable | 未設定 | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| private asset manifests | MISSING | null / null / null | unavailable | 未設定 | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| KRM receipts | MISSING | null / null / null | unavailable | 未設定 | UNKNOWN / UNKNOWN / NOT_VERIFIED |
| critical local state | MISSING | null / null / null | unavailable | 未設定 | UNKNOWN / UNKNOWN / NOT_VERIFIED |

指定reliability根目錄、staging、backup.prom、restic.exe不存在。名稱篩選未找到backup排程；目前process環境RESTIC變數未設。沒有跨磁碟搜尋、沒有讀秘密、沒有宣稱所有位置都無備份。檔案mtime及CANDIDATE_ACTIVE deployment receipt不構成備份成功時間。

盤點時C: free 30,657,716,224 / 1,023,369,277,440 bytes，約3%。這是實測單點，低於提案的5%門檻；完整持續告警窗口未收集。安裝准入先處理容量。本工作沒有刪檔或變更Production。

## 交付與限制

原checkpoint的遠端ref保持固定，不把續作混入原SHA。新增source落在獨立codex/g8l31-adoption-readiness-v1；本回覆文件以後續closure commit保存。最終遠端SHA與clean-tree verification由外層交付及Linear milestone記錄。

本次完成可審的source契約、simulation、G8L-97串接、備份可見性和導入方案。Resident trigger持久化、pre/post buffer、notification routing、服務安裝、Production integration與restore執行都留在PC准入後。READY僅指source/plan review，DONE及Production installation均未宣告完成。

DEBUG_TOOL_CHECK = PASS sha256:63f26cf31f2768f9
