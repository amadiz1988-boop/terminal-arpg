// G8L-211 W2 fix26 (整合預演 r5 M-B, DECISIONS 2026-10-19「整合預演 r5 的兩個 major」②): after a CONFIRMED receipt (card synthesis, refine) the
// readback must not read ONCE and close. r5 N4: the pushed command + delta reached the page at +3406/+3437 ms, the one GET at +3908 ms still showed an older
// revision, and the screen stayed in 核對中 until the player pressed a button. Now a stale answer waits for the NEXT pushed live update (at least
// READBACK_MIN_GAP_MS after that read) or one bounded one-shot period, whichever comes first, and reads again; at most 3 reads in all. Not a poll: every
// read has a push or a one-shot period behind it and the count is capped; a ready first answer ends it at once; without a push channel it stays one read.
// The real command bus (state-delta.js) runs in a vm with manual timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as wait from '../ops/ro-stack/dashboard/command-wait.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const { readbackAfterConfirm } = process.env.G211_COMMAND_WAIT ? await import(pathToFileURL(process.env.G211_COMMAND_WAIT).href) : wait;
const READBACK_MIN_GAP_MS = wait.READBACK_MIN_GAP_MS ?? 500, READBACK_RETRY_MS = wait.READBACK_RETRY_MS ?? [1500, 3000];

const root = { setTimeout, clearTimeout }; root.globalThis = root;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: root, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const CHAR = 9, COMMAND = 'cmd-1', REVISION = 41;
const flush = async () => { for (let n = 0; n < 10; n++) await new Promise(r => setImmediate(r)); };

// A bus with manual one-shot timers (armed lists the periods in the order they were set) and a manual clock.
function rig({ ready = [], channel = true } = {}) {
  const timers = [], armed = [];
  const bus = root.StateDelta.createCommandBus({
    setTimer: (fn, ms) => { const entry = { fn, ms, live: true }; timers.push(entry); armed.push(ms); return entry; },
    clearTimer: (entry) => { if (entry) entry.live = false; } });
  let reads = 0, clock = 1000;
  const state = { reads: () => reads, bus, armed, advance: (ms) => { clock += ms; },
    pending: () => timers.filter(t => t.live).length,
    fire: (i) => { const t = timers[i]; if (t?.live) { t.live = false; t.fn(); } },
    push: (rev = REVISION) => bus.observe(CHAR, 'delta', { rev }) };
  const options = { read: async () => { reads += 1; }, ready: () => ready[reads - 1] === true, now: () => clock,
    results: channel ? bus : null, commandId: COMMAND, charId: CHAR };
  return { ...state, run: (extra = {}) => readbackAfterConfirm({ ...options, ...extra }) };
}

test('fix26 ② r5 N4: the first read is stale, the next pushed live update (after the minimum gap) triggers the second read, which is ready: done, one-shot period released', async () => {
  const r = rig({ ready: [false, true] });
  r.push(); // the delta already reached the page before the read
  const done = r.run();
  await flush();
  assert.equal(r.reads(), 1, 'one read, then it waits');
  assert.equal(r.pending(), 1);
  r.advance(READBACK_MIN_GAP_MS); r.push(); // the next pushed live update
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
  assert.equal(r.pending(), 0, 'the one-shot period was released when the push came');
});

test('fix26 ② a push sooner than the minimum gap after the read changes nothing (the live row is written every 500 ms): it does not use up a read', async () => {
  const r = rig({ ready: [false, true] });
  const done = r.run();
  await flush();
  r.advance(READBACK_MIN_GAP_MS - 1); r.push(); r.push(); await flush();
  assert.equal(r.reads(), 1, 'frequent unrelated pushes cannot burn the capped reads');
  r.fire(r.armed.length - 1); // the one-shot period still ends the wait
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
});

test('fix26 ② only a LIVE update ends the wait early: a command row arriving after the minimum gap does not', async () => {
  const r = rig({ ready: [false, true] });
  const done = r.run();
  await flush();
  r.advance(READBACK_MIN_GAP_MS * 4);
  r.bus.deliver({ command: { commandId: COMMAND, charId: CHAR, status: 'ACCEPTED' } });
  r.bus.deliver({ command: { commandId: COMMAND, charId: CHAR, status: 'CONFIRMED' } }); await flush();
  assert.equal(r.reads(), 1, 'a command row is not a live update');
  r.push();
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
});

test('fix26 ② stale read, no further push: the first one-shot period ends the wait and reads again (bounded)', async () => {
  const r = rig({ ready: [false, true] });
  const done = r.run();
  await flush();
  assert.equal(r.reads(), 1);
  assert.deepEqual(r.armed, [READBACK_RETRY_MS[0]]);
  r.fire(0);
  assert.equal(await done, true);
  assert.equal(r.reads(), 2);
});

test('fix26 ② never ready: exactly 3 reads, the periods are the fixed backoff, then false (the caller shows 結果未定 with the check button)', async () => {
  const r = rig({ ready: [] });
  const done = r.run();
  await flush(); r.fire(0);
  await flush(); r.fire(1);
  assert.equal(await done, false);
  assert.equal(r.reads(), 3, 'capped: no fourth read however many pushes come');
  r.advance(10_000); r.push(); r.push(); await flush();
  assert.equal(r.reads(), 3);
  assert.deepEqual(r.armed, [...READBACK_RETRY_MS]);
  assert.equal(r.pending(), 0);
});

test('fix26 ② a ready first answer ends it at once: one read, no wait, no timer (the success path is unchanged)', async () => {
  const r = rig({ ready: [true] });
  assert.equal(await r.run(), true);
  assert.equal(r.reads(), 1);
  assert.deepEqual(r.armed, []);
});

test('fix26 ② without a push channel it stays ONE read (no timer, no loop)', async () => {
  const r = rig({ ready: [], channel: false });
  assert.equal(await r.run(), false);
  assert.equal(r.reads(), 1);
  assert.deepEqual(r.armed, []);
});

test('fix26 ② a view that is no longer current stops at once: no further read, no timer left behind', async () => {
  const r = rig({ ready: [] });
  let current = true;
  const done = r.run({ isCurrent: () => current });
  await flush();
  assert.equal(r.reads(), 1);
  current = false; r.advance(READBACK_MIN_GAP_MS); r.push();
  assert.equal(await done, false);
  assert.equal(r.reads(), 1, 'a late result does nothing after the view is gone');
  assert.equal(r.pending(), 0);
  const aborted = new AbortController(), r2 = rig({ ready: [] });
  const done2 = r2.run({ signal: aborted.signal });
  await flush(); aborted.abort();
  assert.equal(await done2, false);
  assert.equal(r2.reads(), 1);
  assert.equal(r2.pending(), 0);
});

test('fix26 ② command-wait.mjs adds no interval and no unbounded loop around the read', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/command-wait.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval|requestAnimationFrame|setTimeout\(/);
  const body = source.slice(source.indexOf('export async function readbackAfterConfirm'));
  assert.doesNotMatch(body, /while\s*\(|for\s*\(\s*;;\s*\)/, 'the read count is bounded by the retry list');
  assert.match(body, /attempt >= retryMs\.length/);
  assert.equal(READBACK_RETRY_MS.length, 2);
});
