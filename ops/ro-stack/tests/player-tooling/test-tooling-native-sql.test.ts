import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readNativeReference } from './lib/native-reference.mjs';
import { sqlFixtureAdapter, validateScenario } from './lib/sql-fixture.mjs';
import { createAccountLeases, MemoryPool } from './lib/account-pool.mjs';

describe('G8L-184 Native parent union', () => {
  // pc_groups.cpp:260-275 unions commands and ORs permission bits after local parsing.
  for (const first of [false, true]) for (const second of [false, true]) {
    for (const reversed of [false, true]) {
      it(`inherits ${first}/${second}, reversed=${reversed}, including imported revocations`, async () => {
        const root = await mkdtemp(path.join(tmpdir(), 'g8l184-parent-union-'));
        try {
          await mkdir(path.join(root, 'conf/import'), { recursive: true });
          await mkdir(path.join(root, 'src/map'), { recursive: true });
          const parents = reversed ? 'Second: true, First: true' : 'First: true, Second: true';
          await writeFile(path.join(root, 'conf/groups.yml'), `Header: {Type: PLAYER_GROUP_DB}
Body:
  - {Id: 1, Name: First, Level: 0, Commands: {heal: true}, CharCommands: {warp: true}}
  - {Id: 2, Name: Second, Level: 0, Commands: {heal: true}, CharCommands: {warp: true}}
  - {Id: 3, Name: Combined, Level: 0, Inherit: {${parents}}, Permissions: {can_trade: false}}
  - {Id: 4, Name: Nested, Level: 0, Inherit: {Combined: true, Second: true}}
  - {Id: 5, Name: Disabled, Level: 0, Inherit: {First: false, Second: false}}
Footer:
  Imports: [{Path: conf/import/groups.yml}]
`);
          const overrides = [first, second].map((allowed, index) =>
            `  - {Id: ${index + 1}, ${allowed ? '' : 'Commands: {heal: false}, CharCommands: {warp: false}, '}Permissions: {can_trade: ${allowed}}}`);
          await writeFile(path.join(root, 'conf/import/groups.yml'),
            `Header: {Type: PLAYER_GROUP_DB}\nBody:\n${overrides.join('\n')}\n`);
          await writeFile(path.join(root, 'conf/atcommands.yml'),
            'Header: {Type: ATCOMMAND_DB}\nBody: [{Command: heal}, {Command: warp}]\n');
          await writeFile(path.join(root, 'src/map/atcommand.cpp'), 'ACMD_DEF(heal)\nACMD_DEF(warp)\n');
          const reference = await readNativeReference(root);
          const granted = first || second;
          for (const id of [3, 4]) {
            const group = reference.groups.find(group => group.id === id)!;
            expect(group.commands).toEqual(granted ? ['heal'] : []);
            expect(group.charCommands).toEqual(granted ? ['warp'] : []);
            expect(group.permissions.can_trade).toBe(granted);
          }
          const disabled = reference.groups.find(group => group.id === 5)!;
          expect(disabled.commands).toEqual([]);
          expect(disabled.charCommands).toEqual([]);
          expect(disabled.permissions.can_trade).toBeUndefined();
        } finally { await rm(root, { recursive: true, force: true }); }
      });
    }
  }
});

describe('G8L-184 SQL EXP baseline', () => {
  for (const baselineExp of [[0, 0], [120, 60]]) {
    it(`restores full SQL snapshot and releases/reuses account from EXP ${baselineExp}`, async () => {
      // Execute real parameterized SQL on SQLite; only DATABASE() is supplied as a SQL function.
      // This exercises the adapter and pool, not MariaDB dialect or Native gameplay.
      const database = new DatabaseSync(':memory:');
      try {
        database.function('DATABASE', () => 'g8l_test_local');
        database.exec(`
          CREATE TABLE login (account_id INTEGER PRIMARY KEY, userid TEXT, group_id INTEGER);
          CREATE TABLE "char" (char_id INTEGER PRIMARY KEY, account_id INTEGER, name TEXT,
            online INTEGER, hp INTEGER, base_level INTEGER, job_level INTEGER,
            base_exp INTEGER, job_exp INTEGER);
          CREATE TABLE web_account_flags (account_id INTEGER PRIMARY KEY, is_test INTEGER);
          CREATE TABLE persistent_agent_state (char_id INTEGER PRIMARY KEY, agent_enabled INTEGER);
          CREATE TABLE inventory (id INTEGER PRIMARY KEY, char_id INTEGER, nameid INTEGER, amount INTEGER);
          CREATE TABLE skill (id INTEGER, char_id INTEGER, lv INTEGER, flag INTEGER);
          INSERT INTO login VALUES (201, 'jobtest_t184_existing', 0);
          INSERT INTO web_account_flags VALUES (201, 1);
          INSERT INTO "char" VALUES (301, 201, 'jobtest_t184_existing', 0, 40, 1, 1, 0, 0);
          INSERT INTO inventory VALUES (1, 301, 501, 2);
          INSERT INTO skill VALUES (1, 301, 1, 0);
          INSERT INTO "char" VALUES (302, 201, 'jobtest_t184_other', 0, 40, 1, 1, 77, 33);
        `);
        database.prepare('UPDATE "char" SET base_exp=?,job_exp=? WHERE char_id=301').run(...baselineExp);
        const db = { execute: async (sql: string, values: (string | number)[] = []) => {
          const statement = database.prepare(sql);
          return [sql.startsWith('SELECT') ? statement.all(...values) : statement.run(...values)];
        } };
        const adapter = sqlFixtureAdapter(db, { execute: true, isolatedDatabase: 'g8l_test_local' });
        const store = new MemoryPool();
        const pool = createAccountLeases({ store, adapter });
        const lease = await pool.acquire({ owner: 'G8L-184', scenario: { character: { hp: 30 } } });
        const baseline = structuredClone(store.rows[0].baseline);
        expect(baseline.char[0].base_exp).toBe(baselineExp[0]);
        expect(baseline.char[0].job_exp).toBe(baselineExp[1]);
        const other = database.prepare('SELECT * FROM "char" WHERE char_id=302').get();
        database.exec(`
          UPDATE "char" SET base_exp=base_exp+10,job_exp=job_exp+5,base_level=2,job_level=2 WHERE char_id=301;
          UPDATE inventory SET amount=8 WHERE char_id=301;
          INSERT INTO inventory VALUES (2, 301, 502, 1);
          UPDATE skill SET lv=2 WHERE char_id=301;
        `);
        await expect(pool.release(lease)).resolves.toEqual({ cleanup: 'PASS' });
        expect(await adapter.snapshot(lease)).toEqual(baseline);
        expect(store.rows[0].lease).toBeNull();
        expect(store.rows[0].cleanupError).toBeNull();
        expect(database.prepare('SELECT * FROM "char" WHERE char_id=302').get()).toEqual(other);
        const reused = await pool.acquire({ owner: 'G8L-184' });
        expect(reused.accountId).toBe(lease.accountId);
        expect(reused.charId).toBe(lease.charId);
        await pool.release(reused);
        expect(await adapter.snapshot(reused)).toEqual(baseline);
      } finally { database.close(); }
    });
  }
  it('keeps EXP and identity outside the scenario write allowlist', () => {
    for (const field of ['base_exp', 'job_exp', 'char_id', 'account_id'])
      expect(() => validateScenario({ character: { [field]: 1 } })).toThrow(`FIXTURE_FIELD_REJECTED:${field}`);
  });
});
