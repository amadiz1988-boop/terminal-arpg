import {nativeTestRelay} from './g211-notify-fixtures.mjs';
import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211: /api/state SSE broker + three-label #status writer.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { StateSseBroker, StateSseRollout, stateHash } from '../ops/ro-stack/state-sse.mjs';

function managedBroker(t, options) {
  const broker = new StateSseBroker(options);
  t.after(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); });
  return broker;
}

function harness(t, { authorized = () => true, fingerprints = () => new Map() } = {}) {
  let state = { character: { charId: 7 }, running: true, derived: { runtimePhase: 'AUTO_FARM' } };
  let loads = 0;
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    changeCheckMs: 50,
    refreshMs: 60_000,
    heartbeatMs: 60_000,
    minimumLoadIntervalMs: 0,
    loadState: async () => {
      loads += 1;
      return authorized() ? { status: 200, body: state } : { status: 401, body: null };
    },
    checkChanges: async (ids) => fingerprints(ids),
  });
  const server = createServer((request, response) => {
    if (request.headers.cookie !== 'session=ok') {
      response.writeHead(401).end('{"error":"login_required"}');
      return;
    }
    broker.applySettings({delta: true}); broker.subscribe({ request, response, accountId: 1, characterId: 7, optIn: true });
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    broker, server,
    set(next) { state = next; },
    get loads() { return loads; },
  };
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}/api/state-stream`;
}

function reader(response) {
  const decoder = new TextDecoder();
  const iterator = response.body[Symbol.asyncIterator]();
  let buffer = '';
  return async function next(event) {
    for (;;) {
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      const found = frames.find((frame) => frame.includes(`event: ${event}`));
      if (found) return JSON.parse(found.split('\n').find((line) => line.startsWith('data: ')).slice(6));
      const { value, done } = await iterator.next();
      if (done) return null;
      buffer = [...frames, ''].join('\n\n') + decoder.decode(value);
    }
  };
}

test('rejects a request without the /api/state session', {timeout: 120000}, async (t) => {
  const h = harness(t);
  const url = await listen(h.server);
  const response = await fetch(url);
  assert.equal(response.status, 401);
  assert.equal(h.broker.viewers.size, 0);
  h.server.close();
});

test('pushes the first state, skips unchanged, pushes on wake when changed', {timeout: 120000}, async (t) => {
  const h = harness(t);
  const url = await listen(h.server);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(url, { headers: { cookie: 'session=ok' }, signal: controller.signal });
  assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const next = reader(response);
  assert.equal((await next('full')).f.phase, 'AUTO_FARM');
  assert.equal(h.loads, 0, 'Native initial full requires no API read');
  wakeForAction(h.broker, 7);
  await next('patch');
  const loadsBefore = h.loads;
  wakeForAction(h.broker, 7);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(h.loads > loadsBefore);
  assert.equal(h.broker.metrics.patches, 1, 'unchanged cold body is not resent');
  h.set({ character: { charId: 7 }, running: false, derived: { runtimePhase: 'IDLE' } });
  wakeForAction(h.broker, 7);
  assert.equal((await next('patch')).s.running, false);
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(h.broker.viewers.size, 0);
  assert.equal(h.broker.timer, null, 'change check stops with the last viewer');
  h.server.close();
});

test('legacy fingerprint changes never trigger a read; an explicit wake still does', {timeout: 120000}, async (t) => {
  let phase = 'AUTO_FARM';
  const h = harness(t, { fingerprints: (ids) => new Map(ids.map((id) => [id, phase])) });
  const url = await listen(h.server);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(url, { headers: { cookie: 'session=ok' }, signal: controller.signal });
  const next = reader(response);
  await next('full');
  await new Promise((resolve) => setTimeout(resolve, 120));
  const loadsBefore = h.loads;
  phase = 'SUPPLY';
  h.set({ character: { charId: 7 }, running: true, derived: { runtimePhase: 'SUPPLY' } });
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(h.loads, loadsBefore, 'fingerprint does not reload legacy viewers');
  wakeForAction(h.broker, 7);
  assert.equal((await next('patch')).s.derived.runtimePhase, 'SUPPLY');
  assert.ok(h.loads > loadsBefore);
  controller.abort();
  h.server.close();
});

test('ends the stream when the session no longer authorizes /api/state', {timeout: 120000}, async (t) => {
  let ok = true;
  const h = harness(t, { authorized: () => ok });
  const url = await listen(h.server);
  const response = await fetch(url, { headers: { cookie: 'session=ok' } });
  const next = reader(response);
  await next('full');
  ok = false;
  wakeForAction(h.broker, 7);
  assert.equal(await next('patch'), null);
  assert.equal(h.broker.viewers.size, 0);
  h.server.close();
});

test('Q7: a new account observer replaces the old stream even for another cid', {timeout: 120000}, (t) => {
  const broker = managedBroker(t, { relay: nativeTestRelay(), loadState: async () => ({ status: 200, body: {} }) });
  broker.applySettings({delta: true});
  const old = fakeResponse(), response = fakeResponse();
  try {
    assert.equal(broker.subscribe({ response: old, accountId: 1, characterId: 7, optIn: true, token: 'old-device' }), true);
    assert.equal(broker.subscribe({ response, accountId: 1, characterId: 8, optIn: true, token: 'new-device' }), true);
    assert.equal(old.writableEnded, true);
    assert.equal(old.writes.filter(chunk => chunk.includes('event: taken')).length, 1);
    assert.equal(broker.viewers.size, 1);
    assert.equal([...broker.viewers][0].response, response);
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeResponse = (writes = []) => ({ writes, writeHead() {}, write: (chunk) => writes.push(String(chunk)), end() { this.writableEnded = true; }, once() {} });
const sub = (broker, characterId = 7, accountId = 1) => {
  const response = fakeResponse();
  broker.applySettings({delta: true}); broker.subscribe({ response, accountId, characterId, optIn: true });
  return response;
};

test('M1: wake bursts are coalesced to one load per viewer per interval (trailing)', {timeout: 120000}, async (t) => {
  let loads = 0;
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 200, refreshMs: 60_000, heartbeatMs: 60_000,
    loadState: async () => ({ status: 200, body: { character: { charId: 7 }, n: ++loads } }),
  });
  sub(broker);
  await sleep(20);
  assert.equal(loads, 0, 'connect never reads');
  for (let i = 0; i < 20; i += 1) wakeForAction(broker, 7);
  await sleep(50);
  assert.equal(loads, 1, 'Native action read starts immediately once');
  await sleep(300);
  assert.equal(loads, 2, 'one trailing Native action read for the remaining burst');
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});

test('M1: concurrent explicit result loads are capped globally', {timeout: 120000}, async (t) => {
  let active = 0, peak = 0, done = 0;
  const allDone = Promise.withResolvers(); // 10/23 D31: wait for completion, not wall clock (PR321 gate 9 !== 10 under CPU load)
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, maximumConcurrentWakeLoads: 3, refreshMs: 60_000, heartbeatMs: 60_000,
    loadState: async (viewer) => {
      active += 1; peak = Math.max(peak, active);
      await sleep(40);
      active -= 1; done += 1;
      if (done === 10) allDone.resolve();
      return { status: 200, body: { character: { charId: viewer.characterId } } };
    },
  });
  for (let i = 0; i < 10; i += 1) { sub(broker, i + 1, i); wakeForAction(broker, i + 1); }
  await allDone.promise;
  assert.ok(peak <= 3, `peak ${peak}`);
  assert.equal(done, 10, 'deferred viewers still get loaded');
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});

// r14d: there is no timed reread any more, so these legacy-viewer failure tests drive each load with a changing DB fingerprint.
const changing = () => { let n = 0; return async (ids) => new Map(ids.map((id) => [id, 'fp' + (n += 1)])); };

test('M2: a healthy Native mirror keeps heartbeats without a periodic read', {timeout: 120000}, async (t) => {
  let fail = false;
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, refreshMs: 40, heartbeatMs: 30, changeCheckMs: 10, maximumFailures: 1000, checkChanges: changing(),
    loadState: async () => { if (fail) throw new Error('db'); return { status: 200, body: { character: { charId: 7 } } }; },
  });
  const response = sub(broker);
  await sleep(80);
  assert.ok(response.writes.some((w) => w.includes('event: heartbeat')), 'healthy: heartbeats');
  fail = true;
  wakeForAction(broker, 7);
  await sleep(200);
  const count = response.writes.filter((w) => w.includes('event: heartbeat')).length;
  await sleep(150);
  assert.ok(response.writes.filter((w) => w.includes('event: heartbeat')).length > count, 'Native transport stays healthy');
  broker.close([...broker.viewers][0]);
});

test('G8L-211 維護 switch: heartbeats carry eyeMaint only while state-sse-rollout.json odinEyeMaintenance is true', {timeout: 120000}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sse-maint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'state-sse-rollout.json');
  // G8L-211 PK-W5: the file is read once; a change is taken by reload() (POST /api/internal/config-reload), never by time
  const rollout = new StateSseRollout({ configPath });
  assert.notEqual((await rollout.settings()).odinEyeMaintenance, true, 'no file: off');
  writeFileSync(configPath, JSON.stringify({ odinEyeMaintenance: true }));
  assert.notEqual((await rollout.settings()).odinEyeMaintenance, true, 'not re-read without a reload');
  assert.equal((await rollout.reload()).odinEyeMaintenance, true);
  assert.equal((await rollout.settings()).odinEyeMaintenance, true, 'the reload is kept');
  writeFileSync(configPath, JSON.stringify({ odinEyeMaintenance: 'yes' }));
  assert.notEqual((await rollout.reload()).odinEyeMaintenance, true, 'only the boolean true turns it on');
  writeFileSync(configPath, '{broken');
  assert.notEqual((await rollout.reload()).odinEyeMaintenance, true, 'a broken file never turns maintenance on (the stream is off)');
  const beats = (response) => response.writes.filter((w) => w.includes('event: heartbeat'));
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, refreshMs: 40, heartbeatMs: 30, changeCheckMs: 10, maximumFailures: 1000, checkChanges: changing(),
    loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }),
  });
  const response = sub(broker);
  await sleep(100);
  assert.ok(beats(response).length > 0 && beats(response).every((w) => !w.includes('eyeMaint')), 'off: the frame is unchanged');
  broker.applySettings({ enabled: true, delta: true, odinEyeMaintenance: true });
  const from = response.writes.length;
  await sleep(100);
  const on = response.writes.slice(from).filter((w) => w.includes('event: heartbeat'));
  assert.ok(on.length > 0 && on.every((w) => w.includes('"eyeMaint":1')), 'on: every heartbeat says so');
  broker.applySettings({ enabled: true, delta: true });
  const back = response.writes.length;
  await sleep(100);
  const off = response.writes.slice(back).filter((w) => w.includes('event: heartbeat'));
  assert.ok(off.length > 0 && off.every((w) => !w.includes('eyeMaint')), 'switch off: gone again');
  broker.close([...broker.viewers][0]);
});

test('M2: an abortable hung load times out, clears computing, and 3 failures close the viewer', {timeout: 120000}, async (t) => {
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, loadTimeoutMs: 30, refreshMs: 20, heartbeatMs: 60_000, changeCheckMs: 10, checkChanges: changing(),
    loadState: (_viewer, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const response = sub(broker);
  const viewer = [...broker.viewers][0];
  wakeForAction(broker, 7);
  await sleep(45);
  assert.ok(broker.metrics.timeouts >= 1, 'timeout fires and frees the load slot for the next attempt');
  for (let i = 0; i < 3; i++) { wakeForAction(broker, 7); await sleep(50); }
  assert.equal(viewer.closed, true);
  assert.equal(broker.viewers.size, 0);
  assert.equal(response.writableEnded, true);
  assert.equal(broker.activeLoads, 0);
});

test('M2: consecutive thrown errors close the viewer; a success resets the count', {timeout: 120000}, async (t) => {
  let calls = 0;
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, refreshMs: 15, heartbeatMs: 60_000, changeCheckMs: 5, checkChanges: changing(),
    loadState: async () => {
      calls += 1;
      if (calls === 3) return { status: 200, body: { character: { charId: 7 } } };
      throw new Error('db');
    },
  });
  sub(broker);
  const viewer = [...broker.viewers][0];
  wakeForAction(broker, 7);
  for (let i = 0; i < 2; i++) { await sleep(20); wakeForAction(broker, 7); }
  await sleep(20);
  assert.equal(viewer.closed, false, 'two failures then a success keep it open');
  for (let i = 0; i < 3; i++) { wakeForAction(broker, 7); await sleep(20); }
  assert.equal(viewer.closed, true);
});

test('M3: closes the stream when the replay answers for another character', {timeout: 120000}, async (t) => {
  let charId = 7;
  const broker = managedBroker(t, { relay: nativeTestRelay(),
    minimumLoadIntervalMs: 0, refreshMs: 60_000, heartbeatMs: 60_000,
    loadState: async () => ({ status: 200, body: { character: { charId }, n: Math.random() } }),
  });
  const response = sub(broker);
  await sleep(20);
  assert.equal(response.writes.filter((w) => w.includes('event: full')).length, 1);
  charId = 8;
  wakeForAction(broker, 7);
  await sleep(20);
  assert.equal(broker.viewers.size, 0);
  assert.equal(response.writableEnded, true);
  assert.equal(broker.metrics.mismatches, 1);
  assert.equal(response.writes.filter((w) => w.includes('event: full')).length, 1, 'no frame for the other character');
});

test('state hash ignores timestamps only', () => {
  assert.equal(stateHash({ a: 1, updatedAt: 1 }), stateHash({ a: 1, updatedAt: 2 }));
  assert.notEqual(stateHash({ a: 1 }), stateHash({ a: 2 }));
});

test('#status is written only through setAfkStatus with the three AFK labels', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const writers = source.match(/\$\('#status'\)[^;\n]*/g);
  assert.deepEqual(writers, ["$('#status')"], 'only setAfkStatus touches #status');
  const start = source.indexOf('const afkStatusLabels');
  const block = source.slice(source.indexOf('const afkStatusSupplyPhases'), source.indexOf('function setSupplyCycle'));
  assert.ok(start > 0);
  const $ = () => element;
  const element = { textContent: '待機中' };
  const document = { title: '待機中' };
  const { afkStatusLabel, setAfkStatus } = new Function('$', 'document', `${block}; return { afkStatusLabel, setAfkStatus };`)($, document);
  const phases = ['AUTO_FARM', 'IDLE', 'SUPPLY', 'RETURN_TO_FARM', 'DEAD', 'NAVIGATING', undefined];
  const supply = [null, 'IDLE', 'BUYING', undefined];
  for (const running of [true, false, undefined])
    for (const runtimePhase of phases)
      for (const supplyPhase of supply)
        for (const activeTask of [true, false])
          assert.ok(['掛機中', '補給中', '待機中'].includes(afkStatusLabel({ running, derived: { runtimePhase, supplyPhase } }, activeTask)));
  setAfkStatus('掛機中');
  assert.equal(element.textContent, '掛機中');
  assert.equal(document.title, '掛機中');
  for (const bad of ['處理中', '控制層斷線', '同步角色狀態', '自動戰鬥中', '已停止', undefined]) setAfkStatus(bad);
  assert.equal(element.textContent, '掛機中');
  assert.equal(document.title, '掛機中');
  assert.equal(afkStatusLabel(null), '待機中');
});

// G8L-211 P0 W-P0a X06 (T-X06-1): an accepted stream turns on TCP keepalive (15 s) and no-delay on its socket; a refused one does not.
test('an accepted stream sets keepalive 15 s and no-delay on its socket', {timeout: 120000}, (t) => {
  const broker = managedBroker(t, { relay: nativeTestRelay(), heartbeatMs: 60_000, changeCheckMs: 60_000, loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }) });
  broker.applySettings({ delta: true });
  const socket = { keepAlive: [], noDelay: [], setKeepAlive(...args) { this.keepAlive.push(args); }, setNoDelay(...args) { this.noDelay.push(args); } };
  const response = { socket, writeHead() {}, write() { return true; }, end() { this.writableEnded = true; }, once() {} };
  try {
    assert.equal(broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-keepalive' }), true);
    assert.deepEqual(socket.keepAlive, [[true, 15_000]]);
    assert.deepEqual(socket.noDelay, [[true]]);
    const refused = { socket: { ...socket, keepAlive: [], noDelay: [] }, writeHead() {}, write() { return true; }, end() {}, once() {} };
    assert.equal(broker.subscribe({ response: refused, accountId: 1, characterId: 7, optIn: false }), false);
    assert.deepEqual(refused.socket.keepAlive, []);
  } finally { for (const v of [...broker.viewers]) broker.close(v); }
});
