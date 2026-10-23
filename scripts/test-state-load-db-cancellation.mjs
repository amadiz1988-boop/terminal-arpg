import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import mysql from 'mysql2/promise';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { currentStateLoadSignal, withStateLoadSignal } from '../ops/ro-stack/state-load-context.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function database(t) {
  // Replace transport only; the real pool wrapper/queryText/formatter execute, no socket is opened.
  const db = createDashboardDatabase({ host: '127.0.0.1', port: 3308, user: 'fixture', database: 'fixture' });
  t.after(() => db.close());
  return db;
}

test('already-aborted SQL never acquires a connection', async t => {
  const db = database(t), controller = new AbortController(); let acquisitions = 0;
  db.pool.getConnection = async () => { acquisitions++; return { query: async () => [[[1]]], release() {} }; };
  controller.abort(new Error('fixture-cancel'));
  await assert.rejects(db.queryText('SELECT 1', { signal: controller.signal }), /fixture-cancel/);
  assert.equal(acquisitions, 0);
});

test('abort during acquisition releases the eventual connection without starting SQL', async t => {
  const db = database(t), controller = new AbortController(), acquire = deferred();
  let queries = 0, releases = 0, settled = false;
  db.pool.getConnection = () => acquire.promise;
  const task = db.queryText('SELECT 1', { signal: controller.signal }).finally(() => { settled = true; });
  const rejected = assert.rejects(task, /fixture-cancel/);
  controller.abort(new Error('fixture-cancel'));
  await turn();
  assert.equal(settled, false, 'uncancellable acquire must remain accounted for');
  acquire.resolve({ query: async () => { queries++; return [[[1]]]; }, release() { releases++; } });
  await rejected;
  assert.equal(queries, 0); assert.equal(releases, 1);
});

test('real acquisition timeout wrapper retains cancelled read until raw pool wait ends', async t => {
  const acquire = deferred(), controller = new AbortController(); let released = 0, queries = 0, settled = false;
  t.mock.method(mysql, 'createPool', () => ({ getConnection: () => acquire.promise, end: async () => {} }));
  const db = createDashboardDatabase({ acquireTimeoutMs: 5 });
  const task = db.queryText('SELECT 1', { signal: controller.signal }).finally(() => { settled = true; });
  const rejected = assert.rejects(task, /fixture-cancel/);
  await turn(); controller.abort(new Error('fixture-cancel'));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(settled, false, 'pool acquisition deadline cannot release the broker slot');
  acquire.resolve({ query: async () => { queries++; return [[[1]]]; }, release() { released++; } });
  await rejected; await db.close();
  assert.equal(queries, 0); assert.equal(released, 1);
});

test('request-local cancellation reaches unmodified SQL callers, not concurrent reads', async t => {
  const db = database(t), controller = new AbortController(); let queries = 0;
  db.pool.getConnection = async () => ({ query: async () => { queries++; return [[[1]]]; }, release() {} });
  await withStateLoadSignal(controller.signal, async () => {
    assert.equal(await db.queryText('SELECT 1'), '1');
    controller.abort(new Error('fixture-cancel'));
    await assert.rejects(db.queryText('SELECT 2'), /fixture-cancel/);
  });
  assert.equal(currentStateLoadSignal(), undefined);
  assert.equal(await db.queryText('SELECT 3'), '1');
  assert.equal(queries, 2);
});

for (const transportError of [false, true]) {
  test(`abort during query waits for real settlement and prevents ${transportError ? 'transport retry' : 'late result'}`, async t => {
    const db = database(t), controller = new AbortController(), query = deferred();
    let acquisitions = 0, releases = 0, settled = false;
    db.pool.getConnection = async () => { acquisitions++; return {
      query: async () => { await query.promise; if (transportError) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' }); return [[[1]]]; },
      release() { releases++; },
    }; };
    const task = db.queryText('SELECT 1', { signal: controller.signal }).finally(() => { settled = true; });
    const rejected = assert.rejects(task, /fixture-cancel/);
    await turn(); controller.abort(new Error('fixture-cancel')); await turn();
    assert.equal(settled, false, 'mysql2 query has no proven server-side cancellation');
    assert.equal(releases, 0, 'do not free capacity before SQL ends');
    query.resolve(); await rejected;
    assert.equal(acquisitions, 1); assert.equal(releases, 1);
  });
}
