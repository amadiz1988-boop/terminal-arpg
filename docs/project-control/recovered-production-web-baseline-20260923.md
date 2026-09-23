# Recovered Production Web Baseline, 2026-09-23

STATUS = RECOVERED_FROM_VERIFIED_PRODUCTION_RUNTIME
ORIGINAL_SOURCE_CHECKPOINT = NO
HISTORICAL_SOURCE_PROVENANCE = NO
SOURCE_AUTHORITY_SCOPE = Exact current Production `ops/ro-stack/dashboard.mjs` preimage only

The currently deployed Dashboard file was recovered byte-for-byte into an isolated
Git worktree after a bounded search found no accepted Git object containing its
exact bytes. This new checkpoint records a reproducible deployment preimage. It
does not claim to be the original source commit or to certify other Production
files as equivalent to this worktree.

Production path: `C:\Users\Administrator\ghost-island-production\ro-stack\ops\ro-stack\dashboard.mjs`
Recovered source path: `ops/ro-stack/dashboard.mjs`
SHA256 (both): `A3B01B662130C08ECAB7F56CD1DCFE302BA1C200A0B4F31DF831475BB807E6FF`
Git blob of exact Production bytes: `a2beccf7d357f3c4b912e7c8a33cdc198cef5b0b` (absent from the canonical object database before recovery)

The V5 deploy and rollback receipts record these bytes as the restored
Production preimage, without identifying a source commit. The recovered file
still has the confirmed public-Player-host Admin data exposure. The security
repair is deliberately excluded from this baseline checkpoint and must be a
separate child commit. Deployment must use an explicit manifest with live
preimage hashes and runtime dependency-closure validation.
