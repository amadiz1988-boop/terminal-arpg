import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { databaseQueueFull, queueFullResponse } from '../ops/ro-stack/dashboard-query-monitor.mjs';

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
      return [[['stored']], []];
    },
  });
  t.after(async () => { release.resolve(); await database.close(); });
  const queue = admission?.createDatabaseWriteAdmission({ now: () => Date.now(), metrics });
  let writes = 0;
  const bindings = {
    databaseQueue: Promise.resolve(), databaseWriteAdmission: queue,
    currentDatabaseWriteKey: () => null,
    databasePool: database, databaseMetrics: metrics, databaseQueryCounter: { count() {} },
    databaseQueueFull, noteWorldRead() {}, noteWrite() { writes++; },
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
