// G8L-211 W2 fix26 (整合預演 r5 M-A, DECISIONS 2026-10-19「整合預演 r5 的兩個 major」①): a character in supply (or farming) is stopped by the press, and
// Native then moves the state revision on by itself (it cancels the supply: r5 N3 state 1085 -> 1087). The teleport after a CONFIRMED stop must not need
// "the rows are at the stop's result revision": the stop receipt is the authority that the farm stopped; the rows are read only for what the teleport needs
// (phase, hp, position) at THEIR OWN current revision. Before the fix the press stopped the farm and no teleport was sent (409 revision_conflict / timeout).
// If the facts really cannot be judged, the press ends as settled:'stopped_only' (fix27: the stop is confirmed, the teleport was not sent, press again), never as a plain ended/refused one.
// Production source is cut out of dashboard.mjs and run in a vm with stubbed collaborators (no DB, no Native); same seam as fix17/fix23.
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

// r5 N3: the stop is CONFIRMED with resultingRevision 8; the state row is already at `stateRevision` (9) when the route reads it. `pushes` is what Native's
// live export (row first, then the push) brings for each awaitLiveRevision call, in order: the live row after that wait.
function press({ stateRevision = 9, pushes = [{ revision: 8, runtimePhase: 'SUPPLY' }, { revision: 9, runtimePhase: 'IDLE' }], hp = 100, liveExtra = {} /* applied after the stop */ } = {}) {
  const queued = [], waits = [], teleported = [], stopRows = new Map(); let rowReads = 0;
  let state = { mode: 'AUTO_FARM', revision: 7 }, live = { revision: 7, runtimePhase: 'SUPPLY' };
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
    readCharacterControllerStatus: async () => (rowReads += stopRows.size, { available: true, controller: 'SERVER_AGENT', revision: state.revision, agentMode: state.mode,
      liveStatus: { fresh: true, map: 'g8l_hub' } }),
    pushedLiveStatusRow: async () => (rowReads += stopRows.size, { resident: true, ageMs: 10, hp, map: 'g8l_hub', ...live, ...(stopRows.size ? liveExtra : {}) }),
    // W-S-12: after a confirmed stop the state and live fields come from the relay mirror in one frame (0 SQL)
    stateSseBroker: {}, mirrorControllerStatus: (base, _charId, min) => (Number(live.revision) >= min ? { ...base, revision: live.revision, agentMode: state.mode } : null),
    mirrorLiveRow: (_broker, _charId, min) => (Number(live.revision) >= min ? { resident: true, ageMs: 10, hp, map: 'g8l_hub', ...live, ...liveExtra } : null),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    awaitLiveRevision: async (_charId, revision) => { waits.push(revision); const next = pushes.shift(); if (next) live = { ...live, ...next }; return Boolean(next); },
    liveStatusViewOf: runInNewContext(section('function liveStatusViewOf(', '\nasync function readPersistentAgentLiveStatusView(') + '\nliveStatusViewOf',
      { createLiveStatusView, Number, LIVE_STATUS_MAX_AGE_MS: 5000 }),
    waitForResetCommand: async () => { state = { mode: 'PERSISTENT_IDLE', revision: stateRevision }; return { status: 'CONFIRMED', resultingRevision: 8 }; },
    queueOwnershipCommand: async (_a, _c, command) => { queued.push(command.action); const commandId = command.commandId ?? randomUUID();
      if (command.action === 'stop_farm') stopRows.set(commandId, true); return { commandId }; },
    queuePlayerWorldMapTeleport: async (_account, controller) => { queued.push('teleport'); teleported.push(controller); return { reason: 'WORLD_MAP_TELEPORT_QUEUED' }; },
    playerWorldMapAvailability: async () => ({ maps: [], towns: [{ map: 'prontera', buttonState: 'AVAILABLE', cost: 500, currentZeny: 9999, cooldownRemaining: 0 }] }),
    nativeSupplyPolicyCommandEnabled: false,
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean, RegExp,
  };
  const run = runInNewContext(section('function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(') + '\nqueueManualRainbowIntentOnce', context);
  return { queued, waits, teleported, rowsReadAfterStop: () => rowReads, press: () => run(account, 'prontera', 'town', randomUUID(), undefined, false) };
}

test('fix26 ① the state row moved on by itself after the stop and the live row is at it: stop AND teleport (teleport uses the rows\' own revision)', async () => {
  const m = press({ pushes: [{ revision: 9, runtimePhase: 'IDLE' }] });
  const error = await failure(m.press());
  assert.equal(error, null, `a confirmed stop must be followed by the teleport, got ${error?.message}`);
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  assert.equal(m.teleported[0].revision, 9, 'Native rechecks the revision the rows show now, not the stop result');
  assert.equal(m.queued.filter(a => a === 'stop_farm').length, 1, 'the stop is sent once');
});

test('fix26 ① r5 N3 (the live row trailed the state row) cannot happen after the stop any more: one wait, then one mirror frame carries both; no row is read again', async () => {
  const m = press({ pushes: [{ revision: 9, runtimePhase: 'IDLE' }] });
  const error = await failure(m.press());
  assert.equal(error, null, `a confirmed stop must be followed by the teleport, got ${error?.message}`);
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  assert.deepEqual(m.waits, [8], 'one wait, for the stop result');
  assert.equal(m.rowsReadAfterStop(), 0, 'W-S-12: 0 state/live row reads after the confirmed stop');
  assert.equal(m.teleported[0].revision, 9);
  assert.equal(m.teleported[0].liveStatus.map, 'g8l_hub');
});

test('fix26 ① the facts cannot be judged (the live row never reaches the state revision): ends as stopped_only (pressStoppedOnly), teleport not sent, stop not repeated', async () => {
  const m = press({ pushes: [{ revision: 8, runtimePhase: 'SUPPLY' }] });
  const error = await failure(m.press());
  assert.ok(error, 'no teleport can be queued');
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(error.pressEnded, true, 'the server closes the wait');
  assert.equal(error.pressStoppedOnly, true, 'the stop is a side effect and the teleport was not sent: the page says so (fix27), not 結果未定 and not a plain ended reason');
  assert.ok(!error.pressStopped);
  assert.notEqual(error.admission, 'refused');
});

test('fix26 ① the stop result is known and the character is not teleportable yet (still in combat at the state revision): stopped_only (fix27), not 結果未定', async () => {
  const m = press({ stateRevision: 8, pushes: [{ revision: 8, runtimePhase: 'COMBAT' }] });
  const error = await failure(m.press());
  assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(error.pressEnded, true); assert.equal(error.pressStoppedOnly, true); assert.ok(!error.pressStopped);
});

test('fix26 ① after the confirmed stop the live row is unusable (not resident): the facts cannot be judged -> stopped_only (fix27)', async () => {
  const m = press({ stateRevision: 8, pushes: [{ revision: 8, runtimePhase: 'IDLE' }], liveExtra: { resident: false } });
  const error = await failure(m.press());
  assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(error.pressEnded, true); assert.equal(error.pressStoppedOnly, true); assert.ok(!error.pressStopped);
});
