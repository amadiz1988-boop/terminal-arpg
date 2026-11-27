// G8L-145: tab favicon, apple-touch-icon and Web manifest point at tracked
// deep-purple app icons, and the real dashboard serves them with the right type.
// Boots dashboard.mjs in isolated-test mode on a random port with an inert
// database module (module hooks), so no MariaDB, rAthena or Production state is touched.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = join(root, 'ops', 'ro-stack', 'dashboard');
const dashboardPath = join(root, 'ops', 'ro-stack', 'dashboard.mjs');
const html = readFileSync(join(webRoot, 'index.html'), 'utf8');
const tracked = new Set(execFileSync('git', ['ls-files', 'ops/ro-stack/dashboard/app-icon'], { cwd: root, encoding: 'utf8' })
  .split(/\r?\n/).filter(Boolean));
const linkHref = (rel) => {
  const tags = html.match(new RegExp(`<link rel="${rel}"[^>]*>`, 'g')) ?? [];
  assert.equal(tags.length, 1, `exactly one <link rel="${rel}">`);
  return { tag: tags[0], href: /href="([^"]+)"/.exec(tags[0])[1] };
};
const sourceOf = (href) => {
  assert.match(href, /^\/app-icon\/[a-z0-9-]+\.(?:png|json)(?:\?v=[a-z0-9]+)?$/, `${href} is an app-icon URL`);
  const relative = 'ops/ro-stack/dashboard' + href.split('?')[0];
  assert.ok(tracked.has(relative), `${relative} is tracked in Git`);
  return join(root, relative);
};
const pngSize = (bytes) => {
  assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
};

const icon = linkHref('icon'), touch = linkHref('apple-touch-icon'), manifestLink = linkHref('manifest');
assert.match(icon.tag, /type="image\/png"/);
assert.equal(pngSize(readFileSync(sourceOf(icon.href))), /sizes="([^"]+)"/.exec(icon.tag)[1]);
assert.equal(pngSize(readFileSync(sourceOf(touch.href))), '180x180');
const manifest = JSON.parse(readFileSync(sourceOf(manifestLink.href), 'utf8'));
assert.ok(manifest.icons.length >= 2);
for (const entry of manifest.icons) {
  assert.equal(entry.type, 'image/png');
  assert.equal(pngSize(readFileSync(sourceOf(entry.src))), entry.sizes, `${entry.src} matches ${entry.sizes}`);
}

const work = mkdtempSync(join(tmpdir(), 'dashboard-app-icon-'));
const fakeDb = join(work, 'fake-dashboard-db.mjs');
const hooks = join(work, 'hooks.mjs');
writeFileSync(fakeDb, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export function createDashboardDatabase() {
  return { pool: new Proxy({}, { get: () => async () => [[], []] }), close: async () => {},
    config: Object.freeze({ poolSize: 1 }), async queryText() { return ''; } };
}
`);
writeFileSync(hooks, `
import { registerHooks } from 'node:module';
const fake = ${JSON.stringify(pathToFileURL(fakeDb).href)};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
      return { url: fake, shortCircuit: true };
    return next(specifier, context);
  },
});
`);
// Inert stand-ins only where a private runtime file is missing; removed afterwards.
const createdLocal = !existsSync(join(root, '.local'));
const createdFiles = [];
for (const [parts, content] of [
  [['secrets.json'], JSON.stringify({ databasePassword: 'fake' })],
  [['openkore', 'tables', 'portals.txt'], ''],
]) {
  const path = join(root, '.local', 'ro-stack', ...parts);
  if (existsSync(path)) continue;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  createdFiles.push(path);
}
const port = await new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address();
    server.close(() => resolve(free));
  });
});
const child = spawn(process.execPath, ['--import', pathToFileURL(hooks).href, dashboardPath], {
  cwd: root,
  env: {
    ...process.env,
    RO_DASHBOARD_PORT: String(port),
    RO_DASHBOARD_HOST: '127.0.0.1',
    RO_RUNTIME_MODE: 'isolated-test',
    RO_INSTANCE_ROOT: join(work, 'instances'),
    RO_DB_NAME: 'test_dashboard_app_icon',
    RO_DB_PASSWORD: 'fake',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', (chunk) => { output += chunk; });
child.stderr.on('data', (chunk) => { output += chunk; });

try {
  for (let attempt = 0; ; attempt += 1) {
    if (/listening on/.test(output)) break;
    if (child.exitCode !== null || attempt > 300)
      throw new Error(`dashboard did not start:\n${output.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const expected = [
    [icon.href, 'image/png'],
    [touch.href, 'image/png'],
    [manifestLink.href, 'application/json; charset=utf-8'],
    ...manifest.icons.map((entry) => [entry.src, 'image/png']),
  ];
  for (const [href, type] of expected) {
    const response = await fetch(`http://127.0.0.1:${port}${href}`);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200, `${href} status`);
    assert.equal(response.headers.get('content-type'), type, `${href} content-type`);
    assert.ok(body.equals(readFileSync(sourceOf(href))), `${href} serves the tracked bytes`);
  }
  console.log(JSON.stringify({ pass: true, urls: expected.map(([href]) => href) }));
} finally {
  child.kill();
  await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once('exit', resolve)));
  for (const path of createdFiles) rmSync(path, { force: true });
  if (createdLocal) rmSync(join(root, '.local'), { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
}
