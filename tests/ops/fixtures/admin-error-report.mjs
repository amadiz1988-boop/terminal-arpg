import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

if (mode === 'page') {
  const posted = [];
  const listeners = new Map();
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval() {}, requestAnimationFrame() {},
    AbortController, performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => 'admin-smoke-session', setItem() {} },
    location: { pathname: '/admin/server-ops.html', hash: '#overview' },
    document: { visibilityState: 'visible' },
    addEventListener: (name, callback) => { const rows = listeners.get(name) ?? []; rows.push(callback); listeners.set(name, rows); },
    fetch: async (url, options) => { posted.push({ url, body: JSON.parse(options.body) }); return { ok: true, status: 202 }; },
    __webExperienceTelemetryConfig: { enabled: true, eligible: true },
    stateWriter: { token: () => '', isCurrent: () => true },
  });
  vm.runInContext(read('../../../ops/ro-stack/dashboard/command-tracking.js'), context);
  vm.runInContext(read('../../../ops/ro-stack/dashboard/player-web-observability.js')
    .replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve({ requestResponseJson: (fetchImpl, url, options) => fetchImpl(url, options) })'), context);
  for (const callback of listeners.get('error') ?? []) callback({ message: 'TONE_CLASS is not defined', filename: 'server-ops.js', lineno: 256, colno: 84 });
  for (const callback of listeners.get('click') ?? []) callback();
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posted.length, 1, 'one report');
  const event = posted[0].body.events[0];
  assert.equal(posted[0].url, '/api/web-experience/telemetry');
  assert.equal(event.kind, 'WEB_OBSERVABILITY');
  assert.equal(event.domain, 'JS_RUNTIME_ERRORS');
  assert.equal(event.metric, 'window_error');
  assert.equal(event.context.message, 'TONE_CLASS is not defined');
  console.log(JSON.stringify({ result: 'PASS', reports: posted.length, event }));
} else if (mode === 'server') {
  const source = readFileSync(`${root}ops/ro-stack/dashboard.mjs`, 'utf8');
  const marker = "url.pathname === '/api/web-experience/telemetry'";
  const at = source.indexOf(marker);
  assert.ok(at > 0, 'telemetry route missing');
  const block = source.slice(source.lastIndexOf('\n    if', at), source.indexOf('\n    if (\n      url.pathname === \'/api/web-presence\'', at));
  const { createPlayerWebObservatory } = await import(new URL('../../../ops/ro-stack/web-experience/player-web-observatory.mjs', import.meta.url));
  const observatory = createPlayerWebObservatory();
  let stored = 0;
  const event = { kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 'admin-smoke-session', route: '/admin/server-ops.html#overview',
    domain: 'JS_RUNTIME_ERRORS', metric: 'window_error', value: 1, unit: 'count', visibility: 'visible', context: { message: 'TONE_CLASS is not defined' } };
  const reply = await vm.runInNewContext(`(async () => { ${block} })()`, {
    url: { pathname: '/api/web-experience/telemetry' }, request: { method: 'POST' }, response: {},
    requestBody: async () => ({ events: [event] }),
    adminActorFromRequest: () => 'cf-access-edge',
    account: null,
    playerWebObservatory: { ingestBatch: (events) => { stored += events.length; return observatory.ingestBatch(events); } },
    json: (_response, status, data) => ({ status, data }),
  });
  assert.equal(reply.status, 202, 'admin report must be accepted, not rejected for lack of a player session');
  assert.equal(stored, 1);
  assert.equal(observatory.snapshot().metrics.some((row) => row.domain === 'JS_RUNTIME_ERRORS' && row.metric === 'window_error'), true);
  console.log(JSON.stringify({ result: 'PASS', stored, playerSession: false }));
} else {
  throw new Error(`unknown mode: ${mode}`);
}
