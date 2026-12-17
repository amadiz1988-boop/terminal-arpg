// DESIGN.md §4 S3: hints are lossy identities, never another command/result queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channel, dashboardQueue } from './fixtures/command-hint-harness.mjs';
import { EventEmitter } from 'node:events';
import { TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createTestFixtureCommandTransport, createM1AcceptanceFixtureTransport } from '../ops/ro-stack/test-fixture-command.mjs';
import { createAdminQuarantineRecoveryTransport } from '../ops/ro-stack/dashboard/admin-quarantine-recovery.mjs';
import { createAuctionWebStore } from '../ops/ro-stack/auction-web-store.mjs';

const registry = JSON.parse(readFileSync(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url)));
const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'test-admin', authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() };
const requestId = randomUUID();

function fixturePath(kind, notify, { affected = '1', failInsert = false } = {}) {
  const identity = registry.identities.find(row => row.logicalRole === (kind === 'generic' ? 'TEST_SUPERUSER' : 'TEST_PLAYER'));
  let command = null;
  const sql = async statement => {
    if (statement.startsWith('INSERT IGNORE INTO persistent_agent_command')) {
      assert.ok(statement.endsWith('SELECT ROW_COUNT();'), 'count returned in the same INSERT batch');
      if (failInsert) throw Error('INSERT_FAILED');
      const m = /VALUES \('([^']+)',(\d+),'([^']+)',\s*'([^']+)','([^']+)',(\d+),'QUEUED'/.exec(statement);
      assert.ok(m, 'real writer INSERT');
      command = `${m[1]}\t${m[2]}\t${m[3]}\t${m[6]}\tQUEUED\t\t\t\t\t${m[5]}\t${m[4]}`;
      return affected;
    }
    if (statement.includes('FROM persistent_agent_command c')) return command ?? '';
    if (statement.includes('SELECT account_id,revision FROM persistent_agent_state')) return `${identity.accountId}\t7`;
    if (statement.includes('JOIN persistent_agent_state s')) return `${identity.accountId}\t1\t7`;
    if (statement.includes('LEFT JOIN web_account_flags')) return `${identity.accountId}\t1`;
    assert.fail('unexpected SQL: ' + statement);
  };
  const options = { sql, escapeSql: String, audit: async () => {}, nativeGrant: async () => {}, registry, wake: notify };
  const transport = kind === 'generic' ? createTestFixtureCommandTransport(options) : createM1AcceptanceFixtureTransport(options);
  return { cid: identity.characterId, submit: () => transport.submit(kind === 'generic'
    ? { fixtureRole: 'TEST_SUPERUSER', command: 'heal', requestId }
    : { profile: 'M1_FLY_SUPPLY_V1', requestId }, admin) };
}

function recoveryPath(notify, { affected = '1', failInsert = false } = {}) {
  const sql = async statement => {
    if (statement.includes('INSERT IGNORE INTO persistent_agent_command')) {
      if (failInsert) throw Error('INSERT_FAILED');
      return affected;
    }
    if (statement.includes('SELECT char_id,action,expected_revision,command_status')) return '';
    if (statement.includes('SELECT s.account_id,s.revision'))
      return [1, 7, 'SERVER_AGENT', 'QUARANTINED', 'QUARANTINED', 1, 0, 0, 'prontera', 100,
        'PERSISTENT_IDLE', '', '', '', 0].join('\t'); // PK-N5 #11: the live half (not resident) comes from the push
    assert.fail('unexpected SQL: ' + statement);
  };
  const transport = createAdminQuarantineRecoveryTransport({ sql, audit: async () => {}, backup: async () => 'backup', readLiveRow: async () => null, wake: notify });
  return { cid: 150119, submit: () => transport.submit({ charId: 150119, requestId, adminContext: admin, originAllowed: true }) };
}

function auctionPath(notify, { affected = '1', failInsert = false } = {}) {
  let committed = false;
  const db = { beginTransaction: async () => {}, commit: async () => { committed = true; }, rollback: async () => {}, release() {},
    query: async (statement) => {
      if (statement.startsWith('INSERT INTO persistent_agent_command')) {
        if (failInsert) throw Error('INSERT_FAILED');
        return [{ affectedRows: Number(affected) }];
      }
      if (statement.startsWith('INSERT')) return [{ affectedRows: 1 }];
      if (statement.startsWith('SELECT name,guild_id')) return [[['Sender', 0]]];
      if (statement.startsWith('SELECT char_id FROM `char` WHERE name=')) return [[[150120]]];
      if (statement.startsWith('SELECT ROUND')) return [[[100000, 1]]];
      if (statement.startsWith('SELECT COUNT')) return [[[0, 0]]];
      if (statement.startsWith('SELECT COALESCE(MAX')) return [[[0]]];
      if (statement.startsWith('SELECT payload_hash') || statement.startsWith('SELECT char_id FROM web_auction_player') || statement.startsWith('SELECT command_status')) return [[]];
      assert.fail('unexpected SQL: ' + statement);
    } };
  const store = createAuctionWebStore({ getConnection: async () => db }, { textCleanupQueue: true,
    wake: cid => { assert.equal(committed, true, 'wake only after commit'); notify(cid); } });
  return { cid: 150119, submit: () => store.sendText({ accountId: 1, characterId: 150119 },
    { requestId, to: 'Recipient', title: 'Title', body: 'Body' }) };
}

const paths = [
  ['Dashboard', async (notify, options) => ({ cid: 7, ...await dashboardQueue(notify, options) })],
  ['auction', auctionPath], ['recovery', recoveryPath],
  ['generic', (notify, options) => fixturePath('generic', notify, options)],
  ['M1', (notify, options) => fixturePath('M1', notify, options)],
];

// G8L-211 PK-N1 (D31, was T-3b "disconnected hints do not open sockets, queue or replay": the 1 s poll used to read the row):
// with no poll, a hint that finds no connection is held (one line per cid, bounded) and opens one even with no viewer; a
// hint-only connection sends the lines and closes. A stopped relay still sends nothing (Native's startup sweep reads the row).
function sockets() {
  const list = [], timers = [];
  const transport = new TcpHubTransport({ port: 1, random: () => 0, clock: () => 1000,
    connect: () => { const s = Object.assign(new EventEmitter(), { writes: [], write(line) { this.writes.push(line); return true; },
      destroy() { this.destroyed = true; this.emit('close'); }, end() { this.ended = true; } }); list.push(s); return s; },
    setTicker: () => ({}), clearTicker() {}, setTimer: fn => { const t = { fn }; timers.push(t); return t; }, clearTimer: t => { t.cleared = true; } });
  transport.start();
  return { transport, list, timers };
}

test('T-3b: a hint with no viewer opens one connection, sends every held CMD on connect, then closes', () => {
  const { transport, list, timers } = sockets();
  assert.equal(transport.hintCommand(7, 'id-1'), false);
  assert.equal(transport.hintCommand(8, 'id-2'), false);
  assert.equal(transport.hintCommand(7, 'id-3'), false, 'latest line per cid');
  assert.equal(list.length, 1, 'one connection for all held hints');
  assert.equal(transport.metrics.hintsUnsent, 3);
  list[0].emit('connect');
  assert.deepEqual(list[0].writes, ['CMD 7 id-3\n', 'CMD 8 id-2\n']);
  assert.equal(list[0].ended, true, 'hint-only connection closes after the bytes');
  assert.equal(transport.socket, null);
  assert.equal(transport.hintLines.size, 0);
  list[0].emit('close');
  assert.equal(timers.length, 0, 'no reconnect after a delivered hint-only connection');
  transport.stop();
  assert.equal(transport.hintCommand(9, 'x'), false);
  assert.equal(list.length, 1, 'a stopped relay opens nothing');
});

test('T-3b: a refused hint-only connection retries with backoff until the line is delivered', () => {
  const { transport, list, timers } = sockets();
  transport.hintCommand(7, 'id-1');
  assert.equal(list.length, 1, 'the hint opened a connection');
  list[0].emit('close'); // refused
  assert.equal(timers.length, 1);
  timers[0].fn();
  list[1].emit('connect');
  assert.deepEqual(list[1].writes, ['CMD 7 id-1\n']);
});

test('T-3b: a CMD queued behind backpressure survives the last viewer leaving', () => {
  const { transport, list } = sockets();
  transport.subscribe(5, 'owner');
  list[0].emit('connect');
  transport.blocked = true;
  assert.equal(transport.hintCommand(7, 'id-1'), true);
  transport.unsubscribe(5, 'owner');
  assert.equal(list[0].destroyed, true);
  assert.equal(list.length, 2, 'reopened for the held CMD');
  list[1].emit('connect');
  assert.deepEqual(list[1].writes, ['CMD 7 id-1\n']);
});

test('T-3b: more held cids than the bound reconnect once instead (fresh accept = one Native sweep)', () => {
  const { transport, list } = sockets();
  for (let cid = 1; cid <= 4097; cid++) transport.hintCommand(cid, 'x');
  assert.equal(list.length, 1, 'one connection');
  list[0].emit('connect');
  assert.deepEqual(list[0].writes, [], 'no partial set is sent');
  assert.equal(list[0].destroyed, true);
  assert.equal(list.length, 2);
  list[1].emit('connect');
  assert.equal(list[1].ended, true, 'the sweep connection closes like any hint-only connection');
});

// G8L-211 PK-N1: a blocked socket no longer drops the CMD (no poll would pick the row up). It waits under its own CMD:<cid>
// key (latest wins) and is flushed on drain; it never replaces or reorders the SUB/UNSUB of that cid.
test('T-3c: blocked hints queue under CMD:<cid>, never touch OWNER pending, and are flushed on drain', () => {
  const c = channel();
  c.transport.subscribe(8, 'keep-alive');
  c.transport.blocked = true;
  c.transport.subscribe(7, 'next');
  assert.equal(c.relay.hintCommand(7, 'id-1'), true);
  assert.equal(c.relay.hintCommand(7, 'id-2'), true);
  assert.deepEqual([...c.transport.pending], [['OWNER:7', 'SUB 7 next'], ['CMD:7', 'CMD 7 id-2']]);
  assert.equal(c.transport.pendingBytes, Buffer.byteLength('SUB 7 next\n') + Buffer.byteLength('CMD 7 id-2\n'));
  c.transport.unsubscribe(7, 'next');
  assert.deepEqual([...c.transport.pending], [['OWNER:7', 'UNSUB 7 next'], ['CMD:7', 'CMD 7 id-2']]);
  c.writes.length = 0;
  c.socket.emit('drain');
  assert.deepEqual(c.writes, ['UNSUB 7 next\n', 'CMD 7 id-2\n']);
  assert.equal(c.transport.metrics.hintsDropped, 0);
  assert.equal(c.transport.pending.size, 0);
  assert.equal(c.transport.pendingBytes, 0);
});

test('T-3c: a blocked CMD for a cid with no subscription is still delivered on drain; overflow resets the socket', () => {
  const c = channel();
  c.transport.blocked = true;
  assert.equal(c.relay.hintCommand(9, 'x'), true);
  c.socket.emit('drain');
  assert.deepEqual(c.writes, ['CMD 9 x\n']);
  c.transport.blocked = true;
  let closed = 0;
  c.socket.on('close', () => closed++);
  for (let cid = 1; cid <= 4097; cid++) c.relay.hintCommand(cid, 'x');
  assert.ok(closed >= 1, 'pending overflow destroys the socket (reconnect = Native sweep)');
});

test('CMD carries the commandId only when it fits the hub token grammar; otherwise the cid form', () => {
  const c = channel();
  const ok = ['a', 'A.b_c:d-9', 'x'.repeat(64), '0f8fad5b-d9cb-469f-a165-70867728950e'];
  const bad = ['', 'x'.repeat(65), 'a b', 'a\nb', 'é', 'a/b', 'a\tb', '+', 7, null, undefined, {}];
  for (const id of ok) assert.equal(c.relay.hintCommand(7, id), true);
  for (const id of bad) assert.equal(c.relay.hintCommand(7, id), true);
  assert.deepEqual(c.writes, [...ok.map(id => `CMD 7 ${id}\n`), ...bad.map(() => 'CMD 7\n')]);
  for (const cid of [0, -1, 4294967296, 1.5, '7']) assert.equal(c.relay.hintCommand(cid, 'a'), false);
  assert.equal(c.writes.length, ok.length + bad.length);
});

test('no switch: the notifier always sends CMD <cid> <commandId>, even with the retired PERSISTENT_AGENT_CMD_HINT=0', () => {
  const previous = process.env.PERSISTENT_AGENT_CMD_HINT;
  process.env.PERSISTENT_AGENT_CMD_HINT = '0';
  try {
    const c = channel();
    c.notify(7, 'id-1');
    c.notify(7);
    assert.deepEqual(c.writes, ['CMD 7 id-1\n', 'CMD 7\n']);
    assert.equal(c.notify.enabled, true);
  } finally {
    if (previous === undefined) delete process.env.PERSISTENT_AGENT_CMD_HINT; else process.env.PERSISTENT_AGENT_CMD_HINT = previous;
  }
});

for (const [name, path] of paths) {
  const dashboard = name === 'Dashboard';
  const expected = fixture => [dashboard ? `CMD ${fixture.cid} ${fixture.commandId}\n` : `CMD ${fixture.cid}\n`];
  test(`T-3e: ${name} passes the INSERT character identity to the notifier`, async () => {
    const c = channel(), fixture = await path(c.notify, {});
    await fixture.submit();
    assert.deepEqual(c.writes, expected(fixture));
  });
  // PK-N1: the Dashboard also hints a resend (its row may still be QUEUED) and a failure that may have stored the row.
  for (const options of [{ affected: '0' }, { failInsert: true }]) {
    test(`T-3d/IGNORE: ${name} ${dashboard ? 'hints once' : 'sends no hint'} for ${JSON.stringify(options)}`, async () => {
      const c = channel(), fixture = await path(c.notify, options);
      if (options.failInsert) await assert.rejects(fixture.submit(), /INSERT_FAILED/);
      else await fixture.submit();
      assert.deepEqual(c.writes, dashboard ? expected(fixture) : []);
    });
  }
}

test('Dashboard: a pool queue-full INSERT (never reached the database) sends no hint', async () => {
  const c = channel(), queue = await dashboardQueue(c.notify, { failInsert: true, queueFull: true });
  await assert.rejects(queue.submit(), error => error.message === 'INSERT_FAILED' && error.commandMayBeStored !== true);
  assert.deepEqual(c.writes, []);
});

test('N=1000: a six-digit cid with a UUID commandId costs 48 bytes and one socket write per command', () => {
  const c = channel(), id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  for (let n = 0; n < 1000; n++) c.notify(150119, id);
  assert.equal(c.writes.length, 1000);
  assert.equal(c.writes.reduce((bytes, line) => bytes + Buffer.byteLength(line), 0), 48000);
});

// PK-N1: Native has no command poll any more, so a CMD that beats the commit would find nothing and nothing would come back.
test('T-3a: the Dashboard hints only after the INSERT settled, for every outcome that may have stored the row', async () => {
  for (const options of [{ affected: '1\t301' }, { affected: '0' }, { failInsert: true }]) {
    const c = channel(), seen = [];
    const queue = await dashboardQueue(c.notify, { ...options, insert: async () => {
      seen.push(c.writes.length);
      await new Promise(resolve => setImmediate(resolve));
      seen.push(c.writes.length);
    } });
    if (options.failInsert) await assert.rejects(queue.submit(), /INSERT_FAILED/);
    else await queue.submit();
    assert.deepEqual(seen, [0, 0], 'no CMD while the INSERT is pending: ' + JSON.stringify(options));
    assert.deepEqual(c.writes, [`CMD 7 ${queue.commandId}\n`], JSON.stringify(options));
    assert.equal(queue.calls.length, 1, 'no extra DB read for the hint');
  }
});

// PK-N1: a resend hints only after the admission read shows the row is this request's; a 409 (another owner or payload under
// the UUID) never wakes anyone, and a failed admission read (the copy may be QUEUED) still hints once.
test('Dashboard resend: 409 sends no hint; a failed admission read sends one', async () => {
  const conflict = channel(), refused = await dashboardQueue(conflict.notify, { affected: '0',
    readAdmission: async () => { throw Object.assign(Error('idempotency_conflict'), { statusCode: 409 }); } });
  await assert.rejects(refused.submit(), error => error.statusCode === 409);
  assert.deepEqual(conflict.writes, []);
  const broken = channel(), unknown = await dashboardQueue(broken.notify, { affected: '0',
    readAdmission: async () => { throw Error('READ_FAILED'); } });
  await assert.rejects(unknown.submit(), error => error.message === 'READ_FAILED' && error.commandMayBeStored === true);
  assert.deepEqual(broken.writes, [`CMD 7 ${unknown.commandId}\n`]);
});
