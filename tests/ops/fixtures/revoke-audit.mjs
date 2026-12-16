import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createServer, request as httpRequest} from 'node:http';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import {createWebAuthSession} from '../../../ops/ro-stack/web-auth-session.mjs';
import {createAdminAuth} from '../../../ops/ro-stack/admin-access-auth.mjs';
import {localAdminPlayerActor, LOCAL_ADMIN_CLI} from '../../../ops/ro-stack/local-admin-player-session.mjs';
import {adminTokenGate} from '../../../ops/ro-stack/web-auth-throttle.mjs';
import * as support from '../../../ops/ro-stack/support-session.mjs';
import {admissionVerdict, withAdmission} from '../../../ops/ro-stack/command-admission-mark.mjs';
import {queueFullResponse, databaseQueueFull} from '../../../ops/ro-stack/dashboard-query-monitor.mjs';
import {codedErrorBody} from '../../../ops/ro-stack/password-account-gate.mjs';
import {httpErrorStatus} from '../../../ops/ro-stack/http-error-status.mjs';

const scenario = process.argv[2] ?? 'audit-failure';
const mutation = process.argv[3] ?? '';
const auditFailure = ['audit-failure', 'reconnect-during-update'].includes(scenario);
const id = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const adminToken = 'synthetic-revoke-admin';
const now = 1_800_000_000_000;
const cache = new Map(), closed = [], statements = [], errors = [];
let revoked = scenario === 'already-revoked' ? now - 1 : null;
const entries = new Map([['target-a', id], ['target-b', id], ['other-support', otherId], ['ordinary', null]]);
const fields = values => values.map(value => value == null ? 'NULL' : value).join('\t');
const contextRow = () => fields([id, 'operator', 7, 22, 'synthetic support', 'OBSERVE_ONLY', 'ADMIN_SUPPORT_UI', now - 100, now + 60000, revoked]);
async function sql(query) {
  statements.push(query);
  if (query.startsWith('SELECT support_session_id')) return scenario === 'not-found' ? '' : contextRow();
  if (query.startsWith('SELECT l.account_id')) {
    const token = [...entries.keys()].find(value => query.includes(createHash('sha256').update(value).digest('hex')));
    assert.ok(token, 'SQL auth lookup must name a fixture token');
    const supportId = entries.get(token);
    return fields([7, 'player', 'M', 22, 'Hero', 0, 1, 2, now + 60000, null, 7, 40, 20,
      supportId, supportId ? 'operator' : null, supportId ? 22 : null, 'synthetic support', 'OBSERVE_ONLY',
      'ADMIN_SUPPORT_UI', now - 100, supportId === id ? revoked : null]);
  }
  if (query.startsWith('UPDATE web_sessions SET support_revoked_at=')) {
    // A real reconnect can materialize the still-valid row while UPDATE is pending.
    if (scenario === 'reconnect-during-update' && revoked === null)
      assert.ok(await webAuthSession.connectAccount({headers: {cookie: 'ro_session=target-a'}}));
    revoked = now;
    return '';
  }
  if (query.startsWith('INSERT INTO web_support_session_events')) {
    if (auditFailure) throw new Error('synthetic audit INSERT failed');
    return '';
  }
  assert.fail('unexpected SQL: ' + query);
}
const adminAuth = createAdminAuth({localActor: request =>
  localAdminPlayerActor(request, 'operator', adminToken, request.socket.remoteAddress)});
const bindings = {
  webAuthSession: {invalidate: hash => webAuthSession.invalidate(hash)},
  sessionAccount: (...args) => webAuthSession.sessionAccount(...args),
  ...support, LOCAL_ADMIN_CLI, createHash, sql, sessionCache: cache, Buffer, URL, performance, Error,
  Date: class extends Date {static now() {return now;}},
  console: {error: (...args) => errors.push(args.map(String).join(' '))},
  process: {env: {}}, securityHeaders: {}, addWebLatencyDuration() {},
  admissionVerdict, withAdmission, queueFullResponse, databaseQueueFull, codedErrorBody, httpErrorStatus,
  PLAYER_REFUSAL_CODES: new Set(),
  escapeSql: value => String(value).replaceAll("'", "''"),
  adminActorFromRequest: request => adminAuth.identity(request)?.actorAdminId ?? null,
  adminRecoveryTransportContext: () => null,
  adminTokenGate, clientAddress: request => request.socket.remoteAddress,
  recordRequestMetric() {}, metricDomain: () => 'test',
  petRouteDisabled: () => false, discordRouteHandler: async () => false, googleRouteHandler: async () => false,
  isPlayerCommandRoute: () => false, mutationMethods: new Set(['POST', 'PUT', 'DELETE']),
};
// Keep the entire production HTTP handler and its error path; omit only unrelated startup.
// registerHooks transforms the source in memory for both extraction and mutation.
const names = new Set(['HttpError', 'cookie', 'tokenHash', 'json', 'requestOrigin', 'mutationOriginAllowed',
  'publicErrorMessage', 'playerRefusalCode', 'supportContextFromAccount', 'recordSupportSessionEvent',
  'revokeSupportSession', 'revokeSupportSessionByHolder', 'handleDashboardRequest']);
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'revoke-audit:dashboard' ? {url: specifier, shortCircuit: true} : next(specifier, context);
  },
  load(url, context, next) {
    if (url !== 'revoke-audit:dashboard') return next(url, context);
    let source = readFileSync(new URL('../../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../../../ops/ro-stack/web-auth-session.mjs', import.meta.url), 'utf8');
    if (mutation) {
      const loop = '  for (const [hash, cached] of sessionCache)\n    if (cached.account?.supportSessionId === supportSessionId) webAuthSession.invalidate(hash);\n';
      assert.equal(source.split(loop).length, 2, 'unique mutation target');
      source = source.replace(loop, '');
      if (['audit-first', 'audit-failure-return'].includes(mutation)) {
        const tail = '  return { revoked: true, supportSessionId, revokedAt: now };';
        assert.equal(source.split(tail).length, 2, 'unique mutation tail');
        source = source.replace(tail, loop + tail);
        if (mutation === 'audit-failure-return') {
          const start = source.indexOf('    await recordSupportSessionEvent({', source.indexOf('async function revokeSupportSession('));
          const end = source.indexOf('\n    });', start) + '\n    });'.length;
          assert.ok(start > 0 && end > start, 'mutation audit call found');
          source = source.slice(0, start) + '    try {\n' + source.slice(start, end) +
            '\n    } catch { return {revoked: false, supportSessionId}; }' + source.slice(end);
        }
      } else assert.equal(mutation, 'skip-invalidate');
      console.log('MUTATION_APPLIED ' + mutation);
    }
    const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const declarations = ast.statements.filter(node =>
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && names.has(node.name?.text));
    assert.equal(declarations.length, names.size, 'all production declarations found');
    return {format: 'module', shortCircuit: true, source:
      `const {${Object.keys(bindings).join(',')}} = globalThis.revokeAuditBindings;\n` +
      declarations.map(node => node.getText(ast)).join('\n') +
      '\nexport {handleDashboardRequest, cookie, tokenHash, supportContextFromAccount, recordSupportSessionEvent};'};
  },
});
globalThis.revokeAuditBindings = bindings;
const production = await import('revoke-audit:dashboard');
const webAuthSession = createWebAuthSession({
  cookie: production.cookie, tokenHash: production.tokenHash, sessionCache: cache, sql, clock: () => now,
  supportContextFromAccount: production.supportContextFromAccount,
  recordSupportSessionEvent: production.recordSupportSessionEvent,
  recordSupportUsed: async () => {}, noteWebActivity() {}, closeSession: hash => closed.push(hash),
});
const server = createServer((request, response) => production.handleDashboardRequest(request, response));
const call = (method, path, token, admin = false) => new Promise((resolve, reject) => {
  const port = server.address().port;
  const request = httpRequest({host: '127.0.0.1', port, method, path,
    headers: {origin: `http://127.0.0.1:${port}`, ...(token ? {cookie: 'ro_session=' + token} : {}),
      ...(admin ? {'x-ro-local-admin-token': adminToken} : {})}}, response => {
    let body = '';
    response.on('data', chunk => {body += chunk;});
    response.on('end', () => resolve({status: response.statusCode, body: JSON.parse(body)}));
  });
  request.on('error', reject); request.end();
});
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  for (const token of entries.keys()) {
    const request = {headers: {cookie: 'ro_session=' + token}, socket: {remoteAddress: '127.0.0.1'}};
    // Materialize a valid grant before simulating a DB-side already-revoked session.
    const saved = revoked; revoked = null;
    assert.ok(await webAuthSession.connectAccount(request)); revoked = saved;
  }
  const response = await call('POST', `/api/admin/support-sessions/${id}/revoke`, null, scenario !== 'unauthorized');
  if (scenario === 'not-found' || scenario === 'unauthorized') {
    assert.equal(response.status, scenario === 'not-found' ? 404 : 403);
    assert.equal(closed.length, 0);
    assert.equal(cache.size, 4);
  } else {
    // Public holder-revoke route must reject every previously warmed target cookie.
    // It returns 200 for an active cookie, so reconnect SQL cannot conceal stale grants.
    for (const token of ['target-a', 'target-b']) {
      const denied = await call('POST', '/api/support-session/revoke', token);
      assert.equal(denied.status, 401, 'revoked support cookie must be refused after audit failure: ' + token +
        ' ' + JSON.stringify({response: denied, errors}));
    }
    assert.equal(cache.size, 2, 'unrelated support and ordinary grants survive');
    for (const token of ['other-support', 'ordinary'])
      assert.ok(await webAuthSession.sessionAccount({headers: {cookie: 'ro_session=' + token}}),
        'unrelated grant stays usable: ' + token);
    assert.deepEqual(closed.sort((a, b) => a.localeCompare(b)),
      ['target-a', 'target-b'].map(production.tokenHash).sort((a, b) => a.localeCompare(b)));
    if (auditFailure) {
      assert.equal(response.status, 400, 'keep the existing generic Error response status');
      assert.equal(response.body.error, '伺服器操作失敗');
      assert.ok(errors.some(line => line.includes('Dashboard request failed:') && line.includes('synthetic audit INSERT failed')),
        'administrator log must disclose failed audit INSERT');
    } else {
      assert.equal(response.status, 200);
      assert.equal(response.body.revoked, true);
      assert.equal(errors.some(line => line.includes('audit INSERT failed')), false);
    }
    assert.equal(statements.filter(query => query.startsWith('INSERT INTO web_support_session_events')).length,
      scenario === 'already-revoked' ? 0 : 1, 'audit is attempted once, never retried');
    for (const token of ['target-a', 'target-b'])
      assert.equal(await webAuthSession.connectAccount({headers: {cookie: 'ro_session=' + token}}), null,
        'DB revocation must also reject reconnect');
  }
  console.log('REVOKE_AUDIT_PASS ' + scenario);
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  delete globalThis.revokeAuditBindings;
}
