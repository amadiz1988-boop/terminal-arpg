// G8L-211 W2 fix27 (整合預演 r6 M-A, DECISIONS 2026-10-19「r6 M-A（補給途中按傳送只停不傳）——W2 採明確收尾」): a press during supply stops the farm, and
// Native settles the cancelled supply 0.7~1.2 s LATER (r6 N1: stop CONFIRMED +6 ms, 409 at +18 ms, phase push M1_FARM_CANCEL_SETTLED at +1173 ms; N2 +17/+810; N3 +21/+696).
// At the moment the route must judge, the state row is still at the stop's result revision (42) and the live row is at the same revision with phase SUPPLY.
// No wait may be added in the handler (鐵律 2): the press ends with an explicit terminal of its own - the stop IS a side effect (so never admission:'refused'),
// the teleport was NOT sent, and the page is told so: error.pressStoppedOnly -> body settled:'stopped_only', code MANUAL_TRAVEL_STOPPED_ONLY
// ("已停止目前的行動，傳送尚未送出，請再按一次傳送。"). Not 結果未定, not "傳送尚未確認完成".
// The fake environment moves the rows on only AFTER the route has read them (a real timer 700 ms after the stop confirmed), like Native does.
// Production source is cut out of dashboard.mjs and run in a vm with stubbed collaborators (no DB, no Native); same seam as fix26.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { manualTravelIntent, teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { stoppableAgentModes, createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(process.env.DASH || new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const failure = promise => promise.then(() => null, error => error);
const NATIVE_SETTLES_AFTER_MS = 700; // r6: +696 .. +1173 ms after the stop was confirmed

// r6 N1: the stop is CONFIRMED with resultingRevision 42; the state row is at 42 too, the live row is at 42 with phase `phase`.
// `settle` (Native's later tick) moves both rows to 44 / IDLE after NATIVE_SETTLES_AFTER_MS of REAL time, never before the route has finished reading.
function press({ phase = 'SUPPLY', hp = 100, liveExtra = {}, stateMode = 'PERSISTENT_IDLE', settledPhase = 'IDLE' } = {}) {
  const queued = [], waits = [], teleported = [], stopRows = new Map(), reads = { state: 0, live: 0, mirror: 0 };
  let state = { mode: 'AUTO_FARM', revision: 41 }, live = { revision: 41, runtimePhase: 'SUPPLY' }, settledAt = null, timer = null;
  const store = new Map();
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    stoppableAgentModes, HttpError, randomUUID, manualTravelIntent, teleportStepCommandId,
    manualRainbowAdmissions: new Map(), farmOperations: createFarmOperationLifecycle(),
    playerWorldMapProjection: { farmRows: new Map(), townRows: new Map([['prontera', { kind: 'town', townTeleportAvailable: true }]]) },
    readAgentStateRow: async () => ({ revision: state.revision }), readPersistedRelocation: async () => store.get('marker') ?? null,
    persistedRelocationPath: () => 'marker', writeJsonAtomic: async (path, value) => { store.set(path, value); },
    clearPersistedRelocation: async () => { store.delete('marker'); },
    getOwnershipCommand: async (_a, _c, commandId) => {
      if (stopRows.has(commandId)) return { commandId, status: 'CONFIRMED' };
      throw Object.assign(new Error('command_not_found'), { statusCode: 404 });
    },
    readCharacterControllerStatus: async () => { reads.state++; return { available: true, controller: 'SERVER_AGENT', revision: state.revision, agentMode: state.mode,
      liveStatus: { fresh: true, map: 'g8l_hub' } }; },
    pushedLiveStatusRow: async () => { reads.live++; return { resident: true, ageMs: 10, hp, map: 'g8l_hub', ...live, ...(stopRows.size ? liveExtra : {}) }; },
    // W-S-12: after the wait the controller is the entry read with the pushed fields laid over it (0 SQL)
    stateSseBroker: {}, mirrorLiveRow: (_broker, _charId, min) => { reads.mirror++; return Number(live.revision) >= min ? { resident: true, ageMs: 10, hp, map: 'g8l_hub', ...live, ...liveExtra } : null; },
    mirrorControllerStatus: (base, _charId, min) => (Number(live.revision) >= min ? { ...base, revision: state.revision, agentMode: state.mode } : null),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    // the stop's own live push has arrived already (live row at 42): the wait returns at once and changes nothing
    awaitLiveRevision: async (_charId, revision) => { waits.push(revision); return Number(live.revision) >= revision; },
    liveStatusViewOf: runInNewContext(section('function liveStatusViewOf(', '\nasync function readPersistentAgentLiveStatusView(') + '\nliveStatusViewOf',
      { createLiveStatusView, Number, LIVE_STATUS_MAX_AGE_MS: 5000 }),
    waitForResetCommand: async () => {
      // stop CONFIRMED at 42: both rows are at 42 (supply still being cancelled); Native's later tick settles them at 44
      state = { mode: stateMode, revision: 42 }; live = { revision: 42, runtimePhase: phase };
      timer = setTimeout(() => { state = { mode: 'PERSISTENT_IDLE', revision: 44 }; live = { revision: 44, runtimePhase: settledPhase }; settledAt = Date.now(); }, NATIVE_SETTLES_AFTER_MS);
      return { status: 'CONFIRMED', resultingRevision: 42 };
    },
    queueOwnershipCommand: async (_a, _c, command) => { queued.push(command.action); const commandId = command.commandId ?? randomUUID();
      if (command.action === 'stop_farm') stopRows.set(commandId, true); return { commandId }; },
    queuePlayerWorldMapTeleport: async (_account, controller) => { queued.push('teleport'); teleported.push(controller); return { reason: 'WORLD_MAP_TELEPORT_QUEUED' }; },
    playerWorldMapAvailability: async () => ({ maps: [], towns: [{ map: 'prontera', buttonState: 'AVAILABLE', cost: 500, currentZeny: 9999, cooldownRemaining: 0 }] }),
    nativeSupplyPolicyCommandEnabled: false,
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean, RegExp,
  };
  const run = runInNewContext(section('function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(') + '\nqueueManualRainbowIntentOnce', context);
  return {
    queued, waits, teleported, reads, store, settled: () => settledAt !== null, stop: () => clearTimeout(timer),
    async press() { const started = Date.now(); const error = await failure(run(account, 'prontera', 'town', randomUUID(), undefined, false)); return { error, ms: Date.now() - started }; },
  };
}

test('fix27 r6 M-A: stop CONFIRMED, rows still at the stop revision with phase SUPPLY (Native settles 0.7 s later) → explicit stopped_only terminal, teleport NOT sent, no wait added', async () => {
  const m = press();
  const { error, ms } = await m.press();
  try {
    assert.ok(error, 'the teleport cannot be sent from this state');
    assert.equal(m.settled(), false, 'the route judged BEFORE Native settled the supply (the r6 timing: ~20 ms after the stop)');
    assert.ok(ms < NATIVE_SETTLES_AFTER_MS / 2, `the handler must not wait for Native (took ${ms} ms)`);
    assert.deepEqual(m.queued, ['stop_farm'], 'the stop is sent once, the teleport is not');
    assert.deepEqual(m.waits, [42], 'only the existing wait for the stop result; no new wait for a later revision');
    assert.equal(error.message, 'MANUAL_TRAVEL_STOPPED_ONLY', 'its own code, not MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
    assert.equal(error.pressEnded, true, 'the server closes the wait');
    assert.equal(error.pressStoppedOnly, true);
    assert.ok(!error.pressStopped, 'not 結果未定 (settled:closed): the stop result is known');
    assert.notEqual(error.admission, 'refused', 'the stop is a side effect, so the press is never a 0-side-effect refusal');
  } finally { m.stop(); }
});

for (const phase of ['RETURN_TO_FARM', 'INVENTORY_MAINTENANCE', 'SUPPLY', 'COMBAT']) {
  test(`fix27 r6 M-A: the same shape with phase ${phase} → stopped_only (the teleport waits for the character to settle; the player presses again)`, async () => {
    const m = press({ phase });
    const { error } = await m.press();
    try {
      assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
      assert.equal(error.pressStoppedOnly, true);
      assert.deepEqual(m.queued, ['stop_farm']);
    } finally { m.stop(); }
  });
}

test('fix27 r6 M-A: rows that cannot be judged after the confirmed stop (live row not resident) → stopped_only too (was 結果未定 / settled:closed)', async () => {
  const m = press({ liveExtra: { resident: false } });
  const { error } = await m.press();
  try {
    assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
    assert.equal(error.pressStoppedOnly, true); assert.ok(!error.pressStopped);
    assert.deepEqual(m.queued, ['stop_farm']);
  } finally { m.stop(); }
});

test('fix27 r6 M-A: a character that is known DEAD after the stop keeps its real reason (ended), it is not "press again"', async () => {
  const m = press({ liveExtra: { hp: 0, runtimePhase: 'DEATH_WAIT' } });
  const { error } = await m.press();
  try {
    assert.equal(error?.message, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
    assert.equal(error.pressEnded, true); assert.ok(!error.pressStoppedOnly && !error.pressStopped, 'a known result: settled:ended');
  } finally { m.stop(); }
});

test('fix27 r6 M-A: the press that follows (after Native settled: IDLE at the new revision) stops nothing and teleports', async () => {
  const m = press({ stateMode: 'PERSISTENT_IDLE', phase: 'IDLE' });
  const { error } = await m.press();
  try {
    assert.equal(error, null, `stop confirmed and IDLE at its own revision: stop AND teleport, got ${error?.message}`);
    assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  } finally { m.stop(); }
});

test('fix27 r6 M-A: the standby character\'s live row trails the state row after the confirmed stop (phase unknown) → stopped_only (was WORLD_MAP_STATUS_SYNCING + 結果未定)', async () => {
  const m = press({ liveExtra: { revision: 41 } });
  const { error } = await m.press();
  try {
    assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
    assert.equal(error.pressEnded, true); assert.equal(error.pressStoppedOnly, true); assert.ok(!error.pressStopped);
    assert.deepEqual(m.queued, ['stop_farm']);
  } finally { m.stop(); }
});
