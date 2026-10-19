// G8L-211 W2 fix26 (整合預演 r5 M-B, DECISIONS 2026-10-19「整合預演 r5 的兩個 major」②): after a CONFIRMED receipt (card synthesis, refine) the
// readback must not read ONCE and close. r5 N4: the pushed command + delta reached the page at +3406/+3437 ms, the one GET at +3908 ms still showed an older
// revision, and the screen stayed in 核對中 until the player pressed a button. The wait is now: (1) the pushed live revision reaches the receipt's
// revision (event-driven, no read), (2) one read, (3) a stale read waits for the NEXT pushed live update (or one bounded one-shot period) and reads again,
// at most 3 reads in all. Not a poll: every read has a push or a one-shot period behind it and the count is capped; without a push channel it stays one read.
// The real command bus (state-delta.js) runs in a vm with manual timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as wait from '../ops/ro-stack/dashboard/command-wait.mjs';
const { readbackAfterConfirm } = wait;
const READBACK_PUSH_WAIT_MS = wait.READBACK_PUSH_WAIT_MS ?? 3000, READBACK_RETRY_MS = wait.READBACK_RETRY_MS ?? [1500, 3000];

const root = { setTimeout, clearTimeout }; root.globalThis = root;
runInNewContext(readFileSync(new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), root);
const CHAR = 9, COMMAND = 'cmd-1', REVISION = 41;
const flush = async () => { for (let n = 0; n < 10; n++) await new Promise(r => setImmediate(r)); };

// A bus with manual one-shot timers: `armed` lists the periods in the order they were set; fire(i) runs timer i if it is still armed.
function rig({ ready = [], channel = true } = {}) {
  const timers = [], armed = [];
  const bus = root.StateDelta.createCommandBus({
    setTimer: (fn, ms) => { const entry = { fn, ms, live: true }; timers.push(entry); armed.push(ms); return entry; },
    clearTimer: (entry) => { if (entry) entry.live = false; } });
  let reads = 0;
  const state = { reads: () => reads, bus, armed, pending: () => timers.filter(t => t.live).length,
    fire: (i) => { const t = timers[i]; if (t?.live) { t.live = false; t.fn(); } },
    push: (rev = REVISION) => bus.observe(CHAR, 'delta', { rev }) };
  const options = { read: async () => { reads += 1; }, ready: () => ready[reads - 1] === true,
    results: channel ? bus : null, commandId: COMMAND, charId: CHAR, revision: REVISION };
  return { ...state, options, run: (extra = {}) => readbackAfterConfirm({ ...options, ...extra }) };
}

test('fix26 ② r5 N4: the first read is stale, the next pushed live update triggers the second read, which is ready: done, no timer fired', async () => {
  const r = rig({ ready: [false, true] });
  r.push(); // the delta already reached the page (live.rev === the receipt revision) before the read
  const done = r.run();
  await flush();
  assert.equal(r.reads(), 1, 'one read, then it waits for the next push');
  r.push(); // the next pushed live update
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
  assert.equal(r.pending(), 0, 'the one-shot period was released when the push came');
});

test('fix26 ② stale read, no further push: the one-shot period ends the wait and reads again (bounded), done when ready', async () => {
  const r = rig({ ready: [false, true] });
  r.push();
  const done = r.run();
  await flush();
  assert.equal(r.reads(), 1);
  assert.deepEqual(r.armed.slice(-1), [READBACK_RETRY_MS[0]]);
  r.fire(r.armed.length - 1);
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
});

test('fix26 ② never ready: exactly 3 reads, the periods are the fixed backoff, then false (the caller shows 結果未定 with the check button)', async () => {
  const r = rig({ ready: [] });
  r.push();
  const done = r.run();
  await flush(); r.fire(r.armed.length - 1);
  await flush(); r.fire(r.armed.length - 1);
  assert.equal(await done, false);
  assert.equal(r.reads(), 3, 'capped: no fourth read however many pushes come');
  r.push(); r.push(); await flush();
  assert.equal(r.reads(), 3);
  assert.deepEqual(r.armed, [READBACK_RETRY_MS[0], READBACK_RETRY_MS[1]], 'revision was already reached: only the two retry periods');
  assert.equal(r.pending(), 0);
});

test('fix26 ② the pushed live revision has not reached the receipt yet: no read until it does (no read before the push)', async () => {
  const r = rig({ ready: [true] });
  const done = r.run();
  await flush();
  assert.equal(r.reads(), 0, 'waiting for the push');
  assert.deepEqual(r.armed, [READBACK_PUSH_WAIT_MS]);
  r.push(REVISION - 1); await flush();
  assert.equal(r.reads(), 0, 'an older revision keeps waiting');
  r.push(REVISION);
  assert.equal(await done, true);
  assert.equal(r.reads(), 1);
});

test('fix26 ② no live revision ever arrives: the push wait ends at its cap and the read still happens', async () => {
  const r = rig({ ready: [true] });
  const done = r.run();
  await flush(); r.fire(0);
  assert.equal(await done, true);
  assert.equal(r.reads(), 1);
});

test('fix26 ② without a push channel it stays ONE read (no timer, no loop)', async () => {
  const r = rig({ ready: [], channel: false });
  assert.equal(await r.run(), false);
  assert.equal(r.reads(), 1);
  assert.deepEqual(r.armed, []);
});

test('fix26 ② a view that is no longer current stops at once: no further read, no timer left behind', async () => {
  const r = rig({ ready: [] });
  r.push();
  let current = true;
  const done = r.run({ isCurrent: () => current });
  await flush();
  assert.equal(r.reads(), 1);
  current = false; r.push();
  assert.equal(await done, false);
  assert.equal(r.reads(), 1, 'a late result does nothing after the view is gone');
  assert.equal(r.pending(), 0);
  const aborted = new AbortController(), r2 = rig({ ready: [] });
  r2.push();
  const done2 = r2.run({ signal: aborted.signal });
  await flush(); aborted.abort();
  assert.equal(await done2, false);
  assert.equal(r2.pending(), 0);
});

test('fix26 ② command-wait.mjs adds no interval and no unbounded loop around the read', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/command-wait.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval|requestAnimationFrame/);
  const body = source.slice(source.indexOf('export async function readbackAfterConfirm'));
  assert.doesNotMatch(body, /while\s*\(|for\s*\(\s*;;\s*\)/, 'the read count is bounded by the retry list');
  assert.equal(READBACK_RETRY_MS.length, 2);
});
