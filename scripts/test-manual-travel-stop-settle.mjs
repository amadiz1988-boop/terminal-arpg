// G8L-211 W-SETTLE P7 (contract v0.4 §12.3): while farming, one POST /api/world-map-teleport stops the farm,
// waits for the next Native live push (event-driven, ≤3 s, no DB re-read loop) and queues world_map_teleport
// in the SAME request. Before the fix the first press answered 409 MANUAL_TRAVEL_SETTLEMENT_TIMEOUT.
// Source/API regression only: the actual dashboard route and queue run in a VM; SQL, Native and the hub are fakes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId }
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';

const stack = resolve(process.env.W_SETTLE_STACK_ROOT ?? join(import.meta.dirname, '../ops/ro-stack'));
const { awaitLiveRevision, LIVE_REVISION_WAIT_MS } = await import(pathToFileURL(join(stack, 'persistent-agent/await-live-revision.mjs')))
  .catch(() => ({ awaitLiveRevision: null, LIVE_REVISION_WAIT_MS: null }));
const { buildPlayerWorldMapProjection } = await import(pathToFileURL(join(stack, 'persistent-agent/player-world-map-projection.mjs')));
const { worldMapTeleportDecision, worldMapTeleportCost } = await import(pathToFileURL(join(stack, 'persistent-agent/world-map-teleport-policy.mjs')));
const source = await readFile(join(stack, 'dashboard.mjs'), 'utf8');
const projectionSource = await readFile(join(stack, 'persistent-agent/player-world-map-projection.mjs'), 'utf8');
function between(start, end, from = source) {
  const a = from.indexOf(start), b = from.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source boundary: ${start}`);
  return from.slice(a, b);
}
const availability = between('async function playerWorldMapAvailability(', '\n  return playerWorldMapAvailability;', projectionSource);
const queue = between('const teleportRequests = createTeleportRequestDedupe();', '\nasync function adoptWorldMapFarmTarget(');
const route = between("    if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {",
  "    if (url.pathname === '/api/job-change'");
const settle = between('    let confirmedRevision = null, stopped = false, deadKnown = false;', '    throw stopConfirmed && !deadKnown ? stoppedOnly()');
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const base = buildPlayerWorldMapProjection({ mapInfo: { maps: {}, worldMap: { regions: [], width: 1, height: 1 } },
  catalog: new Map(), mapCache: new Map(), townFlagMaps: new Set(), sourceIndex: { maps: [] }, savedPointSources: [] });
const hub = base.townRows.get('g8l_hub');
const projection = { ...base, farmRows: new Map(),
  townRows: new Map([['g8l_hub', hub], ['prontera', { ...hub, map: 'prontera', name: 'Prontera', minLevel: 1,
    landing: { x: 150, y: 180 } }]]) };

// Fake PaNotifyRelay surface: mirror/onEvent/watching only (no subscribe, no DB).
class FakeRelay {
  constructor(watched = true) { this.listeners = new Set(); this.rev = null; this.watched = watched; }
  mirror(id) { return id === 2 && this.rev !== null ? { epoch: 'e1', seq: 1, f: { rev: this.rev } } : null; }
  watching(id) { return id === 2 && this.watched; }
  onEvent(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  push(rev) { this.rev = rev; for (const listener of [...this.listeners]) listener({ type: 'delta', cid: 2, f: { rev } }); }
}

// Native model: stop_farm confirms at once; the live-status row (DB) and the push follow `exportDelayMs` later,
// export first, then push (Native notify_confirmed_impl order). `afterStop` is what Native exports after the stop.
function server({ relay = new FakeRelay(), exportDelayMs = 20, push = true, afterStop = { mode: 'PERSISTENT_IDLE', phase: 'IDLE' },
  setTimer = setTimeout, initial = {} } = {}) {
  const commands = [], commandRows = new Map(), account = { accountId: 1, characterId: 2 };
  const native = { mode: 'AUTO_FARM', phase: 'COMBAT', revision: 7, map: 'moc_fild01', ...initial };
  let db = { ...native }, marker = null;
  const reads = { controller: 0, live: 0 }, waits = [];
  const controller = () => ({ available: true, controller: 'SERVER_AGENT', agentMode: db.mode, revision: db.revision,
    liveStatus: { fresh: true, map: db.map, revision: db.revision, zeny: 1_000_000 } });
  const context = { HttpError, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    createTeleportRequestDedupe, manualTravelIntent, teleportRequestId,
    teleportStepCommandId, randomUUID, worldMapTeleportDecision, worldMapTeleportCost,
    farmOperations: createFarmOperationLifecycle(), playerWorldMapProjection: projection,
    pendingRelocations: new Map(), deferredFarmResume: new Map(), relocationRequests: new Set(),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000, nativeSupplyPolicyCommandEnabled: false,
    worldMapTownFlagMaps: new Set(['prontera']),
    sql: async () => '0', // G8L-211 雙來源：SQL 只剩冷卻；等級／Zeny／儲存據點來自 Native 推送
    pushReadModel: { snapshot: () => ({ baseLevel: 99, zeny: 1_000_000 }), savePoint: () => ({ map: 'g8l_hub', x: 19, y: 16 }) },
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: db.map, zeny: 1_000_000, agentMode: db.mode }),
    readCharacterControllerStatus: async () => { reads.controller++; return controller(); },
    // P-ASYNC-1 supply guard at the route entry: never supplying here (test-town-reset-supply-guard covers it).
    refuseWhileSupplying: () => {},
    pushedLiveStatusRow: async () => { reads.live++;
      return { resident: true, ageMs: 0, revision: db.revision, hp: 100, runtimePhase: db.phase }; },
    readAgentStateRow: async () => null,
    readPersistedRelocation: async () => marker,
    persistedRelocationPath: () => 'in-memory-only', writeJsonAtomic: async (_, value) => { marker = value; },
    writePersistedRelocation: async (_, targetMap, kind, extra) => { marker = { targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { marker = null; },
    getOwnershipCommand: async (_, charId, id) => {
      if (!commandRows.has(id)) throw new HttpError(404, 'command_not_found');
      return commandRows.get(id);
    },
    queueOwnershipCommand: async (_, charId, command, payload) => {
      const row = { ...command, commandId: command.commandId ?? randomUUID(), payload, status: 'QUEUED' };
      commands.push(row); commandRows.set(row.commandId, row); return row;
    },
    waitForResetCommand: async (_, charId, id) => {
      Object.assign(native, afterStop, { revision: native.revision + 1 });
      const exportTimer = setTimeout(() => { db = { ...native }; if (push) relay.push(native.revision); }, exportDelayMs);
      if (exportDelayMs >= 10_000) exportTimer.unref(); // never meant to fire
      return Object.assign(commandRows.get(id), { status: 'CONFIRMED', resultingRevision: native.revision });
    },
    awaitLiveRevision: (charId, revision, timeoutMs) => {
      waits.push({ charId, revision, timeoutMs });
      return awaitLiveRevision(relay, charId, revision, timeoutMs, { setTimer });
    },
    readGrindTarget: async () => null,
    requestBody: async request => request.body,
    json: (_, statusCode, body) => ({ statusCode, body }),
  };
  const handler = runInNewContext(`${availability}\n${queue}\n(async (request, response, url, account) => {${route}})`, context);
  return { commands, reads, waits, relay, marker: () => marker,
    post: async (body) => {
      try { return await handler({ method: 'POST', body }, {}, { pathname: '/api/world-map-teleport' }, account); }
      catch (error) { return { statusCode: error.statusCode ?? error.status, body: { error: error.message } }; }
    } };
}
let checks = 0;

// Keep unresolved route migration red, but do not let it prevent valid pushed-wait helper cases from executing.
test('manual travel route contract (migration incomplete)', async () => {
// 1. P7 (flow-verify 3a, 3c): rainbow town and "return to World Tree" while farming succeed on the FIRST press.
for (const mapId of ['g8l_hub', 'prontera']) {
  const s = server(), started = Date.now();
  const result = await s.post({ mapId, requestId: randomUUID() });
  console.log(JSON.stringify({ case: `farming-${mapId}-first-press`, statusCode: result.statusCode,
    error: result.body?.error ?? null, reason: result.body?.reason ?? null, actions: s.commands.map(row => row.action),
    reads: s.reads, waits: s.waits.length, elapsedMs: Date.now() - started }));
  assert.equal(result.statusCode, 202, `first press must queue the teleport, got ${JSON.stringify(result.body)}`);
  assert.equal(result.body.reason, 'WORLD_MAP_TELEPORT_QUEUED');
  assert.deepEqual(s.commands.map(row => row.action), ['stop_farm', 'world_map_teleport']);
  assert.equal(s.commands[1].expectedRevision, 8, 'teleport uses the confirmed stop revision');
  assert.equal(s.commands[1].payload.targetMap, mapId);
  // Same request, bounded work: route read + 2 settlement rounds, one event-driven wait for revision 8.
  assert.equal(s.reads.controller, 3); assert.equal(s.reads.live, 2);
  assert.deepEqual(s.waits.map(({ charId, revision }) => [charId, revision]), [[2, 8]]);
  assert.equal(s.waits[0].timeoutMs ?? LIVE_REVISION_WAIT_MS, 3000);
  assert.equal(s.relay.listeners.size, 0, 'wait listener removed');
  checks++;
}

// 2. At most 2 rounds: the push arrives but Native is still not idle -> 409, one Stop, no third read, no teleport.
{
  const s = server({ afterStop: { mode: 'AUTO_FARM', phase: 'COMBAT' } });
  const result = await s.post({ mapId: 'g8l_hub', requestId: randomUUID() });
  assert.equal(result.statusCode, 409); assert.equal(result.body.error, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.deepEqual(s.commands.map(row => row.action), ['stop_farm'], 'Stop is never reissued');
  assert.equal(s.reads.controller, 3); assert.equal(s.reads.live, 2); assert.equal(s.waits.length, 1);
  checks++;
}

// 3. No viewer holds the channel: no push can come, so there is no wait; round 2 reads once and fails closed.
{
  const timers = [];
  const s = server({ relay: new FakeRelay(false), push: false, exportDelayMs: 60_000,
    setTimer: (fn, ms) => { timers.push(ms); return { unref() {}, handle: setTimeout(fn, ms) }; } });
  const started = Date.now();
  const result = await s.post({ mapId: 'g8l_hub', requestId: randomUUID() });
  assert.equal(result.statusCode, 409); assert.equal(result.body.error, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(timers.length, 0, 'no timer without a channel'); assert.ok(Date.now() - started < 1000);
  assert.equal(s.reads.controller, 3); assert.equal(s.reads.live, 2);
  checks++;
}

// 4. The push is lost but the periodic export already landed: the 3 s cap ends the wait, ONE read decides.
{
  const timers = [];
  const s = server({ push: false, exportDelayMs: 0,
    setTimer: (fn, ms) => { timers.push(ms); return { unref() {}, handle: setTimeout(fn, 5) }; } });
  const result = await s.post({ mapId: 'g8l_hub', requestId: randomUUID() });
  assert.equal(result.statusCode, 202, JSON.stringify(result.body));
  assert.deepEqual(timers, [3000]); assert.equal(s.reads.controller, 3); assert.equal(s.reads.live, 2);
  assert.equal(s.relay.listeners.size, 0);
  checks++;
}

// 5. Already idle: no Stop, no wait, one settlement round.
{
  const s = server({ initial: { mode: 'PERSISTENT_IDLE', phase: 'IDLE' } });
  const result = await s.post({ mapId: 'g8l_hub', requestId: randomUUID() });
  assert.equal(result.statusCode, 202); assert.deepEqual(s.commands.map(row => row.action), ['world_map_teleport']);
  assert.equal(s.waits.length, 0); assert.equal(s.reads.controller, 2); assert.equal(s.reads.live, 1);
  checks++;
}

// 6. Static: the settlement block is bounded (2 rounds), has no timer/sleep re-read, waits only via the helper.
assert.doesNotMatch(settle, /\bsleep\(|setTimeout|setInterval|while\s*\(/);
assert.match(settle, /round < 2/);
assert.equal((settle.match(/awaitLiveRevision\(/g) ?? []).length, 1);
assert.match(source, /function awaitLiveRevision\(charId, revision, timeoutMs\) \{\s*return awaitLiveRevisionOnRelay\(stateSseBroker\.relay, charId, revision, timeoutMs,\s*\{ onAbort: wake => farmOperations\.onSuperseded\(wake\) \}\);/);
checks++;
});

// 7. awaitLiveRevision unit: event-driven, one listener, no DB, ends on reach/gone/released/cap.
test('pushed live-revision helper cleans listeners on reach, loss, cap and supersession', async () => {
  const helperSource = await readFile(join(stack, 'persistent-agent/await-live-revision.mjs'), 'utf8');
  assert.doesNotMatch(helperSource, /\bsql\(|readPersistent|readCharacter|setInterval|\.subscribe\(|requestSnapshot/);
  const never = () => ({ unref() {} });
  const counted = () => { const timers = []; return { timers, setTimer: (fn, ms) => { timers.push(ms); return { unref() {} }; } }; };
  const r1 = new FakeRelay(); r1.rev = 8;
  assert.equal(await awaitLiveRevision(r1, 2, 8, undefined, { live: r1, setTimer: never }), true, 'already reached');
  assert.equal(r1.listeners.size, 0);
  assert.equal(await awaitLiveRevision(null, 2, 8), false, 'no relay');
  assert.equal(await awaitLiveRevision(r1, 2, Number.NaN, undefined, { live: r1 }), false, 'invalid revision');
  const r2 = new FakeRelay(false), c2 = counted();
  assert.equal(await awaitLiveRevision(r2, 2, 8, undefined, { ...c2, live: r2 }), false, 'no channel'); assert.deepEqual(c2.timers, []);
  const r3 = new FakeRelay(), c3 = counted();
  const p3 = awaitLiveRevision(r3, 2, 8, undefined, { ...c3, live: r3 });
  assert.deepEqual(c3.timers, [3000]); assert.equal(r3.listeners.size, 1);
  for (const listener of [...r3.listeners]) { // another character's frames never end this wait
    listener({ type: 'delta', cid: 3, f: { rev: 99 } }); listener({ type: 'gone', cid: 3 }); listener({ type: 'released', cid: 3 });
  }
  r3.push(7); // older revision keeps waiting
  let settled = false; p3.then(() => { settled = true; }); await new Promise(r => setImmediate(r));
  assert.equal(settled, false); r3.push(9);
  assert.equal(await p3, true); assert.equal(r3.listeners.size, 0);
  for (const type of ['gone', 'released']) {
    const r = new FakeRelay(), p = awaitLiveRevision(r, 2, 8, undefined, { live: r, setTimer: never });
    for (const listener of [...r.listeners]) listener({ type, cid: 2 });
    assert.equal(await p, false, type); assert.equal(r.listeners.size, 0);
  }
  const r4 = new FakeRelay(); let fire;
  const p4 = awaitLiveRevision(r4, 2, 8, 3000, { live: r4, setTimer: (fn) => { fire = fn; return { unref() {} }; } });
  fire(); assert.equal(await p4, false, 'cap'); assert.equal(r4.listeners.size, 0);
  r4.push(8); // a late push after the cap is ignored
  // A transport whose onEvent returns no unsubscribe must not hang the wait: the cap still ends it.
  const r5 = new FakeRelay(); r5.onEvent = () => undefined;
  let fire5; const p5x = awaitLiveRevision(r5, 2, 8, 3000, { live: r5, setTimer: (fn) => { fire5 = fn; return { unref() {} }; } });
  fire5(); assert.equal(await p5x, false, 'cap without unsubscribe');
  // A superseded request ends its wait at once and leaves no listener or timer behind.
  const r6 = new FakeRelay(); let wake6, cleared6 = 0;
  const p6x = awaitLiveRevision(r6, 2, 8, 3000, { live: r6, setTimer: () => ({ unref() {} }), clearTimer: () => { cleared6++; },
    onAbort: (wake) => { wake6 = wake; return () => { wake6 = null; }; } });
  assert.equal(r6.listeners.size, 1); wake6();
  assert.equal(await p6x, false, 'superseded'); assert.equal(r6.listeners.size, 0); assert.equal(cleared6, 1); assert.equal(wake6, null);
  const r7 = new FakeRelay(); // already superseded when the wait starts: never subscribes
  assert.equal(await awaitLiveRevision(r7, 2, 8, 3000, { live: r7, setTimer: never, onAbort: (wake) => { wake(); return () => {}; } }), false);
  assert.equal(r7.listeners.size, 0);
  // Real relay: watching() is true only while a viewer channel exists and the character is not gone.
  const { PaNotifyRelay } = await import(pathToFileURL(join(stack, 'pa-notify-relay.mjs')));
  const transport = { onEvent(fn) { this.fn = fn; }, onState() {}, subscribe() {}, unsubscribe() {}, requestSnapshot() { return true; } };
  const relay = new PaNotifyRelay({ transport });
  const { createLiveProjection } = await import(pathToFileURL(join(stack, 'pa-live-projection.mjs')));
  const live = createLiveProjection({ relay }); // registers before the wait's listener, like the broker
  assert.equal(relay.watching(2), false); relay.subscribe(2, 'tok');
  assert.equal(relay.watching(2), true);
  const p5 = awaitLiveRevision(relay, 2, 8, undefined, { live, setTimer: never });
  transport.fn({ v: 1, t: 'full', cid: 2, epoch: 'e', seq: 1, f: { rev: 8 } });
  assert.equal(await p5, true);
  const p6 = awaitLiveRevision(relay, 2, 9, undefined, { live, setTimer: never });
  transport.fn({ v: 1, t: 'gone', cid: 2, epoch: 'e', seq: 2 });
  assert.equal(await p6, false); assert.equal(relay.watching(2), false);
  relay.unsubscribe(2); assert.equal(relay.watching(2), false);
  console.log('W_SETTLE_LIVE_REVISION_HELPER_PASS live=NOT_RUN route=SEE_NODE_TEST_RESULT');
});
