// G8L-211: the polling guard flags new timer-driven state refreshes and accepts the current ones.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWLIST, SERVER_ALLOWLIST, TIMER_ALLOWLIST, check, checkAll, checkPanelFetches, findServerRereads, findStatePolls, findTimerPolls, scan, scanAll } from './check-no-state-polling.mjs';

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

const root = fileURLToPath(new URL('..', import.meta.url));

test('the whole scope (state polls, timers, server rereads, panel fetches) passes on the current tree', () => {
  assert.deepEqual(checkAll(scanAll(root)), []);
});

test('timers: a new setInterval, and a new setTimeout that polls, fail; a UI-only setTimeout does not', () => {
  const interval = findTimerPolls('setInterval(() => { spin(); }, 50);', 'ops/ro-stack/dashboard/new.js');
  assert.deepEqual(check(interval, TIMER_ALLOWLIST), interval);
  const poll = findTimerPolls("timer = setTimeout(() => fetch('/api/thing'), 1000);", 'ops/ro-stack/dashboard/new.js');
  assert.equal(poll.length, 1);
  assert.deepEqual(check(poll, TIMER_ALLOWLIST), poll);
  assert.equal(findTimerPolls('setTimeout(() => hide(), 200);', 'x.js').length, 0);
});

test('timers: one more of an allowlisted timer line than listed fails', () => {
  const entry = TIMER_ALLOWLIST.find((line) => line.startsWith('interval::') && line.includes('statePoll'));
  assert.ok(entry);
  assert.deepEqual(check([entry, entry], TIMER_ALLOWLIST), [entry]);
});

test('server: the unconditional per-viewer reread and its timers are named in the allowlist, a new one fails', () => {
  const current = scanAll(root).server;
  assert.ok(current.some((line) => line.startsWith('server-reread::ops/ro-stack/state-sse.mjs::') && line.includes('viewer.lastLoadAt >=')));
  assert.equal(current.length, SERVER_ALLOWLIST.length);
  const added = findServerRereads(
    'setInterval(() => { for (const v of vs) if (Date.now() - v.lastLoadAt >= 1) {} void this.recompute(v); }, 100);\nif (now - viewer.lastLoadAt >= 2000) viewer.dirty = true;',
    'ops/ro-stack/state-sse.mjs',
  );
  assert.deepEqual(check(added, SERVER_ALLOWLIST), added);
  assert.equal(added.length, 2);
  assert.deepEqual(findServerRereads('setInterval(() => { for (const v of vs) v.response.write(beat); }, 100);', 'x.mjs'), [], 'heartbeat writes are not rereads');
});

test('panel fetches: a higher endpoint count or a new file fails, a lower count passes', () => {
  const baseline = { 'a.js': 3 };
  assert.deepEqual(checkPanelFetches({ 'a.js': 3 }, baseline), []);
  assert.deepEqual(checkPanelFetches({ 'a.js': 2 }, baseline), []);
  assert.equal(checkPanelFetches({ 'a.js': 4 }, baseline).length, 1);
  assert.equal(checkPanelFetches({ 'b.js': 1 }, baseline).length, 1);
  const counts = scanAll(root).panelFetches;
  assert.ok(Object.keys(counts).length >= 20, 'the panel modules of INVENTORY B4 are covered');
});

// TRANSITIONAL G8L-211 step6-remove: the cold-field reload is allowlisted by its tag; an untagged copy fails.
test('server: the TRANSITIONAL cold reload is counted and allowlisted, an untagged cold reload or a second tagged copy fails', () => {
  const current = scanAll(root).server;
  const tagged = current.filter((line) => line.startsWith('server-transitional::ops/ro-stack/state-sse.mjs::'));
  assert.equal(tagged.length, 1);
  assert.ok(tagged[0].endsWith('TRANSITIONAL G8L-211 step6-remove'));
  assert.ok(SERVER_ALLOWLIST.includes(tagged[0]));
  const untagged = findServerRereads('if (!(now - at >= this.coldReloadMs)) continue;', 'ops/ro-stack/state-sse.mjs');
  assert.deepEqual(untagged.map((line) => line.split('::')[0]), ['untagged-cold-reload']);
  assert.deepEqual(check(untagged, SERVER_ALLOWLIST), untagged);
  assert.deepEqual(check([...tagged, ...tagged], SERVER_ALLOWLIST), tagged, 'a second copy is not allowed');
});
