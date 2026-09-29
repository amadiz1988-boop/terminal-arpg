// Global AUTO_FARM invariants. Every check returns PASS, FAIL or N/A; an N/A
// always carries the authority limitation that prevented a verdict.
import { spawnSync } from 'node:child_process';

export const INVARIANT = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  NA: 'N/A',
});

function result(id, status, value, expected, detail = null) {
  return { id, status, value, expected, detail };
}

export function probeOpenKoreProcesses() {
  // Only real OpenKore executables count: openkore.exe / wxstart.exe, or a perl
  // interpreter running an OpenKore entry script. Tool command lines that merely
  // contain the word are excluded.
  const script = "Get-CimInstance Win32_Process | Where-Object { " +
    "($_.Name -match '^(openkore|wxstart)\\.exe$') -or " +
    "($_.Name -match '^w?perl\\.exe$' -and $_.CommandLine -match '(?i)(openkore|start\\.pl|kore\\.pl)') " +
    "} | Measure-Object | ForEach-Object Count";
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true });
  if (run.status !== 0) return { available: false, count: null, reason: 'PROCESS_PROBE_FAILED' };
  const count = Number(String(run.stdout).trim());
  return Number.isInteger(count) ? { available: true, count } : { available: false, count: null, reason: 'PROCESS_PROBE_UNPARSEABLE' };
}

// bundle fields are all optional; a missing field yields N/A with its reason.
export function evaluateInvariants(bundle = {}) {
  const out = [];
  const correlation = bundle.correlation ?? null;
  const outlet = bundle.outlet ?? null;

  const openKore = bundle.openKore;
  out.push(openKore?.available
    ? result('OPENKORE_PROCESS_COUNT', openKore.count === 0 ? INVARIANT.PASS : INVARIANT.FAIL, openKore.count, 0)
    : result('OPENKORE_PROCESS_COUNT', INVARIANT.NA, null, 0, openKore?.reason ?? 'PROCESS_PROBE_NOT_RUN'));

  const controller = bundle.controller;
  if (controller) {
    const rows = controller.agentStateRows ?? 0;
    const instances = controller.runtimeInstances ?? 0;
    const count = Math.max(rows, instances);
    out.push(result('CONTROLLER_COUNT', count <= 1 ? INVARIANT.PASS : INVARIANT.FAIL, count, '<=1',
      { agentStateRows: rows, runtimeInstancesInWindow: instances, authCompletes: controller.authCompletes ?? null }));
  } else out.push(result('CONTROLLER_COUNT', INVARIANT.NA, null, '<=1', 'CONTROLLER_EVIDENCE_NOT_COLLECTED'));

  if (correlation) {
    const falseKills = (correlation.killsWithoutTarget ?? 0) +
      (outlet?.anomalies ?? []).filter((entry) => entry.kind === 'FALSE_MONSTER_KILL').length;
    out.push(result('FALSE_MONSTER_KILL', falseKills === 0 ? INVARIANT.PASS : INVARIANT.FAIL, falseKills, 0));
    const duplicate = (correlation.duplicateKills ?? 0) + (outlet?.duplicateKills?.length ?? 0) * 0;
    out.push(result('DUPLICATE_MONSTER_KILL', duplicate === 0 ? INVARIANT.PASS : INVARIANT.FAIL, duplicate, 0));
    const noIdentity = correlation.anomalies.filter((entry) => entry.kind === 'TARGET_WITHOUT_IDENTITY').length +
      (outlet?.anomalies ?? []).filter((entry) => entry.kind === 'TARGET_WITHOUT_IDENTITY').length;
    out.push(result('TARGET_WITHOUT_IDENTITY', noIdentity === 0 ? INVARIANT.PASS : INVARIANT.FAIL, noIdentity, 0));
  } else {
    for (const id of ['FALSE_MONSTER_KILL', 'DUPLICATE_MONSTER_KILL', 'TARGET_WITHOUT_IDENTITY'])
      out.push(result(id, INVARIANT.NA, null, 0, 'NATIVE_COMBAT_EVIDENCE_UNAVAILABLE'));
  }

  if (bundle.loot) {
    const orphan = bundle.loot.orphan.length +
      (outlet?.anomalies ?? []).filter((entry) => entry.kind === 'ORPHAN_LOOT_EVENT').length;
    out.push(result('ORPHAN_LOOT_EVENT', orphan === 0 ? INVARIANT.PASS : INVARIANT.FAIL, orphan, 0, bundle.loot.orphan));
    out.push(bundle.loot.readbackChecked
      ? result('LOOT_READBACK', bundle.loot.mismatches.length === 0 ? INVARIANT.PASS : INVARIANT.FAIL,
        bundle.loot.mismatches.length, 0, bundle.loot.mismatches)
      : result('LOOT_READBACK', INVARIANT.NA, null, 0, bundle.loot.readbackReason ?? 'INVENTORY_READBACK_NOT_TAKEN'));
  } else out.push(result('ORPHAN_LOOT_EVENT', INVARIANT.NA, null, 0, 'NO_LOOT_EVIDENCE_COLLECTED'));

  if (bundle.deadAttacks) {
    const count = bundle.deadAttacks.length;
    out.push(result('DEAD_CHARACTER_ATTACK', count === 0 ? INVARIANT.PASS : INVARIANT.FAIL, count, 0));
  } else out.push(result('DEAD_CHARACTER_ATTACK', INVARIANT.NA, null, 0, 'NATIVE_COMBAT_EVIDENCE_UNAVAILABLE'));

  if (bundle.recoveryDuplicates !== undefined)
    out.push(result('RECOVERY_DUPLICATE', bundle.recoveryDuplicates === 0 ? INVARIANT.PASS : INVARIANT.FAIL, bundle.recoveryDuplicates, 0));

  if (bundle.stop === undefined)
    out.push(result('STOPPED_CHARACTER_NEW_ATTACK', INVARIANT.NA, null, 0, 'NO_STOP_IN_SCENARIO'));
  else if (!bundle.stop.boundaryFound)
    out.push(result('STOPPED_CHARACTER_NEW_ATTACK', INVARIANT.NA, null, 0, 'STOP_BOUNDARY_NOT_IN_NATIVE_WINDOW'));
  else
    out.push(result('STOPPED_CHARACTER_NEW_ATTACK', bundle.stop.violations.length === 0 ? INVARIANT.PASS : INVARIANT.FAIL,
      bundle.stop.violations.length, 0, bundle.stop.violations.map((event) => event.line)));

  if (bundle.purchases) {
    const byCommand = new Map();
    for (const purchase of bundle.purchases) byCommand.set(purchase.commandId, (byCommand.get(purchase.commandId) ?? 0) + 1);
    const doubled = [...byCommand.values()].filter((count) => count > 1).length +
      bundle.purchases.filter((purchase) => purchase.zenyCharged !== undefined && purchase.expectedCost !== undefined &&
        purchase.zenyCharged > purchase.expectedCost).length;
    out.push(result('DOUBLE_PURCHASE', doubled === 0 ? INVARIANT.PASS : INVARIANT.FAIL, doubled, 0));
  } else out.push(result('DOUBLE_PURCHASE', INVARIANT.NA, null, 0, 'NO_PURCHASE_IN_SCENARIO'));

  if (bundle.ledger) {
    const duplicates = bundle.ledger.duplicateSubmissions();
    out.push(result('DOUBLE_COMMAND_SIDE_EFFECT', duplicates.length === 0 ? INVARIANT.PASS : INVARIANT.FAIL,
      duplicates.length, 0, duplicates.map((entry) => entry.logicalKey)));
    const limit = bundle.commandBudget ?? null;
    const submitted = bundle.ledger.entries.length;
    out.push(limit === null
      ? result('RUNAWAY_COMMAND_SPAM', INVARIANT.NA, submitted, null, 'NO_COMMAND_BUDGET_DECLARED')
      : result('RUNAWAY_COMMAND_SPAM', submitted <= limit ? INVARIANT.PASS : INVARIANT.FAIL, submitted, '<=' + limit,
        { nativeAccepted: bundle.nativeAcceptedCommands ?? null }));
  } else {
    out.push(result('DOUBLE_COMMAND_SIDE_EFFECT', INVARIANT.NA, null, 0, 'NO_COMMAND_LEDGER'));
    out.push(result('RUNAWAY_COMMAND_SPAM', INVARIANT.NA, null, null, 'NO_COMMAND_LEDGER'));
  }

  if (bundle.samples && bundle.farmEligibleMaps) {
    const invalid = bundle.samples.filter((sample) => sample.runtimeMode === 'AUTO_FARM' &&
      sample.navigationState !== 'MOVING' && sample.supplyState !== 'IN_PROGRESS' &&
      sample.map && !bundle.farmEligibleMaps.has(sample.map) && !(bundle.transitMaps ?? new Set()).has(sample.map));
    out.push(result('ACTIVE_FARM_WITH_INVALID_MAP', invalid.length === 0 ? INVARIANT.PASS : INVARIANT.FAIL,
      invalid.length, 0, invalid.slice(0, 5).map((sample) => ({ map: sample.map, at: sample.at }))));
  } else out.push(result('ACTIVE_FARM_WITH_INVALID_MAP', INVARIANT.NA, null, 0,
    bundle.farmEligibleMaps ? 'NO_STATE_SAMPLES' : 'FARM_ELIGIBILITY_UNAVAILABLE'));

  if (bundle.staleEvents !== undefined)
    out.push(result('STALE_EVENT_ACCEPTED_AS_CURRENT', bundle.staleEvents === 0 ? INVARIANT.PASS : INVARIANT.FAIL, bundle.staleEvents, 0));
  else out.push(result('STALE_EVENT_ACCEPTED_AS_CURRENT', INVARIANT.NA, null, 0, 'EVENT_WINDOW_NOT_OPENED'));

  if (bundle.retry) {
    const failures = [];
    for (const cycle of bundle.retry.deathCycles ?? [])
      if (bundle.retry.maxAttempts !== null && cycle.respawnAttempts > bundle.retry.maxAttempts) failures.push({ kind: 'RESPAWN', cycle });
    for (const entry of bundle.retry.reacquiredDuringExclusion ?? []) failures.push({ kind: 'REACQUIRED_DURING_EXCLUSION', entry });
    if (bundle.retry.supplyStarts !== undefined && bundle.retry.maxAttempts !== null &&
        bundle.retry.supplyStarts > bundle.retry.maxAttempts * Math.max(1, bundle.retry.supplyCompletions + 1))
      failures.push({ kind: 'SUPPLY', starts: bundle.retry.supplyStarts });
    out.push(result('UNBOUNDED_RETRY_LOOP', failures.length === 0 ? INVARIANT.PASS : INVARIANT.FAIL, failures.length, 0, failures));
  } else out.push(result('UNBOUNDED_RETRY_LOOP', INVARIANT.NA, null, 0, 'RETRY_EVIDENCE_NOT_COLLECTED'));

  return out;
}

export function invariantSummary(results = []) {
  return {
    total: results.length,
    pass: results.filter((entry) => entry.status === INVARIANT.PASS).length,
    fail: results.filter((entry) => entry.status === INVARIANT.FAIL).length,
    notApplicable: results.filter((entry) => entry.status === INVARIANT.NA).length,
    failures: results.filter((entry) => entry.status === INVARIANT.FAIL).map((entry) => entry.id),
  };
}

// NO_PROGRESS recovery timing from observation times (poll-granular). A target
// dropped for NO_PROGRESS must not be acquired again inside its exclusion window.
export function reacquisitionDuringExclusion(events = [], policy = {}, toleranceMs = 1500) {
  const exclusionMs = policy.noProgressExclusionMs;
  const otherMs = policy.otherExclusionMs;
  if (!Number.isFinite(exclusionMs) || !Number.isFinite(otherMs)) return { available: false, violations: [] };
  const invalidated = new Map();
  const violations = [];
  for (const event of events) {
    if (event.name === 'AUTO_FARM_TARGET_INVALIDATED' && Number.isFinite(event.observedAt)) {
      invalidated.set(event.targetId, { at: event.observedAt, reason: event.reason,
        windowMs: event.reason === 'NO_PROGRESS' ? exclusionMs : otherMs });
      continue;
    }
    if (event.name === 'AUTO_FARM_TARGET' && invalidated.has(event.targetId) && Number.isFinite(event.observedAt)) {
      const entry = invalidated.get(event.targetId);
      if (event.observedAt - entry.at + toleranceMs < entry.windowMs)
        violations.push({ targetId: event.targetId, reason: entry.reason, afterMs: event.observedAt - entry.at, windowMs: entry.windowMs });
      invalidated.delete(event.targetId);
    }
  }
  return { available: true, violations };
}

// NO_PROGRESS must not fire earlier than the policy ceiling after engagement.
export function noProgressTiming(events = [], policy = {}, toleranceMs = 1500) {
  const ceiling = policy.noProgressDefaultMs;
  if (!Number.isFinite(ceiling)) return { available: false, early: [], observed: [] };
  const started = new Map();
  const observed = [];
  const early = [];
  for (const event of events) {
    if ((event.name === 'AUTO_FARM_TARGET' || event.name === 'AUTO_FARM_ATTACK') && !started.has(event.targetId))
      started.set(event.targetId, event.observedAt);
    if (event.name === 'AUTO_FARM_HIT') started.set(event.targetId, event.observedAt);
    if (event.name === 'AUTO_FARM_TARGET_INVALIDATED' && event.reason === 'NO_PROGRESS') {
      const since = started.get(event.targetId);
      const elapsed = Number.isFinite(since) && Number.isFinite(event.observedAt) ? event.observedAt - since : null;
      observed.push({ targetId: event.targetId, elapsedMs: elapsed });
      if (elapsed !== null && elapsed + toleranceMs < ceiling) early.push({ targetId: event.targetId, elapsedMs: elapsed, ceilingMs: ceiling });
      started.delete(event.targetId);
    }
    if (['AUTO_FARM_TARGET_LOST', 'AUTO_FARM_KILL'].includes(event.name)) started.delete(event.targetId);
  }
  return { available: true, ceilingMs: ceiling, observed, early };
}
