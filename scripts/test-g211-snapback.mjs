// G8L-211: only Native full/delta/position frames advance live coordinates; action-read bodies remain cold.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, freshestPosition } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const { createDeltaClient } = context.StateDelta;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);

// Browser model: the position on screen after every application of a full, a pushed partial or a live-position sample.
function browser() {
  const shown = { map: null, x: null, y: null };
  const history = [];
  const show = (map, x, y) => {
    if (x === undefined || y === undefined) return;
    Object.assign(shown, { map: map ?? shown.map, x, y });
    history.push(`${shown.x},${shown.y}`);
  };
  const client = createDeltaClient({
    getState: () => null,
    apply: (partial) => show(partial.derived?.map, partial.derived?.playerX, partial.derived?.playerY),
    fullState: (body) => show(body.derived?.map, body.derived?.playerX, body.derived?.playerY),
    reconnect: () => {},
  });
  return { client, history, shown, sample: (map, x, y, updatedAt) => { client.adoptPosition({ map, x, y, updatedAt }); show(map, x, y); } };
}

function rig({ clock = Date.now } = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const live = { map: 'field', playerX: 97, playerY: 174, updatedAt: clock() };
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 7, x: live.playerX, y: live.playerY }, derived: { ...live }, n: live.updatedAt } }),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const view = browser();
  const response = {
    writes: [], handlers: {},
    writeHead() {}, end() { response.writableEnded = true; }, once() {},
    write(chunk) {
      response.writes.push(String(chunk));
      const type = eventOf(String(chunk));
      if (['full', 'delta', 'gone', 'patch'].includes(type)) view.client.handle(type, dataOf(String(chunk)));
      return true;
    },
  };
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-1-aaaaaa' });
  // Native supplies the baseline; subsequent live coordinates arrive on the same pushed channel.
  transport.emit(full(1, { map: 'field', x: 97, y: 174 }));
  return { broker, transport, live, view, response, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('Native deltas remain authoritative when action reads return newer, conflicting body positions', async () => {
  let now = 1000;
  const { broker, transport, live, view, response, close } = rig({ clock: () => now });
  try {
    assert.equal(view.history.at(-1), '97,174');
    for (let step = 1; step <= 6; step += 1) {
      now += 1000;
      transport.emit(delta(step + 1, { x: 97 + step, y: 174 + step }));
      Object.assign(live, { playerX: 10, playerY: 11, updatedAt: now + 500 });
      const viewer = broker.viewers.values().next().value;
      broker.requireFull(viewer, 'action');
      viewer.dirty = true; // the retained explicit-action read, not a periodic refresh
      await broker.flush();
    }
    const reads = response.writes.filter((chunk) => eventOf(chunk) === 'full' && dataOf(chunk).reason === 'action').map(dataOf);
    assert.equal(reads.length, 6, 'each explicit action full was delivered');
    assert.deepEqual(reads.map((frame) => [frame.f.x, frame.f.y, frame.pt]),
      [[98, 175, 2000], [99, 176, 3000], [100, 177, 4000], [101, 178, 5000], [102, 179, 6000], [103, 180, 7000]]);
    const seen = view.history.map((entry) => entry.split(',').map(Number));
    for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i][0] >= seen[i - 1][0], `x went back: ${view.history.join(' ')}`);
    assert.equal(view.history.at(-1), '103,180');
  } finally { close(); }
});

test('full position selection is Native-only with older/newer/cross-map/missing-coordinate bodies', () => {
  const mirror = { f: { map: 'field', x: 97, y: 174 }, updatedAt: 1000, changedAt: { x: 1000, y: 1000, map: 1000 } };
  for (const [updatedAt, map] of [[2000, 'field'], [900, 'field'], [3000, 'town'], [undefined, 'field']]) {
    const body = { character: { charId: 7, x: 120, y: 180 }, derived: { map, playerX: 120, playerY: 180, updatedAt }, inventory: ['cold'] };
    const picked = freshestPosition(mirror, body);
    assert.deepEqual([picked.f.x, picked.f.y, picked.pt], [97, 174, 1000]);
    assert.deepEqual([picked.state.derived.playerX, picked.state.character.y], [97, 174], 'body never carries a conflicting live coordinate');
    assert.deepEqual(picked.state.inventory, ['cold'], 'cold fields remain available');
    assert.equal(body.character.x, 120, 'projection does not mutate the cold body');
    const absent = freshestPosition({ ...mirror, f: { map: 'field' } }, body);
    assert.deepEqual([absent.f.x, absent.f.y, absent.pt], [undefined, undefined, undefined], 'missing Native coordinates never authorize a body fallback');
  }
});

test('client: a full with an older position keeps the shown one; a map change or a newer teleport full applies', () => {
  const { client, history } = browser();
  const fullAt = (seq, f, pt, state = null) => ({ v: 1, t: 'full', cid: 7, epoch: 'e1', seq, pt, f: { phase: 'AUTO_FARM', hp: [1, 1], ...f }, ...(state ? { state } : {}) });
  const stateOf = (map, x, y) => ({ character: { charId: 7, x, y }, derived: { map, playerX: x, playerY: y } });
  client.handle('full', fullAt(1, { map: 'field', x: 97, y: 174 }, 1000, stateOf('field', 97, 174)));
  client.adoptPosition({ map: 'field', x: 140, y: 150, updatedAt: 2000 });
  history.length = 0;
  assert.equal(client.handle('full', fullAt(2, { map: 'field', x: 97, y: 174 }, 1000, stateOf('field', 97, 174))), 'full');
  // 10/28 G8L-211 pos-seq: newness is decided by Native epoch+seq only (wall-clock pt keep removed); seq 2 > seq 1 applies.
  assert.deepEqual(history, ['97,174'], `a higher-seq full applies its position: ${history}`);
  const merged = client.authoritative({ character: { charId: 7 }, derived: { map: 'field', playerX: 99, playerY: 99, updatedAt: 1500 } }, null);
  assert.equal(merged.derived.playerX, 97, 'the higher-seq full position is authoritative');
  assert.equal(client.handle('full', fullAt(3, { map: 'field', x: 10, y: 11 }, 3000, stateOf('field', 10, 11))), 'full');
  assert.equal(history.at(-1), '10,11', 'a newer same-map full (teleport) applies');
  client.adoptPosition({ map: 'field', x: 12, y: 13, updatedAt: 3500 });
  history.length = 0;
  client.handle('full', fullAt(4, { map: 'town', x: 5, y: 6 }, 1, stateOf('town', 5, 6)));
  assert.equal(history.at(-1), '5,6', 'a map change applies even with an older timestamp');
});

test('client: newer body timestamps never acquire Native position authority, while cold fields merge', () => {
  const { client } = browser();
  client.handle('full', {cid: 7, epoch: 'e1', seq: 1, pt: 1000, f: {map: 'field', x: 97, y: 174}});
  const result = client.authoritative({character: {charId: 7, name: 'cold'}, derived: {map: 'field', playerX: 120, playerY: 180, updatedAt: 9000}, cold: 42});
  assert.deepEqual([result.derived.playerX, result.derived.playerY, result.character.name, result.cold], [97, 174, 'cold', 42]);
  client.handle('full', {cid: 7, epoch: 'e2', seq: 1, pt: 1, f: {map: 'field', x: 10, y: 11}});
  assert.equal(client.authoritative({character: {charId: 7}}).derived.playerX, 10, 'new epoch resets Native freshness');
  client.suspend();
  const waiting = client.authoritative({character: {charId: 7, name: 'cold'}, derived: {map: 'other', playerX: 999, playerY: 999, updatedAt: 99999}, cold: 43});
  assert.deepEqual([waiting.derived.map, waiting.derived.playerX, waiting.cold], ['field', 10, 43], 'disconnected read models never replace last Native coordinates');
  const other = {character: {charId: 8}, derived: {map: 'other', playerX: 999}};
  assert.equal(client.authoritative(other), other, 'Native character isolation remains intact');
});

test('real publish path: a same-map teleport full beats the cached /api/state position (relay -> broker.publish -> client)', async () => {
  let now = 900;
  const { broker, transport, live, view, response, close } = rig({ clock: () => now });
  await sleep(20);
  assert.equal(view.history.at(-1), '97,174');
  Object.assign(live, { updatedAt: 5000 }); // body is newer by wall clock, but has no live authority
  const viewer = broker.viewers.values().next().value;
  broker.requireFull(viewer, 'action');
  viewer.dirty = true;
  await broker.flush();
  now = 1100;
  transport.emit(full(2, { map: 'field', x: 90, y: 90 })); // Native teleport full; cached body is both conflicting and newer
  await sleep(20);
  const fulls = response.writes.filter((chunk) => eventOf(chunk) === 'full').map(dataOf);
  const last = fulls.at(-1);
  assert.deepEqual([last.f.x, last.f.y, last.pt], [90, 90, 1100], 'full carries the mirror position and its time');
  assert.equal(last.state, undefined, 'Native full never repeats the cached API body');
  assert.equal(view.history.at(-1), '90,90', `client shows the teleport target: ${view.history}`);
  assert.ok(live.playerX === 97, 'live body was not the source');
  assert.equal(broker.metrics.fulls >= 2, true);
  close();
});
