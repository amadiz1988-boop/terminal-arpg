// G8L-211 admin auth: Host never authorizes. Two ways in only — direct loopback +
// RO_LOCAL_ADMIN_TOKEN, or a verified Cloudflare Access JWT — and fixture routes
// act only on is_test characters (real player 150069 → 403).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { directLoopbackRequest } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { createAdminTokenGate } from '../ops/ro-stack/web-auth-throttle.mjs';
import { normalizeSupportActor } from '../ops/ro-stack/support-session.mjs';
import { createTestFixtureCommandTransport } from '../ops/ro-stack/test-fixture-command.mjs';
import { buildAdminFixtureNavigationRoute, navigationCommandIsPending, parseAdminFixtureNavigationInput }
  from '../ops/ro-stack/persistent-agent/admin-fixture-navigation.mjs';
import * as crSupply from '../ops/ro-stack/cr-supply-config-test.mjs';
import { defaultCanonicalConfig, clone } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';

const auth = await import('../ops/ro-stack/admin-access-auth.mjs').catch(() => null);
const need = () => assert.ok(auth, 'ops/ro-stack/admin-access-auth.mjs must exist');
const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const registry = JSON.parse(await readFile(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));

const REAL_PLAYER = { accountId: 2000102, charId: 150069 };
const TEAM = 'g8test.cloudflareaccess.com';
const ISSUER = `https://${TEAM}`;
const AUD = 'ab'.repeat(32);
const OTHER_AUD = 'cd'.repeat(32);
const LOCAL_TOKEN = 'unit-test-local-token';
const env = { RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: AUD, RO_ADMIN_HOSTS: 'admin.g8land.com',
  RO_LOCAL_ADMIN_ACTOR_ID: 'developer-admin', RO_LOCAL_ADMIN_TOKEN: LOCAL_TOKEN };
const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...signer.publicKey.export({ format: 'jwk' }), kid: 'kid-1', alg: 'RS256', use: 'sig' };
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds = () => Math.floor(Date.now() / 1000);
const claims = (extra = {}) => ({ iss: ISSUER, aud: [AUD], exp: seconds() + 600, iat: seconds() - 5,
  nbf: seconds() - 5, type: 'app', ...extra });
function jwt(payload = claims(), { key = signer.privateKey, kid = 'kid-1', alg = 'RS256' } = {}) {
  const head = b64({ alg, kid, typ: 'JWT' }), body = b64(payload);
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}
function certsFetch(keys = [jwk]) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ keys })); };
  return { calls, fetchImpl };
}
const TUNNEL = { 'cf-ray': '8f00-TPE', 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '198.51.100.7',
  'x-forwarded-proto': 'https' };
function request(host, { token, address = '127.0.0.1', tunnel = false, assertion } = {}) {
  return { headers: { host, ...(tunnel ? TUNNEL : {}), ...(token ? { 'x-ro-local-admin-token': token } : {}),
    ...(assertion !== undefined ? { 'cf-access-jwt-assertion': assertion } : {}) },
  socket: { remoteAddress: address } };
}

// The dashboard's own wiring, evaluated from source: Host surface split, loopback,
// admin actor, and the fixture/recovery transport context.
function region(start, end) {
  const from = dashboard.indexOf(start), to = dashboard.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `dashboard region ${start}`);
  return dashboard.slice(from, to);
}
function dashboardAuth(overrides = {}, { source: extraSource = '', exports = '', globals = {} } = {}) {
  const fetcher = certsFetch();
  const actorStart = dashboard.indexOf('function adminActorFromRequest(');
  const wiring = dashboard.indexOf('const cloudflareAccess = createCloudflareAccessVerifier(');
  const actorFrom = wiring >= 0 && wiring < actorStart ? wiring : actorStart;
  const actor = dashboard.slice(actorFrom, dashboard.indexOf('async function assertSupportSessionDispatchActive(', actorFrom));
  const fixtureLine = region('const adminTestFixtureTransportContext =', '\n');
  const source = region('const adminSurfaceHosts =', 'async function serveFile(') +
    region('function loopbackRequest(', 'function publicErrorMessage(') +
    region('function developerRegistrationAllowed(', '// First Google or Discord') + actor + '\n' + fixtureLine + '\n' +
    region('function adminRecoveryTransportContext(', 'async function grantNativeQuarantineRecovery(') + extraSource +
    '\n({ adminActorFromRequest, adminTestFixtureTransportContext, adminRecoveryTransportContext,' +
    ` developerRegistrationAllowed, ${exports}` +
    ' resolve: typeof adminAuth === "undefined" ? async () => null : r => adminAuth.resolve(r) })';
  return runInNewContext(source, {
    process: { env: { ...env, ...overrides } }, normalizeSupportActor, directLoopbackRequest,
    createAdminTestFixtureContext: crSupply.createAdminTestFixtureContext,
    createAdminRecoveryContext: crSupply.createAdminRecoveryContext,
    isAdminToolRoute: auth?.isAdminToolRoute, directLocalRequest: auth?.directLocalRequest,
    adminTokenGate: createAdminTokenGate(),
    clientAddress: r => r.socket.remoteAddress, createAdminAuth: auth?.createAdminAuth,
    createCloudflareAccessVerifier: () => auth.createCloudflareAccessVerifier({ env: { ...env, ...overrides },
      fetchImpl: fetcher.fetchImpl }),
    ...globals,
  });
}
async function admitted(req, overrides) {
  const wired = dashboardAuth(overrides);
  await wired.resolve(req);
  return { actor: wired.adminActorFromRequest(req), fixture: wired.adminTestFixtureTransportContext(req),
    recovery: wired.adminRecoveryTransportContext(req), registration: wired.developerRegistrationAllowed(req) };
}
const denied = result => {
  assert.equal(result.actor, null);
  assert.equal(result.fixture, null);
  assert.equal(result.recovery, null);
};

test('forged Host admin.g8land.com without token → no admin identity (403)', async () => {
  denied(await admitted(request('admin.g8land.com')));
  denied(await admitted(request('admin.g8land.com', { tunnel: true })));
  denied(await admitted(request('ADMIN.G8LAND.COM:8788')));
});

test('loopback + wrong token → 403, Host does not help', async () => {
  denied(await admitted(request('localhost:8788', { token: 'wrong-token' })));
  denied(await admitted(request('admin.g8land.com', { token: 'wrong-token' })));
});

test('right token only over a direct loopback socket (not the tunnel, not remote)', async () => {
  const local = await admitted(request('127.0.0.1:8788', { token: LOCAL_TOKEN }));
  assert.equal(local.actor, 'developer-admin');
  assert.equal(local.fixture?.authMethod, 'LOCAL_ADMIN_TOKEN');
  assert.equal(local.fixture?.context, 'ADMIN_TRANSPORT');
  assert.equal(local.recovery?.actorAdminId, 'developer-admin');
  denied(await admitted(request('admin.g8land.com', { token: LOCAL_TOKEN, tunnel: true })));
  denied(await admitted(request('localhost:8788', { token: LOCAL_TOKEN, address: '192.0.2.1' })));
});

test('valid Cloudflare Access JWT through the tunnel → CLOUDFLARE_ACCESS_EDGE on human routes only', async () => {
  const result = await admitted(request('admin.g8land.com', { tunnel: true, assertion: jwt() }));
  assert.equal(result.actor, 'CLOUDFLARE_ACCESS_EDGE');
  assert.equal(result.recovery?.context, 'ADMIN_TRANSPORT');
  assert.equal(result.recovery?.authMethod, 'CLOUDFLARE_ACCESS_EDGE');
  // Design v3 §2.0-2: tool routes (test fixtures, CR supply, fixture navigation) never take a JWT.
  assert.equal(result.fixture, null);
});

test('fake signature / expired / wrong aud / wrong iss / alg none JWT → 403', async () => {
  const header = b64({ alg: 'none', kid: 'kid-1' });
  for (const assertion of [
    jwt(claims(), { key: stranger.privateKey }),
    jwt(claims({ exp: seconds() - 1 })),
    jwt(claims({ aud: [OTHER_AUD] })),
    jwt(claims({ iss: 'https://evil.cloudflareaccess.com' })),
    `${header}.${b64(claims())}.`,
    'not-a-jwt', '',
  ]) denied(await admitted(request('admin.g8land.com', { tunnel: true, assertion })));
});

test('Access JWT path is fail-closed when team domain / AUD are not configured', async () => {
  for (const overrides of [{ RO_CF_ACCESS_TEAM_DOMAIN: '' }, { RO_CF_ACCESS_AUD: '' },
    { RO_CF_ACCESS_TEAM_DOMAIN: 'evil.example.com' }, { RO_CF_ACCESS_AUD: 'not-hex' }])
    denied(await admitted(request('admin.g8land.com', { tunnel: true, assertion: jwt() }), overrides));
});

test('dashboard resolves the Access JWT at the entry and never authorizes by Host', () => {
  const handler = region('async function handleDashboardRequest(', 'const dashboardServer = createServer(');
  const resolve = handler.indexOf('await adminAuth.resolve(request)');
  assert.ok(resolve > 0, 'entry awaits adminAuth.resolve(request)');
  assert.ok(resolve < handler.indexOf('isAdminApiPath(url.pathname)'));
  assert.ok(resolve < handler.indexOf('discordRouteHandler(url, request, response)'));
  // Only the surface redirect and the UI link flag may read the Host split.
  const uses = dashboard.split('isAdminSurfaceHost(request)').length - 1 -
    (dashboard.split('function isAdminSurfaceHost(request)').length - 1);
  assert.equal(uses, 2, 'isAdminSurfaceHost(request) used only for routing/UI');
  assert.match(region('async function serveFile(', 'async function serveMediaRange('),
    /pathname === '\/' && isAdminSurfaceHost\(request\)/);
  assert.match(handler, /adminSurface: isAdminSurfaceHost\(request\)/);
  assert.doesNotMatch(crSupply.createAdminTestFixtureContext.toString(), /isAdminSurfaceHost|headers\.host/);
});

test('admin fixture-navigation with forged Host → 403 before the producer', async () => {
  const wired = region('const adminSurfaceHosts =', 'async function serveFile(') +
    region('function loopbackRequest(', 'function publicErrorMessage(') +
    dashboard.slice(Math.min(...['const cloudflareAccess = createCloudflareAccessVerifier(', 'function adminActorFromRequest(']
      .map(s => dashboard.indexOf(s)).filter(i => i >= 0)), dashboard.indexOf('async function assertSupportSessionDispatchActive(')) +
    region('async function handleAdminFixtureNavigationRequest(', 'const adminTestFixtureTransportContext =') +
    '\n({ handle: handleAdminFixtureNavigationRequest, resolve: typeof adminAuth === "undefined" ? async () => null : r => adminAuth.resolve(r) })';
  const calls = [], output = [];
  const fetcher = certsFetch();
  const ctx = runInNewContext(wired, {
    process: { env }, normalizeSupportActor, directLoopbackRequest, adminTokenGate: createAdminTokenGate(),
    directLocalRequest: auth?.directLocalRequest,
    clientAddress: r => r.socket.remoteAddress, createAdminAuth: auth?.createAdminAuth,
    createCloudflareAccessVerifier: () => auth.createCloudflareAccessVerifier({ env, fetchImpl: fetcher.fetchImpl }),
    recordRolloutEvent: async () => {}, sql: async () => '', console,
    json: (_r, status, body) => output.push({ status, body }), adminAgentOperationLocks: new Map(),
    requestBody: async () => ({ targetMap: 'prontera', targetX: 150, targetY: 150 }),
    runAdminFixtureNavigation: async (...args) => { calls.push(args); return { ok: true }; }, HttpError: Error,
  });
  const url = new URL(`http://admin.g8land.com/api/admin/characters/${REAL_PLAYER.charId}/agent/fixture-navigation`);
  for (const forged of [request('admin.g8land.com'), request('admin.g8land.com', { tunnel: true, assertion: 'x.y.z' })]) {
    forged.method = 'POST';
    await ctx.resolve(forged);
    assert.equal(await ctx.handle(url, forged, {}), true);
    assert.equal(output.pop()?.status, 403);
  }
  assert.equal(calls.length, 0);
  // Review n-1: fixture navigation is a tool route. A valid Access JWT, or the right token
  // with a non-localhost Host, is refused; only direct loopback + token + localhost passes.
  for (const refused of [request('admin.g8land.com', { tunnel: true, assertion: jwt() }),
    request('play.g8land.com', { token: LOCAL_TOKEN }), request('admin.g8land.com', { token: LOCAL_TOKEN })]) {
    refused.method = 'POST';
    await ctx.resolve(refused);
    assert.equal(await ctx.handle(url, refused, {}), true);
    assert.equal(output.pop()?.status, 403, refused.headers.host);
  }
  assert.equal(calls.length, 0);
  const allowed = request('127.0.0.1:8788', { token: LOCAL_TOKEN });
  allowed.method = 'POST';
  await ctx.resolve(allowed);
  await ctx.handle(url, allowed, {});
  assert.equal(output.pop()?.status, 202);
  assert.equal(calls.length, 1);
});

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
async function runNavigation(target) {
  const queued = [];
  const sql = async statement => /is_test/.test(statement)
    ? (target.isTest ? `${target.accountId}\t1` : `${target.accountId}\t0`) : '';
  const run = runInNewContext(region('async function runAdminFixtureNavigation(', 'async function readCharacterBaseLevel(') +
    '\nrunAdminFixtureNavigation', {
    sql, HttpError, Number, parseAdminFixtureNavigationInput, buildAdminFixtureNavigationRoute, navigationCommandIsPending,
    fixtureTargetIsTest: auth ? auth.createFixtureTargetGuard({ sql }) : undefined,
    readAdminCharacterIdentity: async id => ({ charId: Number(id), accountId: target.accountId, online: true, name: 'x' }),
    mapRoutingIndex: { maps: { prontera: {} } },
    readPersistentAgentRollout: async () => ({ allowed: true }),
    readAdminAgentSnapshot: async () => ({ stateRow: { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, revision: 3 }, live: { resident: true, fresh: true, map: 'prontera' } }),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', readLatestNoviceCommand: async () => null, pendingRelocations: new Map(),
    planWebRelocation: () => ({ route: null }), serverAgentWarpGraph: async () => ({}),
    queueOwnershipCommand: async (...args) => { queued.push(args); return { commandId: randomUUID() }; },
    recordRolloutEvent: async () => {},
  });
  try {
    return { result: await run(target.charId, { targetMap: 'prontera', targetX: 150, targetY: 150 }), queued };
  } catch (error) { return { error, queued }; }
}

test('fixture-navigation on a non-is_test character (150069) → 403, nothing queued', async () => {
  const real = await runNavigation({ ...REAL_PLAYER, isTest: false });
  assert.equal(real.error?.statusCode, 403);
  assert.equal(real.error?.message, 'fixture_identity_rejected');
  assert.equal(real.queued.length, 0);
  const fixture = await runNavigation({ accountId: 2000163, charId: 150105, isTest: true });
  assert.equal(fixture.result?.ok, true);
  assert.equal(fixture.queued.length, 1);
});

function supplyDeps(target, isTest) {
  const state = { config: defaultCanonicalConfig(7), saves: 0, receipt: null };
  const policy = nativeSupplyPolicy(state.config);
  return { state, deps: {
    isTestCharacter: async () => isTest,
    readIdentity: async () => ({ accountId: target.accountId, charId: target.characterId, name: target.name }),
    readConfig: async () => ({ config: clone(state.config), execution: { editable: true } }),
    readNative: async () => ({ controller: { charId: target.characterId, controller: 'SERVER_AGENT', revision: 1,
      liveStatus: { fresh: true, resident: true, revision: 1 } },
    ownership: { charId: target.characterId, accountId: target.accountId, targetRules: { supplyPolicy: policy } } }),
    readCommand: async () => null,
    store: { read: async () => clone(state.receipt), write: async (_t, value) => { state.receipt = clone(value); } },
    saveConfig: async (_a, body) => { state.saves++; return { config: body.config, execution: {} }; },
  } };
}

test('cr-supply route: no real player target, and a non-is_test target → 403 with no write', async () => {
  const targets = Object.entries(crSupply.CR_SUPPLY_TARGETS);
  assert.ok(targets.length > 0);
  for (const [, target] of targets) assert.notEqual(target.characterId, REAL_PLAYER.charId);
  for (const [role, target] of targets) {
    const { state, deps } = supplyDeps(target, false);
    const transport = crSupply.createCrSupplyConfigTestTransport(deps);
    const result = await transport.request({ method: 'POST', adminContext: { context: 'ADMIN_TRANSPORT',
      actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' }, body: { role, operation: 'PREPARE',
      requestId: randomUUID(), expectedRevision: state.config.revision, settings: { minAmount: 50, buy: { 501: 200 } } } });
    assert.equal(result.status, 403, role);
    assert.equal(state.saves, 0);
    assert.equal(state.receipt, null);
  }
});

test('generic test-fixture command on 150069 (is_test=0) → 403, no Native grant', async () => {
  const grants = [], wakes = [];
  const transport = createTestFixtureCommandTransport({
    sql: async statement => /is_test/.test(statement) ? `${REAL_PLAYER.accountId}\t0` : '',
    escapeSql: value => String(value).replaceAll("'", "''"), registry, audit: async () => {},
    nativeGrant: async grant => grants.push(grant), wake: cid => wakes.push(cid),
  });
  const result = await transport.submit({ accountId: REAL_PLAYER.accountId, characterId: REAL_PLAYER.charId,
    command: 'heal' }, { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin',
    authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() });
  assert.equal(result.status, 403);
  assert.deepEqual(grants, []);
  assert.deepEqual(wakes, []);
});

test('Access key cache: shared, bounded, no per-request network', async () => {
  need();
  let now = Date.now();
  const fetcher = certsFetch();
  const keys = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`, fetchImpl: fetcher.fetchImpl,
    clock: () => now });
  const verify = auth.createAccessJwtVerifier({ issuer: ISSUER, audiences: [AUD], keys, clock: () => now });
  const results = await Promise.all(Array.from({ length: 50 }, () => verify(jwt())));
  assert.ok(results.every(result => result.ok));
  for (let i = 0; i < 200; i++) assert.equal((await verify(jwt())).ok, true);
  assert.equal(fetcher.calls.length, 1, 'one fetch serves every request');
  assert.equal(fetcher.calls[0].url, `${ISSUER}/cdn-cgi/access/certs`);
  assert.equal(fetcher.calls[0].init.redirect, 'error');
  for (let i = 0; i < 50; i++) assert.equal((await verify(jwt(claims(), { kid: `unknown-${i}` }))).reason, 'unknown_key');
  assert.equal(fetcher.calls.length, 1, 'unknown kid refetch is rate-limited');
  now += 61_000;
  assert.equal((await verify(jwt(claims(), { kid: 'unknown-x' }))).reason, 'unknown_key');
  assert.equal(fetcher.calls.length, 2);
  now += 3_600_000;
  assert.equal((await verify(jwt(claims({ exp: now / 1000 + 600, iat: now / 1000, nbf: now / 1000 })))).ok, true);
  assert.equal(fetcher.calls.length, 3, 'refresh after refreshAfterMs');
});

test('Access key cache: failed refresh keeps keys until maxStale, then fails closed', async () => {
  need();
  let now = Date.now(), failing = false, calls = 0;
  const keys = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`, clock: () => now,
    fetchImpl: async () => { calls++; if (failing) throw new Error('offline'); return new Response(JSON.stringify({ keys: [jwk] })); } });
  const verify = auth.createAccessJwtVerifier({ issuer: ISSUER, audiences: [AUD], keys, clock: () => now });
  assert.equal((await verify(jwt())).ok, true);
  failing = true;
  now += 2 * 3_600_000;
  assert.equal((await verify(jwt(claims({ exp: now / 1000 + 600, iat: now / 1000, nbf: now / 1000 })))).ok, true);
  now += 23 * 3_600_000;
  assert.equal((await verify(jwt(claims({ exp: now / 1000 + 600, iat: now / 1000, nbf: now / 1000 })))).reason, 'unknown_key');
  assert.ok(calls <= 3);
});

test('Access key cache: response size and key count are capped', async () => {
  need();
  const big = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`,
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk], pad: 'x'.repeat(70_000) })) });
  assert.equal(await big.key('kid-1'), null);
  const many = Array.from({ length: 20 }, (_, i) => ({ ...jwk, kid: `kid-${i + 1}` }));
  const capped = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`,
    fetchImpl: certsFetch(many).fetchImpl });
  assert.ok(await capped.key('kid-1'));
  assert.equal(capped.stats().keys, 16);
  assert.equal(await capped.key('kid-20'), null);
});

test('verifier rejects oversize, HS256 and non-RS256 tokens before any key fetch', async () => {
  need();
  const fetcher = certsFetch();
  const keys = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`, fetchImpl: fetcher.fetchImpl });
  const verify = auth.createAccessJwtVerifier({ issuer: ISSUER, audiences: [AUD], keys });
  assert.equal((await verify(jwt(claims({ pad: 'x'.repeat(9000) })))).reason, 'malformed');
  assert.equal((await verify(jwt(claims(), { alg: 'HS256' }))).reason, 'algorithm');
  assert.equal((await verify(jwt(claims({ aud: OTHER_AUD })))).reason, 'audience');
  assert.equal((await verify(jwt(claims({ nbf: seconds() + 3600 })))).reason, 'not_yet_valid');
  assert.equal(fetcher.calls.length, 0);
  assert.equal((await verify(jwt(claims({ aud: AUD })))).ok, true);
});

test('Access key cache: a slow refresh never blocks a token whose kid is already cached', async () => {
  need();
  let now = Date.now(), release;
  const hung = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const keys = auth.createAccessKeyCache({ certsUrl: `${ISSUER}/cdn-cgi/access/certs`, clock: () => now,
    fetchImpl: async () => { calls++; if (calls > 1) await hung; return new Response(JSON.stringify({ keys: [jwk] })); } });
  const verify = auth.createAccessJwtVerifier({ issuer: ISSUER, audiences: [AUD], keys, clock: () => now });
  assert.equal((await verify(jwt())).ok, true);
  now += 3_600_001;
  const fresh = claims({ exp: now / 1000 + 600, iat: now / 1000, nbf: now / 1000 });
  const raced = await Promise.race([verify(jwt(fresh)),
    new Promise(resolve => setTimeout(() => resolve('BLOCKED_ON_REFRESH'), 300))]);
  release();
  assert.equal(raced?.ok, true, 'known kid answered from cache while the refresh runs');
  assert.equal(calls, 2, 'the stale cache still starts one background refresh');
});

test('admin static pages: case, trailing dot and double slash do not skip the identity check', async () => {
  const { dirname, extname, isAbsolute, join, normalize, relative, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const webRoot = join(root, 'ops/ro-stack/dashboard');
  const serve = identity => runInNewContext(region('function safeTarget(base, pathname) {', 'async function loadRathenaMapCache(') +
    region('async function serveFile(', 'async function serveMediaRange(') + '\nserveFile', {
    root, webRoot, publicRoot: join(root, 'public'), productionItemDropFile: () => null, readFile,
    normalize, join, relative, isAbsolute, extname, securityHeaders: {}, mime: { '.html': 'text/html' },
    isAdminSurfaceHost: () => false, adminActorFromRequest: () => identity,
    serveServiceEntryMedia: () => false, serveRuntimeMapField: async () => false,
    serveStaticContent: () => true, serveMediaRange: () => true,
  });
  const anonymous = serve(null), admin = serve('developer-admin');
  for (const path of ['/admin/server-ops.html', '/ADMIN/server-ops.html', '/Admin/server-ops.html',
    '/admin./server-ops.html', '//admin/server-ops.html', '/admin::$DATA/server-ops.html']) {
    assert.equal(await anonymous(path, {}, request('play.g8land.com')), false, path);
  }
  assert.equal(await admin('/admin/server-ops.html', {}, request('admin.g8land.com')), true);
});

// ---- Design v3 §2.0-2: tool routes take only direct loopback + local token + localhost Host ----

const TOOL_PATHS = ['/api/admin/test-fixture/command', `/api/admin/test-fixture/command/${randomUUID()}`,
  '/api/admin/test-fixture/m1-acceptance', `/api/admin/test-fixture/m1-acceptance/${randomUUID()}`,
  '/api/admin/test-fixture/cr-supply-config', '/api/admin/test-identity', '/api/admin/test-identity/purge',
  '/api/admin/test-identity/runs/abc/stream', '/api/admin/characters/150105/agent/fixture-navigation',
  '/api/admin/test-fixture/characters/150112/unload', '/api/admin/test-fixture/characters/150112/reload',
  `/api/admin/test-fixture/characters/150112/commands/${randomUUID()}`];
const HUMAN_PATHS = ['/api/admin/characters/150105/agent/recover', '/api/admin/support-sessions',
  '/api/admin/web-experience/observatory', '/api/admin/test-fixtures', '/api/admin/roster'];

test('tool routes: a valid Access JWT never passes; human recovery still takes it', async () => {
  const viaAccess = await admitted(request('admin.g8land.com', { tunnel: true, assertion: jwt() }));
  assert.equal(viaAccess.actor, 'CLOUDFLARE_ACCESS_EDGE');
  assert.equal(viaAccess.recovery?.authMethod, 'CLOUDFLARE_ACCESS_EDGE');
  assert.equal(viaAccess.fixture, null, 'tool context refuses CLOUDFLARE_ACCESS_EDGE');
  // The fixture context itself refuses a JWT identity even if a caller hands one over.
  const toolContext = crSupply.createAdminTestFixtureContext({ adminAuthFromRequest: () =>
    ({ actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' }) });
  assert.equal(toolContext({ headers: { host: 'localhost' } }), null);
});

test('local token: right token over direct loopback still needs a localhost Host (deny-only)', async () => {
  for (const host of ['play.g8land.com', 'admin.g8land.com', 'evil.example:8788', 'localhost.evil.example',
    '127.0.0.1.nip.io', 'localhost:8788@evil.example', '']) {
    const result = await admitted(request(host, { token: LOCAL_TOKEN }));
    assert.equal(result.fixture, null, `tool context refuses Host ${JSON.stringify(host)}`);
    // Review residual R2: a non-local Host is no identity on any route (Host refuses, never grants).
    assert.equal(result.recovery, null, host);
    assert.equal(result.actor, null, host);
  }
  for (const host of ['localhost', 'localhost:8788', '127.0.0.1', '127.0.0.1:8788', '[::1]:8788', 'LOCALHOST:8788']) {
    const result = await admitted(request(host, { token: LOCAL_TOKEN }));
    assert.equal(result.fixture?.authMethod, 'LOCAL_ADMIN_TOKEN', host);
  }
  denied(await admitted(request('localhost:8788', { token: LOCAL_TOKEN, tunnel: true })));
  denied(await admitted(request('localhost:8788', { token: 'wrong-token' })));
});

test('tool routes: every test-fixture / test-identity / fixture-navigation path is classified', () => {
  need();
  assert.equal(typeof auth.isAdminToolRoute, 'function');
  for (const path of TOOL_PATHS) assert.equal(auth.isAdminToolRoute(path), true, path);
  for (const path of HUMAN_PATHS) assert.equal(auth.isAdminToolRoute(path), false, path);
  // The dashboard entry refuses every tool path without the tool identity, after the JWT
  // is resolved and before any tool handler runs (future test-identity routes included).
  const handler = region('async function handleDashboardRequest(', 'const dashboardServer = createServer(');
  const gate = handler.indexOf('isAdminToolRoute(url.pathname) && !adminAuth.tool(request)');
  assert.ok(gate > 0, 'entry gate on isAdminToolRoute');
  assert.ok(handler.indexOf('await adminAuth.resolve(request)') < gate);
  assert.ok(gate < handler.indexOf('handleAdminFixtureNavigationRequest(url, request, response)'));
  assert.ok(gate < handler.indexOf('handleAdminTestFixtureCommand(url, request, response)'));
  assert.ok(gate < handler.indexOf('handleCrSupplyConfigTest(url, request, response)'));
  assert.ok(gate < handler.indexOf('handleAdminRescueRequest(url, request, response)'));
});

test('test-character lifecycle (unload/reload) is a tool route inside the rescue route', async () => {
  const { createAdminRescueRoute } = await import('../ops/ro-stack/dashboard/admin-rescue.mjs');
  const writes = [], output = [];
  const jwtAdmin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
  // Human context hands over a verified JWT; the tool context refuses it (as adminAuth.tool does).
  const route = createAdminRescueRoute({ sql: async statement => { if (/INSERT|UPDATE|DELETE/i.test(statement)) writes.push(statement);
    return /is_test/.test(statement) ? '2000999\t1' : ''; }, escapeSql: String, audit: async () => {}, store: {},
  wake: () => {}, resolveContext: () => jwtAdmin, resolveToolContext: () => null, originAllowed: () => true,
  requestBody: async () => ({ requestId: randomUUID() }), issueGrant: async () => {},
  json: (_r, status, body) => output.push({ status, body }) });
  const prior = process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = '1';
  try {
    for (const operation of ['unload', 'reload']) {
      assert.equal(await route(new URL(`https://admin.g8land.com/api/admin/test-fixture/characters/150112/${operation}`),
        { method: 'POST', headers: { host: 'admin.g8land.com' } }, {}), true);
      assert.equal(output.pop()?.status, 403, operation);
    }
  } finally {
    if (prior === undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
    else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = prior;
  }
  assert.deepEqual(writes, []);
  // The dashboard wires the lifecycle to the tool context and recovery to the human one.
  const wiring = region('const handleAdminRescueRequest = createAdminRescueRoute({', '\n});');
  assert.match(wiring, /resolveToolContext: adminTestFixtureTransportContext/);
  assert.match(wiring, /resolveContext: adminRecoveryTransportContext/);
});

function fixtureCommandHandler() {
  const transportCalls = [], output = [];
  const fakeTransport = () => ({
    submit: async (...args) => { transportCalls.push(['submit', ...args]); return { status: 202, body: {} }; },
    result: async (...args) => { transportCalls.push(['result', ...args]); return { status: 200, body: {} }; },
  });
  const wired = dashboardAuth({}, {
    source: '\n' + region('async function handleAdminTestFixtureCommand(', 'async function createSupportSession(')
      .replaceAll('import.meta.url', JSON.stringify(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url).href)),
    exports: 'handle: handleAdminTestFixtureCommand,',
    globals: { json: (_r, status, body) => output.push({ status, body }), fixtureTransportEnabled: () => true,
      readFile: async () => JSON.stringify(registry), createTestFixtureCommandTransport: fakeTransport,
      createM1AcceptanceFixtureTransport: fakeTransport, requestBody: async () => ({}), randomUUID, console, URL,
      sql: async () => '', escapeSql: String, recordRolloutEvent: async () => {},
      grantNativeTestFixtureCommand: async () => {}, notifyPersistentAgentCommand: () => {} },
  });
  return { wired, transportCalls, output };
}

test('GM result GET and M1 submit/result with a valid Access JWT → 403 before the transport', async () => {
  const routes = [['POST', '/api/admin/test-fixture/command'],
    ['GET', `/api/admin/test-fixture/command/${randomUUID()}?fixtureRole=TEST_SUPERUSER`],
    ['POST', '/api/admin/test-fixture/m1-acceptance'], ['GET', `/api/admin/test-fixture/m1-acceptance/${randomUUID()}`]];
  for (const [method, path] of routes) {
    const { wired, transportCalls, output } = fixtureCommandHandler();
    const url = new URL(`https://admin.g8land.com${path}`);
    for (const refused of [request('admin.g8land.com', { tunnel: true, assertion: jwt() }),
      request('play.g8land.com', { token: LOCAL_TOKEN })]) {
      refused.method = method;
      await wired.resolve(refused);
      assert.equal(await wired.handle(url, refused, {}), true);
      assert.equal(output.pop()?.status, 403, `${method} ${path} via ${refused.headers.host}`);
    }
    assert.equal(transportCalls.length, 0, path);
    const local = request('127.0.0.1:8788', { token: LOCAL_TOKEN });
    local.method = method;
    await wired.resolve(local);
    await wired.handle(url, local, {});
    assert.ok([200, 202].includes(output.pop()?.status), path);
    assert.equal(transportCalls.length, 1, path);
  }
});

test('fixture transports refuse CLOUDFLARE_ACCESS_EDGE themselves (defense in depth)', async () => {
  const access = { context: 'ADMIN_TRANSPORT', actorAdminId: 'CLOUDFLARE_ACCESS_EDGE',
    authMethod: 'CLOUDFLARE_ACCESS_EDGE', sessionId: randomUUID() };
  const grants = [];
  const transport = createTestFixtureCommandTransport({
    sql: async statement => /is_test/.test(statement) ? '2000164\t1' : '',
    escapeSql: value => String(value).replaceAll("'", "''"), registry, audit: async () => {},
    nativeGrant: async grant => grants.push(grant), wake: () => {},
  });
  const submitted = await transport.submit({ fixtureRole: 'TEST_SUPERUSER', command: 'heal' }, access);
  assert.equal(submitted.status, 403);
  assert.deepEqual(grants, []);
  const read = await transport.result(randomUUID(), 'TEST_SUPERUSER', access);
  assert.equal(read.status, 403);
  // CR supply: a JWT context never reaches a config read or write.
  const target = crSupply.CR_SUPPLY_TARGETS.TEST_PLAYER;
  const { state, deps } = supplyDeps(target, true);
  let reads = 0;
  const cr = crSupply.createCrSupplyConfigTestTransport({ ...deps,
    readConfig: async (...args) => { reads++; return deps.readConfig(...args); } });
  for (const method of ['GET', 'POST']) {
    const result = await cr.request({ method, adminContext: { context: 'ADMIN_TRANSPORT',
      actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' },
    body: method === 'GET' ? { role: 'TEST_PLAYER' } : { role: 'TEST_PLAYER', operation: 'PREPARE',
      requestId: randomUUID(), expectedRevision: state.config.revision, settings: { minAmount: 50, buy: { 501: 200 } } } });
    assert.equal(result.status, 403, method);
  }
  assert.equal(reads, 0);
  assert.equal(state.saves, 0);
});

test('M1 acceptance fixture on a non-is_test TEST_PLAYER row → 403, no Native grant', async () => {
  const { createM1AcceptanceFixtureTransport } = await import('../ops/ro-stack/test-fixture-command.mjs');
  const grants = [];
  const transport = createM1AcceptanceFixtureTransport({
    sql: async statement => /is_test/.test(statement) ? '2000163\t0\t5' : '',
    escapeSql: value => String(value).replaceAll("'", "''"), registry, audit: async () => {},
    nativeGrant: async grant => grants.push(grant), wake: () => {},
  });
  const result = await transport.submit({ profile: 'M1_FLY_SUPPLY_V1' }, { context: 'ADMIN_TRANSPORT',
    actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() });
  assert.equal(result.status, 403);
  assert.deepEqual(grants, []);
});

test('developer registration exemption: Host neither grants nor survives a tunnel (PR #273 item 7)', async () => {
  // Forged Admin Host: from a remote address, through the tunnel, or on a direct loopback
  // socket whose Host is not localhost (DNS rebinding) → no exemption.
  for (const req of [request('admin.g8land.com', { address: '192.0.2.1' }), request('admin.g8land.com', { tunnel: true }),
    request('admin.g8land.com'), request('play.g8land.com'), request('localhost:8788', { tunnel: true }),
    request('admin.g8land.com', { tunnel: true, assertion: 'x.y.z' }), request('play.g8land.com', { token: LOCAL_TOKEN })])
    assert.equal((await admitted(req)).registration, false, JSON.stringify(req.headers));
  // A really local request, the local admin token, or a verified Access JWT keep it.
  assert.equal((await admitted(request('localhost:8788'))).registration, true);
  assert.equal((await admitted(request('127.0.0.1:8788'))).registration, true);
  assert.equal((await admitted(request('localhost:8788', { token: LOCAL_TOKEN }))).registration, true);
  assert.equal((await admitted(request('admin.g8land.com', { tunnel: true, assertion: jwt() }))).registration, true);
  assert.doesNotMatch(region('function developerRegistrationAllowed(', '// First Google or Discord'),
    /isAdminSurfaceHost|headers\.host/);
});

// ---- Security review residual R1: the /api/admin entry is case-insensitive like the routes ----
// The route regexes behind the entry (rescue/recovery, support revoke, fixture results) carry
// /i, so /api/ADMIN/... reaches them; the entry must classify the same path the same way.

const MIXED_CASE_ADMIN = ['/api/ADMIN/characters/1/agent/stop', '/API/ADMIN/characters/1/agent/stop',
  '/Api/Admin/characters/1/rescue-state', `/api/Admin/support-sessions/${randomUUID()}/revoke`,
  '/api/aDmIn/roster', '/api/ADMIN', '/api/%61dmin/characters/1/agent/stop'];
function entryGate({ identity = null, blocked = false } = {}) {
  const handler = region('async function handleDashboardRequest(', 'const dashboardServer = createServer(');
  const from = handler.indexOf('    await adminAuth.resolve(request);');
  const to = handler.indexOf("    if (!url.pathname.startsWith('/api/')) {", from);
  assert.ok(from > 0 && to > from, 'dashboard entry region');
  const output = [];
  const run = runInNewContext(`(async (url, request, response) => {\n${handler.slice(from, to)}\nreturn 'PASSED_ENTRY'; })`, {
    adminAuth: { resolve: async () => identity, tool: () => null },
    petRouteDisabled: () => false, petsDisabledBody: {}, discordRouteHandler: async () => false,
    googleRouteHandler: async () => false, adminTokenGate: { isBlocked: () => blocked },
    clientAddress: r => r.socket.remoteAddress, adminActorFromRequest: () => identity,
    isAdminToolRoute: auth?.isAdminToolRoute, isAdminApiPath: auth?.isAdminApiPath,
    json: (_r, status, body) => { output.push({ status, body }); return 'RESPONDED'; },
  });
  return async (path, req = request('localhost:8788')) => {
    const result = await run(new URL(`http://localhost:8788${path}`), req, { setHeader() {} });
    return result === 'PASSED_ENTRY' ? result : output.pop();
  };
}

test('R1: isAdminApiPath normalizes case and percent-encoding before classifying', () => {
  need();
  assert.equal(typeof auth.isAdminApiPath, 'function');
  for (const path of [...MIXED_CASE_ADMIN, '/api/admin/support-sessions', ...TOOL_PATHS, ...HUMAN_PATHS])
    assert.equal(auth.isAdminApiPath(path), true, path);
  for (const path of ['/api/administrator', '/api/adminx/roster', '/api/state', '/admin/server-ops.html',
    '/api/support-session/revoke', '/api/account', '/xapi/admin/roster', '/api/%zz'])
    assert.equal(auth.isAdminApiPath(path), false, path);
  // The tool classification uses the same normalization (a stricter answer, never a looser one).
  assert.equal(auth.isAdminToolRoute('/api/%61dmin/test-fixture/command'), true);
  assert.equal(auth.isAdminToolRoute('/API/ADMIN/TEST-IDENTITY'), true);
});

test('R1: /api/ADMIN/... without identity → 403 at the entry, before any route handler', async () => {
  const anonymous = entryGate();
  for (const path of MIXED_CASE_ADMIN) {
    const result = await anonymous(path);
    assert.equal(result?.status, 403, path);
    assert.equal(result?.body?.error, 'admin_auth_required', path);
  }
  // A blocked token client is throttled on the mixed-case path too.
  const throttled = await entryGate({ blocked: true })('/API/ADMIN/characters/1/agent/stop',
    request('localhost:8788', { token: 'wrong-token' }));
  assert.equal(throttled?.status, 429);
  // With an identity the entry lets the human route through; tool paths still need the tool identity.
  const admin = entryGate({ identity: 'developer-admin' });
  assert.equal(await admin('/api/ADMIN/characters/1/agent/stop'), 'PASSED_ENTRY');
  assert.equal((await admin('/api/ADMIN/test-fixture/command'))?.status, 403);
});

test('R1: every /api/admin check in the entry uses the normalized classifier', () => {
  const handler = region('async function handleDashboardRequest(', 'const dashboardServer = createServer(');
  assert.equal(handler.includes("startsWith('/api/admin/')"), false, 'no case-sensitive /api/admin prefix check');
  const boundary = handler.indexOf("{ error: 'support_admin_boundary' }");
  assert.ok(boundary > 0);
  assert.match(handler.slice(handler.lastIndexOf('\n', handler.lastIndexOf('if (', boundary)), boundary),
    /isAdminApiPath\(url\.pathname\)/, 'support boundary uses isAdminApiPath');
  assert.match(handler, /isAdminApiPath\(url\.pathname\) && !adminRecoveryTransportContext\(request\)/);
});

// ---- Security review residual R2: Host is checked before the token gate ----

test('R2: a non-local Host has no identity and never counts a token failure', () => {
  need();
  const gate = createAdminTokenGate();
  const adminAuth = auth.createAdminAuth({ tokenGate: gate, clientAddress: r => r.socket.remoteAddress,
    localActor: () => 'developer-admin', localToken: () => LOCAL_TOKEN });
  // A DNS-rebound browser page reaches 127.0.0.1 with its own Host and keeps guessing.
  for (let i = 0; i < 25; i++)
    assert.equal(adminAuth.identity(request('rebound.evil.example:8788', { token: `wrong-${i}` })), null);
  assert.equal(gate.isBlocked('127.0.0.1'), false, 'rebound Host failures are not counted');
  assert.equal(adminAuth.identity(request('rebound.evil.example:8788', { token: LOCAL_TOKEN })), null,
    'right token with a non-local Host is still no identity');
  assert.equal(adminAuth.identity(request('127.0.0.1:8788', { token: LOCAL_TOKEN }))?.authMethod, 'LOCAL_ADMIN_TOKEN');
  // A local Host still counts failures: the lockout keeps working for real guesses.
  for (let i = 0; i < 10; i++) adminAuth.identity(request('localhost:8788', { token: `wrong-local-${i}` }));
  assert.equal(gate.isBlocked('127.0.0.1'), true);
  assert.equal(adminAuth.identity(request('localhost:8788', { token: LOCAL_TOKEN })), null, 'locked out');
});

// ---- Security review residual R3: is_test never comes from an account name ----

class CodedHttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '') {
    super(message);
    Object.assign(this, { statusCode, retryAfter, publicCode });
  }
}
const reservedGuard = await import('../ops/ro-stack/reserved-name-guard.mjs').catch(() => ({}));
function registerHarness() {
  const patterns = region('const accountPattern =', 'const jobQuestAdapters =');
  const body = region('async function loginOrRegister(', 'async function serializedLoginOrRegister(');
  const statements = [];
  let created = false;
  const sql = async statement => {
    statements.push(statement);
    if (/^SELECT l\.account_id/.test(statement)) return created ? '1002\tgamepass\tM\t0\tNULL\tNULL' : '';
    if (/^INSERT INTO login/.test(statement)) created = true;
    return '';
  };
  const run = runInNewContext(`${patterns}\n${body}\nloginOrRegister`, {
    sql, HttpError: CodedHttpError, Buffer, passwordAccountRejection: () => null, passwordLoginEnabled: true,
    escapeSql: value => String(value).replace(/'/g, "''"),
    assertRegistrationAllowed: async () => { statements.push('RATE_GATE'); },
    internalGamePassword: () => 'gamepass', createWebPassword: async () => {},
    webPasswordDigest: async () => Buffer.alloc(0), timingSafeEqual: (a, b) => a.equals(b),
    randomBytes: () => Buffer.alloc(32, 7), tokenHash: () => 'hash', console, ...reservedGuard,
  });
  return { statements, run };
}
const flagValue = statements => statements.find(s => /INSERT IGNORE INTO web_account_flags/.test(s))
  ?.match(/VALUES \(\d+,(\d+),/)?.[1];

test('R3: public and local registration of jobtest_/gate2_ names never writes is_test=1', async () => {
  for (const [username, developer] of [['jobtest_x', false], ['gate2_x', false], ['JOBTEST_y', false],
    ['Gate2_02', false], ['jobtest_dev1', true], ['gate2_r1', true]]) {
    const { statements, run } = registerHarness();
    const outcome = await run(username, 'Password1!', 'M', developer ? '127.0.0.1' : '198.51.100.7', developer,
      'Password1!').then(value => ({ value }), error => ({ error }));
    const flag = flagValue(statements);
    assert.notEqual(flag, '1', `${username} must not become is_test`);
    // Either the name is refused before any write (PR #273 reserved names), or it is created as is_test=0.
    if (outcome.error) assert.equal(statements.some(s => /^INSERT/.test(s)), false, username);
    else assert.equal(flag, '0', username);
  }
});

test('R3: public jobtest_x is refused as a reserved name (PR #273 rule)', {
  skip: typeof reservedGuard.reservedNameHit !== 'function' && 'reserved-name-guard.mjs arrives with PR #273',
}, async () => {
  const { statements, run } = registerHarness();
  await assert.rejects(run('jobtest_x', 'Password1!', 'M', '198.51.100.7', false, 'Password1!'),
    error => error.statusCode === 400 && error.publicCode === 'RESERVED_NAME');
  assert.equal(statements.some(s => /^INSERT/.test(s)), false);
});

test('R3: no server path writes is_test=1 (no name prefix, no startup backfill)', async () => {
  const { readdir } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const opsRoot = fileURLToPath(new URL('../ops/ro-stack/', import.meta.url));
  const files = [];
  const walk = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!['tests', 'node_modules', '.local'].includes(entry.name)) await walk(join(dir, entry.name));
      } else if (/\.(?:mjs|js|cjs)$/.test(entry.name)) files.push(join(dir, entry.name));
    }
  };
  await walk(opsRoot);
  let writes = 0;
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const match of text.matchAll(/INSERT[^;`]*?web_account_flags\s*\(account_id,is_test,updated_at\)\s*(VALUES\s*\(([^,]*),([^,]*),|SELECT\s+([^,]*),([^,]*),)/g)) {
      writes++;
      assert.equal(match[1].startsWith('VALUES'), true, `${file}: is_test written from a SELECT (backfill)`);
      assert.equal(match[3].trim(), '0', `${file}: is_test value ${match[3]}`);
    }
    assert.doesNotMatch(text, /UPDATE\s+web_account_flags[^;]*is_test\s*=\s*1/, file);
    assert.doesNotMatch(text, /REGEXP\s+'\^\(jobtest_\|gate2_\)'/, file);
  }
  assert.ok(writes >= 2, 'registration and OAuth flag writes were scanned');
  assert.equal(dashboard.includes('automatedTestAccountPattern'), false);
});

test('R3: scripts that register brand-new prefixed accounts refuse the canonical dashboard', async () => {
  const guard = await import('./lib/test-registration-origin.mjs').catch(() => null);
  assert.ok(guard, 'scripts/lib/test-registration-origin.mjs must exist');
  for (const origin of ['http://127.0.0.1:8788', 'http://localhost:8788', 'https://play.g8land.com',
    'http://192.0.2.10:18788', 'not a url', undefined])
    assert.throws(() => guard.assertIsolatedRegistrationOrigin(origin), /test-identity|隔離/, String(origin));
  assert.equal(guard.assertIsolatedRegistrationOrigin('http://127.0.0.1:18788'), 'http://127.0.0.1:18788');
  for (const script of ['test-renewal-onboarding.mjs', 'test-onboarding-recovery-ui.mjs', 'test-registration-abuse.mjs']) {
    const text = await readFile(new URL(script, import.meta.url), 'utf8');
    assert.match(text, /assertIsolatedRegistrationOrigin\(origin\)/, script);
  }
});

// ---- Testtool design v3 §2.1-3: GM follows the canonical registry's allowed/forbidden use ----

test('GM fixture on canonical TEST_PLAYER 150105 → 403 protected_identity; TEST_SUPERUSER still allowed', async () => {
  const { normalizeTestFixtureCommand } = await import('../ops/ro-stack/test-fixture-command.mjs');
  const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN',
    sessionId: randomUUID() };
  for (const body of [{ fixtureRole: 'TEST_PLAYER', command: 'heal' },
    { accountId: 2000163, characterId: 150105, command: 'item', arguments: '512 1' },
    { accountId: 2000163, characterId: 150999, command: 'heal' }, { accountId: 2000999, characterId: 150105, command: 'heal' }]) {
    const result = normalizeTestFixtureCommand(body, registry, admin, randomUUID());
    assert.equal(result.ok, false, JSON.stringify(body));
    assert.equal(result.status, 403, JSON.stringify(body));
    assert.equal(result.error, 'protected_identity', JSON.stringify(body));
  }
  assert.equal(normalizeTestFixtureCommand({ fixtureRole: 'TEST_SUPERUSER', command: 'heal' }, registry, admin,
    randomUUID()).ok, true);
  // A non-canonical is_test identity (G8L-232 test character) is decided by the is_test re-check.
  assert.equal(normalizeTestFixtureCommand({ accountId: 2000171, characterId: 150112, command: 'heal' }, registry,
    admin, randomUUID()).ok, true);
  // Registry rule, not a hard-coded id: any entry whose forbiddenUse lists "GM fixture setup" is refused.
  const other = { identities: [{ logicalRole: 'TEST_SUPERUSER', accountId: 7, characterId: 8, testFlag: true,
    allowedUse: ['test-only setup'], forbiddenUse: ['GM fixture setup'] }] };
  assert.equal(normalizeTestFixtureCommand({ fixtureRole: 'TEST_SUPERUSER', command: 'heal' }, other, admin,
    randomUUID()).error, 'protected_identity');
});

test('GM transport: TEST_PLAYER submit → 403 with no SQL eligibility read, no grant, no wake', async () => {
  const statements = [], grants = [], wakes = [];
  const transport = createTestFixtureCommandTransport({
    sql: async statement => { statements.push(statement); return /is_test/.test(statement) ? '2000163\t1' : ''; },
    escapeSql: value => String(value).replaceAll("'", "''"), registry, audit: async () => {},
    nativeGrant: async grant => grants.push(grant), wake: cid => wakes.push(cid),
  });
  const result = await transport.submit({ fixtureRole: 'TEST_PLAYER', command: 'heal' }, { context: 'ADMIN_TRANSPORT',
    actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, 'protected_identity');
  assert.deepEqual(statements, []);
  assert.deepEqual(grants, []);
  assert.deepEqual(wakes, []);
});
