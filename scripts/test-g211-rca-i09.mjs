import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import {waitForCommandResult} from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import {createCommandResultWakeReceiver} from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import {assertHandlerNativeWaitAllowed} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const account = {accountId: 2, characterId: 7};
const id = 'supply-policy-command';
function memoryReceiver() {
  const socket = new EventEmitter();
  socket.bind = socket.unref = socket.close = () => {};
  const source = readFileSync(new URL('../ops/ro-stack/persistent-agent/command-wakeup.mjs', import.meta.url), 'utf8')
    .replace("import { createSocket } from 'node:dgram';", '')
    .replace("import { assertHandlerNativeWaitAllowed } from './handler-native-wait-context.mjs';", '')
    .replaceAll('export function', 'function');
  const receiver = runInNewContext(`${source}; createCommandResultWakeReceiver(12345)`,
    {createSocket: () => socket, assertHandlerNativeWaitAllowed, setTimeout, clearTimeout});
  let subscriptions = 0;
  const subscribe = receiver.subscribe;
  receiver.subscribe = (...args) => {
    const subscription = subscribe(...args);
    subscriptions++;
    return {...subscription, close() {subscription.close(); subscriptions--;}};
  };
  return {receiver, subscriptions: () => subscriptions,
    fire: text => socket.emit('message', Buffer.from(text), {address: '127.0.0.1'})};
}
function wakeFixture() {
  let pending = false, resolve, closed = 0, listener = false;
  return {
    subscribed: () => listener, closed: () => closed,
    fire() { pending = true; resolve?.(); },
    subscribe() {
      listener = true;
      return {
        async wait(ms) {
          if (!pending) await new Promise(done => {
            const timer = setTimeout(done, ms);
            resolve = () => {clearTimeout(timer); resolve = null; done();};
          });
          const signaled = pending;
          pending = false;
          return signaled;
        },
        close() {closed++; listener = false; resolve?.();},
      };
    },
  };
}

test('I-09 QUEUED waits for the result hint and reads the same authorized command', async () => {
  const wake = wakeFixture();
  let reads = 0;
  const result = await waitForCommandResult({resultWake: wake, timeoutMs: 100,
    getOwnershipCommand: async (a, charId, commandId) => {
      assert.equal(wake.subscribed(), true, 'subscribe before the initial read');
      assert.equal(a, account); assert.equal(charId, 7); assert.equal(commandId, id);
      reads++;
      if (reads === 1) {setImmediate(() => wake.fire()); return {commandId: id, status: 'QUEUED'};}
      return {commandId: id, status: 'CONFIRMED', resultingRevision: 12};
    }}, account, 7, id);
  assert.equal(result.status, 'CONFIRMED');
  assert.equal(result.resultingRevision, 12);
  assert.equal(reads, 2); assert.equal(wake.closed(), 1);
});

test('I-09 a wake during the initial read is retained and ACCEPTED remains pending', async () => {
  const wake = wakeFixture(); let reads = 0;
  const result = await waitForCommandResult({resultWake: wake, timeoutMs: 100,
    getOwnershipCommand: async () => {
      reads++;
      if (reads < 3) {wake.fire(); return {status: reads === 1 ? 'QUEUED' : 'ACCEPTED'};}
      return {status: 'CONFIRMED', resultingRevision: 15};
    }}, account, 7, id);
  assert.equal(result.status, 'CONFIRMED'); assert.equal(reads, 3);
  assert.equal(wake.closed(), 1);
});

test('I-09 no hint expires as pending without polling or another command read', async () => {
  const wake = wakeFixture(); let reads = 0;
  const pending = {commandId: id, status: 'QUEUED'};
  const start = performance.now();
  assert.equal(await waitForCommandResult({resultWake: wake, timeoutMs: 20,
    getOwnershipCommand: async () => {reads++; return pending;}}, account, 7, id), pending);
  assert.ok(performance.now() - start >= 15);
  assert.equal(reads, 1); assert.equal(wake.closed(), 1);
});

test('I-09 all terminal results return unchanged and release their subscription', async () => {
  for (const status of ['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']) {
    const wake = wakeFixture(); const terminal = {status, reasonCode: 'NATIVE_REASON'};
    assert.equal(await waitForCommandResult({resultWake: wake,
      getOwnershipCommand: async () => terminal}, account, 7, id), terminal);
    assert.equal(wake.closed(), 1);
  }
});

test('I-09 DB read failures clean up the listener', async () => {
  const wake = wakeFixture();
  await assert.rejects(waitForCommandResult({resultWake: wake,
    getOwnershipCommand: async () => {throw Error('read failed');}}, account, 7, id), /read failed/);
  assert.equal(wake.closed(), 1);
});

test('I-09 existing resultWake subscription buffers hints and closes pending wait without a socket', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  const subscription = receiver.subscribe();
  const waiting = subscription.wait(100);
  subscription.close();
  await waiting;
  receiver.close();
});

test('I-09 timer expiration is distinguishable from a result hint, including early timer rounding', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  const subscription = receiver.subscribe();
  assert.equal(await subscription.wait(2), false);
  subscription.close(); receiver.close();
  let reads = 0;
  await waitForCommandResult({resultWake: {subscribe: () => ({wait: async () => false, close() {}})},
    getOwnershipCommand: async () => {reads++; return {status: 'QUEUED'};}}, account, 7, id);
  assert.equal(reads, 1);
});

test('P1 actual receiver filters V2 per waiting character and retains V1 broadcast compatibility', async () => {
  const h = memoryReceiver(), reads = new Map(), status = new Map([[7, 'QUEUED'], [8, 'ACCEPTED']]);
  const deps = {resultWake: h.receiver, timeoutMs: 500,
    getOwnershipCommand: async (a, charId, commandId) => {
      assert.equal(a, account); assert.equal(commandId, `command-${charId}`);
      reads.set(charId, (reads.get(charId) ?? 0) + 1);
      return {commandId, status: status.get(charId)};
    }};
  const a = waitForCommandResult(deps, account, 7, 'command-7');
  const b = waitForCommandResult(deps, account, 8, 'command-8');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  try {
    await flush();
    h.fire('PA_RESULT_V2 99'); await flush();
    assert.deepEqual([...reads], [[7, 1], [8, 1]], 'unrelated V2 does not reread any waiter');
    status.set(7, 'CONFIRMED');
    h.fire('PA_RESULT_V2 7'); await flush();
    assert.deepEqual([...reads], [[7, 2], [8, 1]], 'A hint cannot reread B');
    assert.equal((await a).status, 'CONFIRMED');
    assert.equal(h.subscriptions(), 1);
    h.fire('PA_RESULT_V2 7'); await flush();
    assert.equal(reads.get(7), 2, 'terminal subscription removed');
    assert.equal(reads.get(8), 1);
    h.fire('PA_RESULT_V1'); await flush();
    assert.equal(reads.get(8), 2, 'V1 still authorizes pending waiters to reread');
    status.set(8, 'REJECTED');
    h.fire('PA_RESULT_V2 8');
    assert.equal((await b).status, 'REJECTED');
    assert.equal(reads.get(8), 3);
    assert.equal(h.subscriptions(), 0);
    h.fire('PA_RESULT_V1'); await flush();
    assert.deepEqual([...reads], [[7, 2], [8, 3]]);
  } finally {h.receiver.close(); await Promise.allSettled([a, b]);}
});
