// Post-deploy served check: the bytes the origin actually returns, for both pages.
// Player / and admin /admin/server-ops.html (plus the ES modules that page loads)
// share one walk. A ?v= token must equal sha256(served bytes).slice(0,16).
// HTTP 404 count must be 0. This fixture never contacts production.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { powerShellExecutable } from './lib/powershell-executable.mjs';

const script = fileURLToPath(new URL('../ops/ro-stack/deploy-211/record-version.ps1', import.meta.url));
const tokenOf = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

function serve(files) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://fixture.invalid').pathname);
    const body = files.get(path);
    if (body === undefined) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('missing'); return; }
    res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' });
    res.end(body);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function record(origin, root) {
  return new Promise((resolve, reject) => {
    const child = spawn(powerShellExecutable(), [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Origin', origin, '-ProductionRoot', root, '-Label', 'fixture',
    ], { windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('record-version timed out')); }, 20000);
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(`record-version exit ${code}: ${err}`)); return; }
      try { resolve(JSON.parse(out)); } catch (error) { reject(new Error(`${error.message}\n${out}\n${err}`)); }
    });
  });
}

function rowFor(served, path) {
  return Object.entries(served).find(([url]) => url.split(/[?#]/)[0] === path);
}

function assertChannels(snapshot, files) {
  const served = snapshot.served;
  assert.ok(served['/admin/server-ops.html'], 'admin page was not requested');
  const notFound = Object.values(served).filter(row => row.status === 404 || row.status === 'ERROR').length;
  assert.equal(notFound, 0, JSON.stringify(served));
  assert.equal(snapshot.served_ok, true, JSON.stringify(served));
  for (const [path, body] of files) {
    if (!/\.(?:m?js|css)$/.test(path)) continue;
    const row = rowFor(served, path);
    assert.ok(row, `served check missed ${path}`);
    const version = new URL(row[0], 'http://fixture.invalid').searchParams.get('v');
    if (version !== null) assert.equal(row[1].version_ok, true, `${path} ?v=${version}`);
  }
}

test('player and admin served channels reject a stale module token and a 404', async () => {
  const css = 'body{color:black}\n';
  const playerJs = 'export const player = 1;\n';
  const adminJs = 'export const admin = 1;\n';
  const leaf = 'export const leaf = 1;\n';
  const files = new Map([
    ['/', `<script src="/player.js?v=${tokenOf(playerJs)}" defer></script>`],
    ['/player.js', playerJs],
    ['/admin/server-ops.html', `<link rel="stylesheet" href="./server-ops.css?v=${tokenOf(css)}"><script type="module" src="./server-ops.js?v=0000000000000000"></script>`],
    ['/admin/server-ops.css', css],
    ['/admin/server-ops.js', `import {\n  leafMark,\n} from "./leaf.mjs?v=${tokenOf(leaf)}";\nimport { read } from "../http-read.mjs";\n${adminJs}`],
    ['/admin/leaf.mjs', leaf],
    ['/http-read.mjs', 'export const read = 1;\n'],
  ]);
  const root = mkdtempSync(join(tmpdir(), 'served-channels-'));
  mkdirSync(join(root, 'ops/ro-stack/dashboard/admin'), { recursive: true });
  const server = await serve(files);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const stale = await record(origin, root);
    assert.equal(stale.served['/admin/server-ops.html']?.status, 200);
    assert.throws(() => assertChannels(stale, files), /0000000000000000/);
    files.set('/admin/server-ops.html', `<link rel="stylesheet" href="./server-ops.css?v=${tokenOf(css)}"><script type="module" src="./server-ops.js?v=${tokenOf(files.get('/admin/server-ops.js'))}"></script>`);
    files.delete('/admin/leaf.mjs');
    const missing = await record(origin, root);
    const missingFiles = new Map([...files, ['/admin/leaf.mjs', leaf]]);
    assert.equal(missing.served['/admin/server-ops.html']?.status, 200);
    assert.throws(() => assertChannels(missing, missingFiles), /404|missed \/admin\/leaf\.mjs/);
    files.set('/admin/leaf.mjs', leaf);
    const parent = files.get('/admin/server-ops.js').replace('../http-read.mjs', `../http-read.mjs?v=${tokenOf(files.get('/http-read.mjs'))}`);
    files.set('/admin/server-ops.js', parent);
    files.set('/admin/server-ops.html', `<link rel="stylesheet" href="./server-ops.css?v=${tokenOf(css)}"><script type="module" src="./server-ops.js?v=${tokenOf(parent)}"></script>`);
    assertChannels(await record(origin, root), files);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

test('a wrong player token still fails the same walk', async () => {
  const playerJs = 'export const player = 2;\n';
  const files = new Map([
    ['/', `<script src="/player.js?v=1111111111111111" defer></script>`],
    ['/player.js', playerJs],
    ['/admin/server-ops.html', '<script type="module" src="./server-ops.js"></script>'],
    ['/admin/server-ops.js', 'export const admin = 2;\n'],
  ]);
  const root = mkdtempSync(join(tmpdir(), 'served-channels-player-'));
  writeFileSync(join(root, 'placeholder'), '');
  const server = await serve(files);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const snapshot = await record(origin, root);
    assert.equal(snapshot.served['/admin/server-ops.html']?.status, 200);
    assert.throws(() => assertChannels(snapshot, files), /1111111111111111/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

