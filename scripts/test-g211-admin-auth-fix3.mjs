// G8L-211 PR #271 re-review (rv-271-r2) MINORs, fixed in the same PR:
// 1. canonical TEST_PLAYER 150105 is refused on every GM / CR / lifecycle path, and an empty or
//    unreadable identity registry fails closed (refuse) instead of admitting everything;
// 2. every script that registers prefixed accounts through /api/account is in the inventory
//    and refuses the canonical dashboard (test-multiplayer-demo.mjs was missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeTestFixtureCommand, createTestFixtureCommandTransport, canonicalGmForbidden }
  from '../ops/ro-stack/test-fixture-command.mjs';
import { createTestCharacterLifecycleRoute } from '../ops/ro-stack/dashboard/test-character-lifecycle.mjs';
import { createCrSupplyConfigTestTransport, CR_SUPPLY_TARGETS } from '../ops/ro-stack/cr-supply-config-test.mjs';

const registry = JSON.parse(await readFile(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));
const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN',
  sessionId: randomUUID() };
const escapeSql = value => String(value).replaceAll("'", "''");
const EMPTY_REGISTRIES = [undefined, null, {}, { identities: [] }, { identities: null }, { identities: 'x' },
  { identities: [null, 7, {}] }, []];
const BODIES_150105 = [{ fixtureRole: 'TEST_PLAYER', command: 'heal' },
  { accountId: 2000163, characterId: 150105, command: 'heal' }];

// ---- 1a. fail closed: an empty / malformed registry never admits a GM fixture command ----

test('GM: empty or malformed registry refuses every identity (fail closed), incl. 150105', () => {
  for (const bad of EMPTY_REGISTRIES) {
    for (const body of [...BODIES_150105, { accountId: 2000171, characterId: 150112, command: 'heal' },
      { fixtureRole: 'TEST_SUPERUSER', command: 'heal' }]) {
      const result = normalizeTestFixtureCommand(body, bad, admin, randomUUID());
      assert.equal(result.ok, false, `${JSON.stringify(bad)} ${JSON.stringify(body)}`);
      assert.equal(result.status, 403);
    }
    assert.equal(canonicalGmForbidden(bad, { accountId: 2000163, charId: 150105 }), true);
    assert.equal(canonicalGmForbidden(bad, { accountId: 2000171, charId: 150112 }), true);
  }
});

test('GM: 150105 is refused even when the registry entry lost its forbiddenUse (built-in floor)', () => {
  const stripped = { identities: [
    { logicalRole: 'TEST_PLAYER', accountId: 2000163, characterId: 150105, testFlag: true, forbiddenUse: [] },
    { logicalRole: 'TEST_SUPERUSER', accountId: 2000164, characterId: 150106, testFlag: true, forbiddenUse: [] }] };
  for (const body of [...BODIES_150105, { accountId: 2000163, characterId: 150999, command: 'heal' },
    { accountId: 2000999, characterId: 150105, command: 'heal' }]) {
    const result = normalizeTestFixtureCommand(body, stripped, admin, randomUUID());
    assert.equal(result.error, 'protected_identity', JSON.stringify(body));
  }
  assert.equal(normalizeTestFixtureCommand({ fixtureRole: 'TEST_SUPERUSER', command: 'heal' }, stripped, admin,
    randomUUID()).ok, true);
});

test('GM: real registry still allows TEST_SUPERUSER 150106 and a non-canonical is_test character', () => {
  for (const body of [{ fixtureRole: 'TEST_SUPERUSER', command: 'heal' },
    { accountId: 2000171, characterId: 150112, command: 'heal' }])
    assert.equal(normalizeTestFixtureCommand(body, registry, admin, randomUUID()).ok, true, JSON.stringify(body));
});

test('GM result lookup: 150105 → 403, nothing read', async () => {
  const statements = [];
  const transport = createTestFixtureCommandTransport({ sql: async s => { statements.push(s); return ''; },
    escapeSql, registry, audit: async () => {}, nativeGrant: async () => {} });
  for (const role of ['TEST_PLAYER', 'TEST_ACCOUNT_2000163_150105']) {
    const result = await transport.result(randomUUID(), role, admin);
    assert.equal(result.status, 403, role);
  }
  assert.deepEqual(statements, []);
});

// ---- 1b. lifecycle: real registry, 150105 refused before any SQL ----

function lifecycle({ loadRegistry, rows = '2000171\t1' } = {}) {
  const statements = [], grants = [], wakes = [], replies = [];
  const route = createTestCharacterLifecycleRoute({
    sql: async statement => { statements.push(statement); return /FROM `char`/.test(statement) ? rows : ''; },
    escapeSql, resolveContext: () => ({ ...admin }), originAllowed: () => true,
    requestBody: async () => ({}), json: (_response, status, body) => replies.push({ status, body }),
    issueGrant: async grant => grants.push(grant), wake: cid => wakes.push(cid), loadRegistry });
  const call = (charId, tail, method = 'POST') => route(new URL(`http://localhost/api/admin/test-fixture/characters/${charId}/${tail}`),
    { method, headers: {} }, {});
  return { statements, grants, wakes, replies, call };
}
const withTransportEnabled = async work => {
  const previous = process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = '1';
  try { return await work(); }
  finally { if (previous === undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED; else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = previous; }
};

test('lifecycle: 150105 unload/reload/result → 403 for every registry state; no SQL, grant or wake', async () => {
  await withTransportEnabled(async () => {
    const loaders = [async () => registry, async () => ({}), async () => ({ identities: [] }), undefined,
      async () => { throw new Error('ENOENT'); }, async () => null];
    for (const loadRegistry of loaders) {
      for (const [tail, method] of [['unload', 'POST'], ['reload', 'POST'], [`commands/${randomUUID()}`, 'GET']]) {
        const h = lifecycle({ loadRegistry, rows: '2000163\t1' });
        await h.call(150105, tail, method);
        assert.equal(h.replies.length, 1, `${tail}`);
        assert.ok([403, 503].includes(h.replies[0].status) && h.replies[0].status !== 200, `${tail} ${h.replies[0].status}`);
        assert.equal(h.replies[0].status, 403, `${tail} must be 403, was ${h.replies[0].status}`);
        assert.deepEqual(h.statements, [], `${tail} ran SQL`);
        assert.deepEqual(h.grants, []); assert.deepEqual(h.wakes, []);
      }
    }
  });
});

test('lifecycle: empty or unreadable registry refuses every character (fail closed)', async () => {
  await withTransportEnabled(async () => {
    for (const loadRegistry of [async () => ({}), async () => ({ identities: [] }),
      async () => { throw new Error('ENOENT'); }, undefined]) {
      const h = lifecycle({ loadRegistry });
      await h.call(150112, 'unload');
      assert.notEqual(h.replies[0].status, 202, 'no command admitted');
      assert.ok(h.replies[0].status >= 400, String(h.replies[0].status));
      assert.deepEqual(h.grants, []); assert.deepEqual(h.wakes, []);
      assert.equal(h.statements.some(s => /persistent_agent_command/.test(s)), false);
    }
  });
});

test('lifecycle: with the real registry a non-canonical is_test character is still admitted', async () => {
  await withTransportEnabled(async () => {
    const h = lifecycle({ loadRegistry: async () => registry });
    await h.call(150112, 'unload');
    // Admitted past the identity gates: it reaches the Native ledger (not resident here) instead of 403.
    assert.equal(h.replies[0].status, 409);
    assert.equal(h.replies[0].body.state, 'TARGET_NOT_RESIDENT');
  });
});

// ---- 1c. CR: the canonical TEST_PLAYER is never a target ----

function crTransport(extra = {}) {
  const calls = [];
  const spy = name => async () => { calls.push(name); return { config: {}, execution: { editable: true } }; };
  const transport = createCrSupplyConfigTestTransport({ isTestCharacter: async () => { calls.push('isTest'); return true; },
    readIdentity: async () => { calls.push('identity'); return { accountId: 2000163, charId: 150105 }; },
    readConfig: spy('readConfig'), saveConfig: spy('saveConfig'), readNative: spy('readNative'),
    readCommand: spy('readCommand'), store: { read: async () => { calls.push('storeRead'); return null; },
      write: async () => { calls.push('storeWrite'); } }, ...extra });
  return { calls, transport };
}

test('CR: TEST_PLAYER 150105 → 403 protected_identity on GET and POST; nothing read or written', async () => {
  const local = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
  for (const [method, body] of [['GET', { role: 'TEST_PLAYER' }], ['POST', { role: 'TEST_PLAYER', operation: 'PREPARE',
    requestId: randomUUID(), expectedRevision: 1, settings: { minAmount: 50, buy: { 501: 200 } } }]]) {
    const { calls, transport } = crTransport();
    const result = await transport.request({ method, body, adminContext: local });
    assert.equal(result.status, 403, method);
    assert.equal(result.body.error, 'protected_identity', method);
    assert.deepEqual(calls, [], `${method} touched ${calls}`);
  }
});

test('CR: injecting another target table cannot reach account 2000163 or character 150105', async () => {
  const local = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
  for (const target of [{ accountId: 2000163, characterId: 150105 }, { accountId: 2000163, characterId: 150999 },
    { accountId: 2000999, characterId: 150105 }]) {
    const { calls, transport } = crTransport({ targets: { TEST_PLAYER: target } });
    const result = await transport.request({ method: 'GET', body: { role: 'TEST_PLAYER' }, adminContext: local });
    assert.equal(result.status, 403, JSON.stringify(target));
    assert.deepEqual(calls, []);
  }
  assert.equal(CR_SUPPLY_TARGETS.TEST_PLAYER.characterId, 150105);
});

// ---- 2. registration-script inventory: every script that registers prefixed accounts is guarded ----

const scriptsRoot = fileURLToPath(new URL('./', import.meta.url));
const SELF = new Set(['test-g211-admin-auth-residual.mjs', 'test-g211-admin-auth-fix3.mjs']);

test('inventory: every script that registers gate2_/jobtest_ accounts guards the origin first', async () => {
  const names = (await readdir(scriptsRoot)).filter(name => /\.mjs$/.test(name) && !SELF.has(name));
  const registering = [];
  for (const name of names) {
    const text = await readFile(join(scriptsRoot, name), 'utf8');
    if (!/\/api\/account['"`]/.test(text) || !/\b(?:gate2_|jobtest_)/.test(text)) continue;
    registering.push(name);
    const guard = text.search(/assertIsolatedRegistrationOrigin\(origin\)/);
    assert.ok(guard >= 0, `${name} registers prefixed accounts without assertIsolatedRegistrationOrigin(origin)`);
    assert.match(text, /import \{ assertIsolatedRegistrationOrigin \} from '\.\/lib\/test-registration-origin\.mjs'/, name);
    const firstUse = text.search(/\bfetch\(|\bmkdir\(|\/api\/account['"`]/);
    assert.ok(guard < firstUse, `${name}: guard must run before the first request or file write`);
  }
  assert.ok(registering.includes('test-multiplayer-demo.mjs'), 'multiplayer demo is in the inventory');
  assert.ok(registering.length >= 13, `inventory too small: ${registering.length}`);
});

test('test-multiplayer-demo refuses the canonical origin before writing anything', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'mpdemo-'));
  try {
    const script = fileURLToPath(new URL('./test-multiplayer-demo.mjs', import.meta.url));
    // Never a reachable origin: before the guard existed this script would register accounts there.
    // 192.0.2.0/24 is TEST-NET-1 (unroutable); the canonical 8788 itself is covered by the guard unit test.
    for (const origin of ['http://192.0.2.10:18788', 'http://198.51.100.7:8788']) {
      const run = spawnSync(process.execPath, ['--max-old-space-size=256', script],
        { cwd, env: { ...process.env, RO_DEMO_ORIGIN: origin }, encoding: 'utf8', timeout: 8000 });
      assert.notEqual(run.status, 0, origin);
      assert.match(`${run.stderr}${run.stdout}`, /隔離|test-identity/, origin);
    }
    await assert.rejects(stat(join(cwd, '.local')), { code: 'ENOENT' });
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
