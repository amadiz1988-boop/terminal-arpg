# AC2A — Isolated Live Fact Proof Status (Part S)

```text
LIVE_FACT_PROOF            = DEFERRED (environment authorization)
AC3_G1_LIVE_MONSTER_KILL_CLOSED = NO
PRODUCTION_TOUCHED         = NO
LIVE_AUTONOMOUS_CHARACTERS_CREATED = NO
```

## What is proven now

- Real factual PA shapes flow through the same reducer and now update affect:
  `tests/autonomous-character/intent/ledger-roundtrip.test.ts` (AC3) proves
  real `MONSTER_KILL -> COMBAT_SUCCESS -> reduceLedgerEvent -> life-state
  mutation`; with AC2A that same reducer path also applies appraised affect
  (`affect/player-life-influence.test.ts` proves the identical `MONSTER_KILL`
  event yields a bounded affect delta).
- Player-controlled, server-agent and autonomous provenance all reduce through
  that one reducer with equal psychology.

## Why the live run is deferred

AC3's isolated proof (`docs/autonomous-character/ac3/05-ISOLATED-EXECUTION-PROOF.md`)
records the outstanding G1 gap: the isolated fixture config drove `AUTO_FARM` on
`prt_fild05` with `FARM_MOBS=1002`, but the isolated Renewal spawn table on
`prt_fild05` contains Hornet `1004`, not Poring `1002`, so
`AUTO_FARM_SCAN ... matching=0` and no live `MONSTER_KILL` fact was produced.

The exact, already-identified remediation is a content/environment change plus
exactly one coordinated restart of the isolated map-server:

```text
EITHER  FARM_MAPS=prt_fild05, FARM_MOBS=1004
OR      FARM_MAPS=prt_fild06, FARM_MOBS=1002
then    re-run tools/ac3-life-intent/live-proof.ts
```

This workline did not start or restart the isolated stack, did not touch
production, and did not fabricate a kill fact. The live stack (`.tmp-pa-iso-runtime`)
exists but was not running/authorized in this session; starting MariaDB +
rAthena + the PA queue and performing the coordinated restart is an environment
operation outside AC2A's code scope. The deterministic bridge from a real
`MONSTER_KILL` fact to a bounded affect delta is fully covered by tests.

## Follow-up (single coordinated step)

1. Set the isolated fixture to `FARM_MOBS=1004` (mob exists on `prt_fild05`).
2. Restart the isolated map-server once.
3. Re-run the AC3 live driver; capture the real `MONSTER_KILL` ledger row and
   the resulting affect delta for the fixture character.
4. Record `AC3_G1_LIVE_MONSTER_KILL_CLOSED = YES`.