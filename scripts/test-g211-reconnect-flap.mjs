// G8L-211 W1 review fixes: a short-lived connection does not earn another immediate reconnect (flapping), a Retry-After is a
// floor plus jitter and is read from 429 too, the lock count matches the tries actually made, the 30 s deadline never moves.
import assert from 'node:assert/strict';
import test from 'node:test';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const D = loadDashboardCore({files: ['state-delta'], autoRequires: false, context: {setTimeout, clearTimeout, AbortController, TextDecoder}, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}}).StateDelta;
function clock() {
  let now = 0, serial = 0;
  const pending = new Map(), armed = [];
  return {now: () => now, pending, armed,
    setTimer(fn, ms) {armed.push(ms); pending.set(++serial, {fn, at: now + ms, ms}); return serial;},
    clearTimer(id) {pending.delete(id);},
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    },
    // Runs the earliest pending timer other than the 30 s deadline; returns its delay.
    runRetry() {
      const [id, t] = [...pending].filter(([, t]) => t.ms !== 30_000).sort((a, b) => a[1].at - b[1].at)[0];
      pending.delete(id); now = t.at; t.fn(); return t.ms;
    }};
}
// A connection that has been up for 10 s (a full arrived, then 10 s passed).
function connected(time, ...parts) {for (const part of parts) part.reset ? part.reset() : part.restored(); time.tick(10_000);}

test('flap: a connection that dropped within 10 s of coming back goes straight to the 1 s backoff', () => {
  const time = clock();
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true, reopen() {}});
  assert.equal(retry.start(), 50, 'first drop: immediate');
  retry.reset(); // full
  time.tick(9_999);
  assert.equal(retry.start(), 1250, 'up 9.999 s: no immediate try');
  retry.reset();
  time.tick(10_000);
  assert.equal(retry.start(), 50, 'up 10 s: immediate again');
  assert.equal(retry.start(), 1250, 'the failed immediate try is followed by the backoff');
});

test('flap: a server that sends a full and drops at once is retried at the old 1 s rate, not every 0..100 ms', () => {
  for (const alive of [0, 200, 1000]) {
    const time = clock();
    let reopens = 0, retry;
    const drop = () => retry.start();
    retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true, reopen() {
      reopens += 1; retry.reset(); // full
      time.setTimer(drop, alive);
    }});
    drop();
    time.tick(30_000);
    // Old schedule: one try per alive + 1250 ms. Allow the single immediate try of the first drop.
    const old = Math.ceil(30_000 / (alive + 1250));
    assert.ok(reopens <= old + 1, `alive ${alive} ms: ${reopens} reopens in 30 s (old ${old})`);
  }
});

test('flap: the lock counts the backoff try after a short-lived connection (no immediate try to hide)', () => {
  const time = clock(), shown = [];
  const lock = D.createConnectionLock({...time, onChange: s => shown.push(s.attempts)});
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true, reopen() {}});
  const dropped = () => {lock.lost(); retry.start();};
  connected(time, retry, lock);
  dropped(); dropped(); // drop, the immediate try failed (not counted)
  retry.reset(); lock.restored(); // full
  time.tick(2_000);
  dropped(); // dropped after 2 s: the backoff goes on (G8L-211 P0 F011: the full in between does not reset it): the 2 s step
  assert.equal(time.runRetry(), 2500);
  dropped(); // that try failed: attempt 2
  assert.deepEqual(shown, [1, 0, 1, 2]);
  retry.reset(); lock.restored();
  time.tick(10_000);
  dropped(); // a stable connection: immediate try again, its failure stays attempt 1
  assert.equal(time.runRetry(), 50);
  dropped();
  assert.deepEqual(shown, [1, 0, 1, 2, 0, 1]);
});

test('Retry-After is the floor of the wait plus 0..50% jitter, also on the first (immediate) try', () => {
  const fresh = random => {const time = clock(), retry = D.createResubscriber({...time, random: () => random, isVisible: () => true, reopen() {}}); connected(time, retry); return retry;};
  const waits = [0, 0.5, 0.99].map(random => fresh(random).start(1000));
  assert.deepEqual(waits, [1000, 1250, 1495], 'a 503 drop: Retry-After 1 s spreads over 1000..1500 ms');
  const later = fresh(0.5);
  assert.equal(later.start(5000), 6250);
  assert.equal(later.start(0), 1250, 'no Retry-After: the plain backoff');
  const capped = fresh(0.99);
  assert.equal(capped.start(25_000), 30_000, 'the jitter never goes past the 30 s cap');
  assert.equal(capped.start(40_000), 40_000, 'a Retry-After above the cap is still honoured');
});

test('StateEventSource reads Retry-After from 429 as well as 503', async () => {
  const fail = (status, retryAfter) => new Promise(resolve => {
    const source = new D.StateEventSource('/api/state-stream', {fetcher: async () => ({ok: false, status, body: null,
      headers: {get: name => (name === 'retry-after' ? retryAfter : null)}})});
    source.onerror = resolve;
  });
  assert.equal((await fail(429, '30')).retryAfterMs, 30_000);
  assert.equal((await fail(503, '1')).retryAfterMs, 1000);
  assert.equal((await fail(500, '5')).retryAfterMs, 0);
});

test('lock count: foreground with Retry-After remaining counts every failed try (1,2,3,4)', () => {
  // app.js connectionDropped + the visibilitychange branch for a locked screen with Retry-After left.
  const time = clock(), shown = [];
  let visible = true;
  const lock = D.createConnectionLock({...time, isVisible: () => visible, onChange: s => shown.push(s.attempts)});
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => visible, reopen() {}});
  const dropped = (ra = 0) => {lock.lost(); retry.start(ra);};
  connected(time, retry, lock);
  dropped(5000);
  visible = false; retry.hidden(); lock.pause();
  time.tick(1000); visible = true;
  const remaining = retry.retryRemaining(); retry.reset(); lock.resume(); retry.start(remaining);
  const waits = [];
  waits.push(time.runRetry()); dropped();
  waits.push(time.runRetry()); dropped();
  waits.push(time.runRetry()); dropped();
  assert.deepEqual(shown, [1, 2, 3, 4]);
  assert.deepEqual(waits, [5000, 2500, 5000]);
});

test('lock count: a failed foreground try is followed by the counted 1 s backoff, not a second immediate try', () => {
  const time = clock(), shown = [];
  let visible = true;
  const lock = D.createConnectionLock({...time, isVisible: () => visible, onChange: s => shown.push(s.attempts)});
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => visible, reopen() {}});
  const dropped = () => {lock.lost(); retry.start();};
  connected(time, retry, lock);
  dropped(); // drop, attempt 1
  visible = false; retry.hidden(); lock.pause();
  time.tick(60_000); visible = true;
  retry.reset(); lock.resume(); // app.js opens the stream at once
  dropped(); // the foreground try failed: attempt 2
  assert.equal(time.runRetry(), 1250);
  dropped(); // the backoff try failed: attempt 3
  assert.deepEqual(shown, [1, 2, 3]);
});

test('lock count: a foreground try that fails after 10 s gets the same immediate retry in both, still uncounted', () => {
  const time = clock(), shown = [];
  let visible = true;
  const lock = D.createConnectionLock({...time, isVisible: () => visible, onChange: s => shown.push(s.attempts)});
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => visible, reopen() {}});
  const dropped = () => {lock.lost(); retry.start();};
  connected(time, retry, lock);
  dropped();
  visible = false; retry.hidden(); lock.pause();
  time.tick(60_000); visible = true;
  retry.reset(); lock.resume();
  time.tick(10_000);
  dropped(); // the foreground try hung for 10 s, then failed: attempt 2, and the connection had been "up" for 10 s
  assert.equal(time.runRetry(), 50, 'the resubscriber retries at once');
  dropped(); // that immediate try failed: not counted
  assert.deepEqual(shown, [1, 2]);
});

test('the failed immediate try never extends the 30 s deadline, even when it fails later than the drop', () => {
  const time = clock(), pages = [];
  const lock = D.createConnectionLock({...time, onTimeout: () => pages.push('login')});
  connected(time, lock);
  lock.lost();
  time.tick(50); // the immediate try fails 50 ms after the drop
  lock.lost();
  assert.equal(lock.attempts(), 1);
  time.tick(29_949); assert.deepEqual(pages, []);
  time.tick(1); assert.deepEqual(pages, ['login'], 'login page 30 s after the FIRST drop, not 30 s after the failed try');
});

test('service pages: back from hidden on the same stream (PK-W3); a real drop reconnects once at once, a failed reconnect is followed by the counted 1 s backoff (no second immediate try)', () => {
  const time = clock(), streams = [], shown = [], handlers = {};
  const documentImpl = {hidden: false, addEventListener(type, fn) {handlers[type] = fn;}, removeEventListener() {}};
  const windowImpl = {addEventListener() {}, removeEventListener() {}};
  const stateDelta = {...D, commands: D.createCommandBus({setTimer: time.setTimer, clearTimer: time.clearTimer})};
  const control = connectServicePush({characterId: 7, documentImpl, windowImpl, stateDelta, setTimer: time.setTimer, clearTimer: time.clearTimer,
    now: time.now, newToken: () => 'service-7', onTimeout() {}, onLock: s => shown.push(s.attempts),
    EventSourceImpl: class {constructor(url) {this.url = url; this.handlers = {}; streams.push(this);} addEventListener(k, f) {this.handlers[k] = f;} close() {this.closed = true;}}});
  try {
    streams.at(-1).handlers.full({data: JSON.stringify({v: 1, cid: 7, epoch: 'e1', seq: 1, f: {}})});
    time.tick(10_000);
    documentImpl.hidden = true; handlers.visibilitychange();
    time.tick(60_000);
    documentImpl.hidden = false; handlers.visibilitychange();
    assert.equal(streams.length, 1, 'PK-W3: hidden and shown keep the one stream (no foreground try)');
    streams.at(-1).onerror(); // a real drop after being shown: the first reconnect is immediate
    time.tick(100); const opened = streams.length; assert.equal(opened, 2, 'the first reconnect (0-100 ms jitter)');
    streams.at(-1).onerror(); // that try failed
    time.tick(999); assert.equal(streams.length, opened, 'no second immediate try');
    time.tick(501); assert.equal(streams.length, opened + 1, 'the 1 s backoff try');
    streams.at(-1).onerror();
    assert.deepEqual(shown, [1, 0, 1, 2], 'locked at load, unlocked, never locked by hide/show (PK-W3), then every real drop counted');
  } finally {control.stop();}
});

test('service pages: a short-lived connection backs off; a stable one reconnects at once', () => {
  const time = clock(), streams = [];
  const documentImpl = {hidden: false, addEventListener() {}, removeEventListener() {}};
  const windowImpl = {addEventListener() {}, removeEventListener() {}};
  const stateDelta = {...D, commands: D.createCommandBus({setTimer: time.setTimer, clearTimer: time.clearTimer})};
  const control = connectServicePush({characterId: 7, documentImpl, windowImpl, stateDelta, setTimer: time.setTimer, clearTimer: time.clearTimer,
    now: time.now, newToken: () => 'service-7', onTimeout() {},
    EventSourceImpl: class {constructor(url) {this.url = url; this.handlers = {}; streams.push(this);} addEventListener(k, f) {this.handlers[k] = f;} close() {this.closed = true;}}});
  const fire = (t, body) => streams.at(-1).handlers[t]({data: JSON.stringify(body)});
  try {
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 1, f: {}});
    time.tick(10_000);
    streams.at(-1).onerror();
    time.tick(100); assert.equal(streams.length, 2, 'first drop: immediate');
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 2, f: {}});
    time.tick(500);
    streams.at(-1).onerror();
    time.tick(999); assert.equal(streams.length, 2, 'up 0.5 s: no immediate try');
    time.tick(501); assert.equal(streams.length, 3);
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 3, f: {}});
    time.tick(10_000);
    streams.at(-1).onerror();
    time.tick(100); assert.equal(streams.length, 4, 'up 10 s: immediate again');
  } finally {control.stop();}
});
