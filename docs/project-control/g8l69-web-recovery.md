# G8L-69 same-transaction Dashboard caller Job recovery

Authority: Project Control caller-Job ownership contract approval, 2026-09-29.
Owner remains F / M1 KRM Service Release. No new workline or transaction.

## Immutable release

- Transaction: CI824_KRM_SERVICE_SUCCESSOR_20260928_06.
- Bundle SHA-256: 5BDE314B1BA3BE7FDB901A263C1F93F251646BA62452D4215254E7AE26594BCD.
- Initial READY revision 8; lease 90a7785d-c967-40e0-963e-249b3ec2a6b9; fence 5.
- Web da0fa6ae8e7d7eeb467c8b17bdc97c006c8bbf0d.
- Native 6daacfedd3f3291ed3024d0d303d682ba2808551.
- Assets 2ce7a69f6b2c5b99886656683431b8faeb8b8963.
- Tooling amendment descends from c918478b95121afe3ab182c6fd9774b4a47d8ff9 on canonical refs/heads/codex/refine-fixture-tooling-v1.
- Native build receipt remains the G8L-68 full clean build, exact SHA-256 28AF92E9891A6F50459AEF3337C968B400D92FF63797AD430BB0FF62CB947AEC. All builder inputs and product payloads unchanged.

## Ownership evidence

The exact dashboard-service.ps1 bytes remain sealed and unchanged. The existing CIM launcher starts that service under an observed controlled caller Job. A live exact Job handle is used to query the actual Node PID before/after child activity. KILL_ON_JOB_CLOSE closes that caller; the same Node PID, start time, executable, account and parent chain must survive with health.

Dashboard ownership states: NO_JOB and SELF_OWNED_JOB accepted only with exact caller exclusion and caller-end survival; CALLER_JOB_MEMBER and UNKNOWN rejected. IsProcessInJob(process,NULL) alone cannot authorize Dashboard. Native v1 ownership semantics and helper bytes remain unchanged.

The isolated harness executes the exact service script against real Node, with only health/listener transport redirected to an isolated port and a harmless Dashboard fixture. It checks command, cwd, environment, logs, libuv child activity, caller destruction, restart, duplicate start and identity-bound failure cleanup. Harmless Native ordinary-start proof remains separate. Neither is player or Production acceptance.

## Original executor bytes

The original c918 checkout contained mixed checkout line endings. All eighteen original executor files were recovered from retained authoritative c918 checkouts and matched the immutable sealed hashes exactly, with clean per-file Git/blob provenance. No newline permutation was generated. The retained source receipt is `C:/Users/Administrator/.codex/artifacts/ci824-g8l69-web-recovery/sealed-executor-source/provenance.json`, SHA-256 `74C1A89D8E1C611042173D68A3AE0ADAEF2FDD1C57E0FC47BEE7E3161BAD25FF`.

Amended files require exact current Git blob bytes. Unchanged executor files retain exact old sealed bytes and identical Git source identity. Fresh materialization must reproduce both sets; no generic normalization exception is introduced. Four build inputs additionally retain exact receipt bytes under the existing strict build inspector.

## Governed recovery

`admit-web-recovery` is read-only. It verifies the sealed bundle and original executor bytes, bounded clean published tooling delta, unchanged strict Native build contract/receipt, original Web intent/failure/backup/preimages, all seven COMPLETE stages, rollback, lease/fence, current health and no competing executor. New test/admission artifacts preserve every previous failure.

`recover-web` requires that exact admission and rechecks current readiness. A durable max-attempts=1 record is written under web-recovery/attempt-1 before calling the existing manifest deploy tool. Only Web executes; all SQL/config/Native/assets receipts remain untouched. The new Web payload intent, backups, ownership and completion receipts are in that attempt directory. Original payload/web and failure history remain immutable.

After interruption, an existing attempt without authoritative child completion rejects replay. A verified durable child completion can be reconciled into stages/web.json without mutation replay. Duplicate recovery after Web completion verifies and returns the already applied state. Finalization retains the original sealed release and links the recovery attempt and admitted tooling in the Web stage proof.

## Remaining gate

Publish/fresh-fetch and formal read-only admission must pass before the single Production Web attempt. Following recovery: exact ownership/health/payload proof, fixed TEST_PLAYER Refine setup, real Browser Refine/readbacks, safe cleanup, Combat, shared Hub/chat/same-map and desktop/mobile UI acceptance. Merchant/Kafra historical PASS are preserved unless direct regression evidence appears. Finalize only after all remaining acceptance passes. No second Native runtime recovery is authorized.

Evidence root: C:/Users/Administrator/.codex/artifacts/ci824-g8l69-web-recovery. Initial diagnostic failures and both caller-job proof runs are retained. This source checkpoint does not itself claim Production recovery or player acceptance PASS.
