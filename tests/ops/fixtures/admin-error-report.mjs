import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const mode = process.argv[2];
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dashboardDir = join(root, 'ops', 'ro-stack', 'dashboard');
const html = readFileSync(join(dashboardDir, 'admin', 'server-ops.html'), 'utf8');

function classicScripts(source) {
  const rows = [];
  const pattern = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g;
  for (const match of source.matchAll(pattern)) {
    const tag = match[0];
    if (/\stype=(['"])module\1/.test(tag) || /\ssrc=(['"])[^'"]*\.mjs\1/.test(tag)) continue;
    const src = tag.match(/\ssrc=(['"])([^'"]+)\1/)?.[2] ?? null;
    rows.push(src ? { src } : { code: match[1] });
  }
  assert.ok(rows.length >= 3, 'server-ops.html must load the reporter before the page module');
  return rows;
}

if (mode === 'page') {
  const configSrc = './server-ops-telemetry-config.js';
  const scripts = classicScripts(html);
  const tracking = scripts.find((row) => row.src === '/command-tracking.js');
  const config = scripts.find((row) => row.src === './server-ops-telemetry-config.js');
  const reporter = scripts.find((row) => row.src === '/player-web-observability.js');
  assert.ok(tracking && config && reporter, 'the page must load tracking, its own config, then the reporter');
  assert.ok(html.indexOf(tracking.src) < html.indexOf(configSrc) && html.indexOf(configSrc) < html.indexOf(reporter.src),
    'reporter scripts must stay in the page order');
  assert.ok(!scripts.some((row) => row.code?.includes('__webExperienceTelemetryConfig')),
    'the telemetry config is an external script, not an inline block');

  const posted = [];
  const listeners = new Map();
  const addEventListener = (name, callback) => {
    const rows = listeners.get(name) ?? [];
    rows.push(callback);
    listeners.set(name, rows);
  };
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval() {}, requestAnimationFrame() {}, addEventListener,
    AbortController, URL, encodeURIComponent, JSON, Promise, Date, Math, Number, String, Object, Error,
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => 'admin-smoke-session', setItem() {} },
    location: { pathname: '/admin/server-ops.html', hash: '#overview' },
    document: { visibilityState: 'visible' },
    crypto: globalThis.crypto,
    fetch: async (url, options) => {
      posted.push({ url: String(url), body: JSON.parse(options.body) });
      return { ok: true, status: 202, json: async () => ({ ok: true }) };
    },
  });
  vm.runInContext('this.window = globalThis; this.globalThis = globalThis;', context);
  const moduleCache = new Map();
  // The reporter's dynamic import is the real http-read.mjs. Node needs this callback to
  // honour it; the source is not rewritten.
  function loadModule(specifier, parentURL) {
    const target = specifier.startsWith('/')
      ? new URL(specifier.slice(1).replace(/\?.*$/, ''), `${pathToFileURL(dashboardDir)}/`)
      : new URL(specifier.replace(/\?.*$/, ''), parentURL);
    if (moduleCache.has(target.href)) return moduleCache.get(target.href);
    const sourceModule = new vm.SourceTextModule(readFileSync(target, 'utf8'), {
      context, identifier: target.href,
      initializeImportMeta(meta) { meta.url = target.href; },
      importModuleDynamically: (next, referrer) => loadModule(next, referrer.identifier),
    });
    moduleCache.set(target.href, sourceModule);
    return sourceModule.link((dependency) => loadModule(dependency, target)).then(() => sourceModule.evaluate()).then(() => sourceModule.namespace);
  }
  const trackingModule = new vm.SourceTextModule(
    readFileSync(join(dashboardDir, 'command-tracking.js'), 'utf8'),
    { context, identifier: pathToFileURL(join(dashboardDir, 'command-tracking.js')).href },
  );
  await trackingModule.link(() => { throw new Error('command-tracking.js has no imports'); });
  await trackingModule.evaluate();
  vm.runInContext(readFileSync(join(dashboardDir, 'admin', 'server-ops-telemetry-config.js'), 'utf8'), context);
  const reporterUrl = pathToFileURL(join(dashboardDir, 'player-web-observability.js'));
  const reporterModule = new vm.SourceTextModule(
    readFileSync(reporterUrl, 'utf8'),
    {
      context,
      identifier: reporterUrl.href,
      importModuleDynamically: (specifier) => loadModule(specifier, reporterUrl),
    },
  );
  await reporterModule.link(() => { throw new Error('player-web-observability.js static import is unexpected'); });
  await reporterModule.evaluate();
  for (const callback of listeners.get('error') ?? []) callback({ message: 'TONE_CLASS is not defined', filename: 'server-ops.js', lineno: 256, colno: 84 });
  for (const callback of listeners.get('click') ?? []) callback();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posted.length, 1, 'one report');
  const event = posted[0].body.events[0];
  assert.equal(posted[0].url, '/api/web-experience/telemetry');
  assert.equal(event.kind, 'WEB_OBSERVABILITY');
  assert.equal(event.domain, 'JS_RUNTIME_ERRORS');
  assert.equal(event.metric, 'window_error');
  assert.equal(event.context.message, 'TONE_CLASS is not defined');
  console.log(JSON.stringify({ result: 'PASS', reports: posted.length, event }));
} else if (mode === 'server') {
  const work = mkdtempSync(join(tmpdir(), 'admin-error-report-'));
  const runtime = join(work, 'runtime');
  mkdirSync(join(runtime, 'openkore', 'tables'), { recursive: true });
  writeFileSync(join(runtime, 'secrets.json'), JSON.stringify({ databasePassword: 'fake' }));
  writeFileSync(join(runtime, 'openkore', 'tables', 'portals.txt'), '');
  const fakeDb = join(work, 'fake-dashboard-db.mjs');
  const hooks = join(work, 'hooks.mjs');
  writeFileSync(fakeDb, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export function createDashboardDatabase() {
  const pool = new Proxy({}, { get: () => async () => [[], []] });
  return { pool, close: async () => {}, config: Object.freeze({ poolSize: 1 }), async queryText() { return ''; } };
}
`);
  writeFileSync(hooks, `
import { registerHooks } from 'node:module';
const fake = ${JSON.stringify(pathToFileURL(fakeDb).href)};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return { url: fake, shortCircuit: true };
  return next(specifier, context);
} });
`);
  const port = await new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const found = server.address().port;
      server.close(() => done(found));
    });
  });
  const token = 'admin-error-report-token';
  const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', pathToFileURL(hooks).href,
    join(root, 'ops', 'ro-stack', 'dashboard.mjs')], {
    cwd: root,
    env: { ...process.env, RO_DASHBOARD_PORT: String(port), RO_DASHBOARD_HOST: '127.0.0.1',
      RO_RUNTIME_MODE: 'isolated-test', RO_RUNTIME_ROOT: runtime, RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'test_admin_error_report',
      RO_DB_PASSWORD: 'fake', RO_ADMIN_HOSTS: 'admin.g8land.com',
      RO_LOCAL_ADMIN_TOKEN: token, RO_LOCAL_ADMIN_ACTOR_ID: 'admin-smoke-operator' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const call = (method, path, body) => new Promise((done, fail) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path,
      headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`,
        'content-type': 'application/json', 'x-ro-local-admin-token': token } }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => done({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', fail);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
  try {
    const ready = await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`dashboard did not listen:\n${output.slice(-2000)}`)), 45_000);
      const check = () => {
        if (/listening on/.test(output)) { clearTimeout(timer); done(); }
      };
      child.stdout.on('data', check);
      child.once('exit', (code) => { clearTimeout(timer); fail(new Error(`dashboard exited ${code}:\n${output.slice(-2000)}`)); });
      check();
    });
    void ready;
    const marker = `admin-smoke-${Date.now()}`;
    const event = { kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 'admin-smoke-session',
      route: '/admin/server-ops.html#overview', domain: 'JS_RUNTIME_ERRORS', metric: 'window_error',
      value: 1, unit: 'count', visibility: 'visible', context: { message: marker } };
    const posted = await call('POST', '/api/web-experience/telemetry', { events: [event] });
    assert.equal(posted.status, 202, `admin report must be accepted: ${JSON.stringify(posted.body)}`);
    const stored = await call('GET', '/api/admin/web-experience/observatory');
    assert.equal(stored.status, 200);
    const found = stored.body.evidence?.find((row) => row.context?.message === marker);
    assert.ok(found, 'the posted event must be the row written into telemetry');
    assert.equal(found.kind, 'WEB_OBSERVABILITY');
    assert.equal(found.domain, 'JS_RUNTIME_ERRORS');
    assert.equal(found.metric, 'window_error');
    assert.equal(stored.body.counters?.accepted >= 1, true);
    console.log(JSON.stringify({ result: 'PASS', stored: 1, playerSession: false, event: found }));
  } finally {
    child.kill();
    rmSync(work, { recursive: true, force: true });
  }
} else {
  throw new Error(`unknown mode: ${mode}`);
}
