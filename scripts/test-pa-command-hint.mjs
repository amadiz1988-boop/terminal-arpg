// DESIGN.md §4 S3: hints are lossy identities, never another command/result queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channel, dashboardQueue } from './fixtures/command-hint-harness.mjs';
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
        'PERSISTENT_IDLE', '', '', '', 0, 0, 7, 0].join('\t');
    assert.fail('unexpected SQL: ' + statement);
  };
  const transport = createAdminQuarantineRecoveryTransport({ sql, audit: async () => {}, backup: async () => 'backup', wake: notify });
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

test('T-3b: disconnected hints do not open sockets, queue or replay', () => {
  const c = channel({ connected: false });
  c.transport.subscribe(7, 'owner'); // connecting is not connected
  assert.equal(c.opens(), 1);
  assert.equal(c.relay.hintCommand(7), false);
  assert.equal(c.transport.metrics.hintsUnsent, 1);
  assert.equal(c.transport.pending.size, 0);
  c.socket.emit('connect');
  assert.deepEqual(c.writes, ['SUB 7 owner\n']);
  c.transport.stop();
  assert.equal(c.relay.hintCommand(7), false);
  assert.equal(c.opens(), 1);
  assert.equal(c.transport.metrics.hintsUnsent, 2);
  const idle = channel({ connected: false });
  assert.equal(idle.relay.hintCommand(7), false);
  assert.equal(idle.opens(), 0);
  assert.equal(idle.timers.length, 0);
});

test('T-3c: blocked hints never enter OWNER pending or change SUB/UNSUB deduplication', () => {
  const c = channel();
  c.transport.subscribe(8, 'keep-alive');
  c.transport.blocked = true;
  c.transport.subscribe(7, 'next');
  const pending = [...c.transport.pending], bytes = c.transport.pendingBytes;
  assert.equal(c.relay.hintCommand(7), false);
  assert.deepEqual([...c.transport.pending], pending);
  assert.equal(c.transport.pendingBytes, bytes);
  assert.equal(c.transport.metrics.hintsDropped, 1);
  c.transport.unsubscribe(7, 'next');
  assert.deepEqual([...c.transport.pending], [['OWNER:7', 'UNSUB 7 next']]);
  const unsubBytes = c.transport.pendingBytes;
  assert.equal(c.relay.hintCommand(7), false);
  assert.deepEqual([...c.transport.pending], [['OWNER:7', 'UNSUB 7 next']]);
  assert.equal(c.transport.pendingBytes, unsubBytes);
  c.writes.length = 0;
  c.socket.emit('drain');
  assert.deepEqual(c.writes, ['UNSUB 7 next\n']);
  assert.equal(c.transport.metrics.hintsDropped, 2);
});

test('Web switch disables only CMD; missing UDP configuration does not disable TCP', () => {
  const off = channel({ commandHint: '0' });
  off.notify(7);
  assert.deepEqual(off.writes, []);
  assert.equal(off.datagrams.length, 1);
  assert.equal(off.notify.enabled, true);
  const tcp = channel({ port: 0 });
  tcp.notify(7);
  assert.deepEqual(tcp.writes, ['CMD 7\n']);
  assert.deepEqual(tcp.datagrams, []);
  assert.equal(tcp.notify.enabled, false, 'health still reports UDP configuration');
});

for (const [name, path] of paths) {
  test(`T-3e: ${name} passes the INSERT character identity to both-path notifier`, async () => {
    const c = channel(), fixture = await path(c.notify, {});
    await fixture.submit();
    assert.deepEqual(c.writes, [`CMD ${fixture.cid}\n`]);
    assert.equal(c.datagrams.length, 1);
  });
  for (const options of [{ affected: '0' }, { failInsert: true }]) {
    test(`T-3d/IGNORE: ${name} sends no hint for ${JSON.stringify(options)}`, async () => {
      const c = channel(), fixture = await path(c.notify, options);
      if (options.failInsert) await assert.rejects(fixture.submit(), /INSERT_FAILED/);
      else await fixture.submit();
      assert.deepEqual(c.writes, []);
      assert.deepEqual(c.datagrams, []);
    });
  }
}

test('N=1000: six-digit cid costs 11 bytes and one additional socket write per stored command', () => {
  const c = channel();
  for (let n = 0; n < 1000; n++) c.notify(150119);
  assert.equal(c.writes.length, 1000);
  assert.equal(c.writes.reduce((bytes, line) => bytes + Buffer.byteLength(line), 0), 11000);
  assert.equal(c.datagrams.length, 1000, 'UDP is unchanged');
});

test('T-3a: a fresh Dashboard INSERT sends one CMD and the incumbent UDP hint; IGNORE sends neither', async () => {
  for (const [affected, expected] of [['1\t301', 1], ['0', 0]]) {
    const c = channel();
    const queue = await dashboardQueue(c.notify, { affected });
    await queue.submit();
    assert.deepEqual(c.writes, expected ? ['CMD 7\n'] : []);
    assert.deepEqual(c.datagrams, expected ? [['PA_WAKE_V1', 39110, '127.0.0.1']] : []);
    assert.equal(queue.calls.length, 1, 'no extra DB read for the hint');
  }
});
