// G8L-211: a safety-net full must never move the character back to an older position (the Native mirror
// keeps the entry coordinate until a position delta; /api/state carries the live status export).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, freshestPosition } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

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
  // The Native full carries the entry coordinate; no position delta follows (position travels through live-position).
  transport.emit(full(1, { map: 'field', x: 97, y: 174 }));
  return { broker, transport, live, view, response, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('periodic safety-net fulls never snap the character back to the entry coordinate', async () => {
  const { broker, live, view, response, close } = rig();
  await sleep(20);
  assert.equal(view.history.at(-1), '97,174');
  for (let step = 1; step <= 6; step += 1) {
    await sleep(5);
    Object.assign(live, { playerX: 97 + step, playerY: 174 + step, updatedAt: Date.now() });
    view.sample('field', live.playerX, live.playerY, live.updatedAt); // GET /api/live-position poll
    await sleep(5);
    broker.viewers.values().next().value.dirty = true; // safety-net refresh tick
    await broker.flush();
    await sleep(5);
  }
  const refreshes = response.writes.filter((chunk) => ['full', 'patch'].includes(eventOf(chunk)) && dataOf(chunk).reason === 'refresh'); // a refresh sends only what changed (patch)
  assert.ok(refreshes.length >= 3, `safety-net fulls were sent (${refreshes.length})`);
  const seen = view.history.map((entry) => entry.split(',').map(Number));
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i][0] >= seen[i - 1][0], `x went back: ${view.history.join(' ')}`);
  assert.equal(view.history.at(-1), '103,180');
  close();
});

test('a safety-net full carries the live position when the mirror is older, and the mirror when it is newer', () => {
  const mirror = { f: { map: 'field', x: 97, y: 174 }, updatedAt: 1000, changedAt: { x: 1000, y: 1000, map: 1000 } };
  const body = (x, y, updatedAt, map = 'field') => ({ character: { charId: 7, x, y }, derived: { map, playerX: x, playerY: y, updatedAt } });
  const liveWins = freshestPosition(mirror, body(120, 180, 2000));
  assert.deepEqual([liveWins.f.x, liveWins.f.y, liveWins.pt], [120, 180, 2000]);
  const mirrorWins = freshestPosition(mirror, body(50, 60, 900));
  assert.deepEqual([mirrorWins.f.x, mirrorWins.f.y, mirrorWins.pt], [97, 174, 1000]);
  assert.deepEqual([mirrorWins.state.derived.playerX, mirrorWins.state.character.y], [97, 174], 'the stale body coordinate is replaced');
  const otherMap = freshestPosition(mirror, body(5, 5, 3000, 'town'));
  assert.deepEqual([otherMap.f.x, otherMap.pt], [97, 1000], 'a body of another map never overrides the mirror');
});

test('client: a full with an older position keeps the shown one; a map change or a newer teleport full applies', () => {
  const { client, history } = browser();
  const fullAt = (seq, f, pt, state = null) => ({ v: 1, t: 'full', cid: 7, epoch: 'e1', seq, pt, f: { phase: 'AUTO_FARM', hp: [1, 1], ...f }, ...(state ? { state } : {}) });
  const stateOf = (map, x, y) => ({ character: { charId: 7, x, y }, derived: { map, playerX: x, playerY: y } });
  client.handle('full', fullAt(1, { map: 'field', x: 97, y: 174 }, 1000, stateOf('field', 97, 174)));
  client.adoptPosition({ map: 'field', x: 140, y: 150, updatedAt: 2000 });
  history.length = 0;
  assert.equal(client.handle('full', fullAt(2, { map: 'field', x: 97, y: 174 }, 1000, stateOf('field', 97, 174))), 'full');
  assert.equal(history.length, 0, `stale full applied a position: ${history}`);
  const merged = client.authoritative({ character: { charId: 7 }, derived: { map: 'field', playerX: 99, playerY: 99, updatedAt: 1500 } }, null);
  assert.equal(merged.derived.playerX, 140, 'the adopted position survives the stale full');
  assert.equal(client.handle('full', fullAt(3, { map: 'field', x: 10, y: 11 }, 3000, stateOf('field', 10, 11))), 'full');
  assert.equal(history.at(-1), '10,11', 'a newer same-map full (teleport) applies');
  client.adoptPosition({ map: 'field', x: 12, y: 13, updatedAt: 3500 });
  history.length = 0;
  client.handle('full', fullAt(4, { map: 'town', x: 5, y: 6 }, 1, stateOf('town', 5, 6)));
  assert.equal(history.at(-1), '5,6', 'a map change applies even with an older timestamp');
});

test('real publish path: a same-map teleport full beats the cached /api/state position (relay -> broker.publish -> client)', async () => {
  let now = 900;
  const { broker, transport, live, view, response, close } = rig({ clock: () => now });
  await sleep(20);
  assert.equal(view.history.at(-1), '97,174');
  now = 1100;
  transport.emit(full(2, { map: 'field', x: 90, y: 90 })); // Native teleport full; the cached body still holds the old position
  await sleep(20);
  const fulls = response.writes.filter((chunk) => eventOf(chunk) === 'full').map(dataOf);
  const last = fulls.at(-1);
  assert.deepEqual([last.f.x, last.f.y, last.pt], [90, 90, 1100], 'full carries the mirror position and its time');
  assert.deepEqual([last.state.derived.playerX, last.state.derived.playerY], [90, 90]);
  assert.equal(view.history.at(-1), '90,90', `client shows the teleport target: ${view.history}`);
  assert.ok(live.playerX === 97, 'live body was not the source');
  assert.equal(broker.metrics.fulls >= 2, true);
  close();
});
