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
  const entry = TIMER_ALLOWLIST.find((line) => line.startsWith('interval::') && line.includes('streamWatchdog'));
  assert.ok(entry);
  assert.deepEqual(check([entry, entry], TIMER_ALLOWLIST), [entry]);
});

test('server: no periodic reread exists any more (r14d); only the two named timers remain, and a reintroduced reread fails', () => {
  const current = scanAll(root).server;
  assert.deepEqual(current.filter((line) => /^server-(?:periodic-)?reread::|^server-transitional::/.test(line)), [], 'no 5 s reread, no cold reload');
  assert.equal(current.length, SERVER_ALLOWLIST.length);
  const added = findServerRereads(
    'setInterval(() => { for (const v of vs) if (Date.now() - v.lastLoadAt >= 1) {} void this.recompute(v); }, 100); if (now - viewer.lastLoadAt >= 2000) viewer.dirty = true; const periodic = !viewer.delta && now - viewer.lastLoadAt >= this.refreshMs;',
    'ops/ro-stack/state-sse.mjs',
  );
  assert.deepEqual(check(added, SERVER_ALLOWLIST), added);
  assert.ok(added.length >= 3);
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

test('the removed paths stay removed: an old TRANSITIONAL cold reload line or a 5 s reread fails the check; the client has 0 state polls', () => {
  for (const line of ['if (!(current - at >= this.coldReloadMs)) continue; // TRANSITIONAL G8L-211 step6-remove', 'void this.coldReloads(now);', 'const periodic = !viewer.delta && now - viewer.lastLoadAt >= this.refreshMs;', 'if (now - viewer.lastLoadAt >= this.refreshMs) viewer.dirty = true;']) {
    const found = findServerRereads(line, 'ops/ro-stack/state-sse.mjs');
    assert.ok(found.length >= 1, line);
    assert.deepEqual(check(found, SERVER_ALLOWLIST), found, 'cannot be allowlisted by accident');
  }
  assert.deepEqual(scan(root).filter((entry) => entry.startsWith('ops/ro-stack/dashboard/app.js')), [], 'app.js has no timer that reads the player state');
  assert.deepEqual([...ALLOWLIST].filter((entry) => entry.startsWith('ops/ro-stack/dashboard/app.js')), []);
  // The old 5 s client poll, in its original shape, is reported.
  assert.equal(findStatePolls('streamWatchdog = setInterval(() => { if (!full) return; void refresh({ full }); }, interval);', 'ops/ro-stack/dashboard/app.js').length, 1);
});

test('vendor/rbl is excluded from the scan, but a state poll anywhere else under dashboard is still caught', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'poll-excl-'));
  try {
    const dash = 'ops/ro-stack/dashboard';
    const poll = 'setInterval(() => { refresh(); }, 500);';
    for (const rel of ['vendor/rbl/Core/A.js', 'vendor/rbl-other/B.js', 'vendor/robrowser-legacy/C.js', 'panel/D.js']) {
      mkdirSync(join(tmp, dash, rel, '..'), { recursive: true });
      writeFileSync(join(tmp, dash, rel), poll);
    }
    const files = scan(tmp).map((entry) => entry.split('::')[0]).sort();
    assert.deepEqual(files, [dash + '/panel/D.js', dash + '/vendor/rbl-other/B.js', dash + '/vendor/robrowser-legacy/C.js']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
