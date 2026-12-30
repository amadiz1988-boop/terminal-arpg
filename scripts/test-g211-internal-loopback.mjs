import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { directLoopbackRequest } from '../ops/ro-stack/dashboard-query-monitor.mjs';

// G8L-211 I-24: the tunnel connects from 127.0.0.1, so a loopback socket alone must not unlock internal endpoints.
const source = dashboardSourceWithReadRoutes();
const req = (headers = {}, ...[address = '127.0.0.1']) => ({ socket: { remoteAddress: address }, headers });
const proxied = [{ 'cf-ray': 'abc' }, { 'cf-connecting-ip': '203.0.113.9' }, { 'cf-ipcountry': 'TW' },
  { 'x-forwarded-for': '203.0.113.9' }, { 'x-forwarded-host': 'example.invalid' }, { forwarded: 'for=203.0.113.9' }];

function loadLoopbackRequest() {
  const start = source.indexOf('function loopbackRequest(');
  const end = source.indexOf('function publicErrorMessage(', start);
  assert.ok(start >= 0 && end > start);
  return runInNewContext(source.slice(start, end) + '\nloopbackRequest', { directLoopbackRequest });
}

test('direct loopback sockets without proxy headers are local; proxied or remote ones are not', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(directLoopbackRequest(req({ host: 'localhost:8788' }, address)), true);
    for (const headers of proxied) assert.equal(directLoopbackRequest(req(headers, address)), false, JSON.stringify(headers));
  }
  for (const address of ['10.0.0.1', '::ffff:10.0.0.1']) assert.equal(directLoopbackRequest(req({}, address)), false);
  assert.equal(directLoopbackRequest({ socket: {}, headers: {} }), false);
});

test('dashboard loopbackRequest delegates to the shared rule', () => {
  const loopbackRequest = loadLoopbackRequest();
  assert.equal(loopbackRequest(req()), true);
  for (const headers of proxied) assert.equal(loopbackRequest(req(headers)), false);
});

test('the three internal endpoints answer 404 for tunnelled loopback requests and 200 for direct ones', () => {
  const loopbackRequest = loadLoopbackRequest();
  for (const path of ['/api/internal/probe', '/api/internal/state-sse-stats', '/api/internal/health']) {
    const at = source.indexOf(`url.pathname === '${path}'`);
    assert.ok(at >= 0, path);
    assert.match(source.slice(at, at + 200), /\{\n\s+if \(!loopbackRequest\(request\)\)\n\s+return json\(response, 404, \{ error: 'not_found' \}\);/, path);
  }
  const at = source.indexOf("url.pathname === '/api/internal/probe'");
  const block = source.slice(at, source.indexOf("// G8L-211: the push broker's", at));
  const run = (request) => {
    let out = null;
    runInNewContext(`(function(){ if (url.pathname === '/api/internal/probe') ${block.trim().replace(/^url\.pathname === '\/api\/internal\/probe'\) /, '')} })()`, {
      loopbackRequest, url: { pathname: '/api/internal/probe' }, request, response: {}, json: (_r, status, body) => (out = { status, body }),
    });
    return JSON.parse(JSON.stringify(out));
  };
  assert.deepEqual(run(req()), { status: 200, body: { ok: true } });
  for (const headers of proxied) assert.deepEqual(run(req(headers)), { status: 404, body: { error: 'not_found' } });
});

test('every loopbackRequest call site stays on the shared function; no raw loopback socket check remains', () => {
  // 8 since G8L-211 PK-W5 added POST /api/internal/config-reload (the same shared guard)
  assert.equal((source.match(/[^\w]loopbackRequest\(request\)/g) ?? []).length, 8);
  assert.doesNotMatch(source, /remoteAddress[^\n]*127\.0\.0\.1/);
  assert.match(source, /function loopbackRequest\(request\) \{\n  return directLoopbackRequest\(request\);\n\}/);
});

// GAP-3 (PK-G 12/16): the static internal-guard knows a guard by its name and reads a route outside an if by a few lines. This runs
// every /api/internal route the server loads, whatever its guard is called: a tunnelled request (loopback socket + a cf-*/forwarded
// header) must get 404 before the route touches anything else. A route outside an if cannot be run this way and is red.
test('GAP-3: every /api/internal route the server loads, run with a tunnelled loopback request, answers 404 and touches nothing else', async () => {
  const { reachServer } = await import('./check-no-state-polling.mjs');
  const { internalRouteHandlers, parseScript } = await import('./flow-ast.mjs');
  const loopbackRequest = loadLoopbackRequest();
  const queryMonitor = await import('../ops/ro-stack/dashboard-query-monitor.mjs');
  const routes = [];
  for (const file of reachServer('.')) {
    const text = /(^|[\\/])ops[\\/]ro-stack[\\/]dashboard\.mjs$/.test(file) ? source : readFileSync(file, 'utf8'); // the health body lives in dashboard-read-routes.mjs
    if (!text.includes('/api/internal/')) continue;
    const sf = parseScript(text, file);
    for (const h of internalRouteHandlers(sf)) if (/pathname/.test(text.slice(text.lastIndexOf('\n', h.pos), text.indexOf('\n', h.pos)))) routes.push({ file, path: h.literal.text, ifStatement: h.ifStatement, sf });
  }
  assert.ok(routes.length >= 4, `ANCHOR: found ${routes.map((r) => r.path)}`);
  for (const route of routes) {
    assert.ok(route.ifStatement, `${route.file} ${route.path}: an internal route must sit in its own if (a switch case or a table cannot be checked)`);
    let answered = 0;
    for (const method of ['GET', 'POST']) for (const headers of proxied) {
      const touched = [], replies = [];
      const known = { ...queryMonitor, loopbackRequest, url: new URL(`http://127.0.0.1${route.path}`), request: { ...req(headers), method, url: route.path },
        response: {}, json: (_r, status, body) => replies.push({ status, body }) };
      const scope = new Proxy({}, { has: (_t, k) => typeof k === 'string' && !(k in globalThis && !(k in known)), get: (_t, k) => {
        if (typeof k === 'symbol') return undefined; // Symbol.unscopables: nothing is hidden from with()
        if (k in known) return known[k]; // anything else is a recorder: naming it is fine, reading into it or calling it is touching it
        return new Proxy(function () {}, { get: (_f, p) => { touched.push(`${k}.${String(p)}`); return undefined; }, apply: () => { touched.push(`${k}()`); } }); } });
      await new Function('scope', `with (scope) { return (async () => { ${route.ifStatement.getText(route.sf)} })(); }`)(scope);
      if (!replies.length && !touched.length) continue; // the route's if does not take this method
      answered += 1;
      assert.deepEqual({ replies, touched }, { replies: [{ status: 404, body: { error: 'not_found' } }], touched: [] }, `${method} ${route.path} ${JSON.stringify(headers)}`);
    }
    assert.ok(answered >= proxied.length, `${route.path}: no method reached the route`);
  }
});

// G8L-211 PK-W5: settings are read once; one direct loopback POST /api/internal/config-reload makes a changed rollout file take effect
// (rAthena @reloadbattleconf). The route block of dashboard.mjs runs with the real StateSseRollout; no clock, no sleep.
test('PK-W5: one direct POST /api/internal/config-reload re-reads every read-once setting once and the new rollout takes effect', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { StateSseRollout } = await import('../ops/ro-stack/state-sse-rollout.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'cfg-reload-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'state-sse-rollout.json');
  writeFileSync(configPath, JSON.stringify({ delta: true }));
  const stateSseRollout = new StateSseRollout({ configPath });
  assert.equal((await stateSseRollout.settings()).odinEyeMaintenance, undefined);
  writeFileSync(configPath, JSON.stringify({ delta: true, odinEyeMaintenance: true }));
  assert.equal((await stateSseRollout.settings()).odinEyeMaintenance, undefined, 'read once: a changed file is not picked up by itself');
  const calls = [], applied = [];
  const at = source.indexOf("if (url.pathname === '/api/internal/config-reload' && request.method === 'POST') {");
  assert.ok(at > 0, 'ANCHOR: the reload route');
  const block = source.slice(at, source.indexOf("    if (url.pathname === '/api/internal/health') {", at));
  let reply = null;
  await new Function('scope', `with (scope) { return (async () => { ${block} })(); }`)({
    url: { pathname: '/api/internal/config-reload' }, request: { ...req(), method: 'POST' }, response: {}, loopbackRequest: loadLoopbackRequest(),
    json: (_r, status, body) => (reply = { status, body }), stateSseRollout,
    stateSseBroker: { applySettings: (s) => applied.push(s), viewers: new Set([{ characterId: 7 }, { characterId: 7 }, { characterId: 8 }]), publishChatReadiness: (cid) => calls.push(['push', cid]) }, pushedChatCapabilities: () => ({}),
    combatSseRollout: { read: async (o) => { calls.push(['combat', o]); return { enabled: false, percentage: 0, canaryCharacterIds: [] }; } },
    reloadRoAssetIndexes: () => { calls.push(['items']); return 'v2'; },
    assetVersions: { scan: async () => { calls.push(['assets']); } },
    rolloutGate: { reload: async () => { calls.push(['policy']); return { revision: 5 }; } },
    weatherForce: { refresh: () => calls.push(['weather']) }, tellShips: () => {},
    npcChat: { reload: async () => { calls.push(['chat']); return 'on'; } }, npcStory: { reload: async () => { calls.push(['story']); return { enabled: false }; } }, npcLore: { refresh: async () => { calls.push(['lore']); } },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.body.stateSse.odinEyeMaintenance, true);
  assert.deepEqual(applied.map((s) => s.odinEyeMaintenance), [true], 'the broker takes the new settings once');
  assert.equal(calls.filter(([k]) => k === 'weather').length, 1, 'the weather switch follows the reload'); assert.deepEqual(calls.filter(([k]) => k === 'push'), [['push', 7], ['push', 8]], '設定換了立刻推給開著的頁面（點播單不用重新整理）'); assert.deepEqual(calls.filter(([k]) => k !== 'weather' && k !== 'push'), [['combat', { force: true }], ['items'], ['assets'], ['policy'], ['chat'], ['story'], ['lore']]);
  assert.equal((await stateSseRollout.settings()).odinEyeMaintenance, true, 'kept after the reload');
});

test('PK-W5: the combat stream rollout file is read once; only read({ force: true }) (the config reload) takes a change', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { CombatSseRollout } = await import('../ops/ro-stack/combat-sse.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'combat-rollout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'combat-sse-rollout.json');
  writeFileSync(configPath, JSON.stringify({ enabled: false, percentage: 0 }));
  const rollout = new CombatSseRollout({ configPath });
  assert.equal((await rollout.read()).enabled, false);
  writeFileSync(configPath, JSON.stringify({ enabled: true, percentage: 100 }));
  assert.equal((await rollout.read()).enabled, false, 'not re-read by itself');
  assert.deepEqual(await rollout.read({ force: true }).then((c) => [c.enabled, c.percentage]), [true, 100]);
  assert.equal((await rollout.read()).enabled, true, 'kept after the reload');
});
