// G8L-211 P-MIRROR-INV: a map-change full (r=MAP: warp, Fly Wing teleport while farming, respawn) carries the inventory
// summary {gen,n} without d, because Native's viewer already holds the bag (ghost-island-rathena
// src/map/persistent_agent_notify.hpp inventory_feed and set_resync_handler). The relay mirror must keep its slots across
// that full in the same epoch, or the Web item check finds no slot and answers 400 「遊戲伺服器尚未同步此道具」
// (integration rehearsal R6: 43 of 60 potions while farming). Offline: FakeHub (the Native reference model), the real
// relay, push read model, stream broker and queueItemAction source under node:vm; no Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import '../ops/ro-stack/dashboard/state-delta.js';
import '../ops/ro-stack/dashboard/supply-travel-guard.js';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { FakeHub, FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/character-query.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
  }
}

const CID = 7;
const account = { accountId: 1, characterId: CID };
const BAG = { gen: 44, n: 3, d: [{ i: 2, id: 601, n: 20 }, { i: 5, id: 501, n: 97 }, { i: 9, id: 1101, n: 1, eq: 2 }] };
const slotsOf = f => (f?.inv?.d ?? []).map(slot => `${slot.i}:${slot.id}x${slot.n}`).sort();

// Native as measured in R6: SUB -> full (inv d:[]) + bag delta r=SUB; farming -> Fly Wing teleport = full r=MAP, no d.
function nativeRig() {
  const hub = new FakeHub({ f: { phase: 'AUTO_FARM', mode: 'AUTO_FARM', hp: [10, 10], resident: true, map: 'pay_dun00', x: 21, y: 183, inv: BAG } });
  const relay = new PaNotifyRelay({ transport: hub.connect() });
  const live = createLiveProjection({ relay });
  const model = createPushReadModel({ mirror: id => live.mirror(id) });
  const events = [];
  relay.onEvent(event => { events.push(event); model.accept(event); });
  return { hub, relay, live, model, events };
}

// queueItemAction reading the real push read model with the real findInventoryEntry; records every queued command.
function itemAction(model) {
  const commands = [];
  const guard = globalThis.SupplyTravelGuard;
  // G8L-211 P-ASYNC-Q: names the sliced code now uses (mirror revision symbol, W2 view builder).
  const context = vm.createContext({ ITEM_ACTIONS, HttpError, Number, String, Set, Map, Date, Array, STATE_REVISION: Symbol('push-mirror.revision'),
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, // the real guard API: outside an HTTP scope it is transparent
    isSupplyTravelBlocked: guard.isSupplyTravelBlocked, isSupplyTravelItemBlocked: guard.isSupplyTravelItemBlocked,
    SUPPLY_TRAVEL_BLOCKED_TEXT: guard.SUPPLY_TRAVEL_BLOCKED_TEXT,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production', instanceId: () => 'test',
    currentCharacterLiveSnapshot: async () => model.snapshot(account), equipmentRestriction: () => null,
    farmOperations: createFarmOperationLifecycle(), pendingRelocations: new Map(), relocationRequests: new Set(),
    readPersistedRelocation: async () => null,
    readAgentStateRow: async () => ({ revision: 8, agentMode: 'AUTO_FARM' }),
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT', agentMode: 'AUTO_FARM', revision: 8 }),
    queueCanaryAutomation: async () => { throw new Error('no farm command expected'); },
    queueOwnershipCommand: async (_a, _id, request) => { commands.push(request); return { commandId: request.commandId, status: 'QUEUED' }; },
  });
  vm.runInContext(`${fn('findInventoryEntry')}\n${fn('queueItemAction')}`, context);
  const use = async (inventoryIndex, commandId) => {
    try { await context.queueItemAction(account, { action: 'use', inventoryIndex, inventoryGeneration: 44, commandId }); return null; }
    catch (error) { return error; }
  };
  return { use, commands };
}

test('R6 repro: after the farming teleport full (r=MAP, inv without d) the relay mirror still holds every bag slot', () => {
  const { hub, relay, live, events } = nativeRig();
  try {
    relay.subscribe(CID, 'page.a');
    assert.deepEqual(slotsOf(live.mirror(CID).f), ['2:601x20', '5:501x97', '9:1101x1'], 'SUB full + bag delta fill the mirror');
    const map = hub.teleport(CID, { x: 149, y: 142 });
    assert.equal(map.r, 'MAP');
    assert.deepEqual(Object.keys(map.f.inv).sort(), ['gen', 'n'], 'fixture is Native: the MAP full carries the summary only');
    const mirror = live.mirror(CID);
    assert.equal(mirror.seq, map.seq, 'the MAP full was applied');
    assert.deepEqual([mirror.f.x, mirror.f.y], [149, 142], 'its other fields replace the mirror');
    assert.deepEqual(slotsOf(mirror.f), ['2:601x20', '5:501x97', '9:1101x1'], 'the bag survives the MAP full');
    assert.equal(mirror.f.inv.gen, 44);
    // A bag change after the full is a slot delta and merges into the kept slots.
    hub.push(CID, { inv: { gen: 45, n: 3, d: [{ i: 5, id: 501, n: 96 }] } });
    assert.deepEqual(slotsOf(live.mirror(CID).f), ['2:601x20', '5:501x96', '9:1101x1']);
    assert.equal(live.mirror(CID).f.inv.gen, 45);
    // Live viewers get Native's MAP full as sent (no bag re-sent every teleport); their client keeps its slots.
    const forwarded = events.filter(event => event.type === 'full').at(-1);
    assert.equal(forwarded.seq, map.seq);
    assert.equal(forwarded.f.inv.d, undefined, 'the forwarded MAP full is not padded with the bag');
    assert.equal(relay.mirror, undefined, 'the relay offers no mirror');
    assert.equal('f' in relay.channels.get(CID), false, 'the relay channel holds no field values');
  } finally { relay.stop(); }
});

test('R6 repro: drinking a potion after the farming teleport is queued, not refused with 400', async () => {
  const { hub, relay, model } = nativeRig();
  try {
    relay.subscribe(CID, 'page.a');
    const action = itemAction(model);
    assert.equal(await action.use(5, 'c1'), null, 'accepted before the teleport');
    for (let n = 0; n < 3; n += 1) hub.teleport(CID, { x: 30 + n, y: 40 + n }); // ~12 s apart while farming
    const error = await action.use(5, 'c2');
    assert.equal(error?.message, undefined, `refused after the MAP full: ${error?.message}`);
    assert.deepEqual(action.commands.map(c => [c.action, c.itemId, c.inventoryIndex, c.commandId]),
      [['use_item', 501, 5, 'c1'], ['use_item', 501, 5, 'c2']]);
    assert.equal(model.snapshot(account).inventory.find(item => item.inventoryIndex === 5)?.amount, 97);
  } finally { relay.stop(); }
});

// G8L-211 M4 W4: a connect/resubscribe full is Native's answer to the viewer's SNAP (d:[] then every slot as a delta), never
// one put together from a mirror (RCA (b) gap 1: a full without the slots that follow left the bag on 「背包載入中」).
class SlowResponse extends EventEmitter {
  constructor() { super(); this.frames = []; this.blocked = true; this.writableEnded = false; }
  writeHead() {}
  write(frame) { this.frames.push(frame); return !this.blocked; }
  drain() { this.blocked = false; this.emit('drain'); }
  end() { this.writableEnded = true; }
}
const sseEvents = name => response => response.frames.filter(frame => frame.split('\n').includes(`event: ${name}`))
  .map(frame => JSON.parse(frame.split('\n').find(line => line.startsWith('data: ')).slice(6)));
const sseFulls = sseEvents('full'), sseDeltas = sseEvents('delta');

// P0 W-P0a: a drain writes nothing (no frame is dropped below the per-viewer cap). M4 W4: a reconnect after the teleport asks
// Native once (SNAP) and gets every bag slot back from its answer. The live viewer gets the MAP full as Native sent it.
test('a reconnect after the teleport takes the Native SNAP answer, which rebuilds every bag slot', () => {
  const { hub, relay } = nativeRig();
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000, loadState: async () => { throw Error('DB/API forbidden'); } });
  try {
    broker.applySettings({ delta: true });
    const response = new SlowResponse();
    broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'page.a', request: { url: '/api/state-stream' } });
    hub.teleport(CID, { x: 149, y: 142 });
    const fulls = sseFulls(response).length;
    response.drain();
    assert.equal(sseFulls(response).length, fulls, 'the drain writes no full');
    assert.deepEqual([sseFulls(response).at(-1).f.x, sseFulls(response).at(-1).f.y], [149, 142], 'the live viewer got the MAP full');
    const again = new SlowResponse(); again.blocked = false;
    broker.subscribe({ response: again, accountId: 1, characterId: CID, optIn: true, token: 'page.a', resume: true, forceFull: true, request: { url: '/api/state-stream' } });
    const last = sseFulls(again).at(-1);
    assert.equal(hub.received.filter(line => line === `SNAP ${CID}`).length, 1, 'one SNAP for the reconnect');
    assert.equal(sseFulls(again).length, 1, 'one connect full: the Native SNAP answer');
    assert.deepEqual([last.f.x, last.f.y], [149, 142]);
    assert.deepEqual(last.f.inv.d, [], 'the SNAP full is a fresh baseline');
    const slots = sseDeltas(again).flatMap(frame => frame.f?.inv?.d ?? []);
    assert.deepEqual(slotsOf({ inv: { d: slots } }), ['2:601x20', '5:501x97', '9:1101x1'], 'the bag follows as Native slot deltas');
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); }
});

// Controls: the slots are kept only within the same epoch while the mirror is in step; anything else starts over.
function wireRig(token) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => ({}), clearTimer: () => {} });
  const live = createLiveProjection({ relay, clock: () => 1000 });
  relay.subscribe(CID, token);
  transport.emit(full(10, { inv: { gen: 44, n: 3, d: [] } }));
  transport.emit(delta(11, { inv: BAG }));
  assert.deepEqual(slotsOf(live.mirror(CID).f), ['2:601x20', '5:501x97', '9:1101x1']);
  return { transport, relay, live };
}
const MAP_INV = { gen: 44, n: 3 };

test('control: a full of another epoch (map-server restart) does not keep the old slots', () => {
  const { transport, relay, live } = wireRig();
  transport.emit({ ...full(1, { inv: MAP_INV }, 'e2'), r: 'MAP' });
  assert.equal(live.mirror(CID).epoch, 'e2');
  assert.equal(live.mirror(CID).f.inv.d, undefined, 'no slot of epoch e1 in the e2 mirror');
});

test('control: after a seq gap the next full without d does not resurrect slots the lost deltas may have changed', () => {
  const { transport, relay, live } = wireRig();
  transport.emit(delta(13, { zeny: 1 }));
  assert.equal(live.mirror(CID), null, 'gap: waiting for a full');
  transport.emit({ ...full(14, { inv: MAP_INV }), r: 'MAP' });
  assert.equal(live.mirror(CID).f.inv.d, undefined);
});

test('control: after gone the next full without d does not resurrect the slots', () => {
  const { transport, relay, live } = wireRig();
  transport.emit({ v: 1, t: 'gone', cid: CID, epoch: 'e1', seq: 12, ts: 1, r: 'NOT_RESIDENT', f: {} });
  transport.emit({ ...full(13, { inv: MAP_INV }), r: 'LOAD' });
  assert.equal(live.mirror(CID).f.inv.d, undefined);
});

test('control: a viewer with another token takes over the channel, the next full without d does not keep the slots', () => {
  const { transport, relay, live } = wireRig('page.a');
  relay.subscribe(CID, 'page.b');
  transport.emit({ ...full(12, { inv: MAP_INV }), r: 'MAP' });
  assert.equal(live.mirror(CID).seq, 12, 'the takeover full was applied');
  assert.equal(live.mirror(CID).f.inv.d, undefined, 'the bag is re-read by the new SUB, not inherited from the old token');
});

test('control: an item consumed by the teleport (Fly Wing, n:0 delta after the MAP full) is gone from the kept slots', () => {
  const { transport, relay, live } = wireRig('page.a');
  transport.emit({ ...full(12, { inv: { gen: 45, n: 2 } }), r: 'MAP' });
  assert.deepEqual(slotsOf(live.mirror(CID).f), ['2:601x20', '5:501x97', '9:1101x1'], 'kept until Native says otherwise');
  transport.emit(delta(13, { inv: { gen: 45, n: 2, d: [{ i: 2, id: 601, n: 0 }] } }));
  assert.deepEqual(slotsOf(live.mirror(CID).f), ['5:501x97', '9:1101x1'], 'the vanished slot is deleted by its n:0 delta');
  assert.equal(live.mirror(CID).f.inv.n, 2);
});

test('control: a fresh-baseline full (SUB/SNAP, inv d:[]) still replaces the slot set', () => {
  const { transport, relay, live } = wireRig();
  transport.emit({ ...full(12, { inv: { gen: 46, n: 0, d: [] } }), r: 'SNAP_REQUEST' });
  assert.deepEqual(live.mirror(CID).f.inv, { gen: 46, n: 0, d: [] });
  transport.emit(delta(13, { inv: { gen: 46, n: 1, d: [{ i: 1, id: 909, n: 3 }] } }));
  assert.deepEqual(slotsOf(live.mirror(CID).f), ['1:909x3']);
});

test('control: the browser client keeps its bag across the same MAP full (one pipeline, no re-read)', () => {
  let state = { derived: {}, running: false };
  const client = globalThis.StateDelta.createDeltaClient({ getState: () => state, fullState() {}, reconnect() {}, flashSupply() {},
    apply(patch) { state = { ...state, ...patch, derived: { ...state.derived, ...patch.derived } }; } });
  client.handle('full', { cid: CID, epoch: 'e1', seq: 10, f: { phase: 'AUTO_FARM', inv: { gen: 44, n: 3, d: [] } } });
  client.handle('delta', { cid: CID, epoch: 'e1', seq: 11, f: { inv: BAG } });
  client.handle('full', { cid: CID, epoch: 'e1', seq: 12, f: { phase: 'AUTO_FARM', x: 149, inv: MAP_INV } });
  assert.deepEqual((state.inventory ?? []).map(item => item.inventoryIndex).sort((a, b) => a - b), [2, 5, 9]);
});
