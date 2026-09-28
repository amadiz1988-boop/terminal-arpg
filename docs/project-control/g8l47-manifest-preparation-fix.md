# G8L-47 manifest preparation correction

G8L-44 changed `candidate_native_commit` without recomputing the candidate
manifest digest. The Native build remains valid. The new tracked helper
`scripts/prepare-krm-candidate-manifest.mjs` accepts a self-consistent prior
manifest, clones it, sets only the canonical Native SHA, invokes existing
`manifestDigest` and `validateHeader`, and writes a new external artifact
with exclusive creation. It then rereads and verifies the full payload and
rollback preimages through existing canonical manifest functions. It never
edits source or Production and never invokes a build or formal admission.

Seven new regressions prove stale Native-SHA digest rejection, canonical
recalculation, unchanged other fields/input, forged payload rows, actual
payload byte drift, and exact-byte config/SQL/payload rejection. Complete
KRM tooling regression: 247/247 PASS. No admission gate changed.

The regenerated candidate has digest
`C3CFA612AA94E7683DBAA61AC0C7B2966FF6195230BE249AB96C3DE8FD0998D2`.
Readonly preparation verified 5883 files with zero missing, mismatched,
unmanifested or rollback-uncovered paths. Evidence is stored separately in
`C:/Users/Administrator/.codex/artifacts/ci824-g8l47-manifest-fix/`.
G8L-44 failed admission and diagnosis are preserved unchanged.

Web8579d369 and Native75b28c2 remain unchanged. Native build receipt SHA256
`B97E54A01A094B446CEF86A78C1E2EA7004B8EB0571F4A9F383D9D2A9991B0A3`
must be reused. The four build-tool identity files are unchanged, so the
existing ancestor/byte identity contract validates the historical build.
Formal admission remains a separate one-attempt gate. G8L-43 may begin
only after that PASS; this document does not assert admission or release.
