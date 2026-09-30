# G95 pre-dispatch failed-closure V1

PC decision: `59da4927-bd70-406f-a4f9-5e6cbf3f5af5`, G8L-95.
Source base: canonical V2 `1dd1df6fe7c5a2c2adccd141d886e288defa367f`.
Original transaction tooling remains `4827769a1244580439ee8cba22adf0c3efe3766c`.
This bounded versioned extension closes only
`G95_GLASS_20260930T161414Z_39bb4b80`, original owner
`01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4`, lease
`078fda75-2148-4f2d-9305-2d495aecc322`, consumed fence14, READY/rev1.

## Authority and compatibility

Existing release data cannot describe terminal closure of a legacy, sealed,
pre-dispatch failed transaction. This extension adds a metadata-only action to
the existing canonical executor. It does not admit a release, resume old payload,
alter the original admission/tooling identity, change V2 release schema, or
replace the canonical tooling ref. The current PC decision authorizes this
one closure. Future payload tooling still requires exact-SHA PC ACK/cutover.

Original S16 receipt validation remains intact. New terminal readers verify the
G95 closure plus its pinned S16 predecessor as two consumed failed fences.
Successful product stays S15 plus accepted Login/Select amendments. No new
product version is synthesized. Subsequent V2 admission derives fence15 from
the verified fence14 terminal state; no operator-selected fence is accepted.

## Gates

Hardcoded Production pins bind journal, state, lease, pending, admission,
manifest, plan, original failure and pre-apply process snapshot bytes.
Only isolated temp-root tests can inject pins or read-only adapters.
Before metadata writes, prove all6059 preimages including six ABSENT paths,
retained Native/config/SQL, original Native/Dashboard/MariaDB identity,
OpenKore0, health, dead original executor, absent competitors, no Web
intent/attempt/dispatch/receipt or unknown transaction files.

Publication proof binds clean remote branch HEAD, raw executor fingerprint and
passing hash-bound TAP logs. Preserve original failed output verbatim; the
original output says `fetch failed` and does not identify a socket cause.

The existing executor lock protects the ordered CAS sequence:
intent → failed receipt → terminal receipt → journal → state → pending clear
→ release intent → lease release → lease-release receipt.
Each prefix is verified against original raw bytes and deterministic targets.
Only this closure can reconcile its exact durable prefix. Dead closure locks
use the existing canonical archive/reclaim protocol. No manual lock deletion.
An unknown prefix, payload evidence, identity drift or competitor fails closed.

## Operator contract

Both actions use `node ops/ro-stack/krm-release-executor.mjs` with:

* `--action g95-failed-closure-precheck` or `--action g95-close-failed`
* `--production-root C:/Users/Administrator/ghost-island-production/ro-stack`
* `--transaction G95_GLASS_20260930T161414Z_39bb4b80`
* `--owner 01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4`
* `--proof <absolute-publication-proof.json> --proof-sha256 <raw-SHA256>`
* Only close requires `--execute true`.

Proof schema `g95-closure-publication-v1`: exact `sha`, `ref`, `pc_decision`,
`executor_fingerprint`, `pass:true`, and `tests:[{path,sha256}]` for passing TAP.
Result must be FAILED_NOT_APPLIED / FAILED_CLOSED, product_mutated=false,
runtime_restarted=false, lease RELEASED, pending null, drift CLOSED.
No payload/SQL/process/rollback adapter is present in this action.

## Validation and next boundary

Run targeted closure tests, S16 historical regression, complete G95/V2/KRM,
manifest/builder and debug evidence checks. Test ordinary rejection paths,
every durable interruption, foreign locks, receipt tampering, sealed history,
and consumed-fence continuity. Do not describe isolated tests as live proof.

After verified closure, narrowly repair the shared G95/V2 health GET transport,
retain timeout and HTTP/JSON semantics, test real keep-alive expiry across a
synchronous block, rerun full regression, publish exact SHA, then STOP for PC.
No new payload admission/apply or original transaction resume in this work.

## Verified closure and transport revision

Closure executed from published `bc52aa2df620cb34b32900a7afb2d722b3ec3de8`.
Fresh verification at 2026-09-30T18:10:00.611Z: FAILED_CLOSED/rev2,
fence14, FAILED_NOT_APPLIED, lease RELEASED, pending null, drift CLOSED.
Failed receipt SHA256:
`0604e4b2172381338788cdc0acc6566ea184a1eee8436c8d1d8a869f031737c0`.
Terminal SHA256:
`a41b7b0f1efd5b6f856d59acc104fec02cb1005661b0c0b7827349a43175ddf5`.
All6059 Web preimages and17 retained records passed; original Native,
Dashboard and MariaDB identities remained unchanged, OpenKore0.
Production changes were limited to canonical closure metadata.

Transport revision V1 reuses the G95/V2 shared health path. Each of the two
localhost GET requests explicitly sets `Connection: close`. Both retain
AbortSignal.timeout(10000), HTTP success and JSON `ok === true` checks.
No Dashboard keepAliveTimeout change, global fetch replacement, request retry,
payload retry, new command or environment override is introduced.

`test-krm-g95-health-transport.mjs` runs a real HTTP server in a worker thread,
closes idle sockets after100ms, and blocks the caller synchronously for400ms.
Its legacy control must fail on the stale socket; actual fixed probes must
pass before/after the block. HTTP503, invalid JSON, ok:false and the original
10s timeout remain negative tests. No Production endpoint is used by fixtures.

Compatibility: original transaction and receipts retain their original schema
and SHA. Existing V2 executor/release-data schema remains unchanged; exact new
executor SHA and fingerprint identify this bounded implementation revision.
Future admission must bind the new fingerprint only after PC exact-SHA ACK
and canonical cutover. This source branch does not promote the canonical ref
or admit any payload. PC acceptance and subsequent certification stay pending.
