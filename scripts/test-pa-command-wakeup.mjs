import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import { commandWriteGrant, enqueueCommand, registeredQueue, createSessionCapabilityCache } from './fixtures/command-gate-runtime.mjs';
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
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';

const source = dashboardSourceWithReadRoutes();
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
  const db = { revision: 0, rows: new Map(), wakes: 0, inserts: 0, stale: 0, failInsert, pending, settle, pushed: new Set(), waits: 0, pendingReads: 0 };
  const read = async (_account, _char, id) => {
    if (!db.rows.has(id)) throw new HttpError(404, 'command_not_found');
    return { ...db.rows.get(id) };
  };
  const sql = async query => {
    if (query.startsWith('SELECT command_id')) {
      db.pendingReads++;
      const row = [...db.rows.values()].find(r => ['QUEUED', 'ACCEPTED'].includes(r.status));
      return row?.commandId ?? '';
    }
    if (query.startsWith('SELECT payload_hash')) {
      return db.rows.get(query.match(/command_id='([^']+)'/)[1])?.hash ?? '';
    }
    assert.ok(query.startsWith('INSERT IGNORE INTO persistent_agent_command'), query);
    if (db.failInsert) throw db.failInsert instanceof Error ? db.failInsert : new Error('INSERT_FAILED');
    const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/);
    assert.ok(m, query);
    // The real Dashboard opts into count + seq in the same call; duplicates must ignore the stale insert id.
    assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT(), LAST_INSERT_ID();'), query);
    if (!db.rows.has(m[1])) {
      db.inserts++;
      db.rows.set(m[1], { commandId: m[1], action: m[3], payload: JSON.parse(m[4]),
        hash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED', seq: db.inserts });
      if (native) await native.insert(db.rows.get(m[1]));
      return `1\t${db.inserts}`;
    }
    return `0\t${db.inserts}`;
  };
  const wait = async (account, charId, id) => {
    db.waits++;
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
  const sessionCapabilities = createSessionCapabilityCache({ load: viewer => {
    assert.equal(viewer.accountId, 1, 'fixture session account binding');
    assert.equal(viewer.characterId, 7, 'fixture session character binding');
    return { controlOwner: SERVER_AGENT_OWNER, ownershipState: SERVER_AGENT_OWNER, resident: true, rolloutAllowed: true };
  } });
  const ready = sessionCapabilities.connect({ accountId: 1, characterId: 7 });
  const api = runInNewContext([
    between('async function withStatCommandLock(', '\nfunction rejectedStatResult('),
    between('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
    between('async function queueOwnershipCommand(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions ('),
    '({withStatCommandLock, queueOwnershipCommand, STATE_REVISION})',
  ].join('\n'), {
    HttpError, createHash, randomUUID, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER, sessionCapabilities, statCommandLocks: new Map(),
    stateSseBroker: { expectWake() {}, clearWake() {}, // G8L-211 wake hints; not under test here
      // P-ASYNC-Q: the audit revision comes from the healthy relay mirror (Native f.rev).
      relay: { healthy: true, position: () => ({ epoch: 'e1', f: { owner: 'SERVER_AGENT', rev: db.revision } }) },
      live: { mirror: () => ({ epoch: 'e1', f: { owner: 'SERVER_AGENT', rev: db.revision } }) } },
    farmOperations: { assertCurrent() {} }, AUCTION_ACTIONS: {}, CHAT_ACTIONS, VOICE_ACTION, EMOTION_ACTIONS,
    ownershipActions: new Set(['allocate_stat_point']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    isKafraAction: () => false, isGachaAction: () => false, sql, databaseQueueFull, escapeSql: text => String(text),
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
  const rawQueue = api.queueOwnershipCommand;
  api.queueOwnershipCommand = registeredQueue(async (...args) => { await ready; return rawQueue(...args); });
  // P-ASYNC-Q: the real wiring passes only these; the old wait/lock/read dependencies stay here to prove they are unused.
  const queue = createServerAgentStatQueue({ ...api, HttpError,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    commandIdPattern: /^[a-f0-9-]{36}$/,
    getOwnershipCommand: read, sql, readAgentStateRow: async () => ({ revision: db.revision }),
    waitForResetCommand: wait });
  return { db, queue, queueOwnershipCommand: api.queueOwnershipCommand };
}
const account = { accountId: 1, characterId: 7 };

// G8L-211 PK-N1: the command wake is the hub line only. The notifier opens no UDP socket even when the retired
// PERSISTENT_AGENT_WAKE_PORT / PERSISTENT_AGENT_CMD_HINT are still in the environment, and always hints (cid, commandId).
test('notifier never sends UDP and always hints the relay with (cid, commandId)', async () => {
  const receiver = createSocket('udp4');
  await new Promise(resolve => receiver.bind(0, '127.0.0.1', resolve));
  const saved = { port: process.env.PERSISTENT_AGENT_WAKE_PORT, hint: process.env.PERSISTENT_AGENT_CMD_HINT };
  process.env.PERSISTENT_AGENT_WAKE_PORT = String(receiver.address().port);
  process.env.PERSISTENT_AGENT_CMD_HINT = '0';
  try {
    const datagrams = [], hints = [];
    receiver.on('message', message => datagrams.push(message.toString()));
    const relay = { hintCommand: (...args) => hints.push(args) };
    createCommandWakeNotifier({ relay: () => relay })(7, 'id-1');
    createCommandWakeNotifier()(8, 'id-2');
    await sleep(100);
    assert.deepEqual(datagrams, []);
    assert.deepEqual(hints, [[7, 'id-1']]);
  } finally {
    for (const [key, value] of [['PERSISTENT_AGENT_WAKE_PORT', saved.port], ['PERSISTENT_AGENT_CMD_HINT', saved.hint]])
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    receiver.close();
  }
});

test('an absent or throwing relay never fails the request', () => {
  assert.doesNotThrow(() => createCommandWakeNotifier()(7, 'a'));
  assert.doesNotThrow(() => createCommandWakeNotifier({ relay: () => null })(7, 'a'));
  assert.doesNotThrow(() => createCommandWakeNotifier({ relay: () => ({ hintCommand() { throw Error('down'); } }) })(7, 'a'));
  assert.doesNotThrow(() => createCommandWakeNotifier({ relay: () => { throw Error('down'); } })(7, 'a'));
});

test('actual dashboard INSERT notifies once; a failure that may have stored the row notifies; queue-full does not', async () => {
  const good = fixture();
  await good.queue(account, 'str');
  assert.equal(good.db.wakes, 1);
  assert.equal(good.db.pushed.size, 1);
  const failed = fixture({ failInsert: true });
  await assert.rejects(failed.queue(account, 'str'), /INSERT_FAILED/);
  assert.equal(failed.db.wakes, 1, 'PK-N1: the INSERT may have committed, so Native is told to read');
  assert.equal(failed.db.pushed.size, 0);
  const full = fixture({ failInsert: Object.assign(Error('Queue limit reached.'), { databaseWriteNotStarted: true }) });
  await assert.rejects(full.queue(account, 'str'), /Queue limit reached/);
  assert.equal(full.db.wakes, 0, 'a pool queue-full never reached the database');
  assert.equal(full.db.pushed.size, 0);
});

// G8L-211 P-ASYNC-Q (DECISIONS「W2 review10 的 M1／M3 裁定」, 鐵律 2/3): the stat handler returns at the INSERT. Native
// (N-STAT, domain key) validates and orders the points (command_seq); the result and its value come on the push. The
// tests below replaced the old "handler waits for CONFIRMED under a per-character lock" assertions.
test('100 concurrent stat requests are each accepted at once: 100 INSERTs and wakes, no lock, no wait, no stale refusal', async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 100 }, () => f.queue(account, 'str')));
  assert.equal(results.filter(r => r.command.status === 'QUEUED' && r.accepted === true).length, 100);
  assert.deepEqual([f.db.inserts, f.db.wakes, f.db.waits, f.db.stale, f.db.pendingReads], [100, 100, 0, 0, 0]);
});

test('ten stat points are accepted with audit revision zero regardless of the push mirror, one INSERT each', async () => {
  const f = fixture();
  f.db.revision = 41;
  const results = [];
  for (let i = 0; i < 10; i++) results.push(await f.queue(account, 'str'));
  assert.deepEqual(results.map(r => [r.command.status, r.command.expectedRevision]), Array.from({ length: 10 }, () => ['QUEUED', 0]));
  assert.equal(f.db.inserts, 10);
});

test('a revision moved by another domain right after the INSERT changes nothing in the accepted command', async () => {
  // Native N8: the revision CAS of another domain (equip, move) commits between this INSERT and its pickup.
  const f = fixture({ notify: () => { f.db.revision++; } }); // the wake fires after the INSERT
  const result = await f.queue(account, 'str');
  assert.deepEqual([result.command.status, result.command.expectedRevision, f.db.inserts, f.db.waits], ['QUEUED', 0, 1, 0]);
});

test('stat replay validates original payload and does not allocate twice', async () => {
  const f = fixture(), commandId = randomUUID();
  await f.queue(account, 'str', { commandId });
  await f.queue(account, 'str', { commandId });
  assert.equal(f.db.inserts, 1);
  // PK-N1: the resend hints too (its row may still be QUEUED); Native's QUEUED claim keeps the execution single.
  assert.equal(f.db.wakes, 2, 'each settled INSERT hints Native, the duplicate stores nothing');
  await assert.rejects(f.queue(account, 'agi', { commandId }), /idempotency_conflict/);
});

test('a pending stat command does not block the next one: no pending SELECT, no lock (Native orders them)', async () => {
  const f = fixture();
  assert.equal((await f.queue(account, 'str')).command.status, 'QUEUED');
  assert.equal((await f.queue(account, 'str')).command.status, 'QUEUED');
  assert.deepEqual([f.db.inserts, f.db.pendingReads, f.db.waits], [2, 0, 0]);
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

test('G8L-211 PK-N1: the command wake has no configuration, so health always reports it enabled', () => {
  assert.equal(createCommandWakeNotifier().enabled, true);
  assert.equal(createCommandWakeNotifier({ relay: () => null }).enabled, true);
});

test('G8L-211 P-WAKE: /api/internal/health shows commandWakeEnabled and a missing port logs COMMAND_WAKE_DISABLED once', () => {
  const health = between("url.pathname === '/api/internal/health'", "url.pathname === '/api/admin/web-experience/summary'");
  assert.match(health, /commandWakeEnabled:\s*notifyPersistentAgentCommand\.enabled/);
  assert.match(source, /if \(!notifyPersistentAgentCommand\.enabled\) console\.warn\('COMMAND_WAKE_DISABLED[^']*'\)/);
  assert.equal(source.split('COMMAND_WAKE_DISABLED').length - 1, 1);
});
