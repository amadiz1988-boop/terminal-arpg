// G8L-211: /api/state SSE broker + three-label #status writer.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { StateSseBroker, stateHash } from '../ops/ro-stack/state-sse.mjs';

function harness({ authorized = () => true, fingerprints = () => new Map() } = {}) {
  let state = { running: true, derived: { runtimePhase: 'AUTO_FARM' } };
  let loads = 0;
  const broker = new StateSseBroker({
    changeCheckMs: 50,
    refreshMs: 60_000,
    heartbeatMs: 60_000,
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
    broker.subscribe({ request, response, accountId: 1, characterId: 7 });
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

test('rejects a request without the /api/state session', async () => {
  const h = harness();
  const url = await listen(h.server);
  const response = await fetch(url);
  assert.equal(response.status, 401);
  assert.equal(h.broker.viewers.size, 0);
  h.server.close();
});

test('pushes the first state, skips unchanged, pushes on wake when changed', async () => {
  const h = harness();
  const url = await listen(h.server);
  const controller = new AbortController();
  const response = await fetch(url, { headers: { cookie: 'session=ok' }, signal: controller.signal });
  assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const next = reader(response);
  assert.equal((await next('state')).running, true);
  const loadsBefore = h.loads;
  h.broker.wake();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(h.loads > loadsBefore);
  assert.equal(h.broker.metrics.frames, 1, 'unchanged state is not re-sent');
  h.set({ running: false, derived: { runtimePhase: 'IDLE' } });
  h.broker.wake();
  assert.equal((await next('state')).running, false);
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(h.broker.viewers.size, 0);
  assert.equal(h.broker.timer, null, 'change check stops with the last viewer');
  h.server.close();
});

test('shared change check marks the character dirty when its fingerprint moves', async () => {
  let phase = 'AUTO_FARM';
  const h = harness({ fingerprints: (ids) => new Map(ids.map((id) => [id, phase])) });
  const url = await listen(h.server);
  const controller = new AbortController();
  const response = await fetch(url, { headers: { cookie: 'session=ok' }, signal: controller.signal });
  const next = reader(response);
  await next('state');
  await new Promise((resolve) => setTimeout(resolve, 120));
  const loadsBefore = h.loads;
  phase = 'SUPPLY';
  h.set({ running: true, derived: { runtimePhase: 'SUPPLY' } });
  assert.equal((await next('state')).derived.runtimePhase, 'SUPPLY');
  assert.ok(h.loads > loadsBefore);
  controller.abort();
  h.server.close();
});

test('ends the stream when the session no longer authorizes /api/state', async () => {
  let ok = true;
  const h = harness({ authorized: () => ok });
  const url = await listen(h.server);
  const response = await fetch(url, { headers: { cookie: 'session=ok' } });
  const next = reader(response);
  await next('state');
  ok = false;
  h.broker.wake();
  assert.equal(await next('state'), null);
  assert.equal(h.broker.viewers.size, 0);
  h.server.close();
});

test('per-account cap rejects extra streams', async () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }), maximumViewersPerAccount: 0 });
  let status = 0;
  const response = { writeHead: (code) => { status = code; }, end() {} };
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: 7 }), false);
  assert.equal(status, 429);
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
  const { afkStatusLabel, setAfkStatus } = new Function('$', `${block}; return { afkStatusLabel, setAfkStatus };`)($);
  const phases = ['AUTO_FARM', 'IDLE', 'SUPPLY', 'RETURN_TO_FARM', 'DEAD', 'NAVIGATING', undefined];
  const supply = [null, 'IDLE', 'BUYING', undefined];
  for (const running of [true, false, undefined])
    for (const runtimePhase of phases)
      for (const supplyPhase of supply)
        for (const activeTask of [true, false])
          assert.ok(['掛機中', '補給中', '待機中'].includes(afkStatusLabel({ running, derived: { runtimePhase, supplyPhase } }, activeTask)));
  setAfkStatus('掛機中');
  assert.equal(element.textContent, '掛機中');
  for (const bad of ['處理中', '控制層斷線', '同步角色狀態', '自動戰鬥中', '已停止', undefined]) setAfkStatus(bad);
  assert.equal(element.textContent, '掛機中');
  assert.equal(afkStatusLabel(null), '待機中');
});
