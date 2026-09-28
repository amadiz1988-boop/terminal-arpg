# CI824 KRM governed recovery rollover

This extends the existing KRM bundle, executor, lease, Native lifecycle and
manifest-driven Dashboard deployment. It does not authorize direct Production
file changes or a second runtime.

## Authority and preserved history

`ci824-krm-release-contract.json` pins the final Web, Native and asset refs,
the applied predecessor bundle/journal, and the permitted pre-Native config.
Combat Log G8L-21 is integrated before these final identities are admitted.
G8L-22 is excluded. Frozen presentation remains unchanged.

The predecessor remains APPLIED with its original journal, SQL, Native, assets,
Web and rollback receipts. Its failed acceptance is never finalized. The
successor records a fenced handoff under the existing ACTIVE deployment lease.
The lease ID remains constant and its numerical fencing generation increases.
Only the successor transaction may mutate after handoff. Unknown intermediate
state requires recovery; file hashes alone do not invent stage completion.

## Admission and order

1. Independently verify clean published exact source refs, complete manifest,
   private assets, canonical Native build/tests and capability coverage.
2. Recheck predecessor receipt identities, current payload hashes, rollback
   backups, single runtime, health and SQL AFTER postconditions.
3. Derive the config artifact from the exact Production preimage. Change only
   the admitted general NPC allowlist and Refine NPC allowlist. Preserve BOM,
   line endings, comments and all unrelated Production settings byte-for-byte.
4. Seal config, launcher, source payloads and predecessor evidence into the
   content-addressed bundle. Execution consumes only that admitted bundle.
5. Commit the durable fenced successor handoff. Adopt unchanged COMPLETE SQL
   and asset receipts with explicit links to their original evidence; do not
   replay these phases.
6. Apply config and launcher with exact backup, intent, completion and hash
   evidence before Native launch. Exclude that launcher from later Web mutation
   while retaining complete final payload coverage.
7. Apply changed Native and Web through the existing governed lifecycle.
   Resume imports authoritative durable completions and stops on ambiguity.

## Acceptance and closure

Source, isolated scenario, Browser fixture and Production evidence remain
separate. A local test pass is not a Production acceptance pass.

Successor acceptance requires real TEST_PLAYER Merchant BUY/SELL and readback;
Refine options, applicable risk confirmation, real refine and readback; qualified
Kafra open/deposit/withdraw and dual readback; factual deduplicated Combat Log
on desktop and 390×844; frozen KRM, farm IA, settings and Task page UI smoke.
Qualification uses legal existing fixture/character control. Direct SQL skill
injection and authority bypass are forbidden.

Only after all required evidence passes may the successor finalize, publish its
terminal exact identities, close pending state/drift and release the lease.
The predecessor remains historical evidence of its applied but failed
acceptance, including all failure records.

## Execution entrypoints

Use the existing `deploy-native-candidate.mjs --action krm-precheck` with
`--rollover true`, then `krm-release-executor.mjs --action seal --rollover true`.
All normal required exact-path, owner, build and manifest arguments still apply.
The executor's `rollover` action requires the sealed bundle SHA, new transaction
ID and explicit execution. Subsequent `resume` and `finalize` use that same
successor identity. Never replace a bundle inside an existing transaction.

Isolated tests must cover clean rollover, all durable handoff interruptions,
stale/foreign fences, tampered history/config, SQL/assets no-replay, config
before Native, stage recovery, duplicate resume/finalize and terminal lease/drift.
No Production mutation is authorized by running a test or by this document.
