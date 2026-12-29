import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {EventEmitter} from 'node:events';
import {createWebAuthSession} from '../ops/ro-stack/web-auth-session.mjs';
import * as support from '../ops/ro-stack/support-session.mjs';
import {COMMAND_TABLE, ITEM_ACTIONS} from '../ops/ro-stack/command-table.mjs';

const source = ['dashboard.mjs', 'admin-fixture-routes.mjs'].map(f => readFileSync(new URL(`../ops/ro-stack/${f}`, import.meta.url), 'utf8')).join('\n');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const nodes = [];
function visit(node) { nodes.push(node); ts.forEachChild(node, visit); }
visit(ast);
const fn = name => nodes.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name).getText(ast);
const local = {supportSessionId: 'session', mode: 'PLAYER_ACTIONS', createdFrom: 'LOCAL_ADMIN_CLI', accountId: 7, characterId: 22};
const request = (remoteAddress = '127.0.0.1', headers = {}) => ({socket: {remoteAddress}, headers: {host: 'admin.example', ...headers}});
const body = {effectiveCharId: 22, effectiveAccountId: 7, reason: 'local operation', mode: 'OBSERVE_ONLY', createdFrom: 'LOCAL_ADMIN_CLI'};
const moduleUrl = new URL('../ops/ro-stack/local-admin-player-session.mjs', import.meta.url);
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function creation(req, input = body, profile, overrides = {}) {
  const helpers = await import(moduleUrl), queries = [], events = [];
  const env = {RO_LOCAL_ADMIN_ACTOR_ID: 'operator', RO_LOCAL_ADMIN_TOKEN: 'private-token', ...overrides};
  const bindings = {...support, ...helpers, HttpError, process: {env},
    adminActorFromRequest: () => 'CLOUDFLARE_ACCESS_EDGE', clientAddress: r => r.socket.remoteAddress,
    randomUUID: () => 'synthetic-session', randomBytes: () => Buffer.from('synthetic-cookie'),
    tokenHash: () => 'hash', escapeSql: x => x, recordSupportSessionEvent: async e => events.push(e),
    sql: async q => {queries.push(q); return q.startsWith('SELECT') ? '22\t7\tplayer\tSlotTwo' : '';}};
  const create = vm.runInNewContext(`(${fn('createSupportSession')})`, bindings, {timeout: 1000});
  return {result: await create(req, input, profile), queries, events};
}

test('local session creation requires direct socket, token and configured actor even on admin host', async () => {
  const credentials = {'x-ro-local-admin-token': 'private-token'};
  for (const req of [request('192.0.2.4', credentials),
    ...['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'true-client-ip', 'cf-connecting-ip']
      .map(name => request('127.0.0.1', {...credentials, [name]: 'loopback'})), request(),
    request('127.0.0.1', {'x-ro-local-admin-token': 'wrong'})]) {
    await assert.rejects(creation(req, body, 'LOCAL_ADMIN_CLI'), e => e.status === 403);
  }
  const authorized = request('::1', {'x-ro-local-admin-token': 'private-token'});
  for (const overrides of [{RO_LOCAL_ADMIN_ACTOR_ID: ''}, {RO_LOCAL_ADMIN_ACTOR_ID: 'bad actor'}, {RO_LOCAL_ADMIN_TOKEN: ''}])
    await assert.rejects(creation(authorized, body, 'LOCAL_ADMIN_CLI', overrides), e => e.status === 403);
  await assert.rejects(creation(authorized, {...body, effectiveAccountId: 8}, 'LOCAL_ADMIN_CLI'), e => e.status === 403);
  const h = await creation(authorized, body, 'LOCAL_ADMIN_CLI');
  assert.equal(h.result.supportSession.actorAdminId, 'operator');
  assert.equal(h.result.supportSession.createdFrom, 'LOCAL_ADMIN_CLI');
  assert.equal(h.result.supportSession.mode, 'PLAYER_ACTIONS');
  assert.match(h.queries[1], /'LOCAL_ADMIN_CLI'/);
  assert.equal(h.events[0].createdFrom, 'LOCAL_ADMIN_CLI');
  const {localAdminPlayerActor} = await import(moduleUrl);
  assert.equal(localAdminPlayerActor(request(), null, 'private-token', 'local'), null);
  const legacy = await creation(request(), body);
  assert.equal(legacy.result.supportSession.createdFrom, 'ADMIN_SUPPORT_UI', 'body cannot stamp local authority');
  assert.equal(legacy.result.supportSession.mode, 'OBSERVE_ONLY');
});

test('every command row resolves by actual method/path/match including release, never arbitrary ownership', async () => {
  const {playerCommandSpec, resolvePlayerCommand} = await import(moduleUrl);
  for (const row of COMMAND_TABLE) {
    const spec = playerCommandSpec(row.id, 22, {action: 'forged', commandId: 'id'});
    assert.equal(spec.method, row.method);
    assert.equal(spec.path, row.path.replace(':id', '22'));
    for (const [key, value] of Object.entries(row.match ?? {})) assert.equal(spec.body[key], value);
    assert.equal(resolvePlayerCommand(local, spec)?.id, row.id);
    assert.equal(support.classifySupportMutation(local, spec).allowed, true, row.id);
    assert.equal(support.classifySupportMutation(local, {...spec, method: 'DELETE'}).allowed, false);
  }
  for (const action of ['run_server_command', 'claim_agent', 'release_agent', 'unknown'])
    assert.equal(support.classifySupportMutation(local, {method: 'POST', path: '/api/ro/agents/22/ownership/commands', body: {action}}).allowed, false);
  assert.equal(support.classifySupportMutation(local, {method: 'POST', path: '/api/ro/agents/23/ownership/commands', body: {action: 'service_enter'}}).allowed, false);
  assert.equal(support.classifySupportMutation(local, {method: 'POST', path: '/api/admin/test-fixture/command', body: {}}).allowed, false);
  assert.equal(support.classifySupportMutation(local, {method: 'POST', path: '/api/support-session/revoke'}).allowed, true);
  assert.equal(support.classifySupportMutation({...local, mode: 'OBSERVE_ONLY'}, playerCommandSpec('char.release', 22)).allowed, false);
  assert.equal(support.classifySupportMutation({...local, createdFrom: 'ADMIN_SUPPORT_UI'}, playerCommandSpec('char.release', 22)).allowed, false);
  assert.throws(() => playerCommandSpec('admin.fixture', 22));
});

function sessionHarness(profile = 'LOCAL_ADMIN_CLI', revoked = null, expired = false) {
  const cache = new Map(), used = [], closed = [];
  const row = [7, 'player', 'M', 22, 'SlotTwo', 2, 1, 2, expired ? 1 : Date.now() + 60000,
    null, 7, 40, 20, 'session', 'operator', 22, 'local operation', 'PLAYER_ACTIONS', profile, 1, revoked]
    .map(x => x == null ? 'NULL' : x).join('\t');
  const session = createWebAuthSession({cookie: () => 'cookie', tokenHash: () => 'hash', sessionCache: cache,
    sql: async q => q.startsWith('SELECT') ? row : '', recordSupportUsed: async c => used.push(c),
    recordSupportSessionEvent: async () => {}, supportContextFromAccount: a => a,
    closeSession: hash => closed.push(hash), noteWebActivity: () => assert.fail('support is not presence')});
  return {session, cache, used, closed};
}

test('real web-auth helper allows cookie-only local connect/cache but refuses external/proxied use', async () => {
  for (const req of [request('192.0.2.4'), request('127.0.0.1', {'x-forwarded-for': '127.0.0.1'}),
    request('127.0.0.1', {'cf-ray': 'edge'})]) {
    const cold = sessionHarness();
    assert.equal(await cold.session.connectAccount(req), null);
    assert.equal(cold.used.length, 0);
    const warm = sessionHarness();
    const account = await warm.session.connectAccount(request());
    assert.equal(account.characterId, 22);
    assert.equal(account.characterSlot, 2);
    assert.equal(await warm.session.sessionAccount(request()), account);
    assert.equal(await warm.session.sessionAccount(req), null);
    assert.equal(warm.used.length, 2, 'external use is not audited as authorized use');
  }
  for (const h of [sessionHarness('LOCAL_ADMIN_CLI', 1), sessionHarness('LOCAL_ADMIN_CLI', null, true)])
    assert.equal(await h.session.connectAccount(request()), null);
  const ordinary = sessionHarness('ADMIN_SUPPORT_UI');
  assert.ok(await ordinary.session.connectAccount(request('192.0.2.4')));
});

test('actual new route uses trusted profile and existing support cookie persistence', async () => {
  const helpers = await import(moduleUrl);
  const response = Object.assign(new EventEmitter(), {setHeader() {}});
  let sent, args;
  const bindings = {...helpers, URL, performance, response, HttpError,
    petRouteDisabled: () => false, discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    isAdminSurfaceHost: () => true, adminActorFromRequest: () => 'EDGE', adminRecoveryTransportContext: () => ({}),
    isPlayerCommandRoute: () => false, mutationOriginAllowed: () => true, mutationMethods: new Set(['POST']),
    sessionAccount: async () => null, supportContextFromAccount: () => null,
    requestBody: async () => body, createSupportSession: async (...values) => {
      args = values; return {token: 'cookie', supportSession: {expiresAt: Date.now() + 10000}};},
    sessionCookie: token => 'ro_session=' + token, json: (r, status, data, headers) => {sent = {status, data, headers};}};
  const handler = vm.runInNewContext(`(${fn('handleDashboardRequest')})`, bindings, {timeout: 1000});
  await handler({...request(), url: '/api/admin/local-player-sessions', method: 'POST'}, response);
  assert.equal(sent.status, 201);
  assert.equal(args[2], 'LOCAL_ADMIN_CLI');
  assert.equal(sent.headers['set-cookie'], 'ro_session=cookie');
});

test('actual queryCharacter supports an effective character while preserving default slot zero', async () => {
  const queries = [];
  const query = vm.runInNewContext(`(${fn('queryCharacter')})`, {sql: async q => {queries.push(q); return '';}});
  await query(7, 22); await query(7);
  assert.match(queries[0], /c\.account_id=7 AND c\.char_id=22/);
  assert.match(queries[1], /c\.account_id=7 AND c\.char_num=0/);
  const entry = nodes.find(n => ts.isIfStatement(n) && n.expression.getText(ast) === "url.pathname === '/api/session'").getText(ast);
  let selected;
  await vm.runInNewContext(`(async () => {${entry}})()`, {
    url: new URL('http://localhost/api/session?view=entry'), account: {accountId: 7, characterId: 22, supportSessionId: 'session'},
    discordAccountAuth: {view: async () => ({})}, googleAccountAuth: {view: async () => ({})},
    queryCharacter: async (...args) => {selected = args; return null;}, request: request(), response: {}, json() {},
    ITEM_ACTIONS, supportRequestContext: null, isAdminSurfaceHost: () => false, accountCharacterReleaseUsed: async () => false,
    characterAutonomyEligibility: () => ({}), publicObservationPolicy: () => ({}), webExperienceTelemetry: {publicConfig: () => ({})},
  });
  assert.deepEqual(selected, [7, 22]);
});

test('actual support admission reads table match fields from request body before dispatch', async () => {
  const handler = nodes.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'handleDashboardRequest');
  const statements = [...handler.body.statements.find(ts.isTryStatement).tryBlock.statements];
  const start = statements.findIndex(n => n.getText(ast) === 'let supportRequestContext = null;');
  const end = statements.findIndex(n => ts.isIfStatement(n) && n.expression.getText(ast).includes("'/api/admin/local-player-sessions'"));
  const prelude = statements.slice(start, end).map(n => n.getText(ast)).join('\n');
  for (const [path, action, allowed] of [['/api/social', 'chat', true], ['/api/social', 'unknown', false],
    ['/api/ro/agents/22/ownership/commands', 'service_enter', true], ['/api/ro/agents/23/ownership/commands', 'service_enter', false]]) {
    let read = 0, status;
    const result = await vm.runInNewContext(`(async () => {${prelude}; return supportMutationDecision;})()`, {
      ...support, LOCAL_ADMIN_CLI: 'LOCAL_ADMIN_CLI', request: {method: 'POST', headers: {}}, response: {},
      url: new URL('http://localhost' + path), mutationMethods: new Set(['POST']),
      resolveRequestAccount: async () => local, supportContextFromAccount: c => c,
      requestBody: async () => {read++; return {action};}, recordSupportActionEvent: async () => {},
      json: (r, code) => {status = code;},
    });
    assert.equal(read, 1);
    if (allowed) assert.equal(result.allowed, true); else assert.equal(status, 403);
  }
});

test('actual delegated gacha runs only after active support validation and audit installation', async () => {
  const route = nodes.find(n => ts.isVariableDeclaration(n) && n.name.getText(ast) === 'route' &&
    ts.isArrowFunction(n.initializer) && n.initializer.body.getText(ast).includes('handleGachaRequest'));
  const statements = [...route.initializer.body.statements];
  const end = statements.findIndex(n => ts.isIfStatement(n) && n.expression.getText(ast).includes('handleGachaRequest'));
  const prefix = statements.slice(0, end + 1).map(n => n.getText(ast)).join('\n');
  for (const active of [true, false]) {
    const order = [];
    const execute = vm.runInNewContext(`(async () => {${prefix}})`, {request: {method: 'POST'}, response: {},
      url: new URL('http://localhost/api/gacha/draw'), account: {}, supportRequestContext: local,
      supportMutationDecision: {actionKey: 'gacha.draw'}, HttpError, json() {}, requestBody() {}, queueOwnershipCommand() {},
      getOwnershipCommandView() {}, gachaLive: {}, supportContextFromAccount: () => local,
      assertSupportSessionDispatchActive: async () => {order.push('validate'); if (!active) throw new Error('revoked');},
      supportActionAuditForResponse: () => order.push('audit'), handleGachaRequest: async () => {order.push('gacha'); return true;}});
    if (active) {await execute(); assert.deepEqual(order, ['validate', 'audit', 'gacha']);}
    else {await assert.rejects(execute(), /revoked/); assert.deepEqual(order, ['validate']);}
  }
});
