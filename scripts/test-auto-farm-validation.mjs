// Deterministic tests for AUTO_FARM_VALIDATION_SYSTEM_V1 (no live runtime).
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeFarmState, inventoryDelta } from './lib/player-scenario/farm/normalize.mjs';
import { classifyCommand, waitForTerminal, CommandLedger, OUTCOME, findCommandId } from './lib/player-scenario/farm/command.mjs';
import { parseEngagementPolicy, parseSupplyPolicy } from './lib/player-scenario/farm/policy.mjs';
import { assertReadOnlySelect, openLogWindow, readLogWindow } from './lib/player-scenario/farm/authority.mjs';
import {
  nativeEventsForChar, correlateTargets, verifyLoot, eventsAfterStop, attacksWhileDead, deathCycles,
  supplyCycles, nativeModelTrace, webLinesAfterCursor, correlateOutletRows,
} from './lib/player-scenario/farm/events.mjs';
import { evaluateInvariants, invariantSummary, reacquisitionDuringExclusion, noProgressTiming } from './lib/player-scenario/farm/invariants.mjs';
import { ModelTrace, coverage, transitionAllowed, shortestPath, FARM_STATES } from './lib/player-scenario/farm/state-model.mjs';
import { generateSequence, sequenceIsLegal, runSequence, shrinkSequence, createSimulatedExecutor, mulberry32 } from './lib/player-scenario/farm/stateful.mjs';
import { diagnoseProjection, projectionSummary } from './lib/player-scenario/farm/projection.mjs';
import { sweepPlan } from './lib/player-scenario/farm/scenarios.mjs';
import { ScenarioResult, buildArtifact, markdownSummary, STATUS, percentiles } from './lib/player-scenario/farm/report.mjs';
import { parseArgs } from './auto-farm-validation.mjs';

let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };
const P = (body) => '[Status]: PersistentAgent: ' + body;
const W = (body) => '[Warning]: PersistentAgent: ' + body;

// Mode normalization: presentation phase never overrides authority.
const presentation = normalizeFarmState({ questJournal: { ownership: { agentMode: 'AUTO_FARM', revision: 9 } },
  liveStatus: { phase: 'IDLE', map: 'prt_fild08', hp: 40, maxHp: 70, supplyItemAmount: 0 } });
eq(presentation.runtimeMode, 'AUTO_FARM', 'ownership agentMode wins over liveStatus.phase');
eq(presentation.modeSource, 'questJournal.ownership.agentMode');
eq(presentation.farmState, 'ACTIVE');
eq(presentation.characterAlive, true);
eq(presentation.supplyState, 'ITEM_EMPTY');
const controllerFirst = normalizeFarmState({ liveStatus: { phase: 'AUTO_FARM' } }, { agentMode: 'IDLE', liveStatus: { hp: 0 } });
eq(controllerFirst.runtimeMode, 'PERSISTENT_IDLE', 'controller agentMode first, IDLE normalized');
eq(controllerFirst.characterAlive, false);
eq(normalizeFarmState({ liveStatus: { phase: 'AUTO_FARM' } }).runtimeMode, null, 'phase alone never yields a runtime mode');
eq(Object.fromEntries(inventoryDelta([{ itemId: 909, amount: 1 }], [{ itemId: 909, amount: 3 }, { itemId: 501, amount: 2 }])), { 909: 2, 501: 2 });

// Command terminal contract.
eq(classifyCommand({ status: 'QUEUED' }).success, false, 'QUEUED is not success');
eq(classifyCommand({ status: 'ACCEPTED' }).success, false, 'ACCEPTED is not success');
eq(classifyCommand({ status: 'ACCEPTED' }).terminal, false);
eq(classifyCommand({ status: 'CONFIRMED' }).success, true);
eq(classifyCommand({ status: 'REJECTED', reasonCode: 'STALE_REVISION' }).outcome, OUTCOME.REJECTED);
eq(classifyCommand({ status: 'UNCERTAIN' }).outcome, OUTCOME.UNCERTAIN);
eq(findCommandId({ command: { commandId: 'abc' } }), 'abc');
let reads = 0;
const clock = { t: 0 };
const fake = { now: () => clock.t, sleep: async (ms) => { clock.t += ms; } };
const uncertain = await waitForTerminal(async () => { reads += 1; return reads < 3 ? { status: 'ACCEPTED' } : { status: 'UNCERTAIN' }; },
  'cmd-1', { ...fake, timeoutMs: 10_000, pollMs: 100 });
eq([uncertain.outcome, uncertain.commandId, uncertain.success, reads], [OUTCOME.UNCERTAIN, 'cmd-1', false, 3], 'UNCERTAIN keeps the id and stops');
clock.t = 0;
const timeout = await waitForTerminal(async () => ({ status: 'QUEUED' }), 'cmd-2', { ...fake, timeoutMs: 1000, pollMs: 250 });
eq([timeout.outcome, timeout.commandId], [OUTCOME.TIMEOUT, 'cmd-2'], 'timeout keeps the original commandId');
const ledger = new CommandLedger();
ledger.record({ logicalKey: 'A:start', commandId: 'x' });
ledger.record({ logicalKey: 'A:stop', commandId: 'y' });
eq(ledger.duplicateSubmissions().length, 0);
ledger.record({ logicalKey: 'A:start', commandId: 'z' });
eq(ledger.duplicateSubmissions().map((entry) => entry.commandId), ['z'], 'second submission of one logical action is flagged');

// Policy parsing from canonical header text.
const engagement = parseEngagementPolicy([
  'inline int64_t persistent_farm_exclusion_ms(PersistentFarmInvalidateReason reason) {',
  '  return reason == PersistentFarmInvalidateReason::NO_PROGRESS ? 10000 : 5000;', '}',
  'constexpr int64_t PERSISTENT_FARM_NO_PROGRESS_DEFAULT_MS = 15000;',
  'constexpr int64_t PERSISTENT_FARM_OBSERVATION_PAUSE_MS = 2000;',
  '\tcase PersistentFarmTargetEnd::KILLED: return "KILLED";'].join('\n'));
eq([engagement.noProgressDefaultMs, engagement.noProgressExclusionMs, engagement.otherExclusionMs, engagement.observationPauseMs],
  [15000, 10000, 5000, 2000]);
const supply = parseSupplyPolicy('inline M1SupplyNeed m1_supply_need(bool enabled, int32_t weight_percent, uint32_t slots,\n' +
  '\tint32_t weight_trigger_percent, uint32_t slot_trigger, bool buy_item_low) {\n\t(void)weight_percent;\n\t(void)slots;\n' +
  '\t(void)weight_trigger_percent;\n\t(void)slot_trigger;\n\treturn M1SupplyNeed::NONE;\n}\ninline bool m1_supply_retry_allowed(int32_t completed_attempts) {\n' +
  '\treturn completed_attempts >= 0 && completed_attempts < 3;\n}\n', 'constexpr int32 m1_stop_pickup_weight_percent = 89;');
eq([supply.currentWeightPolicy, supply.currentSlotPolicy, supply.supplyMaxAttempts, supply.stopPickupWeightPercent],
  ['NOT_TRIGGERED_BY_DESIGN', 'NOT_TRIGGERED_BY_DESIGN', 3, 89]);

// Read-only SQL guard.
eq(assertReadOnlySelect('SELECT 1'), 'SELECT 1');
for (const bad of ['UPDATE char SET zeny=1', 'SELECT 1; DROP TABLE x', 'SELECT * FROM x INTO OUTFILE "a"', 'DELETE FROM x'])
  assert.throws(() => assertReadOnlySelect(bad), /READ_ONLY|SINGLE_STATEMENT|WRITE_KEYWORD|FILE_EXPORT/), checks += 1;

// Native log window: only bytes appended after the window opened count.
const dir = mkdtempSync(join(tmpdir(), 'g8l93-test-'));
const log = join(dir, '20260101-000000-map.out.log');
writeFileSync(log, P('AUTO_FARM_KILL cid=7 kills=9 base_exp=1 job_exp=1 entity=1.') + '\n');
const window = openLogWindow(dir);
appendFileSync(log, P('AUTO_FARM_TARGET cid=7 target=101.') + '\n' + P('AUTO_FARM_ATTACK cid=8 target=555.') + '\n');
const windowEvents = nativeEventsForChar(readLogWindow(window).lines, 7);
eq(windowEvents.map((event) => event.name), ['AUTO_FARM_TARGET'], 'old kill and other characters are excluded');
rmSync(dir, { recursive: true, force: true });
eq(webLinesAfterCursor(null, { lines: ['Target Monster X died'] }), [], 'no baseline cursor: nothing counts');
eq(webLinesAfterCursor(40, { reset: true, lines: ['old'] }), [], 'cursor reset: restored history does not count');
eq(webLinesAfterCursor(40, { lines: ['new'] }), ['new']);

// Engagement correlation, kill dedupe and respawn id reuse.
const lines = [
  P('AUTO_FARM_STARTED aid=1 cid=7 map=prt_fild08 mob=0'),
  P('AUTO_FARM_TARGET cid=7 target=101.'),
  P('AUTO_FARM_ATTACK cid=7 target=101.'),
  P('AUTO_FARM_HIT cid=7 target=101 hp=59->38 damage=21.'),
  P('POST_DEATH_HIT cid=7 target=101 hp=59->38 damage=21.'),
  P('AUTO_FARM_HIT cid=7 target=101 hp=38->17 damage=21.'),
  P('AUTO_FARM_KILL cid=7 kills=1 base_exp=1 job_exp=1 entity=1.'),
  P('LOOT_TARGET cid=7 floor_id=5 item=909.'),
  P('LOOT_PICKED cid=7 floor_id=5 item=909 amount=1 pickups=1 inventory_amount=10->11.'),
  P('AUTO_FARM_TARGET cid=7 target=101.'),
  P('AUTO_FARM_ATTACK cid=7 target=101.'),
  P('AUTO_FARM_KILL cid=7 kills=2 base_exp=1 job_exp=1 entity=1.'),
  P('AUTO_FARM_TARGET cid=7 target=202.'),
  W('AUTO_FARM_TARGET_INVALIDATED cid=7 target=202 reason=NO_PROGRESS.'),
];
const events = nativeEventsForChar(lines, 7);
const correlation = correlateTargets(events);
eq([correlation.kills.length, correlation.duplicateKills, correlation.distinctTargets], [2, 0, 2],
  'respawned entity id killed in two engagements is not a duplicate');
eq(correlation.engagements[0].hits, 2, 'POST_DEATH_HIT marker is not a second hit');
eq(correlation.entityKillCounts['101'], 2);
const duplicate = correlateTargets(nativeEventsForChar([lines[1], lines[3], lines[6], lines[6].replace('kills=1', 'kills=2')], 7));
eq(duplicate.duplicateKills, 1, 'second kill inside one engagement is a duplicate');
const noIdentity = correlateTargets(nativeEventsForChar([P('AUTO_FARM_ATTACK cid=7 target=0.')], 7));
eq(noIdentity.anomalies[0].kind, 'TARGET_WITHOUT_IDENTITY');
const counterReset = correlateTargets(nativeEventsForChar([lines[1], lines[6], P('AUTO_FARM_RESTORED cid=7 map=prt_fild08.'), lines[9], lines[6]], 7));
eq(counterReset.anomalies.filter((entry) => entry.kind === 'KILL_COUNTER_NOT_INCREASING').length, 0, 'restore resets the kill counter');

// Outlet rows: identity and final kill credit.
const outlet = correlateOutletRows([
  { eventId: 'i:1', type: 'COMBAT_HIT', facts: { entityId: 5, mobId: 1002 } },
  { eventId: 'i:2', type: 'MONSTER_KILL', facts: { entityId: 5, attribution: 'RATHENA_FINAL_KILL_CREDIT', evidenceKind: 'MOB_DEAD_FINAL' } },
  { eventId: 'i:2', type: 'MONSTER_KILL', facts: { entityId: 5 } },
  { eventId: 'i:3', type: 'MONSTER_KILL', facts: { entityId: 6 } },
  { eventId: 'i:4', type: 'LOOT_ACQUIRED', facts: { itemId: 909 } },
]);
eq(outlet.anomalies.map((entry) => entry.kind).sort(), ['DUPLICATE_EVENT_ID', 'FALSE_MONSTER_KILL', 'ORPHAN_LOOT_EVENT']);

// Loot readback.
const loot = verifyLoot(events, new Map([[909, 1]]));
eq([loot.mismatches.length, loot.orphan.length], [0, 0]);
eq(verifyLoot(events, new Map())?.mismatches[0]?.code, 'LOOT_READBACK_MISMATCH');
const noGrow = verifyLoot(nativeEventsForChar([P('LOOT_PICKED cid=7 floor_id=6 item=909 amount=2 pickups=1 inventory_amount=10->11.')], 7), new Map([[909, 2]]));
eq(noGrow.orphan[0]?.reason, 'INVENTORY_DID_NOT_GROW');
eq(verifyLoot(events, new Map(), new Set([909])).mismatches.length, 0, 'exempt consumable item is not a mismatch');

// Stop boundary.
const stopLines = [lines[1], P('OWNERSHIP_CONFIRMED command=s-1 action=stop_farm aid=1 cid=7 revision=5.'), lines[2]];
eq(eventsAfterStop(nativeEventsForChar(stopLines, 7), 's-1').violations.length, 1, 'attack after the confirmed stop is a violation');
eq(eventsAfterStop(nativeEventsForChar([lines[2], stopLines[1]], 7), 's-1').violations.length, 0, 'attack before stop is fine');
const restarted = [stopLines[1], P('AUTO_FARM_STARTED aid=1 cid=7 map=prt_fild08'), lines[2]];
eq(eventsAfterStop(nativeEventsForChar(restarted, 7), 's-1').violations.length, 0, 'attacks after a new start are not stop violations');

// Death and recovery.
const deathLines = [P('DEAD_ENTER cid=7 map=prt_fild08.'), lines[2], P('RESPAWNING cid=7 attempt=1 save_map=prt_fild05 x=1 y=1.'),
  P('RESPAWNED cid=7 map=prt_fild05 x=1 y=1 hp=10/70 sp=1/1 mode=RECOVERING attempts=1 entity=1.'),
  P('RECOVERY_COMPLETE cid=7.'), P('DEATH_RETURN_ARRIVED cid=7 map=prt_fild08.'), lines[3]];
const deathEvents = nativeEventsForChar(deathLines, 7);
eq(attacksWhileDead(deathEvents).length, 1, 'attack between death and respawn is flagged');
const cycle = deathCycles(deathEvents)[0];
ok(cycle.respawned !== null && cycle.recovered !== null && cycle.returned !== null && cycle.postDeathHit !== null, 'death cycle reconstructed');
eq(supplyCycles(nativeEventsForChar([P('SUPPLY_STARTED aid=1 cid=7'), P('SUPPLY_COMPLETE cid=7'), lines[3]], 7))[0].resumedHit !== null, true);

// NO_PROGRESS timing and exclusion (poll-granular observation times).
const policy = { noProgressDefaultMs: 15000, noProgressExclusionMs: 10000, otherExclusionMs: 5000 };
const timed = (name, targetId, observedAt, reason) => ({ name, targetId, observedAt, reason });
eq(noProgressTiming([timed('AUTO_FARM_TARGET', 3, 0), timed('AUTO_FARM_TARGET_INVALIDATED', 3, 15200, 'NO_PROGRESS')], policy).early.length, 0);
eq(noProgressTiming([timed('AUTO_FARM_TARGET', 3, 0), timed('AUTO_FARM_TARGET_INVALIDATED', 3, 6000, 'NO_PROGRESS')], policy).early.length, 1,
  'NO_PROGRESS before the ceiling is flagged');
eq(reacquisitionDuringExclusion([timed('AUTO_FARM_TARGET_INVALIDATED', 3, 0, 'NO_PROGRESS'), timed('AUTO_FARM_TARGET', 3, 4000)], policy).violations.length, 1,
  're-acquiring inside the exclusion window is flagged');
eq(reacquisitionDuringExclusion([timed('AUTO_FARM_TARGET_INVALIDATED', 3, 0, 'NO_PROGRESS'), timed('AUTO_FARM_TARGET', 3, 11000)], policy).violations.length, 0);

// Invariants: every N/A carries a reason.
const invariants = evaluateInvariants({ correlation, deadAttacks: [], ledger, commandBudget: 10 });
ok(invariants.filter((entry) => entry.status === 'N/A').every((entry) => entry.detail), 'N/A always has a reason');
eq(invariants.find((entry) => entry.id === 'DOUBLE_COMMAND_SIDE_EFFECT').status, 'FAIL');
eq(invariantSummary(invariants).failures.includes('DOUBLE_COMMAND_SIDE_EFFECT'), true);

// Model graph, coverage and invalid transitions.
const trace = nativeModelTrace(events, (() => { const t = new ModelTrace(); t.visit('PERSISTENT_IDLE'); t.visit('START_REQUESTED'); return t; })());
ok(trace.states.some((entry) => entry.state === 'RETARGETING'), 'retarget derived after kill');
eq(trace.invalid.length, 0, 'native sequence follows model edges');
const bad = new ModelTrace();
bad.visit('PERSISTENT_IDLE');
bad.visit('MONSTER_KILLED');
eq(bad.invalid[0]?.reason, 'EDGE_NOT_IN_MODEL', 'invalid transition is recorded');
eq(transitionAllowed('STOP_REQUESTED', 'PERSISTENT_IDLE'), true);
const cov = coverage([trace]);
ok(cov.stateTotal === FARM_STATES.length && cov.stateVisited > 5 && cov.uncoveredEdges.length > 0);
eq(shortestPath('PERSISTENT_IDLE', 'COMBAT'), ['PERSISTENT_IDLE', 'START_REQUESTED', 'AUTO_FARM_ACTIVE', 'SCAN', 'TARGET_ACQUIRED', 'ENGAGING', 'COMBAT']);

// Stateful generation, replay and shrinking.
const supported = ['START', 'STOP', 'START_AGAIN', 'STOP_WHEN_IDLE', 'WAIT', 'REFRESH_WEB', 'RECONNECT'];
const one = generateSequence({ seed: 424242, steps: 60, supported });
eq(generateSequence({ seed: 424242, steps: 60, supported }), one, 'same seed replays the same sequence');
ok(sequenceIsLegal(one), 'generated sequence is legal');
ok(mulberry32(1)() !== mulberry32(2)());
const healthy = await runSequence(one, createSimulatedExecutor());
eq(healthy.failed, false, 'no defect -> sequence passes');
const buggy = createSimulatedExecutor({ defect: 'DUPLICATE_CONTROLLER_ON_RECONNECT' });
let failing = null;
for (let seed = 1; seed < 200 && !failing; seed += 1) {
  const sequence = generateSequence({ seed, steps: 40, supported });
  const outcome = await runSequence(sequence, buggy);
  if (outcome.failed) failing = { seed, sequence: sequence.slice(0, outcome.failingIndex + 1), signature: outcome.signature };
}
ok(failing, 'generator reaches the injected defect');
const shrunk = await shrinkSequence(failing.sequence, async (candidate) => {
  const outcome = await runSequence(candidate, buggy);
  return outcome.failed ? outcome.signature : null;
});
eq(shrunk.signature, 'INVARIANT:CONTROLLER_COUNT');
eq(shrunk.minimized, ['START', 'RECONNECT'], 'minimal repro is START -> RECONNECT');
ok(shrunk.minimizedLength <= shrunk.originalLength);

// Projection diagnosis.
const projection = diagnoseProjection({
  authority: { map: 'prt_fild08', farmTarget: 'prt_fild08', runtimeMode: 'AUTO_FARM', maxHp: 70 },
  dom: { mapPosition: '普隆德拉原野 08 (41, 185)', mapInfoTitle: '伊格德拉希爾', grindTargetSummary: '掛機目標：普隆德拉原野 08（prt_fild08）',
    hpText: '40 / 70', startDisabled: true, stopDisabled: false, timezone: 'UTC', expectedTimezone: 'Asia/Taipei',
    logRows: [{ time: '22:10:01', text: 'a' }, { time: '22:10:01', text: 'b' }, { time: '22:10:01', text: 'c' }] },
  names: { prt_fild08: '普隆德拉原野 08' },
  history: { initialRows: 3, sessionStartedBeforeLoad: false },
});
const statusOf = (id) => projection.find((entry) => entry.id === id).status;
eq([statusOf('MAP_POSITION'), statusOf('MAP_INFO_TITLE'), statusOf('FARM_TARGET_SUMMARY'), statusOf('CONTROL_BUTTONS')],
  ['PASS', 'FAIL', 'PASS', 'PASS'], 'map title mismatch is detected without a human');
eq([statusOf('LOG_TIME_SOURCE'), statusOf('BROWSER_TIMEZONE'), statusOf('STALE_HISTORY')], ['FAIL', 'FAIL', 'FAIL']);
eq(projectionSummary(projection).webMapProjection, 'FAIL');
eq(projectionSummary(projection).webTimePresentation, 'FAIL');

// Map sweep plan from the canonical catalog.
const plan = sweepPlan([
  { map: 'prt_fild08', minLevel: 1, buttonState: 'AVAILABLE' },
  { map: 'prt_fild01', minLevel: 3, buttonState: 'AVAILABLE' },
  { map: 'pay_fild01', minLevel: 5, buttonState: 'AVAILABLE' },
  { map: 'gef_fild10', minLevel: 40, buttonState: 'AVAILABLE' },
  { map: 'nothing_01', minLevel: 1, buttonState: 'UNAVAILABLE_MAP' },
], { profile: 'smoke', baseLevel: 10, limit: 4 });
eq([plan.discovered, plan.eligible, plan.selected, plan.levelBlocked, plan.unavailable],
  [5, 4, ['prt_fild08', 'pay_fild01'], ['gef_fild10'], ['nothing_01']]);
eq(sweepPlan([{ map: 'a_1', minLevel: 1 }, { map: 'a_2', minLevel: 2 }], { profile: 'full', baseLevel: 5 }).selected, ['a_1', 'a_2']);

// Report artifact and replay input.
const scenario = new ScenarioResult('A_core_loop');
scenario.step('start CONFIRMED', true);
scenario.fail({ layer: 'COMBAT', lastConfirmedGood: 'target acquired', expected: 'hit', actual: 'none', commandId: 'c1', targetIdentity: 101 });
const artifact = buildArtifact({ profile: 'core', startedAt: 0, endedAt: 1, scenarios: [scenario.finish()], testCharacter: { charId: 1 } });
eq(artifact.FIRST_BROKEN_TRANSITIONS, ['target acquired -> hit']);
eq(artifact.FAILURES[0].failure.FAILURE_LAYER, 'COMBAT');
ok(/A_core_loop \| FAIL/.test(markdownSummary(artifact)));
assert.throws(() => new ScenarioResult('x').fail({ layer: 'AUTO_FARM_FAIL', expected: 'x', actual: 'y' }), /UNKNOWN_FAILURE_LAYER/);
checks += 1;
eq(percentiles([5, 1, 3, 2, 4]).p50, 3);

// CLI guard rails.
assert.throws(() => parseArgs(['--provision']), /PROVISION_REQUIRES_EXECUTE/);
assert.throws(() => parseArgs(['--profile', 'nope']), /UNKNOWN_PROFILE/);
checks += 2;
eq(parseArgs(['--profile', 'smoke']).execute, false, 'dry-run is the default');

console.log('AUTO_FARM_VALIDATION_TEST_PASS checks=' + checks);
