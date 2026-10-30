import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { createAuctionService } from '../ops/ro-stack/auction-service.mjs';
import { WEB_OWN_ACTIONS } from '../ops/ro-stack/web-own-command-executor.mjs';
import {
  nonOverlappingTask, installUnhandledRejectionLogging, isPoolCapacityError,
} from '../ops/ro-stack/dashboard-background.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const config = { host: '127.0.0.1', port: 1, user: 'fixture', password: 'fixture', database: 'test_g271' };
test('baseline timer dies on an unhandled full-pool rejection', () => {
  const result = spawnSync(process.execPath, ['--unhandled-rejections=throw', '-e',
    "setInterval(() => { void Promise.reject(new Error('Queue limit reached.')); }, 5);"], { timeout: 3000, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Queue limit reached/);
});

test('slow async work skips overlapping ticks and resets after a rejection', async () => {
  let calls = 0;
  let release;
  const logs = [];
  const original = console.error;
  console.error = (message) => logs.push(message);
  try {
    const run = nonOverlappingTask(async () => {
      calls++;
      await new Promise((resolve) => { release = resolve; });
      throw new Error('Queue limit reached.');
    }, 'DEFERRED_FARM_RESTORE_FAILED');
    const pending = run();
    await Promise.all([run(), run(), run()]);
    assert.equal(calls, 1);
    release();
    await pending;
    const next = run();
    assert.equal(calls, 2);
    release();
    await next;
    assert.equal(logs.length, 2);
    assert.match(logs[0], /DEFERRED_FARM_RESTORE_FAILED code=DB_POOL_CAPACITY/);
  } finally { console.error = original; }
});

test('sync exceptions are caught without exposing secret messages', async () => {
  const original = console.error;
  const logs = [];
  console.error = (message) => logs.push(message);
  try {
    await nonOverlappingTask(() => { throw new Error('FIXTURE_SECRET_MUST_STAY_PRIVATE'); }, 'TASK_FAILED')();
    assert.equal(logs.join(''), 'TASK_FAILED code=UNEXPECTED_ERROR');
  } finally { console.error = original; }
});

test('process rejection handler keeps pool errors alive and fails fast otherwise', () => {
  const target = new EventEmitter();
  const exits = [];
  target.exit = (code) => exits.push(code);
  const original = console.error;
  console.error = () => {};
  const uninstall = installUnhandledRejectionLogging(target);
  try {
    for (const error of [new Error('Queue limit reached.'), new Error('No connections available.'),
      { code: 'DB_POOL_ACQUIRE_TIMEOUT' }, { code: 'ER_CON_COUNT_ERROR' }, { code: 'ER_TOO_MANY_USER_CONNECTIONS' }]) {
      assert.equal(isPoolCapacityError(error), true);
      target.emit('unhandledRejection', error);
    }
    assert.deepEqual(exits, []);
    target.emit('unhandledRejection', new Error('programming defect'));
    assert.deepEqual(exits, [1]);
  } finally { uninstall(); console.error = original; }
  assert.equal(target.listenerCount('unhandledRejection'), 0);
});

test('real mysql2 full queue rejects; timed-out mutations never run on late leases', async () => {
  const db = createDashboardDatabase({ ...config, poolSize: 1, queueLimit: 1, acquireTimeoutMs: 40 });
  const core = db.pool.pool;
  // One occupied slot in mysql2 itself; no connection or socket is created.
  core._allConnections.push({});
  let executed = 0;
  let released = 0;
  try {
    const waiting = db.queryText('UPDATE fixture SET value=1');
    const timedOut = assert.rejects(waiting, { code: 'DB_POOL_ACQUIRE_TIMEOUT' });
    await delay(5);
    assert.equal(core._connectionQueue.length, 1);
    await assert.rejects(db.queryText('SELECT 1'), /Queue limit reached/);
    await timedOut;
    const late = { _pool: core, query() { executed++; }, release() { released++; } };
    core.releaseConnection(late);
    await delay(5);
    assert.equal(executed, 0);
    assert.equal(released, 1);
    assert.equal(core._connectionQueue.length, 0);
  } finally { core._allConnections.shift(); await db.close(); }
});

test('lease release, read retry and single-attempt mutation on actual queryText', async () => {
  const db = createDashboardDatabase(config);
  let calls = 0;
  let releases = 0;
  let fail = true;
  db.pool.getConnection = async () => ({
    release() { releases++; },
    async query() {
      calls++;
      if (fail) { fail = false; throw Object.assign(new Error('transport lost'), { code: 'ECONNRESET' }); }
      return [[[7]], []];
    },
  });
  try {
    assert.equal(await db.queryText('SELECT 7'), '7');
    assert.equal(calls, 2);
    assert.equal(releases, 2);
    fail = true;
    await assert.rejects(db.queryText('UPDATE fixture SET value=7'), { code: 'ECONNRESET' });
    assert.equal(calls, 3);
    assert.equal(releases, 3);
  } finally { await db.close(); }
});

test('startup leaves world-state reconciliation to Native and only recovers bounded queued Web commands without timers', async () => {
  assert.equal((source.match(/\bsetInterval\(/g) ?? []).length, 1);
  assert.ok(!/setTimeout\(\s*async/.test(source));
  const forbidden = () => assert.fail('startup must not schedule reconciliation or query world state');
  let listens = 0, messages = 0, leases = 0, releases = 0;
  const queries = [];
  let recovered;
  const recoveryReleased = new Promise(resolve => { recovered = resolve; });
  const pool = {async getConnection() {
    assert.equal(listens, 1, 'recovery must start after listen');
    leases++;
    return {
      async query(statement, values) { queries.push({statement, values}); return [[], []]; },
      release() { releases++; recovered(); },
      beginTransaction:forbidden, commit:forbidden, rollback:forbidden,
    };
  }};
  const auctionService = createAuctionService({sql:forbidden, pool, character:forbidden,
    wake:forbidden, push:{publishSettled:forbidden}, catalog:forbidden});
  const context = {
    console: {log() { messages++; }}, port:18771, host:'127.0.0.1',
    dashboardServer: {listen(port, host, ready) {
      assert.equal(port,18771); assert.equal(host,'127.0.0.1'); listens++; ready();
    }},
    sql:forbidden, setInterval:forbidden, setTimeout:forbidden,
    startBackgroundInterval:forbidden, nonOverlappingTask:forbidden,
    reconcilePersistedRelocations:forbidden, reconcileRelocations:forbidden,
    reconcileNoviceOnboarding:forbidden, reconcileDirectAutoFarm:forbidden,
    reconcileDeferredFarmRestores:forbidden, reconcileAutomationWorkers:forbidden,
    restoreAutomationWorkers:forbidden, auctionService,
  };
  const start = source.indexOf('dashboardServer.listen(port, host,');
  assert.ok(start > 0);
  runInNewContext(source.slice(start), context);
  await recoveryReleased;
  await auctionService.idle();
  assert.equal(leases,1); assert.equal(releases,1);
  assert.equal(queries.length,1, 'empty recovery must not dispatch work or run cleanup');
  const [{statement, values}] = queries;
  assert.match(statement, /^SELECT .+ FROM persistent_agent_command WHERE command_status='QUEUED' AND action IN \('[a-z_,']+'\) ORDER BY command_seq LIMIT \?$/);
  assert.deepEqual(statement.match(/action IN \(([^)]+)\)/)[1].split(',').map(action => action.slice(1, -1)), [...WEB_OWN_ACTIONS]);
  assert.deepEqual(values, [2000]);
  assert.equal(listens,1); assert.equal(messages,1);
  assert.doesNotMatch(source, /(?:async )?function reconcile(?:Relocations|DeferredFarmRestores|DirectAutoFarm)\(/);
});
