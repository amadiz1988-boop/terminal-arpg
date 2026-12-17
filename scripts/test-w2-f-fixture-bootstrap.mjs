import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const app = playerPageSource();
const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};

for (const shadow of [false, true]) test(`classic fixture loads the real deadline bootstrap with shadow global=${shadow}`, () => {
  const context = vm.createContext(shadow ? {globalThis: {}} : {});
  assert.equal(runClassicAppInContext('typeof globalThis.CommandTracking?.httpDeadline', context, app), 'function');
  const first = runClassicAppInContext('globalThis.CommandTracking', context, app);
  assert.equal(runClassicAppInContext('globalThis.CommandTracking', context, app), first, 'bootstrap is not replaced between source slices');
  const deadline = runClassicAppInContext('globalThis.CommandTracking.httpDeadline({timeoutMs: 1000})', context, app);
  assert.equal(deadline.signal.aborted, false);
  deadline.close();
  assert.equal(deadline.signal.aborted, true, 'the actual deadline owns and closes its signal');
});

test('observer-only C8 shares eight slots, coalesces lost recovery, and drains every original ID', async () => {
  const c = vm.createContext({AbortController, setTimeout, clearTimeout});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(file, dashboard), 'utf8'), c);
  const bus = c.StateDelta.commands, observers = new AbortController(), reads = [], releases = [];
  let active = 0, maximum = 0;
  for (let i = 0; i < 10; i++) void bus.wait(`original-${i}`, {charId: 7, timeoutMs: null, signal: observers.signal});
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7, read: (_cid, id) => new Promise(resolve => {
    reads.push(id); maximum = Math.max(maximum, ++active);
    releases.push(() => {active--; resolve(null);});
  })});
  try {
    replay.opened(); replay.full({epoch: 'a'}); await flush();
    assert.equal(reads.length, 8, 'first wave is bounded even without a durable journal');
    replay.lost(); await flush();
    assert.equal(reads.length, 8, 'overlapping trigger cannot duplicate any in-flight ID');
    for (const release of releases.splice(0)) release(); await flush();
    assert.equal(reads.length, 10, 'the remaining IDs are drained rather than truncated');
    assert.equal(new Set(reads).size, 10);
    assert.equal(maximum, 8);
    for (const release of releases.splice(0)) release(); await flush();
    replay.full({epoch: 'a'}); await flush();
    assert.equal(reads.length, 10, 'ordinary full is not another recovery');
  } finally {
    replay.closed(); observers.abort();
    for (const release of releases.splice(0)) release();
    c.CommandTracking.cancelAll();
  }
});
