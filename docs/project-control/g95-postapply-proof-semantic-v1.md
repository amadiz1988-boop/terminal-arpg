# G95 bounded semantic proof comparison V1

Source decision: Linear G8L-95 comment50f6d40e-c5cd-456e-80f1-2ac3fbc01f46,2026-09-30T23:58:34.796Z.
Exact base8de270298537ff56745703f0b5bd8d0bebbd63ec.
Branch refs/heads/codex/g95-postapply-proof-semantic-v1.
SOURCE/TESTS/PUBLISH ONLY. New exact SHA ACK plus explicit live continuation is required.
Current last observed Production remains ROLLBACK_RESTORED/rev3/fence15/ACTIVE lease, pending same transaction/driftOPEN. No live action in this source phase.

## Defect and evidence boundary

The original comparator uses JSON.stringify equality on the whole proof. SQL inspection emits a new evidence.measured_at each time. Original8de is reproduced in the isolated fixture with changing observation time and rejects POST_PRECHECK_CHANGED. krm-authority-adapter.mjs is unchanged.

Original live approved precheck bytes exist at artifacts/g95-live-recovery-20261001-01/precheck.json, SHA256 A02B02B803C647E83A13A3A6D6805C0EBC81B8E075DE37493F21C5501FDA0920.
Original8de did not persist its fresh close-side proof. Its complete live diff is NOT_CAPTURED and cannot be reconstructed by guessing. This source phase does not query Production to manufacture it. Isolated raw-proof examples prove the new implementation, not an exhaustive old live difference claim.

## Version and compatibility

Closure schema remains krm-g95-postapply-closure-v1 with a versioned, additive proof_comparison record using postapply-proof-comparison-v1. Existing8de receipts without this record remain verifiable by the historical reader; compatibility is tested against the exact old implementation. New close/resume requires the record and the original approved raw file/hash.

Original313c sealed identity/admission/plan/pins are unchanged. This source does not promote any canonical ref. The new recovery publication uses the new dedicated ref, exact PC-accepted SHA/fingerprint and pc_decision50f6d40e-c5cd-456e-80f1-2ac3fbc01f46. That constant documents this SOURCE decision only. A future live ACK must be preserved separately with full ID/body/time/scope/evidence hash and included in the publication raw hash. Previous publication/proof remain immutable.

A new tooling identity changes proof.tooling, so an8de proof cannot be silently adopted by the new comparator. After explicit PC authorization, create a new exact recovery publication and its precheck proof; retain old evidence separately. Do not rerun rollback. This is a version migration requiring PC approval, not an automatic retry or live instruction.

## Exact comparison contract

diffPostapplyProof deterministically enumerates all changes with PATH, OLD_VALUE, NEW_VALUE, VALUE_TYPE(old/new), CLASSIFICATION.
Arrays are ordered; length/add/delete/type changes reject. Object property paths are typed, keys are sorted for deterministic traversal, JSON special keys are escaped and cannot masquerade as allowed nested paths.

postapplyProofSemanticEqual permits only differing valid string timestamps at the exact typed path health.sql[integer].evidence.measured_at. Missing/type-invalid timestamps reject. No recursive removal, generic timestamp stripping, or *_at exemption exists.

SQL index/order/state/path/sha256/table/reasons/information_schema remain exact. All other values, including Native start time, owner/lease/fence, plan/manifest/admission/receipts/product/publication/history and failed Browser evidence remain exact. Existing preimage/ABSENT/metadata/SQL/health verification runs unchanged before comparison.

Any extra path yields POST_PROOF_SEMANTIC_CHANGED with EXTRA_DIFF_PATHS and the artifact directory. Caller must STOP for PC; never widen the allowlist. If an earlier authority gate rejects before a fresh proof can be formed, its original error remains; no proof is fabricated.

## Raw evidence and durable resume

No additional CLI or second authority. The existing precheck/close actions and parameters are unchanged.
Before the first durable closure intent, close reads approved proof bytes with the supplied hash, serializes the unmodified fresh observation once, and writes an exclusive external directory beside the approved proof:

- postapply-comparison-UUID/approved.json: byte-exact approved file, preserving whitespace/newlines
- fresh.json: complete fresh proof, no normalization
- comparison.json: version, both full base64 raw bytes/SHA256, every structured diff

The proof parent must resolve outside Production and the recovery source checkout. Exclusive writes never overwrite old evidence. Disk/evidence-write failure leaves the CAS prefix unchanged and preserves ownership.

A passing comparison is embedded in durable intent and receipt as proof_comparison, retaining the complete approved/fresh raw bytes and hashes. History validates these hashes, parsed fresh proof and diff deterministically. Existing packet composition already carries the full receipt/intent, so no separate history authority is added.

Resume revalidates the same approved file/raw hash, original publication, ordered CAS prefix and all live invariants, then applies the same comparator. Each resumed fresh observation is retained in another exclusive external evidence directory; the initial durable comparison stays byte-identical. Unknown diff rejects before advancing the prefix. Old8de durable prefixes without raw comparison evidence are not migrated silently.

## Tests and stop point

Tests cover changing timestamp pass and original8de rejection; every SQL semantic dimension; Native/product/owner/lease/fence/receipt/tooling changes; unknown/nested timestamps; additions/deletions/types; deterministic complete diff; byte-exact formatting preservation; rejection evidence; raw tampering; all nine durable interruption/resume points with advancing timestamps; unchanged approved hash; old terminal compatibility; true PowerShell rollback/ACL metadata; process crash, lease/history and fresh isolated admission.

Full G95/V2/KRM/manifest/builder/historical verifier regression remains required. Test fixture outputs are labelled ISOLATED_FIXTURE_NOT_LIVE.
Source publish ends at PC exact SHA review. No Production close/rollback/release/cutover is authorized by this document.
