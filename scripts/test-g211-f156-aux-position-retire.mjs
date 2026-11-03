// F156 retire: the reserved aux `position` event (Native #55 placeholder) has no Native producer and no user; position comes only from
// Native full/delta fields (F059). Rule: no layer of the Web forwards, listens to or applies a `position` aux event, and the
// registry lists F156 as retired. Table: relay, broker, browser client, service page push, page stream, read model, registry, docs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const {StateSseBroker} = await import('../ops/ro-stack/state-sse.mjs');
loadDashboardCore({files: ['state-delta'], autoRequires: false, mode: 'process-global'}); // classic script: sets globalThis.StateDelta (module import so the mutation hook can see it)
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
// Wait for a condition (polled every 5 ms, bounded) instead of a fixed delay.
const until = async (condition, what, limitMs = 5000) => {
  const stop = Date.now() + limitMs;
  while (!condition()) { if (Date.now() > stop) assert.fail('timed out waiting for ' + what); await new Promise((resolve) => setTimeout(resolve, 5)); }
};
const POSITION = {v: 1, t: 'position', cid: 7, epoch: 'e1', map: 'field', x: 4, y: 5, sentAt: 2000};

test('relay drops a Native position aux frame (counted, never emitted) while sibling aux frames still pass', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => 1_000_000});
  transport.up(); relay.subscribe(7);
  const seen = [];
  relay.onEvent((event) => seen.push(event.type));
  transport.emit(full(1, {map: 'field', x: 1, y: 2}));
  const dropped = relay.metrics.dropped;
  transport.emit(POSITION);
  assert.deepEqual(seen, ['full']);
  assert.equal(relay.metrics.dropped, dropped + 1);
  transport.emit({v: 1, t: 'mail', cid: 7, epoch: 'e1'});
  assert.deepEqual(seen, ['full', 'mail'], 'the other reserved aux types are untouched');
  relay.stop();
});

test('broker never writes a position event to a viewer (relay path), and its pass-through list no longer names position', async () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => 1_000_000}); transport.up();
  const broker = new StateSseBroker({relay, clock: () => 1_000_000, heartbeatMs: 600000, changeCheckMs: 600000, minimumLoadIntervalMs: 0,
    loadState: async () => ({status: 200, body: {character: {charId: 7}}}), checkSessions: async () => new Set(),
    checkChanges: async (ids) => new Map(ids.map((id) => [id, '1'])), log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000});
  const response = Object.assign(new EventEmitter(), {writes: [], writeHead() {}, write(x) { this.writes.push(String(x)); return true; }, end() {}});
  broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token: 'page.7', sessionHash: 'h'});
  transport.emit(full(1, {map: 'field', x: 1, y: 2}));
  await until(() => response.writes.some((x) => x.includes('event: full')), 'the first full');
  // The position frame is sent first and a later full is the ordering marker: once it is written the position frame was already handled.
  transport.emit(POSITION); transport.emit(full(2, {map: 'field', x: 3, y: 2}));
  await until(() => response.writes.filter((x) => x.includes('event: full')).length >= 2 || response.writes.some((x) => x.includes('event: delta')), 'the marker frame after the position frame');
  assert.equal(response.writes.filter((x) => x.includes('event: position')).length, 0);
  assert.ok(response.writes.some((x) => x.includes('event: full')), 'the full still arrives');
  for (const viewer of [...broker.viewers]) broker.close(viewer);
  relay.stop();
  // The relay already drops it, so the broker's own list is only reachable by source: it must not keep a dead position branch.
  assert.doesNotMatch(read('ops/ro-stack/state-sse.mjs'), /'position'/);
});

test('browser delta client ignores a position event: no apply, state keeps the Native full position', () => {
  let state = {character: {charId: 7}}, applies = 0;
  const client = globalThis.StateDelta.createDeltaClient({getState: () => state, fullState: (s) => { state = s; }, reconnect() {},
    apply: (p) => { state = {...state, character: {...state.character, ...p.character}, derived: {...state.derived, ...p.derived}}; applies += 1; }});
  client.handle('full', {...full(1, {map: 'field', x: 1, y: 1}), pt: 1000});
  const before = applies, shown = JSON.stringify(state);
  assert.equal(client.handle('position', {characterId: 7, map: 'field', x: 8, y: 9, sentAt: 2000}), 'ignored');
  assert.equal(applies, before);
  assert.equal(JSON.stringify(state), shown);
});

test('service page push does not subscribe to position (map still arrives from full/delta)', () => {
  const names = [], seen = [];
  class FakeEventSource { constructor() { this.listeners = {}; } addEventListener(type, fn) { names.push(type); this.listeners[type] = fn; } close() {} }
  const events = {addEventListener() {}, removeEventListener() {}};
  const push = connectServicePush({characterId: 7, onPosition: (p) => seen.push(p.map), EventSourceImpl: FakeEventSource,
    documentImpl: {hidden: false, ...events}, windowImpl: events, newToken: () => 'tok', setTimer: () => 0, clearTimer() {}, readCommand: async () => null});
  try { assert.ok(names.includes('full') && names.includes('delta')); assert.ok(!names.includes('position'), names.join()); }
  finally { push.stop(); }
});

test('dashboard page stream registers no position listener', () => {
  assert.doesNotMatch(read('ops/ro-stack/dashboard/app.js'), /addEventListener\(\s*['"]position['"]/);
});

test('push read model does not overlay an aux position on the mirrored Native position', () => {
  const mirror = {epoch: 'e1', seq: 1, f: {map: 'field', x: 1, y: 2, name: 'N', rev: 1}, updatedAt: 1, changedAt: {}, sentAt: {x: 1, y: 1, map: 1}};
  const model = createPushReadModel({mirror: () => mirror});
  model.accept({type: 'full', cid: 7, epoch: 'e1', seq: 1, f: mirror.f});
  model.accept({type: 'position', cid: 7, epoch: 'e1', map: 'field', x: 50, y: 60, sentAt: 999});
  const result = model.snapshot({characterId: 7});
  assert.equal(result?.playerX ?? result?.derived?.playerX, 1);
});

test('registry: F156 is a retired flow with no live entries; wire doc has no position row', () => {
  const registry = JSON.parse(read('docs/g211/flow-registry.json'));
  assert.ok(registry.retiredFlows.some((flow) => flow.id === 'F156'));
  assert.ok(!registry.flows.some((flow) => flow.id === 'F156'));
  assert.deepEqual(registry.entries.filter((entry) => entry.flow === 'F156'), []);
  assert.doesNotMatch(read('docs/g211/notify-wire-protocol.md'), /^\| `position` \|/m);
});
