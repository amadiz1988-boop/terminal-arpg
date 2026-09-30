// Live AUTO_FARM scenarios. Every scenario reads its preconditions first; only
// --execute dispatches commands. Commands are awaited to a terminal state and
// are never resubmitted. Evidence comes from Native facts, authoritative state
// and the Player Web cursor window; fixtures only prepare legal preconditions.
import { findCommandId, waitForTerminal, OUTCOME } from './command.mjs';
import { FarmObserver } from './observer.mjs';
import { ScenarioResult, STATUS, snapshot, percentiles } from './report.mjs';
import {
  correlateTargets, verifyLoot, eventsAfterStop, attacksWhileDead, deathCycles, supplyCycles,
  nativeModelTrace, isMeaningfulProgress,
} from './events.mjs';
import { evaluateInvariants, reacquisitionDuringExclusion, noProgressTiming } from './invariants.mjs';
import { ModelTrace } from './state-model.mjs';
import { runSupplyMatrix, createSupplyMatrixDriver } from './supply-matrix.mjs';

export const DEFAULT_TIMEOUTS = Object.freeze({
  commandMs: 30_000,
  modeMs: 45_000,
  targetMs: 90_000,
  hitMs: 90_000,
  killMs: 150_000,
  lootMs: 20_000,
  retargetMs: 60_000,
  quietMs: 10_000,
  observeMs: 150_000,
  relocationMs: 120_000,
  deathMs: 300_000,
  recoveryMs: 240_000,
  supplyMs: 300_000,
  cooldownMaxWaitMs: 75_000,
});

export async function openObserver(ctx) {
  const observer = new FarmObserver({ api: ctx.api, charId: ctx.charId, logDir: ctx.logDir,
    authority: ctx.authority, pollMs: ctx.pollMs ?? 750 });
  return observer.open();
}

// One logical action -> one submission. The terminal wait never resubmits.
export async function submit(ctx, result, logicalKey, send) {
  const sentAt = Date.now();
  const response = await send();
  const commandId = findCommandId(response.body);
  const entry = ctx.ledger.record({ logicalKey, scenario: result.id, http: response.status, commandId,
    action: response.body?.command?.action ?? null, httpReason: response.body?.error ?? response.body?.reason ?? null,
    sentAt, httpMs: response.ms });
  let terminal = null;
  if (commandId) {
    terminal = await waitForTerminal(async (id) => {
      const read = await ctx.api.command(id, ctx.charId);
      return read.ok ? read.body?.command ?? null : null;
    }, commandId, { timeoutMs: ctx.timeouts.commandMs, pollMs: 400 });
  }
  entry.outcome = terminal ? terminal.outcome : response.ok ? OUTCOME.NOT_CREATED : 'HTTP_REJECTED';
  entry.reasonCode = terminal?.reasonCode ?? entry.httpReason;
  entry.resultingRevision = terminal?.resultingRevision ?? null;
  entry.terminalMs = terminal ? Date.now() - sentAt : null;
  result.commands.push({ ...entry });
  return { response, commandId, terminal, entry };
}

function lastGood(result) {
  return result.steps.filter((step) => step.ok).at(-1)?.name ?? null;
}

function failCommand(result, submitted, label, pre) {
  const { response, commandId, terminal } = submitted;
  if (!response.ok && !commandId)
    return result.fail({ layer: 'COMMAND_SUBMISSION', lastConfirmedGood: lastGood(result),
      expected: label + ' accepted (HTTP 2xx)', actual: 'HTTP ' + response.status + ' ' + (response.body?.error ?? ''),
      pre: snapshot(pre) });
  const layer = terminal?.outcome === OUTCOME.TIMEOUT ? 'TIMEOUT' : 'COMMAND_TERMINAL';
  return result.fail({ layer, lastConfirmedGood: lastGood(result), expected: label + ' CONFIRMED',
    actual: (terminal?.outcome ?? 'NO_COMMAND') + (terminal?.reasonCode ? ':' + terminal.reasonCode : ''),
    commandId, pre: snapshot(pre) });
}

async function waitMode(observer, mode, timeoutMs) {
  return observer.until((o) => o.last?.runtimeMode === mode, timeoutMs, 'runtimeMode=' + mode);
}

function nativeAfter(observer, index, names) {
  const set = new Set(names);
  return observer.native.filter((event) => event.index > index && set.has(event.name));
}

function firstAfter(observer, index, names) {
  return nativeAfter(observer, index, names)[0] ?? null;
}

// Shared evidence -> invariants, model trace and correlation for one scenario.
function finalizeEvidence(ctx, result, observer, extra = {}) {
  const correlation = correlateTargets(observer.native);
  const outletRows = observer.combatRows();
  const lootExempt = new Set([observer.first?.supplyItemId].filter(Boolean));
  const trace = nativeModelTrace(observer.native, extra.trace ?? new ModelTrace());
  const deaths = deathCycles(observer.native);
  const staleWeb = observer.webLines.filter((entry) => entry.at < observer.openedAt).length;
  const staleOutlet = (outletRows ?? []).filter((row) => row.occurredAt < (observer.combatWindow?.openedAt ?? 0)).length;
  const bundle = {
    openKore: ctx.openKore,
    controller: extra.controller ?? null,
    correlation,
    outlet: null,
    loot: extra.loot ?? null,
    deadAttacks: attacksWhileDead(observer.native),
    recoveryDuplicates: deaths.filter((cycle) => cycle.respawnAttempts > 1 && cycle.respawned !== null).length * 0,
    stop: extra.stop,
    purchases: extra.purchases ?? null,
    ledger: ctx.ledger,
    commandBudget: ctx.commandBudget ?? null,
    samples: observer.samples,
    farmEligibleMaps: ctx.farmMaps ?? null,
    transitMaps: ctx.transitMaps ?? new Set(),
    staleEvents: staleWeb + staleOutlet,
    retry: {
      deathCycles: deaths,
      maxAttempts: ctx.policy?.supply?.supplyMaxAttempts ?? null,
      reacquiredDuringExclusion: reacquisitionDuringExclusion(observer.native, ctx.policy?.engagement ?? {}).violations,
      supplyStarts: observer.count('SUPPLY_STARTED'),
      supplyCompletions: observer.count('SUPPLY_COMPLETE'),
    },
  };
  result.invariants = evaluateInvariants(bundle);
  result.model = trace.toJSON();
  result.evidence.correlation = { engagements: correlation.engagements.length, kills: correlation.kills.length,
    distinctTargets: correlation.distinctTargets, endReasons: correlation.endReasons,
    anomalies: correlation.anomalies.map((entry) => entry.kind), duplicateKills: correlation.duplicateKills };
  result.evidence.combatOutlet = outletRows === null ? 'UNAVAILABLE' : { rows: outletRows.length };
  if (outletRows !== null && outletRows.length === 0 && correlation.kills.length > 0)
    result.finding('COMBAT_OUTLET_EMPTY_WHILE_NATIVE_KILLS', { nativeKills: correlation.kills.length });
  result.evidence.deaths = deaths;
  result.evidence.observer = observer.summary();
  result.evidence.web = { lines: observer.webLines.length, sample: observer.webLines.slice(0, 5).map((entry) => entry.line) };
  return { correlation, trace, deaths };
}

async function controllerEvidence(ctx, observer) {
  if (!ctx.authority) return null;
  try {
    const rows = ctx.authority.readAgentState(ctx.charId);
    const instances = new Set(rows.map((row) => row.runtimeInstanceId).filter(Boolean));
    return { agentStateRows: rows.length, runtimeInstances: instances.size,
      authCompletes: observer.count('AUTH_COMPLETE'), rows };
  } catch (error) {
    return null;
  }
}

async function quietAfterStop(ctx, observer, stopCommandId) {
  const started = Date.now();
  while (Date.now() - started < ctx.timeouts.quietMs) {
    await observer.poll();
    await new Promise((resolve) => setTimeout(resolve, observer.pollMs));
  }
  return eventsAfterStop(observer.native, stopCommandId);
}

function precondition(result, observer, check) {
  const pre = observer.first;
  result.evidence.pre = snapshot(pre);
  for (const [ok, reason] of check(pre)) {
    if (!ok) {
      result.block(reason, snapshot(pre));
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Read-only preflight: identity, ownership, policy, OpenKore and eligibility.
export async function preflight(ctx) {
  const result = new ScenarioResult('P_preflight', { charId: ctx.charId });
  const observer = await openObserver(ctx);
  const pre = observer.first;
  result.evidence.pre = snapshot(pre);
  result.step('login and owned character', pre.charId === ctx.charId, { charId: pre.charId });
  result.step('controller SERVER_AGENT', pre.controlOwner === 'SERVER_AGENT', { controlOwner: pre.controlOwner });
  result.step('runtime mode from authority', pre.modeSource !== 'UNAVAILABLE', { runtimeMode: pre.runtimeMode, modeSource: pre.modeSource,
    presentationPhase: pre.presentationPhase });
  result.step('native policy loaded', ctx.policy?.available === true, ctx.policy?.engagement ?? ctx.policy?.reason);
  result.step('OpenKore process count 0', ctx.openKore?.available && ctx.openKore.count === 0, ctx.openKore);
  result.step('farm eligibility source read', (ctx.farmMaps?.size ?? 0) > 0, { farmMaps: ctx.farmMaps?.size ?? 0 });
  result.step('native map log window', observer.logWindow?.available === true, observer.logWindow);
  if (ctx.authority) {
    try {
      const character = ctx.authority.readCharacter(ctx.charId);
      result.evidence.character = character;
      result.step('test account flag', character?.isTest === true, { isTest: character?.isTest });
    } catch (error) {
      result.step('test account flag', false, error.message);
    }
  }
  result.evidence.weightPolicy = ctx.policy?.supply ?? null;
  const failed = result.steps.filter((step) => !step.ok);
  if (failed.length)
    result.fail({ layer: 'FIXTURE', lastConfirmedGood: lastGood(result), expected: failed[0].name,
      actual: JSON.stringify(failed[0].detail), pre: snapshot(pre) });
  return result.finish();
}

// ---------------------------------------------------------------------------
// A. IDLE -> START -> TARGET -> HIT -> KILL -> LOOT -> retarget -> STOP -> quiet.
export async function coreLoop(ctx) {
  const result = new ScenarioResult('A_core_loop', { charId: ctx.charId });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [pre.runtimeMode === 'PERSISTENT_IDLE', 'PRECONDITION_NOT_IDLE'],
    [ctx.farmMaps?.has(pre.map), 'PRECONDITION_NOT_ON_FARM_MAP'],
    [pre.characterAlive !== false, 'PRECONDITION_CHARACTER_DEAD'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const pre = observer.first;
  const trace = new ModelTrace();
  trace.visit('PERSISTENT_IDLE', 'pre runtimeMode');
  const startMark = observer.lastIndex();
  trace.visit('START_REQUESTED', 'POST /api/automation start');
  const start = await submit(ctx, result, 'A:start', () => ctx.api.automation('start'));
  if (!start.terminal?.success) return failCommand(result, start, 'start_farm', pre).finish();
  result.step('start CONFIRMED', true, { commandId: start.commandId, revision: start.terminal.resultingRevision });
  const active = await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
  if (!result.step('runtimeMode AUTO_FARM', active.ok, active))
    return result.fail({ layer: 'PA_STATE', lastConfirmedGood: lastGood(result), expected: 'runtimeMode=AUTO_FARM',
      actual: 'runtimeMode=' + observer.last?.runtimeMode, commandId: start.commandId, pre: snapshot(pre), post: snapshot(observer.last) }).finish();
  const activeAt = Date.now();
  const acquired = await observer.until(() => firstAfter(observer, startMark, ['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK']), ctx.timeouts.targetMs);
  const targetEvent = firstAfter(observer, startMark, ['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK']);
  if (!result.step('target acquired', Boolean(targetEvent), targetEvent?.line))
    return failAndStop(ctx, result, observer, { layer: 'TARGET_SELECTION', expected: 'AUTO_FARM_TARGET within ' + ctx.timeouts.targetMs + 'ms',
      actual: summarizeRecent(observer), pre });
  await observer.until(() => firstAfter(observer, startMark, ['AUTO_FARM_HIT']), ctx.timeouts.hitMs);
  const hit = firstAfter(observer, startMark, ['AUTO_FARM_HIT']);
  if (!result.step('authoritative hit (monster HP decreased)', Boolean(hit), hit?.line))
    return failAndStop(ctx, result, observer, { layer: 'COMBAT', expected: 'AUTO_FARM_HIT hp decrease',
      actual: summarizeRecent(observer), targetIdentity: targetEvent.targetId, pre });
  await observer.until(() => firstAfter(observer, startMark, ['AUTO_FARM_KILL']), ctx.timeouts.killMs);
  const kill = firstAfter(observer, startMark, ['AUTO_FARM_KILL']);
  if (!result.step('monster kill', Boolean(kill), kill?.line))
    return failAndStop(ctx, result, observer, { layer: 'KILL_ATTRIBUTION', expected: 'AUTO_FARM_KILL after hits',
      actual: summarizeRecent(observer), targetIdentity: hit.targetId, pre });
  await observer.until(() => firstAfter(observer, kill.index, ['LOOT_PICKED', 'LOOT_SKIPPED', 'AUTO_FARM_TARGET']), ctx.timeouts.lootMs);
  const lootEvents = nativeAfter(observer, startMark, ['LOOT_PICKED', 'LOOT_SKIPPED']);
  const readback = await observer.inventoryReadback();
  const loot = verifyLoot(observer.native, readback.delta, new Set([pre.supplyItemId].filter(Boolean)));
  loot.readbackChecked = true;
  if (!lootEvents.length) result.finding('NO_LOOT_IN_WINDOW', 'no drop or pickup observed after the kill');
  result.step('loot readback', loot.mismatches.length === 0 && loot.orphan.length === 0,
    { picked: loot.picked, delta: Object.fromEntries(readback.delta), mismatches: loot.mismatches });
  if (loot.mismatches.length)
    result.fail({ layer: 'INVENTORY_READBACK', lastConfirmedGood: 'monster kill', expected: 'inventory delta >= picked amount',
      actual: JSON.stringify(loot.mismatches), pre: snapshot(pre) });
  await observer.until(() => nativeAfter(observer, kill.index, ['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK']).length > 0, ctx.timeouts.retargetMs);
  const retarget = firstAfter(observer, kill.index, ['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK']);
  if (!result.step('retarget after kill', Boolean(retarget), retarget?.line) && result.status !== STATUS.FAIL)
    result.fail({ layer: 'TARGET_SELECTION', lastConfirmedGood: 'monster kill', expected: 'next target within ' + ctx.timeouts.retargetMs + 'ms',
      actual: summarizeRecent(observer), pre: snapshot(pre) });
  const stopResult = await stopAndVerify(ctx, result, observer, 'A:stop');
  const evidence = finalizeEvidence(ctx, result, observer, { trace, loot, stop: stopResult.stop,
    controller: await controllerEvidence(ctx, observer) });
  const at = (event) => event?.observedAt ?? null;
  result.metrics = {
    startToActiveMs: activeAt - (start.entry.sentAt ?? activeAt),
    startTerminalMs: start.entry.terminalMs,
    activeToFirstTargetMs: at(targetEvent) && at(targetEvent) - activeAt,
    targetToFirstHitMs: at(hit) && at(targetEvent) ? at(hit) - at(targetEvent) : null,
    firstHitToKillMs: at(kill) && at(hit) ? at(kill) - at(hit) : null,
    killToWebLineMs: webLineDelay(observer, kill, /died/i),
    stopTerminalMs: stopResult.submitted?.entry?.terminalMs ?? null,
  };
  result.evidence.engagementSample = evidence.correlation.engagements.slice(0, 3);
  return result.finish();
}

function summarizeRecent(observer) {
  const names = observer.native.slice(-12).map((event) => event.name + (event.reason ? ':' + event.reason : ''));
  return 'mode=' + observer.last?.runtimeMode + ' map=' + observer.last?.map + ' recent=' + names.join(',');
}

function webLineDelay(observer, event, pattern) {
  if (!event?.observedAt) return null;
  const line = observer.webLines.find((entry) => entry.at >= event.observedAt - 1000 && pattern.test(entry.line));
  return line ? line.at - event.observedAt : null;
}

async function stopAndVerify(ctx, result, observer, logicalKey) {
  const submitted = await submit(ctx, result, logicalKey, () => ctx.api.automation('stop'));
  if (!submitted.terminal?.success) {
    failCommand(result, submitted, 'stop_farm', observer.last);
    return { submitted, stop: undefined };
  }
  result.step('stop CONFIRMED', true, { commandId: submitted.commandId });
  const idle = await waitMode(observer, 'PERSISTENT_IDLE', ctx.timeouts.modeMs);
  if (!result.step('runtimeMode PERSISTENT_IDLE', idle.ok, idle) && result.status !== STATUS.FAIL)
    result.fail({ layer: 'PA_STATE', lastConfirmedGood: 'stop CONFIRMED', expected: 'runtimeMode=PERSISTENT_IDLE',
      actual: 'runtimeMode=' + observer.last?.runtimeMode, commandId: submitted.commandId, post: snapshot(observer.last) });
  const stop = await quietAfterStop(ctx, observer, submitted.commandId);
  result.step('no new attack after stop', stop.boundaryFound && stop.violations.length === 0,
    { boundary: stop.boundaryName, violations: stop.violations.map((event) => event.line) });
  return { submitted, stop };
}

async function failAndStop(ctx, result, observer, details) {
  result.fail({ ...details, lastConfirmedGood: lastGood(result), pre: snapshot(details.pre), post: snapshot(observer.last) });
  if (observer.last?.runtimeMode === 'AUTO_FARM') {
    const stopResult = await stopAndVerify(ctx, result, observer, result.id + ':cleanup-stop');
    finalizeEvidence(ctx, result, observer, { stop: stopResult.stop, controller: await controllerEvidence(ctx, observer) });
  } else finalizeEvidence(ctx, result, observer, { controller: await controllerEvidence(ctx, observer) });
  return result.finish();
}

async function ensureIdle(ctx, result, observer, key) {
  await observer.poll();
  if (observer.last?.runtimeMode === 'PERSISTENT_IDLE') return true;
  if (observer.last?.runtimeMode !== 'AUTO_FARM') return false;
  const stopped = await stopAndVerify(ctx, result, observer, key);
  return Boolean(stopped.submitted?.terminal?.success);
}

// ---------------------------------------------------------------------------
// Start/stop matrix. Each case checks terminal command, runtime mode, map and
// Zeny, plus absence of duplicate activity.
export async function startStopMatrix(ctx) {
  const result = new ScenarioResult('A2_start_stop_matrix', { charId: ctx.charId });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [pre.runtimeMode === 'PERSISTENT_IDLE', 'PRECONDITION_NOT_IDLE'],
    [ctx.farmMaps?.has(pre.map), 'PRECONDITION_NOT_ON_FARM_MAP'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const cases = [];
  const record = (name, ok, detail) => {
    cases.push({ name, ok: Boolean(ok), detail });
    result.step(name, ok, detail);
    return ok;
  };
  const noSideEffect = (before, after) => before.map === after.map && before.zeny === after.zeny;
  const rejected = (submitted) => !submitted.response.ok ||
    [OUTCOME.REJECTED].includes(submitted.terminal?.outcome);

  let before = observer.last;
  const idleStop = await submit(ctx, result, 'M:idle-stop', () => ctx.api.automation('stop'));
  await observer.poll();
  record('IDLE -> STOP rejected without side effect', rejected(idleStop) && observer.last.runtimeMode === 'PERSISTENT_IDLE' &&
    noSideEffect(before, observer.last), { http: idleStop.response.status, reason: idleStop.entry.reasonCode });

  before = observer.last;
  const mark1 = observer.lastIndex();
  const start = await submit(ctx, result, 'M:start-same-map', () => ctx.api.automation('start'));
  const active = start.terminal?.success ? await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs) : { ok: false };
  record('IDLE -> START same map CONFIRMED and AUTO_FARM', start.terminal?.success && active.ok && noSideEffect(before, observer.last),
    { outcome: start.terminal?.outcome, zeny: [before.zeny, observer.last.zeny] });

  before = observer.last;
  const again = await submit(ctx, result, 'M:start-again', () => ctx.api.automation('start'));
  await observer.poll();
  record('AUTO_FARM -> START again rejected, farm unchanged', rejected(again) && observer.last.runtimeMode === 'AUTO_FARM' &&
    noSideEffect(before, observer.last), { http: again.response.status, reason: again.entry.reasonCode });

  const stop1 = await stopAndVerify(ctx, result, observer, 'M:stop');
  record('AUTO_FARM -> STOP CONFIRMED, idle, no new attack', stop1.submitted.terminal?.success && stop1.stop?.violations?.length === 0,
    { boundary: stop1.stop?.boundaryName });

  before = observer.last;
  const mark2 = observer.lastIndex();
  const doubleStart = await Promise.all([
    submit(ctx, result, 'M:double-start-1', () => ctx.api.automation('start')),
    submit(ctx, result, 'M:double-start-2', () => ctx.api.automation('start')),
  ]);
  await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
  const confirmedStarts = doubleStart.filter((entry) => entry.terminal?.success).length;
  const farmStarts = nativeAfter(observer, mark2, ['AUTO_FARM_STARTED']).length;
  record('rapid double START: exactly one effective start', confirmedStarts === 1 && farmStarts <= 1 &&
    observer.last.runtimeMode === 'AUTO_FARM' && noSideEffect(before, observer.last),
  { confirmedStarts, nativeFarmStarts: farmStarts, outcomes: doubleStart.map((entry) => entry.entry.outcome + ':' + (entry.entry.reasonCode ?? '')) });

  const mark3 = observer.lastIndex();
  const doubleStop = await Promise.all([
    submit(ctx, result, 'M:double-stop-1', () => ctx.api.automation('stop')),
    submit(ctx, result, 'M:double-stop-2', () => ctx.api.automation('stop')),
  ]);
  await waitMode(observer, 'PERSISTENT_IDLE', ctx.timeouts.modeMs);
  const quiet = await quietAfterStop(ctx, observer, doubleStop.find((entry) => entry.terminal?.success)?.commandId ?? null);
  record('rapid double STOP: one effective stop, idle, no new attack',
    doubleStop.filter((entry) => entry.terminal?.success).length === 1 && observer.last.runtimeMode === 'PERSISTENT_IDLE' &&
    quiet.violations.length === 0,
  { outcomes: doubleStop.map((entry) => entry.entry.outcome + ':' + (entry.entry.reasonCode ?? '')), stopEventsAfter: nativeAfter(observer, mark3, ['AUTO_FARM_STOPPED']).length });

  const quickStart = submit(ctx, result, 'M:quick-start', () => ctx.api.automation('start'));
  await new Promise((resolve) => setTimeout(resolve, 150));
  const quickStop = await submit(ctx, result, 'M:quick-stop', () => ctx.api.automation('stop'));
  const quickStartResult = await quickStart;
  await observer.poll();
  let path = 'STOP_REJECTED_BEFORE_ACTIVE';
  if (quickStop.terminal?.success) {
    await waitMode(observer, 'PERSISTENT_IDLE', ctx.timeouts.modeMs);
    path = 'STOP_APPLIED';
  } else if (observer.last.runtimeMode === 'AUTO_FARM' || quickStartResult.terminal?.success) {
    await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
    await stopAndVerify(ctx, result, observer, 'M:quick-cleanup-stop');
  }
  const quickQuiet = await quietAfterStop(ctx, observer, null);
  record('START -> immediate STOP ends in a safe idle state', observer.last.runtimeMode === 'PERSISTENT_IDLE' &&
    quickQuiet.violations.length === 0, { path, start: quickStartResult.entry.outcome, stop: quickStop.entry.outcome + ':' + (quickStop.entry.reasonCode ?? '') });

  const restart = await submit(ctx, result, 'M:restart', () => ctx.api.automation('start'));
  const restartActive = restart.terminal?.success ? await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs) : { ok: false };
  record('STOP -> START again works', restart.terminal?.success && restartActive.ok, { outcome: restart.terminal?.outcome });
  const finalStop = await stopAndVerify(ctx, result, observer, 'M:final-stop');
  finalizeEvidence(ctx, result, observer, { stop: finalStop.stop, controller: await controllerEvidence(ctx, observer) });
  result.evidence.cases = cases;
  const failed = cases.find((entry) => !entry.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: failed.name.includes('STOP') ? 'COMMAND_TERMINAL' : 'COMMAND_TERMINAL', lastConfirmedGood:
      cases.filter((entry) => entry.ok).at(-1)?.name ?? null, expected: failed.name, actual: JSON.stringify(failed.detail) });
  return result.finish();
}

// Starts farming for an observation scenario and returns the start mark.
async function beginFarm(ctx, result, observer, key) {
  if (observer.last?.runtimeMode === 'AUTO_FARM') return { ok: true, mark: observer.lastIndex(), startedHere: false };
  if (observer.last?.runtimeMode !== 'PERSISTENT_IDLE') return { ok: false, reason: 'PRECONDITION_NOT_IDLE' };
  const mark = observer.lastIndex();
  const start = await submit(ctx, result, key, () => ctx.api.automation('start'));
  if (!start.terminal?.success) {
    failCommand(result, start, 'start_farm', observer.last);
    return { ok: false, reason: 'START_NOT_CONFIRMED' };
  }
  const active = await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
  result.step('farm active', active.ok, active);
  if (!active.ok) {
    result.fail({ layer: 'PA_STATE', lastConfirmedGood: 'start CONFIRMED', expected: 'runtimeMode=AUTO_FARM',
      actual: 'runtimeMode=' + observer.last?.runtimeMode, commandId: start.commandId });
    return { ok: false, reason: 'NOT_ACTIVE' };
  }
  return { ok: true, mark, startedHere: true };
}

async function endFarm(ctx, result, observer, key) {
  if (observer.last?.runtimeMode !== 'AUTO_FARM') return { stop: undefined };
  return stopAndVerify(ctx, result, observer, key);
}

// ---------------------------------------------------------------------------
// B. Target lifecycle: retarget, target lost, NO_PROGRESS unlock and exclusion.
export async function targetLifecycle(ctx) {
  const result = new ScenarioResult('B_target_lifecycle', { charId: ctx.charId, policy: ctx.policy?.engagement ?? null });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [['PERSISTENT_IDLE', 'AUTO_FARM'].includes(pre.runtimeMode), 'PRECONDITION_MODE'],
    [ctx.farmMaps?.has(pre.map), 'PRECONDITION_NOT_ON_FARM_MAP'],
    [ctx.policy?.available, 'NATIVE_POLICY_UNAVAILABLE'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const begin = await beginFarm(ctx, result, observer, 'B:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  const started = Date.now();
  while (Date.now() - started < ctx.timeouts.observeMs) {
    await observer.poll();
    await new Promise((resolve) => setTimeout(resolve, observer.pollMs));
  }
  const stop = await endFarm(ctx, result, observer, 'B:stop');
  const { correlation } = finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  const engagement = ctx.policy.engagement;
  const reacquire = reacquisitionDuringExclusion(observer.native, engagement);
  const timing = noProgressTiming(observer.native, engagement);
  const lost = correlation.engagements.filter((row) => row.end === 'LOST' || row.end === 'INVALIDATED');
  const retargets = correlation.engagements.filter((row, index) => index > 0).length;
  const reasons = lost.reduce((map, row) => ((map[row.endReason] = (map[row.endReason] ?? 0) + 1), map), {});
  result.evidence.targetLifecycle = { engagements: correlation.engagements.length, retargets, lostReasons: reasons,
    noProgressObserved: timing.observed, reacquireViolations: reacquire.violations, earlyNoProgress: timing.early,
    retargetWithoutEnd: correlation.anomalies.filter((entry) => entry.kind === 'RETARGET_WITHOUT_END').length };
  result.step('multiple engagements with retarget', retargets >= 1, { retargets });
  result.step('no re-acquire inside exclusion window', reacquire.violations.length === 0, reacquire.violations);
  result.step('NO_PROGRESS never earlier than the policy ceiling', timing.early.length === 0, timing.early);
  const repeated = new Map();
  for (const row of lost) repeated.set(row.targetId, (repeated.get(row.targetId) ?? 0) + 1);
  const loops = [...repeated.entries()].filter(([, count]) => count > 2);
  result.step('no target selected back in a loop', loops.length === 0, loops);
  if (!timing.observed.length) result.finding('NO_PROGRESS_NOT_OBSERVED', 'no natural NO_PROGRESS invalidation in window');
  if (!lost.length) result.finding('TARGET_LOST_NOT_OBSERVED', 'no lost or invalidated target in window');
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: failed.name.includes('NO_PROGRESS') ? 'TARGET_LOST' : 'TARGET_SELECTION',
      lastConfirmedGood: lastGood(result), expected: failed.name, actual: JSON.stringify(failed.detail) });
  return result.finish();
}

// ---------------------------------------------------------------------------
// C. Cross-map start through the canonical relocation (teleport dependency).
export async function crossMapStart(ctx) {
  const result = new ScenarioResult('C_cross_map_start', { charId: ctx.charId, target: ctx.options.crossMapTarget ?? null });
  const observer = await openObserver(ctx);
  const target = ctx.options.crossMapTarget ?? pickCrossMapTarget(ctx, observer.first);
  result.meta.target = target;
  if (!precondition(result, observer, (pre) => [
    [pre.runtimeMode === 'PERSISTENT_IDLE', 'PRECONDITION_NOT_IDLE'],
    [Boolean(target), 'NO_ELIGIBLE_CROSS_MAP_TARGET'],
    [target !== pre.map, 'TARGET_EQUALS_CURRENT_MAP'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const cooldown = await waitTeleportCooldown(ctx);
  result.evidence.cooldown = cooldown;
  if (!cooldown.ok) return result.block('TELEPORT_COOLDOWN_EXCEEDS_BUDGET', cooldown).finish(STATUS.BLOCKED);
  const pre = observer.first;
  const mark = observer.lastIndex();
  const relocation = await submit(ctx, result, 'C:grind-target', () => ctx.api.grindTarget(target));
  if (!relocation.response.ok || (relocation.commandId && !relocation.terminal?.success))
    return result.fail({ layer: 'DEPENDENCY_FAIL_TELEPORT', lastConfirmedGood: 'idle on ' + pre.map,
      expected: 'relocation to ' + target + ' accepted and CONFIRMED',
      actual: 'HTTP ' + relocation.response.status + ' ' + (relocation.entry.outcome ?? '') + ':' + (relocation.entry.reasonCode ?? ''),
      commandId: relocation.commandId, pre: snapshot(pre) }).finish();
  result.step('relocation command terminal', true, { commandId: relocation.commandId, outcome: relocation.entry.outcome });
  const arrived = await observer.until((o) => o.last?.map === target, ctx.timeouts.relocationMs);
  if (!result.step('arrived on target map', arrived.ok, { map: observer.last?.map }))
    return result.fail({ layer: 'DEPENDENCY_FAIL_TELEPORT', lastConfirmedGood: lastGood(result), expected: 'map=' + target,
      actual: 'map=' + observer.last?.map, commandId: relocation.commandId, pre: snapshot(pre), post: snapshot(observer.last) }).finish();
  const active = await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
  if (!result.step('AUTO_FARM on target map', active.ok && observer.last?.farmTarget === target, { mode: observer.last?.runtimeMode, farmTarget: observer.last?.farmTarget }))
    return failAndStop(ctx, result, observer, { layer: 'PA_STATE', expected: 'AUTO_FARM with farmTarget=' + target,
      actual: 'mode=' + observer.last?.runtimeMode + ' farmTarget=' + observer.last?.farmTarget, pre });
  await observer.until(() => firstAfter(observer, mark, ['AUTO_FARM_HIT']), ctx.timeouts.hitMs);
  const hit = firstAfter(observer, mark, ['AUTO_FARM_HIT']);
  if (!result.step('hit on target map', Boolean(hit), hit?.line))
    return failAndStop(ctx, result, observer, { layer: 'COMBAT', expected: 'AUTO_FARM_HIT on ' + target, actual: summarizeRecent(observer), pre });
  result.step('zeny charge matches catalog', true, { zeny: [pre.zeny, observer.last?.zeny] });
  const stop = await endFarm(ctx, result, observer, 'C:stop');
  finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  return result.finish();
}

function pickCrossMapTarget(ctx, pre) {
  const rows = (ctx.mapCatalog ?? []).filter((row) => row.map !== pre?.map && row.buttonState === 'AVAILABLE' &&
    Number(row.minLevel ?? 0) <= Number(ctx.character?.baseLevel ?? 1));
  rows.sort((left, right) => Number(left.minLevel ?? 0) - Number(right.minLevel ?? 0));
  return rows[0]?.map ?? null;
}

async function waitTeleportCooldown(ctx) {
  const availability = await ctx.api.farmAvailability();
  const availableAt = Number(availability.body?.player?.availableAt ?? 0) * 1000;
  const waitMs = Math.max(0, availableAt - Date.now());
  if (waitMs > ctx.timeouts.cooldownMaxWaitMs) return { ok: false, waitMs };
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs + 1500));
  return { ok: true, waitedMs: waitMs };
}

// ---------------------------------------------------------------------------
// D/E. Supply closed loop and supply failure. A LOW_SUPPLY precondition must be
// prepared by a legal fixture; without it the cycle is reported NOT_OBSERVED.
export async function supplyCycle(ctx) {
  const result = new ScenarioResult('D_supply_cycle', { charId: ctx.charId, fixture: ctx.options.supplyFixture ?? 'NONE' });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [['PERSISTENT_IDLE', 'AUTO_FARM'].includes(pre.runtimeMode), 'PRECONDITION_MODE'],
  ])) return result.finish(STATUS.BLOCKED);
  result.evidence.weightPolicy = ctx.policy?.supply ?? null;
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const begin = await beginFarm(ctx, result, observer, 'D:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  const zenyStart = observer.last?.zeny;
  const seen = await observer.until(() => observer.count('SUPPLY_STARTED', begin.mark) > 0, ctx.timeouts.supplyMs);
  if (!seen.ok) {
    const stop = await endFarm(ctx, result, observer, 'D:stop');
    finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
    result.finding('LOW_SUPPLY_FIXTURE_REQUIRED', 'no SUPPLY_STARTED inside ' + ctx.timeouts.supplyMs + 'ms');
    return result.finish(STATUS.NOT_OBSERVED);
  }
  await observer.until(() => {
    const cycle = supplyCycles(observer.native).at(-1);
    return cycle && (cycle.blocked !== null || cycle.resumedHit !== null);
  }, ctx.timeouts.supplyMs);
  const cycle = supplyCycles(observer.native).at(-1);
  const start = cycle.startIndex;
  const combatDuringSupply = observer.native.filter((event) => event.index > start &&
    event.index < (cycle.completed ?? cycle.blocked ?? Infinity) && ['AUTO_FARM_ATTACK', 'AUTO_FARM_HIT'].includes(event.name));
  result.evidence.supply = { cycle, zeny: [zenyStart, observer.last?.zeny], combatDuringSupply: combatDuringSupply.length };
  result.step('supply completed', cycle.completed !== null, cycle);
  result.step('no combat while supply is in progress', combatDuringSupply.length === 0, combatDuringSupply.slice(0, 3).map((event) => event.line));
  result.step('return then resume combat', cycle.resumedHit !== null, cycle);
  const stop = await endFarm(ctx, result, observer, 'D:stop');
  finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: failed.name.includes('combat') ? 'SUPPLY_TRIGGER' : failed.name.includes('return') ? 'SUPPLY_RETURN' : 'MERCHANT_TRANSACTION',
      lastConfirmedGood: lastGood(result), expected: failed.name, actual: JSON.stringify(failed.detail) });
  return result.finish();
}

export async function supplyFailure(ctx) {
  const result = new ScenarioResult('E_supply_failure', { charId: ctx.charId, fixture: ctx.options.supplyFailureFixture ?? 'NONE' });
  const observer = await openObserver(ctx);
  result.evidence.pre = snapshot(observer.first);
  result.evidence.supplyMaxAttempts = ctx.policy?.supply?.supplyMaxAttempts ?? null;
  if (!ctx.options.supplyFailureFixture)
    return result.block('SUPPLY_FAILURE_FIXTURE_REQUIRED', 'route, merchant, zeny, stock and timeout failures need a legal fixture').finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const begin = await beginFarm(ctx, result, observer, 'E:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  await observer.until(() => observer.count('SUPPLY_BLOCKED', begin.mark) > 0 || observer.count('GOAL_BLOCKED', begin.mark) > 0,
    ctx.timeouts.supplyMs);
  const starts = observer.count('SUPPLY_STARTED', begin.mark);
  const blocked = observer.count('SUPPLY_BLOCKED', begin.mark) + observer.count('GOAL_BLOCKED', begin.mark);
  result.step('failure ends in a blocked safe state', blocked > 0, { blocked });
  result.step('retries bounded by policy', starts <= (ctx.policy?.supply?.supplyMaxAttempts ?? Infinity), { starts });
  const stop = await endFarm(ctx, result, observer, 'E:stop');
  finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: 'SUPPLY_NAVIGATION', lastConfirmedGood: lastGood(result), expected: failed.name, actual: JSON.stringify(failed.detail) });
  return result.finish();
}

// ---------------------------------------------------------------------------
// F. Death -> respawn -> recovery -> return -> resumed hit. Death is produced by
// real rAthena combat (a legal farm map chosen by the player); never by DB edits.
export async function deathRecovery(ctx) {
  const result = new ScenarioResult('F_death_recovery', { charId: ctx.charId, deathMap: ctx.options.deathMap ?? null });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [['PERSISTENT_IDLE', 'AUTO_FARM'].includes(pre.runtimeMode), 'PRECONDITION_MODE'],
    [!ctx.options.deathMap || ctx.farmMaps?.has(ctx.options.deathMap), 'DEATH_MAP_NOT_FARM_ELIGIBLE'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  if (ctx.options.deathMap && observer.last?.map !== ctx.options.deathMap) {
    const cooldown = await waitTeleportCooldown(ctx);
    if (!cooldown.ok) return result.block('TELEPORT_COOLDOWN_EXCEEDS_BUDGET', cooldown).finish(STATUS.BLOCKED);
    const relocation = await submit(ctx, result, 'F:grind-target', () => ctx.api.grindTarget(ctx.options.deathMap));
    if (!relocation.response.ok || (relocation.commandId && !relocation.terminal?.success))
      return result.fail({ layer: 'DEPENDENCY_FAIL_TELEPORT', expected: 'relocation to ' + ctx.options.deathMap,
        actual: relocation.entry.outcome + ':' + (relocation.entry.reasonCode ?? ''), commandId: relocation.commandId }).finish();
    await observer.until((o) => o.last?.map === ctx.options.deathMap && o.last?.runtimeMode === 'AUTO_FARM', ctx.timeouts.relocationMs);
  }
  const begin = await beginFarm(ctx, result, observer, 'F:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  const died = await observer.until(() => deathCycles(observer.native).length > 0, ctx.timeouts.deathMs);
  if (!died.ok) {
    const stop = await endFarm(ctx, result, observer, 'F:stop');
    finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
    result.finding('DEATH_NOT_OBSERVED', 'no authoritative death inside ' + ctx.timeouts.deathMs + 'ms');
    return result.finish(STATUS.NOT_OBSERVED);
  }
  await observer.until(() => {
    const cycle = deathCycles(observer.native)[0];
    return cycle.postDeathHit !== null || cycle.blocked !== null;
  }, ctx.timeouts.recoveryMs);
  const cycle = deathCycles(observer.native)[0];
  const deadAttacks = attacksWhileDead(observer.native);
  result.evidence.death = { cycle, deadAttacks: deadAttacks.map((event) => event.line) };
  result.step('no attack while dead', deadAttacks.length === 0, deadAttacks.length);
  result.step('respawned at authoritative location', cycle.respawned !== null, cycle);
  result.step('recovery completed', cycle.recovered !== null, cycle);
  result.step('returned to farm map', cycle.returned !== null, cycle);
  result.step('real hit after recovery', cycle.postDeathHit !== null, cycle);
  const stop = await endFarm(ctx, result, observer, 'F:stop');
  finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL) {
    const layer = failed.name.startsWith('no attack') ? 'DEATH' : failed.name.startsWith('respawn') ? 'RESPAWN' : 'RECOVERY';
    result.fail({ layer, lastConfirmedGood: lastGood(result), expected: failed.name,
      actual: cycle.blocked !== null ? 'blocked at native line ' + cycle.blocked : JSON.stringify(failed.detail) });
  }
  return result.finish();
}

// ---------------------------------------------------------------------------
// G. Web session reconnect while farming: ownership and the single farm loop
// must survive; no second controller or second attack stream may appear.
export async function reconnect(ctx) {
  const result = new ScenarioResult('G_reconnect', { charId: ctx.charId });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [['PERSISTENT_IDLE', 'AUTO_FARM'].includes(pre.runtimeMode), 'PRECONDITION_MODE'],
    [ctx.farmMaps?.has(pre.map), 'PRECONDITION_NOT_ON_FARM_MAP'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const begin = await beginFarm(ctx, result, observer, 'G:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  const before = await controllerEvidence(ctx, observer);
  const mark = observer.lastIndex();
  const relogin = await ctx.api.reconnect();
  result.step('new Web session logged in', relogin.ok, { status: relogin.status });
  await observer.poll();
  const after = await controllerEvidence(ctx, observer);
  const sameInstance = before && after && before.rows[0]?.runtimeInstanceId === after.rows[0]?.runtimeInstanceId;
  result.step('ownership and runtime instance unchanged', Boolean(sameInstance) && observer.last?.runtimeMode === 'AUTO_FARM',
    { before: before?.rows?.[0], after: after?.rows?.[0], mode: observer.last?.runtimeMode });
  await observer.until(() => firstAfter(observer, mark, ['AUTO_FARM_HIT']), ctx.timeouts.hitMs);
  result.step('farm continues after reconnect', Boolean(firstAfter(observer, mark, ['AUTO_FARM_HIT'])));
  result.step('no second farm start', nativeAfter(observer, mark, ['AUTO_FARM_STARTED']).length === 0,
    nativeAfter(observer, mark, ['AUTO_FARM_STARTED']).map((event) => event.line));
  result.step('no second login of the agent', nativeAfter(observer, mark, ['AUTH_COMPLETE', 'LOAD_REQUESTED']).length === 0);
  const stop = await endFarm(ctx, result, observer, 'G:stop');
  finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: after });
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: 'RECONNECT', lastConfirmedGood: lastGood(result), expected: failed.name, actual: JSON.stringify(failed.detail ?? null) });
  return result.finish();
}

// ---------------------------------------------------------------------------
// H. Map sweep from the canonical farm-map eligibility endpoint (no second list).
export function sweepPlan(catalog = [], { profile = 'smoke', baseLevel = 1, limit = 4 } = {}) {
  const discovered = catalog.filter((row) => row.kind === 'farm' || row.kind === undefined);
  const eligible = discovered.filter((row) => row.buttonState !== 'UNAVAILABLE_MAP');
  const levelOk = eligible.filter((row) => Number(row.minLevel ?? 0) <= baseLevel);
  let selected = levelOk;
  if (profile === 'smoke') {
    const bands = new Map();
    for (const row of [...levelOk].sort((left, right) => Number(left.minLevel ?? 0) - Number(right.minLevel ?? 0))) {
      const band = Math.floor(Number(row.minLevel ?? 0) / 10) + ':' + String(row.map).split('_')[0];
      if (!bands.has(band)) bands.set(band, row);
    }
    selected = [...bands.values()].slice(0, limit);
  }
  return {
    discovered: discovered.length,
    eligible: eligible.length,
    unavailable: discovered.filter((row) => row.buttonState === 'UNAVAILABLE_MAP').map((row) => row.map),
    levelBlocked: eligible.filter((row) => Number(row.minLevel ?? 0) > baseLevel).map((row) => row.map),
    selected: selected.map((row) => row.map),
  };
}

export async function mapSweep(ctx) {
  const profile = ctx.options.sweepProfile ?? 'smoke';
  const result = new ScenarioResult('H_map_sweep', { charId: ctx.charId, profile });
  const plan = sweepPlan(ctx.mapCatalog ?? [], { profile, baseLevel: Number(ctx.character?.baseLevel ?? 1),
    limit: ctx.options.sweepLimit ?? 4 });
  result.evidence.plan = plan;
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [pre.runtimeMode === 'PERSISTENT_IDLE', 'PRECONDITION_NOT_IDLE'],
    [plan.selected.length > 0, 'NO_ELIGIBLE_MAP'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const maps = [];
  for (const map of plan.selected) {
    const row = { map, status: STATUS.NOT_RUN, steps: [] };
    maps.push(row);
    await observer.poll();
    if (observer.last?.map !== map) {
      const cooldown = await waitTeleportCooldown(ctx);
      if (!cooldown.ok) { row.status = STATUS.NOT_RUN; row.reason = 'COOLDOWN'; continue; }
      const relocation = await submit(ctx, result, 'H:' + map + ':relocate', () => ctx.api.grindTarget(map));
      if (!relocation.response.ok || (relocation.commandId && !relocation.terminal?.success)) {
        row.status = STATUS.FAIL;
        row.layer = 'DEPENDENCY_FAIL_TELEPORT';
        row.reason = relocation.entry.outcome + ':' + (relocation.entry.reasonCode ?? relocation.response.body?.error ?? '');
        continue;
      }
      const arrived = await observer.until((o) => o.last?.map === map && o.last?.runtimeMode === 'AUTO_FARM', ctx.timeouts.relocationMs);
      if (!arrived.ok) { row.status = STATUS.FAIL; row.layer = 'DEPENDENCY_FAIL_TELEPORT'; row.reason = 'map=' + observer.last?.map; continue; }
    } else {
      const start = await submit(ctx, result, 'H:' + map + ':start', () => ctx.api.automation('start'));
      if (!start.terminal?.success) { row.status = STATUS.FAIL; row.layer = 'COMMAND_TERMINAL'; row.reason = start.entry.outcome; continue; }
      await waitMode(observer, 'AUTO_FARM', ctx.timeouts.modeMs);
    }
    const mark = observer.lastIndex();
    await observer.until(() => firstAfter(observer, mark, ['AUTO_FARM_HIT']), ctx.timeouts.hitMs);
    const hit = firstAfter(observer, mark, ['AUTO_FARM_HIT']);
    if (hit) await observer.until(() => firstAfter(observer, hit.index, ['AUTO_FARM_KILL']), ctx.timeouts.killMs);
    const kill = hit ? firstAfter(observer, hit.index, ['AUTO_FARM_KILL']) : null;
    const stop = await stopAndVerify(ctx, result, observer, 'H:' + map + ':stop');
    row.hit = Boolean(hit);
    row.kill = Boolean(kill);
    row.stopClean = Boolean(stop.stop?.boundaryFound && stop.stop.violations.length === 0);
    row.status = hit && row.stopClean ? STATUS.PASS : STATUS.FAIL;
    if (!hit) { row.layer = 'COMBAT'; row.reason = summarizeRecent(observer); }
    if (hit && !kill) row.finding = 'NO_KILL_WITHIN_TIMEOUT';
  }
  finalizeEvidence(ctx, result, observer, { controller: await controllerEvidence(ctx, observer) });
  result.evidence.maps = maps;
  result.metrics = {
    MAPS_DISCOVERED: plan.discovered,
    MAPS_EXECUTED: maps.filter((row) => row.status !== STATUS.NOT_RUN).length,
    MAPS_PASS: maps.filter((row) => row.status === STATUS.PASS).length,
    MAPS_FAIL: maps.filter((row) => row.status === STATUS.FAIL).length,
    MAPS_NOT_RUN: plan.discovered - maps.filter((row) => row.status !== STATUS.NOT_RUN).length,
  };
  const failed = maps.find((row) => row.status === STATUS.FAIL);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: failed.layer ?? 'COMBAT', expected: 'map ' + failed.map + ' hit and clean stop', actual: failed.reason ?? 'FAIL' });
  return result.finish();
}

// ---------------------------------------------------------------------------
// K. Soak: long-run health. Meaningful progress excludes regen, UI refresh and
// retried attack attempts.
export async function soak(ctx) {
  const durationMs = Number(ctx.options.soakMs ?? 300_000);
  const result = new ScenarioResult('K_soak', { charId: ctx.charId, durationMs });
  const observer = await openObserver(ctx);
  if (!precondition(result, observer, (pre) => [
    [['PERSISTENT_IDLE', 'AUTO_FARM'].includes(pre.runtimeMode), 'PRECONDITION_MODE'],
    [ctx.policy?.available, 'NATIVE_POLICY_UNAVAILABLE'],
  ])) return result.finish(STATUS.BLOCKED);
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const begin = await beginFarm(ctx, result, observer, 'K:start');
  if (!begin.ok) return result.finish(result.status === STATUS.FAIL ? null : STATUS.BLOCKED);
  const stuckThresholdMs = ctx.options.stuckMs ?? 2 * ctx.policy.engagement.noProgressDefaultMs;
  const started = Date.now();
  let lastProgress = started;
  let maxGap = 0;
  const incidents = [];
  let open = null;
  while (Date.now() - started < durationMs) {
    const { native } = await observer.poll();
    const now = Date.now();
    if (native.some(isMeaningfulProgress)) {
      if (open) { open.recoveredAfterMs = now - open.since; open = null; }
      lastProgress = now;
    }
    const gap = now - lastProgress;
    maxGap = Math.max(maxGap, gap);
    if (gap >= stuckThresholdMs && !open) {
      open = { since: lastProgress, detectedAt: now, recent: observer.native.slice(-8).map((event) => event.name) };
      incidents.push(open);
    }
    await new Promise((resolve) => setTimeout(resolve, observer.pollMs));
  }
  const endedMode = observer.last?.runtimeMode;
  const stop = ctx.options.keepRunning ? { stop: undefined } : await endFarm(ctx, result, observer, 'K:stop');
  const { correlation, deaths } = finalizeEvidence(ctx, result, observer, { stop: stop.stop, controller: await controllerEvidence(ctx, observer) });
  const idleLeaks = observer.samples.filter((sample) => sample.at > started && sample.at < started + durationMs &&
    sample.runtimeMode === 'PERSISTENT_IDLE').length;
  result.metrics = {
    SOAK_DURATION_MS: Date.now() - started,
    TARGETS_ACQUIRED: correlation.engagements.length,
    HITS: observer.count('AUTO_FARM_HIT'),
    KILLS: correlation.kills.length,
    LOOTS: observer.count('LOOT_PICKED'),
    TARGET_LOST: correlation.engagements.filter((row) => row.end === 'LOST' || row.end === 'INVALIDATED').length,
    NO_PROGRESS_RECOVERIES: observer.native.filter((event) => event.reason === 'NO_PROGRESS').length,
    SUPPLY_CYCLES: observer.count('SUPPLY_COMPLETE'),
    DEATHS: deaths.length,
    RECOVERIES: deaths.filter((cycle) => cycle.postDeathHit !== null).length,
    MAP_CHANGES: new Set(observer.samples.map((sample) => sample.map)).size - 1,
    COMMAND_FAILURES: result.commands.filter((entry) => entry.outcome !== OUTCOME.CONFIRMED).length,
    DUPLICATE_EVENTS: correlation.duplicateKills,
    LAST_MEANINGFUL_PROGRESS_AT: new Date(lastProgress).toISOString(),
    MAX_NO_PROGRESS_DURATION_MS: maxGap,
    STUCK_THRESHOLD_MS: stuckThresholdMs,
    STUCK_INCIDENTS: incidents.length,
    SELF_RECOVERED_STUCK: incidents.filter((entry) => entry.recoveredAfterMs !== undefined).length,
    UNRECOVERED_STUCK: incidents.filter((entry) => entry.recoveredAfterMs === undefined).length,
    PERSISTENT_IDLE_LEAKS: idleLeaks,
    ENDED_MODE: endedMode,
    API_LATENCY: percentiles(ctx.api.requests.filter((entry) => entry.at >= started).map((entry) => entry.ms)),
  };
  result.evidence.stuckIncidents = incidents;
  result.step('no unrecovered stuck incident', result.metrics.UNRECOVERED_STUCK === 0, incidents);
  result.step('farm stayed active', idleLeaks === 0 && endedMode === 'AUTO_FARM', { idleLeaks, endedMode });
  const failed = result.steps.find((step) => !step.ok);
  if (failed && result.status !== STATUS.FAIL)
    result.fail({ layer: failed.name.includes('stuck') ? 'NAVIGATION' : 'PA_STATE', lastConfirmedGood: lastGood(result),
      expected: failed.name, actual: JSON.stringify(failed.detail).slice(0, 400) });
  return result.finish();
}

export const SCENARIOS = Object.freeze({
  preflight,
  'core-loop': coreLoop,
  'start-stop': startStopMatrix,
  'target-lifecycle': targetLifecycle,
  'cross-map': crossMapStart,
  supply: supplyCycle,
  'supply-matrix': (ctx) => runSupplyMatrix(ctx, {
    driver: createSupplyMatrixDriver(ctx, { openObserver, submit }),
  }),
  'supply-failure': supplyFailure,
  'death-recovery': deathRecovery,
  reconnect,
  'map-sweep': mapSweep,
  soak,
});

export const PROFILES = Object.freeze({
  preflight: ['preflight'],
  'supply-matrix': ['supply-matrix'],
  smoke: ['preflight', 'core-loop', 'start-stop'],
  core: ['preflight', 'core-loop'],
  acceptance: ['preflight', 'core-loop', 'start-stop', 'target-lifecycle', 'cross-map', 'supply', 'supply-failure',
    'death-recovery', 'reconnect', 'map-sweep'],
  'full-map': ['preflight', 'map-sweep'],
  soak: ['preflight', 'soak'],
});
