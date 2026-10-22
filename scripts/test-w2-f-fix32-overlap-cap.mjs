import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
for (const overlap of [false, true]) test(`observer recovery budgets belong to events, not pump completions; overlapping lost=${overlap}`, async t => {
  const c = vm.createContext({setTimeout, clearTimeout, AbortController});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  const bus = c.StateDelta.commands, abort = new AbortController(), reads = [], releases = [];
  for (let i = 0; i < 10; i++) void bus.wait(`original-${i}`, {charId: 7, timeoutMs: null, signal: abort.signal});
  let active = 0, maximum = 0;
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7,
    read: (_cid, id) => new Promise(resolve => {
      reads.push(id); maximum = Math.max(maximum, ++active);
      releases.push(() => {active--; resolve(null);});
    })});
  t.after(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
  replay.opened(); replay.full({epoch: 'native-a'}); await flush();
  assert.equal(reads.length, 8);
  if (overlap) {replay.lost(); await flush(); assert.equal(reads.length, 8, 'lost cannot bypass the eight active slots');}
  while (releases.length) {for (const release of releases.splice(0)) release(); await flush();}
  const expected = overlap ? 10 : 8;
  assert.equal(reads.length, expected, 'only a new recovery event can budget previously unselected observers');
  assert.equal(new Set(reads).size, expected, 'coalesced events never duplicate a running original ID');
  assert.equal(maximum, 8);
  replay.full({epoch: 'native-a'}); await flush();
  assert.equal(reads.length, expected, 'ordinary full cannot supply another budget');
});
