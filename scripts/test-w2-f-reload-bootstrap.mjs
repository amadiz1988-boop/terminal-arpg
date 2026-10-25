import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {browserRecoveryFixture} from './lib/browser-recovery-fixture.mjs';

const base = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = readFileSync(new URL('app.js', base), 'utf8');
const owner = {accountId: 3, charId: 7};
const ids = n => Array.from({length: n}, (_, i) => `60000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
const flush = async () => {for (let i = 0; i < 16; i++) await new Promise(resolve => setImmediate(resolve));};
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a); return source.slice(a, b);
}
async function browser(t, count = 1, answer = id => ({commandId: id, charId: 7, status: 'CONFIRMED'})) {
  const shared = browserRecoveryFixture(), reads = [], controls = [];
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console,
    localStorage: shared.storage, navigator: {locks: shared.locks},
    gameEntryBootstrap: {character: owner}, lastState: {character: owner},
    appCommandController: null, appCommandCharId: null, statCommandQueue: [], allocationReceiptVersions: new Map(),
    statAuthoritativeState: null, statCharacterId: null, skillCommandProjections: new Map(), itemCommandObservers: new Map(),
    stateStreamSession: {connect: () => ({token: 'entry-token'})},
    fetch: async (url, options) => {
      assert.equal(options.method, 'GET'); assert.equal(options.cache, 'no-store');
      const id = url.split('/').at(-1); reads.push(id);
      const result = await answer(id, options.signal);
      return {ok: result !== 404, status: result === 404 ? 404 : 200, headers: {get: () => null},
        json: async () => ({command: result === 404 ? null : result})};
    },
  });
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(file, base), 'utf8'), c);
  // Evaluate the actual read decoder in the same browser realm, including writer/scope guards.
  vm.runInContext(readFileSync(new URL('http-read.mjs', base), 'utf8').replaceAll('export ', '') +
    '\nglobalThis.readModule = {readResponseJson};', c);
  c.postModule = {abandonCommand: async (cid, id) => {
    assert.equal(cid, 7); controls.push(id);
    return {commandId: id, charId: cid, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
  }};
  vm.runInContext(section('globalThis.stateWriter = ', '\nlet connectionLock'), c);
  vm.runInContext(section('function resetAppCommandScope()', '\nfunction appCommandScope'), c);
  vm.runInContext(section('function commandReplayClient()', '\nfunction openStateStream')
    .replace(/import\('\/http-read[^']*'\)/g, 'Promise.resolve(readModule)')
    .replace(/import\('\/command-post[^']*'\)/g, 'Promise.resolve(postModule)'), c);
  const journal = c.CommandTracking.createRecoveryJournal({...shared, viewer: 'before-reload'});
  for (const id of ids(count)) await journal.begin(owner, id);
  const recovery = c.CommandTracking.captureRecovery(7);
  assert.equal(recovery.isCurrent(), true);
  assert.ok((await journal.pending(owner)).every(row => row.restored === false));
  assert.ok((await recovery.journal.pending(owner)).every(row => row.restored === true));
  const replay = c.commandReplayClient();
  t.after(() => {replay.closed(); c.CommandTracking.cancelAll();});
  // Real app order: openStateStream -> opened; first applyStateBody/lean entry -> reset; accepted full -> replay.full.
  const bootstrap = () => {replay.opened(); c.resetAppCommandScope(); replay.full({epoch: 'native-a'});};
  return {c, journal, replay, reads, controls, bootstrap};
}

for (const status of ['CONFIRMED', 'REJECTED']) test(`reload bootstrap C8 reads and clears ${status} without live observers`, async t => {
  const f = await browser(t, 1, id => ({commandId: id, charId: 7, status}));
  assert.equal(f.c.StateDelta.commands.pending().length, 0);
  f.bootstrap(); await flush();
  assert.deepEqual(f.reads, ids(1), 'bootstrap cancellation must not kill first-full C8');
  assert.equal(f.c.StateDelta.commands.latest(ids(1)[0])?.status, status);
  assert.equal((await f.journal.pending(owner)).length, 0);
  f.replay.lost(); f.replay.full({epoch: 'native-a'}); await flush();
  assert.equal(f.reads.length, 1); assert.equal(f.controls.length, 0);
});

test('reload bootstrap recovers a missing/refused original through existing I-54 once', async t => {
  const f = await browser(t, 1, () => 404);
  f.bootstrap(); await flush();
  assert.deepEqual(f.reads, ids(1)); assert.deepEqual(f.controls, ids(1));
  assert.equal((await f.journal.pending(owner)).length, 0);
  assert.equal(f.c.StateDelta.commands.latest(ids(1)[0])?.status, 'ABANDONED');
});

test('reload bootstrap drains 256 IDs exactly once, at most eight concurrent, overlapping lost coalesces', async t => {
  const releases = []; let active = 0, maximum = 0;
  const f = await browser(t, 256, id => new Promise(resolve => {
    maximum = Math.max(maximum, ++active);
    releases.push(() => {active--; resolve({commandId: id, charId: 7, status: 'CONFIRMED'});});
  }));
  f.bootstrap(); await flush(); assert.equal(f.reads.length, 8);
  f.replay.lost(); await flush(); assert.equal(f.reads.length, 8);
  // Finite batch drain, not a time-based poll; 256 / 8 slots.
  for (let batch = 0; batch < 32; batch++) {for (const release of releases.splice(0)) release(); await flush();}
  assert.deepEqual([...f.reads].sort(), ids(256)); assert.equal(maximum, 8);
  assert.equal((await f.journal.pending(owner)).length, 0);
  f.replay.full({epoch: 'native-a'}); f.replay.lost(); await flush(); assert.equal(f.reads.length, 256);
  console.log(`MEASURE reload pending=256 reads=${f.reads.length} maxConcurrent=${maximum} journal=0`);
});

test('unknown C8 remains durable; lost reads once per ID and ordinary full never polls', async t => {
  const f = await browser(t, 16, () => null);
  f.bootstrap(); await flush(); assert.equal(f.reads.length, 16);
  f.replay.full({epoch: 'native-a'}); await flush(); assert.equal(f.reads.length, 16);
  f.replay.lost(); await flush(); assert.equal(f.reads.length, 32);
  assert.equal(new Set(f.reads.slice(16)).size, 16);
  assert.equal((await f.journal.pending(owner)).length, 16);
});

test('explicit close before first full cannot be revived by a stale full or lost', async t => {
  const f = await browser(t);
  f.replay.opened(); f.replay.closed(); f.replay.full({epoch: 'native-a'}); f.replay.lost(); await flush();
  assert.equal(f.reads.length, 0); assert.equal((await f.journal.pending(owner)).length, 1);
});

for (const change of ['writer', 'character', 'closed']) test(`late bootstrap C8 after ${change} change cannot deliver or clear journal`, async t => {
  let release;
  const f = await browser(t, 1, id => new Promise(resolve => {release = () => resolve({commandId: id, charId: 7, status: 'CONFIRMED'});}));
  f.bootstrap(); await flush(); assert.equal(typeof release, 'function');
  if (change === 'writer') f.c.stateWriter = {...f.c.stateWriter};
  if (change === 'character') f.c.lastState = {character: {...owner, charId: 8}};
  if (change === 'closed') f.replay.closed();
  release(); await flush();
  assert.equal(f.c.StateDelta.commands.latest(ids(1)[0]), null);
  assert.equal((await f.journal.pending(owner)).length, 1); assert.equal(f.controls.length, 0);
});
