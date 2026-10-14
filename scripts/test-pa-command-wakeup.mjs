import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createCommandWakeNotifier } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { createServerAgentStatQueue, waitForCommandResult } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';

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
export function fixture({ failInsert = false, pending = false, notify = () => {}, settle = true, native } = {}) {
  const db = { revision: 0, rows: new Map(), wakes: 0, inserts: 0, stale: 0, failInsert, pending, settle };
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
    if (!db.rows.has(m[1])) {
      db.inserts++;
      db.rows.set(m[1], { commandId: m[1], action: m[3], payload: JSON.parse(m[4]),
        hash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED' });
      if (native) await native.insert(db.rows.get(m[1]));
    }
    return '';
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
      if (row.expectedRevision !== db.revision) { row.status = 'REJECTED'; row.reason = 'stale_revision'; db.stale++; }
      else { row.status = 'CONFIRMED'; row.resultingRevision = ++db.revision; }
    }
    return read(account, charId, id);
  };
  const api = runInNewContext([
    between('async function withStatCommandLock(', '\nasync function waitForCharacterCommandResult('),
    between('async function queueOwnershipCommand(', '\n// P2I canonical job-commit'),
    '({withStatCommandLock, queueOwnershipCommand})',
  ].join('\n'), {
    HttpError, createHash, randomUUID, statCommandLocks: new Map(),
    farmOperations: { assertCurrent() {} }, AUCTION_ACTIONS: {},
    ownershipActions: new Set(['allocate_stat_point']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    isKafraAction: () => false, sql, escapeSql: text => String(text),
    getOwnershipCommand: read,
    recordRolloutEvent: async () => {},
    notifyPersistentAgentCommand: () => { db.wakes++; notify(); },
  });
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
  const failed = fixture({ failInsert: true });
  await assert.rejects(failed.queue(account, 'str'), /INSERT_FAILED/);
  assert.equal(failed.db.wakes, 0);
});

test('100 concurrent stat requests use sequential revisions without stale_revision', async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 100 }, () => f.queue(account, 'str')));
  assert.equal(results.filter(r => r.command.status === 'CONFIRMED').length, 100);
  assert.equal(f.db.revision, 100);
  assert.equal(f.db.stale, 0);
});

test('stat replay validates original payload and does not allocate twice', async () => {
  const f = fixture(), commandId = randomUUID();
  await f.queue(account, 'str', { commandId });
  await f.queue(account, 'str', { commandId });
  assert.equal(f.db.inserts, 1);
  assert.equal(f.db.revision, 1);
  await assert.rejects(f.queue(account, 'agi', { commandId }), /idempotency_conflict/);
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

test('command waiter recognizes all terminal states and keeps 200ms reset default', async () => {
  for (const status of ['CONFIRMED', 'REJECTED', 'CANCELLED']) {
    let waits = 0;
    const result = await waitForCommandResult({ getOwnershipCommand: async () => ({ status }),
      sleep: async () => { waits++; } }, account, 7, randomUUID());
    assert.equal(result.status, status);
    assert.equal(waits, 0);
  }
  let reads = 0, interval;
  await waitForCommandResult({ getOwnershipCommand: async () => ({ status: ++reads === 1 ? 'QUEUED' : 'CONFIRMED' }),
    sleep: async ms => { interval = ms; } }, account, 7, randomUUID());
  assert.equal(interval, 200);
});
