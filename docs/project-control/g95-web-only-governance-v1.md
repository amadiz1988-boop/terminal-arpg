# G95 Web-only governance continuation

Scope: source, isolated tests, published tooling checkpoint. This workline does
not authorize or perform live admission, lease acquisition, apply or finalize.
The deployment window must use this published tooling checkout and its own
authorized OwnerTaskId. Production UI acceptance remains NOT_RUN here.

## Bound release shape

- Product source: `10374a3ad4812ff4372c0df60bfe19fdb1c45c33`
- Product ref: `refs/heads/codex/g8l95-game-ui-glass-v1`
- Tooling ref: `refs/heads/codex/g8l95-web-only-governance-v1`
- Product predecessor: finalized S12 plus S15 Web overlay and the explicit
  accepted `86430f46` Login/Select live amendment.
- S16 contributes only verified FAILED_CLOSED history and its consumed fence.
  The original receipts, bundle, complete adopted stages, failed attempts,
  terminal, release intent and released receipt are checked by the same S16
  verifier. No successful S16 product overlay is synthesized.
- Replaced: `ops/ro-stack/dashboard/app.js`, `index.html` in that directory.
- Six additions, originally ABSENT: `compact-bar.css`, `game-background.css`,
  `game-background.js`, `game-glass.css`, `mobile-nav.css`, `mobile-nav.js`.
- Full manifest covers every effective baseline payload plus these six files.
  Only these eight files enter the Dashboard copy/rollback plan.
- Native binaries, processes, source SHA, SQL classifications, config, Hub and
  private assets are retained and verified. No Native build or restart adapter
  is present in this executor extension.

Current read-only baseline proof: product fence 12, consumed fence 13. The
executor allocates `verified current fence + 1`; no deployment fence is a
constant or a caller-supplied override. The original failure is not rewritten.

## Inherited private MP4 guard

The complete G95 baseline retains the 21 MP4 paths explicitly pinned by
`krmAsset` in `ci824-krm-release-contract.json`. These are
`INHERITED_BASELINE_ROWS`, never G95 mutations. The path guard verifies each
exact path, `PRIVATE_ASSET_RELEASE` class, pinned size, candidate SHA256 and
PRESENT preimage SHA256. It also binds the immutable KRM asset source, release,
package and manifest identity, with `assets_changed: false`.

Independent scope validation still requires the row in the verified predecessor
with the same class and hash. Existing candidate/preimage file checks enforce
the actual bytes. A renamed, unpinned, added, removed or modified MP4 fails
closed. Generic Web modes retain their existing path policy. The eight-file
mutation plan and all lease, fence, journal and lifecycle contracts are unchanged.

This bounded correction is published for exact-SHA review on
`refs/heads/codex/g8l95-inherited-mp4-guard-v1`. Publication alone does not change
the canonical tooling ref above or authorize deployment. Project Control must
accept the exact checkpoint and authorize its canonical ref promotion before
deployment can resume. This correction runs source and isolated tooling tests
only, with no Production operation or lease acquisition.

## Canonical entrypoint

Use `node ops/ro-stack/krm-release-executor.mjs`. All actions require:

```text
--production-root C:/Users/Administrator/ghost-island-production/ro-stack
--transaction <new authorized unique transaction ID>
--owner <authorized OwnerTaskId>
```

Actions and additional arguments:

| Action | Inputs | Effect |
| --- | --- | --- |
| `g95-prepare` | `--source-root <clean exact G95 checkout> --candidate-root <new local staging directory> --output <new manifest.json>` | Verified full local materialization, no Production writes or lease |
| `g95-precheck` | `--manifest <file> --manifest-sha256 <raw SHA256> --tests <source-browser-tests.json> --tests-sha256 <raw SHA256>` | Read-only eligibility |
| `g95-admit` | Same precheck inputs, `--output <new admission.json>` | Read-only admission saved outside Production |
| `g95-apply` | `--admission <file> --admission-sha256 <raw SHA256> --execute true` | One canonical fenced Web attempt |
| `g95-resume` | `--execute true` | Inspect immutable plan and receipts; never replay an ambiguous attempt |
| `g95-finalize` | `--acceptance <live-acceptance.json> --acceptance-sha256 <raw SHA256> --execute true` | Verify live bytes/health/ownership, terminal receipt, CLOSED and owned lease release |
| `g95-rollback` | `--execute true` | Canonical Dashboard rollback of a confirmed APPLIED Web stage; retain active lease and durable ROLLBACK_RESTORED recovery hold |

Optional `--overlays <file>` supplies the explicit canonical overlay specification.
The default is `docs/project-control/ci824-login-select-web-overlays.json` from
the admitted tooling checkout. The prepared manifest pins the resulting exact
preimages. Preparation and admission artifacts must use new names. Failed
artifacts remain evidence.

Source and tooling checkouts must be clean and match the published remote ref
HEAD exactly. G95 source materialization is checked using Git's configured
checkout filters and exact output bytes. Production comparison never normalizes
line endings. Private baseline assets are copied only to private local staging,
are hash/size verified and must never be committed.

`deploy-dashboard-manifest.ps1` is the sole payload/lifecycle implementation.
Direct invocation cannot admit G95: it requires the owned canonical transaction,
matching manifest, live executor lock and a one-time dispatch claim. The gate
has no force or bypass option. The normal KRM Native executor is not invoked.

## Evidence schemas

`g95-source-browser-tests-v1` binds `web_sha`, `owner_task_id`, `pass: true`,
positive `source_test_count`, `protected_login_select: "PASS"`, and `desktop`
and `mobile` objects with `pass: true`, `browser_observed: true`, positive
`control_count`. `evidence` contains existing absolute file paths and exact
SHA256 hashes. Reuse actual G95 source/local Browser evidence; do not fabricate
new Browser results from backend tests.

`g95-live-acceptance-v1` adds `transaction_id`, the admitted raw
`manifest_sha256`, `console_errors: 0` and actual Production Desktop/Mobile
evidence using the same control fields. It binds the exact G95 source and owner.
This schema cannot be substituted with the local candidate test receipt.

Apply archives the exact admission and full manifest bytes under the canonical
transaction directory. The Web intent reserves one receipt directory before
dispatch. A valid complete receipt permits journal-only resume. An attempt
without a valid receipt stops with `G95_AMBIGUOUS_WEB_ATTEMPT_STOP_RECOVER`.
No automatic second dispatch is allowed. Native PID, start identity, executable
path and binary bytes must remain unchanged before apply and at finalization.

Dashboard ownership reuses the accepted caller-job exclusion and caller-end
survival proof. Native ownership stays unchanged. Finalization uses an immutable
terminal plan and validates the complete metadata prefix before each CAS write,
including expected owner/lease/pending. It cannot delete a foreign lease.

A confirmed rollback restores two preimages and removes only six proven new
files. It writes durable rollback evidence and leaves recovery HOLD, with the
lease retained. A separate canonical terminal-reconciliation decision is needed
after a failed release; rollback never manufactures UI acceptance or promotion.

## Subsequent Merchant/Odin baseline

After successful live acceptance/finalization, the deployment owner can add the
new transaction and exact final-receipt hash to the next authorized overlay
specification. `web-only-g95-final-v1` carries a complete manifest and the full
S16 consumed-fence evidence packet. The overlay verifier checks every hash,
product predecessor, consumed fence, exact eight-file delta and six additions.
The same verifier works on the sealed history copies. Retained Login/Select
amendments remain explicit. Failed S16 never becomes a successful overlay.

## Verification commands

```powershell
node --test ops/ro-stack/tests/test-krm-g95-consumed-fence.mjs ops/ro-stack/tests/test-krm-g95-web-only-scope.mjs ops/ro-stack/tests/test-krm-g95-manifest-entry.mjs ops/ro-stack/tests/test-krm-g95-executor.mjs ops/ro-stack/tests/test-krm-g95-dashboard-payload.mjs ops/ro-stack/tests/test-krm-g95-inherited-mp4.mjs
```

The inherited MP4 suite covers all 21 pins, invalid path/hash/size/class/asset
identity, predecessor drift, additions, removals and unchanged UI mutation scope.
Set `G95_PRIVATE_MP4_FIXTURE_ROOT` to an existing authorized private staging root
to additionally verify the real pinned media and candidate/preimage byte drift
using isolated OS-temporary copies. No test fetches media from Production.
Without that private input the byte-fixture test is explicitly SKIPPED; metadata
tests do not substitute for private-byte proof. Never commit the media fixture.

Tests use OS-temporary roots and schema-faithful external I/O adapters. They
exercise actual canonical lease/journal/receipt logic and the real PowerShell
payload implementation in TestMode. Programmatic fixture injection is rejected
outside TestMode; the canonical CLI disallows TestMode execution.
