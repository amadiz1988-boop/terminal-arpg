import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8');
const playerUi = readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
const functionSource = (name) => {
  const start = source.indexOf(`function ${name}(request) {`);
  assert.ok(start >= 0, `${name} missing`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name} end missing`);
  return source.slice(start, end + 2);
};
const hosts = new Set(['admin.g8land.com']);
const isAdminSurfaceHost = runInNewContext(
  `(${functionSource('isAdminSurfaceHost')})`,
  { adminSurfaceHosts: hosts },
);
const adminActorFromRequest = runInNewContext(
  `(${functionSource('adminActorFromRequest')})`,
  {
    isAdminSurfaceHost,
    loopbackRequest: (request) => request.socket?.remoteAddress === '127.0.0.1',
    normalizeSupportActor: (value) => value || null,
    process: { env: { RO_LOCAL_ADMIN_ACTOR_ID: 'local-admin', RO_LOCAL_ADMIN_TOKEN: 'local-secret' } },
  },
);
const request = (host, headers = {}, address = '203.0.113.1') => ({
  headers: { host, ...headers },
  socket: { remoteAddress: address },
});
const player = request('play.g8land.com', { cookie: 'ro_session=ordinary-player' });
const support = request('play.g8land.com', { cookie: 'ro_session=support-session' });
const admin = request('admin.g8land.com');
const localAdmin = request('127.0.0.1:8788',
  { 'x-ro-local-admin-token': 'local-secret' }, '127.0.0.1');

assert.equal(isAdminSurfaceHost(player), false);
assert.equal(isAdminSurfaceHost(request('admin.other.example')), false);
assert.equal(isAdminSurfaceHost(admin), true);
assert.equal(adminActorFromRequest(player), null);
assert.equal(adminActorFromRequest(support), null);
assert.equal(adminActorFromRequest(localAdmin), 'local-admin');
assert.equal(adminActorFromRequest(request('127.0.0.1:8788',
  { 'x-ro-local-admin-token': 'invalid' }, '127.0.0.1')), null);

const guard = source.match(/if \(url\.pathname\.startsWith\('\/api\/admin\/'\) &&\s*!isAdminSurfaceHost\(request\) && !adminActorFromRequest\(request\)\)\s*return json\(response, 404, \{ error: 'not_found' \}\);/);
assert.ok(guard, 'shared Admin API gate missing');
const authorize = runInNewContext(
  `(function(request, pathname) { const url = { pathname }; const response = {}; ${guard[0]} return 'allow'; })`,
  { isAdminSurfaceHost, adminActorFromRequest, json: (_response, status) => status },
);
for (const path of [
  '/api/admin/web-experience/summary',
  '/api/admin/web-experience/observatory',
  '/api/admin/web-experience/action/automation_start',
  '/api/admin/web-experience/health',
  '/api/admin/web-experience/health/equip_item',
]) {
  assert.equal(authorize(request('play.g8land.com'), path), 404, path);
  assert.equal(authorize(player, path), 404, path);
  assert.equal(authorize(support, path), 404, path);
  assert.equal(authorize(admin, path), 'allow', path);
  assert.equal(authorize(localAdmin, path), 'allow', path);
}
assert.equal(authorize(player, '/api/session'), 'allow');
assert.ok(source.indexOf(guard[0]) < source.indexOf('const resolveRequestAccount = async () =>'));
assert.ok(source.indexOf(guard[0]) < source.indexOf("url.pathname === '/api/admin/web-experience/summary'"));
assert.match(source, /pathname\.startsWith\('\/admin\/'\) &&\s*!isAdminSurfaceHost\(request\) && !adminActorFromRequest\(request\)/);
assert.match(source, /adminSurface: isAdminSurfaceHost\(request\)/);
assert.match(playerUi, /syncAdminSurfaceLink\(state\.account\?\.adminSurface === true\)/);
console.log('PUBLIC_ADMIN_BOUNDARY_SOURCE_TEST_PASS');
