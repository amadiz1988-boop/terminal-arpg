# Unified Test Platform V1

Version: `1.1.0` source candidate. Owner: G8L-97. Canonical cutover requires Project Control ACK. G8L-93 adds the L3-only `PA_RUNTIME` adapter; spec/report schema V1 remains compatible. Research and evidence limits: [PA runtime research](pa-runtime-test-research.md).

G8L93 live continuation proposes `1.1.1`: `PA_LIVE_READBACK` with exact dedicated identity checks and explicit normal-registration admission; PA raw trace ingest and same-executor soak capture plans. The case timeout ceiling is 660000ms for 10 minutes plus 60 seconds overhead. Registration is not fixture authority; trace replay is still L3. [Current boundary and real receipts](pa-runtime-live-status.md). Canonical cutover remains pending PC ACK.

The fixed executor is `scripts/unified-test-executor.mjs`. Feature specifications live in `specs/unified-test/`. The executor manifest, test specification and report contracts are in `schemas/unified-test/`. Research and inventory: [research report](unified-test-platform-research.md). Actual acceptance: [status](unified-test-platform-status.md).

## Run modes

```powershell
# Default: validate and report NOT_RUN; no Browser, auth, fixture or API invocation.
node scripts/unified-test-executor.mjs --spec specs/unified-test/merchant.test-spec.json

# Source compatibility of five legacy capabilities, using one allowlisted adapter.
node scripts/unified-test-executor.mjs --spec specs/unified-test/source-regression.test-spec.json --observe

# Actual installed Chrome, canonical guest session, desktop + 390 + 360.
node scripts/unified-test-executor.mjs --spec specs/unified-test/login.test-spec.json --observe

# Tool unit and real Chrome fixture tests. No game server is started.
node --test scripts/test-unified-test-platform.mjs
node scripts/test-unified-test-browser.mjs

# Offline evidence replay; all original live layers become L3.
node scripts/unified-test-executor.mjs --spec <original-spec.json> --replay <case/replay.json> --out <new-directory>
```

`--out` selects a new evidence directory. Existing artifacts are not overwritten. `--profile SMOKE|CLASS_COVERAGE|FULL_MATRIX|SOAK` controls dimensions; `--baseline` reads a prior report. Mutation additionally requires `--execute` and an admitted canonical adapter. The CLI currently has no admitted game mutation/fixture writer: it reports BLOCKED even with `--execute`. That flag is execution intent, not a grant of game authority.

## Specification and adapters

Every specification declares identity, fixture profile, start state, actions, expected transitions, authoritative/Browser/visual assertions, timeouts, retry/cleanup/residual policies, required layers and required evidence. `${...}` templates and executable source are not interpreted. `{"$ref":"values.step.field"}` resolves an earlier observation; absent paths fail closed. Unknown operations/layers fail before the plan starts. Assertions support exact equality/delta, ordered numeric comparisons, contains and schema contracts.

Adapters: Browser, API, receipt, Native command observation, DB character/agent readback, Event Ledger observation window, Native log parse/farm replay, fixture transport seam, trace correlation, visual, clock, network fault injection, process-health observation, contract, model, replay and existing-source-test allowlist. No arbitrary SQL or shell commands come from specs. DB reads reuse `farm/authority.mjs`; fixture writers must be supplied by existing, independently admitted transport code. No new fixture identity is provisioned.

The Browser adapter reuses installed Chrome/Edge through CDP. Auto Farm now re-exports this shared transport while keeping its feature assertions. Browser operations cover pointer click/type/scroll/drag, selected keyboard keys, navigation, refresh/history, modal controls, isolated sessions, accessibility tree, screenshots, responses and error capture. Multi-session support uses isolated processes; shared-cookie multi-tab synchronization and Firefox/WebKit/video are not implemented. Failures capture the final screen and logs before teardown. Read-only Browser interception blocks non-GET and foreign-origin requests and records them explicitly; telemetry POSTs intercepted by policy are not interpreted as product network defects.

Current fixture Browser tests are `LOCAL_HTTP_FIXTURE`. Guest entry tests are `CANONICAL_READ_ONLY`. Native log/replay analysis cannot become L5/L6 acceptance. A source checkout SHA is not assigned to the live product; unknown deployed Native/asset/product SHAs are null.

## Evidence and regression

Each run records executor version and SHA-256 of the exact local executable source dependency closure, semantic spec SHA-256, optional independently established product/Native/asset SHA, identity, environment and times. Each attempt stores steps, inputs/outputs, first broken transition, errors, screenshot hashes, cleanup and missing layers. Secret-like fields are redacted. Reports and replay files are JSON with hash links. Full Browser inputs/outputs remain local; do not publish artifacts containing player data without review.

The legacy adapter separately hashes its child test entrypoint and static relative imports before and after execution. A concurrent source change blocks acceptance. Legacy runtime data dependencies remain `LEGACY_MANAGED_NOT_FULLY_HASHED`: Merchant needs private icon data, Teleport needs local Native/map data, and service parity reads the Dashboard and Native contract. Their workspace PASS does not establish a standalone clean-checkout PASS. The platform, fixture Browser proof and Auto Farm source regression are separately verified from staged Git bytes.

L0 through L8 remain separate. No evidence is synthesized from a lower-layer PASS. A live receipt must originate in a recorded canonical command observation, bind command/character and reach a terminal outcome. Generic correlation checks run/case/character/command/trace identity and causal ordering; actual Native trace availability remains a live migration dependency. `EXPECTED_REJECT` is returned by the receipt adapter only for an explicitly expected terminal rejection.

Retries are at most three for observations. A mutation plan permits one attempt; uncertain results never trigger resend or automatic destructive cleanup. Every attempt is retained. Fail then pass is FLAKY. BASELINE_FAIL requires the same spec/environment/identity/failure signature with a distinct, known product SHA; it remains a failed baseline, not PASS. P50/P95/P99 include sample count and use nearest-rank quantiles.

The model adapter generates deterministic legal/reject paths; invariants evaluate observed state. It imports the accepted Auto Farm graph and seed generator. Generic shrinking extends the existing legal-subsequence minimizer with an explicit legality predicate. Shrinking is offline only. Replay consumes captured steps through the same executor, demotes every live layer to L3 and is labelled HISTORICAL_REPLAY; it never resends live commands.

Visual modes: EXACT, REGION, MASK, TOLERANCE and STRUCTURAL_ONLY. Screenshot pixels use the existing Merchant PNG decoder with an optional bounded RGBA output. The comparator uses per-channel tolerance, not perceptual antialias matching. Baselines are caller-provided reviewed files; no update/approve operation exists. Complete masks and invalid bounds are rejected.

## Evolution and migration

Add a spec when current operations fit. Extend a bounded adapter/schema when necessary, increment the version for contract changes, run affected and platform regressions, then obtain PC ACK before canonical cutover. The executor never edits itself. Existing evidence and legacy runners remain available; source-wrapper migration is explicitly separate from semantic/live migration.

The Merchant, Teleport, Auto Farm, Storage and Refine files currently prove existing source-test integration. Auto Farm additionally imports its existing graph. Full Browser transaction chains remain pending approved fixture/Native evidence bindings. A generic navigation spec proves that a new Browser flow needs no new executor. The local fixture is labelled as tooling evidence throughout.

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS. PA/rAthena stays the execution authority. The platform supplies no Life Director, gameplay engine, publication authority or scheduler.
