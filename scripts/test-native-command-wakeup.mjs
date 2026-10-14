import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { wakeNativeCommands } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

assert.deepEqual(await wakeNativeCommands(0), { sent: false, reason: 'WAKE_PORT_DISABLED' });
const server = createServer(socket => socket.once('data', data => {
  assert.deepEqual(data, Buffer.from([1]));
  socket.end();
}));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
assert.equal((await wakeNativeCommands(port)).sent, true);
await new Promise(resolve => server.close(resolve));
assert.equal((await wakeNativeCommands(port)).reason, 'WAKE_UNAVAILABLE');

if (process.argv[2]) {
  const tool = spawn(resolve(process.argv[2]), [String(port), 'latency'], { cwd: resolve(process.argv[3]) });
  let buffer = '';
  const waiters = [];
  const lines = [];
  tool.stdout.on('data', data => {
    buffer += data;
    while (buffer.includes('\n')) {
      const index = buffer.indexOf('\n');
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line === 'READY' || line === 'WAKE') {
        if (waiters.length) waiters.shift()(line); else lines.push(line);
      }
    }
  });
  tool.stderr.on('data', () => {});
  const nextLine = () => lines.length ? Promise.resolve(lines.shift()) : new Promise(resolve => waiters.push(resolve));
  const exited = new Promise(resolve => tool.once('exit', code => resolve(code)));
  const timeout = setTimeout(() => tool.kill(), 20000);
  assert.equal(await nextLine(), 'READY');
  const samples = [];
  for (let i = 0; i < 100; i++) {
    const observed = nextLine();
    const started = performance.now();
    assert.equal((await wakeNativeCommands(port)).sent, true);
    assert.equal(await observed, 'WAKE');
    samples.push(performance.now() - started);
  }
  assert.equal(await exited, 0);
  clearTimeout(timeout);
  const sorted = [...samples].sort((a,b) => a-b);
  const result = { layer: 'WEB_HELPER_TO_REAL_NATIVE_SOCKET_TIMER_CALLBACK', samples: 100,
    p50Ms: sorted[49], p95Ms: sorted[94], maxMs: sorted[99], sql: 'NOT_INCLUDED',
    equipUsePlayerEndToEnd: 'NOT_MEASURED', measuredAt: new Date().toISOString(), samplesMs: samples };
  await writeFile(process.argv[4], JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
console.log('PASS loopback wake byte, disabled port, connection failure');
