// G8L-211 W-NEXTDEST (DECISIONS 2026-10-20「中控：P-ASYNC-Q run3 §5 裁定」+「補給中下一站 PLAN §8 裁定」2; PLAN §4.2): the I-59 wait is gone WITH THE SWITCH ON.
// Switch off (PA_NATIVE_NEXT_DEST_ENABLED unset) the old loop still stops a supply, so it keeps its wait: byte-for-byte main (review M1).
// I-59 = after a CONFIRMED stop, when the state row had moved on by itself (Native cancelling a supply: r5 N3 state 1085 -> 1087) and the
// live row trailed it, the request handler waited a second time for the live push of the state revision (awaitLiveRevision, <= 3 s).
// A supply journey is no longer stopped by the Web (the press is one Native-decided command, test-w-nextdest-admission.mjs), so that wait
// has no job: a press that cannot judge the rows after its stop ends as the existing terminal (settled:'stopped_only', fix27) at once.
// The first wait (for the stop's own revision) belongs to P-ASYNC-5 and is not touched here.
// Production source is cut out of dashboard.mjs and run in a vm with stubbed collaborators (same seam as fix17/fix23/fix26).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { manualTravelIntent, teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { stoppableAgentModes, createLiveStatusView, withDashboardSupplyPhase } from '../ops/ro-stack/persistent-agent/web-canary.mjs';

const source = readFileSync(process.env.DASH || new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const failure = promise => promise.then(() => null, error => error);

function press({ stateRevision = 9, pushes = [{ revision: 8, runtimePhase: 'SUPPLY' }, { revision: 9, runtimePhase: 'IDLE' }], hp = 100, enabled = true } = {}) {
  const queued = [], waits = [], teleported = [], stopRows = new Map();
  let state = { mode: 'AUTO_FARM', revision: 7 }, live = { revision: 7, runtimePhase: 'SUPPLY' };
  const pendingRelocations = new Map(), relocationRequests = new Set(), deferredFarmResume = new Map(), store = new Map();
  const context = {
    stoppableAgentModes, HttpError, randomUUID, manualTravelIntent, teleportStepCommandId, pendingRelocations, relocationRequests, deferredFarmResume,
    manualRainbowAdmissions: new Map(), farmOperations: createFarmOperationLifecycle(),
    playerWorldMapProjection: { farmRows: new Map(), townRows: new Map([['prontera', { kind: 'town', townTeleportAvailable: true }]]) },
    readAgentStateRow: async () => ({ revision: state.revision }), readPersistedRelocation: async () => store.get('marker') ?? null,
    persistedRelocationPath: () => 'marker', writeJsonAtomic: async (path, value) => { store.set(path, value); },
    clearPersistedRelocation: async () => { store.delete('marker'); },
    getOwnershipCommand: async (_a, _c, commandId) => {
      if (stopRows.has(commandId)) return { commandId, status: 'CONFIRMED' };
      throw Object.assign(new Error('command_not_found'), { statusCode: 404 });
    },
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT', revision: state.revision, agentMode: state.mode,
      liveStatus: { fresh: true, map: 'g8l_hub' } }),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 10, hp, map: 'g8l_hub', ...live }),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    awaitLiveRevision: async (_charId, revision) => { waits.push(revision); const next = pushes.shift(); if (next) live = { ...live, ...next }; return Boolean(next); },
    liveStatusViewOf: runInNewContext(section('function liveStatusViewOf(', '\nasync function readPersistentAgentLiveStatusView(') + '\nliveStatusViewOf',
      { createLiveStatusView, withDashboardSupplyPhase, pendingRelocations, Number, LIVE_STATUS_MAX_AGE_MS: 5000 }),
    waitForResetCommand: async () => { state = { mode: 'PERSISTENT_IDLE', revision: stateRevision }; return { status: 'CONFIRMED', resultingRevision: 8 }; },
    queueOwnershipCommand: async (_a, _c, command) => { queued.push(command.action); const commandId = command.commandId ?? randomUUID();
      if (command.action === 'stop_farm') stopRows.set(commandId, true); return { commandId }; },
    queuePlayerWorldMapTeleport: async (_account, controller) => { queued.push('teleport'); teleported.push(controller); return { reason: 'WORLD_MAP_TELEPORT_QUEUED' }; },
    playerWorldMapAvailability: async () => ({ maps: [], towns: [{ map: 'prontera', buttonState: 'AVAILABLE', cost: 500, currentZeny: 9999, cooldownRemaining: 0 }] }),
    nativeSupplyPolicyCommandEnabled: false, nativeNextDestEnabled: enabled,
    // the handler-native-wait guard of P-ASYNC-1 (#276) wraps these calls; absent on main, a pass-through here keeps this seam valid on both
    assertHandlerNativeWaitAllowed: () => {}, withLegacyHandlerNativeWaitPermit: (_site, _at, _kind, fn) => fn(),
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean, RegExp,
  };
  const run = runInNewContext(section('function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(') + '\nqueueManualRainbowIntentOnce', context);
  return { queued, waits, teleported, press: () => run(account, 'prontera', 'town', randomUUID(), undefined, false) };
}

test('switch ON, I-59 gone: the state row moved on by itself and the live row trails -> NO second wait; the press ends as stopped_only (stop sent once, no teleport)', async () => {
  const m = press({ enabled: true });
  const error = await failure(m.press());
  assert.equal(error?.message, 'MANUAL_TRAVEL_STOPPED_ONLY');
  assert.deepEqual(m.queued, ['stop_farm'], 'the stop is not repeated and no teleport is sent on rows that cannot be judged');
  assert.deepEqual(m.waits, [8], 'only the wait for the stop own revision (P-ASYNC-5) remains; none for the state revision');
  assert.equal(error.pressEnded, true);
  assert.equal(error.pressStoppedOnly, true);
});

test('switch OFF = main: the state row moved on and the live row trails -> wait once more for the live push of the state revision, then teleport (no stop-without-teleport)', async () => {
  const m = press({ enabled: false });
  const error = await failure(m.press());
  assert.equal(error, null, `a confirmed stop must be followed by the teleport, got ${error?.message}`);
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  assert.deepEqual(m.waits, [8, 9], 'one wait for the stop result, one for the revision the state row shows (I-59, dated 2026-11-15)');
  assert.equal(m.teleported[0].revision, 9);
});

test('the normal case is unchanged: the live row is already at the state revision -> stop and teleport, one wait', async () => {
  const m = press({ pushes: [{ revision: 9, runtimePhase: 'IDLE' }] });
  const error = await failure(m.press());
  assert.equal(error, null, `got ${error?.message}`);
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  assert.deepEqual(m.waits, [8]);
  assert.equal(m.teleported[0].revision, 9);
});

test('source: the second wait (I-59) exists only behind the switch, with its removal date; the stop own wait stays', () => {
  const prepared = section('async function queueManualRainbowIntentPrepared(', '\nasync function queuePlayerWorldMapTeleport(');
  assert.equal(prepared.split('awaitLiveRevision(').length - 1, 2, 'the stop own wait and the guarded I-59 wait');
  const at = prepared.indexOf('await awaitLiveRevision(charId, current.revision)');
  assert.ok(at > 0, 'the I-59 wait is kept for the switch-off path');
  const guard = prepared.slice(prepared.lastIndexOf('if (', at), at);
  assert.match(guard, /!nativeNextDestEnabled/, 'the wait is behind the switch (off = main)');
  assert.match(prepared, /I-59[^\n]*2026-11-15/, 'the kept wait says when it goes');
});
