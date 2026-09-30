# Incident trigger V1

STATUS = SOURCE_SIMULATION_READY
PRODUCTION_ACTIVATION = NOT_AUTHORIZED
IMPLEMENTATION = incident-trigger.mjs
RESEARCH_BASELINE = f94c9bcda24f5f4e003388cf076cedfabefad26e

## Evidence flow

Existing Sentinel / probe / Event Ledger / PA / KRM observations → admitted source mapping → trigger reducer → incident group → one-shot collector → manifest durable receipt → G8L-97 adapter. Runtime supervision, deployment, command authority and Event Ledger remain unchanged. No production scheduler, notification endpoint or alert webhook was added.

TRIGGER_ID is the immutable source event id, INCIDENT_ID is the group id. Each signal carries SEVERITY, DEDUP_KEY, COOLDOWN (ms), SOURCE, FIRST_SEEN, LAST_SEEN, STATUS. Input id must be unique in the bounded batch. Source supplies confirmed evidence, duration, resource and runtime generation; a Boolean in the fixture is caller testimony, not live verification. Production admission must bind these to collector hashes and an approved topology revision. Unavailable input is UNKNOWN, never a failure or healthy sample.

Lifecycle contract: OPEN → CAPTURING → CAPTURED/PARTIAL → RESOLVED. The pure simulation emits OPEN only; resolution requires three consecutive successful canonical observations over at least 60s and original generation/command identity reconciliation. A new generation opens a separate group. No command is resent.

DEDUP_KEY = hash(type, source, resource, generation, commandId). Related sources aggregate only with explicit dependencyGroup and matching generation, within a 5 minute inactivity interval. Without that mapping, separate incidents are preserved. ROOT_SIGNAL is the first observer-time signal; ties sort by id for deterministic display. CHILD_SIGNALS contains other distinct triggers, duplicate samples are counted. ROOT_CAUSE stays UNKNOWN. Never infer map crash caused DB failure from simultaneous timestamps. Inactivity expiry starts a new group; it does not resolve the old group.

Production persistence proposal: append trigger/evidence envelopes beneath the existing incident store using exclusive IDs and atomic write/flush/rename, persist source cursor and last eligible notification timestamp, replay after restart, verify hashes before dedup. Bound 5,000 samples per import; over limit fails closed. Resume from durable cursor and preserve capture failure receipts. This durability is a contract, NOT_IMPLEMENTED as a resident collector. No second scheduler or recovery service.

## Thresholds and escalation

Values below are proposed project policy, not measured SLOs. Polling target 15s; missing samples interrupt sustained-window proof. Clock discontinuity invalidates duration. durationMs must come from a verified source window in production; simulation validates threshold admission only.

| Trigger | Admission | Severity | Window | Cooldown | Escalation |
| --- | --- | --- | --- | --- | --- |
| PROCESS_EXIT | Previously observed canonical PID + start identity now exited | CRITICAL | immediate | 10m | owner after capture |
| PROCESS_HANG | Alive, independently confirmed progress probe | ERROR | 120s | 10m | CRITICAL at 10m |
| PORT_DOWN | Expected canonical listener absent | ERROR | 30s | 5m | CRITICAL at 5m |
| HTTP_HEALTH_FAIL | canonical health timeout/non-success | ERROR | 60s | 5m | CRITICAL at 5m |
| HTTP_LATENCY_HIGH | sustained >1000ms | WARNING | 60s | 5m | ERROR at 5m |
| PA_NO_PROGRESS | expected work true, stable progress revision + PA trace window | ERROR | 120s | 10m | manual at 10m |
| COMMAND_TIMEOUT | original command unresolved past contract deadline, complete query window | ERROR | deadline | 5m | reconcile; no resend |
| RECEIPT_MISSING | same exact identity, complete receipt query after deadline | ERROR | deadline | 5m | reconcile; no resend |
| WEB_PROJECTION_STALE | authority revision known, lag >30000ms | WARNING | 60s | 5m | ERROR at 5m |
| DB_UNHEALTHY | bounded canonical read probe fails | CRITICAL | 60s | 10m | owner, preserve errors |
| DISK_LOW | free <10% | WARNING | 5m | 30m | CRITICAL below 5% |
| MEMORY_HIGH | used >90% | WARNING | 5m | 30m | ERROR >95% for 5m |
| DEPLOYMENT_HEALTH_FAIL | KRM-bound post-snapshot degraded | ERROR | 60s | 10m | deployment owner |
| CRASH_DUMP_CREATED | closed/stable dump file with producer reference | INFO | immediate | 5m | inherit crash group severity |

One HTTP spike remains a WARNING observation without incident notification. Backup age >26h gives WARNING, >48h ERROR under proposed daily RPO; missing scheduled backup coverage is ERROR. Repeated alerts update counts. Emit externally only on first eligible group, severity increase, cooldown expiry while active, and one recovery notice. Escalation, delivery retries and RESOLVED are specified but not executed by simulation. One notification owner, proposed Grafana Alerting; Prometheus records metrics, Sentinel records incidents. No duplicate paging rule.

## Bundle and collection window

INCIDENT_BUNDLE_SCHEMA = incident-bundle-v1. incident-bundle.schema.json validates incident-bundle-v1.json, the hash-bound index of 18 required payloads. Every item has NAME, SOURCE, TIMESTAMP (collection observation, not source event), HASH and COLLECT_STATUS, plus HISTORY. Outer manifest binds index and payload bytes; retain its digest independently. SHA256 integrity does not prove origin authenticity.

PRE_WINDOW = 300s; POST_WINDOW = 120s. Rationale: covers the 120s no-progress threshold plus preceding commands and bounded follow-up. Proposed 15s sampling yields 21 pre samples and 8 post samples. These are policy values, not performance measurements. One-shot capture starts immediately and never waits two minutes. An admitted future existing observer schedules a later immutable supplement with parent incident/hash; never overwrite initial evidence. Failed/incomplete supplements remain PARTIAL.

- Native/Dashboard logs: bounded extracts (max 256KiB/200 lines), source window hash, offsets, truncation. No parseable source timestamps or insufficient retention => HISTORY_UNAVAILABLE/PARTIAL.
- Processes/ports/host: present snapshot; preceding samples require admitted ring retention. Current one-shot = HISTORY_UNAVAILABLE.
- PA state and capped command/ledger reads: timestamps stay raw if DB timezone isn't proven. Incomplete windows never prove receipt absence.
- KRM/deployment: immutable exported receipts, active/failed/latest and last confirmed good separately.
- Dump: reference/hash/size/stability only; no dump binary in JSON/Git. Browser evidence is optional and must come from actual browser observation.
- Missing items retain NOT_COLLECTED and hashed placeholders; these hashes prove only that recorded absence was preserved.

UTC authoritative storage; Asia/Taipei display. Timeline contains event_time (UTC normalized source instant), observed_time (UTC observer), source_time (raw), sequence and clock_domain. Browser arrival has null server event_time. No cross-clock causal ordering without verified offset/uncertainty. Display ordering is independent of first-broken diagnosis.

## G8L-97

OBSERVABILITY_INCIDENT_ADAPTER verifies externally supplied manifest digest, required index and payload hashes before normalization. Missing evidence yields UNKNOWN; invalid/corrupt evidence blocks replay.
INCIDENT_REPLAY_ADAPTER delegates to existing replayCaptured. Existing executeSpec creates the spec-bound replay envelope, reports and verified receipts. Original data is demoted to historical L3; no API/browser/game actions are sent. Tests separately reproduce FAIL under a contradictory healthy expectation and PASS the expected failure signature regression. Toolchain PASS has no Production acceptance authority.

Run source tests: node --test ops/server-reliability/test-incident-bundle.mjs ops/server-reliability/test-incident-adoption.mjs.
Adapter CLI defaults to NOT_RUN. Explicit offline run:
node ops/server-reliability/incident-replay-adapter.mjs --bundle <local-bundle> --manifest-hash <external-sha256> --expect "PA_COMMAND_SENT -> RECEIPT_MISSING" --name g8l31-replay-proof

## G8L-96 snapshot reference

Contract version observability-deployment-snapshot-v1:
OBSERVABILITY_SNAPSHOT_ID, PHASE (PRE_DEPLOY/POST_DEPLOY), OBSERVED_TIME_UTC,
MANIFEST_SHA256, INCIDENT_BUNDLE_URI, SOURCE_COLLECTOR_SHA, DEPLOY_ID,
TRANSACTION_ID, RUNTIME_GENERATION, PRODUCT_WEB_SHA, NATIVE_SHA,
LAST_SUCCESSFUL_PRODUCT_RECEIPT_REF, LATEST_TRANSACTION_RECEIPT_REF, COLLECT_STATUS.

Snapshot failure cannot be omitted or become PASS. PRE snapshot age <=60s at admitted deployment start; POST at health-gate completion with a 120s supplement. Missing IDs remain UNKNOWN and cannot establish release binding. Error rate/restart/projection lag comparisons require equal probe definitions and complete windows. Correlation alone is not cause. Deployment owner records a new receipt reference; observability never edits KRM receipts, leases or G95 transaction. No G96 runtime integration activated.
