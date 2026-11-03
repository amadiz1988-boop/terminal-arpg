// G8L-211 W1: the first reconnect after a drop is immediate (0..100 ms jitter); the doubling backoff starts at the second.
import assert from 'node:assert/strict';
import test from 'node:test';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const D = loadDashboardCore({files: ['state-delta'], autoRequires: false, context: {setTimeout, clearTimeout, AbortController, TextDecoder}, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}}).StateDelta;
function clock() {
  let now = 0, serial = 0;
  const pending = new Map(), armed = [];
  return {now: () => now, pending, armed,
    setTimer(fn, ms) {armed.push(ms); pending.set(++serial, {fn, at: now + ms}); return serial;},
    clearTimer(id) {pending.delete(id);},
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    }};
}

test('W1: first reconnect 0..100 ms, second >= 1 s, then doubling with jitter up to the 30 s cap', () => {
  for (const random of [0, 0.5, 0.99]) {
    const time = clock();
    const retry = D.createResubscriber({...time, random: () => random, isVisible: () => true, reopen() {}});
    const delays = [];
    for (let i = 0; i < 9; i++) delays.push(retry.start());
    assert.ok(delays[0] >= 0 && delays[0] <= 100, `random ${random}: first ${delays[0]}`);
    for (let i = 1; i < delays.length; i++) {
      const base = Math.min(30_000, 1000 * 2 ** (i - 1));
      assert.ok(delays[i] >= base && delays[i] <= Math.min(30_000, base * 1.5), `random ${random}: attempt ${i + 1} ${delays[i]}`);
    }
    assert.ok(delays[1] >= 1000, 'the second attempt keeps the 1 s backoff');
    assert.equal(Math.max(...delays) <= 30_000, true);
  }
  const zeroTime = clock();
  const zero = D.createResubscriber({...zeroTime, random: () => 0, isVisible: () => true, reopen() {}});
  assert.deepEqual(Array.from({length: 8}, () => zero.start()), [0, 1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  zero.reset();
  // G8L-211 P0 F011: a full no longer resets the count; a connection that dropped within 10 s goes on with the backoff (here the cap).
  assert.equal(zero.start(), 30000, 'a full does not reset the count: dropped within 10 s, the backoff goes on');
  zero.reset(); zeroTime.tick(10_000);
  assert.equal(zero.start(), 0, 'after 10 s up the next drop reconnects immediately again');
});

test('W1: Retry-After still delays the first reconnect; a hidden tab still waits', () => {
  const time = clock();
  const retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true, reopen() {}});
  assert.equal(retry.start(5000), 6250, 'Retry-After is the floor, plus the 0..50% jitter');
  let visible = false;
  const reopened = [];
  const hidden = D.createResubscriber({...clock(), random: () => 0.5, isVisible: () => visible, reopen: () => reopened.push(1)});
  assert.equal(hidden.start(), 0);
  assert.equal(hidden.waiting(), true);
  visible = true;
  assert.ok(hidden.visible() <= 100, 'back in the foreground: the first reconnect is immediate');
});

test('W1: the failed immediate try is not counted as another reconnect and never extends or shortens the 30 s deadline', () => {
  const time = clock(), shown = [], pages = [];
  const lock = D.createConnectionLock({...time, onChange: s => shown.push(s.attempts), onTimeout: () => pages.push('login')});
  assert.equal(lock.lost(), true);
  assert.deepEqual(shown, [1]);
  time.tick(50);
  lock.lost(); // the immediate try failed 50 ms after the drop (Dashboard restarting)
  assert.equal(lock.attempts(), 1);
  assert.deepEqual(shown, [1], 'the immediate retry is part of attempt 1');
  lock.lost(); lock.lost();
  assert.deepEqual(shown, [1, 2, 3]);
  time.tick(29_949); assert.deepEqual(pages, []);
  time.tick(1); assert.deepEqual(pages, ['login'], 'the deadline still counts from the first drop, not from the failed immediate try');
  const againTime = clock();
  const again = D.createConnectionLock({...againTime});
  again.lost(); again.lost(); again.restored(); againTime.tick(10_000); again.lost(); again.lost();
  assert.equal(again.attempts(), 1, 'after a full and 10 s up the next drop gets its own uncounted immediate try');
  again.restored(); againTime.tick(9_999); again.lost(); again.lost();
  assert.equal(again.attempts(), 2, 'a connection that dropped within 10 s has no immediate try: its 1 s try is counted');
});

test('W1: Dashboard restart (down 1.2 s): reconnects at once, recovers on the backoff try, one lock count, no login page', () => {
  const time = clock(), shown = [], pages = [], tries = [];
  let retry;
  const lock = D.createConnectionLock({...time, onChange: s => shown.push(s.attempts), onTimeout() {retry.reset(); pages.push('login');}});
  const dropped = () => {lock.lost(); retry.start();};
  retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true, reopen() {
    tries.push(time.now());
    if (time.now() < 1200) dropped(); // connection refused while the Dashboard restarts
    else {retry.reset(); lock.restored();} // full
  }});
  dropped();
  time.tick(30_000);
  assert.deepEqual(tries, [50, 1300]);
  assert.equal(lock.isLocked(), false);
  assert.deepEqual(pages, []);
  assert.deepEqual(shown, [1, 0], 'locked once (attempt 1), then unlocked');
});

test('W1: a normal drop is reconnected within 100 ms (was 1000..1500 ms)', () => {
  const time = clock(), tries = [];
  const lock = D.createConnectionLock({...time});
  const retry = D.createResubscriber({...time, isVisible: () => true, reopen: () => tries.push(time.now())});
  lock.lost(); retry.start();
  time.tick(100);
  assert.equal(tries.length, 1);
  assert.ok(tries[0] <= 100);
});

test('W1: service pages reopen within 100 ms of a drop, back off from the second try, and reset on full', () => {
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
    time.tick(100); assert.equal(streams.length, 2, 'first reconnect within 100 ms');
    streams.at(-1).onerror();
    time.tick(999); assert.equal(streams.length, 2, 'the second try waits for the backoff');
    time.tick(501); assert.equal(streams.length, 3);
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 2, f: {}});
    assert.equal(control.isLocked(), false);
    time.tick(10_000);
    streams.at(-1).onerror();
    time.tick(100); assert.equal(streams.length, 4, 'a full resets the count (connection up 10 s)');
  } finally {control.stop();}
});
