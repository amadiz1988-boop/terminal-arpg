# CI824 G8L32 operational runtime recovery

Scope: `CI824_KRM_SERVICE_SUCCESSOR_20260928_03`, APPLIED revision 10, original bundle SHA-256
`2B03125875C707BEED69B7D42658D226EA34A245FEC356CCBF023BA6D46DB1CE`.
The eight deployment stages and their receipts remain immutable. This amendment only starts the
already deployed login, char, and map binaries once through the sealed Production `ro-stack.ps1 restart` recipe.
The parent F workline owns the Production invocation and live acceptance.

Tooling admission requires a clean original checkout at `03a454471644558ae9cb1cc6d46ec793ca158e5d`
whose 16 actual checkout files match the bundle's sealed tooling hashes. The recovery checkout must
be clean at the published lightweight Git tag `refs/tags/ci824-g8l32-operational-recovery-v1` on
the canonical GitHub origin, descend from the sealed tooling commit, and differ only in the explicit
recovery tooling, test, and contract file allowlist. This admission applies only to the exact
transaction bundle path and hash. The original bundle is neither edited nor resealed.

Before reservation, the executor checks the same active lease and fence, APPLIED revision 10, all
eight stage references, sealed Production payload/config/native bytes, zero Native processes and
listeners, no active launcher or lifecycle lock, OpenKore zero, Dashboard `/api/probe` true, and
MariaDB `SELECT 1`. It copies stale `state.json` bytes into the transaction evidence directory,
then writes a durable `operational-recovery/attempt.json` with the allocated runtime generation ID.
That reservation permits one sequence.
The Native gate atomically publishes a single `launch-claim.json`, bound to the executor PID and
token, before returning eligibility. Any interrupted or failed sequence keeps the attempt and
blocks another launch. The Production launcher owns stale tracked-state cleanup, lifecycle lock,
start order, environment, and readiness. The adapter monitors process counts, order, paths, and
port ownership during that launcher call. A partial start records available logs, exit code, and
runtime snapshot in `operational-recovery/failure.json`. The failure contains a partial, unverified
generation record carrying the same reserved ID.

After launch, a bounded observation waits for the existing ProcDump sidecar without relaunching.
The executor requires exactly one process and listener for each Native service, sealed executable
hashes, accepted config identity, stable Dashboard and database PIDs, OpenKore zero, and
`/api/health` true. It publishes `generation.json` and `result.json` with a new runtime generation
ID and exact service PID, start time, executable path/hash, and config identity. Resume and finalize
verify the current generation; the Native deployment receipt's earlier PIDs remain historical
deployment evidence.

After the parent publishes the reviewed tag and selects this exact clean checkout, the one permitted
Production command is:

```powershell
node ops/ro-stack/krm-release-executor.mjs --action recover-runtime --execute true --production-root C:/Users/Administrator/ghost-island-production/ro-stack --transaction CI824_KRM_SERVICE_SUCCESSOR_20260928_03 --owner 'F｜M1 KRM Service Release'
```

The command must be run from the reviewed checkout. A repeated call returns `ALREADY_RECOVERED`
only while that generation still matches current runtime; otherwise it stops without starting
another sequence. The parent continues only the acceptance made incomplete by the Native outage.
Isolated test PASS does not establish Production PASS.
