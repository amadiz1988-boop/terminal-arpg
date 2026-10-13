import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { productionSafety, publishProductionWrite } from '../scripts/lib/test-tooling/production-safety.mjs';
import { MemoryPool } from '../scripts/lib/test-tooling/account-pool.mjs';
import { runTool } from '../scripts/test-tooling.mjs';

async function fixtureRoot() {
  const root = await mkdtemp(path.join(tmpdir(), 'g8l184-admission-'));
  await mkdir(path.join(root, '.local/ro-stack/tx'), { recursive: true });
  await writeFile(path.join(root, '.local/ro-stack/production-deployment-state.json'), JSON.stringify({
    deployment_lease: 'RELEASED', last_deploy_receipt: '.local/ro-stack/tx/final-receipt.json' }));
  await writeFile(path.join(root, '.local/ro-stack/tx/final-receipt.json'), JSON.stringify({ result: 'PROMOTED', transaction_id: 'tx' }));
  await writeFile(path.join(root, '.local/ro-stack/tx/journal.json'), JSON.stringify({ status: 'FINALIZED', transaction_id: 'tx' }));
  return root;
}

describe('G8L-184 production CLI admission', () => {
  it('keeps production dry-run zero-write without credentials or callbacks', async () => {
    const result = await runTool('accounts', { mode: 'sql', production: true, database: 'ragnarok' });
    expect(result.result).toBe('DRY_RUN'); expect(result.writes).toBe(0);
    await expect(runTool('accounts', { production: true })).rejects.toThrow('PRODUCTION_SQL_MODE_REQUIRED');
  });
  it('wires isolation and durable audit, then rechecks a finalize started during publication', async () => {
    const root = await fixtureRoot();
    const events: string[] = [], writes: string[] = [];
    const row = { accountId: 201, charId: 301, username: 'jobtest_t184_existing',
      characterName: 'jobtest_t184_existing', groupId: 0 };
    const db = { end: async () => {}, execute: async (sql: string) => {
      if (sql.startsWith('SELECT DATABASE')) return [[{ database: 'ragnarok' }]];
      if (sql.includes('LIMIT 100')) return [[row]];
      if (sql.startsWith('SELECT l.userid')) return [[{ userid: row.username, name: row.characterName, group_id: 0, is_test: 1, online: 0 }]];
      if (sql.includes('COUNT(*)')) return [[{ n: 0 }]];
      if (sql.includes('SELECT * FROM `char`')) return [[{ char_id: 301, account_id: 201, hp: 40 }]];
      if (sql.startsWith('SELECT')) return [[]];
      writes.push(sql); return [{ affectedRows: 1 }];
    } };
    const safety = { verifyProductionIsolation: async () => { events.push('isolation'); return true; },
      beforeProductionWrite: async () => {
        events.push('audit-pushed');
        await writeFile(path.join(root, '.local/ro-stack/tx/journal.json'), JSON.stringify({ status: 'FINALIZING', transaction_id: 'tx' }));
      }, onWrite() {}, result: () => ({ productionWrites: writes.length }) };
    try {
      const scenario = path.join(root, 'scenario.json');
      await writeFile(scenario, JSON.stringify({ character: { hp: 24 } }));
      await expect(runTool('accounts', { mode: 'sql', production: true, execute: true,
        database: 'ragnarok', scenario, operation: 'acquire' }, { db, safety, store: new MemoryPool(), productionRoot: root }))
        .rejects.toThrow('FINALIZE_AUTHORITY_UNCONFIRMED');
      expect(events).toEqual(['isolation', 'audit-pushed']); expect(writes).toEqual([]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('verifies deployed Native binary, generic economy guards, Life and leaderboard exclusion', async () => {
    const root = await fixtureRoot();
    const binary = Buffer.from('fixture-only map binary');
    const state = { current_native_git_sha: '1'.repeat(40),
      current_native_binary_sha256: createHash('sha256').update(binary).digest('hex') };
    try {
      await mkdir(path.join(root, '.local/ro-stack/rathena'), { recursive: true });
      await mkdir(path.join(root, 'ops/ro-stack'), { recursive: true });
      await writeFile(path.join(root, '.local/ro-stack/rathena/map-server.exe'), binary);
      await writeFile(path.join(root, 'ops/ro-stack/dashboard.mjs'), 'WHERE COALESCE(f.is_test,0)=0');
      const options = { productionRoot: root, gate: async () => ({ state }),
        sourceRead: async (_sha: string, file: string) => file.endsWith('economy.hpp') ?
          "web_account_flags; value[0] == '0'" : file.endsWith('state.cpp') ?
            'is_test; TEST_FIXTURE_EXCLUDED' : 'test_fixture_economy_admitted' };
      expect(await productionSafety(options).verifyProductionIsolation()).toBe(true);
      await writeFile(path.join(root, '.local/ro-stack/rathena/map-server.exe'), 'drift');
      await expect(productionSafety(options).verifyProductionIsolation()).rejects.toThrow('HASH_MISMATCH');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('publishes only CONTROL_LOG, preserves old bytes, and returns admission only after remote verification', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g8l184-log-'));
    const calls: string[] = [], old = Buffer.from('existing\r\nunchanged\r\n');
    try {
      const git = async (args: string[]) => {
        calls.push(args[0]);
        if (args[0] === 'show') return old;
        if (args[0] === 'hash-object') {
          expect(await readFile(args[2])).toEqual(Buffer.concat([Buffer.from('new entry\n\n'), old]));
          return 'blob';
        }
        if (args[0] === 'diff-tree') return 'docs/control/CONTROL_LOG.md';
        if (args[0] === 'commit-tree') return '2'.repeat(40);
        if (args[0] === 'ls-remote') return '2'.repeat(40) + '\trefs/heads/control-log';
        return 'parent';
      };
      const result = await publishProductionWrite('new entry', { repoRoot: root, runRoot: root, git });
      expect(result.result).toBe('SUCCESS');
      expect(calls.indexOf('push')).toBeLessThan(calls.indexOf('ls-remote'));
      expect(await readFile(result.file, 'utf8')).toContain('日誌 SHA = ' + '2'.repeat(40));
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
