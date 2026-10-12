import assert from 'node:assert/strict';
import test from 'node:test';
import { createSerializedAccountGate } from '../ops/ro-stack/account-admission.mjs';

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function originalGlobalAdmit() {
  let pending = 0;
  return () => {
    if (pending >= 12) return 'busy';
    pending += 1;
    return 'admitted';
  };
}

test('the previous global counter lets one source fill all 12 slots', () => {
  const admit = originalGlobalAdmit();
  const admitted = [];
  for (let i = 0; i < 12; i += 1) admitted.push(admit());
  assert.deepEqual(admitted, Array(12).fill('admitted'));
  assert.equal(admit(), 'busy');
  assert.equal(12 < 40, true);
});

test('an overlapping source is rejected while another source waits and then succeeds', async () => {
  const gate = createSerializedAccountGate();
  const events = [];
  let release;
  const first = gate.run('source-a', () => new Promise((resolve) => {
    events.push('a');
    release = () => resolve('A');
  }));
  await flush();
  const overlap = await gate.run('source-a', async () => 'overlap');
  assert.equal(overlap.busy, true);
  assert.equal(gate.pending(), 1);
  assert.equal(gate.has('source-a'), true);
  const second = gate.run('source-b', () => {
    events.push('b');
    return 'B';
  });
  await flush();
  assert.deepEqual(events, ['a']);
  assert.equal(gate.pending(), 2);
  release();
  assert.deepEqual(await first, { busy: false, result: 'A' });
  assert.deepEqual(await second, { busy: false, result: 'B' });
  assert.deepEqual(events, ['a', 'b']);
  assert.equal(gate.pending(), 0);
  assert.equal(gate.has('source-a'), false);
  assert.equal(gate.has('source-b'), false);
});

test('the thirteenth independent source is busy and a rejection adds nothing', async () => {
  const gate = createSerializedAccountGate();
  const runs = [];
  for (let i = 0; i < 12; i += 1) {
    let release;
    const body = new Promise((resolve) => {
      release = resolve;
    });
    runs.push({ release, result: gate.run('source-' + i, () => body) });
  }
  await flush();
  assert.equal(gate.pending(), 12);
  const extra = await gate.run('source-extra', async () => 'no');
  assert.equal(extra.busy, true);
  assert.equal(gate.pending(), 12);
  assert.equal(gate.has('source-extra'), false);
  runs.forEach((run) => run.release('ok'));
  const results = await Promise.all(runs.map((run) => run.result));
  assert.equal(results.every((result) => result.busy === false), true);
  assert.equal(gate.pending(), 0);
});

test('a thrown task clears the source and the pending count', async () => {
  const gate = createSerializedAccountGate();
  await assert.rejects(
    () => gate.run('source-a', async () => {
      throw new Error('帳號或密碼錯誤');
    }),
    (error) => error.message === '帳號或密碼錯誤',
  );
  assert.equal(gate.pending(), 0);
  assert.equal(gate.has('source-a'), false);
  const retry = await gate.run('source-a', async () => 'ok');
  assert.deepEqual(retry, { busy: false, result: 'ok' });
});

test('admitted work for one account stays in queue order across sources', async () => {
  const gate = createSerializedAccountGate();
  const order = [];
  let release;
  const first = gate.run('203.0.113.1', () => new Promise((resolve) => {
    order.push('start:same-account');
    release = () => {
      order.push('end:same-account');
      resolve('first');
    };
  }));
  await flush();
  const second = gate.run('203.0.113.2', () => {
    order.push('start:same-account');
    return 'second';
  });
  await flush();
  assert.deepEqual(order, ['start:same-account']);
  release();
  await first;
  await second;
  assert.deepEqual(order, ['start:same-account', 'end:same-account', 'start:same-account']);
});
