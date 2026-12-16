// G8L-211 PK-N1: operator CLI for the hub lines POLICY / AUTH <cid>. Every network case uses a local fake hub on an
// ephemeral port (never the stack's 39112).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, send } from './pa-hub-notify.mjs';

const cli = fileURLToPath(new URL('./pa-hub-notify.mjs', import.meta.url));

async function fakeHub() {
  const received = [];
  const server = createServer((socket) => {
    const chunks = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => received.push(Buffer.concat(chunks).toString('latin1')));
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, received, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function closedPort() {
  const hub = await fakeHub();
  await hub.close();
  return hub.port;
}

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({ status, out }));
  });
}

const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10)); };

test('arguments: POLICY and AUTH <decimal cid 1..4294967295>, optional --port first', () => {
  assert.deepEqual(parseArgs(['POLICY']), { port: 39112, line: 'POLICY' });
  assert.deepEqual(parseArgs(['AUTH', '1']), { port: 39112, line: 'AUTH 1' });
  assert.deepEqual(parseArgs(['AUTH', '4294967295']), { port: 39112, line: 'AUTH 4294967295' });
  assert.deepEqual(parseArgs(['--port', '40001', 'AUTH', '150119']), { port: 40001, line: 'AUTH 150119' });
  const bad = [[], ['AUTH'], ['AUTH', '0'], ['AUTH', '-1'], ['AUTH', '+1'], ['AUTH', '01'], ['AUTH', '4294967296'],
    ['AUTH', '1.5'], ['AUTH', '1e3'], ['AUTH', ' 1'], ['AUTH', '1', '2'], ['POLICY', 'x'], ['policy'], ['CMD', '1'], ['SUB', '1'],
    ['--port'], ['--port', '0', 'POLICY'], ['--port', '65536', 'POLICY'], ['--port', '012', 'POLICY'], ['--port', 'x', 'POLICY'],
    ['POLICY', '--port', '40001']];
  for (const args of bad) assert.throws(() => parseArgs(args), /^Error: usage:/, JSON.stringify(args));
});

test('CLI sends exactly one line and exits 0 when the hub took it', async () => {
  const hub = await fakeHub();
  try {
    for (const args of [['POLICY'], ['AUTH', '150119']]) {
      const { status, out } = await run(['--port', String(hub.port), ...args]);
      assert.equal(status, 0, out);
      assert.match(out, /PA_HUB_NOTIFY_SENT/);
    }
    await until(() => hub.received.length >= 2);
    assert.deepEqual(hub.received, ['POLICY\n', 'AUTH 150119\n']);
  } finally { await hub.close(); }
});

test('CLI exits non-zero without connecting for bad arguments, and when nothing listens', async () => {
  const port = String(await closedPort());
  for (const args of [[], ['AUTH', '0'], ['AUTH', '01'], ['AUTH', '1', '2'], ['UNKNOWN']]) {
    const { status, out } = await run(['--port', port, ...args]);
    assert.equal(status, 1, JSON.stringify(args));
    assert.match(out, /PA_HUB_NOTIFY_FAILED usage:/);
  }
  const { status, out } = await run(['--port', port, 'POLICY']);
  assert.equal(status, 1);
  assert.match(out, /PA_HUB_NOTIFY_FAILED .*ECONNREFUSED/);
  await assert.rejects(send({ port: Number(port), line: 'POLICY' }), /ECONNREFUSED/);
});
