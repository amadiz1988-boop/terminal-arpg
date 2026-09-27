# CI-824-TW exact source-root admission

Authorization: user attachment `9d7d054e-ee98-4513-a77f-909a234b6c08`.
Guard-only owner F; Native repair owner D. No Production, lease, runtime,
Native source or player mutation in this change.

Exception `CI824-M1-RRQR-B593-01` admits only:

- Workline `M1_RECOVERY_RESPAWN_QUARANTINE_REGRESSION_V1`, baton `CI-824-TW`.
- Root, realpath and Git top-level `C:/Users/Administrator/source/ghost-island-rathena-m1-ammo-safe-block-release-v1`.
- Origin `https://github.com/amadiz1988-boop/ghost-island-rathena.git`.
- Ref `refs/heads/codex/m1-world-map-teleport-contract-v1`.
- Base/required ancestor `b5938a67832c4f6826b3718ec9cf1ff7c35095bb`.
- Exact expected HEAD, tracked-clean admission. Existing untracked build output is preserved and reported.

Global canonical root remains `C:/Users/Administrator/source/ghost-island-rathena`.
Without explicit exception arguments, the temporary root continues to fail.
Normal private-GitHub identity, main-lineage and remote checks remain enabled.
The exception additionally checks the authorized remote ref is within base..HEAD.
HEAD and tracked cleanliness are checked again after network reads.

## D invocation

```powershell
node C:/Users/Administrator/.codex/worktrees/m1-v15-promotion/terminal-arpg/ops/ro-stack/native-source-authority-preflight.mjs --root C:/Users/Administrator/source/ghost-island-rathena-m1-ammo-safe-block-release-v1 --source-root-exception CI824-M1-RRQR-B593-01 --workline M1_RECOVERY_RESPAWN_QUARANTINE_REGRESSION_V1 --baton CI-824-TW --expected-head b5938a67832c4f6826b3718ec9cf1ff7c35095bb
```

For a committed successor, use its full exact SHA in `--expected-head`.
Every commit after b593 must form a bounded linear chain (at most 32), with
the following exact Git trailer block. Unattributed commits and merges fail
closed. Trailers record D's workline attribution; they do not replace F's
independent patch-scope, build, provenance and promotion review.

```text
Workline-Id: M1_RECOVERY_RESPAWN_QUARANTINE_REGRESSION_V1
Project-Control-Baton: CI-824-TW
Source-Root-Exception: CI824-M1-RRQR-B593-01
```

Admission does not authorize arbitrary descendants, alternate refs, siblings,
temporary roots, copying source, changing the global authority or deployment.
D must return exact source/build evidence to F before any promotion.

## Evidence

New predicate/CLI/real-entry suite: 26 PASS. Real entry receipt is local-only:
`.local/ci824-source-root-admission.json`. Existing canonical regression suite
also checks the current branch rather than incorrectly assuming main; production
source policy already permits feature branches unless main-only mode is requested.
Recovery classification remains VALID_POLICY_RESULT; gameplay repair is pending D.
