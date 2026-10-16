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
    between('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
    between('async function queueOwnershipCommand(', '\n// P2I canonical job-commit'),
    '({withStatCommandLock, queueOwnershipCommand})',
  ].join('\n'), {
    HttpError, createHash, randomUUID, statCommandLocks: new Map(),
    stateSseBroker: { expectWake() {}, clearWake() {} }, // G8L-211 wake hints; not under test here
    farmOperations: { assertCurrent() {} }, AUCTION_ACTIONS: {}, CHAT_ACTIONS, VOICE_ACTION, EMOTION_ACTIONS,
    ownershipActions: new Set(['allocate_stat_point']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    isKafraAction: () => false, isGachaAction: () => false, sql, escapeSql: text => String(text),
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

test('command waiter recognizes all terminal states and keeps 1000ms fallback default', async () => {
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
  assert.equal(interval, 1000);
});

test('fallback stays above 500ms for short inputs and preserves longer settings on both wait paths', async () => {
  for (const requested of [undefined, 0, 10, 200, 400, 499, 500, 501, 999, 1000, 1500, 10000]) {
    for (const subscribed of [false, true]) {
      let reads = 0;
      const delays = [], wait = async ms => { delays.push(ms); };
      const result = await waitForCommandResult({ sleep: wait,
        resultWake: subscribed ? { subscribe: () => ({ wait, close() {} }) } : undefined,
        getOwnershipCommand: async () => ({ status: ++reads === 1 ? 'QUEUED' : 'CONFIRMED' }),
      }, account, 7, randomUUID(), requested);
      assert.equal(result.status, 'CONFIRMED');
      assert.equal(delays.length, 1);
      assert.ok(delays[0] > 500, `requested=${requested} subscribed=${subscribed}`);
      assert.equal(delays[0], Math.max(1000, requested || 1000));
    }
  }
});

test('12-second deadline tail expires without another fallback DB read', async t => {
  let now = 0;
  const reads = [], delays = [];
  t.mock.method(Date, 'now', () => now);
  const result = await waitForCommandResult({
    getOwnershipCommand: async () => { reads.push(now); now += 175; return { status: 'QUEUED' }; },
    sleep: async ms => { delays.push(ms); now += ms; },
  }, account, 7, randomUUID(), 500);
  assert.equal(result.status, 'QUEUED');
  assert.equal(now, 12000);
  assert.ok(delays.at(-1) < 500, 'final timeout only exhausts the overall deadline');
  assert.ok(delays.slice(0, -1).every(ms => ms >= 1000));
  assert.ok(reads.every((time, i) => i === 0 || time - reads[i - 1] > 500));
  assert.ok(reads.at(-1) < 12000);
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

test('result UDP wakes concurrent readers; hint itself never supplies a result', async t => {
  const { receiver, send } = await resultChannel(t);
  let terminal = false, reads = 0;
  const wait = () => waitForCommandResult({ resultWake: receiver, sleep,
    getOwnershipCommand: async () => { reads++; return { status: terminal ? 'CONFIRMED' : 'QUEUED' }; }
  }, account, 7, randomUUID(), 1000);
  const start = performance.now();
  const waits = [wait(), wait()];
  await send(); await sleep(30);
  assert.ok(reads >= 4);
  terminal = true;
  await send();
  assert.deepEqual((await Promise.all(waits)).map(row => row.status), ['CONFIRMED', 'CONFIRMED']);
  assert.ok(performance.now() - start < 800, 'notification must beat the 1000ms fallback');
});

test('notification during DB read is retained until the next wait', async t => {
  const { receiver, send } = await resultChannel(t);
  let reads = 0;
  const start = performance.now();
  const result = await waitForCommandResult({ resultWake: receiver, sleep,
    getOwnershipCommand: async () => {
      if (++reads === 1) { await send(); await sleep(30); return { status: 'QUEUED' }; }
      return { status: 'REJECTED' };
    }
  }, account, 7, randomUUID(), 1000);
  assert.equal(result.status, 'REJECTED');
  assert.equal(reads, 2);
  assert.ok(performance.now() - start < 800);
});

test('lost and malformed result notifications fall back to authoritative reads', async t => {
  const { receiver, send } = await resultChannel(t);
  let reads = 0;
  const start = performance.now();
  const pending = waitForCommandResult({ resultWake: receiver, sleep,
    getOwnershipCommand: async () => ({ status: ++reads === 1 ? 'QUEUED' : 'CANCELLED' })
  }, account, 7, randomUUID(), 10);
  await send('PA_RESULT_V1 extra');
  await send('PA_WAKE_V1');
  await sleep(501);
  assert.equal(reads, 1, 'lost or malformed hints cannot cause fallback reads at or below 500ms');
  assert.equal((await pending).status, 'CANCELLED');
  assert.equal(reads, 2);
  assert.ok(performance.now() - start >= 950, 'short requests retain the 1000ms recovery interval');
});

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

test('occupied result port preserves fallback without throwing', async t => {
  const occupied = createSocket('udp4');
  await new Promise(resolve => occupied.bind(0, '127.0.0.1', resolve));
  const receiver = createCommandResultWakeReceiver(occupied.address().port);
  t.after(() => { receiver.close(); occupied.close(); });
  let reads = 0;
  const result = await waitForCommandResult({ resultWake: receiver, sleep,
    getOwnershipCommand: async () => ({ status: ++reads === 1 ? 'ACCEPTED' : 'CONFIRMED' })
  }, account, 7, randomUUID());
  assert.equal(result.status, 'CONFIRMED');
  assert.equal(reads, 2);
});

test('waiter closes its subscription on terminal and DB error paths', async () => {
  for (const fail of [false, true]) {
    let closed = 0;
    const pending = waitForCommandResult({ sleep,
      resultWake: { subscribe: () => ({ close: () => closed++, wait: sleep }) },
      getOwnershipCommand: async () => { if (fail) throw Error('DB_READ_FAILED'); return { status: 'CONFIRMED' }; }
    }, account, 7, randomUUID());
    if (fail) await assert.rejects(pending, /DB_READ_FAILED/); else await pending;
    assert.equal(closed, 1);
  }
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
