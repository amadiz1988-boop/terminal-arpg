# G8L-192 debug registry path audit

Scope: `docs/debugging/debug-tool-registry.json` and `docs/debugging/debug-tooling-policy.md` referenced 24 paths absent from main. The new registry command-path check found 2 more (`test-krm-authority-adapter.mjs`, `test-krm-g145-failed-closure.mjs`), so 26 paths are audited.

History finding: `git log --all --diff-filter=D` shows **no deletion** for any path. Every file was only ever added on unmerged side branches (`codex/*`); none landed on main, so none was deleted or renamed. Source commit = latest commit touching the path on any ref (`git log --all -1 --diff-filter=AM -- <path>`), read with `git show <sha>:<path>`.

Dispositions: **a** restored verbatim and passes on current main; **b** registry repointed to a replacement (none exists); **c** no valid source for current main, so the test is not restored or weakened and the registry entry is marked unavailable (`status: PARTIAL`, `unavailablePaths`, `unavailableReason`; command text left unchanged for traceability).

All evidence commands were run from the repo root; `node --test` = `node --test <path>`.

| Path | History source commit | Disp. | Evidence result |
|---|---|---|---|
| `scripts/diagnose-command-contract-parity.mjs` | `834cfc71` | c | `node <path>` -> ERR_MODULE_NOT_FOUND `scripts/lib/player-scenario/command-contract-parity.mjs` (lib also never landed) |
| `ops/ro-stack/tests/test-krm-seal-binding.mjs` | `56ba8214` | c | node --test: 92 tests, 71 pass, 21 fail |
| `ops/ro-stack/tests/test-krm-recovery-build.mjs` | `56ba8214` | c | node --test: 10 tests, 9 pass, 1 fail (`git merge-base --is-ancestor 595be811 HEAD` fails: commit not in main) |
| `ops/ro-stack/tests/test-krm-composite-predecessor.mjs` | `d4d51b23` | c | ERR_MODULE_NOT_FOUND `tests/krm-release-data-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-accelerator-hardening.mjs` | `0ecb3ce9` | c | ERR_MODULE_NOT_FOUND `ops/ro-stack/krm-browser-doctor.mjs` |
| `ops/ro-stack/tests/test-krm-post-reboot-reconciliation.mjs` | `5d655af1` | c | ERR_MODULE_NOT_FOUND `tests/krm-release-data-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-post-reboot-lifecycle.ps1` | `8f458a49` | c | `powershell -NoProfile -File <path>` -> `LIFECYCLE_FUNCTION_MISSING_Assert-V2RebootLifecycleOwned` |
| `ops/ro-stack/tests/test-krm-rollover-admission.mjs` | `f8372962` | a | node --test: 25 tests, 25 pass, 0 fail |
| `ops/ro-stack/tests/test-krm-rollover.mjs` | `329b724b` | c | node --test: 124 tests, 114 pass, 5 fail (KRM_PREDECESSOR_HISTORY_CHANGED / KRM_EVIDENCE_HASH_CHANGED) |
| `ops/ro-stack/tests/test-krm-rollover-binary-history.mjs` | `262d2fee` | c | node --test: 31 tests, 29 pass, 1 fail |
| `ops/ro-stack/tests/test-krm-session-runner.ps1` | `51d6bdc4` | c | `powershell -NoProfile -File <path>` -> fixture checks print PASS, then an uncaught Error is thrown from the embedded node check |
| `ops/ro-stack/tests/test-krm-abort.mjs` | `7dcddd79` | a | node --test: 85 tests, 84 pass, 0 fail (1 skipped by the test itself) |
| `ops/ro-stack/tests/test-krm-g95-executor.mjs` | `05584fe7` | c | ERR_MODULE_NOT_FOUND `tests/support/s16-failed-closure-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-g95-postapply-closure.mjs` | `4e9617bb` | c | ERR_MODULE_NOT_FOUND `tests/krm-release-data-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-g95-consumed-fence.mjs` | `e26e6a9d` | c | ERR_MODULE_NOT_FOUND `tests/support/s16-failed-closure-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-g95-inherited-mp4.mjs` | `ce9e302c` | c | ERR_MODULE_NOT_FOUND `tests/support/s16-failed-closure-fixture.mjs` |
| `ops/ro-stack/tests/test-krm-hub-package.mjs` | `2c803ccd` | c | node --test: 47 tests, 41 pass, 1 fail (TypeError reading `path` of null) |
| `ops/ro-stack/tests/test-krm-hunt-config-hub.mjs` | `daa38049` | a | node --test: 24 tests, 24 pass, 0 fail |
| `ops/ro-stack/tests/test-krm-hunt-scoped-build.mjs` | `094c3551` | a | node --test: 5 tests, 3 pass, 0 fail, 2 skipped by the test itself |
| `ops/ro-stack/tests/test-krm-auction-build.mjs` | `9ed268f4` | a | node --test: 12 tests, 11 pass, 0 fail, 1 skipped |
| `ops/ro-stack/tests/test-krm-hunt-b1-build.mjs` | `bc54fa2f` | a | node --test: 20 tests, 20 pass, 0 fail |
| `ops/ro-stack/tests/test-krm-farm-restore-build.mjs` | `a6f07ac2` | a | node --test: 15 tests, 14 pass, 0 fail, 1 skipped |
| `ops/ro-stack/tests/test-krm-dashboard-stop-generation.mjs` | `24f5596d` | c | node --test: 12 tests, 3 pass, 8 fail (FUNCTION_NOT_FOUND `Get-DashboardProducerSnapshot`) |
| `ops/ro-stack/tests/test-app-icon-policy.mjs` | `4eaddc27` | c | node --test: 21 tests, 15 pass, 1 fail, 5 skipped (complete-path guard vs current `deploy-dashboard-manifest.ps1`) |
| `ops/ro-stack/tests/test-krm-authority-adapter.mjs` (extra) | `ae6d3fdc` | c | node --test: 115 tests, 88 pass, 27 fail |
| `ops/ro-stack/tests/test-krm-g145-failed-closure.mjs` (extra) | `5c34d00e` | c | ERR_MODULE_NOT_FOUND |

Totals: a = 7, b = 0, c = 19.

Notes:

- Restored (a) files are byte-identical to the source commit; no test was edited or weakened.
- c files are not committed because partial or failing tests would be a false safety signal; the commits that hold them remain on the side branches named above.
- `scripts/diagnose-command-contract-parity.mjs` appears only in prose (`debug-tooling-policy.md`, `g8l108-direct-job-functional-checkpoint.md`), not in a registry command. The policy text now states it is not on main.
- Registry: every tool whose command names a c path is `PARTIAL` with `unavailablePaths` and `unavailableReason`. Its remaining commands still apply.
- New check: `validateRegistry` in `scripts/check-debug-tool-evidence.mjs` requires every `ops|scripts|docs` path named in `command`, `test` and `direct*` fields to exist, or be declared in `unavailablePaths` with an `unavailableReason`. A declared path that exists or is not named by any command is an error. Covered by `scripts/test-check-debug-tool-evidence.mjs` and `node scripts/check-debug-tool-evidence.mjs --registry-only`.
- G8L-171 group 2/3 deploy-preflight exclusion boundary and gacha deploy files are untouched.
