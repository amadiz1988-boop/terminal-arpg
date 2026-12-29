// G8L-211 r14e5: isolated Web transport contracts; no runtime/DB/production access.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {CombatSseBroker} from '../ops/ro-stack/combat-sse.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {nativeTestRelay} from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const context = {setTimeout, clearTimeout};
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
const store = () => {const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k)};};
const id = '123e4567-e89b-42d3-a456-426614174000';
const controller = {charId: 7, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  agentEnabled: true, revision: 21, agentMode: 'PERSISTENT_IDLE',
  liveStatus: {fresh: true, resident: true, revision: 21, map: 'g8l_hub'}};
const receipt = {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: id, serviceKind: 'MERCHANT',
  npcName: 'Tool Dealer', targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP',
  travelMode: 'HUB_DIRECT', ready: true, resultingRevision: 21, x: 19, y: 16};
const snapshot = {charId: 7, revision: 21, available: true, consistent: true, map: 'g8l_hub',
  shops: [{npcName: 'Tool Dealer', targetMap: 'g8l_hub'}]};
const serviceCommand = {charId: 7, commandId: id, action: 'service_enter', status: 'CONFIRMED', resultingRevision: 21, receipt};
const ownership = {charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 20};
// G8L-211 W2-B (指令結果推送合約 v0.4 §5, §6, §9.1 B5): a command result never carries controller/snapshot. Native live fields arrive
// on the state stream (here: bus.observe, as the delta client does), the command row as a command frame, and a service window
// reads its data once after READY. `deliver` below turns the old {command, controller, snapshot} test data into exactly that.
const SERVICE_READ = '/api/merchant?view=state';
const liveOf = c => ({map: c.liveStatus.map, mode: c.agentMode, rev: c.liveStatus.revision, owner: c.controller, own: c.ownershipState, resident: c.liveStatus.resident});
function withBus(fn) {
  return async () => {const previous = globalThis.StateDelta; const raw = context.StateDelta.createCommandBus();
    globalThis.StateDelta = {commands: raw};
    const bus = {...raw, served: null, deliver(value) {
      if (value.controller) raw.observe(7, 'full', liveOf(value.controller));
      if (value.snapshot) bus.served = value.snapshot;
      return raw.deliver({command: value.command});
    }};
    try {await fn(bus);} finally {globalThis.StateDelta = previous;}};
}
for (const pushed of [false, true]) test(`r14e5: World Tree arrival uses ${pushed ? 'overtaking push' : 'POST response'}, one preflight read and no post-action GET`, withBus(async bus => {
  const calls = [], storage = store();
  const command = {commandId: id, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED'};
  const control = createHubReturn({storage, newId: () => id, request: async (path, options) => {
    calls.push([path, options?.method ?? 'GET']);
    if (!options) {assert.equal(calls.length, 1); return {...controller, liveStatus: {...controller.liveStatus, map: 'field'}};}
    assert.equal(JSON.parse(options.body).requestId, id);
    if (pushed) {bus.deliver({command, controller}); return {command: {...command, status: 'QUEUED'}};}
    return {command, controller};
  }});
  assert.equal((await control.run(7)).status, 'ARRIVED');
  assert.deepEqual(calls.map(c => c[1]), ['GET','POST']);
  assert.equal(storage.getItem(hubReturnPendingKey(7)), null);
}));

test('r14e5: pending World Tree retry reuses ID; missing or wrong-character arrival never succeeds or reads back', async () => {
  const previous = globalThis.StateDelta; globalThis.StateDelta = {commands: {wait: async () => null, waitJoin: async () => null, deliver() {}}};
  try {
    const storage = store(), calls = [];
    storage.setItem(hubReturnPendingKey(7), JSON.stringify({charId: 7, requestId: id}));
    const control = createHubReturn({storage, request: async (path, options) => {
      calls.push(path); assert.equal(options.method, 'POST'); assert.equal(JSON.parse(options.body).requestId, id);
      return {command: {commandId: id, charId: 8, status: 'CONFIRMED'}, controller};
    }});
    assert.equal((await control.run(7)).status, 'FAILED');
    assert.equal(calls.length, 1); assert.ok(storage.getItem(hubReturnPendingKey(7)));
  } finally {globalThis.StateDelta = previous;}
});

for (const pushed of [false, true]) test(`r14e5: service entry validates the receipt from ${pushed ? 'service push' : 'POST response'} with pushed live fields and zero service reads`, withBus(async bus => {
  const calls = [], storage = store(); let films = 0;
  if (!pushed) bus.deliver({command: {...serviceCommand, status: 'QUEUED'}, controller});
  const session = new ServiceEntrySession({storage, newId: () => id, request: async (path, options) => {
    calls.push([path, options?.method ?? 'GET']);
    if (path === SERVICE_READ) return snapshot;
    if (!options) {assert.equal(path, '/api/ro/agents/7/ownership'); return {ownership};}
    if (pushed) {
      bus.deliver({command: serviceCommand, controller, snapshot});
      return {command: {...serviceCommand, status: 'QUEUED', receipt: null}};
    }
    return {command: serviceCommand};
  }});
  assert.equal(await session.enter('MERCHANT', 7, async () => {films++; return 'ended';}, {controllerHint: controller}), true);
  assert.equal(session.state, 'READY'); assert.equal(films, 0);
  assert.deepEqual(calls.map(c => c[1]), pushed ? ['GET','POST'] : ['POST']); // 12/29: an ownership already pushed is not asked for
  assert.equal(calls.some(c => c[0] === SERVICE_READ), false);
}));

// W2-B: the one service read replaces the old 'later complete projection' wait; a stale read is covered in test-service-entry-web.
test('r14e5: service waits for the later CONFIRMED push and preserves the film gate', withBus(async bus => {
  let posts = 0, release; const film = new Promise(resolve => release = resolve);
  const session = new ServiceEntrySession({storage: store(), newId: () => id, request: async (path, options) => {
    if (path === SERVICE_READ) return bus.served;
    if (!options) {assert.equal(path, '/api/ro/agents/7/ownership'); return {ownership};}
    posts++; bus.deliver({command: {...serviceCommand, status: 'ACCEPTED'}, controller, snapshot: {...snapshot, revision: 20}});
    return {command: {...serviceCommand, status: 'QUEUED'}};
  }});
  const crossReceipt = {...receipt, entryMode: 'CROSS_MAP', travelMode: 'TELEPORT', originMap: 'field'};
  const entering = session.enter('MERCHANT', 7, () => film);
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(session.state, 'READY');
  bus.deliver({command: {...serviceCommand, receipt: crossReceipt}, controller, snapshot});
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(session.state, 'READY', 'complete film still required');
  release('ended'); assert.equal(await entering, true); assert.equal(posts, 1);
}));

test('r14e5: settled restoration reads once; explicit pending retry replays only the same ID and consumes POST result', withBus(async bus => {
  const storage = store(), intent = {charId: 7, presentation: 'LOCAL', action: 'service_enter', commandId: id, expectedRevision: 20, serviceKind: 'MERCHANT'};
  storage.setItem('service-entry-ready-7', JSON.stringify(intent));
  bus.deliver({command: {...serviceCommand, status: 'QUEUED'}, controller});
  const calls = [];
  const session = new ServiceEntrySession({storage, request: async (path, options) => {
    calls.push(path); assert.equal(options, undefined); return path === SERVICE_READ ? snapshot : {command: serviceCommand};
  }});
  assert.equal(await session.enter('MERCHANT', 7, () => {throw Error('film must not replay');}, {restore: true}), true);
  assert.deepEqual(calls, ['/api/ro/agents/7/ownership/commands/' + id, SERVICE_READ]);
  const pending = store(); pending.setItem('service-entry-pending-7', JSON.stringify(intent)); let requests = 0;
  const failed = new ServiceEntrySession({storage: pending, request: async (path, options) => {
    requests++;
    if (path === SERVICE_READ) return snapshot;
    if (!options) throw Object.assign(Error('command_not_found'), {status: 404});
    assert.equal(options.method, 'POST'); assert.equal(JSON.parse(options.body).commandId, id);
    return {command: serviceCommand};
  }});
  assert.equal(await failed.enter('MERCHANT', 7, async () => 'ended'), true);
  assert.equal(requests, 2); assert.equal(pending.getItem('service-entry-pending-7'), null);
}));

test('r14e5: non-delta adapters are rejected before any read; no whole-state client handler remains', async () => {
  for (const options of [{optIn: false, relay: nativeTestRelay()}, {optIn: true, relay: null}]) {
    let reads = 0, status;
    const broker = new StateSseBroker({relay: options.relay, loadState: async () => {reads++; throw Error('read forbidden');}});
    broker.applySettings({delta: true});
    assert.equal(broker.subscribe({...options, characterId: 7, accountId: 1,
      response: {writeHead(s) {status = s;}, end() {}}}), false);
    assert.equal(status, 503); assert.equal(reads, 0);
  }
  assert.doesNotMatch(playerPageSource(), /addEventListener\('state',/);
  assert.doesNotMatch(read('ops/ro-stack/state-sse.mjs'), /event: 'state'|id: 'legacy'/);
});

test('r14e5: dead reconciliation/stat/combat loaders stay removed; combat accepts Native publication without a loader', () => {
  const dashboard = read('ops/ro-stack/dashboard.mjs');
  for (const symbol of ['loadCombatSseFrame','waitForStatDomainChange','waitForCharacterCommandResult','bridgeResult','SOUTH_GATE_FARM_MAP']) assert.ok(!dashboard.includes(symbol), symbol);
  assert.doesNotMatch(read('ops/ro-stack/persistent-agent/south-gate-spawn.mjs'), /createDirectAutoFarm|listPending|readController|directAutoFarmDecision/);
  const broker = new CombatSseBroker();
  assert.equal(broker.loadFrame, undefined); assert.equal(typeof broker.publish, 'function');
});
