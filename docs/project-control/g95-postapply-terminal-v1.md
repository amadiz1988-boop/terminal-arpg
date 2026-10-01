# G95 bounded post-apply terminal extension V1

Historical8de contract. The live rollback later completed rev3 but close failed POST_PRECHECK_CHANGED. For the bounded source-only comparator correction and proposed version migration, see g95-postapply-proof-semantic-v1.md. Do not repeat rollback or use this historical plan as a new live authorization.

SOURCE / ISOLATED TESTS ONLY. PC decision b426928a-e812-49a7-be7f-8a5ecd157fb7 (2026-09-30 22:22 UTC).
No Production action or canonical ref promotion is performed by this source checkpoint.

## Identity and supported outcome

Transaction: `G95_V2_GLASS_20260930T184009_a461f447`.
Owner: `01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4`.
Lease: `36bce58b-e788-4341-bae4-ac9f4a465f38`, consumed fence15.
Original sealed executor: `313c6fecfb1a3b748727f0715db95e92118cc5bd`.
Sealed UI: `10374a3ad4812ff4372c0df60bfe19fdb1c45c33`.
Recovery extension schema: `krm-g95-postapply-closure-v1`.
Recovery ref: `refs/heads/codex/g95-postapply-terminal-v1`, exact published SHA requires PC ACK.
Executor/release-data remain V2; this versioned bounded recovery action changes the implementation fingerprint. Every closure receipt identifies original executor and recovery executor separately. No self-modification or generic override exists.

The existing status `FAILED_CLOSED` is used at revision4. Its disposition is `FAILED_ROLLED_BACK`, with `was_applied=true`, `rollback_verified=true`, `product_promoted=false`. It never claims FAILED_NOT_APPLIED or PROMOTED. Accepted product/current accepted source/last successful product remain unchanged; latest transaction changes to terminal failure. Fence15 remains consumed.

## Binding and verification

POST_PINS records the original admission, full manifest, APPLIED journal, open state, apply receipt and original failed Browser report rawSHA256 from the retained G95 evidence directory. The original plan is reconstructed exactly from the pinned journal's lease and pinned admission/manifest references, including original created_at; its actual raw hash is included in the closure proof. There was no separate saved plan raw hash in the old external summary, so none is invented.

Rollback receipt cannot be pinned before rollback exists. The read-only closure precheck binds its exact canonical path and journal reference/hash after original313c rollback. Close requires the precheck JSON and its rawSHA256 and independently reconstructs every proof. Unknown receipt, stale proof, wrong tuple and changed identity fail closed. Future invocation must use the newly observed rollback hash, never a fabricated constant.

Required evidence: canonical web/rollback attempt+dispatch; pinned apply receipt; ROLLBACK_RESTORED/rev3; original admission/manifest/plan; rollback PREIMAGE_RESTORED receipt; complete6059 preimages including six ABSENT additions; retained Native/config/SQL/asset identity; every changed PRESENT backup hash and original metadata index/hash; actual restored ACL SDDL, creation/write timestamps and file attributes. Native PID/start/path/hash remain exact; runtime remains unique/healthy with OpenKore0. Dashboard may change only through original canonical rollback lifecycle and must equal rollback receipt's restored PID.

Closure retains original failed Browser bytes inside its proof, original stage references and prior failed-fence chain. No payload/Native/SQL/config mutation adapter is present in the extension. Only canonical transaction metadata is changed after verification.

## Atomicity and compatibility

Canonical executor lock is reused. Ordered durable steps are intent, failed receipt, terminal receipt, journal, state, pending removal, release intent, lease removal, released receipt. Every restart accepts only a complete ordered prefix of original or planned hashes. Out-of-order deletion, concurrent owner/executor, unknown transaction evidence, backup/metadata drift or disk failure preserves failure instead of forcing release.

History verification supports the original S16 and fence14 failed receipts unchanged, plus this bounded V2 post-apply closure. Packet verification retains apply/rollback dispatch evidence. Composite predecessor uses the old accepted product and a consumed terminal transaction fence. Next fence is derived by canonical admission. The failed UI candidate does not become a product baseline.

## Proposed operation plan AFTER PC exact SHA ACK

1. Fresh verify owner/lease/fence15, APPLIEDrev2, all sealed inputs, old313c clean/exact source and unique healthy runtime. If anything drifted, stop. Preserve the old evidence and current Browser FAIL. Check full backup/metadata and disk space before rollback.
2. From the unchanged313c checkout and its unchanged canonical authority, use ONLY the original canonical action:

```text
node ops/ro-stack/krm-release-executor.mjs --action v2-rollback --production-root C:/Users/Administrator/ghost-island-production/ro-stack --transaction G95_V2_GLASS_20260930T184009_a461f447 --owner 01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4 --release C:/Users/Administrator/.codex/artifacts/g95-v2-production-20261001-01/release-data.json --release-sha256 F50972AA831BAAE781B20EE53A38B2DEF99F30350730FE3479623EFDEB995F52 --execute true
```

3. Verify original canonical rollback receipt and ROLLBACK_RESTORED/rev3. Lease remains ACTIVE. Do not promote/replace active deployment tooling or edit original admission/plan/pins.
4. In a clean exact published recovery checkout, create an EXTERNAL `g95-postapply-publication-v1` JSON containing sha (the exact PC-accepted recovery commit), ref, pc_decision, pc_ack=ACCEPTED, original_tooling_sha, executor_fingerprint and tests:[{path,sha256}] pointing at passing TAP logs. Publication alone is not ACK. Compute rawSHA256. This separate recovery identity never rewrites original313c identity.
5. Same canonical entrypoint, recovery-only action:

```text
node ops/ro-stack/krm-release-executor.mjs --action v2-g95-postapply-precheck --production-root <same-root> --transaction <same-transaction> --owner <same-owner> --publication <absolute-publication-json> --publication-sha256 <rawSHA256>
```

Save its JSON output outside Production, compute rawSHA256, review all hashes and actual restored health. Then:

```text
node ops/ro-stack/krm-release-executor.mjs --action v2-g95-postapply-close --production-root <same-root> --transaction <same-transaction> --owner <same-owner> --publication <same-publication-json> --publication-sha256 <same-rawSHA256> --proof <absolute-precheck-json> --proof-sha256 <rawSHA256> --execute true
```

6. On interruption, rerun only this same bounded close with identical published recovery identity and inputs. It resumes the validated metadata prefix, never dispatches rollback/payload. Do not remove locks manually. Obtain terminal receipt, lease RELEASED, pending null, drift CLOSED and healthy restored runtime.
7. Only then may PC accept canonical tooling cutover and authorize a fresh corrective release. UI successor9f9c7eaf1c0dcb725ede4ce5151721ec384064dc remains separately preserved with targeted6PASS/characterization3PASS and affected70PASS/1frozen FAIL. Original frozen assertion fails in both candidates; new telemetry hunks are deliberate and have isolated tests, not blanket frozen PASS. Preserve full Lo-fi/private asset manifest, Login/Select/r017, legal onboarding fixture,8000ms cooldown barrier, original-ID readback and raw-error harness plan. Full Production Browser acceptance remains required.

No command in this document was run against Production in this source phase. Exact tooling ACK, publication proof and live rollback/closure evidence remain outstanding.
