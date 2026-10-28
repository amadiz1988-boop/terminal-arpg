// G8L-211 W4 follow-up (PR432 review MINOR-1): awaitLiveRevision reads revisions from `live` only. A relay without `live`
// must answer false at once (log, no timer, no listener) and the dashboard wrapper must pass the broker's projection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { awaitLiveRevision } from '../ops/ro-stack/persistent-agent/await-live-revision.mjs';
import { withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

test('relay without live: false at once, logged, nothing armed', async () => {
  const timers = [], warns = [], listeners = new Set();
  const relay = { watching: () => true, onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const realWarn = console.warn; console.warn = (m) => warns.push(m);
  let result;
  try { result = await withLegacyHandlerNativeWaitPermit('test:awaitLiveRevision', '', 'awaitLiveRevision', () =>
    awaitLiveRevision(relay, 2, 8, 3000, { setTimer: (fn, ms) => { timers.push(ms); return { unref() {} }; } })); } finally { console.warn = realWarn; }
  assert.equal(result, false);
  assert.deepEqual(timers, []);
  assert.equal(listeners.size, 0);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /^ALR_LIVE_MISSING /);
});

test('dashboard passes the broker projection into awaitLiveRevision', async () => {
  const source = await readFile(fileURLToPath(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url)), 'utf8');
  const start = source.indexOf('function awaitLiveRevision(charId, revision, timeoutMs) {');
  assert.ok(start >= 0, 'wrapper found');
  const slice = source.slice(start, source.indexOf('\n}\n', start));
  assert.match(slice, /awaitLiveRevisionOnRelay\(stateSseBroker\.relay, charId, revision, timeoutMs,\s*\{[^}]*\blive: stateSseBroker\.live\b[^}]*\}\)/);
});
