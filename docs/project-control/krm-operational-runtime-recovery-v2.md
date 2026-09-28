# G8L-58 / G8L-61 bounded operational runtime recovery

Scope: CI824_KRM_SERVICE_SUCCESSOR_20260928_05, APPLIED revision 10,
lease 90a7785d-c967-40e0-963e-249b3ec2a6b9 ACTIVE, fence 4.
Sealed bundle SHA-256:
1D9DDA90AE8412EF7436DE69C3A8014F7C2EE0223C46DE83D207E5389753BE98.
Sealed tooling baseline: 371576b80367c33c972bc947d659318ae4118dbe.

## Evidence and mechanism

Historical Job causality remains NOT_PROVEN. The old probes reproduced exit 0
on KILL_ON_JOB_CLOSE and found ordinary children in the caller Job. Direct
CREATE_BREAKAWAY_FROM_JOB left a child in an outer job with flags 0x2000.
Those failures remain in ci824-g8l58-runtime-recovery artifacts.

G8L-61 authorizes local CIM/WMI first, temporary Task Scheduler second.
LOCAL_CIM_WIN32_PROCESS_CREATE passed isolated proof. The helper supplies the
caller's Unicode environment, hidden/no-window startup, exact working directory,
and CREATE_BREAKAWAY_FROM_JOB at the WMI provider boundary. The initial probe
returned 21; startup flags 0x09000400 passed the corrected isolated probe.
Reference: https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-processstartup

The CIM worker proves it is outside all Jobs, records identity, and waits for a
unique adapter acknowledgement. The adapter independently verifies worker Job
membership and same account before acknowledging. The worker wraps the original
launcher with file-backed handles and records actual launcher identity. Both
launcher and normal descendants are outside all Jobs; a harmless descendant
survived launcher and worker exit. Exact quoting, Unicode environment, working
directory, stdout/stderr, exit code and duplicate-log rejection are tested.
No Task Scheduler task, registry change, service, or permanent supervisor is used.
This is a temporary bridge; permanent supervision remains G8L-31 Phase2B.

## Tooling changes and gates

Only the recover action uses CIM; other lifecycle launch paths stay unchanged.
The Production ro-stack.ps1 restart recipe, native command lines, ports and
config bytes stay sealed. Durable job-independence.json records caller, worker,
launcher, helper/launcher hashes, config identity, and service PID/start/path/
Job membership. The executor binds and hashes this evidence into generation.json,
and duplicate invocation verifies the recorded generation without replay.

Recovery eligibility checks exact Successor05 journal, lease/fence/pending/state,
all sealed payload/config bytes, 0/0/0 Native and empty Native ports, dependencies,
OpenKore 0, vacant lifecycle, competing executor/launcher absence, and canonical
map task Ready. Historical transactions must appear in sealed predecessor
history; unknown directories and any Successor06 are rejected.

The read-only recovery-preflight entry reuses bundle admission, stage receipt,
rollback, ownership, SQL ping and Dashboard probe checks. It acquires no lock,
creates no intent or receipt in Production, and exposes no mutation path.

## Source and continuation

A clean original checkout at
C:/Users/Administrator/.codex/worktrees/krm-successor05-sealed-tooling/terminal-arpg
must match all 16 sealed executor hashes. The recovery checkout must be clean,
descend from the sealed baseline, differ only in its exact allowlist, and match
published refs/tags/ci824-g8l58-operational-recovery-v2. Helper bytes are bound by
the clean Git checkpoint. No Production bundle is resealed.

Read-only entry from the recovery checkout:

    node ops/ro-stack/krm-release-executor.mjs --action recovery-preflight --production-root C:/Users/Administrator/ghost-island-production/ro-stack --transaction CI824_KRM_SERVICE_SUCCESSOR_20260928_05

NODE_PATH must point to C:/Users/Administrator/ghost-island-production/ro-stack/node_modules.
Tests use isolated fixtures only. Their recovery/finalize labels are synthetic,
never Production acceptance.

Current user model-routing override: STOP before ANY Production mutation.
Only the next GPT-6 Astra / High / 1x continuation may execute the single
recover-runtime sequence. That continuation must refresh read-only eligibility,
then use the existing governed executor; never invoke the adapter/helper against
Production directly. Native build, all deployment stages, original receipts and
sealed payload remain unchanged. After actual recovery, verify generation,
job-independence, health, projection freshness and runtime-sensitive G8L-52 gates.
G8L-52 seal/rollover/apply, fixture, Browser acceptance and finalize are outside
this preparation run. The complete measured handoff is stored outside Production
in ci824-g8l61-launcher-proof/CONTINUATION.md.
