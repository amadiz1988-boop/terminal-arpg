// G8L-211 P0 (W-P0a, F011 + F012): the page's reconnect converges. A full no longer forgets the backoff (createResubscriber.reset()):
// only a connection that stayed up for stableMs (10 s) earns the next immediate try, otherwise the backoff goes on 1 -> 2 -> 4 -> 8
// -> 16 -> 30 s. createConnectionLock ends an unstable period after maxDrops (6) drops: the 7th drop takes the same exit as the
// 30 s rule (onTimeout -> /?disconnected=1). From probe P02 (g211-relay-audit/probes/p02-resubscribe-no-converge.mjs): fake clock,
// wired like app.js (connectionDropped: lock.lost() then resubscriber.start(); every valid full: reset() + restored()).
import assert from 'node:assert/strict';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const D = loadDashboardCore({files: ['state-delta'], autoRequires: false, context: { setTimeout, clearTimeout, AbortController, TextDecoder }, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}}).StateDelta;

// Server model: every connect is answered with one full after fullMs and closed closeMs later (an over-limit close, a load
// failure, a congested close ...). Returns what one page did until the horizon or until it left for the login page.
function page({ fullMs = 50, closeMs, horizonMs = 600_000, random = Math.random, hiddenAt = null }) {
  let now = 0, serial = 0, open = false, left = false, visible = true;
  const timers = new Map();
  const setTimer = (fn, ms) => { const id = ++serial; timers.set(id, { at: now + Math.max(0, ms), fn }); return id; };
  const clearTimer = (id) => timers.delete(id);
  const opens = [], drops = [], redirects = [];
  const lock = D.createConnectionLock({ setTimer, clearTimer, now: () => now, deadlineMs: 30_000, isVisible: () => visible, onTimeout: () => { redirects.push(now); left = true; } });
  const resub = D.createResubscriber({ reopen: () => openStream(), isVisible: () => visible, setTimer, clearTimer, now: () => now, random });
  function dropped() { // app.js connectionDropped
    drops.push(now);
    if (lock.isExpired()) return;
    lock.lost();
    if (lock.isExpired()) return;
    resub.start(0);
  }
  function openStream() {
    if (open || left) return;
    open = true; opens.push(now);
    setTimer(() => {
      if (left) return;
      resub.reset(); lock.restored(); // a valid full
      setTimer(() => { open = false; dropped(); }, closeMs);
    }, fullMs);
  }
  if (hiddenAt !== null) setTimer(() => { visible = false; resub.hidden(); lock.pause(); }, hiddenAt);
  openStream();
  while (timers.size) {
    const [id, t] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (t.at > horizonMs) break;
    timers.delete(id); now = t.at; t.fn();
  }
  // The wait between a drop and the reopen it caused.
  const waits = opens.slice(1).map((at, i) => at - drops[i]);
  return { opens, drops, redirects, waits, lock };
}

test('T-F011-1: a server that gives a full and then closes is retried with a growing backoff and ends at the login page after 7 drops', () => {
  for (const closeMs of [500, 2000, 4500, 9000]) {
    for (const random of [() => 0, () => 0.5, () => 0.999]) {
      const r = page({ closeMs, random });
      assert.equal(r.redirects.length, 1, `closeMs ${closeMs}: one login redirect (got ${r.redirects.length})`);
      assert.equal(r.drops.length, 7, `closeMs ${closeMs}: the 7th drop ends it`);
      assert.ok(r.opens.length <= 7, `closeMs ${closeMs}: at most 7 connects (got ${r.opens.length})`);
      const floors = [0, 1000, 2000, 4000, 8000, 16000];
      r.waits.forEach((wait, i) => assert.ok(wait >= floors[i], `closeMs ${closeMs}: wait ${i} = ${wait} ms >= ${floors[i]} ms (${r.waits})`));
      assert.ok(r.waits[0] <= 100, 'only the first drop after the long-lived first connection is immediate');
      for (let i = 2; i < r.waits.length; i += 1) assert.ok(r.waits[i] >= r.waits[i - 1], `non-decreasing: ${r.waits}`);
      assert.ok(r.redirects[0] < 120_000, `converges within 2 minutes (${r.redirects[0]} ms)`);
    }
  }
});

test('T-F011-2: a connection that stays up 31 s each time reconnects at once every time and never goes to the login page', () => {
  const r = page({ closeMs: 31_000, horizonMs: 600_000 });
  assert.deepEqual(r.redirects, []);
  assert.ok(r.opens.length >= 18, `kept reconnecting (${r.opens.length} connects in 10 min)`);
  r.waits.forEach((wait) => assert.ok(wait <= 100, `immediate (0..100 ms): ${wait}`));
});

test('T-F011-3: the stable boundary is 10 s: up 9.999 s keeps the backoff, up 10 s resets it', () => {
  const clock = () => { let now = 0; return { now: () => now, tick: (ms) => { now += ms; } }; };
  for (const [up, expected] of [[9_999, 2_000], [10_000, 0]]) {
    const time = clock();
    const retry = D.createResubscriber({ reopen() {}, isVisible: () => true, random: () => 0, now: time.now, setTimer: () => 1, clearTimer() {} });
    assert.equal(retry.start(), 0, 'first drop: immediate');
    assert.equal(retry.start(), 1000, 'the immediate try failed: 1 s');
    retry.reset(); // a full: the backoff is not forgotten
    time.tick(up);
    assert.equal(retry.start(), expected, `up ${up} ms`);
  }
  // The lock's drop count uses the same boundary.
  for (const [up, expired] of [[9_999, true], [10_000, false]]) {
    let now = 0;
    const lock = D.createConnectionLock({ now: () => now, setTimer: () => 1, clearTimer() {}, onTimeout() {} });
    lock.restored();
    for (let n = 1; n <= 6; n += 1) { now += 1000; lock.lost(); now += 50; lock.restored(); }
    now += up;
    lock.lost();
    assert.equal(lock.isExpired(), expired, `7th drop after ${up} ms up`);
  }
});

test('T-F012-1: no full -> the 30 s deadline still ends it; fulls that keep dropping -> the 7th drop calls the same onTimeout', () => {
  {
    let now = 0, fired = 0;
    const timers = new Map(); let serial = 0;
    const lock = D.createConnectionLock({ now: () => now, setTimer: (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; }, clearTimer: (id) => timers.delete(id), onTimeout: () => { fired += 1; } });
    lock.restored();
    now = 1000; lock.lost();
    for (const [id, t] of [...timers]) { now = t.at; timers.delete(id); t.fn(); }
    assert.equal(now, 31_000);
    assert.equal(fired, 1, 'no full: 30 s after the drop');
    assert.equal(lock.isExpired(), true);
  }
  {
    let now = 0, fired = 0;
    const lock = D.createConnectionLock({ now: () => now, setTimer: () => 1, clearTimer() {}, onTimeout: () => { fired += 1; } });
    lock.restored();
    for (let n = 1; n <= 6; n += 1) { now += 2000; lock.lost(); assert.equal(fired, 0, `drop ${n}`); now += 50; lock.restored(); }
    now += 2000;
    assert.equal(lock.lost(), false);
    assert.equal(fired, 1, 'the 7th drop');
    assert.equal(lock.isExpired(), true);
    assert.equal(lock.restored(), false, 'a late full cannot restore an expired lock');
    lock.lost();
    assert.equal(fired, 1, 'onTimeout once');
  }
});

test('T-F012-2: a drop that ends a stable (>= 10 s) connection starts a new count', () => {
  let now = 0, fired = 0;
  const lock = D.createConnectionLock({ now: () => now, setTimer: () => 1, clearTimer() {}, onTimeout: () => { fired += 1; } });
  lock.restored();
  for (let round = 0; round < 5; round += 1) {
    for (let n = 1; n <= 6; n += 1) { now += 2000; lock.lost(); now += 50; lock.restored(); }
    now += 10_000; // stable
  }
  assert.equal(fired, 0, 'six quick drops per unstable period, each period ended by a stable connection');
});

test('T-F012-3: a hidden tab is never sent to the login page by the drop count (no redirect while nobody looks)', () => {
  let now = 0, fired = 0, visible = true;
  const lock = D.createConnectionLock({ now: () => now, setTimer: () => 1, clearTimer() {}, isVisible: () => visible, onTimeout: () => { fired += 1; } });
  lock.restored();
  for (let n = 1; n <= 6; n += 1) { now += 2000; lock.lost(); now += 50; lock.restored(); }
  visible = false;
  for (let n = 0; n < 5; n += 1) { now += 2000; lock.lost(); lock.pause(); now += 50; lock.restored(); }
  assert.equal(fired, 0, 'hidden: not counted');
  visible = true;
  now += 2000; lock.lost();
  assert.equal(fired, 1, 'the next visible drop in the same unstable period ends it');
});

test('T-F012-4: service pages: the page closing its own stream (load, hidden) is not a drop; a flapping server ends at onTimeout', async () => {
  const { connectServicePush } = await import('../ops/ro-stack/dashboard/service-push.mjs');
  let now = 0, serial = 0;
  const timers = new Map(), streams = [], handlers = {};
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const run = (until) => { for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = until; };
  const documentImpl = { hidden: false, addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener() {} };
  const windowImpl = { addEventListener() {}, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) };
  let timeouts = 0, seq = 0;
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl, stateDelta, setTimer, clearTimer, now: () => now, newToken: () => 'service-7',
    onTimeout: () => { timeouts += 1; }, readCommand: async () => null,
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const fullNow = () => streams.at(-1).handlers.full({ data: JSON.stringify({ v: 1, cid: 7, epoch: 'e1', seq: ++seq, f: {} }) });
  try {
    fullNow();
    for (let n = 0; n < 10; n += 1) { documentImpl.hidden = true; handlers.visibilitychange(); run(now + 1000); documentImpl.hidden = false; handlers.visibilitychange(); fullNow(); run(now + 1000); }
    assert.equal(timeouts, 0, 'ten quick background/foreground switches are no drops');
    assert.equal(streams.length, 1, 'PK-W3: ten background/foreground switches keep the one stream');
    for (let n = 1; n <= 7 && !timeouts; n += 1) {
      run(now + 2000);
      const count = streams.length;
      streams.at(-1).onerror();
      if (n === 7) break;
      for (let waited = 0; streams.length === count && waited < 30_000; waited += 100) run(now + 100);
      // PK-W3: background/foreground no longer close and reopen, so the flapping run starts with a clean backoff: drops 1-6
      // each reopen (the 6th backoff is 16-24 s, inside the 30 s deadline) and the 7th drop is past the drop limit (maxDrops 6).
      assert.equal(timeouts, 0, `drop ${n}: no exit yet`);
      assert.equal(streams.length, count + 1, `drop ${n}: reopened by the backoff`);
      fullNow();
    }
    assert.equal(timeouts, 1, 'a flapping server exits once at the recovery deadline or drop limit');
    const count = streams.length;
    run(now + 120_000);
    assert.equal(streams.length, count, 'no reconnect after the exit');
  } finally { control.stop(); }
});

test('T-F012-4b: service pages: reconnect tries that keep failing (no full) end at the 30 s recovery deadline, which cancels the pending backoff', async () => {
  // PK-W3 (D31): T-F012-4 used to reach this through the hide/show reopens; background/foreground no longer reopen, so it is its own case.
  const { connectServicePush } = await import('../ops/ro-stack/dashboard/service-push.mjs');
  let now = 0, serial = 0, timeouts = 0;
  const timers = new Map(), streams = [];
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const run = (until) => { for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = until; };
  const documentImpl = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl: { addEventListener() {}, removeEventListener() {} }, stateDelta, setTimer, clearTimer, now: () => now, newToken: () => 'service-7',
    onTimeout: () => { timeouts += 1; }, readCommand: async () => null,
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  try {
    streams.at(-1).handlers.full({ data: JSON.stringify({ v: 1, cid: 7, epoch: 'e1', seq: 1, f: {} }) });
    run(now + 20_000);
    const dropped = now;
    streams.at(-1).onerror();
    for (let step = 0; step < 600 && !timeouts; step += 1) { const count = streams.length; run(now + 100); if (streams.length > count) streams.at(-1).onerror(); } // fake clock, 60 s max
    assert.equal(timeouts, 1, 'the recovery deadline ends the failing tries');
    assert.ok(now - dropped <= 30_100, `ended at the 30 s deadline (${now - dropped} ms)`);
    const count = streams.length;
    run(now + 120_000);
    assert.equal(streams.length, count, 'no reconnect at the recovery deadline');
  } finally { control.stop(); }
});

test('T-F012-5: failed reconnect tries (no full in between) are no new drops; the 30 s deadline ends those', () => {
  let now = 0, fired = 0, serial = 0;
  const timers = new Map();
  const lock = D.createConnectionLock({ now: () => now, setTimer: (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; }, clearTimer: (id) => timers.delete(id), onTimeout: () => { fired += 1; } });
  lock.restored();
  now = 1000; lock.lost(); // the drop
  for (let n = 0; n < 20; n += 1) lock.lost(); // twenty failed tries, clock frozen
  assert.equal(fired, 0, 'failed tries are not counted as drops');
  assert.equal(lock.attempts(), 20, 'each failed try still shows as the next attempt');
  for (const [id, t] of [...timers]) { now = t.at; timers.delete(id); t.fn(); }
  assert.equal(fired, 1, 'the 30 s deadline ends them');
});
