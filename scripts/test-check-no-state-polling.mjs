// G8L-211: the polling guard flags new timer-driven state refreshes and accepts the current ones.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWLIST, check, findStatePolls, scan } from './check-no-state-polling.mjs';

test('the repository currently has exactly the allowlisted state polls', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.deepEqual(check(scan(root)), []);
});

test('a new setInterval that refreshes state is reported', () => {
  const found = findStatePolls("setInterval(() => { void refresh({ full: true }); }, 1000);", 'x.js');
  assert.deepEqual(check(found), ['x.js::setInterval(() => { void refresh({ full: true }); }, 1000);']);
});

test('a setTimeout loop that fetches /api/state is reported, /api/state-stream and unrelated timers are not', () => {
  assert.equal(findStatePolls("function loop(){ setTimeout(async () => { await fetch('/api/state?view=lean'); loop(); }, 500); }", 'x.js').length, 1);
  assert.equal(findStatePolls("setTimeout(() => new EventSource('/api/state-stream'), 10);", 'x.js').length, 0);
  assert.equal(findStatePolls("setInterval(() => { tick(); }, 10);", 'x.js').length, 0);
});

test('an allowlisted entry can only be used as many times as it is listed', () => {
  const entry = ALLOWLIST[0];
  assert.deepEqual(check([entry, entry]), [entry]);
});
