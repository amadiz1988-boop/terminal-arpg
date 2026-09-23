import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8');
const controlPlane = readFileSync('ops/ro-stack/ops-control-plane.mjs', 'utf8');
const playerUi = readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
function extract(name) {
  const start = source.indexOf(`function ${name}(request) {`);
  assert.ok(start >= 0, `${name} missing`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name} end missing`);
  return source.slice(start, end + 2);
}

const isAdminSurfaceHost = runInNewContext(`(${extract('isAdminSurfaceHost')})`, {
  adminSurfaceHosts: new Set(['admin.g8land.com']),
});
const loopbackRequest = (request) => request.socket.remoteAddress === '127.0.0.1';
const adminActorFromRequest = runInNewContext(`(${extract('adminActorFromRequest')})`, {
  isAdminSurfaceHost,
  loopbackRequest,
  normalizeSupportActor: (value) => value || null,
  process: { env: { RO_LOCAL_ADMIN_ACTOR_ID: 'local-admin', RO_LOCAL_ADMIN_TOKEN: 'test-secret' } },
});
const request = (host, headers = {}, remoteAddress = '127.0.0.1', method = 'GET') => ({
  method, headers: { host, ...headers }, socket: { remoteAddress },
});
const player = request('play.g8land.com', { cookie: 'ro_session=ordinary-player' });
const support = request('play.g8land.com', { cookie: 'ro_session=support-only' });
const localAdmin = request('127.0.0.1:8788', { 'x-ro-local-admin-token': 'test-secret' });
const adminHost = request('admin.g8land.com');

assert.equal(isAdminSurfaceHost(player), false);
assert.equal(isAdminSurfaceHost(request('admin.fake.example')), false);
assert.equal(isAdminSurfaceHost(adminHost), true);
assert.equal(adminActorFromRequest(player), null);
assert.equal(adminActorFromRequest(support), null);
assert.equal(adminActorFromRequest(localAdmin), 'local-admin');
assert.equal(adminActorFromRequest(request('127.0.0.1:8788',
  { 'x-ro-local-admin-token': 'invalid' })), null);
assert.equal(adminActorFromRequest(request('admin.g8land.com',
  { 'cf-access-authenticated-user-email': 'forged@example.invalid', 'cf-ray': 'forged' })), null);

const gateStart = source.indexOf("if (url.pathname.startsWith('/api/admin/') &&\n        !isAdminSurfaceHost(request) && !adminActorFromRequest(request)) {");
assert.ok(gateStart > 0, 'shared Admin gate missing');
const gateEnd = source.indexOf("if (!url.pathname.startsWith('/api/'))", gateStart);
assert.ok(gateEnd > gateStart);
const gate = source.slice(gateStart, gateEnd);
const authorize = runInNewContext(
  `(function(request, pathname) { const url = { pathname }; const response = {}; ${gate} return 200; })`,
  { adminActorFromRequest, isAdminSurfaceHost, loopbackRequest, json: (_response, status) => status },
);
const adminDataPaths = [
  '/api/admin/web-experience/summary',
  '/api/admin/web-experience/observatory',
  '/api/admin/web-experience/action/automation_start',
  '/api/admin/web-experience/health',
  '/api/admin/web-experience/health/equip_item',
];
for (const path of adminDataPaths) {
  assert.equal(authorize(request('play.g8land.com'), path), 404, path);
  assert.equal(authorize(player, path), 404, path);
  assert.equal(authorize(support, path), 404, path);
  assert.equal(authorize(adminHost, path), 200, path);
  assert.equal(authorize(request('admin.fake.example'), path), 404, path);
  assert.equal(authorize(request('play.g8land.com', {
    'x-forwarded-host': 'admin.g8land.com',
    'cf-access-authenticated-user-email': 'forged@example.invalid',
    'cf-ray': 'forged',
  }), path), 404, path);
  assert.equal(authorize(localAdmin, path), 200, path);
}
const status = '/api/admin/server/status';
assert.match(controlPlane, /name: 'server_admin_api', path: '\/api\/admin\/server\/status', accept: \[200, 401, 403\]/);
assert.match(controlPlane, /fetch\(`http:\/\/127\.0\.0\.1:\$\{dashboardPort\}\$\{check\.path\}`, \{ redirect: 'manual' \}\)/);
assert.equal(authorize(request('127.0.0.1:8788'), status), 403);
assert.equal(authorize(request('127.0.0.1:8788', { 'x-ro-local-admin-token': 'invalid' }), status), 403);
assert.equal(authorize(request('play.g8land.com', {}, '203.0.113.10'), status), 404);
assert.equal(authorize(adminHost, status), 200);
assert.equal(authorize(request('127.0.0.1:8788', {}, '127.0.0.1', 'POST'), status), 404);
assert.equal(authorize(request('127.0.0.1:8788'), '/api/admin/server/restart'), 404);
assert.equal(authorize(localAdmin, status), 200);
assert.equal(authorize(player, '/api/session'), 200);
assert.ok(source.indexOf(gate) < source.indexOf('let supportRequestContext = null;'));
assert.ok(source.indexOf(gate) < source.indexOf('const snapshot = await opsControlPlane.buildStatus()'));
assert.ok(source.indexOf(gate) < source.indexOf("url.pathname === '/api/admin/web-experience/summary'"));
assert.match(source, /pathname\.startsWith\('\/admin\/'\) &&\s*!isAdminSurfaceHost\(request\) && !adminActorFromRequest\(request\)/);
assert.match(source, /adminSurface: isAdminSurfaceHost\(request\)/);
assert.match(source, /supportRequestContext && url\.pathname\.startsWith\('\/api\/admin\/'\)\)\s*return json\(response, 403, \{ error: 'support_admin_boundary' \}\)/);
assert.match(playerUi, /syncAdminSurfaceLink\(state\.account\?\.adminSurface === true\)/);
console.log('RECOVERED_PUBLIC_ADMIN_BOUNDARY_SOURCE_PASS');
