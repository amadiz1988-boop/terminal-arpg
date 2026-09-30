# Unified Observability & Incident Diagnosis V1

WORKLINE = G8L-31 / CI824_SERVER_RELIABILITY_OBSERVABILITY_V1
RESEARCH_DATE = 2026-10-01 Asia/Taipei
AUTHORITY = user research-then-implement dispatch; PC resume comment 0bd13b52-e1d8-4f68-bafe-80bbd9dfd229
SOURCE_BASELINE = 1485db137fe5a23d517cae4f8322548098a0b4e3; shared checkout has unrelated changes
NATIVE_SOURCE_BASELINE = d29ee97cc4dac714c843ec0f9a77dec27851fd8d
SCOPE = source/local/read-only prototype; external installation and Production mutation require PC
EVOLUTION_MODEL = VERSIONED / CONTROLLED
SELF_MODIFYING_PLATFORM = FORBIDDEN

## Existing capabilities

Source presence, historical acceptance and current observation are separate. The inventory below was read from source and related Linear descriptions, including contradictory historical headers. Linear status alone does not prove runtime acceptance.

| WHAT_EXISTS / SOURCE | OWNER | RUNTIME_STATUS / EVIDENCE | LIMITATION / MISSING | REUSABLE / DUPLICATED |
| --- | --- | --- | --- | --- |
| `ops/ro-stack/runtime-guard.ps1`, `runtime-guard.lib.ps1` | Runtime governance | Source present; no start/enforce invoked | Singleton safety is not functional progress | KEEP_CURRENT; no second guard |
| `runtime-sentinel.ps1`, `.lib.ps1` | Runtime governance | `GhostIslandRO-RuntimeSentinel` task observed Running | Default Enforce can kill; tick also writes evidence; never invoke as a read-only collector | KEEP_CURRENT; consume records |
| `runtime-incident.lib.ps1`, `show-runtime-incident.ps1` | Runtime evidence | Exit handles, PID/start/path identity, poll fallback, safe tails, impact, dump refs, retention in source | Poll time is not exit time; retention/ACL helpers mutate storage | Reuse bounded tail/port primitives; no second supervisor |
| `runtime-procdump-sidecar.lib.ps1`; canonical map sidecar contract | Runtime governance | ProcDump64 PID 48028 observed at installed 12.01 path; map PID 24776 observed | Process presence alone does not prove attachment or natural crash capture; login/char coverage unproven | KEEP_CURRENT; old Phase2A proposal to reject constant ProcDump is superseded by accepted map contract |
| WER LocalDumps | Host | Exact per-map registry query returned no values | Global/per-other-process configuration UNKNOWN; no registry writes | NEEDS_DECISION |
| `runtime-impact-snapshot.mjs` | Runtime evidence | Bounded SQL aggregates online players and PA modes, stale PA => unavailable | No per-command terminal receipt, no backup proof | Reuse aggregate; no full DB dump |
| Dashboard `/health`, native identity, port checks | A / Runtime | Ports 6901/6122/5122/3307/8788 observed; Native 1/1/1, DB 1; 8788 owner 42040 | Port ownership is liveness only; HTTP and DB queries need separate observations | KEEP_CURRENT |
| OpenKore count check | Runtime governance | Exact openkore.exe process-name query found none | Perl-hosted instances require canonical broader detector; complete runtime count not established by this query | KEEP_CURRENT detector; never launch OpenKore |
| `persistent_agent.cpp`, `persistent_life_event` | Native / PA | Source GOAL_BLOCKED event and command IDs verified; source lines include explicit traceId=none | Source logging does not prove deployed coverage; do not fabricate trace IDs | KEEP_CURRENT |
| `scripts/lib/player-scenario/farm/observer.mjs`, authority/events | G8L-93 | Existing log byte window, rotation detection, samples and Web cursor | Source candidate/fixture bindings; live coverage requires admission | KEEP_CURRENT |
| player action trace / command receipts / scenario correlation | G8L-87 | Debug registry + `player-scenario-runner.mjs`; source and Linear acceptance history | GAP-TRACE-EVENT-LEDGER persists; HTTP202 only acceptance | KEEP_CURRENT |
| `ops/ro-stack/production-deployment-state.mjs`; KRM journals, lease/fence, runtime-generation receipts | F / G8L-96 | Published tooling identity in G8L-96; journal receipts remain sole authority | Shared checkout does not contain complete current KRM tooling; no cross-worktree source search | Read exported evidence; never acquire lease |
| `scripts/lib/unified-test/{evidence,contracts,replay}.mjs` | G8L-97 | Existing bounded redaction, hashes, artifact writer, replay demotion, source closure | Concurrent uncommitted updates; replay is historical L3, not live acceptance | Reuse stable exported hashing/schema/redaction functions |
| `web-experience/{production-telemetry,telemetry-aggregator,experience-health}.mjs` | Web | Source contains RUM sampling, latency and health; Browser adapter captures errors/network/screenshots | Runtime canary coverage not measured here; Browser evidence remains optional and explicit | KEEP_CURRENT |
| `ops/server-reliability/` | G8L-31/33 | Existing Phase2A templates for Prometheus/Grafana/Alloy/Loki/WinSW/backup | README explicitly says uninstalled; environment gate protects mutating scripts | KEEP_CURRENT templates; no rewrite |
| `config/backup/backup-daily.ps1` / `backup-policy.md` | G8L-31 | Existing dump+restic template; exact mariadb-dump path exists; mariadb-backup path absent; backup.prom absent | Last successful DB/file backup, hash, off-host destination, restore tested = UNKNOWN | Reuse policy; add receipt visibility; do not execute |
| Debug Tool Registry / checker | G8L-87 | Canonical policy and checker read | New diagnostic must register with bounded test | Extend existing registry |

These are one-time observations, not continuing monitoring. No historical PID is treated as current after collection. Resource and backup performance = NOT_MEASURED.

## Related workline inventory

| Issue | Evidence used / retained contract |
| --- | --- |
| G8L-31 | Latest PC RESUME overrides older HOLD header for research/source only; existing package retained |
| G8L-32 | Same-transaction operational recovery creates new runtime-generation receipt; original PID receipt remains historical |
| G8L-33 | Phase2A exact config/listener reconciliation: 6901/6122/5122/3307/8788; templates are not installations |
| G8L-58 | Historical simultaneous exits and Codex Job hypothesis; do not relabel strong inference as proven cause |
| G8L-61 | Isolated CIM caller-job independence evidence; temporary launch bridge, not permanent supervisor |
| G8L-62 | Ordinary-start ownership integration; count/JSON harness failure history retained |
| G8L-69 | Node/libuv own Job differs from caller Job; any-Job bit alone cannot diagnose ownership |
| G8L-73 | Bounded readiness wait and new reconciliation receipt; failed original receipt stays immutable |
| G8L-74 | GOAL_BLOCKED, idle-death recovery and write coalescing source; live coverage explicitly pending in issue |
| G8L-87 | Registered diagnosis and hash-bound final checker; tool absence becomes a recorded gap |
| G8L-93 | Auto Farm observer/state graph and dedicated fixture admission; no reuse of live test identity here |
| G8L-96 | Fixed executor SHA 1dd1df6fe7c5a2c2adccd141d886e288defa367f; authority f89e11890139b1aaeb4805fd11f707be6d6534e4; certification pending; separate successful product from transaction |
| G8L-97 | Source baseline 1485db13; evidence contracts and offline replay; source/Browser/live layers separate |

Issue URLs: `https://linear.app/g8land/issue/G8L-<number>`. This report does not grant their ownership or change their status.

## rAthena findings and community verification

RATHENA_FINDINGS = KEEP_CURRENT. Canonical `src/common/showmsg.cpp` contains console_msg_log bits for warning, error/SQL and debug; `src/common/sql.cpp` provides Sql_ShowDebug_; `src/common/core.cpp` routes crash signals; PA records GOAL_BLOCKED and explicit command identities. Read existing output before enabling any extra logging. SQL text and dumps can contain confidential data and remain local.

Primary sources: [core](https://github.com/rathena/rathena/blob/master/src/common/core.cpp), [official GDB guide](https://github.com/rathena/rathena/wiki/GDB), [issue 2359](https://github.com/rathena/rathena/issues/2359). Official PR search fetch failed; no specific merged PR fix is claimed. Packet/session diagnosis requires packet version, handler, connection identity and bounded error evidence. A listening process cannot establish session progress. Script errors require script/NPC location and source revision; memory leaks require repeated samples and dump analysis, not a single memory measurement.

RATHENA_COMMUNITY_FINDINGS = BORROW_PATTERN. [2017 crash support thread](https://rathena.org/board/topic/112426-crash-in-map-server/) asks for debugger/core evidence; verified against current core signal path and official GDB guide. Apply the evidence requirement on Windows using the already accepted ProcDump contract and matching symbols. Linux `screen`/GDB launch instructions are NOT_APPLICABLE to Production Windows ownership. No forum code copied, no historical fix applied. Public Discord evidence = unavailable. Forum advice is not source authority.

HERCULES_FINDINGS = BORROW_PATTERN. [showmsg.c](https://raw.githubusercontent.com/HerculesWS/Hercules/stable/src/common/showmsg.c) separates server-specific debug output and severity; [core.c](https://raw.githubusercontent.com/HerculesWS/Hercules/stable/src/common/core.c) covers lifecycle/signals. Reuse the process/source/severity dimensions, not a server fork or HPM runtime. No evidence in these files establishes a complete metrics/backup platform. GNU GPL source stays reference-only.

OPENKORE_FINDINGS = BORROW_PATTERN. [Log.pm](https://raw.githubusercontent.com/OpenKore/openkore/master/src/Log.pm), [collect logs](https://github.com/OpenKore/openkore/wiki/How-to-collect-logs%3F/636ef648f75b7de0c81b445bfe25624e8d80729c), [packet debug](https://openkore.com/wiki/debugPacket_sent), and project timeout Atlas inform bounded log domains, connection/map/AI state, last progress, cooldown and plugin observations. Network reconnect is observed history, never permission to restart PA. Log rotation remains collector/storage responsibility. No Perl runtime or packet capture installed. GPL license detection from GitHub is NOASSERTION, so no code incorporation authorized.

## Observability stack comparison

All listed OSS repositories returned `archived=false` from GitHub API on research date. Latest pushes were September 2026 except WinSW July 2026 and OpenKore August 2026. This is activity evidence, not an SLA or security certification. No release versions are newly pinned. Fresh release/hash/security review is required before adoption. Resource costs below describe drivers; MB/CPU/IOPS on this host = NOT_MEASURED.

| NAME / LICENSE | WINDOWS_SUPPORT / WHAT_GAP | RESOURCE_COST / OPERATIONAL_COMPLEXITY | CAN_EXISTING_STACK_DO_IT / DECISION |
| --- | --- | --- | --- |
| [Prometheus](https://prometheus.io/docs/introduction/first_steps/) / Apache-2.0 | Windows exe; time-series scrape and rules, Node/C++ exporters, MariaDB exporter integration | Series cardinality, scrape interval, retention drive disk/RAM; medium | Current snapshots have no TSDB; NEEDS_DECISION installation |
| [Grafana](https://github.com/grafana/grafana) / AGPL-3.0 | Windows distribution; self-host metrics/log views | Web service, users, provisioning/upgrades; medium | Admin summary cannot replace explorer; NEEDS_DECISION |
| [windows_exporter](https://github.com/prometheus-community/windows_exporter) / MIT | Native Windows host/process/service metrics | Enable only required collectors; per-process cardinality; low-medium | Existing point snapshots only; NEEDS_DECISION |
| [OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/) / Apache-2.0 collector | Node/C++ instrumentation and collector; signal model | Sampling, queues and exporters; medium | Current trace IDs reused; BORROW_PATTERN, SDK installation deferred |
| [Alloy](https://github.com/grafana/alloy) / Apache-2.0 | [Windows install](https://grafana.com/docs/alloy/latest/set-up/install/windows/); pipelines for logs/metrics | Queues, buffers, file offsets; medium | Existing tails lack central transport; NEEDS_DECISION |
| [Loki](https://grafana.com/docs/loki/latest/setup/install/) / AGPL-3.0 | Self-host log store; verify exact Windows artifact before install | Ingest, retention/index/object storage; higher | Existing logs are local; NEEDS_DECISION, avoid duplicated log database |
| [blackbox_exporter](https://github.com/prometheus/blackbox_exporter) / Apache-2.0 | External HTTP/TCP/DNS probe; validate chosen Windows release | Probe count/timeouts; low | Current checks reusable for one-shot; NEEDS_DECISION continuous probes |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma) / MIT | Self-host Node/container availability UI; deployment method must follow selected release support | One app/database; simpler uptime operation, no PA semantics | BORROW_PATTERN; REJECT simultaneous duplicate probe ownership |
| Current Dashboard / project source | Windows Node; authorized game-aware summary | Existing service; custom metrics-store cost avoided | KEEP_CURRENT summary/control only |

Prometheus/Grafana serves multidimensional trends and future multi-host scraping; Kuma serves straightforward availability. Neither determines command success, PA authority or backup restorability. Recommendation: retain current capture plane now; later admit windows_exporter + Prometheus + blackbox, then Grafana; add Alloy/Loki only after measured log volume/retention justifies it. Select one continuous probe/alert owner. Admin consumes summaries and links. No new component is needed for the source prototype.

License evidence: GitHub repository metadata for the linked projects and [WinSW](https://github.com/winsw/winsw), [restic](https://github.com/restic/restic), [Kopia](https://github.com/kopia/kopia), [MariaDB](https://github.com/MariaDB/server). GPL/AGPL components remain separately operated, unmodified candidates; distribution/modification obligations require exact LICENSE review at admission. This is a technical integration boundary, not legal clearance.

## Crash tooling and supervision

CRASH_TOOLING_COMPARISON = retain map-only ProcDump; WER candidate only. [ProcDump](https://learn.microsoft.com/en-us/sysinternals/downloads/procdump) supports exception/CPU/memory triggers and hung-window capture. Hung-window detection does not prove headless PA progress. ProcDump is Sysinternals-licensed, not OSS. Preserve accepted filter/count/PID contract. Dumps remain references, never copied to Git or automatically uploaded. [WER LocalDumps](https://learn.microsoft.com/en-us/windows/win32/wer/collecting-user-mode-dumps) is Windows-native crash capture requiring registry configuration; current per-map query alone cannot establish global WER readiness.

PROCESS_SUPERVISION_COMPARISON = WinSW/SCM candidate; existing launcher retained. [WinSW configuration](https://github.com/winsw/winsw/blob/v3/docs/xml-config-file.md?plain=1) documents failure actions; exact version semantics must be pinned at adoption. SCM owns service failure actions; Task Scheduler owns scheduled launches, not application-level progress. Neither replaces singleton fencing. Capture completion or explicit capture failure receipt must precede any admitted recovery. No restart loop, no simultaneous recovery actors, verify old PID/start identity is gone. KRM product tuple and runtime-generation receipts stay distinct. Installation/rollback cost: service account, cwd/env/log ACLs, stop semantics, approved ownership migration and rollback to existing launcher; PC decision required.

## Backup and restore comparison

| NAME / LICENSE | Full / incremental / verification | Windows and integration | DECISION |
| --- | --- | --- | --- |
| [mariadb-dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump) / MariaDB GPL-2.0 | Logical full dump; routines/events/options required; single-transaction consistency is engine/DDL dependent | Installed exact client path; dump cost NOT_MEASURED | KEEP_CURRENT candidate; no backup run |
| [mariadb-backup](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/mariadb-backup-overview) / MariaDB GPL-2.0 | Physical full/incremental, prepare then restore; compatible server/tool required | Official Windows support and MSI backup component; local exact exe absent | NEEDS_DECISION installation, not rejected as unsupported |
| [restic](https://github.com/restic/restic) / BSD-2-Clause | Deduplicated encrypted snapshots, retention/off-host; [check/read-data](https://restic.readthedocs.io/en/stable/045_working_with_repos.html) verifies stored content | Windows file backup; consume DB-consistent dump/backup output | NEEDS_DECISION; preferred existing design |
| [Kopia](https://github.com/kopia/kopia) / Apache-2.0 | Encrypted incremental snapshots/policy; [verify files](https://kopia.io/docs/advanced/consistency/) can read/decrypt contents | Windows CLI/GUI; DB consistency still external | BORROW_PATTERN; avoid second repository engine |
| Windows file copy/VSS | File snapshot/copy only; does not establish MariaDB restore/PITR | Locked/live DB files require DB-supported consistency method | REJECT raw live datadir copy as proven backup |

BACKUP_VISIBILITY = UNKNOWN for last DB/file success, size, SHA256, destination, retention, age and restore tested. Missing proposed backup.prom proves only missing telemetry at that exact path. No broad backup-directory search or claim that all backups are absent.

RESTORE_COMPARISON = hash verification < repository read-data verification < isolated DB restore/start/integrity/known-query verification. These are distinct receipts. Bind restore proof to snapshot hash, engine/version, schema and result. A file existing or a success timestamp does not establish restore readiness. Future isolated restore uses an explicitly admitted environment; this work starts no DB/game runtime.

[MariaDB implicit commits](https://mariadb.com/docs/server/reference/sql-statements/transactions/sql-statements-that-cause-an-implicit-commit) prevent treating ordinary DDL as transaction rollback. Before DDL: verified backup, schema identity, migration receipt and forward-fix/restore plan. [PITR](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/point-in-time-recovery-pitr-mariadb-backup) requires a compatible base backup and complete binlog position/time chain. Current binlog coverage = UNKNOWN. Transaction rollback undoes eligible uncommitted DML; database restore replaces state from backup and needs separate destructive-operation approval.

Backup scope must include DB, configs through encrypted secret handling, KRM receipts, private-asset manifests, Web SHA, Native binary/symbol identity and critical local state. Local C: repository does not prove off-host resilience. Retention must retain last verified recovery point; old template prune-before-full-data-verification is a review item, not executable approval. RPO/RTO, destination, encryption key custody, recovery identity and retention budget require PC decision.

## Gap analysis and architecture

ADOPT = existing project hash/redaction/schema utilities, incident port/tail functions and evidence envelopes (source only).
BORROW_PATTERN = OTel event/observed timestamps; Prometheus separated collectors; bounded OpenKore diagnostics; restic/Kopia verify receipts.
KEEP_CURRENT = Sentinel, ProcDump map sidecar, PA/Native authority, Dashboard lifecycle, KRM and G8L-97.
REJECT = custom TSDB/supervisor/backup engine, OpenKore runtime, raw DB copy success, HTTP200-as-gameplay-health, invented correlation, automatic restart.
NEEDS_DECISION = any external install, continuous scheduler, Production hook, external notification, credentials expansion, restore, RPO/RTO and budget.

OBSERVABILITY_SCHEMA = versioned observation envelope; source, evidence class, observedAt, eventAt, clock domain, sequence, clock offset and nullable IDs. Six domains HOST/PROCESS/GAME_SERVER/PA/WEB/DEPLOYMENT plus DB and backup facets.
HEALTH_MODEL = HEALTHY / DEGRADED / STALLED / UNHEALTHY / RECOVERING / UNKNOWN, with independent liveness/readiness/progress. No expected work means no automatic stalled classification. Stale/missing/invalid data yields UNKNOWN, not zero. Alive plus known overdue expected progress yields STALLED.
CORRELATION_MODEL = incidentId generated for bundle only; sessionId/charId/commandId/traceId/transactionId/deployId/process identity retained only from evidence. PID is scoped by start time/path or generation. Missing identifiers remain null/GAP. Temporal proximity is not causality.
TIME_MODEL = UTC evidence, Taipei display; event timestamp and observation timestamp separate following [OTel log model](https://opentelemetry.io/docs/specs/otel/logs/data-model/). Unknown clock offsets remain null. Sequence orders only within its source. Arrival time cannot replace server event time. Uncertain cross-clock ordering prevents automatic first-cause claims.

Flow: existing collectors/explicit evidence exports → bounded read-only adapters → versioned envelope → health/transition classifier → hash-bound incident bundle → G8L-97 historical regression input. The prototype has no daemon, recovery writer, auth bypass or telemetry upload. Default is plan/dry-run. Capture is an explicit one-shot local action. Logs are bounded, secrets redacted, raw SQL/config/dumps excluded. Output files have SHA256, manifest hash returned separately; hashes detect corruption, not authenticity.

First-broken-transition prototype evaluates explicit identity-bound transition records. Receipt absence needs complete bounded query evidence and a passed deadline; missing files alone yield UNKNOWN. Multiple incomparable failures yield UNKNOWN plus narrow candidates. Deployment correlation never asserts deployment causation. Successful product and latest transaction remain separate fields.

Alert rules are declarative severities; group by source/identity/failure fingerprint, retain occurrence history, cooldown/escalation without sending notifications. Unknown health does not page as crash. Current prototype can classify/group; persistent routing/notification and automatic incident trigger hooks require later admission.

G8L-93 PA fields: last decision/progress/target/map/pending/receipt latency/GOAL_BLOCKED/recovery/supply/death/no-progress are optional observed facts; absent fields remain gaps. G8L-97 Browser errors, request failures, projection revision/age and screenshots are referenced evidence, never synthesized. G8L-96 exports before/after snapshot IDs linked to the original transaction receipt; prototype does not edit receipts.

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; observers cannot execute high-level intent or mutate world state.
PRODUCTION_MUTATION = NO
LEASE_ACQUIRED = NO
EXTERNAL_INSTALL = NO
RESTORE_TEST = NOT_RUN
