import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { directLoopbackRequest } from '../ops/ro-stack/dashboard-query-monitor.mjs';

// G8L-211 I-24: the tunnel connects from 127.0.0.1, so a loopback socket alone must not unlock internal endpoints.
const source = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8').replace(/\r\n/g, '\n');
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
  assert.equal((source.match(/[^\w]loopbackRequest\(request\)/g) ?? []).length, 7);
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
    const text = readFileSync(file, 'utf8');
    if (!text.includes('/api/internal/')) continue;
    const sf = parseScript(text, file);
    for (const h of internalRouteHandlers(sf)) if (/pathname/.test(text.slice(text.lastIndexOf('\n', h.pos), text.indexOf('\n', h.pos)))) routes.push({ file, path: h.literal.text, ifStatement: h.ifStatement, sf });
  }
  assert.ok(routes.length >= 4, `ANCHOR: found ${routes.map((r) => r.path)}`);
  for (const route of routes) {
    assert.ok(route.ifStatement, `${route.file} ${route.path}: an internal route must sit in its own if (a switch case or a table cannot be checked)`);
    for (const headers of proxied) {
      const touched = [], replies = [];
      const known = { ...queryMonitor, loopbackRequest, url: new URL(`http://127.0.0.1${route.path}`), request: { ...req(headers), method: 'GET', url: route.path },
        response: {}, json: (_r, status, body) => replies.push({ status, body }) };
      const scope = new Proxy({}, { has: (_t, k) => typeof k === 'string' && !(k in globalThis && !(k in known)), get: (_t, k) => {
        if (typeof k === 'symbol') return undefined; // Symbol.unscopables: nothing is hidden from with()
        if (k in known) return known[k]; // anything else is a recorder: naming it is fine, reading into it or calling it is touching it
        return new Proxy(function () {}, { get: (_f, p) => { touched.push(`${k}.${String(p)}`); return undefined; }, apply: () => { touched.push(`${k}()`); } }); } });
      await new Function('scope', `with (scope) { return (async () => { ${route.ifStatement.getText(route.sf)} })(); }`)(scope);
      assert.deepEqual({ replies, touched }, { replies: [{ status: 404, body: { error: 'not_found' } }], touched: [] }, `${route.path} ${JSON.stringify(headers)}`);
    }
  }
});
