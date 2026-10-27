// G8L-211 W4 (F003/F034/F059/F156): a character's position is only what Native pushed. A re-read /api/state body (DB export) may
// carry other cold fields, but its map/x/y never reach the browser in any frame (full, patch by refresh, patch by wake).
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, coldBody } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

// Wait for a condition (polled every 5 ms, bounded) instead of a fixed delay.
const until = async (condition, what, limitMs = 5000) => {
  const stop = Date.now() + limitMs;
  while (!condition()) { if (Date.now() > stop) assert.fail('timed out waiting for ' + what); await new Promise((resolve) => setTimeout(resolve, 5)); }
};
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const CHARACTER_KEYS = ['map', 'x', 'y'], DERIVED_KEYS = ['map', 'playerX', 'playerY'];

function rig() {
  let now = 1000;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now });
  transport.up(true);
  const db = { map: 'db-town', x: 10, y: 11, cold: 1 };
  const broker = new StateSseBroker({
    relay, clock: () => now, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 7, map: db.map, x: db.x, y: db.y }, derived: { map: db.map, playerX: db.x, playerY: db.y }, cold: db.cold } }),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const frames = [];
  const response = { writeHead() {}, end() { response.writableEnded = true; }, once() {}, write(chunk) { if (/^data: /m.test(String(chunk))) frames.push({ type: eventOf(String(chunk)), data: dataOf(String(chunk)) }); return true; } };
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-1-aaaaaa' });
  transport.emit(full(1, { map: 'field', x: 97, y: 174 }));
  return { broker, transport, db, frames, tick: () => { now += 1000; }, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

// Every position-bearing value a frame carries (full state, full f, patch s), as "path=value".
function positions(frame) {
  const out = [], { data } = frame;
  const scan = (prefix, part, keys) => { for (const key of keys) if (part && Object.hasOwn(part, key)) out.push(`${prefix}.${key}=${part[key]}`); };
  scan('state.character', data.state?.character, CHARACTER_KEYS); scan('state.derived', data.state?.derived, DERIVED_KEYS);
  scan('s.character', data.s?.character, CHARACTER_KEYS); scan('s.derived', data.s?.derived, DERIVED_KEYS);
  scan('f', data.f, CHARACTER_KEYS);
  return out;
}

// Rule: whatever re-reads the body, no frame may carry a DB coordinate. One row per way a body reaches a viewer.
let wakeSeq = 0;
const wakeDone = (broker, before) => until(() => broker.metrics.wakeReads > before && broker.activeWakeLoads === 0, 'the wake read to finish');
const TRIGGERS = [
  ['periodic refresh read', async ({ broker }) => { const viewer = broker.viewers.values().next().value; viewer.dirty = true; await broker.flush(); }],
  ['explicit action read', async ({ broker }) => { const viewer = broker.viewers.values().next().value; broker.requireFull(viewer, 'action'); viewer.dirty = true; await broker.flush(); }],
  ['result wake read', async ({ broker }) => { const before = broker.metrics.wakeReads; broker.expectWake(7, `cmd-${wakeSeq += 1}`); broker.wake({ characterId: 7 }); await wakeDone(broker, before); }],
];

for (const [name, trigger] of TRIGGERS) {
  test(`${name}: a DB body with another position and a changed cold field never delivers its coordinates`, async () => {
    const ctx = rig();
    try {
      await until(() => ctx.frames.length > 0, 'the connect frame');
      ctx.frames.length = 0;
      await trigger(ctx); // first body read: the connect baseline for the viewer
      ctx.tick();
      ctx.db.cold = 2; Object.assign(ctx.db, { map: 'db-other', x: 5, y: 6 });
      await trigger(ctx);
      const seen = ctx.frames.flatMap(positions).filter((entry) => !/=(field|97|174)$/.test(entry));
      assert.deepEqual(seen, [], `DB coordinates reached the browser: ${seen}`);
      assert.ok(ctx.frames.some((frame) => frame.data?.s?.cold === 2 || frame.data?.state?.cold === 2), 'cold fields still travel');
    } finally { ctx.close(); }
  });
}

// One row per way a body is re-read: a DB-only position change must stay invisible to the change hash on each of them.
const READS = [
  ['refresh', async ({ broker }, viewer) => { viewer.dirty = true; await broker.flush(); }],
  ['wake', async ({ broker }) => { const before = broker.metrics.wakeReads; broker.expectWake(7, `cmd-${wakeSeq += 1}`); broker.wake({ characterId: 7 }); await wakeDone(broker, before); }],
];

for (const [name, read] of READS) {
  test(`${name}: a DB position change alone produces no frame, and a later Native delta is what moves the character`, async () => {
    const ctx = rig();
    try {
      await until(() => ctx.frames.length > 0, 'the connect frame');
      const viewer = ctx.broker.viewers.values().next().value;
      await read(ctx, viewer);
      ctx.frames.length = 0;
      ctx.tick(); Object.assign(ctx.db, { x: 50, y: 51 });
      const unchanged = ctx.broker.metrics.unchanged;
      await read(ctx, viewer);
      assert.deepEqual(ctx.frames, [], 'position-only DB movement is not a state change');
      assert.equal(ctx.broker.metrics.unchanged, unchanged + 1, 'the change hash ignores the DB position too');
      ctx.transport.emit(delta(2, { x: 98, y: 175 }));
      await until(() => ctx.frames.flatMap(positions).length >= 2, 'the Native delta frame');
      assert.deepEqual(ctx.frames.flatMap(positions), ['f.x=98', 'f.y=175']);
    } finally { ctx.close(); }
  });
}

test('coldBody removes exactly the position keys and leaves the source and every other field alone', () => {
  const body = { character: { charId: 7, name: 'a', map: 'm', x: 1, y: 2 }, derived: { map: 'm', playerX: 1, playerY: 2, hp: 5 }, cold: 3 };
  const copy = structuredClone(body);
  assert.deepEqual(coldBody(body), { character: { charId: 7, name: 'a' }, derived: { hp: 5 }, cold: 3 });
  assert.deepEqual(body, copy, 'source body is not mutated');
  assert.equal(coldBody(null), null);
  assert.deepEqual(coldBody({ cold: 1 }), { cold: 1 });
});
