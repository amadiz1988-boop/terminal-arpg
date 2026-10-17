// G8L-211 PR #271 security review residual risks (rv-271-sec REPORT.md), fixed in the same PR:
// R1 the /api/admin entry classifies paths case-insensitively like the /i routes behind it;
// R2 the local token is checked only after a localhost Host (no failure counted otherwise);
// R3 is_test never comes from an account name prefix; and testtool design v3 §2.1-3: the
// canonical TEST_PLAYER (150105) never takes GM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createAdminTokenGate } from '../ops/ro-stack/web-auth-throttle.mjs';
import { createTestFixtureCommandTransport } from '../ops/ro-stack/test-fixture-command.mjs';

const auth = await import('../ops/ro-stack/admin-access-auth.mjs').catch(() => null);
const need = () => assert.ok(auth, 'ops/ro-stack/admin-access-auth.mjs must exist');
const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const registry = JSON.parse(await readFile(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));
const LOCAL_TOKEN = 'unit-test-local-token';
function request(host, { token, address = '127.0.0.1' } = {}) {
  return { headers: { host, ...(token ? { 'x-ro-local-admin-token': token } : {}) }, socket: { remoteAddress: address } };
}
function region(start, end) {
  const from = dashboard.indexOf(start), to = dashboard.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `dashboard region ${start}`);
  return dashboard.slice(from, to);
}
const TOOL_PATHS = ['/api/admin/test-fixture/command', '/api/admin/test-fixture/cr-supply-config',
  '/api/admin/test-identity', '/api/admin/characters/150105/agent/fixture-navigation',
  '/api/admin/test-fixture/characters/150112/unload'];
const HUMAN_PATHS = ['/api/admin/characters/150105/agent/recover', '/api/admin/support-sessions', '/api/admin/roster'];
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
