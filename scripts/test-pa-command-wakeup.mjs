import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
const { createCommandWakeNotifier, createCommandResultWakeReceiver } = await import(process.env.G211_COMMAND_WAKEUP ?? '../ops/ro-stack/persistent-agent/command-wakeup.mjs');
import { createServerAgentStatQueue, waitForCommandResult } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
// statAdmission 'domain' mirrors N-STAT (#81): a stat point is admitted by the stat domain key, revision stays and
// resulting_revision is the current one. 'revision' mirrors the old Native: whole-row CAS and revision+1.
export function fixture({ failInsert = false, pending = false, notify = () => {}, settle = true, native, statAdmission = 'domain' } = {}) {
  const db = { revision: 0, rows: new Map(), wakes: 0, inserts: 0, stale: 0, failInsert, pending, settle, pushed: new Set() };
  const read = async (_account, _char, id) => {
    if (!db.rows.has(id)) throw new HttpError(404, 'command_not_found');
    return { ...db.rows.get(id) };
  };
  const sql = async query => {
    if (query.startsWith('SELECT command_id')) {
      const row = [...db.rows.values()].find(r => ['QUEUED', 'ACCEPTED'].includes(r.status));
      return row?.commandId ?? '';
    }
    if (query.startsWith('SELECT payload_hash')) {
      return db.rows.get(query.match(/command_id='([^']+)'/)[1])?.hash ?? '';
    }
    assert.ok(query.startsWith('INSERT IGNORE INTO persistent_agent_command'), query);
    if (db.failInsert) throw new Error('INSERT_FAILED');
    const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/);
    assert.ok(m, query);
    // INSERT IGNORE + SELECT ROW_COUNT() in one call: '1' stored, '0' duplicate.
    assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT();'), query);
    if (!db.rows.has(m[1])) {
      db.inserts++;
      db.rows.set(m[1], { commandId: m[1], action: m[3], payload: JSON.parse(m[4]),
        hash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED' });
      if (native) await native.insert(db.rows.get(m[1]));
      return '1';
    }
    return '0';
  };
  const wait = async (account, charId, id) => {
    await sleep(1);
    const row = db.rows.get(id);
    if (native) {
      const confirmed = await native.wait(row);
      Object.assign(row, confirmed);
      db.revision = confirmed.resultingRevision;
      return read(account, charId, id);
    }
    if (row.status === 'QUEUED' && db.settle) {
      if (statAdmission === 'domain') { row.status = 'CONFIRMED'; row.resultingRevision = db.revision; }
      else if (row.expectedRevision !== db.revision) { row.status = 'REJECTED'; row.reason = 'stale_revision'; db.stale++; }
      else { row.status = 'CONFIRMED'; row.resultingRevision = ++db.revision; }
    }
    return read(account, charId, id);
  };
  const api = runInNewContext([
    between('async function withStatCommandLock(', '\nfunction rejectedStatResult('),
    between('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
    between('async function queueOwnershipCommand(', '\n// P2I canonical job-commit'),
    '({withStatCommandLock, queueOwnershipCommand})',
  ].join('\n'), {
    HttpError, createHash, randomUUID, activeRequestIntent, commandWriteGrant, enqueueCommand, statCommandLocks: new Map(),
    stateSseBroker: { expectWake() {}, clearWake() {} }, // G8L-211 wake hints; not under test here
    farmOperations: { assertCurrent() {} }, AUCTION_ACTIONS: {}, CHAT_ACTIONS, VOICE_ACTION, EMOTION_ACTIONS,
    ownershipActions: new Set(['allocate_stat_point']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    isKafraAction: () => false, isGachaAction: () => false, sql, escapeSql: text => String(text),
    getOwnershipCommand: read, getOwnershipCommandView: read,
    // G8L-211 W2-A in-flight list: registered before INSERT, removed when the INSERT fails.
    commandResultPush: { register: (cid, id) => db.pushed.add(id), unregister: (cid, id) => db.pushed.delete(id),
      has: (cid, id) => db.pushed.has(id),
      // The one verified read after the write: owner/hash check, never a fabricated row.
      readAdmission: async (_account, _cid, id, hash) => {
        const row = db.rows.get(id);
        if (!row) return null;
        if (row.hash !== hash) throw new HttpError(409, 'idempotency_conflict');
        return { ...row };
      } },
    ownershipCommandReadback: async (_account, _cid, command) => command,
    recordRolloutEvent: async () => {},
    notifyPersistentAgentCommand: () => { db.wakes++; notify(); },
  });
  api.queueOwnershipCommand = registeredQueue(api.queueOwnershipCommand);
  const queue = createServerAgentStatQueue({ ...api, HttpError,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    getOwnershipCommand: read, sql, readAgentStateRow: async () => ({ revision: db.revision }),
    waitForResetCommand: wait });
  return { db, queue, queueOwnershipCommand: api.queueOwnershipCommand };
}
const account = { accountId: 1, characterId: 7 };

test('UDP notifier sends the fixed hint only to loopback', async () => {
  const receiver = createSocket('udp4');
  await new Promise(resolve => receiver.bind(0, '127.0.0.1', resolve));
  try {
    const received = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('no hint')), 1000);
      receiver.once('message', (message, remote) => { clearTimeout(timeout); resolve({ message, remote }); });
    });
    createCommandWakeNotifier(receiver.address().port)();
    const { message, remote } = await received;
    assert.equal(message.toString(), 'PA_WAKE_V1');
    assert.equal(remote.address, '127.0.0.1');
  } finally { receiver.close(); }
});

test('unset/invalid port disables notification, closed port does not throw', async () => {
  for (const port of ['', undefined, 'invalid', '-1', '0', '65536', '123x'])
    assert.doesNotThrow(() => createCommandWakeNotifier(port)());
  const receiver = createSocket('udp4');
  await new Promise(resolve => receiver.bind(0, '127.0.0.1', resolve));
  const port = receiver.address().port;
  await new Promise(resolve => receiver.close(resolve));
  assert.doesNotThrow(() => createCommandWakeNotifier(port)());
  await sleep(20);
});

test('actual dashboard INSERT notifies once, failed INSERT does not notify', async () => {
  const good = fixture();
  await good.queue(account, 'str');
  assert.equal(good.db.wakes, 1);
  assert.equal(good.db.pushed.size, 1);
  const failed = fixture({ failInsert: true });
  await assert.rejects(failed.queue(account, 'str'), /INSERT_FAILED/);
  assert.equal(failed.db.wakes, 0);
  assert.equal(failed.db.pushed.size, 0);
});

test('100 concurrent stat requests all CONFIRMED without stale_revision (new and old Native)', async () => {
  for (const [statAdmission, revision] of [['domain', 0], ['revision', 100]]) {
    const f = fixture({ statAdmission });
    const results = await Promise.all(Array.from({ length: 100 }, () => f.queue(account, 'str')));
    assert.equal(results.filter(r => r.command.status === 'CONFIRMED').length, 100, statAdmission);
    assert.equal(f.db.revision, revision, statAdmission);
    assert.equal(f.db.stale, 0, statAdmission);
  }
});

test('P-STAT-0 N-STAT: ten stat points at the same revision are all CONFIRMED with that revision', async () => {
  const f = fixture();
  const results = [];
  for (let i = 0; i < 10; i++) results.push(await f.queue(account, 'str'));
  assert.deepEqual(results.map(r => [r.command.status, r.command.expectedRevision, r.command.resultingRevision]),
    Array.from({ length: 10 }, () => ['CONFIRMED', 0, 0]));
  assert.equal(f.db.inserts, 10);
  assert.equal(f.db.stale, 0);
});

test('P-STAT-0 N-STAT: an equip that moves revision after the stat point was queued does not make it stale', async () => {
  // Native N8: the revision CAS of another domain (equip, move) commits between this INSERT and its pickup.
  for (const [statAdmission, status] of [['domain', 'CONFIRMED'], ['revision', 'REJECTED']]) {
    const f = fixture({ statAdmission, notify: () => { f.db.revision++; } }); // the wake fires after the INSERT
    const result = await f.queue(account, 'str');
    assert.equal(result.command.status, status, statAdmission);
    assert.equal(result.command.expectedRevision, 0, statAdmission);
    assert.equal(f.db.stale, statAdmission === 'domain' ? 0 : 1, statAdmission);
  }
});

test('stat replay validates original payload and does not allocate twice', async () => {
  for (const [statAdmission, revision] of [['domain', 0], ['revision', 1]]) {
    const f = fixture({ statAdmission }), commandId = randomUUID();
    await f.queue(account, 'str', { commandId });
    await f.queue(account, 'str', { commandId });
    assert.equal(f.db.inserts, 1);
    assert.equal(f.db.revision, revision);
    await assert.rejects(f.queue(account, 'agi', { commandId }), /idempotency_conflict/);
  }
});

test('pending timeout prevents another INSERT; terminal rejection releases lock', async () => {
  const f = fixture({ settle: false });
  assert.equal((await f.queue(account, 'str')).command.status, 'QUEUED');
  await assert.rejects(f.queue(account, 'str'), /stat_command_pending/);
  assert.equal(f.db.inserts, 1);
  [...f.db.rows.values()][0].status = 'REJECTED';
  f.db.settle = true;
  assert.equal((await f.queue(account, 'str')).command.status, 'CONFIRMED');
});

test('r14e command read subscribes before reading; no hint or terminal result never causes another read', async () => {
  for (const status of ['QUEUED', 'ACCEPTED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']) {
    let reads = 0, waits = 0, subscribed = false, closed = 0;
    const command = {status};
    const result = await waitForCommandResult({timeoutMs: 2,
      getOwnershipCommand: async () => {assert.equal(subscribed, true); reads++; return command;},
      resultWake: {subscribe(charId) {
        assert.equal(charId, 7); subscribed = true;
        return {async wait(ms) {
          waits++; assert.ok(ms > 0 && ms <= 2);
          await sleep(ms);
          return false;
        }, close() {closed++;}};
      }},
    }, account, 7, randomUUID());
    assert.equal(result, command);
    assert.equal(reads, 1, 'expiration never triggers a DB reread');
    assert.ok(['QUEUED', 'ACCEPTED'].includes(status) ? waits <= 1 : waits === 0);
    assert.equal(closed, 1);
  }
});

async function resultChannel(t) {
  const probe = createSocket('udp4');
  await new Promise(resolve => probe.bind(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const receiver = createCommandResultWakeReceiver(port);
  const sender = createSocket('udp4');
  t.after(() => { receiver.close(); sender.close(); });
  await sleep(30);
  const send = (text = 'PA_RESULT_V1') => new Promise((resolve, reject) =>
    sender.send(text, port, '127.0.0.1', error => error ? reject(error) : resolve()));
  return { receiver, send };
}

test('PA_RESULT_V1 calls listeners with null; exact PA_RESULT_V2 <id> calls them with {characterId}', async t => {
  const { receiver, send } = await resultChannel(t);
  const seen = [];
  receiver.listen(hint => seen.push(hint));
  await send(); await send('PA_RESULT_V2 7'); await send('PA_RESULT_V2 4294967295'); await send('PA_RESULT_V2 9007199254');
  await sleep(60);
  assert.deepEqual(seen, [null, { characterId: 7 }, { characterId: 4294967295 }, { characterId: 9007199254 }]);
});

test('malformed PA_RESULT_V2 datagrams are ignored', async t => {
  const { receiver, send } = await resultChannel(t);
  let calls = 0;
  receiver.listen(() => calls++);
  const bad = ['PA_RESULT_V2', 'PA_RESULT_V2 ', 'PA_RESULT_V2 7 ', 'PA_RESULT_V2 7\n', 'PA_RESULT_V2  7', 'PA_RESULT_V2 07',
    'PA_RESULT_V2 0', 'PA_RESULT_V2 -1', 'PA_RESULT_V2 +7', 'PA_RESULT_V2 7x', 'PA_RESULT_V2 x', 'PA_RESULT_V2 7 8',
    'PA_RESULT_V2 12345678901', 'PA_RESULT_V2 99999999999999999999', 'PA_RESULT_V2\t7', 'pa_result_v2 7', 'PA_RESULT_V2 7\0',
    'PA_RESULT_V3 7', 'PA_RESULT_V1 7', 'PA_RESULT_V1\n', ' PA_RESULT_V1', 'PA_RESULT_V2 ٧'];
  for (const text of bad) await send(text);
  await sleep(80);
  assert.equal(calls, 0, 'no listener was called for any malformed payload');
});

test('actual Native socket sender wakes the Web authoritative result waiter',
  { skip: !process.env.NATIVE_RESULT_WAKE_HARNESS }, async t => {
    const probe = createSocket('udp4');
    await new Promise(resolve => probe.bind(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const receiver = createCommandResultWakeReceiver(port);
    t.after(() => receiver.close());
    await sleep(30);
    let reads = 0;
    const waiting = waitForCommandResult({ resultWake: receiver, sleep,
      getOwnershipCommand: async () => ({ status: ++reads === 1 ? 'ACCEPTED' : 'CONFIRMED' })
    }, account, 7, randomUUID(), 3000);
    const start = performance.now();
    const child = spawn(process.env.NATIVE_RESULT_WAKE_HARNESS, ['--result-notify', String(port)],
      { windowsHide: true, stdio: 'ignore' });
    const exit = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    assert.equal(await exit, 0);
    assert.equal((await waiting).status, 'CONFIRMED');
    assert.equal(reads, 2);
    assert.ok(performance.now() - start < 2500);
  });

test('G8L-211 P-WAKE: notifier reports whether a wake port is configured', () => {
  assert.equal(createCommandWakeNotifier(undefined).enabled, false);
  assert.equal(createCommandWakeNotifier('').enabled, false);
  assert.equal(createCommandWakeNotifier('0').enabled, false);
  assert.equal(createCommandWakeNotifier('abc').enabled, false);
  assert.equal(createCommandWakeNotifier('65536').enabled, false);
  assert.equal(createCommandWakeNotifier('39110').enabled, true);
  assert.equal(createCommandWakeNotifier(39110).enabled, true);
});

test('G8L-211 P-WAKE: /api/internal/health shows commandWakeEnabled and a missing port logs COMMAND_WAKE_DISABLED once', () => {
  const health = between("url.pathname === '/api/internal/health'", "url.pathname === '/api/admin/web-experience/summary'");
  assert.match(health, /commandWakeEnabled:\s*notifyPersistentAgentCommand\.enabled/);
  assert.match(source, /if \(!notifyPersistentAgentCommand\.enabled\) console\.warn\('COMMAND_WAKE_DISABLED[^']*'\)/);
  assert.equal(source.split('COMMAND_WAKE_DISABLED').length - 1, 1);
});
