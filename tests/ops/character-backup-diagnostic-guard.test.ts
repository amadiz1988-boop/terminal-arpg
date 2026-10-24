import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
import { fixture, target } from '../../scripts/lib/character-backup-fixture.mjs';

// Diagnostic metadata collection is the catalog preflight only. Backup and restore
// refuse diagnostic:true before any row read (rAthena char_delete returns before DELETE).
it('backup and restore reject diagnostic:true before any row read', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-diag-'));
  f.db.transaction = async (fn: () => Promise<unknown>) => fn();
  try {
    const file = join(dir, 'before.json');
    const bytes = JSON.stringify({ format: 'offline-character-rows-v3', target, charId: 101, accountId: 10, includeAccount: false });
    await writeFile(file, bytes);
    const options = { db: f.db, target, charId: 101, accountId: 10, file, diagnostic: true };
    await expect(runCharacterBackup({ ...options, action: 'backup' })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    await expect(runCharacterBackup({
      ...options, action: 'restore', expectedSha256: createHash('sha256').update(bytes).digest('hex'), preimage: join(dir, 'preimage.json'),
    })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    expect(f.queries).toEqual([]);
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});

// Node registers --import before the module loads, so the in-memory edit is what backup runs.
// Removing both `options.diagnostic === true` assertions lets the row read start.
const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (!String(url).split(String.fromCharCode(92)).join('/').endsWith('/ops/ro-stack/character-backup.mjs')) return loaded;
  const source = String(loaded.source).split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
  const needle = "if (options.diagnostic === true) fail('DIAGNOSTIC_FORBIDDEN');";
  if (source.split(needle).length !== 3) throw Error('MUTATION_ANCHOR_' + (source.split(needle).length - 1));
  return {...loaded, source: source.split(needle).join('')};
}});`;
const child = `
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCharacterBackup } from './ops/ro-stack/character-backup.mjs';
const target = { host: 'fixture.invalid', port: 1, database: 'fixture', user: 'fixture' };
const dir = await mkdtemp(join(tmpdir(), 'charbackup-diag-mut-'));
let queries = 0;
const db = { inspect: async () => { queries += 1; return { tables: [] }; }, transaction: async (fn) => fn() };
try {
  await runCharacterBackup({ db, target, charId: 101, accountId: 10, file: join(dir, 'before.json'), action: 'backup', diagnostic: true });
  console.log(JSON.stringify({ code: null, queries }));
} catch (error) {
  console.log(JSON.stringify({ code: error.message, queries }));
} finally { await rm(dir, { recursive: true, force: true }); }
`;

it('backup no longer rejects diagnostic:true once both entry assertions are removed', () => {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'charbackup-hook-'));
  const hookFile = join(dir, 'hook.mjs');
  writeFileSync(hookFile, hook);
  try {
    const plain = spawnSync(process.execPath, ['--max-old-space-size=512', '--eval', child],
      { encoding: 'utf8', windowsHide: true, timeout: 10000, cwd });
    const mutated = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', pathToFileURL(hookFile).href, '--eval', child],
      { encoding: 'utf8', windowsHide: true, timeout: 10000, cwd });
    expect(plain.status, plain.stderr).toBe(0);
    expect(JSON.parse(plain.stdout)).toEqual({ code: 'DIAGNOSTIC_FORBIDDEN', queries: 0 });
    expect(mutated.status, mutated.stderr).toBe(0);
    const body = JSON.parse(mutated.stdout);
    expect(body.code).not.toBe('DIAGNOSTIC_FORBIDDEN');
    expect(body.queries).toBeGreaterThan(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
