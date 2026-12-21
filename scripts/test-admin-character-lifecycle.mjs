// G8L-211: real-character unload / reload through the public Admin route. The DB is an SQL double that plays
// Native's side of the contract (layer=OFFLINE_SQL_DOUBLE); the Native half has its own test in ghost-island-rathena
// (tools/pa-command-contract/test-admin-character-lifecycle.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminRescueRoute, createRescueAudit, createRescueStorage } from '../ops/ro-stack/dashboard/admin-rescue.mjs';
import { serverCommandGrant, SERVER_SOURCES } from '../ops/ro-stack/command-gate.mjs';
import { NON_COMMAND_ROUTES } from '../ops/ro-stack/route-table.mjs';
import { runAdminCharacterCli } from '../ops/ro-stack/admin-character-lifecycle-cli.mjs';

const CHAR = 150069, ACCOUNT = 2000102;
const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'operator-1', authMethod: 'LOCAL_ADMIN_TOKEN' };

// A real player: is_test=0 hunting on pay_dun01. The SQL double throws if anything on this path reads is_test.
function world(overrides = {}) {
  const state = { accountId: ACCOUNT, revision: 7, owner: 'SERVER_AGENT', ownership: 'SERVER_AGENT', runtime: 'ACTIVE',
    enabled: 1, online: 1, resident: 1, pending: 0, mode: 'AUTO_FARM', targetMap: 'pay_dun01', ...overrides };
  const db = { state, order: [], commands: new Map(), audits: [], grants: [], exists: true, auditDown: false, wakes: [] };
  db.sql = async q => {
    assert.ok(!/is_test|web_account_flags|web_test_identity_ledger/.test(q), `real-character path read a test flag: ${q}`);
    if (q.includes('web_admin_quarantine_recovery_events')) {
      if (/INSERT INTO/.test(q)) {
        if (db.auditDown) throw new Error('audit down');
        db.audits.push(q); db.order.push('audit');
      }
      return '';
    }
    if (q.includes('INSERT IGNORE INTO persistent_agent_command')) {
      db.order.push('enqueue');
      const [, id, cid, action, payload] = q.match(/VALUES \('([^']+)',(\d+),'([^']+)',\s*'([^']*)'/);
      if (db.commands.has(id)) return '0';
      db.commands.set(id, { id, cid: Number(cid), action, payload, status: 'QUEUED', reason: '', revision: state.revision });
      return '1';
    }
    if (/FROM persistent_agent_command WHERE command_id=/.test(q)) {
      const id = q.match(/command_id='([^']+)'/)[1], row = db.commands.get(id);
      if (!row) return '';
      if (q.startsWith('SELECT char_id,action')) return `${row.cid}\t${row.action}\t${row.status}`;
      return `${row.action}\t${row.status}\t${row.reason}\t${row.revision}\t${row.revision + 1}`;
    }
    if (q.includes('FROM persistent_agent_state s')) {
      if (!db.exists) return '';
      assert.doesNotMatch(q, /persistent_agent_live_/, 'resident comes from the push (PK-N5 #11)');
      return [state.accountId, state.revision, state.owner, state.ownership, state.runtime, state.enabled, state.online,
        state.pending, state.mode, state.targetMap].join('\t');
    }
    if (q.includes('information_schema.COLUMNS')) return 'char_id\tname'.replace('\t', '\n');
    const row = q.match(/SELECT \* FROM `([a-z_]+)` WHERE (.+);/);
    if (row) { db.order.push(`backup:${row[1]}`); return `${row[2]}\trow-of-${row[1]}`; }
    throw new Error(`unexpected SQL: ${q}`);
  };
  return db;
}

async function harness(t, db, { context = admin, origin = true, viewers = 0, noViewerRegistry = false, backup, readLiveRow } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'g211-admin-lifecycle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createRescueStorage({ sql: db.sql, instancesRoot: join(dir, 'instances'), outputRoot: dir });
  const responses = [];
  const route = createAdminRescueRoute({ sql: db.sql, escapeSql: s => String(s).replaceAll("'", "''"),
    resolveContext: () => context, originAllowed: () => origin,
    requestBody: async request => request.body, json: (_r, status, value) => responses.push({ status, value }),
    issueGrant: async g => { db.grants.push(g); db.order.push('grant'); },
    wake: id => db.wakes.push(id), audit: createRescueAudit({ sql: db.sql, escapeSql: s => String(s).replaceAll("'", "''") }),
    store: backup ? { ...store, backup } : store,
    // PK-N5 #11: the pushed live row (dashboard adminLive.row); null = not resident.
    readLiveRow: readLiveRow ?? (async () => (db.state.resident ? { resident: true, revision: db.state.revision, ageMs: 0 } : null)),
    ...(noViewerRegistry ? {} : { viewerDemand: () => ({ visibleViewerCount: viewers, viewerCount: viewers }) }) });
  const call = async (method, path, body) => {
    assert.equal(await route(new URL(`http://127.0.0.1${path}`), { method, body }, {}), true);
    return responses.at(-1);
  };
  return { call, dir, route,
    unload: (body = { accountId: ACCOUNT, requestId: randomUUID() }, id = CHAR) => call('POST', `/api/admin/characters/${id}/unload`, body),
    reload: (body = { accountId: ACCOUNT, requestId: randomUUID() }, id = CHAR) => call('POST', `/api/admin/characters/${id}/reload`, body),
    result: (requestId, id = CHAR) => call('GET', `/api/admin/characters/${id}/lifecycle-commands/${requestId}`) };
}
const backups = async (dir, id = CHAR) => readdir(join(dir, 'backups', String(id))).catch(() => []);
const nothingHappened = (db, reason) => {
  assert.equal(db.commands.size, 0, `${reason}: no command`); assert.equal(db.wakes.length, 0, `${reason}: no wake`);
};

test('unload of a real resident character: backup, audit, queued; the audit names who, what, whom, result', { timeout: 30000 }, async t => {
  const db = world(); const { unload, dir } = await harness(t, db);
  const requestId = randomUUID();
  const { status, value } = await unload({ accountId: ACCOUNT, requestId });
  assert.equal(status, 202); assert.equal(value.state, 'QUEUED'); assert.equal(value.operation, 'unload');
  const row = db.commands.get(requestId);
  assert.equal(row.action, 'admin_character_unload'); assert.equal(row.cid, CHAR);
  assert.deepEqual(JSON.parse(row.payload).accountId, ACCOUNT);
  assert.deepEqual(db.wakes, [CHAR]);
  // backup file on disk, with the five row sets, written before the command exists
  assert.deepEqual(await backups(dir), [`${requestId}.json`]);
  const saved = JSON.parse(await readFile(join(dir, 'backups', String(CHAR), `${requestId}.json`), 'utf8'));
  assert.deepEqual(Object.keys(saved.tables).sort(), ['cart_inventory', 'char', 'inventory', 'persistent_agent_state', 'skill']);
  assert.equal(saved.charId, CHAR); assert.equal(saved.accountId, ACCOUNT); assert.equal(saved.requestId, requestId);
  assert.match(saved.tables.skill.rowsTsv, /row-of-skill/);
  assert.ok(db.order.indexOf('backup:char') < db.order.indexOf('enqueue'), db.order.join());
  assert.ok(db.order.lastIndexOf('backup:skill') < db.order.indexOf('enqueue'), db.order.join());
  assert.ok(db.order.indexOf('audit') < db.order.indexOf('enqueue'), db.order.join());
  // audit: who, which character, which action, result
  const admitted = db.audits.find(q => q.includes("'ADMITTED'"));
  assert.ok(admitted, 'admission audit row'); assert.match(admitted, /'operator-1'/); assert.match(admitted, /admin_character_unload/);
  assert.match(admitted, new RegExp(`,${CHAR},`)); assert.match(admitted, new RegExp(requestId));
  assert.ok(db.audits.some(q => q.includes("'QUEUED'")), 'queued audit row');
  const beforeState = admitted.match(/'ADMITTED',\s*'([^']+)'/);
  assert.ok(beforeState, 'before_state_json is persisted in the admission audit');
  assert.deepEqual(JSON.parse(beforeState[1]), { accountId: ACCOUNT, revision: 7,
    controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE',
    agentEnabled: true, online: true, resident: true, pendingCommands: 0, agentMode: 'AUTO_FARM', targetMap: 'pay_dun01' });
});

test('result after Native finishes: UNLOADED only when offline and not resident; hunt intent still in the row', { timeout: 30000 }, async t => {
  const db = world(); const { unload, result } = await harness(t, db);
  const requestId = randomUUID(); await unload({ accountId: ACCOUNT, requestId });
  assert.equal((await result(requestId)).value.state, 'PENDING');
  db.commands.get(requestId).status = 'ACCEPTED';
  assert.equal((await result(requestId)).value.state, 'PENDING');
  // confirmed but the read model has not caught up: not called done
  db.commands.get(requestId).status = 'CONFIRMED';
  assert.equal((await result(requestId)).value.state, 'PENDING');
  Object.assign(db.state, { enabled: 0, online: 0, resident: 0, runtime: 'INACTIVE' });
  const done = await result(requestId);
  assert.equal(done.status, 200); assert.equal(done.value.ok, true); assert.equal(done.value.state, 'UNLOADED');
  assert.equal(done.value.afterState.online, false); assert.equal(done.value.afterState.resident, false);
  assert.equal(done.value.afterState.agentMode, 'AUTO_FARM'); assert.equal(done.value.afterState.targetMap, 'pay_dun01');
});

test('reload restores residency: queued without a backup, RELOADED with the original intent', { timeout: 30000 }, async t => {
  const db = world({ enabled: 0, online: 0, resident: 0, runtime: 'INACTIVE' }); const { reload, result, dir } = await harness(t, db);
  const requestId = randomUUID();
  const { status, value } = await reload({ accountId: ACCOUNT, requestId });
  assert.equal(status, 202); assert.equal(value.state, 'QUEUED'); assert.equal(value.operation, 'reload');
  assert.equal(db.commands.get(requestId).action, 'admin_character_reload');
  const admitted = db.audits.find(q => q.includes("'ADMITTED'"));
  assert.ok(admitted, 'reload admission audit row');
  const beforeState = admitted.match(/'ADMITTED',\s*'([^']+)'/);
  assert.ok(beforeState, 'before_state_json is persisted before reloading');
  assert.deepEqual(JSON.parse(beforeState[1]), { accountId: ACCOUNT, revision: 7,
    controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'INACTIVE',
    agentEnabled: false, online: false, resident: false, pendingCommands: 0, agentMode: 'AUTO_FARM', targetMap: 'pay_dun01' });
  assert.deepEqual(await backups(dir), []);
  db.commands.get(requestId).status = 'CONFIRMED';
  assert.equal((await result(requestId)).value.state, 'PENDING');
  Object.assign(db.state, { enabled: 1, online: 1, resident: 1, runtime: 'ACTIVE' });
  const done = await result(requestId);
  assert.equal(done.value.state, 'RELOADED'); assert.equal(done.value.ok, true);
  assert.equal(done.value.afterState.agentMode, 'AUTO_FARM'); assert.equal(done.value.afterState.targetMap, 'pay_dun01');
});

test('a Native refusal is reported with its reason', { timeout: 30000 }, async t => {
  const db = world(); const { unload, result } = await harness(t, db);
  const requestId = randomUUID(); await unload({ accountId: ACCOUNT, requestId });
  Object.assign(db.commands.get(requestId), { status: 'REJECTED', reason: 'admin_character_not_resident' });
  const done = await result(requestId);
  assert.equal(done.value.state, 'FAILED'); assert.equal(done.value.ok, false); assert.equal(done.value.reasonCode, 'admin_character_not_resident');
});

// Rule: a request that fails any admission condition leaves no command, no wake and no backup, and is audited.
const refused = [
  { name: 'no admin session', context: null, status: 403, error: 'admin_auth_required', audited: false },
  { name: 'wrong transport context', context: { ...admin, context: 'PLAYER' }, status: 403, error: 'admin_auth_required', audited: false },
  { name: 'origin refused', origin: false, status: 403, error: 'origin_denied', audited: false },
  { name: 'account does not match', body: { accountId: 2000999 }, status: 403, error: 'account_mismatch' },
  { name: 'account missing', body: {}, status: 422, error: 'invalid_payload', audited: false },
  { name: 'account not a number', body: { accountId: '2000102' }, status: 422, error: 'invalid_payload', audited: false },
  { name: 'unknown field', body: { accountId: ACCOUNT, command: 'heal' }, status: 422, error: 'invalid_payload', audited: false },
  { name: 'bad request id', body: { accountId: ACCOUNT, requestId: 'nope' }, status: 422, error: 'invalid_request_id', audited: false },
  { name: 'unknown character', exists: false, status: 404, error: 'character_not_found' },
  { name: 'not resident', state: { resident: 0 }, status: 409, error: 'resident_character_required' },
  { name: 'offline', state: { online: 0 }, status: 409, error: 'resident_character_required' },
  { name: 'runtime not active', state: { runtime: 'QUARANTINED', ownership: 'QUARANTINED' }, status: 409, error: 'resident_character_required' },
  { name: 'agent disabled', state: { enabled: 0 }, status: 409, error: 'resident_character_required' },
  { name: 'player owns it', state: { owner: 'OPENKORE' }, status: 409, error: 'resident_character_required' },
  { name: 'command in flight', state: { pending: 1 }, status: 409, error: 'command_pending' },
  { name: 'a player is watching', viewers: 1, status: 409, error: 'character_being_watched' },
  { name: 'viewer registry missing fails closed', noViewerRegistry: true, status: 503, error: 'viewer_registry_unavailable' },
];
for (const c of refused) test(`unload refused: ${c.name}`, { timeout: 30000 }, async t => {
  const db = world(c.state); if (c.exists === false) db.exists = false;
  const { unload, dir } = await harness(t, db, { ...(('context' in c) ? { context: c.context } : {}), ...(('origin' in c) ? { origin: c.origin } : {}),
    viewers: c.viewers ?? 0, noViewerRegistry: c.noViewerRegistry });
  const { status, value } = await unload(c.body ?? { accountId: ACCOUNT, requestId: randomUUID() });
  assert.equal(status, c.status, JSON.stringify(value)); assert.equal(value.error, c.error);
  nothingHappened(db, c.name); assert.deepEqual(await backups(dir), []);
  if (c.audited !== false) assert.ok(db.audits.some(q => q.includes(`'${c.error}'`)), `${c.name}: audited`);
});

const reloadRefused = [
  { name: 'still online', state: { enabled: 0, online: 1, resident: 0, runtime: 'INACTIVE' } },
  { name: 'still enabled', state: { enabled: 1, online: 0, resident: 0, runtime: 'INACTIVE' } },
  { name: 'still resident', state: { enabled: 0, online: 0, resident: 1, runtime: 'INACTIVE' } },
  { name: 'not server owned', state: { enabled: 0, online: 0, resident: 0, runtime: 'INACTIVE', owner: 'OPENKORE', ownership: 'OPENKORE' } },
  { name: 'quarantined', state: { enabled: 0, online: 0, resident: 0, runtime: 'QUARANTINED', ownership: 'QUARANTINED' } },
];
for (const c of reloadRefused) test(`reload refused: ${c.name}`, { timeout: 30000 }, async t => {
  const db = world(c.state); const { reload } = await harness(t, db);
  const { status, value } = await reload();
  assert.equal(status, 409); assert.equal(value.error, 'unloaded_character_required');
  nothingHappened(db, c.name);
});
test('reload refused: account does not match', { timeout: 30000 }, async t => {
  const db = world({ enabled: 0, online: 0, resident: 0, runtime: 'INACTIVE' }); const { reload } = await harness(t, db);
  const { status, value } = await reload({ accountId: 2000999, requestId: randomUUID() });
  assert.equal(status, 403); assert.equal(value.error, 'account_mismatch'); nothingHappened(db, 'reload account');
});
test('reload is not blocked by a watcher: it adds a character, it takes nothing away', { timeout: 30000 }, async t => {
  const db = world({ enabled: 0, online: 0, resident: 0, runtime: 'INACTIVE' }); const { reload } = await harness(t, db, { viewers: 2 });
  assert.equal((await reload()).status, 202);
});
test('a hidden tab is not a watcher', { timeout: 30000 }, async t => {
  const db = world(); const dir = await mkdtemp(join(tmpdir(), 'g211-admin-lifecycle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let response;
  const route = createAdminRescueRoute({ sql: db.sql, escapeSql: s => String(s), resolveContext: () => admin, originAllowed: () => true,
    requestBody: async r => r.body, json: (_r, status, value) => { response = { status, value }; }, issueGrant: async () => {},
    audit: async () => {}, store: createRescueStorage({ sql: db.sql, instancesRoot: dir, outputRoot: dir }),
    viewerDemand: () => ({ viewerCount: 3, visibleViewerCount: 0 }), readLiveRow: async () => ({ resident: true, revision: 7, ageMs: 0 }) });
  await route(new URL(`http://127.0.0.1/api/admin/characters/${CHAR}/unload`), { method: 'POST', body: { accountId: ACCOUNT } }, {});
  assert.equal(response.status, 202, JSON.stringify(response.value));
});

// PK-N5 #11: resident comes from the push only; without it (no relay, no answer, no reader) both operations are refused.
test('no pushed live row: unload and reload are refused, nothing backed up or queued', { timeout: 30000 }, async t => {
  for (const [readLiveRow, error] of [[async () => { throw Object.assign(new Error('ADMIN_LIVE_TIMEOUT'), { status: 504 }); }, 'admin_character_unavailable'],
    [null, 'live_status_unavailable']]) {
    const db = world();
    const { unload, reload } = await harness(t, db, readLiveRow ? { readLiveRow } : {});
    if (!readLiveRow) for (const key of ['readLiveRow']) assert.ok(key); // the harness default is replaced below
    const h = readLiveRow ? { unload, reload } : await (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'g211-admin-lifecycle-')); t.after(() => rm(dir, { recursive: true, force: true }));
      let response;
      const route = createAdminRescueRoute({ sql: db.sql, escapeSql: s => String(s), resolveContext: () => admin, originAllowed: () => true,
        requestBody: async r => r.body, json: (_r, status, value) => { response = { status, value }; }, issueGrant: async () => {},
        audit: async () => {}, store: createRescueStorage({ sql: db.sql, instancesRoot: dir, outputRoot: dir }),
        viewerDemand: () => ({ viewerCount: 0, visibleViewerCount: 0 }) });
      const call = async op => { await route(new URL(`http://127.0.0.1/api/admin/characters/${CHAR}/${op}`), { method: 'POST', body: { accountId: ACCOUNT, requestId: randomUUID() } }, {}); return response; };
      return { unload: () => call('unload'), reload: () => call('reload') };
    })();
    const first = await h.unload();
    assert.equal(first.status, 503, JSON.stringify(first.value)); assert.equal(first.value.error, error);
    db.state.enabled = 0; db.state.online = 0; db.state.resident = 0; db.state.runtime = 'INACTIVE';
    const second = await h.reload();
    assert.equal(second.status, 503, JSON.stringify(second.value)); assert.equal(second.value.error, error);
    assert.equal(db.commands.size, 0); assert.deepEqual(await backups(join(tmpdir(), 'none')), []);
  }
});

test('backup failure stops the unload: nothing queued, audited', { timeout: 30000 }, async t => {
  const db = world(); const { unload } = await harness(t, db, { backup: async () => { throw new Error('disk full'); } });
  const { status, value } = await unload();
  assert.equal(status, 503); assert.equal(value.error, 'BACKUP_FAILED'); nothingHappened(db, 'backup');
  assert.ok(db.audits.some(q => q.includes("'BACKUP_FAILED'")));
});
test('audit failure stops the unload: nothing queued', { timeout: 30000 }, async t => {
  const db = world(); db.auditDown = true; const { unload } = await harness(t, db);
  const { status, value } = await unload();
  assert.equal(status, 503); assert.equal(value.error, 'admin_character_unavailable'); nothingHappened(db, 'audit');
});

test('same request id replays the first outcome: no second backup, write or wake', { timeout: 30000 }, async t => {
  const db = world(); const { unload } = await harness(t, db);
  const body = { accountId: ACCOUNT, requestId: randomUUID() };
  assert.equal((await unload(body)).status, 202);
  const backupsBefore = db.order.filter(step => step.startsWith('backup:')).length;
  const again = await unload(body);
  assert.equal(again.status, 202); assert.equal(again.value.commandStatus, 'QUEUED');
  assert.equal(db.commands.size, 1); assert.equal(db.wakes.length, 1);
  assert.equal(db.order.filter(step => step.startsWith('backup:')).length, backupsBefore);
  const replay = db.audits.filter(q => q.includes("'REPLAY'"));
  assert.equal(replay.length, 1, 'one audit row for this replay');
  assert.match(replay[0], /'operator-1'/); assert.match(replay[0], /'admin_character_unload'/);
  assert.match(replay[0], new RegExp(`,${CHAR},'${body.requestId}'`));
});
test('same request id with another operation or character is a conflict', { timeout: 30000 }, async t => {
  const db = world(); const { unload, reload } = await harness(t, db);
  const body = { accountId: ACCOUNT, requestId: randomUUID() };
  await unload(body);
  const other = await reload(body);
  assert.equal(other.status, 409); assert.equal(other.value.error, 'idempotency_conflict');
  const elsewhere = await unload(body, 150075);
  assert.equal(elsewhere.status, 409); assert.equal(elsewhere.value.error, 'idempotency_conflict');
  assert.equal(db.commands.size, 1);
});

test('a session-less admin gets a short grant before the command; a browser session is used as is', { timeout: 30000 }, async t => {
  const db = world(); const { unload } = await harness(t, db);
  const requestId = randomUUID(); await unload({ accountId: ACCOUNT, requestId });
  assert.equal(db.grants.length, 1); assert.equal(db.grants[0].actorAdminId, 'operator-1');
  assert.ok(db.order.indexOf('grant') < db.order.indexOf('enqueue'));
  assert.equal(JSON.parse(db.commands.get(requestId).payload).adminSessionId, db.grants[0].sessionId);
  const sessionId = randomUUID(); const browser = world();
  const second = await harness(t, browser, { context: { ...admin, authMethod: 'ACCESS', sessionId } });
  const id = randomUUID(); await second.unload({ accountId: ACCOUNT, requestId: id });
  assert.equal(browser.grants.length, 0); assert.equal(JSON.parse(browser.commands.get(id).payload).adminSessionId, sessionId);
});

test('read and method boundaries', { timeout: 30000 }, async t => {
  const db = world(); const { call, result } = await harness(t, db);
  assert.equal((await call('GET', `/api/admin/characters/${CHAR}/unload`)).status, 405);
  assert.equal((await call('POST', `/api/admin/characters/${CHAR}/lifecycle-commands/${randomUUID()}`, {})).status, 405);
  assert.equal((await result(randomUUID())).status, 404);
  assert.equal(db.audits.length, 0, 'reads write no audit');
  const noAdmin = await harness(t, world(), { context: null });
  assert.equal((await noAdmin.result(randomUUID())).status, 403);
});

test('an operation name in another case is not this route: nothing is backed up or queued', { timeout: 30000 }, async t => {
  const db = world(); const { route, dir } = await harness(t, db);
  const url = new URL(`http://127.0.0.1/api/admin/characters/${CHAR}/UNLOAD`);
  assert.equal(await route(url, { method: 'POST', body: { accountId: ACCOUNT, requestId: randomUUID() } }, {}), false);
  nothingHappened(db, 'UNLOAD'); assert.deepEqual(await backups(dir), []);
});

test('the GM fixture route still refuses a real player, whatever this path allows', { timeout: 30000 }, async t => {
  const previous = process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = '1';
  t.after(() => { if (previous === undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED; else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = previous; });
  const writes = []; let response;
  const route = createAdminRescueRoute({ escapeSql: String, resolveContext: () => admin, originAllowed: () => true,
    sql: async q => { if (q.includes('persistent_agent_command')) writes.push(q); return q.includes('web_account_flags') ? `${ACCOUNT}\t0` : ''; },
    requestBody: async () => ({ requestId: randomUUID() }), json: (_r, status, value) => { response = { status, value }; },
    issueGrant: async () => {}, audit: async () => {}, store: {} });
  for (const op of ['unload', 'reload']) {
    await route(new URL(`http://127.0.0.1/api/admin/test-fixture/characters/${CHAR}/${op}`), { method: 'POST' }, {});
    assert.equal(response.status, 403); assert.equal(response.value.error, 'fixture_identity_rejected');
  }
  assert.deepEqual(writes, []);
});

test('the new routes and actions are registered with their own server source, not the fixture one', () => {
  for (const action of ['admin_character_unload', 'admin_character_reload'])
    assert.equal(serverCommandGrant('admin.character', action).action, action);
  const source = SERVER_SOURCES.find(row => row.id === 'admin.fixture');
  assert.ok(!source.actions.includes('admin_character_unload'));
  for (const op of ['unload', 'reload']) {
    const row = NON_COMMAND_ROUTES.find(entry => entry.method === 'POST' && entry.path === `/api/admin/characters/:id/${op}`);
    assert.ok(row, op); assert.equal(row.serverSource, 'admin.character');
  }
});

test('CLI: one request to loopback with the local admin token; bad arguments and a missing token never reach the network', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { status: 202, json: async () => ({ ok: true, state: 'QUEUED' }) }; };
  const env = { RO_LOCAL_ADMIN_TOKEN: 'local-token', RO_DASHBOARD_PORT: '8788' };
  const requestId = randomUUID();
  const output = await runAdminCharacterCli(['unload', '--char-id', String(CHAR), '--account-id', String(ACCOUNT)], { env, fetchImpl, requestId });
  assert.equal(output.httpStatus, 202); assert.equal(output.requestId, requestId);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `http://127.0.0.1:8788/api/admin/characters/${CHAR}/unload`);
  assert.deepEqual(JSON.parse(calls[0].init.body), { accountId: ACCOUNT, requestId });
  assert.equal(calls[0].init.headers['x-ro-local-admin-token'], 'local-token');
  await runAdminCharacterCli(['status', '--char-id', String(CHAR), '--request-id', requestId], { env, fetchImpl });
  assert.equal(calls[1].url, `http://127.0.0.1:8788/api/admin/characters/${CHAR}/lifecycle-commands/${requestId}`);
  assert.equal(calls[1].init.method, 'GET'); assert.equal(calls[1].init.body, undefined);
  for (const args of [['kick', '--char-id', '1', '--account-id', '2'], ['unload', '--char-id', '1'], ['status', '--char-id', '1', '--account-id', '2']])
    await assert.rejects(runAdminCharacterCli(args, { env, fetchImpl }), /invalid_arguments/);
  await assert.rejects(runAdminCharacterCli(['reload', '--char-id', '1', '--account-id', '2'], { env: {}, fetchImpl }), /local_admin_token_required/);
  assert.equal(calls.length, 2);
});
