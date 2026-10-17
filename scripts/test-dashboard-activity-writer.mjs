// G8L-211 P-WRITEQ-2 (P-WRITEQ design v2.1 §3.7, tests T14-T15): the Web-presence
// heartbeat is coalesced into UPDATE ... IN (<=500) with at most one statement in flight.
// Runs the actual dashboard.mjs sql() and noteWebActivity in a vm with a fake executeSql
// (manual completion, virtual clock). Never imports dashboard.mjs and never touches a DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const moduleUrl = new URL('../ops/ro-stack/dashboard-write-scheduler.mjs', import.meta.url);
const writerModule = await import(moduleUrl).catch(() => ({}));

function block(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, `missing function ${name}`);
  return source.slice(start, end + 2);
}
// Top-level bindings next to noteWebActivity (the writer instance, if dashboard has one).
const writerBinding = source.match(/^const webActivityWriter = [\s\S]*?\n?\}\);$|^const webActivityWriter = .*;$/m)?.[0] ?? '';
const writeBatchFn = /^function writeWebActivityBatch\(/m.test(source) ? block('writeWebActivityBatch') : '';

function accountIds(call) {
  const inList = call.statement.match(/WHERE account_id IN \(([\d,]+)\)/);
  if (inList) return inList[1].split(',').map(Number);
  const single = call.statement.match(/WHERE account_id=(\d+)/);
  return single ? [Number(single[1])] : [];
}

function harness({ fail = () => null } = {}) {
  const clock = { now: 1_800_000_000_000 };
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const executeSql = (statement) => {
    const call = { statement, done: false };
    calls.push(call);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    return new Promise((resolve, reject) => {
      call.finish = () => {
        if (call.done) return;
        call.done = true;
        inFlight -= 1;
        const error = fail(call, calls.length - 1);
        if (error) reject(error); else resolve('');
      };
    });
  };
  const context = {
    databaseQueue: Promise.resolve(),
    webHotPathDiagnosticEnabled: false,
    recordWebDiagnosticQuery() {},
    currentWebLatencyTrace: () => null,
    executeSql,
    webActivityWriteAt: new Map(),
    createCoalescedKeyWriter: writerModule.createCoalescedKeyWriter,
    Date: { now: () => clock.now },
  };
  const code = `${block('sql')}\n${writeBatchFn}\n${block('noteWebActivity')}\n${writerBinding}\n` +
    `({ sql, noteWebActivity, writer: typeof webActivityWriter === 'undefined' ? null : webActivityWriter,` +
    ` writeAt: typeof webActivityWriteAt === 'undefined' ? null : webActivityWriteAt })`;
  const api = runInNewContext(code, context, { timeout: 1_000 });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  const activity = () => calls.filter((c) => /^UPDATE web_account_activity\b/.test(c.statement));
  // Finish every open statement in order until nothing new starts.
  const drain = async () => {
    for (let guard = 0; guard < 20_000; guard += 1) {
      await settle();
      const open = calls.find((c) => !c.done);
      if (!open) return;
      open.finish();
    }
    throw new Error('drain did not converge');
  };
  return { ...api, clock, calls, activity, ids: accountIds, settle, drain, maxInFlight: () => maxInFlight };
}

test('T14/T14b: 1000 accounts in one tick become <=3 UPDATEs covering all, one in flight', async () => {
  const h = harness();
  for (let id = 1; id <= 1000; id += 1) h.noteWebActivity(id);
  await h.drain();
  const statements = h.activity();
  assert.ok(statements.length <= 3, `activity UPDATEs = ${statements.length}, want <=3`);
  const covered = new Set(statements.flatMap(h.ids));
  assert.equal(covered.size, 1000);
  for (const s of statements) assert.ok(h.ids(s).length <= 500, 'batch over 500 ids');
  assert.equal(h.maxInFlight(), 1);
});

test('T14a: same account is never written twice at once and keeps order; pending duplicates collapse', async () => {
  const h = harness();
  h.noteWebActivity(7);
  await h.settle();
  assert.equal(h.activity().length, 1, 'first batch starts at once');
  const first = h.activity()[0];
  h.clock.now += 31_000;
  h.noteWebActivity(7);
  h.noteWebActivity(8);
  h.clock.now += 31_000;
  h.noteWebActivity(8);
  await h.settle();
  assert.equal(h.activity().length, 1, 'no second activity statement while one is in flight');
  first.finish();
  await h.drain();
  const statements = h.activity();
  assert.equal(statements.length, 2, `got ${statements.length} statements`);
  assert.deepEqual(h.ids(statements[1]).sort((a, b) => a - b), [7, 8], 'account 8 written once');
  const stamp = (c) => Number(c.statement.match(/last_web_activity_at=(\d+)/)[1]);
  assert.ok(stamp(statements[1]) > stamp(statements[0]), 'later batch carries the later timestamp');
});

test('T14c: a batch failing with 1213/1205 is recorded as lost and never resent; later batches still go', async () => {
  const deadlock = Object.assign(new Error('Deadlock found'), { errno: 1213 });
  const lockWait = Object.assign(new Error('Lock wait timeout'), { errno: 1205 });
  const h = harness({ fail: (call) => (accountIds(call).includes(1) ? deadlock
    : accountIds(call).includes(2) ? lockWait : null) });
  h.noteWebActivity(1);
  h.noteWebActivity(2);
  await h.settle();
  h.calls[0].finish();
  await h.settle();
  h.noteWebActivity(3);
  await h.drain();
  assert.ok(h.writer, 'dashboard keeps a webActivityWriter');
  const stats = h.writer.stats();
  const written = h.activity().flatMap(h.ids);
  assert.equal(written.filter((id) => id === 1).length, 1, 'failed account 1 not resent');
  assert.equal(written.filter((id) => id === 2).length, 1, 'failed account 2 not resent');
  assert.ok(written.includes(3), 'next batch still sent after failures');
  assert.equal(stats.lost, 2);
  assert.equal(stats.failedBatches, 2);
  assert.equal(stats.inFlight, false);
  // Idempotent: absolute values only; re-noting within 30 s does not write, after 30 s writes once.
  for (const c of h.activity()) assert.match(c.statement, /SET last_web_activity_at=\d+,updated_at=\d+,last_presence_state='ONLINE',presence_updated_at=\d+ WHERE/);
  const before = h.activity().length;
  h.clock.now += 10_000;
  h.noteWebActivity(1);
  await h.drain();
  assert.equal(h.activity().length, before, 'throttled for 30 s');
  h.clock.now += 21_000;
  h.noteWebActivity(1);
  await h.drain();
  assert.equal(h.activity().length, before + 1);
});

test('T14d: on today\'s global write queue a command INSERT waits behind <=1 activity statement', async () => {
  const h = harness();
  for (let id = 1; id <= 1000; id += 1) h.noteWebActivity(id);
  const command = h.sql("INSERT IGNORE INTO persistent_agent_command (command_id,char_id) VALUES ('c',150001);");
  await h.drain();
  await command;
  const index = h.calls.findIndex((c) => c.statement.startsWith('INSERT IGNORE INTO persistent_agent_command'));
  assert.ok(index >= 0);
  assert.ok(index <= 1, `command queued behind ${index} statements`);
});

test('T15: pending set is capped at 4096 (drop oldest, counted); writeAt is pruned; no polling timer', async () => {
  const h = harness();
  h.noteWebActivity(1);
  await h.settle();
  for (let id = 2; id <= 5001; id += 1) h.noteWebActivity(id);
  assert.ok(h.writer, 'dashboard keeps a webActivityWriter');
  assert.equal(h.writer.stats().pending, 4096);
  assert.equal(h.writer.stats().lost, 5000 - 4096);
  await h.drain();
  const written = new Set(h.activity().flatMap(h.ids));
  assert.ok(!written.has(2), 'oldest pending dropped');
  assert.ok(written.has(5001), 'newest pending kept');
  assert.equal(h.activity().length, 1 + Math.ceil(4096 / 500));
  h.clock.now += 31_000;
  h.noteWebActivity(9_999);
  assert.equal(h.writeAt.size, 1, 'entries older than 30 s are pruned');
  const scheduler = readFileSync(moduleUrl, 'utf8');
  for (const text of [scheduler, block('noteWebActivity')])
    assert.doesNotMatch(text, /\bset(?:Interval|Timeout|Immediate)\s*\(|requestAnimationFrame/);
});

test('T15: the writer unit keeps one statement in flight and never retries (module contract)', async () => {
  assert.equal(typeof writerModule.createCoalescedKeyWriter, 'function', 'createCoalescedKeyWriter exported');
  const writes = [];
  const writer = writerModule.createCoalescedKeyWriter({
    write: (keys) => new Promise((resolve, reject) => writes.push({ keys, resolve, reject })),
    maxPending: 3,
    maxBatch: 2,
  });
  for (const key of [1, 2, 3, 4, 5]) writer.note(key);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].keys, [1]);
  assert.deepEqual(writer.stats(), { pending: 3, inFlight: true, sentStatements: 1, sentKeys: 1, lost: 1, failedBatches: 0, maxBatch: 1 });
  writes[0].reject(new Error('DB_WRITE_BUSY'));
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].keys, [3, 4]);
  writes[1].resolve();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.deepEqual(writes[2].keys, [5]);
  writes[2].resolve();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(writes.length, 3, 'failed batch [1] never resent');
  assert.deepEqual(writer.stats(), { pending: 0, inFlight: false, sentStatements: 3, sentKeys: 4, lost: 2, failedBatches: 1, maxBatch: 2 });
});

test('T15: a batch runs outside the triggering request ALS context (first and chained batches)', async () => {
  const als = new AsyncLocalStorage();
  const seen = [];
  const writes = [];
  const writer = writerModule.createCoalescedKeyWriter({
    write: (keys) => { seen.push({ keys, store: als.getStore() }); return new Promise((resolve) => writes.push(resolve)); },
    maxBatch: 1,
  });
  // note() sends the first batch synchronously, inside the request's context.
  als.run({ request: 'a' }, () => { writer.note(1); writer.note(2); });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].store, undefined, 'first batch must not inherit the request context');
  // The chained batch is started from the previous batch's completion, which was scheduled inside that context.
  writes[0]();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].keys, [2]);
  assert.equal(seen[1].store, undefined, 'chained batch must not inherit the request context');
  writes[1]();
  // The caller's own context is untouched.
  als.run({ request: 'b' }, () => assert.deepEqual(als.getStore(), { request: 'b' }));
});

test('T15: noting a key that is already pending keeps its place (no reorder, no duplicate)', async () => {
  const writes = [];
  const writer = writerModule.createCoalescedKeyWriter({
    write: (keys) => new Promise((resolve) => writes.push({ keys, resolve })),
    maxBatch: 2,
  });
  for (const key of [1, 2, 3, 4]) writer.note(key);
  writer.note(2);
  writer.note(3);
  assert.deepEqual(writes[0].keys, [1]);
  writes[0].resolve();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.deepEqual(writes[1].keys, [2, 3], 're-noted pending keys stay ahead of 4');
  writes[1].resolve();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  assert.deepEqual(writes[2].keys, [4]);
  writes[2].resolve();
});

test('dashboard ships the new module and reports writer stats', () => {
  const policy = readFileSync(new URL('../ops/ro-stack/web-runtime-source-policy.mjs', import.meta.url), 'utf8');
  assert.match(policy, /\bdashboard-write-scheduler\b/);
  assert.match(source, /^import \{ createCoalescedKeyWriter \} from '\.\/dashboard-write-scheduler\.mjs';$/m);
  assert.match(source, /webActivityWrites: webActivityWriter\.stats\(\)/);
});
