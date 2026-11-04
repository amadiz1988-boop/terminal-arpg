import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { AsyncResource } from 'node:async_hooks';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { databaseQueueFull, queueFullResponse } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { requestIntent, withRequestIntent, currentDatabaseWriteKey, noteWrite } from '../ops/ro-stack/command-request-intent.mjs';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';
import { createCommandGate } from '../ops/ro-stack/command-gate.mjs';
import { createWebAuthSession } from '../ops/ro-stack/web-auth-session.mjs';
import { newCharacterSql } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';

function functionsNamed(names) {
  return ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text))
    .map(n => source.slice(n.getStart(ast), n.end)).join('\n');
}

// Extract actual functions without importing Dashboard's DB/server startup.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const declarations = ast.statements.filter(n => ts.isFunctionDeclaration(n) && ['sql', 'executeSql'].includes(n.name?.text))
  .map(n => source.slice(n.getStart(ast), n.end)).join('\n');
const admission = await import('../ops/ro-stack/database-write-admission.mjs').catch(() => null);
const deferred = () => Promise.withResolvers();

async function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const metrics = { total: 0, errors: 0, rates: [], latencies: [] };
  const started = deferred(), release = deferred(), statements = [];
  const database = createDashboardDatabase({ host: 'unused.invalid', user: 'unused', database: 'unused' });
  database.pool.getConnection = async () => ({
    release() {},
    async query(statement) {
      statements.push(statement);
      if (statement === 'UPDATE blocker') { started.resolve(); await release.promise; }
      if (statement === 'UPDATE uncertain') throw Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
      return [[['stored']], []];
    },
  });
  t.after(async () => { release.resolve(); await database.close(); });
  const queue = admission?.createDatabaseWriteAdmission({ now: () => Date.now(), metrics,
    eventLoopDelaySample: () => ({ maxMs: 12.5, windowStartMs: 0, windowEndMs: Date.now() }) });
  let writes = 0;
  const bindings = {
    databaseQueue: Promise.resolve(), databaseWriteAdmission: queue,
    currentDatabaseWriteKey,
    databasePool: database, databaseMetrics: metrics, databaseQueryCounter: { count() {} },
    databaseQueueFull, noteWorldRead() {}, noteWrite() { writes++; noteWrite(); },
    webHotPathDiagnosticEnabled: false, withWebLatencyStage: (_stage, op) => op(),
    performance: { now: () => Date.now() }, dashboardStartupTiming: new Set(['first_sql_start']),
    recordRate() {}, setTimeout, clearTimeout,
  };
  const sql = vm.runInNewContext(`${declarations}\nsql`, bindings);
  const blocker = sql('UPDATE blocker', 'player_required', 'char:1');
  await started.promise;
  return { sql, blocker, release, statements, queue, metrics, writes: () => writes };
}
const settle = promise => promise.then(value => ({ value }), error => ({ error }));
const flush = async () => { for (let i = 0; i < 32; i++) await Promise.resolve(); };

async function health(queue, metrics) {
  let branch;
  const visit = node => {
    if (ts.isIfStatement(node) && node.expression.getText(ast) === "url.pathname === '/api/internal/health'") branch = node.getText(ast);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.ok(branch, 'exercise the existing internal health response');
  const summary = () => ({});
  const handler = vm.runInNewContext(`(async () => { ${branch} })`, {
    url: new URL('http://fixture/api/internal/health'), request: {}, response: {},
    loopbackRequest: () => true, json: (_response, status, body) => ({ status, body }),
    serviceHealth: async () => [], notifyPersistentAgentCommand: { enabled: false }, process,
    eventLoopLagSummary: summary, gcMetrics: { count: 0, durationMs: 0 }, requestMetricsSummary: summary,
    databaseMetrics: metrics, databaseWriteAdmission: queue, summarizeRate: summary, percentile: () => 0,
    databasePool: { config: {} }, webActivityWriter: { stats: summary }, productionMetricsStartedAt: 0,
    logProjectionMetrics: {}, logProjectionCache: new Map(), logProjectionLineLimit: 0,
    webPresenceSummary: summary, characterProjectionCache: { summary }, combatSseBroker: { summary },
    publicObservationPolicy: summary, webExperienceTelemetry: { status: summary }, WEB_EXPERIENCE_CANARY_ACTIONS: [],
    webExperienceHealth: { status: summary },
  });
  const response = await handler();
  assert.equal(response.status, 200);
  return JSON.parse(JSON.stringify(response.body.runtime.database.writeAdmission));
}

test('public command dispatch keeps only the newest 200 anonymous refusal events in internal health', async t => {
  const f = await fixture(t), gate = createCommandGate();
  const pending = settle(f.sql('UPDATE waiting', 'player_required', 'account:private-owner'));
  const submit = () => gate.dispatch({ method: 'POST', path: '/api/preferences' }, () =>
    f.sql('UPDATE secret_value', 'player_required', 'account:private-owner'));
  for (let i = 1; i <= 202; i++) {
    t.mock.timers.tick(1);
    let outcome;
    const refusal = settle(submit()).then(result => { outcome = result; });
    await flush();
    assert.ok(outcome, 'a refusal must settle without releasing the active writer');
    await refusal;
    assert.equal(outcome.error?.reason, 'keyed');
  }
  const stats = await health(f.queue, f.metrics), observation = stats.observability;
  assert.equal(observation.eventLimit, 200);
  assert.equal(observation.eventsLost, 2);
  assert.equal(observation.recentEvents.length, 200);
  const first = observation.recentEvents[0], last = observation.recentEvents.at(-1);
  assert.equal(first.at, new Date(3).toISOString(), 'the two oldest events must be discarded');
  assert.equal(last.at, new Date(202).toISOString());
  assert.equal(last.reason, 'keyed');
  assert.equal(last.kind, 'rejected');
  assert.equal(last.keyClass, 'account');
  assert.equal(last.operationClass, 'account_write');
  assert.equal(last.queueWaitMs, 0);
  assert.deepEqual(last.holder, { operationClass: 'character_write', heldMs: 202 });
  assert.equal(last.eventLoopDelayMs, 12.5);
  assert.deepEqual(last.eventLoopDelayWindow, { startMs: 0, endMs: 202, statistic: 'max' });
  assert.doesNotMatch(JSON.stringify(observation), /private-owner|secret_value|char:1|account:/);
  f.release.resolve();
  await Promise.all([f.blocker, pending]);
});

test('health exports fixed wait and hold buckets plus slow operations without changing scheduling', async t => {
  const f = await fixture(t), gate = createCommandGate();
  const pending = gate.dispatch({ method: 'POST', path: '/api/preferences' }, () =>
    f.sql('UPDATE queued', 'player_required', 'account:private-account'));
  t.mock.timers.tick(125);
  f.release.resolve();
  await Promise.all([f.blocker, pending]);
  await flush();
  const observation = (await health(f.queue, f.metrics)).observability;
  assert.deepEqual(observation.queueWaitMs, { boundsMs: [1, 5, 10, 25, 50, 100, 250, 1000], counts: [1, 0, 0, 0, 0, 0, 1, 0, 0] });
  assert.deepEqual(observation.operationHoldMs, { boundsMs: [1, 5, 10, 25, 50, 100, 250, 1000], counts: [1, 0, 0, 0, 0, 0, 1, 0, 0] });
  assert.equal(observation.slowThresholdMs, 100);
  assert.equal(observation.recentEvents.length, 2, 'slow hold and slow queue wait both leave evidence');
  const [held, waited] = observation.recentEvents;
  assert.equal(held.kind, 'slow');
  assert.equal(held.reason, 'slow');
  assert.equal(held.operationHoldMs, 125);
  assert.equal(held.queueWaitMs, 0);
  assert.deepEqual(held.holder, { operationClass: 'character_write', heldMs: 125 });
  assert.equal(waited.queueWaitMs, 125);
  assert.equal(waited.operationHoldMs, 0);
  assert.equal(waited.operationClass, 'account_write');
  assert.deepEqual(waited.holder, { operationClass: 'character_write', heldMs: 125 });
  assert.deepEqual(held.eventLoopDelayWindow, { startMs: 0, endMs: 125, statistic: 'max' });
  assert.equal(held.eventLoopDelayMs, 12.5);
  assert.deepEqual(f.statements, ['UPDATE blocker', 'UPDATE queued']);
  const snapshot = f.queue.stats();
  snapshot.observability.queueWaitMs.counts[0] = -1;
  snapshot.observability.recentEvents[0].holder.heldMs = -1;
  snapshot.observability.recentEvents[0].eventLoopDelayWindow.startMs = -1;
  assert.equal(f.queue.stats().observability.recentEvents[0].eventLoopDelayWindow.startMs, 0);
  assert.equal(f.queue.stats().observability.queueWaitMs.counts[0], 1);
  assert.equal(f.queue.stats().observability.recentEvents[0].holder.heldMs, 125);
  console.log('HEALTH_SAMPLE ' + JSON.stringify(await health(f.queue, f.metrics)));
});

// PROPOSAL F137: <=64 total admitted jobs, one waiting per character, 250ms before start.
test('total admission rejects the 65th write before retaining or executing it', async t => {
  const f = await fixture(t);
  const waiting = Array.from({ length: 63 }, (_, i) => settle(f.sql(`UPDATE queued_${i}`, 'player_required', `char:${i + 2}`)));
  const overflow = settle(f.sql('UPDATE overflow', 'player_required', 'char:1000'));
  await flush();
  f.release.resolve();
  const result = await overflow;
  await Promise.all([f.blocker, ...waiting]);
  assert.ok(result.error, 'unbounded outer Promise chain accepted the 65th write');
  assert.equal(databaseQueueFull(result.error), true);
  assert.equal(result.error.reason, 'full');
  assert.equal(f.queue.stats().observability.recentEvents[0].reason, 'full');
  assert.equal(result.error.message, '服務忙碌，請稍後再試');
  assert.equal(result.error.retryAfter, 1);
  assert.equal(f.statements.includes('UPDATE overflow'), false, 'refused write must execute zero SQL');
  const reply = queueFullResponse(result.error, new URL('http://fixture/api/preferences'), 'POST');
  assert.equal(reply.status, 503);
  assert.deepEqual(reply.body, { error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL' });
});

test('expired waiting write returns 503 while the blocker is still active and never executes', async t => {
  const f = await fixture(t);
  let settled = false;
  const waiting = settle(f.sql('UPDATE expired', 'player_required', 'char:2')).then(r => { settled = true; return r; });
  t.mock.timers.tick(250);
  await flush();
  const expiredBeforeRelease = settled;
  f.release.resolve();
  const result = await waiting;
  await f.blocker;
  assert.equal(result.error.reason, 'expired');
  const event = f.queue.stats().observability.recentEvents[0];
  assert.deepEqual(event, { at: new Date(250).toISOString(), kind: 'rejected', reason: 'expired',
    keyClass: 'character', operationClass: 'character_write', queueWaitMs: 250, operationHoldMs: 0,
    holder: { operationClass: 'character_write', heldMs: 250 }, eventLoopDelayMs: 12.5,
    eventLoopDelayWindow: { startMs: 0, endMs: 250, statistic: 'max' } });
  assert.deepEqual(f.queue.stats().observability.queueWaitMs.counts, [1, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.equal(f.statements.includes('UPDATE expired'), false, 'deadline must be checked before DB execution');
  assert.equal(expiredBeforeRelease, true, 'expiry must settle without waiting for active SQL');
  assert.equal(queueFullResponse(result.error, new URL('http://fixture/api/automation'), 'POST').status, 503);
});

test('started SQL is never rejected or released at the waiting deadline', async t => {
  const f = await fixture(t);
  let settled = false;
  const running = settle(f.blocker).then(r => { settled = true; return r; });
  t.mock.timers.tick(2500);
  await flush();
  assert.equal(settled, false, 'already sent SQL must await its real outcome');
  assert.deepEqual(f.statements, ['UPDATE blocker']);
  f.release.resolve();
  assert.deepEqual(await running, { value: 'stored' });
  assert.equal(f.writes(), 1);
});

test('one waiting write per character, distinct characters remain independent', async t => {
  const f = await fixture(t);
  const first = settle(f.sql('UPDATE first', 'player_required', 'char:2'));
  const duplicate = settle(f.sql('UPDATE duplicate', 'player_required', 'char:2'));
  const other = settle(f.sql('UPDATE other', 'player_required', 'char:3'));
  await flush();
  f.release.resolve();
  assert.ok((await duplicate).error);
  assert.equal((await duplicate).error.reason, 'keyed');
  assert.deepEqual(await first, { value: 'stored' });
  assert.deepEqual(await other, { value: 'stored' });
  await f.blocker;
  assert.deepEqual(f.statements, ['UPDATE blocker', 'UPDATE first', 'UPDATE other']);
  await flush();
  assert.deepEqual(f.queue.stats(), { admitted: 3, full: 0, keyed: 1, expired: 0, started: 3, completed: 3, failed: 0, peak: 3, active: 0, waiting: 0, keys: 0,
    observability: { eventLimit: 200, slowThresholdMs: 100, eventsLost: 0, holder: null,
      queueWaitMs: { boundsMs: [1, 5, 10, 25, 50, 100, 250, 1000], counts: [3, 0, 0, 0, 0, 0, 0, 0, 0] },
      operationHoldMs: { boundsMs: [1, 5, 10, 25, 50, 100, 250, 1000], counts: [3, 0, 0, 0, 0, 0, 0, 0, 0] },
      recentEvents: [{ at: new Date(0).toISOString(), kind: 'rejected', reason: 'keyed', keyClass: 'character',
        operationClass: 'character_write', queueWaitMs: 0, operationHoldMs: 0,
        holder: { operationClass: 'character_write', heldMs: 0 }, eventLoopDelayMs: 12.5,
        eventLoopDelayWindow: { startMs: 0, endMs: 0, statistic: 'max' } }],
    } });
});

test('a late timer cannot let an overdue write start; expired keys and slots are reusable', async () => {
  let time = 0;
  const queue = admission.createDatabaseWriteAdmission({ now: () => time });
  const release = deferred(), begun = deferred();
  const active = queue.run('char:1', () => { begun.resolve(); return release.promise; });
  await begun.promise;
  let executions = 0;
  const expired = settle(queue.run('char:2', () => { executions++; }));
  time = 250; // Move the monotonic clock without running a timer callback.
  release.resolve();
  await active;
  assert.ok((await expired).error);
  assert.equal(executions, 0);
  assert.equal(await queue.run('char:2', () => 'new'), 'new');
  await flush();
  assert.equal(queue.stats().waiting, 0);
  assert.equal(queue.stats().keys, 0);
});

test('N=1000 burst retains exactly 64 jobs and rejects 936 with zero executions', async t => {
  const f = await fixture(t);
  const burst = Array.from({ length: 999 }, (_, i) => settle(f.sql(`UPDATE burst_${i}`, 'player_required', `char:${i + 2}`)));
  await flush();
  assert.equal(f.queue.stats().active, 1);
  assert.equal(f.queue.stats().waiting, 63);
  assert.equal(f.queue.stats().full, 936);
  assert.equal(f.queue.stats().peak, 64);
  assert.deepEqual(f.statements, ['UPDATE blocker']);
  t.mock.timers.tick(250);
  await Promise.all(burst);
  assert.equal(f.queue.stats().expired, 63);
  assert.equal(f.queue.stats().waiting, 0);
  assert.equal(f.queue.stats().keys, 0);
  f.release.resolve();
  await f.blocker;
});

test('SELECT bypasses write admission and a started mutation error is uncertain, never retrying SQL', async t => {
  const f = await fixture(t);
  assert.equal(await f.sql('SELECT fixture'), 'stored');
  const pending = settle(f.sql('UPDATE uncertain', 'player_required', 'char:2'));
  f.release.resolve();
  const error = (await pending).error;
  await f.blocker;
  assert.equal(databaseQueueFull(error), false);
  assert.equal(error.code, 'ECONNRESET');
  assert.equal(f.statements.filter(s => s === 'UPDATE uncertain').length, 1);
  assert.equal(f.writes(), 2);
  await flush();
  assert.equal(f.queue.stats().failed, 1);
  assert.equal(f.queue.stats().active, 0);
});

test('request intent provides the character key; first refusal and resend keep existing admission semantics', async t => {
  const f = await fixture(t);
  const account = { accountId: 10, characterId: 2 };
  const body = { commandId: '00000000-0000-4000-8000-000000000001' };
  const intent = requestIntent(account, body, '/api/automation');
  const first = withRequestIntent(intent, () => settle(f.sql('UPDATE first')));
  await flush();
  assert.equal(withRequestIntent(intent, currentDatabaseWriteKey), 'char:2');
  for (const [resend, expected] of [[false, 'refused'], [true, 'unknown']]) {
    const submit = createItemActionAdmission({ HttpError: Error });
    let finished = false;
    const pending = settle(submit(account, body, () => f.sql('UPDATE refused'), '/api/automation', { resend }))
      .then(result => { finished = true; return result; });
    await flush();
    assert.equal(finished, true, 'same-key refusal must settle before the active SQL completes');
    const { error } = await pending;
    assert.equal(admissionVerdict(error), expected);
    assert.equal(f.statements.includes('UPDATE refused'), false);
  }
  f.release.resolve();
  await Promise.all([first, f.blocker]);
});

test('authenticated non-command requests use account keys without merging different accounts', async t => {
  const f = await fixture(t);
  const gate = createCommandGate();
  const session = createWebAuthSession({
    cookie: request => request.token, tokenHash: token => token,
    sessionCache: new Map(['a', 'b'].map((token, i) => [token, { account: { accountId: i + 10 }, expiresAt: 1000 }])),
    clock: () => 0,
  });
  const submit = token => gate.dispatch({ method: 'GET', path: '/api/account' }, async () => {
    const account = await session.sessionAccount({ token });
    assert.equal(currentDatabaseWriteKey(), `account:${account.accountId}`);
    return f.sql(`UPDATE account_${token}`);
  });
  const a = settle(submit('a')), b = settle(submit('b')), duplicate = settle(submit('a'));
  await flush();
  assert.equal(f.queue.stats().waiting, 2);
  assert.equal(f.queue.stats().keyed, 1);
  f.release.resolve();
  assert.ok((await duplicate).error);
  assert.equal((await a).value, 'stored');
  assert.equal((await b).value, 'stored');
  await f.blocker;
  assert.equal(currentDatabaseWriteKey(), null);
});

test('login uses its own key and unowned maintenance writes only share the total bound', async t => {
  const f = await fixture(t);
  const session = createWebAuthSession({
    clientAddress: () => 'fixture', consumeRateLimit: () => true,
    loginFailures: { isBlocked: () => false },
  });
  const login = name => session.attemptLogin({}, name, () => {
    assert.equal(currentDatabaseWriteKey(), `login:${name.toLowerCase()}`);
    return f.sql(`UPDATE login_${name}`);
  });
  const first = settle(login('Alice')), other = settle(login('Bob')), duplicate = settle(login('ALICE'));
  const maintenance = [settle(f.sql('UPDATE maintenance_a')), settle(f.sql('UPDATE maintenance_b'))];
  await flush();
  assert.equal(f.queue.stats().waiting, 4);
  assert.equal(f.queue.stats().keyed, 1);
  f.release.resolve();
  assert.ok((await duplicate).error);
  assert.equal((await first).value.result, 'stored');
  assert.equal((await other).value.result, 'stored');
  await Promise.all([f.blocker, ...maintenance]);
  assert.equal(currentDatabaseWriteKey(), null);
});

test('queued operations preserve their own async request context, not the preceding writer context', async () => {
  const queue = admission.createDatabaseWriteAdmission();
  const release = deferred(), begun = deferred();
  const a = requestIntent({ accountId: 1, characterId: 1 }, {}, 'fixture');
  const b = requestIntent({ accountId: 2, characterId: 2 }, {}, 'fixture');
  const first = withRequestIntent(a, () => queue.run('char:1', () => { begun.resolve(); return release.promise; }));
  await begun.promise;
  const second = withRequestIntent(b, () => queue.run('char:2', () => currentDatabaseWriteKey()));
  release.resolve();
  await first;
  assert.equal(await second, 'char:2');
});

test('an async callback outliving a completed logical write cannot reuse its slot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const queue = admission.createDatabaseWriteAdmission();
  const later = await queue.run('login:alice', () => AsyncResource.bind(() => queue.run('char:2', () => 'unsafe')));
  await flush();
  const hold = deferred(), begun = deferred();
  t.after(() => hold.resolve());
  const active = queue.run('char:1', () => { begun.resolve(); return hold.promise; });
  await begun.promise;
  const first = settle(queue.run('char:2', () => 'stored'));
  const pending = settle(later());
  await flush();
  hold.resolve();
  await Promise.all([active, first]);
  assert.ok((await pending).error, 'completed lease must not grant unbounded future writes');
});

test('local HTTP catches preserve pre-start overload for the common 503 response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const catches = [];
  const visit = node => {
    if (ts.isCatchClause(node) && ["'admin_agent_action_failed'", "'fixture_navigation_failed'", "'AUCTION_UNAVAILABLE'"]
      .some(marker => node.block.getText(ast).includes(marker))) catches.push(node.getText(ast));
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.equal(catches.length, 4);
  const queue = admission.createDatabaseWriteAdmission();
  const hold = deferred(), begun = deferred();
  t.after(() => hold.resolve());
  const active = queue.run('block', () => { begun.resolve(); return hold.promise; });
  await begun.promise;
  const first = settle(queue.run('char:1', () => 'stored'));
  let executed = false;
  const refused = settle(queue.run('char:1', () => { executed = true; }));
  await flush();
  hold.resolve();
  await Promise.all([active, first]);
  const { error } = await refused;
  assert.equal(executed, false, 'refused work must not execute');
  assert.ok(error);
  for (const clause of catches) {
    const handler = vm.runInNewContext(`(async function(input) { try { throw input; } ${clause} })`, {
      HttpError: class extends Error {}, console: { error() {} }, response: {},
      agentCharId: 1, agentAction: 'farm', requestedCharId: 1,
      recordRolloutEvent: async () => {}, sql() {}, json: (_r, status, body) => ({ status, body }),
    });
    const result = await settle(handler(error));
    assert.equal(result.error, error, 'local catch must not turn overload into a 500 or discard Retry-After');
    assert.equal(queueFullResponse(result.error, new URL('http://fixture/api/admin/characters/1/agent/farm'), 'POST').status, 503);
  }
  hold.resolve();
  await Promise.all([active, first]);
});

test('character creation retains admission through its necessary starter inventory and grants', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const queue = admission.createDatabaseWriteAdmission({ now: () => Date.now() });
  const firstStarted = deferred(), firstRelease = deferred(), otherRelease = deferred();
  t.after(() => { firstRelease.resolve(); otherRelease.resolve(); });
  const statements = [];
  const create = vm.runInNewContext(functionsNamed(['createCharacterOnce']) + '\ncreateCharacterOnce', {
    newCharacterSql,
    characterPattern: /^[a-z]+$/, characterNameMaxBytes: 23, reservedCharacterNames: new Set(['server']),
    Buffer, Date, renewalStartStatusPoints: 48, escapeSql: value => value,
    sql: (statement, _category, key) => /^SELECT/.test(statement) ? Promise.resolve('') : queue.run(key, async () => {
      assert.equal(key, 'account:10');
      statements.push(statement);
      if (statements.length === 1) { firstStarted.resolve(); await firstRelease.promise; }
      return '';
    }),
  });
  const result = settle(create({ accountId: 10 }, 'alice', 0, 0, 'F'));
  await firstStarted.promise;
  const other = settle(queue.run('char:99', () => otherRelease.promise));
  firstRelease.resolve();
  await flush();
  t.mock.timers.tick(250);
  await flush();
  otherRelease.resolve();
  await other;
  const reply = await result;
  assert.equal(reply.error, undefined, 'saved character must not lose its necessary initialization to admission');
  assert.equal(reply.value, true);
  assert.equal(statements.length, 1, 'necessary initialization must not need a second admission');
  assert.match(statements[0], /INSERT INTO `char`/);
  assert.match(statements[0], /INSERT INTO inventory/);
  assert.match(statements[0], /web_character_grants/);
  await flush();
  assert.equal(queue.stats().active, 0);
  assert.equal(queue.stats().waiting, 0);
});

test('registration retains its admitted slot through password hashing and necessary credential writes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const queue = admission.createDatabaseWriteAdmission({ now: () => Date.now() });
  const digestStarted = deferred(), digestRelease = deferred(), hold = deferred();
  const statements = [];
  let created = false;
  const login = vm.runInNewContext(functionsNamed(['loginOrRegister', 'serializedLoginOrRegister', 'createWebPassword']) + '\nserializedLoginOrRegister', {
    databaseWriteAdmission: queue,
    accountGate: { run: async (_key, operation) => ({ result: await operation() }) },
    passwordAccountRejection: () => null, passwordLoginEnabled: true,
    accountPattern: /^[a-z]+$/, passwordPattern: /^.{8,}$/, automatedTestAccountPattern: /^jobtest_/,
    escapeSql: value => value, internalGamePassword: () => 'Ro_random',
    assertRegistrationAllowed: async () => {},
    randomBytes: () => Buffer.from('fixture'), Buffer, Date, HttpError: Error,
    tokenHash: token => token,
    webPasswordDigest: async () => { digestStarted.resolve(); await digestRelease.promise; return Buffer.from('digest'); },
    sql: statement => /^SELECT/.test(statement)
      ? Promise.resolve(created ? '10\tRo_random\tM\t0\tNULL\tNULL' : '')
      : queue.run('login:alice', () => { statements.push(statement); if (statement.startsWith('INSERT INTO login')) created = true; return ''; }),
  });
  const result = settle(login('alice', 'password1', 'F', 'fixture', true, 'password1'));
  await digestStarted.promise;
  t.mock.timers.tick(2500); // A started logical write keeps its slot, including required SQL after hashing.
  const burst = Array.from({ length: 64 }, (_, i) => settle(queue.run(`char:${i}`, () => hold.promise)));
  digestRelease.resolve();
  await flush();
  t.mock.timers.tick(250);
  await flush();
  hold.resolve();
  await Promise.all(burst);
  const reply = await result;
  assert.equal(reply.error, undefined, 'admission must not interrupt an already started account creation');
  assert.equal(reply.value.registered, true);
  assert.equal(statements.filter(s => s.startsWith('INSERT INTO web_accounts')).length, 1);
  assert.equal(statements.filter(s => s.includes('INSERT INTO web_sessions')).length, 1);
  await flush();
  assert.equal(queue.stats().active, 0);
  assert.equal(queue.stats().waiting, 0);
});
