// G8L-211 P0 (W-P0a, mutant m18): createConnectionLock counts drops toward maxDrops only after the connection has been up once
// (a first valid full -> restored()). A page that never got a full is on the 30 s deadline rule, not the drop count.
// maxDrops = 0 makes the very first drop decisive, so "counted before the first full" is observable through lost() alone.
import assert from 'node:assert/strict';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const D = loadDashboardCore({files: ['state-delta'], autoRequires: false, context: { setTimeout, clearTimeout, AbortController, TextDecoder }, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}}).StateDelta;

const make = (maxDrops) => {
  let now = 0, timeouts = 0;
  const lock = D.createConnectionLock({ setTimer: () => 1, clearTimer: () => {}, now: () => now, maxDrops, onTimeout: () => { timeouts += 1; } });
  return { lock, timeouts: () => timeouts, advance: (ms) => { now += ms; } };
};

test('drops before the first full are not counted: no expiry, no onTimeout', () => {
  for (const maxDrops of [0, 1]) {
    const { lock, timeouts } = make(maxDrops);
    assert.equal(lock.lost(), true, 'the first drop locks the page');
    for (let i = 0; i < maxDrops + 3; i++) lock.lost(); // more drops than maxDrops, still never restored
    assert.equal(lock.isExpired(), false, `maxDrops=${maxDrops}`);
    assert.equal(lock.isLocked(), true);
    assert.equal(timeouts(), 0, `maxDrops=${maxDrops}`);
  }
});

test('after the first full the drops count: exceeding maxDrops calls onTimeout once', () => {
  const { lock, timeouts, advance } = make(1);
  lock.restored(); // the first full
  advance(1_000); // up for less than stableMs: the count is not restarted
  lock.lost(); // drop 1 <= maxDrops
  assert.equal(lock.isExpired(), false);
  lock.restored();
  advance(1_000);
  assert.equal(lock.lost(), false); // drop 2 > maxDrops
  assert.equal(lock.isExpired(), true);
  assert.equal(timeouts(), 1);
});
