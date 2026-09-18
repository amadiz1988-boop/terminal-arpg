# P2-OPENKORE-EXIT-MAINLINE — isolated runtime proof (A/B/C)

Runtime: dedicated isolated dashboard from this lineage
(`node ops/ro-stack/dashboard.mjs`, `RO_RUNTIME_MODE=isolated-test`), DB `test_web_canary`,
isolated instance roots under `.tmp-pa-iso-runtime\exit-instances*`. Production ports
(6901/6122/5122/8788) never touched.

## A — normal player second-job gate = PASS

Account `pr3bisotest` (2000032, `web_account_flags.is_test=0`, not allowlisted).

```
POST /api/quest-runtime/career-target -> HTTP 403 {"error":"CLOSED_TEST_ONLY","code":"CLOSED_TEST_ONLY"}
POST /api/quest-runtime/job-action    -> HTTP 403 {"error":"CLOSED_TEST_ONLY","code":"CLOSED_TEST_ONLY"}
POST /api/quest-runtime/job-commit    -> HTTP 403 {"error":"CLOSED_TEST_ONLY","code":"CLOSED_TEST_ONLY"}
POST /api/quest-runtime/dispatch      -> HTTP 403 {"error":"CLOSED_TEST_ONLY","code":"CLOSED_TEST_ONLY"}
CMD_FILES 0 -> 0 ; RESULT_FILES 0 -> 0 ; OPENKORE_WORKERS 0
```

## B — closed-test authorization = PASS

Second isolated instance with existing `RO_ISOLATED_AUTOMATION_ALLOWLIST=2000032`,
`RO_ISOLATED_AUTOMATION_CID_ALLOWLIST=150032` (same account becomes closed-test authorized):

```
career-target HTTP 400, dispatch HTTP 400, job-action HTTP 409, job-commit HTTP 409
(service/state errors AFTER the gate — NOT 403 CLOSED_TEST_ONLY)
CMD_FILES 0 ; RESULT_FILES 0 ; OPENKORE_WORKERS 0
```

No OpenKore fallback, no worker, no `.cmd`/`.result` IPC created.

## C — first-job regression = PASS (Swordman and Ninja)

Accepted harness `web-first-job-e2e-run.ps1` with `WFE_WEB_DIR=.tmp-p2-openkore-exit-mainline-v1`,
`WFE_JOBS=swordman,ninja` (isolated runtime 6910/6131/5131, db `test_web_first_job`, dashboard 8812):

| JOB | WEB_CREATE | ONBOARDING | SERVER_AGENT_CLAIM | ROUTE | NPC_DIALOG | NATIVE_JOB_CHANGE | WEB_REFRESH | CLASS | OPENKORE | DUAL | RESULT |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| swordman | PASS | PASS | CONFIRMED | CONFIRMED | CONFIRMED | YES | PASS | 1 | 0 | NO | PASS |
| ninja | PASS | PASS | CONFIRMED | CONFIRMED | CONFIRMED | YES | PASS | 25 | 0 | NO | PASS |

`production_ports_still_up = PASS`. `CLOSED_TEST_GATE_DID_NOT_BREAK_FIRST_JOB = YES`.

## Frozen counts (runtime-confirmed boundary)

A/B confirm rows 26/27 are CLOSED_TEST_ONLY (server-side 403, no OpenKore launch possible before
the gate, no silent fallback). C confirms the first-job rows remain native. No classification in the
41-row artifact changed.

```
TOTAL_CAPABILITIES_AUDITED = 41
NATIVE_CLOSED = 20
CLOSED_TEST_ONLY_OPENKORE_DEPENDENCIES = 2 (26,27)
LEGACY_UNREACHABLE_OPENKORE_DEPENDENCIES = 5 (15,29,30,31,32)
PRODUCTION_REACHABLE_OPENKORE_DEPENDENCIES = 14 (3,8,11,13,17,24,25,33,35,36,37,38,39,40)
UNKNOWN_TRANSPORT_COUNT = 0
```

Known residual (not a count change): authorized closed-test second-job calls currently surface a
localized generic message rather than an explicit `CAPABILITY_BLOCKED`/`NOT_IMPLEMENTED` code
(`publicErrorMessage` masking) — follow-up, non-blocking for the Exit boundary.
