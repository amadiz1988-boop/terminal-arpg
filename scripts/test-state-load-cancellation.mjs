import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { currentStateLoadSignal } from '../ops/ro-stack/state-load-context.mjs';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { nativeTestRelay, wakeForAction } from './g211-notify-fixtures.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const result = viewer => ({ status: 200, body: { character: { charId: viewer.characterId }, running: false } });
function harness(t, loadState, options = {}) {
  const broker = new StateSseBroker({ relay: nativeTestRelay(), loadState, minimumLoadIntervalMs: 0,
    heartbeatMs: 600_000, changeCheckMs: 600_000, loadTimeoutMs: 20, maximumFailures: 1000,
    maximumConcurrentLoads: 8, maximumConcurrentWakeLoads: 8, log() {}, ...options });
  broker.applySettings({ delta: true });
  t.after(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); });
  const add = (id, ordinary = false) => {
    const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {},
      write(frame) { this.writes.push(frame); return true; }, end() { this.writableEnded = true; } });
    assert.equal(broker.subscribe({ response, request: { headers: {}, url: '/api/state-stream?delta=1' },
      accountId: id, characterId: id, optIn: true, token: `token-${id}` }), true);
    const viewer = [...broker.byCharacter.get(id)][0];
    if (ordinary) { viewer.wantFull = 'connect'; viewer.fullId = null; }
    return viewer;
  };
  return { broker, add };
}

for (const ordinary of [false, true]) {
  const path = ordinary ? 'recompute (P05)' : 'runWakeRead';
  test(`${path}: deadline aborts the real load and discards its late body`, { timeout: 2000 }, async t => {
    const aborted = deferred(), release = deferred();
    let signal;
    const { broker, add } = harness(t, async (viewer, options = {}) => {
      signal = options.signal;
      signal?.addEventListener('abort', () => aborted.resolve(), { once: true });
      await release.promise;
      return result(viewer);
    });
    const viewer = add(7, ordinary);
    const baseline = viewer.body;
    wakeForAction(broker, 7);
    // A bounded observation deadline fails on old code instead of hanging the suite.
    await Promise.race([aborted.promise, new Promise(resolve => setTimeout(resolve, 80))]);
    try {
      assert.ok(signal instanceof AbortSignal, 'loadState must receive an AbortSignal');
      assert.equal(signal.aborted, true, 'deadline cancels underlying work');
      assert.equal(broker.activeLoads + broker.activeWakeLoads, 1, 'uncancellable work retains its slot');
    } finally { release.resolve(); await turn(); }
    assert.equal(viewer.body, baseline, 'late timed-out state must not be installed');
    assert.equal(broker.activeLoads + broker.activeWakeLoads, 0);
  });

  test(`${path}: repeated action waves cannot exceed 8 real in-flight loads`, { timeout: 3000 }, async t => {
    const release = deferred();
    let active = 0, peak = 0, calls = 0;
    const { broker, add } = harness(t, async viewer => {
      calls++; active++; peak = Math.max(peak, active);
      await release.promise;
      active--;
      return result(viewer);
    });
    for (let id = 1; id <= 40; id++) add(id, ordinary);
    try {
      for (let wave = 0; wave < 4; wave++) {
        for (let id = 1; id <= 40; id++) wakeForAction(broker, id);
        await new Promise(resolve => setTimeout(resolve, 35));
      }
      console.log(JSON.stringify({ path, viewers: 40, waves: 4, calls, peak,
        activeCounter: broker.activeLoads + broker.activeWakeLoads, timeouts: broker.metrics.timeouts }));
      assert.equal(calls, 8, 'timeout must not admit replacements for still-running work');
      assert.equal(peak, 8);
      assert.equal(broker.activeLoads + broker.activeWakeLoads, active);
      assert.ok(broker.pendingLoads.size + broker.wakeQueue.size <= 40, 'queue bounded by admitted viewers');
    } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); release.resolve(); await turn(); }
    assert.equal(active, 0);
  });
}

for (const ordinary of [false, true]) {
  for (const outcome of ['timeout', 'close']) {
    test(`${ordinary ? 'ordinary' : 'wake'}: ${outcome} really cancels abortable work`, { timeout: 2000 }, async t => {
      const ended = deferred(); let active = 0, cancelled = 0;
      const { broker, add } = harness(t, (viewer, { signal }) => new Promise((resolve, reject) => {
        active++;
        const timer = setTimeout(() => { active--; resolve(result(viewer)); }, 1000);
        signal.addEventListener('abort', () => {
          clearTimeout(timer); active--; cancelled++; ended.resolve(); reject(signal.reason);
        }, { once: true });
      }));
      const viewer = add(7, ordinary), body = viewer.body;
      wakeForAction(broker, 7);
      assert.equal(active, 1);
      if (outcome === 'close') broker.close(viewer);
      await ended.promise; await turn();
      assert.equal(active, 0); assert.equal(cancelled, 1);
      assert.equal(broker.activeLoads + broker.activeWakeLoads, 0);
      assert.equal(viewer.body, body);
      assert.equal(broker.metrics.timeouts, outcome === 'timeout' ? 1 : 0);
    });
  }
}

test('actual Dashboard state loader passes cancellation through its HTTP projection into real queryText', { timeout: 2000 }, async t => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function loadStateSsePayload('), end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  const queryStarted = deferred(), aborted = deferred(), release = deferred();
  const db = createDashboardDatabase({ host: '127.0.0.1', port: 3308, user: 'fixture', database: 'fixture' });
  t.after(() => db.close());
  let queries = 0;
  db.pool.getConnection = async () => ({ release() {}, query: async () => {
    queries++; const signal = currentStateLoadSignal();
    signal?.addEventListener('abort', () => aborted.resolve(), { once: true });
    queryStarted.resolve(); await release.promise; return [[[1]]];
  } });
  const load = runInNewContext(`(${source.slice(start, end + 2)})`, { EventEmitter, Buffer,
    handleDashboardRequest: async (_request, capture) => {
      // A real projection may swallow an optional-field error; even then its next SQL must not start.
      try { await db.queryText('SELECT 1'); } catch {}
      try { await db.queryText('SELECT 2'); } catch {}
      capture.end(JSON.stringify({ character: { charId: 7 } }));
    },
  });
  const { broker, add } = harness(t, load);
  const viewer = add(7), body = viewer.body;
  wakeForAction(broker, 7); await queryStarted.promise;
  const guard = setTimeout(() => aborted.resolve(), 100);
  try { await aborted.promise; assert.equal(currentStateLoadSignal(), undefined); }
  finally { clearTimeout(guard); release.resolve(); await turn(); }
  assert.equal(queries, 1, 'abort prevents the next SQL even after a caught optional-field error');
  assert.equal(viewer.body, body);
  assert.equal(broker.activeLoads + broker.activeWakeLoads, 0);
});

test('N=1000 broker admissions retain a bounded queue and 8 actual loads during slow SQL', { timeout: 3000 }, async t => {
  const release = deferred(); let active = 0, peak = 0, calls = 0;
  const { broker, add } = harness(t, async viewer => {
    calls++; active++; peak = Math.max(peak, active); await release.promise; active--; return result(viewer);
  });
  for (let id = 1; id <= 512; id++) add(id, id % 2 === 0);
  for (let id = 513; id <= 1000; id++) {
    const response = { writeHead() {}, end() {} };
    assert.equal(broker.subscribe({ response, accountId: id, characterId: id, optIn: true }), false);
  }
  try {
    for (let wave = 0; wave < 3; wave++) {
      for (let id = 1; id <= 1000; id++) wakeForAction(broker, id);
      await new Promise(resolve => setTimeout(resolve, 35));
    }
    const queued = broker.pendingLoads.size + broker.wakeQueue.size;
    console.log(JSON.stringify({ N: 1000, admitted: broker.viewers.size, rejected: broker.metrics.rejected,
      calls, peak, queued, timeouts: broker.metrics.timeouts }));
    assert.equal(peak, 8); assert.equal(calls, 8); assert.equal(queued, 504);
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); release.resolve(); await turn(); }
  assert.equal(active, 0); assert.equal(broker.pendingLoads.size + broker.wakeQueue.size, 0);
});

test('parallel SQL branches retain the slot until every underlying query has ended', { timeout: 2000 }, async t => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const slice = name => {
    const start = source.indexOf(`async function ${name}(`), end = source.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start, name);
    return source.slice(start, end + 2);
  };
  const one = deferred(), two = deferred(), aborted = deferred(); let calls = 0, active = 0;
  const db = createDashboardDatabase({ host: '127.0.0.1', port: 3308, user: 'fixture', database: 'fixture' });
  t.after(() => db.close());
  db.pool.getConnection = async () => ({ release() {}, query: async statement => {
    active++; currentStateLoadSignal().addEventListener('abort', () => aborted.resolve(), { once: true });
    await (statement.includes('LEFT JOIN char_reg_num') ? one.promise : two.promise); active--; return [[[1]]];
  } });
  // playerWorldMapAvailability: its character read and its live-status read run as two parallel SQL branches.
  const availability = runInNewContext(`${slice('readPersistentAgentLiveStatusRow')}\n${slice('readPersistentAgentLiveStatusView')}\n(${slice('playerWorldMapAvailability')})`, {
    sql: statement => db.queryText(statement), parsePersistentAgentLiveStatusRow: output => output,
    persistentAgentLiveStatusSchemaUnavailable: () => false, liveStatusViewOf: (_charId, row) => row,
  });
  const { broker, add } = harness(t, async viewer => {
    calls++; await availability({ characterId: viewer.characterId, accountId: viewer.accountId }); return result(viewer);
  }, { maximumConcurrentLoads: 1 });
  add(7); add(8); wakeForAction(broker, 7); wakeForAction(broker, 8);
  const guard = setTimeout(() => aborted.resolve(), 100);
  try {
    await aborted.promise; one.resolve(); await turn();
    assert.equal(calls, 1, 'a rejected Promise.all branch cannot free the slot while its sibling runs');
    assert.equal(active, 1); assert.equal(broker.activeWakeLoads, 1);
  } finally {
    clearTimeout(guard); for (const viewer of [...broker.viewers]) broker.close(viewer);
    one.resolve(); two.resolve(); await turn();
  }
  assert.equal(active, 0); assert.equal(broker.activeWakeLoads, 0);
});

test('a queued wake stalled before admission is retained as one drain read', { timeout: 2000 }, async t => {
  const release = deferred(); const loads = [];
  const { broker, add } = harness(t, async viewer => {
    loads.push(viewer.characterId); if (viewer.characterId === 1) await release.promise; return result(viewer);
  }, { maximumConcurrentLoads: 1, loadTimeoutMs: 1000 });
  add(1, true); const stalled = add(2);
  wakeForAction(broker, 1); wakeForAction(broker, 2);
  assert.equal(broker.wakeQueue.has(2), true);
  stalled.response.write = () => false; broker.write(stalled, ': pressure\n\n');
  release.resolve(); await turn();
  assert.equal(stalled.dirty, true, 'the admitted action remains owed while waiting for drain');
  stalled.response.write = () => true; stalled.response.emit('drain'); await turn();
  assert.deepEqual(loads, [1, 2]); assert.equal(broker.wakeQueue.size, 0);
});

test('queued wake is not starved by continuously replenished ordinary work', { timeout: 2000 }, async t => {
  const pending = [], starts = [];
  const { broker, add } = harness(t, viewer => {
    starts.push(viewer.characterId); const gate = deferred(); pending.push(gate);
    return gate.promise.then(() => result(viewer));
  }, { maximumConcurrentLoads: 1, loadTimeoutMs: 1000 });
  add(1, true); add(2, true); add(3);
  wakeForAction(broker, 1); wakeForAction(broker, 2); wakeForAction(broker, 3);
  try {
    for (let i = 0; i < 6 && !starts.includes(3); i++) {
      for (const id of [1, 2]) {
        const viewer = [...broker.byCharacter.get(id)][0]; viewer.wantFull = 'connect'; viewer.fullId = null;
      }
      wakeForAction(broker, starts.at(-1)); pending.shift().resolve(); await turn();
    }
    assert.ok(starts.includes(3), `wake must get a turn despite ordinary arrivals: ${starts}`);
  } finally {
    for (const viewer of [...broker.viewers]) broker.close(viewer);
    for (const gate of pending) gate.resolve(); await turn();
  }
});

test('wake and ordinary paths share one hard total cap and queued work drains', { timeout: 2000 }, async t => {
  const release = deferred(); let active = 0, peak = 0, calls = 0;
  const { broker, add } = harness(t, async viewer => {
    calls++; active++; peak = Math.max(peak, active);
    await release.promise; active--; return result(viewer);
  }, { loadTimeoutMs: 1000 });
  for (let id = 1; id <= 20; id++) { add(id, id % 2 === 0); wakeForAction(broker, id); }
  try { assert.equal(active, 8, 'independent pools must not double the hard cap'); }
  finally { release.resolve(); await turn(); }
  assert.equal(calls, 20, 'queued explicit reads finish without timer polling');
  assert.equal(peak, 8);
  assert.equal(broker.pendingLoads.size + broker.wakeQueue.size, 0);
});
