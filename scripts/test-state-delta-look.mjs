// G8L-211 W-LOOK W1 (DESIGN g211-costume-paperdoll v5 §3.2.1, §6.2): the Native look field lk:[head_top, head_mid,
// head_bottom, robe] reaches lastState.character.look through the real project() / handle() / mergeDashboardState,
// and only the push writes it. Fake Native (FakeHub) frames carry the frozen contract shape; real relay mirror and broker.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeHub } from './g211-notify-fixtures.mjs';
import { appSlice, plain, read, settle, stateDelta } from './lib/look-fixtures.mjs';

const D = stateDelta();
const LOOK = { top: 20516, mid: 0, low: 5, robe: 23 };

// The real app.js merge (mergeDashboardState and its helpers), applied by a real delta client.
function rig() {
  const c = vm.createContext({ console: { error() {}, warn() {} }, StateDelta: D, window: { dispatchEvent() {} } });
  vm.runInContext(appSlice('const characterBaseStatKeys', 'function characterCommandMeta'), c);
  c.reportInvalidCharacterStatPayload = () => {};
  c.lastState = null;
  const client = D.createDeltaClient({
    getState: () => c.lastState,
    apply: (partial) => { c.lastState = c.mergeDashboardState(c.lastState, partial); },
    fullState() {}, reconnect() {},
  });
  return { c, client, look: () => plain(c.lastState?.character?.look) };
}
const full = (seq, f, cid = 7, epoch = 'e1') => ({ v: 1, t: 'full', cid, epoch, seq, f: { phase: 'AUTO_FARM', hp: [10, 10], ...f } });
const delta = (seq, f, cid = 7, epoch = 'e1') => ({ v: 1, t: 'delta', cid, epoch, seq, f });

test('W1 lookFromWire: 4 non-negative integers -> {top,mid,low,robe}; anything else -> undefined', () => {
  assert.equal(typeof D.lookFromWire, 'function', 'StateDelta.lookFromWire');
  assert.deepEqual(plain(D.lookFromWire([20516, 0, 5, 23])), LOOK);
  assert.deepEqual(plain(D.lookFromWire([0, 0, 0, 0])), { top: 0, mid: 0, low: 0, robe: 0 });
  for (const bad of [null, undefined, [], [1, 2, 3], [1, 2, 3, 4, 5], [1, -1, 0, 0], [1.5, 0, 0, 0], ['1', 0, 0, 0], {}, 'x', [NaN, 0, 0, 0]])
    assert.equal(D.lookFromWire(bad), undefined, JSON.stringify(bad));
});

test('W1 full lk -> look; a delta without lk keeps it; a delta with lk replaces it', () => {
  const { client, look } = rig();
  assert.equal(client.handle('full', full(1, { lk: [20516, 0, 5, 23] })), 'full');
  assert.deepEqual(look(), LOOK);
  client.handle('delta', delta(2, { hp: [9, 10] }));
  assert.deepEqual(look(), LOOK, 'delta without lk');
  client.handle('delta', delta(3, { lk: [0, 0, 0, 0] }));
  assert.deepEqual(look(), { top: 0, mid: 0, low: 0, robe: 0 }, 'delta lk');
});

test('W1 full without lk, lk of length 3 or lk truncated to null -> look === null (no old look stays)', () => {
  for (const [name, f] of [['no lk', {}], ['length 3', { lk: [1, 2, 3] }], ['truncated', { lk: null }]]) {
    const { client, c } = rig();
    client.handle('full', full(1, { lk: [20516, 0, 5, 23] }));
    client.handle('full', full(2, f));
    assert.ok(Object.hasOwn(c.lastState.character, 'look'), `${name}: look key kept`);
    assert.equal(c.lastState.character.look, null, name);
  }
});

test('W1 a delta with an invalid lk keeps the known look (unknown is dropped)', () => {
  const { client, look } = rig();
  client.handle('full', full(1, { lk: [20516, 0, 5, 23] }));
  for (const [seq, lk] of [[2, [1, 2]], [3, null], [4, 'x'], [5, [1, 2, 3, -4]]]) {
    client.handle('delta', delta(seq, { lk }));
    assert.deepEqual(look(), LOOK, JSON.stringify(lk));
  }
});

test('W1 a late old seq does not overwrite the newer look', () => {
  const { client, look } = rig();
  client.handle('full', full(5, { lk: [20516, 0, 5, 23] }));
  assert.equal(client.handle('full', full(3, { lk: [1, 1, 1, 1] })), 'dup');
  assert.equal(client.handle('delta', delta(4, { lk: [2, 2, 2, 2] })), 'dup');
  assert.deepEqual(look(), LOOK);
});

test('W1 a GET body with a cold look loses to the pushed look, including the pushed null', () => {
  const { client, c } = rig();
  client.handle('full', full(1, { lk: [20516, 0, 5, 23] }));
  const cold = { character: { charId: 7, look: { top: 1, mid: 1, low: 1, robe: 1 } }, derived: {} };
  assert.deepEqual(plain(client.authoritative(cold).character.look), LOOK);
  client.handle('full', full(2, {}));
  const body = client.authoritative(cold);
  assert.equal(body.character.look, null, 'hot null wins over the cold body');
  c.lastState = c.mergeDashboardState(c.lastState, body);
  assert.equal(c.lastState.character.look, null);
});

test('W1 gone leaves the look alone', () => {
  const { client, look } = rig();
  client.handle('full', full(1, { lk: [20516, 0, 5, 23] }));
  assert.equal(client.handle('gone', { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT' }), 'gone');
  assert.deepEqual(look(), LOOK);
});

test('W1 only the push writes look: state-delta.js knows no savedLook (the DB value has another name)', () => {
  const source = read('ops/ro-stack/dashboard/state-delta.js');
  assert.equal((source.match(/savedLook/g) ?? []).length, 0);
  assert.match(source, /PUSH_CLEARABLE_FIELDS = new Set\(\[[^\]]*'look'/, "PUSH_CLEARABLE_FIELDS has 'look'");
});

// End to end: FakeHub (the Native stand-in, same lk shape) -> real relay mirror (mergeFields) -> real broker hotFull/SSE ->
// real delta client -> real mergeDashboardState.
test('W1 end to end: Native full + deltas through the relay mirror and the SSE broker -> look = the last 4 cells', async () => {
  const hub = new FakeHub({ f: { phase: 'AUTO_FARM', hp: [10, 10], lk: [20516, 0, 5, 23] } });
  const transport = hub.connect();
  for (const name of ['deliver', 'control']) { const fn = transport[name].bind(transport); transport[name] = (x) => setImmediate(() => fn(x)); }
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  const broker = new StateSseBroker({ relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, log: () => {},
    loadState: async () => ({ status: 200, body: { character: { charId: 7 }, derived: {} } }) });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return true; }, end() {} });
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-look-aaaa', resume: false });
  await settle();
  hub.push(7, { lk: [20516, 4012, 5, 23] });
  hub.push(7, { hp: [8, 10] });
  await settle();
  const second = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return true; }, end() {} });
  const { client, look } = rig();
  const frames = response.writes.map((w) => ({ type: /event: (\w+)/.exec(w)?.[1], data: JSON.parse(/^data: (.+)$/m.exec(w)?.[1] ?? 'null') }))
    .filter((x) => ['full', 'delta'].includes(x.type));
  assert.ok(frames.length >= 2, `ANCHOR:sse frames ${frames.map((x) => x.type)}`);
  for (const frame of frames) client.handle(frame.type, frame.data);
  assert.deepEqual(look(), { top: 20516, mid: 4012, low: 5, robe: 23 });
  // A reconnecting viewer gets the mirror's full (hotFull): the look is the last 4 cells, not the first full's.
  broker.subscribe({ response: second, accountId: 1, characterId: 7, optIn: true, token: 'tok-look-aaaa', resume: true });
  await settle();
  const fresh = rig();
  const fullFrame = second.writes.map((w) => ({ type: /event: (\w+)/.exec(w)?.[1], data: JSON.parse(/^data: (.+)$/m.exec(w)?.[1] ?? 'null') }))
    .find((x) => x.type === 'full');
  assert.ok(fullFrame, 'ANCHOR:hotFull');
  fresh.client.handle('full', fullFrame.data);
  assert.deepEqual(fresh.look(), { top: 20516, mid: 4012, low: 5, robe: 23 });
  for (const viewer of [...broker.viewers]) broker.close(viewer);
  relay.stop();
});
