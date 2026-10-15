// Uses actual rAthena socket/timer code and the actual Dashboard producer.
// The INSERT transport, DB rows, Native CAS and stat execution are simulated.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fixture } from './test-pa-command-wakeup.mjs';
import { createCommandWakeNotifier } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';

const executable = process.argv[2] && resolve(process.argv[2]), output = process.argv[3];
const configuredPoll = process.argv[4] ?? '500', wakeDisabled = process.argv[5] === 'disabled';
assert.ok(executable, 'Usage: node measure-pa-command-wakeup.mjs <harness.exe> [result.json] [pollMs] [disabled]');
assert.ok(existsSync(executable), 'Harness executable must exist: ' + executable);
const receiver = createSocket('udp4'), sender = createSocket('udp4');
await new Promise(resolve => receiver.bind(0, '127.0.0.1', resolve));
const freePort = async () => {
  const socket = createSocket('udp4');
  await new Promise(resolve => socket.bind(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
};
const messages = [], waiters = [];
receiver.on('message', data => {
  const text = data.toString(), i = waiters.findIndex(w => w.prefix === text || text.startsWith(w.prefix + ' '));
  if (i < 0) messages.push(text);
  else { const [waiter] = waiters.splice(i, 1); clearTimeout(waiter.timer); waiter.resolve(text); }
});
function receive(prefix) {
  const i = messages.findIndex(text => text === prefix || text.startsWith(prefix + ' '));
  if (i >= 0) return Promise.resolve(messages.splice(i, 1)[0]);
  return new Promise((resolve, reject) => {
    const waiter = { prefix, resolve, timer: setTimeout(() => {
      waiters.splice(waiters.indexOf(waiter), 1); reject(Error('timeout: ' + prefix));
    }, Math.max(2000, Number(configuredPoll) + 1000)) };
    waiters.push(waiter);
  });
}
const send = (text, port) => new Promise((resolve, reject) => sender.send(text, port, '127.0.0.1', error => error ? reject(error) : resolve()));
const summary = values => {
  const sorted = [...values].sort((a, b) => a - b), p = q => sorted[Math.ceil(q * sorted.length) - 1];
  return { count: values.length, p50: p(0.5), p95: p(0.95), max: sorted.at(-1), samples: values };
};
const wakePort = await freePort(), insertPort = await freePort();
assert.notEqual(wakePort, insertPort);
const ready = receive('READY');
const child = spawn(executable, [String(wakeDisabled ? 0 : wakePort), String(insertPort), String(receiver.address().port), configuredPoll], {
  cwd: new URL('../../', import.meta.url), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
});
let nativeOutput = '';
child.stdout.on('data', bytes => { nativeOutput += bytes; });
child.stderr.on('data', bytes => { nativeOutput += bytes; });
const exited = once(child, 'exit');
const notify = createCommandWakeNotifier(wakePort);
let revision = 0, sequence = 0;
const result = { evidence: 'actual UDP + rAthena socket/timer; simulated DB/command/stat execution',
  latencyDefinition: 'notification send to command ACK received; includes return UDP trip; steady-clock milliseconds',
  fallbackLatencyDefinition: 'simulated INSERT send to command ACK received, immediately after resetting the poll deadline',
  pollMs: Number(configuredPoll), effectivePollMs: Math.max(1000, Math.min(10000, Number(configuredPoll) || 250)),
  timerMinimumMs: 20, wakePort, insertPort, wakeDisabled, result: 'RUNNING', layer: 'NATIVE_RECEIVE' };
try {
  await ready;
  const stats = async () => {
    await send('STATS', insertPort);
    return (await receive('STATS')).split(' ').slice(1).map(Number);
  };
  const before = await stats();
  await new Promise(resolve => setTimeout(resolve, 5000));
  const after = await stats(), idleMs = after[3] - before[3];
  result.idle = { elapsedMs: idleMs, polls: after[0] - before[0], dispatcherLoops: after[1] - before[1],
    cpuMs: (after[2] - before[2]) / 1000, oneCoreCpuPercent: (after[2] - before[2]) / (idleMs * 10) };
  assert.ok(result.idle.polls <= Math.ceil(idleMs / result.effectivePollMs) + 1, 'no busy polling');
  if (!wakeDisabled) {
  const wake = [];
  for (let i = 0; i < 300; i++) {
    const id = ++sequence;
    await send(`INSERT ${id} ${revision}`, insertPort);
    await receive(`INSERTED ${id}`);
    const start = performance.now();
    notify();
    const ack = (await receive(`ACK ${id}`)).split(' ');
    assert.equal(ack[3], 'CONFIRMED'); revision = Number(ack[2]);
    wake.push(performance.now() - start);
  }
  result.wake = summary(wake);
  assert.ok(result.wake.max < 50, `wake max=${result.wake.max}`);

  // Concurrent requests go through the real dashboard INSERT and stat lock.
  const commandIds = new Map();
  const f = fixture({ notify, native: {
    insert: async row => {
      const id = ++sequence; commandIds.set(row.commandId, id);
      await send(`INSERT ${id} ${row.expectedRevision}`, insertPort);
      await receive(`INSERTED ${id}`);
    },
    wait: async row => {
      if (row.status === 'CONFIRMED') return row;
      const ack = (await receive(`ACK ${commandIds.get(row.commandId)}`)).split(' ');
      assert.equal(ack[3], 'CONFIRMED'); revision = Number(ack[2]);
      return { status: 'CONFIRMED', resultingRevision: revision };
    },
  } });
  f.db.revision = revision;
  const burstStart = performance.now();
  const burst = await Promise.all(Array.from({ length: 100 }, () => f.queue({ accountId: 1, characterId: 7 }, 'str')));
  result.statBurst = { count: burst.length, confirmed: burst.filter(r => r.command.status === 'CONFIRMED').length,
    staleRevision: f.db.stale, elapsedMs: performance.now() - burstStart };
  assert.equal(result.statBurst.confirmed, 100);
  }

  for (const mode of wakeDisabled ? ['disabled'] : ['lost', 'closed']) {
    const values = [];
    for (let i = 0; i < 40; i++) {
      await send(mode === 'closed' ? 'CLOSE' : 'RESET', insertPort);
      await receive('RESET');
      const id = ++sequence, start = performance.now();
      await send(`INSERT ${id} ${revision}`, insertPort);
      await receive(`INSERTED ${id}`);
      if (mode === 'closed') notify();
      const ack = (await receive(`ACK ${id}`)).split(' ');
      assert.equal(ack[3], 'CONFIRMED'); revision = Number(ack[2]);
      const elapsed = performance.now() - start;
      values.push(elapsed);
      result[mode] = summary(values);
      assert.ok(elapsed > 500 && elapsed >= result.effectivePollMs - 100 &&
        elapsed <= result.effectivePollMs + 1000, `poll fallback=${elapsed}`);
    }
    result[mode] = summary(values);
  }
  result.result = 'PASS';
} catch (error) {
  result.result = 'FAIL';
  result.error = error.message;
  throw error;
} finally {
  // Stop only this harness through its own control endpoint. No process kill.
  try {
    await send('STOP', insertPort);
    const [code] = await exited;
    if (code !== 0) { result.result = 'FAIL'; result.error = `harness exit=${code}`; }
    assert.equal(code, 0, nativeOutput);
  } finally {
    receiver.close(); sender.close();
    if (output) writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
  }
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(result).map(([key, value]) =>
  [key, value?.samples ? { ...value, samples: undefined } : value])), null, 2));
