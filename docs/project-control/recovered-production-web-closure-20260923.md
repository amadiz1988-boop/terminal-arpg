# Recovered Production Web Dependency Closure, 2026-09-23

STATUS = RECOVERED_FROM_VERIFIED_PRODUCTION_RUNTIME
ORIGINAL_SOURCE_CHECKPOINT = NO
HISTORICAL_SOURCE_PROVENANCE = NO
PARENT_BASELINE = fb3060082c358079aa87232a4954720a2722bde4

The manifest runtime-closure check for a one-file Dashboard security overlay
identified 78 current Production dependencies that were absent or had different
bytes in the isolated source worktree. They were recovered individually from
the current Production tree and verified byte-for-byte. The exact path and
SHA256 for each side are recorded in
`recovered-production-web-closure-20260923.json`.

The 79 exact recovered paths, including the Dashboard file from the parent
checkpoint, are marked `-text` in `.gitattributes`. This prevents Windows
checkout line-ending conversion from changing their verified runtime bytes.
Their `cr-at-eol` setting keeps Git whitespace checks meaningful for the
Production CRLF files.

These recovered files complete the source reconstruction required by the
deployment closure check. They are not part of the security deployment payload.
The recovered set contains one Dashboard HTML asset, four other runtime files,
four Web Experience files, and 69 static map-detail JSON files. No runtime
logs, state, credentials, tokens, receipts, caches, database files, or Native
files were imported. A bounded scan of recovered executable/text files found
no embedded private key or credential literal.

This new checkpoint records verified current runtime bytes. It does not
retroactively establish the original source commit for those bytes. The
baseline intentionally retains the public Admin data exposure; the security
fix belongs in a separate child commit. The eventual deployment manifest must
contain only the runtime files changed by that child commit.
