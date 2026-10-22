import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {browserRecoveryFixture} from './lib/browser-recovery-fixture.mjs';

const owner = {accountId: 3, charId: 7};
const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
function browser(t) {
  const shared = browserRecoveryFixture();
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console,
    localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'fix32', isCurrent: () => true, recoveryScope: () => owner};
  const journal = c.CommandTracking.createRecoveryJournal({...shared, viewer: 'old-viewer'});
  const abort = new AbortController(), reads = [];
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => owner.charId,
    read: async (cid, id) => {assert.equal(cid, owner.charId); reads.push(id); return null;}});
  t.after(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
  const watch = id => {void c.StateDelta.commands.wait(id, {charId: owner.charId, timeoutMs: null, signal: abort.signal});};
  return {c, journal, replay, reads, watch};
}

for (const n of [16, 256]) test(`durable recovery: accountId, N=${n}, re-entry plus lost reads 2N without duplicate IDs per event`, async t => {
  const {journal, replay, reads, watch} = browser(t);
  const ids = Array.from({length: n}, (_, i) => `50000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const id of ids) {await journal.begin(owner, id); watch(id);}
  // The same identities also have live observers: journal/bus merging must not schedule two reads.
  replay.opened(); replay.opened(); replay.full({epoch: 'native-a'}); await flush();
  assert.deepEqual([...reads].sort(), [...ids].sort(), 're-entry reads every pending original exactly once');
  assert.equal(new Set(reads).size, n);
  assert.equal((await journal.pending(owner)).length, n, 'unknown replies never discard durable identities');
  replay.lost(); await flush();
  const lostReads = reads.slice(n);
  assert.deepEqual([...lostReads].sort(), [...ids].sort(), 'lost reads every pending original exactly once');
  assert.equal(new Set(lostReads).size, n);
  assert.equal(reads.length, 2 * n);
  replay.full({epoch: 'native-a'}); await flush();
  assert.equal(reads.length, 2 * n, 'ordinary full does not start periodic recovery');
  assert.equal((await journal.pending(owner)).length, n);
  console.log(`MEASURE accountId=3 N=${n} reentry=${n} lost=${lostReads.length} total=${reads.length} duplicatePerEvent=0 ordinaryFull=0`);
});

test('recoveryScope with an empty journal retains the eight-observer cap in the durable merge path', async t => {
  const {journal, replay, reads, watch} = browser(t);
  for (let i = 0; i < 10; i++) watch(`observer-${i}`);
  assert.equal((await journal.pending(owner)).length, 0);
  replay.opened(); replay.full({epoch: 'native-a'}); await flush();
  assert.equal(reads.length, 8);
  assert.equal(new Set(reads).size, 8);
  replay.lost(); await flush();
  assert.equal(reads.length, 16);
  assert.equal(new Set(reads.slice(8)).size, 8);
  replay.full({epoch: 'native-a'}); await flush();
  assert.equal(reads.length, 16);
  console.log('MEASURE accountId=3 journal=0 observers=10 reentry=8 lost=8 total=16');
});
