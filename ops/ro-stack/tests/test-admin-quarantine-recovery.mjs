import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';
import { unwrap } from '../../../scripts/handler-native-wait-ast.mjs';
import {
  AdminRecoveryError,
  authorizeAdminRecovery,
  createAdminQuarantineRecoveryTransport,
  parseRecoveryCharId,
} from '../dashboard/admin-quarantine-recovery.mjs';
import { createRescueAudit, createAdminRescueRoute } from '../dashboard/admin-rescue.mjs';
import { createAdminTestFixtureContext } from '../cr-supply-config-test.mjs';
import { createAdminTokenGate } from '../web-auth-throttle.mjs';
import { normalizeSupportActor } from '../support-session.mjs';
import { directLoopbackRequest } from '../dashboard-query-monitor.mjs';
import { ACCESS_EDGE, createAdminAuth } from '../admin-access-auth.mjs';
import { localAdminPlayerActor } from '../local-admin-player-session.mjs';

function uniqueNode(source, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(matches.length, 1, 'exactly one dashboard source anchor');
  return matches[0];
}

function callWithoutPermit(expression) {
  const call = unwrap(expression);
  if (!call || !ts.isCallExpression(call)) return null;
  if (!ts.isIdentifier(call.expression) || call.expression.text !== 'withLegacyHandlerNativeWaitPermit') return call;
  const callback = call.arguments[3];
  assert.equal(call.arguments.length, 4);
  assert.ok(callback && ts.isArrowFunction(callback) && callback.parameters.length === 0);
  return callWithoutPermit(callback.body);
}

const dashboardAst = (text) => ts.createSourceFile('dashboard.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const calls = (call, name) => call && ts.isIdentifier(call.expression) && call.expression.text === name;

const actor = { actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
const quarantined = '2000021\t7\tSERVER_AGENT\tQUARANTINED\tQUARANTINED\t1\t0\t0\tprontera\t100\tPERSISTENT_IDLE\t\t\tlast_error\t0\t0\t7\t0';
const recovered = '2000021\t10\tSERVER_AGENT\tSERVER_AGENT\tACTIVE\t1\t0\t0\tprontera\t100\tPERSISTENT_IDLE\t\t\t\t1\t0\t10\t0';

function fixture(state = quarantined, commandResult = 'CONFIRMED\t\t7\t10', inserted = '1', options = {}) {
  const statements = [];
  const order = [];
  const events = [];
  const grants = [];
  // PK-N5 #11: a row below names the whole world (state columns, then resident at 14, live revision / age at 16 / 17);
  // the transport reads the state half by SQL and the live half from the push (readLiveRow).
  const cols = state.split('	');
  const stateRow = [...cols.slice(0, 14), cols[15]].join('	');
  const liveRow = { resident: cols[14] === '1', revision: cols[16] ? Number(cols[16]) : null, ageMs: cols[17] ? Number(cols[17]) : null };
  const sql = async (query) => {
    statements.push(query);
    assert.doesNotMatch(query, /persistent_agent_live_/, 'no live export read (#11)');
    if (query.includes('SELECT char_id,action')) return options.prior ?? '';
    if (query.includes('SELECT s.account_id,s.revision')) return stateRow;
    if (query.includes('INSERT IGNORE INTO persistent_agent_command')) {
      if (options.failInsert) throw new Error('INSERT_FAILED');
      order.push('insert');
      return inserted;
    }
    if (query.includes('SELECT command_status')) return commandResult;
    throw new Error('UNEXPECTED_QUERY');
  };
  const deps = {
    sql,
    backup: async () => 'fixture-backup',
    audit: async (event) => { events.push(event); order.push(event.result); },
    issueGrant: async (grant) => grants.push(grant),
    readLiveRow: options.readLiveRow ?? (async () => liveRow),
    ...(options.omitWake ? {} : { wake: () => order.push('wake') }),
  };
  const transport = createAdminQuarantineRecoveryTransport(deps);
  return { transport, statements, events, grants, order, deps };
}

test('existing Admin Browser authority queues exactly one Native recovery action', async () => {
  const f = fixture();
  const result = await f.transport.submit({ charId: '150021', adminContext: actor, originAllowed: true });
  assert.equal(result.status, 202);
  assert.equal(result.body.state, 'QUEUED');
  assert.equal(f.grants.length, 1);
  assert.equal(f.statements.filter((s) => s.includes('INSERT IGNORE INTO persistent_agent_command')).length, 1);
  assert.match(f.statements.at(-1), /recover_quarantined_to_idle/);
  assert.match(f.statements.at(-1), /a\.actor_admin_id<>''/);
  assert.doesNotMatch(f.statements.at(-1), /OPENKORE|UPDATE persistent_agent_state|web_sessions/i);
  assert.equal(f.events.at(-1).adminIdentity, actor.actorAdminId);
  assert.equal(f.events.at(-1).result, 'QUEUED');
  assert.deepEqual(f.order, ['ADMITTED', 'insert', 'wake', 'QUEUED']);
});

test('recovery admits only the matching uncertain refine row to Native settlement', async () => {
  const input = { charId: '150021', adminContext: actor, originAllowed: true };
  const f = fixture();
  assert.equal((await f.transport.submit(input)).status, 202);
  const query = f.statements.find(s => s.includes("p.command_status='ACCEPTED'"));
  assert.match(query, /p\.command_id=COALESCE\(s\.last_command_id,''\)/);
  assert.match(query, /p\.action='service_refine_item' AND COALESCE\(p\.reason_code,''\)='REFINE_RESULT_UNKNOWN'/);
  const otherPending = quarantined.split('\t');
  otherPending[15] = '1';
  const blocked = fixture(otherPending.join('\t'));
  assert.equal((await blocked.transport.submit(input)).body.error, 'RECOVERY_NATIVE_COMMAND_PENDING');
  assert.equal(blocked.grants.length, 0);
});

test('recovery wake is absent on refusal, zero-row admission, replay and INSERT failure', async () => {
  const input = { charId: '150021', adminContext: actor, originAllowed: true };
  for (const f of [fixture(recovered), fixture(quarantined, '', '0'),
    fixture(quarantined, '', '1', { prior: '150021\trecover_quarantined_to_idle\t7\tQUEUED' })]) {
    await f.transport.submit(input);
    assert.equal(f.order.includes('wake'), false);
  }
  const failed = fixture(quarantined, '', '1', { failInsert: true });
  await assert.rejects(failed.transport.submit(input), /INSERT_FAILED/);
  assert.equal(failed.order.includes('wake'), false);
  const optional = fixture(quarantined, '', '1', { omitWake: true });
  assert.equal((await optional.transport.submit(input)).status, 202);
});

test('Admin recovery HTTP route forwards the injected wake after admission', async () => {
  const f = fixture();
  let result;
  const route = createAdminRescueRoute({ ...f.deps,
    resolveContext: () => actor, originAllowed: () => true,
    requestBody: async () => ({}), json: (_response, status, body) => { result = { status, body }; },
    store: { backup: f.deps.backup },
  });
  assert.equal(await route(new URL('http://fixture/api/admin/characters/150021/quarantine-recovery'),
    { method: 'POST', headers: {} }, {}), true);
  assert.equal(result.status, 202);
  assert.deepEqual(f.order, ['ADMITTED', 'insert', 'wake', 'QUEUED']);
  const dashboard = await readFile(new URL('../dashboard.mjs', import.meta.url), 'utf8');
  const source = dashboardAst(dashboard);
  const declaration = uniqueNode(source, (node) => ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) && node.name.text === 'handleAdminRescueRequest');
  const factory = callWithoutPermit(declaration.initializer);
  assert.ok(calls(factory, 'createAdminRescueRoute'));
  assert.match(factory.getText(source), /wake: notifyPersistentAgentCommand/);
});

test('public, normal Player, localhost without Admin authority, and support session are denied', async () => {
  for (const input of [
    { adminContext: null, originAllowed: true },
    { adminContext: null, originAllowed: false },
    { adminContext: null, originAllowed: true, supportSession: true },
    { adminContext: actor, originAllowed: true, supportSession: true },
  ]) {
    const f = fixture();
    const result = await f.transport.submit({ charId: '150021', ...input });
    assert.equal(result.status, 403);
    assert.equal(f.statements.length, 0);
    assert.equal(f.grants.length, 0);
    assert.equal(f.events.length, 1);
  }
});

test('invalid character and non-quarantined state reject before grant or command', async () => {
  const f = fixture();
  assert.equal((await f.transport.submit({ charId: 'abc', adminContext: actor, originAllowed: true })).status, 422);
  assert.equal(f.grants.length, 0);
  const active = fixture(recovered);
  const result = await active.transport.submit({ charId: '150021', adminContext: actor, originAllowed: true });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'NOT_QUARANTINED');
  assert.equal(active.grants.length, 0);
  assert.equal(active.statements.length, 2);
  assert.throws(() => parseRecoveryCharId('4294967296'), AdminRecoveryError);
});

test('authoritative command and state are both required for RECOVERED', async () => {
  const f = fixture(recovered);
  const result = await f.transport.result({ charId: '150021', commandId: '12345678-1234-1234-1234-123456789abc',
    adminContext: actor, originAllowed: true });
  assert.equal(result.body.state, 'RECOVERED');
  assert.equal(result.body.afterState.agentMode, 'PERSISTENT_IDLE');
  const stale = fixture(quarantined);
  const pending = await stale.transport.result({ charId: '150021', commandId: '12345678-1234-1234-1234-123456789abc',
    adminContext: actor, originAllowed: true });
  assert.equal(pending.body.state, 'PENDING');
});

test('recovery requires the resulting Native revision and fresh matching live publication', async () => {
  const input = { charId: '150021', commandId: randomUUID(), adminContext: actor, originAllowed: true };
  for (const [state, command] of [
    [recovered, 'CONFIRMED\t'],
    [recovered.replace(/\t10\t0$/, '\t9\t0'), 'CONFIRMED\t\t7\t10'],
    [recovered.replace(/\t10\t0$/, '\t10\t999999'), 'CONFIRMED\t\t7\t10'],
    [recovered, 'CONFIRMED\t\t7\t11'],
  ]) {
    assert.equal((await fixture(state, command).transport.result(input)).body.state, 'PENDING');
  }
});

test('local developer uses the existing grant, command and audit contract', async () => {
  const f = fixture();
  const requestId = randomUUID();
  const local = { actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
  const submitted = await f.transport.submit({ charId: '150021', adminContext: local,
    originAllowed: true, requestId });
  assert.equal(submitted.status, 202);
  assert.equal(submitted.body.requestId, requestId);
  assert.equal(f.grants[0].authMethod, 'LOCAL_ADMIN_TOKEN');
  assert.equal(f.statements.filter((s) => s.includes('INSERT IGNORE INTO persistent_agent_command')).length, 1);
  assert.ok(f.events.every((event) => event.source === 'LOCAL_DEVELOPER_ACTION' &&
    event.requestId === requestId && event.action === 'recover_quarantined_to_idle' &&
    event.charId === 150021 && Number.isFinite(event.timestamp)));
  assert.deepEqual(f.events.map((event) => event.result), ['ADMITTED', 'QUEUED']);
  assert.equal(f.events.at(-1).commandId, submitted.body.commandId);
});

test('Admin Browser and local developer submit through the same action semantics', async () => {
  const browser = fixture();
  const developer = fixture();
  const local = { actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
  const browserResult = await browser.transport.submit({ charId: '150021',
    adminContext: actor, originAllowed: true });
  const developerResult = await developer.transport.submit({ charId: '150021',
    adminContext: local, originAllowed: true, requestId: randomUUID() });
  assert.equal(browserResult.status, developerResult.status);
  assert.equal(browserResult.body.state, developerResult.body.state);
  assert.equal(browser.grants.length, developer.grants.length);
  assert.deepEqual(browser.statements.map((statement) => statement.includes('INSERT IGNORE INTO persistent_agent_command')),
    developer.statements.map((statement) => statement.includes('INSERT IGNORE INTO persistent_agent_command')));
  assert.deepEqual(browser.events.map((event) => event.result), developer.events.map((event) => event.result));
  assert.equal(browser.events.at(-1).source, 'ADMIN_BROWSER');
  assert.equal(developer.events.at(-1).source, 'LOCAL_DEVELOPER_ACTION');
});

test('competing owner, recovery in flight and generation race fail closed', async () => {
  const wrongOwner = fixture(quarantined.replace('SERVER_AGENT\tQUARANTINED', 'OPENKORE\tQUARANTINED'));
  const ownerResult = await wrongOwner.transport.submit({ charId: '150021',
    adminContext: actor, originAllowed: true });
  assert.equal(ownerResult.body.error, 'RECOVERY_PRECONDITION_BLOCKED');
  assert.equal(wrongOwner.grants.length, 0);
  const inFlight = fixture(quarantined.replace('\t0\tprontera', '\t1\tprontera'));
  const inFlightResult = await inFlight.transport.submit({ charId: '150021',
    adminContext: actor, originAllowed: true });
  assert.equal(inFlightResult.body.error, 'RECOVERY_PRECONDITION_BLOCKED');
  const raced = fixture(quarantined, 'CONFIRMED\t', '0');
  const raceResult = await raced.transport.submit({ charId: '150021',
    adminContext: actor, originAllowed: true });
  assert.equal(raceResult.body.error, 'COMMAND_ADMISSION_FAILED');
  assert.equal(raced.events.at(-1).result, 'COMMAND_ADMISSION_FAILED');
});

test('Native rejection reason and CONFIRMED semantics remain authoritative', async () => {
  const requestId = randomUUID();
  const commandId = randomUUID();
  const local = { actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
  const rejected = fixture(quarantined, 'REJECTED\tINVALID_RECOVERY_REASON');
  const failure = await rejected.transport.result({ charId: '150021', commandId,
    adminContext: local, originAllowed: true, requestId });
  assert.equal(failure.body.state, 'FAILED');
  assert.equal(failure.body.reasonCode, 'INVALID_RECOVERY_REASON');
  assert.equal(rejected.events.at(-1).source, 'LOCAL_DEVELOPER_ACTION');
  assert.equal(rejected.events.at(-1).requestId, requestId);
  const confirmed = fixture(recovered);
  const success = await confirmed.transport.result({ charId: '150021', commandId,
    adminContext: local, originAllowed: true, requestId });
  assert.equal(success.body.state, 'RECOVERED');
  assert.equal(success.body.commandStatus, 'CONFIRMED');
  assert.equal(confirmed.events.at(-1).result, 'RECOVERED');
});

test('authorization contract creates no Player session or Admin identity mapping', () => {
  assert.equal(authorizeAdminRecovery({ adminContext: actor, originAllowed: true }).actorAdminId,
    'CLOUDFLARE_ACCESS_EDGE');
  assert.throws(() => authorizeAdminRecovery({ adminContext: null, originAllowed: true }),
    { code: 'admin_auth_required' });
});

test('Dashboard recovery route and Fleet action preserve the Access host boundary', async () => {
  const dashboard = await readFile(new URL('../dashboard.mjs', import.meta.url), 'utf8');
  const fleet = await readFile(new URL('../dashboard/admin/server-ops.js', import.meta.url), 'utf8');
  const hostStart = dashboard.indexOf('const adminSurfaceHosts =');
  const hostEnd = dashboard.indexOf('async function serveFile(', hostStart);
  const loopbackStart = dashboard.indexOf('function loopbackRequest(');
  const loopbackEnd = dashboard.indexOf('function publicErrorMessage(', loopbackStart);
  const actorStart = dashboard.indexOf('function adminActorFromRequest(');
  const actorEnd = dashboard.indexOf('async function assertSupportSessionDispatchActive(', actorStart);
  const fixtureStart = dashboard.indexOf('const adminTestFixtureTransportContext =');
  const fixtureEnd = dashboard.indexOf('async function grantNativeTestFixtureCommand(', fixtureStart);
  const contextStart = dashboard.indexOf('function adminRecoveryTransportContext(');
  const contextEnd = dashboard.indexOf('async function grantNativeQuarantineRecovery(', contextStart);
  assert.ok(hostStart >= 0 && hostEnd > hostStart && loopbackEnd > loopbackStart &&
    actorEnd > actorStart && fixtureEnd > fixtureStart && contextStart >= 0 && contextEnd > contextStart);
  const contextFor = runInNewContext(
    dashboard.slice(hostStart, hostEnd) + dashboard.slice(loopbackStart, loopbackEnd) +
      dashboard.slice(actorStart, actorEnd) +
      '\nconst adminTestFixtureTransportContext = createAdminTestFixtureContext({ adminActorFromRequest, loopbackRequest,\n' +
      '  isAdminSurfaceHost: accessVerifiedRequest });\n' +
      dashboard.slice(contextStart, contextEnd) +
      '\nadminRecoveryTransportContext',
    { process: { env: { RO_ADMIN_HOSTS: 'admin.g8land.com',
      RO_LOCAL_ADMIN_ACTOR_ID: 'developer-admin', RO_LOCAL_ADMIN_TOKEN: 'fixture-token' } },
    normalizeSupportActor, createAdminTestFixtureContext, directLoopbackRequest, adminTokenGate: createAdminTokenGate(),
    ACCESS_EDGE, adminAuth: createAdminAuth({ localActor: (request) => localAdminPlayerActor(request,
      normalizeSupportActor('developer-admin'), 'fixture-token', request.socket.remoteAddress) }),
    clientAddress: (request) => request.socket.remoteAddress },
  );
  const request = (host, token = null, address = '127.0.0.1') => ({
    headers: { host, ...(token ? { 'x-ro-local-admin-token': token } : {}) },
    socket: { remoteAddress: address },
  });
  assert.equal(contextFor(request('admin.g8land.com')), null);
  assert.equal(contextFor(request('play.g8land.com')), null);
  assert.equal(contextFor(request('localhost:8788')), null);
  assert.equal(contextFor(request('localhost:8788', 'fixture-token'))?.authMethod, 'LOCAL_ADMIN_TOKEN');
  assert.equal(contextFor(request('127.0.0.1:8788', 'fixture-token'))?.actorAdminId, 'developer-admin');
  assert.equal(contextFor(request('localhost:8788', 'fixture-token', '192.0.2.1')), null);
  assert.equal(contextFor(request('play.g8land.com', 'fixture-token')), null);
  assert.equal(contextFor(request('admin.evil.example')), null);
  const gate = dashboard.indexOf("url.pathname.startsWith('/api/admin/') && !adminRecoveryTransportContext(request)");
  const source = dashboardAst(dashboard);
  const dispatch = uniqueNode(source, (node) => ts.isIfStatement(node) &&
    calls(callWithoutPermit(node.expression), 'handleAdminRescueRequest'));
  const call = callWithoutPermit(dispatch.expression);
  assert.deepEqual(call.arguments.map((argument) => argument.getText(source)), ['url', 'request', 'response']);
  assert.ok(ts.isAwaitExpression(dispatch.expression));
  assert.ok(ts.isReturnStatement(dispatch.thenStatement) && !dispatch.thenStatement.expression);
  const route = dispatch.getStart(source);
  const rescue = await readFile(new URL('../dashboard/admin-rescue.mjs', import.meta.url), 'utf8');
  assert.ok(gate > 0 && route > gate, 'Admin host gate precedes recovery API');
  assert.match(rescue, /recovery\.submit\(/);
  assert.match(rescue, /recovery\.result\(/);
  assert.match(rescue, /x-ro-developer-request-id/);
  assert.match(fleet, /data-recover-char/);
  assert.match(fleet, /async function runQuarantineRecovery\(charId\b/);
  assert.match(fleet, /state === 'RECOVERED'/);
  assert.doesNotMatch(dashboard.slice(route, route + 1300), /web_sessions|UPDATE persistent_agent_state/i);
});

test('existing recovery audit records source and request ID without Player state writes', async () => {
  const statements = [];
  const audit = createRescueAudit({
    sql: async (query) => { statements.push(query); return ''; },
    escapeSql: (value) => String(value).replaceAll("'", "''"),
  });
  const requestId = randomUUID();
  await audit({ adminIdentity: 'developer-admin', source: 'LOCAL_DEVELOPER_ACTION',
    requestId, charId: 150021, commandId: randomUUID(), action: 'recover_quarantined_to_idle',
    beforeState: null, afterState: null, result: 'QUEUED', timestamp: Date.now() });
  assert.equal(statements.length, 3);
  assert.match(statements[1], /ADD COLUMN IF NOT EXISTS source/);
  assert.match(statements[2], /LOCAL_DEVELOPER_ACTION/);
  assert.match(statements[2], new RegExp(requestId));
  assert.doesNotMatch(statements.join('\n'), /UPDATE persistent_agent_state|UPDATE `char`/i);
});
