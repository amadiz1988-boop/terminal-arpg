// Offline copy of the four production false reds. Never contacts production.
// Before: admin /admin/server-ops.html is 404 without the local-admin token, and the three
// hand-written tokens (g197-v5, g108-v3, g108-v2) fail the content-hash compare.
// After: those four are not failures. A bad 16-hex token still is. The token never
// appears in the snapshot.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const currentScript = fileURLToPath(new URL('../ops/ro-stack/deploy-211/record-version.ps1', import.meta.url));
const TOKEN = 'fixture-local-admin-token';
const HAND = ['g197-v5', 'g108-v3', 'g108-v2'];

function files() {
  return new Map([
    ['/', '<script src="/app.js" defer></script><script type="module" src="/job-change-ui.mjs"></script>'],
    ['/app.js', `import { back } from "./world-tree-return.mjs?v=${HAND[0]}";\n`],
    ['/world-tree-return.mjs', 'export const back = 1;\n'],
    ['/job-change-ui.mjs', `import { session } from "./job-change-session.mjs?v=${HAND[1]}";\n`],
    ['/job-change-session.mjs', `import { contract } from "./job-change-contract.mjs?v=${HAND[2]}";\n`],
    ['/job-change-contract.mjs', 'export const contract = 1;\n'],
    ['/admin/server-ops.html', '<script type="module" src="./server-ops.js"></script>'],
    ['/admin/server-ops.js', 'export const admin = 1;\n'],
  ]);
}

// Same gate as dashboard.mjs serveFile: /admin/* without the local-admin header is 404.
function serve(table, { requireAdmin = true } = {}) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://fixture.invalid').pathname);
    const admin = path === '/admin' || path.startsWith('/admin/');
    if (requireAdmin && admin && req.headers['x-ro-local-admin-token'] !== TOKEN) {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('missing'); return;
    }
    const body = table.get(path);
    if (body === undefined) { res.writeHead(404); res.end('missing'); return; }
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(body);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function record(script, origin, { token = '' } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Origin', origin, '-ProductionRoot', mkdtempSync(join(tmpdir(), 'served-root-')), '-Label', 'fixture'];
    if (token) args.push('-AdminToken', token);
    const child = spawn('powershell.exe', args, { windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('record-version timed out')); }, 25000);
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(`exit ${code}: ${err}`)); return; }
      try { resolve({ snapshot: JSON.parse(out), raw: out }); }
      catch (error) { reject(new Error(`${error.message}\n${out}\n${err}`)); }
    });
  });
}

function failures(snapshot) {
  return Object.entries(snapshot.served).filter(([, row]) => row.status === 404 || row.status === 'ERROR' || row.version_ok === false);
}

test('the pre-fix script reports the four production false reds', { timeout: 90_000 }, async () => {
  const old = join(tmpdir(), `record-version-prefork-${process.pid}.ps1`);
  writeFileSync(old, readFileSync(new URL('./fixtures/record-version-before-served-fix.ps1', import.meta.url)));
  const table = files();
  const server = await serve(table);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const { snapshot } = await record(old, origin);
    const bad = failures(snapshot);
    assert.equal(snapshot.served_ok, false);
    assert.equal(bad.length, 4, JSON.stringify(bad));
    assert.equal(snapshot.served['/admin/server-ops.html'].status, 'ERROR');
    for (const token of HAND) {
      const row = bad.find(([url]) => url.includes(`v=${token}`));
      assert.ok(row, token);
      assert.equal(row[1].version_ok, false);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(old, { force: true });
  }
});

test('the fixed script reports none of those four, and still fails a bad 16-hex token', { timeout: 90_000 }, async () => {
  const table = files();
  table.set('/app.js', 'import { back } from "./world-tree-return.mjs?v=0000000000000000";\n');
  const server = await serve(table);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const without = await record(currentScript, origin);
    assert.equal(without.snapshot.served['/admin/server-ops.html'].status, 'ERROR');
    const { snapshot, raw } = await record(currentScript, origin, { token: TOKEN });
    assert.equal(raw.includes(TOKEN), false, 'the admin token must not be in the snapshot');
    assert.equal(snapshot.served['/admin/server-ops.html'].status, 200);
    const bad = failures(snapshot);
    assert.equal(bad.length, 1, JSON.stringify(bad));
    assert.equal(bad[0][0].includes('0000000000000000'), true);
    for (const token of HAND.slice(1)) assert.equal(bad.some(([url]) => url.includes(token)), false);
    const alias = Object.entries(snapshot.served).find(([url]) => url.includes('g108-v3'));
    assert.equal(alias[1].version_checked, false);
    assert.equal(snapshot.served_ok, false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('hand tokens alone are not a failure once the admin channel answers', { timeout: 90_000 }, async () => {
  const server = await serve(files());
  try {
    const { snapshot, raw } = await record(currentScript, `http://127.0.0.1:${server.address().port}`, { token: TOKEN });
    assert.equal(raw.includes(TOKEN), false);
    assert.equal(failures(snapshot).length, 0, JSON.stringify(failures(snapshot)));
    assert.equal(snapshot.served_ok, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
