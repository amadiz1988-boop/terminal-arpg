import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const TEST_PREFIX = 'jobtest_t184_';
export const LEASE_OWNER = 'G8L-184';
export const TEST_ROLES = Object.freeze({ TEST_PLAYER: 0, TEST_SUPERUSER: 99 });

export function testIdentity(row) {
  return row?.isTest === true && row?.username?.startsWith(TEST_PREFIX) &&
    row?.characterName?.startsWith(TEST_PREFIX) &&
    row?.groupId === TEST_ROLES[row?.role];
}

export function activeTestLease(lease, rows, now = Date.now()) {
  const row = rows?.find(r => r.accountId === lease?.accountId && r.charId === lease?.charId);
  return Boolean(testIdentity(row) && !row.cleanupError && lease?.owner === LEASE_OWNER &&
    row.lease?.owner === LEASE_OWNER && row.lease.token === lease.token && row.role === lease.role &&
    Number.isSafeInteger(row.lease.expiresAt) && row.lease.expiresAt > now && row.lease.expiresAt === lease.expiresAt);
}

// The same lock covers reclaim, SQL provisioning and atomic pool replacement.
// A crashed lock is reported; it is never stolen from another running worker.
export class FilePool {
  constructor(file) { this.file = path.resolve(file); }
  /** @param {(rows: Array<Record<string, any>>) => any} fn */
  async transact(fn) {
    await mkdir(path.dirname(this.file), { recursive: true });
    const lock = `${this.file}.lock`;
    try { await mkdir(lock); } catch (e) {
      if (e.code === 'EEXIST') throw new Error('POOL_BUSY');
      throw e;
    }
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      let rows;
      try { rows = JSON.parse(await readFile(this.file, 'utf8')); }
      catch (e) { if (e.code !== 'ENOENT') throw e; rows = []; }
      const result = await fn(rows);
      await writeFile(temporary, JSON.stringify(rows, null, 2) + '\n', { mode: 0o600 });
      await rename(temporary, this.file);
      return result;
    } finally {
      await rm(temporary, { force: true });
      await rmdir(lock);
    }
  }
}

export class MemoryPool {
  constructor(rows = []) { this.rows = structuredClone(rows); this.busy = false; }
  async transact(fn) {
    if (this.busy) throw new Error('POOL_BUSY');
    this.busy = true;
    try { return await fn(this.rows); } finally { this.busy = false; }
  }
}

export function createAccountLeases({ store, adapter, now = Date.now, ttlMs = 900_000 }) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 3_600_000)
    throw new Error('INVALID_LEASE_TTL');
  async function reset(row) {
    if (!testIdentity(row)) throw new Error('NON_TEST_ACCOUNT_REJECTED');
    await adapter.assertOffline(row);
    await adapter.restore(row, row.baseline);
    row.lease = null;
    row.cleanupError = null;
  }
  async function reclaim(rows) {
    for (const row of rows) {
      if (row.lease?.expiresAt <= now()) {
        try { await reset(row); }
        catch (e) { row.cleanupError = e.message; }
      }
    }
  }
  return {
    /** @param {{role?: string, owner?: string, scenario?: Record<string, any>}} request */
    async acquire({ role = 'TEST_PLAYER', owner = LEASE_OWNER, scenario = {} } = {}) {
      if (!Object.hasOwn(TEST_ROLES, role) || owner !== LEASE_OWNER) throw new Error('INVALID_LEASE_REQUEST');
      return store.transact(async rows => {
        await reclaim(rows);
        let row = rows.find(r => testIdentity(r) && r.role === role && !r.lease && !r.cleanupError);
        if (!row && adapter.discoverIdle) {
          row = await adapter.discoverIdle(role, rows.map(r => r.accountId));
          if (row) {
            if (!testIdentity(row)) throw new Error('DISCOVERED_IDENTITY_INVALID');
            row.baseline = await adapter.snapshot(row);
            rows.push(row);
          }
        }
        if (!row) {
          const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
          row = await adapter.create({ username: TEST_PREFIX + suffix,
            characterName: TEST_PREFIX + suffix, role, groupId: TEST_ROLES[role], isTest: true });
          if (!testIdentity(row)) throw new Error('PROVISION_IDENTITY_INVALID');
          row.baseline = await adapter.snapshot(row);
          rows.push(row);
        }
        const token = randomUUID();
        row.lease = { token, owner, scenario: structuredClone(scenario), expiresAt: now() + ttlMs };
        try {
          await adapter.assertOffline(row);
          await adapter.configure(row, scenario);
        } catch (e) {
          try { await reset(row); } catch (cleanup) { row.cleanupError = cleanup.message; }
          // Persist quarantine/cleanup rather than losing it to a throwing transaction.
          return { error: e.message, cleanupError: row.cleanupError };
        }
        return { accountId: row.accountId, charId: row.charId, username: row.username,
          characterName: row.characterName, groupId: row.groupId, role, token,
          owner, scenario: structuredClone(scenario), expiresAt: row.lease.expiresAt, isTest: true };
      }).then(result => {
        if (result.error) throw new Error(`${result.error}; cleanup=${result.cleanupError ?? 'PASS'}`);
        return result;
      });
    },
    async release(lease) {
      const result = await store.transact(async rows => {
        const row = rows.find(r => r.accountId === lease.accountId);
        if (!row?.lease || row.lease.token !== lease.token) return { error: 'LEASE_OWNER_MISMATCH' };
        try { await reset(row); return { cleanup: 'PASS' }; }
        catch (e) { row.cleanupError = e.message; return { error: e.message }; }
      });
      if (result.error) throw new Error(`CLEANUP_FAILED:${result.error}`);
      return result;
    },
    async reclaim() { return store.transact(async rows => { await reclaim(rows); return rows.map(r =>
      ({ accountId: r.accountId, idle: !r.lease, cleanupError: r.cleanupError ?? null })); }); },
    async withFixture(request, execute) {
      const lease = await this.acquire(request);
      let result, failure;
      try { result = await execute(lease); } catch (e) { failure = e; }
      try { await this.release(lease); } catch (e) {
        if (failure) throw new AggregateError([failure, e], 'TEST_AND_CLEANUP_FAILED');
        throw e;
      }
      if (failure) throw failure;
      return result;
    },
  };
}

export function memoryFixtureAdapter() {
  const states = new Map(); let serial = 0;
  return {
    states,
    async create(identity) {
      const row = { ...identity, accountId: ++serial, charId: serial, online: false };
      states.set(row.charId, { level: 1, jobLevel: 1, hpPercent: 100, items: [], skills: [] });
      return row;
    },
    async assertOffline(row) { if (row.online) throw new Error('CHARACTER_ONLINE'); },
    async snapshot(row) { return structuredClone(states.get(row.charId)); },
    async configure(row, scenario) { states.set(row.charId, { ...states.get(row.charId), ...structuredClone(scenario) }); },
    async restore(row, baseline) { states.set(row.charId, structuredClone(baseline)); },
  };
}
