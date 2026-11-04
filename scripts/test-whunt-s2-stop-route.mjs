// G8L-211 W-HUNT S2: POST /api/automation over real HTTP. The stop is one stop_farm from admission: no controller read, no wait for
// Native, and a Web-side management trip in flight does not come back after it (g211-whunt-b-plan R15).
// dashboard.mjs cannot be imported (14k lines with side effects), so the production route, admission wiring, queue, stop and manual
// trip are cut out of its source (lib/g211-tt/dashboard-slice.mjs). Only DB, disk and Native are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import vm from 'node:vm';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { createCommandAdmission, allocationPayload, HUNT_FARM_BASE, withoutMap } from '../ops/ro-stack/command-admission.mjs';
import { createItemActionAdmission, isPlayerCommandRoute } from '../ops/ro-stack/item-action-admission.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { manualTravelIntent, teleportStepCommandId, teleportRequestId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { SERVER_AGENT_OWNER, stoppableAgentModes, W1_ACTION, buildW1CommandPayload } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { assertHandlerNativeWaitAllowed, runWithHandlerNativeWaitContext, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { readRepo, between, functionSource } from './lib/g211-tt/dashboard-slice.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const allowlist = JSON.parse(readRepo('scripts/handler-native-wait-allowlist.json'));
const HttpError = vm.runInNewContext(`${between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission')}\nHttpError`, { Error });
const CID = 7, ACCOUNT = { accountId: 3, characterId: CID };
const SERVER_AGENT_ROW = { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true };
const MARKER = 'relocation-pending.json';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
// A fail bound for a press that must answer on its own; a passing press ends it at once.
const within = (promise, what) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new assert.AssertionError({ message: `${what}: no answer` })), 10_000); })])
    .finally(() => clearTimeout(timer));
};

async function rig({ capability = SERVER_AGENT_ROW, connect = true, runtimeMode = 'production', isolatedRejection = null, wrapRun = null } = {}) {
  const lifecycle = createFarmOperationLifecycle();
  const state = { inserts: [], sql: [], controllerReads: 0, waits: [], fileWrites: [], cancels: 0, intentWrites: 0, worker: 0, teleported: [], ownershipReads: 0,
    rolloutRead: null, store: new Map() };
  const farmOperations = { ...lifecycle,
    cancel: (id, work) => { state.cancels += 1; return lifecycle.cancel(id, work); },
    run: (id, work, options) => (wrapRun ? wrapRun(state, () => lifecycle.run(id, work, options), options) : lifecycle.run(id, work, options)) };
  const sessionCapabilities = createSessionCapabilityCache({ load: async () => capability });
  if (connect) await sessionCapabilities.connect(ACCOUNT);
  const controller = { available: true, controller: 'SERVER_AGENT', revision: 41, agentMode: 'PERSISTENT_IDLE', actions: { startFarm: true, stopFarm: true }, actionBlockers: {},
    farmTarget: { targetMap: 'pay_fild01' }, liveStatus: { fresh: true, map: 'pay_fild01' } };
  const context = vm.createContext({
    HttpError, Number, String, Object, Array, Set, Map, Error, JSON, Symbol, Date, Promise, Boolean, createHash, randomUUID, console: { warn() {}, error() {}, log() {} },
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, runtimeMode, farmOperations, sessionCapabilities,
    createCommandAdmission, allocationPayload, HUNT_FARM_BASE, withoutMap, COMMAND_TABLE, activeRequestIntent, buildCommandView, enqueueCommand, commandWriteGrant,
    SERVER_AGENT_OWNER, OPENKORE_OWNER: 'OPENKORE', W1_ACTION, buildW1CommandPayload, stoppableAgentModes, manualTravelIntent, teleportStepCommandId, teleportRequestId,
    instancesRoot: '.', readPreparedCanonicalConfig: () => ({ config: {} }), buildCanonicalFarmRules: async () => ({ lootEnabled: true }),
    playerWorldMapProjection: { farmRows: new Map([['pay_fild01', { kind: 'farm', farmSelectionAvailable: true }]]), townRows: new Map() },
    stateSseBroker: { relay: null, expectWake() {} }, notifyPersistentAgentCommand() {}, serviceEntryAdmission: {},
    ownershipActions: new Set(['stop_farm', 'start_farm', 'world_map_teleport']), AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'voice',
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, isKafraAction: () => false, isGachaAction: () => false,
    worldTree: { ownsAction: () => false }, escapeSql: text => String(text).replaceAll("'", "''"), nativeSupplyPolicyCommandEnabled: false, databaseQueueFull: () => false,
    rolloutGatedActions: new Set(['start_farm', 'hunt']), rolloutGate: { read: async () => { state.sql.push('rollout'); await state.rolloutRead?.(); return { allowed: true }; } },
    recordRolloutEvent: async () => {}, commandResultPush: { has: () => false, register() {}, unregister() {} },
    sql: async text => { state.sql.push(text); return `1\t${state.sql.length}`; },
    // Native and the world: the reads and waits this press must not do are counted, never skipped.
    readCharacterControllerStatus: async () => { state.controllerReads += 1; return controller; },
    waitForResetCommand: async (_account, _charId, commandId) => { state.waits.push(commandId); return { status: 'CONFIRMED', resultingRevision: 41 }; },
    getOwnershipStatus: async () => { state.ownershipReads += 1; return {}; },
    setAutomationIntent: async () => { state.intentWrites += 1; }, isolatedWorkerLaunchRejection: () => isolatedRejection,
    startWorker: async () => { state.worker += 1; throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'); },
    stopWorker: async () => { state.worker += 1; throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'); },
    farmMapEligibility: map => ({ map, farmable: true, farmSelectionAvailable: true }), clearPersistedRelocation: async () => { state.store.delete(MARKER); },
    queuePlayerWorldMapTeleport: async (_account, fresh, mapId) => { state.teleported.push(mapId); return { ok: true, fresh }; },
    // disk
    persistedRelocationPath: () => MARKER, writeJsonAtomic: async (path, value) => { state.fileWrites.push(value); state.store.set(path, value); },
    readPersistedRelocation: async () => state.store.get(MARKER) ?? null,
    // the manual trip's other reads (a standby character that may teleport at once)
    readAgentStateRow: async () => ({ revision: 41 }), LIVE_STATUS_MAX_AGE_MS: 5000, awaitLiveRevision: async () => true, manualRainbowAdmissions: new Map(),
    readPersistentAgentLiveStatusRow: async () => { await state.liveRead?.(); return { resident: true, ageMs: 10, revision: 41, hp: 100, map: 'pay_fild01', runtimePhase: 'IDLE' }; },
    liveStatusViewOf: () => ({ fresh: true, map: 'pay_fild01' }), getOwnershipCommand: async () => { throw Object.assign(new Error('command_not_found'), { statusCode: 404 }); },
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'pay_fild01', buttonState: 'AVAILABLE' }], towns: [] }),
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
  });
  vm.runInContext(`var STATE_REVISION = Symbol('push-mirror.revision');
${['queueOwnershipCommand', 'buildAgentCommandInsertSql'].map(name => functionSource(source, name)).join('\n')}
${between(source, '// SERVER_AGENT characters take the fixed W1 intent path.', '\nfunction parseNoviceCommandRow(')}
${between(source, 'const commandAdmission = createCommandAdmission({', '\nconst commandResultPush =')}
${between(source, 'function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(')}
globalThis.__real = { queueCanaryAutomation, queueManualRainbowIntentOnce };`, context);
  const insertSql = context.buildAgentCommandInsertSql;
  context.buildAgentCommandInsertSql = (commandId, charId, action, payload, hash, expectedRevision) => {
    state.inserts.push({ commandId, charId, action, payload: JSON.parse(payload), expectedRevision });
    return insertSql(commandId, charId, action, payload, hash, expectedRevision);
  };
  const route = vm.runInContext(`(async (account, request, response, url, requestBody, json) => {
${between(source, "    if (url.pathname === '/api/automation' && request.method === 'POST') {", "    return json(response, 404, { error: 'not_found' });")}
return json(response, 404, { error: 'not_found' });
})`, context);
  // A management trip arrives through its own admin route with its own grant; the scope only has to exist, this test is about the fence.
  const adminGate = createCommandGate({ mode: 'log' });
  const management = work => adminGate.dispatch({ method: 'POST', path: '/api/automation', body: { action: 'start' } }, work);
  const gate = createCommandGate({ mode: 'enforce' }), submit = createItemActionAdmission({ HttpError });
  const requestBody = request => request.body;
  const send = (response, status, data) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(data)); };
  // The request chain of dashboardServer: wait-guard scope -> command gate -> player admission -> dispatch, on a real socket.
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    request.body = JSON.parse(Buffer.concat(chunks).toString());
    await runWithHandlerNativeWaitContext({ mode: 'production' }, () => gate.request(request, response, requestBody, send, async () => {
      const pathname = new URL(request.url, 'http://x').pathname;
      assert.equal(isPlayerCommandRoute(pathname, request.method), true);
      try {
        const reply = await submit(ACCOUNT, request.body, () => route(ACCOUNT, request, response, { pathname }, requestBody, (_r, status, data) => ({ status, data })), pathname, { resend: false });
        send(response, reply.status, reply.data);
      } catch (error) {
        send(response, error.statusCode ?? 500, { code: error.publicCode || error.message, mark: error.admission });
      }
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const post = async body => {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/automation`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: reply.status, body: await reply.json() };
  };
  return { state, post, management, real: context.__real, operations: lifecycle, close: () => { server.closeAllConnections(); server.close(); } };
}
const using = async (options, work) => {
  const r = await rig(options);
  try { return await work(r); } finally { r.close(); }
};
const stopBody = (commandId = randomUUID()) => ({ action: 'stop', commandId });
const actions = r => r.state.inserts.map(row => row.action);
// Everything queued behind the character's fence has run.
const drained = async r => { await r.operations.run(CID, async () => {}, { allowStopped: true }); };
const assertOnlyOneStop = (r, commandId) => {
  assert.deepEqual(r.state.inserts, [{ commandId, charId: CID, action: 'stop_farm', payload: {}, expectedRevision: 0 }], 'one stop_farm, revision uncompared');
  assert.equal(r.state.controllerReads, 0, 'no controller read');
  assert.deepEqual(r.state.waits, [], 'no wait for a command');
  assert.equal(r.state.ownershipReads, 0, 'no ownership read after the INSERT');
  assert.equal(r.state.intentWrites + r.state.worker, 0, 'no web_automation write, no worker');
};

test('stop: one stop_farm from admission, 202 with the queued view, no controller read, no wait, no state in the answer', { timeout: 30_000 }, () => using({}, async r => {
  const commandId = randomUUID();
  const reply = await r.post(stopBody(commandId));
  assert.equal(reply.status, 202);
  assert.equal(reply.body.executor, 'SERVER_AGENT');
  assert.equal(reply.body.command.commandId, commandId);
  assert.equal(reply.body.command.action, 'stop_farm');
  assert.equal(reply.body.command.status, 'QUEUED');
  assert.equal(reply.body.controller, undefined, 'the state comes by push');
  assert.equal(reply.body.ownership, undefined, 'the state comes by push');
  assertOnlyOneStop(r, commandId);
}));

test('stop: an unsettled start_farm is not waited for; Native supersedes it in the stop transaction', { timeout: 30_000 }, () => using({}, async r => {
  r.operations.recordActivation(CID, 'earlier-start');
  const commandId = randomUUID();
  assert.equal((await r.post(stopBody(commandId))).status, 202);
  assertOnlyOneStop(r, commandId);
}));

test('stop: a management trip stuck on Native does not hold the answer; the marker still lands after what it already issued', { timeout: 30_000 }, () => using({}, async r => {
  const stuck = deferred(), entered = deferred();
  const trip = r.operations.run(CID, async () => { entered.resolve(); await stuck.promise; r.operations.assertCurrent(); return 'trip went on'; }, { explicit: true });
  await entered.promise;
  try {
    const commandId = randomUUID();
    const reply = await within(r.post(stopBody(commandId)), 'stop behind a stuck trip');
    assert.equal(reply.status, 202);
    assertOnlyOneStop(r, commandId);
    assert.equal(r.state.store.has(MARKER), false, 'an older callback must not be able to recreate what the marker replaces');
  } finally { stuck.resolve(); }
  await assert.rejects(trip, /farm_intent_cancelled/);
  await drained(r);
  assert.equal(r.state.store.get(MARKER)?.cancelled, true);
}));

// R15, one row per way a Web trip is alive when the player presses stop.
test('R15 代掛機 (runAdminAgentFarm): a start mid-admission does not reach the queue after the stop', { timeout: 30_000 }, () => using({}, async r => {
  const gate = deferred(), entered = deferred();
  r.state.rolloutRead = () => { entered.resolve(); return gate.promise; };
  const controller = { actions: { startFarm: true }, actionBlockers: {}, farmTarget: { targetMap: 'pay_fild01' }, liveStatus: { fresh: true, map: 'pay_fild01' }, agentMode: 'PERSISTENT_IDLE', revision: 41 };
  const trip = r.management(() => r.real.queueCanaryAutomation(ACCOUNT, controller, { action: 'start' }));
  await entered.promise;
  r.state.rolloutRead = null;
  try { assert.equal((await within(r.post(stopBody()), 'stop during an admin start')).status, 202); } finally { gate.resolve(); }
  await assert.rejects(trip, /farm_intent_cancelled/);
  await drained(r);
  assert.deepEqual(actions(r), ['stop_farm'], 'no start_farm after the stop');
}));

test('R15 管理救援 (selectMap): a manual trip still preparing ends at the stop, no teleport', { timeout: 30_000 }, () => using({}, async r => {
  const gate = deferred(), entered = deferred();
  r.state.liveRead = async () => { if (r.state.fileWrites.length) { r.state.liveRead = null; entered.resolve(); await gate.promise; } };
  const trip = r.management(() => r.real.queueManualRainbowIntentOnce(ACCOUNT, 'pay_fild01', 'farm', null));
  await entered.promise;
  try { assert.equal((await within(r.post(stopBody()), 'stop during a manual trip')).status, 202); } finally { gate.resolve(); }
  await assert.rejects(trip, /farm_intent_cancelled/);
  await drained(r);
  assert.deepEqual(r.state.teleported, [], 'the trip must not teleport after the stop');
}));

test('R15 marker gate: a stop landing between the fence and the second half of the trip is seen only through the marker', { timeout: 30_000 }, async () => {
  let post, stopped = false;
  // The second half of the manual trip is the explicit run; the stop lands (and answers) right before it takes its token.
  const wrapRun = (_state, go, options) => {
    if (!options?.explicit || stopped) return go();
    stopped = true;
    return post(stopBody()).then(reply => { assert.equal(reply.status, 202); return go(); });
  };
  await using({ wrapRun }, async r => {
    post = r.post;
    await assert.rejects(r.management(() => r.real.queueManualRainbowIntentOnce(ACCOUNT, 'pay_fild01', 'farm', null)), /farm_intent_cancelled/);
    assert.equal(stopped, true, 'the rig reached the window');
    assert.deepEqual(r.state.teleported, [], 'the old trip came back: the gate read its own marker');
  });
});

test('R15 durable record: the stop overwrites a management trip record, so 602 and the next manual press do not treat it as a live trip', { timeout: 30_000 }, () => using({}, async r => {
  r.state.store.set(MARKER, { characterId: CID, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'earlier' } });
  assert.equal((await r.post(stopBody())).status, 202);
  await drained(r);
  const marker = r.state.store.get(MARKER);
  assert.equal(marker.cancelled, true);
  assert.equal(marker.characterId, CID);
  assert.equal(marker.targetMap, undefined, 'queueItemAction reads persisted?.targetMap');
  assert.equal(marker.manualIntent, undefined, 'the marker gate compares manualIntent');
}));

// Rule: a refused press wrote nothing, so it must not cost the older trip its fence or record either.
const OPENKORE_ROW = { ...SERVER_AGENT_ROW, controlOwner: 'OPENKORE', ownershipState: 'OPENKORE' };
for (const { label, options, body, status, code, mark } of [
  { label: 'malformed command id', options: {}, body: { action: 'stop', commandId: 'nope' }, status: 422, code: 'invalid_command_id', mark: 'invalid' },
  { label: 'no command id', options: {}, body: { action: 'stop' }, status: 422, code: 'invalid_command_id', mark: 'invalid' },
  { label: 'session never connected', options: { connect: false }, body: stopBody(), status: 503, code: 'PLAYER_STATE_UNAVAILABLE', mark: 'refused' },
  { label: 'OPENKORE cached', options: { capability: OPENKORE_ROW }, body: stopBody(), status: 409, code: 'SERVER_AGENT_REQUIRED', mark: 'refused' },
  { label: 'mid-claim', options: { capability: { ...SERVER_AGENT_ROW, ownershipState: 'CLAIMING' } }, body: stopBody(), status: 409, code: 'SERVER_AGENT_REQUIRED', mark: 'refused' },
  { label: 'rollout off', options: { capability: { ...SERVER_AGENT_ROW, rolloutAllowed: false, rolloutReason: 'rollout_not_allowlisted' } }, body: stopBody(), status: 403, code: 'rollout_not_allowlisted', mark: 'refused' },
]) test(`stop refused (${label}): ${status} ${code}, nothing written, the older trip keeps its fence`, { timeout: 30_000 }, () => using(options, async r => {
  const reply = await r.post(body);
  assert.equal(reply.status, status);
  assert.equal(reply.body.code, code);
  assert.equal(reply.body.mark, mark);
  await drained(r);
  assert.deepEqual(actions(r), []);
  assert.equal(r.state.cancels, 0, 'no cancel');
  assert.deepEqual(r.state.fileWrites, [], 'no marker');
  assert.equal(r.state.controllerReads + r.state.waits.length + r.state.intentWrites + r.state.worker, 0, 'no read, wait, intent or worker');
}));

// The start half of the same route: memory only; a cache behind the row is admission's refusal.
for (const { label, options, status, code } of [
  { label: 'stale or real OPENKORE cache', options: { capability: OPENKORE_ROW }, status: 409, code: 'SERVER_AGENT_REQUIRED' },
  { label: 'unknown character', options: { connect: false }, status: 503, code: 'PLAYER_STATE_UNAVAILABLE' },
  { label: 'isolated-test OPENKORE, authorized', options: { capability: OPENKORE_ROW, runtimeMode: 'isolated-test' }, status: 409, code: 'SERVER_AGENT_REQUIRED' },
  { label: 'isolated-test, unknown character: not a diagnostic', options: { connect: false, runtimeMode: 'isolated-test', isolatedRejection: { code: 'ISOLATED_WORKER_REFUSED', reason: 'not allowlisted' } }, status: 503, code: 'PLAYER_STATE_UNAVAILABLE' },
]) test(`start refused (${label}): ${status} ${code}, 0 controller reads, 0 writes`, { timeout: 30_000 }, () => using(options, async r => {
  const reply = await r.post({ action: 'start', commandId: randomUUID() });
  assert.equal(reply.status, status);
  assert.equal(reply.body.code, code);
  assert.deepEqual(actions(r), []);
  assert.equal(r.state.controllerReads + r.state.intentWrites + r.state.worker, 0);
}));

test('start isolated-test: an unauthorized diagnostic keeps its 403 and writes nothing', { timeout: 30_000 }, () => using({
  capability: OPENKORE_ROW, runtimeMode: 'isolated-test', isolatedRejection: { code: 'ISOLATED_WORKER_REFUSED', reason: 'not allowlisted' },
}, async r => {
  const reply = await r.post({ action: 'start', commandId: randomUUID() });
  assert.equal(reply.status, 403);
  assert.equal(reply.body.error, 'ISOLATED_WORKER_REFUSED');
  assert.equal(r.state.controllerReads + r.state.intentWrites + r.state.worker, 0);
}));

test('start SERVER_AGENT: still the one hunt, and it does not touch the fence', { timeout: 30_000 }, () => using({}, async r => {
  assert.equal((await r.post({ action: 'start', commandId: randomUUID() })).status, 202);
  assert.deepEqual(actions(r), ['hunt']);
  assert.equal(r.state.cancels + r.state.controllerReads, 0);
}));

test('table and allowlist: farm.start and farm.stop no longer wait or read; the management entries of the shared functions stay', () => {
  const legacy = id => COMMAND_TABLE.find(row => row.id === id).legacy;
  assert.deepEqual(legacy('farm.start'), ['not-gated']);
  assert.deepEqual(legacy('farm.stop'), ['not-gated', 'no-native-result']);
  const sites = allowlist.entries.map(entry => entry.site);
  assert.equal(sites.some(site => site.includes('route[/api/automation]')), false);
  for (const kept of ['runAdminAgentFarm::call:queueCanaryAutomation', 'queueItemAction::call:queueCanaryAutomation', 'queueCanaryAutomation::call:waitForResetCommand'])
    assert.equal(sites.some(site => site.endsWith(kept)), true, kept);
});
