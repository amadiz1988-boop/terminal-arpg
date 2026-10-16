// TRANSITIONAL G8L-211 step6-remove (whole file, with the cold reload it tests): races of the low-frequency cold reload.
// A cold read that straddles a newer full/body is dropped, an accepted cold event also updates the cached body, and
// overlapping ticks never read one character twice within the 30 s minimum.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const of = (response, name) => response.writes.filter((chunk) => eventOf(chunk) === name).map(dataOf);
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
const bodyFor = (cid, kills, level) => ({ character: { charId: cid, baseLevel: level, x: 4, y: 5, hp: 1 }, derived: { playerX: 4, playerY: 5 }, kills, inventory: [] });

// `values` is what the next reads return; a character in `held` keeps its next read pending until released.
async function rig(characters = [7]) {
  const state = { now: 1_000_000 };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => state.now });
  transport.up(true);
  const values = new Map(characters.map((cid) => [cid, { kills: 1, level: 51 }]));
  const held = new Map(), reads = new Map();
  const broker = new StateSseBroker({
    relay, clock: () => state.now, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    loadState: async (viewer) => {
      const cid = viewer.characterId, value = { ...values.get(cid) };
      reads.set(cid, (reads.get(cid) ?? 0) + 1);
      const gate = held.get(cid);
      if (gate && !gate.used) { gate.used = true; await gate.promise; }
      return { status: 200, body: bodyFor(cid, value.kills, value.level) };
    },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map();
  for (const cid of characters) {
    const response = fakeResponse();
    responses.set(cid, response);
    broker.subscribe({ response, accountId: cid, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    transport.emit(full(1, MIRROR, 'e1', cid));
  }
  state.now += 1500; await broker.tick(); await sleep(30);
  const hold = (cid) => { let release; const promise = new Promise((resolve) => { release = resolve; }); held.set(cid, { promise, used: false }); return release; };
  const advance = async (ms) => { state.now += ms; await broker.tick(); await sleep(30); };
  return { broker, transport, values, reads, responses, state, hold, advance, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('1: a cold read that straddles a newer Native full is dropped (no cold event, newer values stay)', async () => {
  const r = await rig();
  r.values.set(7, { kills: 2, level: 52 });
  const release = r.hold(7);
  await r.advance(31_000); // the cold read starts and stays pending
  assert.equal(r.broker.coldBusy.has(7), true);
  r.values.set(7, { kills: 9, level: 59 });
  r.transport.emit(full(2, MIRROR, 'e1', 7)); // a newer full arrives meanwhile
  await sleep(30);
  release(); await sleep(50);
  assert.equal(of(r.responses.get(7), 'cold').length, 0, 'the late cold result is discarded');
  r.close();
});

test('1b: a cold read that straddles a newer body load (wake) is dropped', async () => {
  const r = await rig();
  const release = r.hold(7);
  r.values.set(7, { kills: 2, level: 52 });
  await r.advance(31_000);
  r.values.set(7, { kills: 9, level: 59 });
  r.state.now += 1500;
  r.broker.expectWake(7);
  r.broker.wake({ characterId: 7 });
  await sleep(100); // the wake reload (a second read) stores a newer body
  release(); await sleep(50);
  assert.equal(of(r.responses.get(7), 'cold').length, 0);
  assert.equal([...r.broker.byCharacter.get(7)][0].body.kills, 9);
  r.close();
});

test('2: an accepted cold event is merged into the cached body: a later Native full carries it, hot fields stay as pushed', async () => {
  const r = await rig();
  r.values.set(7, { kills: 9, level: 59 });
  await r.advance(31_000);
  assert.equal(of(r.responses.get(7), 'cold').length, 1);
  const fullsBefore = of(r.responses.get(7), 'full').length;
  r.values.set(7, { kills: 1, level: 51 }); // a body reload now would bring the old values back: only the cached body can carry the cold ones
  r.broker.maximumConcurrentLoads = 0;
  r.transport.emit(full(2, { ...MIRROR, hp: [77, 100], zeny: 4242 }, 'e1', 7));
  await sleep(30);
  const last = of(r.responses.get(7), 'full').at(-1);
  assert.ok(of(r.responses.get(7), 'full').length > fullsBefore);
  assert.equal(last.state.kills, 9, 'cold kills in the full');
  assert.equal(last.state.character.baseLevel, 59, 'cold level in the full');
  assert.deepEqual(last.f.hp, [77, 100], 'hot HP is the pushed one');
  assert.equal(last.f.zeny, 4242, 'hot zeny is the pushed one');
  r.close();
});

test('2b: the merge never copies hot or protected fields into the cache', async () => {
  const r = await rig();
  await r.advance(31_000);
  const viewer = [...r.broker.byCharacter.get(7)][0];
  r.broker.mergeCold(viewer, { character: { baseLevel: 60 }, kills: 10 });
  assert.equal(viewer.body.character.baseLevel, 60);
  assert.equal(viewer.body.kills, 10);
  assert.equal(viewer.body.character.hp, 1);
  assert.equal(viewer.body.derived.playerX, 4);
  assert.equal(viewer.body.zeny, undefined);
  r.close();
});

test('3: overlapping ticks read each character once per 30 s (a tick while a read is in flight, and a second tick right after)', async () => {
  const r = await rig([7, 8]);
  const base7 = r.reads.get(7), base8 = r.reads.get(8);
  const release = r.hold(7);
  await r.advance(31_000); // tick 1: 7's read is pending, its loop waits on it
  assert.equal(r.reads.get(7), base7 + 1);
  await r.advance(500); // tick 2 while 7 is in flight: 8 is read here
  assert.equal(r.reads.get(8), base8 + 1);
  release(); await sleep(50); // tick 1 resumes and reaches 8 with its old snapshot
  await r.advance(500); // and one more tick right after
  assert.equal(r.reads.get(7), base7 + 1, 'character 7 read once');
  assert.equal(r.reads.get(8), base8 + 1, 'character 8 read once, not twice within 500 ms');
  await r.advance(28_000);
  assert.equal(r.reads.get(8), base8 + 1, 'still within 30 s of its read');
  await r.advance(3_000);
  assert.equal(r.reads.get(8), base8 + 2, 'read again after 30 s');
  r.close();
});
