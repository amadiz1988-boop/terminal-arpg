import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const token = 'diagnostic-acceptance-token-1234567890';
process.env.WEB_LATENCY_TRACE = '1';
process.env.WEB_HOT_PATH_DIAGNOSTIC = '1';
process.env.WEB_HOT_PATH_DIAGNOSTIC_TOKEN = token;
const diagnostic = await import('../ops/ro-stack/web-latency-trace.mjs?diagnostic=on');

function responseHeaders(module, headers = {}, address = '127.0.0.1', categories = []) {
  let written = null;
  const response = {
    writeHead(_status, values) {
      written = values;
      return this;
    },
  };
  const request = {
    url: '/api/state?view=lean',
    method: 'GET',
    headers,
    socket: { remoteAddress: address },
  };
  module.runWithWebLatencyTrace(request, response, () => {
    for (const category of categories) module.recordWebDiagnosticQuery(category);
    response.writeHead(200, { 'content-type': 'application/json' });
  });
  return written;
}

const authorized = responseHeaders(diagnostic,
  { 'x-web-hot-path-diagnostic-token': token }, '127.0.0.1',
  ['player_required', 'support_session_lookup', 'admin_data', 'sync_monitoring_write']);
assert.equal(authorized['x-web-hot-path-query-counts'],
  'db_query_count_total=4;support_session_query_count=1;admin_data_query_count=1;sync_monitoring_write_count=1');
assert.ok(!JSON.stringify(authorized).includes(token));
assert.equal(responseHeaders(diagnostic,
  { 'x-web-hot-path-diagnostic-token': 'arbitrary' }, '127.0.0.1',
  ['support_session_lookup'])['x-web-hot-path-query-counts'], undefined);
assert.equal(responseHeaders(diagnostic,
  { 'x-web-hot-path-diagnostic-token': token }, '203.0.113.1',
  ['admin_data'])['x-web-hot-path-query-counts'], undefined);

delete process.env.WEB_HOT_PATH_DIAGNOSTIC;
const off = await import('../ops/ro-stack/web-latency-trace.mjs?diagnostic=off');
assert.equal(off.webHotPathDiagnosticEnabled, false);
assert.equal(responseHeaders(off,
  { 'x-web-hot-path-diagnostic-token': token }, '127.0.0.1',
  ['support_session_lookup'])['x-web-hot-path-query-counts'], undefined);

const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
assert.match(dashboard, /support_session_lookup'\)/);
assert.match(dashboard, /'sync_monitoring_write'\)/);
assert.match(dashboard, /url\.pathname\.startsWith\('\/api\/admin\/'\)/);
assert.match(dashboard, /adminSurface: isAdminSurfaceHost\(request\)/);
assert.match(dashboard, /return adminSurfaceHosts\.has\(host\)/);
console.log('WEB_HOT_PATH_DIAGNOSTIC_TEST_PASS');
