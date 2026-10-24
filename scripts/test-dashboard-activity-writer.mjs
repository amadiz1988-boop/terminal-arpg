import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createCoalescedKeyWriter } from '../ops/ro-stack/dashboard-write-scheduler.mjs';

const requestContext = new AsyncLocalStorage();

// Run the real activity entry without booting Dashboard or opening a database.
// TypeScript selects top-level declarations; assertions concern SQL effects only.
const dashboardUrl = new URL('../ops/ro-stack/dashboard.mjs', import.meta.url);
const source = readFileSync(dashboardUrl, 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const names = new Set(['webActivityWriteAt', 'webActivityWriter', 'noteWebActivity']);
const declarations = ast.statements.filter(node =>
  ts.isFunctionDeclaration(node) ? names.has(node.name?.text) :
    ts.isVariableStatement(node) && node.declarationList.declarations.some(row => names.has(row.name.getText(ast))));
const imports = {};
for (const node of ast.statements) {
  if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === './dashboard-write-scheduler.mjs') {
    Object.assign(imports, await import(new URL(node.moduleSpecifier.text, dashboardUrl)));
  }
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const settled = () => new Promise(resolve => setImmediate(resolve));
function harness() {
  const calls = [];
  let now = 100_000;
  const sql = statement => {
    const done = deferred();
    calls.push({ statement, store: requestContext.getStore(), ...done });
    return done.promise;
  };
  const entry = runInNewContext(declarations.map(node => node.getText(ast)).join('\n') +
    '\n({ note: noteWebActivity, size: () => webActivityWriteAt.size })',
  { ...imports, sql, Date: { now: () => now } }, { timeout: 1000 });
  return { ...entry, calls, time: value => { now = value; } };
}
function accountIds(statement) {
  const value = /WHERE account_id(?: IN \(([^)]+)\)|=(\d+));/.exec(statement);
  assert.ok(value, `activity UPDATE predicate: ${statement}`);
  return (value[1] ?? value[2]).split(',').map(Number);
}

test('F024: 1000 activity notes coalesce behind one in-flight UPDATE, each batch <=500', async () => {
  const h = harness();
  for (let id = 1; id <= 1000; id++) h.note(id);
  assert.equal(h.calls.length, 1, 'only the first account may write before completion');
  assert.deepEqual(accountIds(h.calls[0].statement), [1]);
  h.calls[0].resolve();
  await settled();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(accountIds(h.calls[1].statement), Array.from({ length: 500 }, (_, i) => i + 2));
  h.calls[1].resolve();
  await settled();
  assert.equal(h.calls.length, 3);
  assert.deepEqual(accountIds(h.calls[2].statement), Array.from({ length: 499 }, (_, i) => i + 502));
  h.calls[2].resolve();
  await settled();
  console.log('ACTIVITY burst accounts=1000 statements=3 (same synchronous burst only)');
});

function writerHarness(options = {}) {
  const calls = [];
  const writer = createCoalescedKeyWriter({ ...options, write: keys => {
    const done = deferred();
    calls.push({ keys, store: requestContext.getStore(), ...done });
    return done.promise;
  } });
  return { writer, calls };
}

test('R3: first and continuation activity SQL execute outside request ALS', async () => {
  const h = harness();
  requestContext.run({ request: 'first' }, () => { h.note(1); h.note(2); });
  assert.equal(h.calls[0].store, undefined);
  await requestContext.run({ request: 'completion' }, async () => {
    h.calls[0].resolve();
    await settled();
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].store, undefined);
  h.calls[1].resolve();
  await settled();
});

test('R4: repeating a pending key never reorders or duplicates it, including at capacity', async () => {
  const { writer, calls } = writerHarness({ maxPending: 3, maxBatch: 2 });
  writer.note(1);
  for (const key of [2, 3, 2, 4, 2]) writer.note(key);
  assert.equal(calls.length, 1);
  assert.equal(writer.stats().lost, 0);
  calls[0].resolve(); await settled();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].keys, [2, 3]);
  calls[1].resolve(); await settled();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].keys, [4]);
  calls[2].resolve(); await settled();
  assert.deepEqual(writer.stats(), { pending: 0, inFlight: false, sentStatements: 3,
    sentKeys: 4, lost: 0, failedBatches: 0, maxBatch: 2 });
});

test('same in-flight key can be noted for the next batch, never concurrently', async () => {
  const { writer, calls } = writerHarness();
  for (const key of [1, 1, 2, 1]) writer.note(key);
  assert.deepEqual(calls.map(call => call.keys), [[1]]);
  calls[0].resolve(); await settled();
  assert.deepEqual(calls.map(call => call.keys), [[1], [1, 2]]);
  calls[1].resolve(); await settled();
  assert.equal(writer.stats().sentKeys, 3);
});

test('default 4096 pending cap drops oldest with loss accounting and <=500 per batch', async () => {
  const { writer, calls } = writerHarness();
  for (let key = 1; key <= 5001; key++) writer.note(key);
  assert.equal(writer.stats().pending, 4096);
  assert.equal(writer.stats().lost, 904);
  for (let i = 0; i < calls.length; i++) { calls[i].resolve(); await settled(); }
  assert.equal(calls.length, 10);
  assert.deepEqual(calls.flatMap(call => call.keys), [1, ...Array.from({ length: 4096 }, (_, i) => i + 906)]);
  assert.equal(writer.stats().maxBatch, 500);
  assert.equal(writer.stats().inFlight, false);
});

for (const failure of ['sync', 'async']) {
  test(`${failure} failure counts the failed batch once, does not retry, and advances`, async () => {
    const calls = [];
    const first = deferred();
    const writer = createCoalescedKeyWriter({ maxBatch: 2, write: keys => {
      calls.push(keys);
      if (calls.length === 1) return first.promise;
      if (calls.length === 2) {
        if (failure === 'sync') throw Error('DB write refused');
        return Promise.reject(Error('DB write refused'));
      }
      return undefined;
    } });
    for (const key of [1, 2, 3, 4]) writer.note(key);
    first.resolve(); await settled();
    assert.deepEqual(calls, [[1], [2, 3], [4]]);
    assert.deepEqual(writer.stats(), { pending: 0, inFlight: false, sentStatements: 3,
      sentKeys: 4, lost: 2, failedBatches: 1, maxBatch: 2 });
  });
}

test('activity throttle expires at 30s, reorders refreshed keys for pruning, and timestamps at send', async () => {
  const h = harness();
  h.note(1);
  h.time(110_000); h.note(2);
  h.time(129_999); h.note(1);
  assert.equal(h.calls.length, 1);
  h.time(130_000); h.note(1);
  h.time(140_000); h.note(3);
  assert.equal(h.size(), 2, 'expired 2 is pruned despite refreshed 1');
  h.time(145_000);
  h.calls[0].resolve(); await settled();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(accountIds(h.calls[1].statement), [2, 1, 3]);
  for (const field of ['last_web_activity_at', 'updated_at', 'presence_updated_at'])
    assert.match(h.calls[1].statement, new RegExp(`${field}=145000`));
  h.calls[1].resolve(); await settled();
  h.time(175_000); h.note(4);
  assert.equal(h.size(), 1);
  h.calls[2].resolve(); await settled();
});

test('a completed activity write is suppressed until exactly 30 seconds', async () => {
  const h = harness();
  h.note(1);
  h.calls[0].resolve(); await settled();
  h.time(129_999); h.note(1);
  assert.equal(h.calls.length, 1);
  h.time(130_000); h.note(1);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(accountIds(h.calls[1].statement), [1]);
  h.calls[1].resolve(); await settled();
});

test('activity rejects non-positive, fractional, unsafe and nonnumeric account IDs', () => {
  const h = harness();
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, 'x', null, undefined]) h.note(id);
  assert.equal(h.calls.length, 0);
  assert.equal(h.size(), 0);
});
