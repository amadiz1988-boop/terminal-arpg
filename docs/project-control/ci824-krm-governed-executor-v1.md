# KRM governed release executor V1

WORKLINE_ID = CI824_KRM_GOVERNED_RELEASE_EXECUTOR_V1
PARENT = F｜M1 KRM Service Release
TOOLING_BASE = eb750ca075eac2ecc0a80a8b1cee89821a432c08

## Scope and identities

This extends the existing production deployment transaction, global lease,
deployment state, Native lifecycle adapter and manifest-driven Dashboard
deployer. It does not replace the product, SQL, private assets or service manager.

| Identity | Immutable commit |
| --- | --- |
| Web | edd0972f98dd4588b4e5cbd68171331624f94eff |
| Native product | 8382039d762786ede1cbfef4a46297c2042aaf60 |
| Private asset metadata | 389dc9f9c37d62f76eacfdbba83a8d3a9bff1fad |
| Native restart test contract only | 2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d |

The last entry changes only `tools/pa-restart-restore/Test-PaRestartRestore.ps1`.
Its parent is the accepted Native commit. The copied tooling test has exact blob
`3d7bfc8faa2afaf640891734a6727294594eed25` and SHA-256
`c161414a281c843458885c3b3dcc544a87806ba6dcbb8a8249c5a9374cf610ad`.
LF is explicit in `.gitattributes` to preserve these bytes on fresh checkout.
It verifies normal Stop clearing rules and supply cancellation surviving restart.

The builder retains the original 38/39 restart test failure and its logs. Only
that exact known stale assertion may be reconciled by the independent 41/41
contract. Other failures, missing tests or changed evidence block admission.
The build receipt separates `native_git_sha`, `build_tooling`, `test_contract`
and `original_regression`. Reuse of an earlier tooling build requires published
Git ancestry and unchanged exact build-input blobs and hashes.

## Entry and immutable admission

`krm-release-executor.mjs --action seal` runs the existing read-only KRM precheck,
then copies the admitted manifest, Native build receipt, SQL blobs and all
manifest payload bytes to an external bundle directory. The manifest remains
unchanged. The production baseline is copied byte-for-byte. The returned bundle
SHA-256 is the admission identity, and executable tooling input hashes are pinned.
Seal never changes Production, obtains a lease or starts services.

Required seal arguments: `--manifest`, `--native-root` (accepted fresh-build
checkout), `--build-receipt`, `--production-root`, `--owner`, `--output` (new
external directory). The existing Node/acorn tooling dependency remains required.

The existing `production-deployment-state.mjs` and `deploy-native-candidate.mjs`
accept `--action krm-apply`, `krm-upgrade`, `krm-resume`, `krm-finalize`. They route
to the same executor. Direct executor actions omit the `krm-` prefix. Mutating
CLI calls require `--execute true`, canonical `--production-root`, exact
`--owner "F｜M1 KRM Service Release"` and a stable `--transaction` identifier.
Initial apply additionally requires `--bundle` and `--bundle-sha256`.
Resume uses the durable transaction; it performs no Git fetch or source discovery.
There is no Production CLI injection or test bypass. Test executors require
programmatic adapters and verified OS-temporary roots.

## Durable execution

The shared lease remains `.local/ro-stack/production-deployment-lease/lease.json`.
Pending state is `.local/ro-stack/krm-successor.pending.json`. Per-transaction
history is `.local/ro-stack/krm-transactions/<transaction>/`.

1. Publish initialization identity before lease acquisition. Publish the populated
   lease directory atomically on Windows; record bundle identity and baseline.
   Interrupted immutable staging resumes under the same lease. Each published
   record is complete and flushed; partial writes remain non-authoritative evidence.
2. Verify live baseline hashes, SQL preconditions and single-runtime health.
   Copy and verify all four Native preimages and every manifest preimage. New
   paths carry an explicit removal action. Preserve the prior deployment receipt.
3. Open drift and execute `sql-0`, `sql-1`, `sql-2`, `native`, `assets`, `web`.
   The SQL order and bytes remain the accepted Native migrations. Each statement
   group has its own intent and completion receipt. Readback verifies complete
   columns, primary keys, engine and ALTER postconditions, not table presence alone.
4. Native uses the existing sole lifecycle adapter: prove old process identities,
   stop, prove zero Native processes, replace only four admitted files, then start
   once and verify new exact process identities, database and ProcDump attachment.
5. Assets and Web are disjoint partitions of the same immutable manifest.
   `deploy-dashboard-manifest.ps1 -Deploy -KrmPhase assets|web -KrmTransaction ...`
   uses the original atomic replacement, backup/restore, watchdog and sole
   `dashboard-service.ps1` lifecycle. Each phase has its own durable child receipt.
   Both payload phases verify that Native PIDs remain unchanged.
6. Resume verifies completed receipts and actual state, skipping every proven
   completed mutation. A child receipt can reconcile a crashed parent without
   invoking the child again. An intent without authoritative completion stops at
   `STOP_RECOVER`, preserving the lease, OPEN drift, preimages and failed attempts.

Completed-stage drift, changed bundle/tooling, foreign lease, incomplete schema,
partial replacement or missing evidence never implies success. A dead executor
lock can be reclaimed under the same transaction; the durable stage intents still
prohibit ambiguous replay. Live or uncertain executor ownership fails closed.

## Finalize and recovery

Apply ends at `APPLIED_AWAITING_ACCEPTANCE`, with lease retained and drift OPEN.
Finalize additionally takes `--acceptance` and `--acceptance-sha256`. Acceptance
is a `krm-acceptance-v1` JSON record with exact transaction ID, lease ID,
bundle SHA-256, release tuple and `functional`, `browser`, `user_visual` gates.
Each gate requires `pass:true` and a `{path,sha256}` evidence reference relative
to that acceptance file. Evidence itself carries `pass:true` and the release
tuple; functional and browser evidence also carry the transaction ID. Synthetic
fixtures cannot be represented as live acceptance. Historical user visual approval
may be reused only for the exact unchanged release identities.

After verifying all apply receipts, current files, rollback backups, runtime and
acceptance evidence, finalize seals the evidence and terminal receipt, commits
the exact release identities to existing deployment state, closes pending state,
and releases the same lease. All shared state writes occur before lease release.
Interrupted finalization resumes from its durable terminal receipt. Duplicate
finalize reads the same receipt and performs no deployment mutation. Historical
failed attempts and prior first-promotion metadata remain intact.

Rollback policy is the admitted previous Web/Native baseline: restore all Native
files and Web preimages, remove created paths, retain additive SQL schema and
transaction data. No destructive SQL rollback is generated. Payload exceptions
attempt the existing scoped file rollback while ownership is intact. Native or
SQL ambiguity stops for explicit recovery; a generic force/retry or second
rollback framework is not introduced by this task.

## Validation boundary

Tests use the nearest legal state: a sealed admitted fixture bundle and isolated
deployment state. They exercise real temporary-file writes, receipts, rollback,
and the canonical PowerShell payload entry. Native process lifecycle and SQL
transport are simulated; no second Native server or database is started.

Coverage includes clean apply; failure before mutation; interruption after every
SQL, Native, assets and Web stage; receipt/journal durability gaps; initialization
recovery; duplicate resume/finalize; finalization interruptions; lease ownership
and release; successor concurrency; drift closure; missing acceptance evidence;
rollback hashes; source/path tampering; and single-runtime rejection.

| Verification | Result |
| --- | --- |
| Executor transitions, durability and recovery | 47/47 PASS |
| Native/SQL adapter, including real four-file copy with parent engine | 44/44 PASS |
| Existing exact KRM admission and rollback contract | 46/46 PASS |
| PowerShell payload/rollback/path/ownership fixtures | 38/38 PASS |
| Real parent gate + canonical PowerShell integration | 3/3 PASS |
| Native build selection and test-contract unit tests | 20/20 PASS, including 20 inspector cases |
| Existing Native promotion regression | 48/48 PASS |
| Existing manifest deploy regression | 28/28 PASS |
| Existing Native runtime adapter regression | 12/12 PASS |
| Existing promotion governance regression | 31/31 PASS |
| Pinned restart test against accepted Native source | 41/41 PASS |

External current test evidence is retained under
`C:/Users/Administrator/.codex/artifacts/ci824-krm-executor-validation-20260928-01/`.
The Native test-contract integration evidence is under
`C:/Users/Administrator/.codex/artifacts/ci824-krm-test-contract-integration-20260928T032013Z/`.
These files and synthetic acceptance records are not Production acceptance.

The first fresh executor build (`ci824-krm-native-executor-build-20260928-01`)
compiled Release x64 with zero errors and passed the corrected restart contract
and all seven KRM programs, then correctly refused a PASS receipt because five
harness-generated `.inc` files remained untracked. The builder now records hashes
and removes only those five exact output paths in its fresh clone, in addition to
its existing known compiler outputs. Tracked or unknown files are never removed.
The failed attempt is retained unchanged; a new build is required for a receipt.

PRODUCTION_TOUCHED = NO
WEB_PRODUCT_SOURCE_CHANGED = NO
NATIVE_PRODUCT_SOURCE_CHANGED = NO
PRIVATE_ASSET_BYTES_CHANGED = NO
SQL_CONTENT_CHANGED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A

Parent continuation requires a clean published tooling checkpoint, fresh accepted
Native build receipt with the pinned test contract, fresh read-only admission,
and explicit Production authorization. This executor task does not deploy.
