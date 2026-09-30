# G8L-31 source prototype return

WORKLINE = G8L-31 / CI824_SERVER_RELIABILITY_OBSERVABILITY_V1
CURRENT_PHASE = SOURCE_PROTOTYPE_REVIEW
RESEARCH_REPORT = docs/project-control/unified-observability-incident-research.md
EXISTING_CAPABILITY_INVENTORY = report inventory and 13 related worklines; source plus bounded live observations
RATHENA_FINDINGS = existing ShowMsg/SQL/core/PA diagnostics retained; no Native edits
RATHENA_COMMUNITY_FINDINGS = debugger evidence pattern verified against source; historical fixes not adopted; PR fetch unavailable
HERCULES_FINDINGS = server-specific severity/lifecycle patterns only
OPENKORE_FINDINGS = logging/timeouts reference only; runtime not started
OBSERVABILITY_STACK = existing capture plane now; Prometheus/Grafana/windows_exporter/blackbox candidates; Alloy/Loki after measured need
CRASH_STACK = accepted map-only ProcDump retained; no attachment change
SUPERVISION_STACK = current sentinel/launcher retained; WinSW/SCM installation requires decision
BACKUP_STACK = existing dump/restic proposal; MariaBackup Windows supported but exact local exe absent; Kopia alternative
ADOPT = project evidence utilities and runtime port helper
BORROW_PATTERN = OTel event/observed time; bounded diagnosis; backup verification receipts
KEEP_CURRENT = Native/PA authority, Sentinel, ProcDump, KRM, G8L-97
REJECT = custom TSDB/supervisor/backup engine, invented correlation, automatic recovery
HEALTH_MODEL = HEALTHY / DEGRADED / STALLED / UNHEALTHY / RECOVERING / UNKNOWN; liveness/readiness/progress separate
CORRELATION_MODEL = nullable original IDs; PID requires start identity; imported evidence labelled
TIME_MODEL = UTC capture / explicit raw DB datetimes / unknown offset; browser arrival not source time
COLLECTORS = host + Windows process/port/disk + canonical HTTP + optional fixed SELECT DB/PA/command/ledger + explicit local exports/log windows
INCIDENT_SCHEMA = ghost-island.incident.v1; input schema versioned and validated
INCIDENT_BUNDLE = one-shot source prototype; SHA256 manifest and verification; no daemon
FIRST_BROKEN_TRANSITION = UNKNOWN for actual read-only snapshot; synthetic complete-window command-to-missing-receipt case detected
PA_OBSERVABILITY = actual fixed character snapshot available; last decision/progress/complete semantic trace not established
WEB_OBSERVABILITY = canonical /api/health HTTP200, 24ms one sample; Browser errors/screenshots not collected; no percentile claim
DB_OBSERVABILITY = read-only DB/PA/commands/ledger queries available; 1/1/50/2 rows in bounded capture
DEPLOYMENT_OBSERVABILITY = explicit exported receipt adapter; no current KRM state or lease mutation; live deployment binding pending
BACKUP_VISIBILITY = UNKNOWN; proposed backup.prom absent at exact path; no claim that all backups are absent
RESTORE_READINESS = UNKNOWN / NOT_TESTED; no restore or DB runtime started
EXTERNAL_DEPENDENCIES = NONE_ADDED
TESTS = 29/29 working-source and separately exported staged-source tests PASS; deterministic offline capture/replay PASS; reuse gate PASS; manifest verification PASS (10 files in recorded live capture)
LAST_GOOD = existing runtime incident and G8L-97 evidence utilities
CURRENT = source-only prototype plus actual bounded read-only collection
ROOT_CAUSE = initial prototype used /health; Dashboard source contract uses /api/health
MINIMAL_FIX = corrected prototype probe; no Dashboard change
FILES_CHANGED = ops/server-reliability incident files; research/gate/status docs; bounded registry entries and current-status index
LIVE_ACCEPTANCE = READ_ONLY_COLLECTION_PASS; full platform adoption / Browser / automatic capture / natural crash / recovery / restore NOT_RUN
PRODUCTION_TOUCHED = READ_ONLY_OBSERVATION_ONLY; MUTATION=NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
GIT_CHECKPOINT = exact isolated source commit reported with final return; unrelated dirty changes excluded
BRANCH = codex/g8l31-unified-observability-v1 (checkpoint ref; shared working branch retained)
READY / DONE = SOURCE_REVIEW_READY / NO
NEEDS_DECISION = exact third-party installation, continuous triggers/notifications, Production admission, backup destination/RPO/RTO/restore environment; no decision required to review this prototype
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS
LINEAR_SYNC = milestone return only; no ownership/Done projection

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = unified-incident-bundle-v1
DEBUG_TOOL_COMMAND = node --test ops/server-reliability/test-incident-bundle.mjs; node ops/server-reliability/incident-bundle.mjs --capture --db-char 150105 --name g8l31-readonly-final-20261001
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/g8l31-readonly-final-20261001/manifest.json; manifest sha256 f56e956453db52f83e268bb781b26bceebe47f9010675f7003df315de85eabdb; retained prior /health 404 bundle .local/observability/g8l31-readonly-20261001
DEBUG_TOOL_GAP_ID = GAP-G8L31-INCIDENT-BUNDLE

## Limits and evidence interpretation

The recorded live bundle predates the later tail-window and equal-instant hardening; its source-identity.json preserves the exact collection source. Final source tests cover those additions. The first schema test rerun failed only because the expected rejection changed from evidence-class validation to the earlier schema gate; the assertion was updated and the complete suite rerun.

No existing incident was reconstructed. Actual snapshot absence of a provable transition remains UNKNOWN. Import integrity does not prove origin authenticity. G8L-31 historical replay input is not directly compatible with G8L-97 test-replay; an admitted adapter/test spec remains pending. No observation is promoted to gameplay, restore, deployment or PC acceptance. Automatic triggering and durable alert state remain future admission work.

## CONTEXT_REPORT

WORKSPACE_ROOT = C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg
WORKING_BRANCH = fix/post-exit-web-auto-v1
BASE_HEAD = 1485db137fe5a23d517cae4f8322548098a0b4e3
WORKSPACE_ROUTING_MATCH = YES
INDEXED_SEARCHED_PATHS = docs/project-control; docs/debugging; docs/rathena-reference; docs/openkore-reference; ops/server-reliability; ops/ro-stack exact files; scripts/lib/unified-test; scripts/lib/player-scenario/farm; ops/research exact registry
TOP_LEVEL_SEARCH_PATH_COUNT = 3 (docs, ops, scripts); governance/skill exact reads additionally required
CROSS_WORKTREE_SEARCH_PERFORMED = YES; declared read-only canonical Native exact logging/core/SQL/PA files
PROJECT_ROOT_SEARCH_PERFORMED = NO
C_DRIVE_SEARCH_PERFORMED = NO
UNBOUNDED_RECURSIVE_SEARCH_PERFORMED = NO
LARGE_OUTPUT_COMMAND_USED = YES; initial full status and combined governance output exceeded budget
MITIGATION = subsequent exact-path bounded reads, tracked-only status and limited output; no unrelated files edited
SOURCE_OF_TRUTH_FILES_READ = AGENTS.md; WORKSPACE_INDEX.md; CURRENT_STATUS/ARCHITECTURE/GAME_DESIGN/TODO excerpts; PROJECT_ROADMAP and long-term direction; reuse/debug policy; source files linked by research report
CONTEXT_BUDGET_VIOLATION = YES (initial output); mitigated as above

CHECKPOINT_PARENT = 38152224e51ac99a2e5c0c62eacbd8d739337c25 (concurrent G8L-97 closure); shared dependency files match this HEAD. Isolated index contains only 14 task files and exact registry/status additions.

DEBUG_TOOL_CHECK = PASS sha256:54263386d9a3bfec
