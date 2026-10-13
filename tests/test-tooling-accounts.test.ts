import { describe, it, expect } from 'vitest';
import { mkdtemp, rm, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAccountLeases, MemoryPool, FilePool, memoryFixtureAdapter, testIdentity } from '../scripts/lib/test-tooling/account-pool.mjs';
import { assertDatabaseTarget, sqlFixtureAdapter, testBroadcastRecipients, validateScenario, productionWriteGate, SUPPLY_RETURN_FIXTURE } from '../scripts/lib/test-tooling/sql-fixture.mjs';
import { readNativeReference, fixtureCommands } from '../scripts/lib/test-tooling/native-reference.mjs';

describe('G8L-184 account fixtures', () => {
  it('reuses idle accounts, creates only when busy, reclaims expired after reset', async () => {
    let now = 0;
    const store = new MemoryPool(), adapter = memoryFixtureAdapter();
    const pool = createAccountLeases({ store, adapter, now: () => now, ttlMs: 1000 });
    await expect(pool.acquire({ owner: 'HP60' })).rejects.toThrow('INVALID_LEASE_REQUEST');
    const a = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'HP60/G8L-182', hpPercent: 60 } });
    const b = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'CR2' } });
    expect(a.owner).toBe('G8L-184');
    expect(store.rows[0].lease.scenario).toEqual(a.scenario);
    expect(b.accountId).not.toBe(a.accountId);
    await pool.release(a);
    const c = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'G8L-182' } });
    expect(c.accountId).toBe(a.accountId);
    expect(adapter.states.get(c.charId).hpPercent).toBe(100);
    now = 1001;
    const d = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'next' } });
    expect(d.accountId).toBe(a.accountId);
    await expect(pool.release(c)).rejects.toThrow('LEASE_OWNER_MISMATCH');
  });
  it('discovers an existing idle marked account before creating another account', async () => {
    const adapter = memoryFixtureAdapter();
    const existing = await adapter.create({ username: 'jobtest_t184_existing', characterName: 'jobtest_t184_existing',
      role: 'TEST_PLAYER', groupId: 0, isTest: true });
    let creations = 0;
    const create = adapter.create.bind(adapter);
    adapter.create = async identity => { creations++; return create(identity); };
    const pool = createAccountLeases({ store: new MemoryPool(), adapter: {
      ...adapter, discoverIdle: async () => existing,
    } });
    expect((await pool.acquire({ owner: 'G8L-184' })).accountId).toBe(existing.accountId);
    expect(creations).toBe(0);
  });
  it('cleans in finally even when the tested behavior fails', async () => {
    const store = new MemoryPool(), adapter = memoryFixtureAdapter();
    const pool = createAccountLeases({ store, adapter });
    await expect(pool.withFixture({ owner: 'G8L-184', scenario: { name: 'HP60/G8L-182', hpPercent: 60 } }, async () => {
      throw new Error('SUPPLY_RETURN_FAILED');
    })).rejects.toThrow('SUPPLY_RETURN_FAILED');
    expect(store.rows[0].lease).toBeNull();
    expect(adapter.states.get(1).hpPercent).toBe(100);
  });
  it('quarantines cleanup failures and never reuses a resident expired fixture', async () => {
    let now = 0;
    const store = new MemoryPool(), adapter = memoryFixtureAdapter();
    const pool = createAccountLeases({ store, adapter, now: () => now, ttlMs: 1000 });
    const a = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'one' } });
    store.rows[0].online = true; now = 1001;
    const b = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'two' } });
    expect(b.accountId).not.toBe(a.accountId);
    expect(store.rows[0].cleanupError).toBe('CHARACTER_ONLINE');
    await expect(pool.release(a)).rejects.toThrow('CLEANUP_FAILED');
  });
  it('separates player and GM roles and rejects real-player broadcast recipients', async () => {
    const store = new MemoryPool(), pool = createAccountLeases({ store, adapter: memoryFixtureAdapter() });
    const gm = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'setup' }, role: 'TEST_SUPERUSER' });
    const player = await pool.acquire({ owner: 'G8L-184', scenario: { name: 'acceptance' } });
    expect(gm.groupId).toBe(99); expect(player.groupId).toBe(0);
    expect(testIdentity(gm)).toBe(true);
    expect(testBroadcastRecipients([gm, player])).toEqual([gm.charId, player.charId]);
    expect(() => testBroadcastRecipients([{ ...player, isTest: false }])).toThrow('REAL_PLAYER');
  });
  it('keeps dry-run zero-write and verifies actual nonproduction target', async () => {
    const calls: string[] = [];
    const db = { execute: async (sql: string) => { calls.push(sql); return [[{ database: 'ragnarok' }]]; } };
    const adapter = sqlFixtureAdapter(db, { password: 'only-in-test-memory' });
    await expect(adapter.create({ username: 'jobtest_t184_abc', characterName: 'jobtest_t184_abc',
      isTest: true, role: 'TEST_PLAYER', groupId: 0 })).rejects.toThrow('DRY_RUN');
    expect(calls).toEqual([]);
    expect(() => assertDatabaseTarget({ database: 'ragnarok' }, { isolatedDatabase: 'ragnarok' })).toThrow('NON_PRODUCTION');
    expect(() => assertDatabaseTarget({ database: 'g8l_test_local' }, { isolatedDatabase: 'g8l_test_local' })).not.toThrow();
    expect(() => validateScenario({ character: { account_id: 42 } })).toThrow('FIELD_REJECTED');
    expect(() => validateScenario({ immune: true })).toThrow('NATIVE_GM');
    expect(SUPPLY_RETURN_FIXTURE.immune).toBe(false);
  });
  it('readbacks an unchanged SQL fixture without generating reset writes', async () => {
    const row = { accountId: 201, charId: 301, username: 'jobtest_t184_existing', characterName: 'jobtest_t184_existing',
      role: 'TEST_PLAYER', groupId: 0, isTest: true };
    const baseline = { char: [{ char_id: 301, hp: 40 }], inventory: [], skill: [] };
    const db = { execute: async (sql: string) => {
      if (!sql.startsWith('SELECT')) throw new Error('UNNECESSARY_RESET_WRITE');
      if (sql.startsWith('SELECT l.userid')) return [[{ userid: row.username, name: row.characterName, online: 0, group_id: 0, is_test: 1 }]];
      if (sql.includes('COUNT(*)')) return [[{ n: 0 }]];
      if (sql.includes('`char`')) return [baseline.char];
      return [[]];
    } };
    await expect(sqlFixtureAdapter(db).restore(row, baseline)).resolves.toBeUndefined();
  });
  it('persists pool leases without secrets and rejects concurrent workers', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'g8l184-pool-'));
    try {
      const file = path.join(dir, 'pool.json'), store = new FilePool(file);
      let ready: () => void = () => {}, finish: () => void = () => {};
      const started = new Promise<void>(r => { ready = r; });
      const done = new Promise<void>(r => { finish = r; });
      const held = store.transact(async rows => { ready(); await done; rows.push({ id: 1 }); });
      await started;
      await expect(new FilePool(file).transact(() => {})).rejects.toThrow('POOL_BUSY');
      finish(); await held;
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([{ id: 1 }]);
      await store.transact(rows => { expect(rows).toHaveLength(1); });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('rechecks production finalize and lease authority without performing any write', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g8l184-production-gate-'));
    const dir = path.join(root, '.local/ro-stack'), transaction = path.join(dir, 'tx');
    try {
      await mkdir(transaction, { recursive: true });
      await writeFile(path.join(dir, 'production-deployment-state.json'), JSON.stringify({
        deployment_lease: 'RELEASED', pending_krm_transaction: null, last_deploy_receipt: '.local/ro-stack/tx/final-receipt.json' }));
      await writeFile(path.join(transaction, 'final-receipt.json'), JSON.stringify({ result: 'PROMOTED', transaction_id: 'tx' }));
      await writeFile(path.join(transaction, 'journal.json'), JSON.stringify({ status: 'FINALIZING', transaction_id: 'tx' }));
      await expect(productionWriteGate(root)).rejects.toThrow('FINALIZE_AUTHORITY_UNCONFIRMED');
      await writeFile(path.join(transaction, 'journal.json'), JSON.stringify({ status: 'FINALIZED', transaction_id: 'tx' }));
      expect((await productionWriteGate(root)).journal.status).toBe('FINALIZED');
      await mkdir(path.join(dir, 'production-deployment-lease'));
      await writeFile(path.join(dir, 'production-deployment-lease/lease.json'), JSON.stringify({ status: 'ACTIVE' }));
      await expect(productionWriteGate(root)).rejects.toThrow('LEASE_ACTIVE');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('reconstructs permissions from imports and native OR inheritance, including command aliases', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g8l184-native-reference-'));
    try {
      await mkdir(path.join(root, 'conf/import'), { recursive: true });
      await mkdir(path.join(root, 'src/map'), { recursive: true });
      await writeFile(path.join(root, 'conf/groups.yml'), 'Header: {Type: PLAYER_GROUP_DB}\nBody:\n  - {Id: 0, Name: Player, Commands: {item: true}, Permissions: {can_trade: true}}\n  - {Id: 99, Name: Admin, Level: 99, Inherit: {Player: true}, Permissions: {can_trade: false, all_commands: true}}\nFooter:\n  Imports: [{Path: conf/import/groups.yml}]\n');
      await writeFile(path.join(root, 'conf/import/groups.yml'), 'Header: {Type: PLAYER_GROUP_DB}\nBody: [{Id: 0, Commands: {heal: true}}]\n');
      await writeFile(path.join(root, 'conf/atcommands.yml'), 'Header: {Type: ATCOMMAND_DB}\nBody: [{Command: item, Aliases: [grant]}, {Command: heal}]\n');
      await writeFile(path.join(root, 'src/map/atcommand.cpp'), 'ACMD_DEF(item), ACMD_DEF(heal)');
      const ref = await readNativeReference(root);
      expect(ref.groups[0].commands).toEqual(['heal', 'item']);
      expect(ref.groups[1].permissions.can_trade).toBe(true);
      expect(ref.groups[1].commands).toContain('grant');
      expect(fixtureCommands({ items: [{ id: 501, amount: 10 }] }, ref)).toEqual([{ command: 'item', arguments: '501 10' }]);
      expect(() => fixtureCommands({ immune: true }, ref)).toThrow('UNCONFIRMED');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
