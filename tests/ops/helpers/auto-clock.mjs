// Virtual clock for fixture-only tests whose code under test has wall-clock deadlines (G8L-211 web-ci-load-timeout).
// setTimeout / clearTimeout / Date.now run on virtual time: when the event loop has gone idle (several setImmediate hops
// with nothing else queued), virtual time jumps to the earliest pending timer and fires it. A 15 s deadline therefore
// elapses in milliseconds and cannot be missed because the host was slow; ordering of fixture events (microtasks,
// setImmediate) against timers is the same on every run. Only for tests that start no real process and do no real I/O
// waits beyond file-system requests (those are waited for): other real I/O completing "late" would look like it never happened.
import {setImmediate as realImmediate} from 'node:timers';

const IDLE_HOPS = 3;

export function installAutoClock(t, {maxVirtualMs = 10 * 60_000} = {}) {
  const real = {setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now};
  const start = real.now();
  let now = start, seq = 0, pumping = false, restored = false;
  const timers = new Map();

  const fakeSetTimeout = function setTimeout(fn, ms, ...args) {
    const handle = {
      id: ++seq, unref() { return this; }, ref() { return this; }, hasRef() { return true; }, refresh() { return this; },
      [Symbol.toPrimitive]() { return this.id; },
    };
    timers.set(handle, {at: now + Math.max(1, Number(ms) || 1), id: handle.id, fn, args});
    pump();
    return handle;
  };
  const fakeClearTimeout = function clearTimeout(handle) {
    if (timers.has(handle)) timers.delete(handle);
    else real.clearTimeout(handle);
  };

  function pump() {
    if (pumping || restored) return;
    pumping = true;
    let hops = IDLE_HOPS;
    const hop = () => {
      if (--hops > 0) return realImmediate(hop);
      // A real file-system request still in flight is not "idle": firing a virtual deadline now would beat I/O that is about to finish.
      if (process.getActiveResourcesInfo().some(name => name.startsWith('FSReq'))) return real.setTimeout(hop, 1);
      pumping = false;
      fire();
    };
    realImmediate(hop);
  }

  function fire() {
    if (restored || !timers.size) return;
    let next;
    for (const [handle, timer] of timers) if (!next || timer.at < next[1].at || (timer.at === next[1].at && timer.id < next[1].id)) next = [handle, timer];
    const [handle, timer] = next;
    timers.delete(handle);
    now = Math.max(now, timer.at);
    if (now - start > maxVirtualMs) throw new Error(`AUTO_CLOCK_RAN_AWAY: virtual time passed ${maxVirtualMs} ms`);
    try { timer.fn(...timer.args); } finally { if (timers.size) pump(); }
  }

  globalThis.setTimeout = fakeSetTimeout;
  globalThis.clearTimeout = fakeClearTimeout;
  Date.now = () => now;
  const restore = () => {
    if (restored) return;
    restored = true;
    timers.clear();
    globalThis.setTimeout = real.setTimeout;
    globalThis.clearTimeout = real.clearTimeout;
    Date.now = real.now;
  };
  t.after(restore);
  return {restore, get virtualMs() { return now - start; }};
}
