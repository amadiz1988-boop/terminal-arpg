# G95 sealed bridge tooling adoption v1 — source candidate

This source extension grants no Production authority. It is disabled unless the
existing independently verified canonical authority explicitly contains an ACTIVE
`g95_tooling_adoption` contract. No local proposal, hash, CLI fallback, or test
adapter supplies live authority. Normal invocation retains its original checks.
No canonical authority file or reference is changed by this candidate.

The contract applies only to transaction
`G95_V2_GLASS_20261001T080312Z_e1f91d02`, owner
`01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4`, lease
`9993d00e-1805-4b84-809a-00bc77655ddc`, fence 17, APPLIED revision 2.
It permits only explicit post-reboot continuation health, acceptance, and finalize.
It does not permit apply, seal, rollback, lifecycle, or reconciliation.

## Independent identities

1. The release executor remains bound to the sealed release and the original
   release admission. The historical Dashboard proof uses the verified deploy
   receipt's `dashboard_pid_after` and its complete caller-job identity.
2. The sealed bridge producer is tooling `8f458a49c832350d01ae29ac3aeab26acec87381`
   under authority `f6025b7ccc6a881c8bb51746ae06247e671343a9`. Load that exact Git
   authority blob, verify its raw hash, preserved admissions/continuations and
   continuation digest, and reject any recursive adoption. Verify the original
   bridge and deploy receipt raw hashes and six original durable anchors.
3. The executing verifier must equal the new canonical authority's exact tooling
   SHA, clean checkout, advertised tooling ref, repository, and complete static
   executor closure fingerprint. Its identity is revalidated at write boundaries.

Only the historical provenance fields used to reconstruct the sealed bridge are
supplied by the validated producer. `assertRebootReceipt` still compares the
entire reconstructed bridge. Current native, Dashboard, database, ProcDump,
boot, PID/start time, executable bytes, account, ownership, endpoint, inventory,
SQL, configuration, asset and receipt guards remain active.

## Contract and serialization

The strict schema is `krm-g95-sealed-bridge-tooling-adoption-v1`. Its fields are
`status`, `tuple`, `deployment_root`, `open_drift`, `allowed_writes`,
`release_manifest_digest`, `bridge`, `deploy_receipt`, `anchors`, `producer`,
`verifier`, and `allowed_actions`. Unknown fields are rejected. `open_drift` is
exactly OPEN / KRM_WEB_ONLY_PENDING; this is an identity check, not a drift waiver.
The six anchor names are admission, manifest, journal, lease, pending and
production_state, each with `_sha256`. Producer fields are tooling_sha,
fingerprint, authority_sha, authority_file_sha256, continuation_sha256; verifier
fields are tooling_sha and fingerprint. Each file reference contains path/sha256.

`allowed_writes` is the exact durable-output list returned by `adoptionWrites()`:
acceptance archive, terminal intent, final receipt, journal, closed receipt,
lease-released receipt, production state, pending, and lease. These use the
existing executor lock and atomic partial-file/link/replace protocol; no new
lease or payload operation is introduced. Adoption rejects any existing executor
lock, including a dead owner's lock; it never automatically reclaims or archives
one. The boundary binds the immutable PID/token claim returned by its own lock
creation, never a subsequent read of another contender's file. Token-owned cleanup
remains unchanged. A hard crash leaving a lock requires separately authorized
recovery; this source candidate does not delete that lock to resume.

The exclusively created `terminal.intent.json` is also the single-use reservation.
It contains the whole recovery plan, so reservation cannot be consumed without a
recoverable intent. Under the same executor lock, recheck authority, lease/state
or exact terminal prefix, persisted artifacts, runtime, acceptance and competing
transactions before each durable write. Final synchronous comparisons precede
the synchronous mutation; no asynchronous gap is added between them.

An interrupted invocation may only resume the same intent, authority and adoption
digest. Every durable prefix is compared exactly. A different successor cannot
resume it. `lease-released.json` marks completed consumption; later replay is
rejected, including a retry after a crash following that last write. Such a crash
leaves the completed receipts as evidence; it does not require another finalize.

New receipts retain historical release identity and add `tooling_adoption` with
the actual verifier, current authority SHA, adoption digest, producer and original
bridge reference. No historical bridge or deploy proof is rewritten. Journal,
state and lease change only through the already planned terminal transitions.

## Offline validation and future adoption

The registered post-reboot regression fixture exercises real executor control
flow in a temporary root, including admission PID12412, deployed PID11380 and
bridged PID9140. It substitutes external I/O and canonical-ref observations; it
does not certify live runtime or grant canonical authority. Original production
evidence is only read to prepare disabled review data.

After source review, required validation must pass in an approved environment.
Project Control must independently authorize and publish the exact final tooling
and a new authority contract, preserving the old admission/continuation objects.
That later action must account for the active transaction and existing lease.
Only then may the original owner perform fresh health/acceptance/finalize through
the existing explicit continuation entry. No new payload, lease, Browser run or
bridge is inherent in this source change. Any fresh evidence required by guards
must still be supplied; the source candidate cannot waive it.
