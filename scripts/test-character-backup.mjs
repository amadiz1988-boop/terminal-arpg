import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCharacterBackup } from '../ops/ro-stack/character-backup.mjs';
import { fixture, target } from './lib/character-backup-fixture.mjs';

// Per-test cleanup, no runtime or network database.
async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'character-backup-'));
  const f = fixture();
  try { await fn({ ...f, dir, options: { db: f.db, target, charId: 101, accountId: 10, file: join(dir, 'backup.json') } }); }
  finally { f.close(); await rm(dir, { recursive: true, force: true }); }
}

test('backup A, change A and online B, restore A only through real adapter SQL', async () => setup(async f => {
  const a = f.all('char')[0], inventory = f.all('inventory')[0];
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE `char` SET zeny='99' WHERE char_id='101'; UPDATE `char` SET zeny='77' WHERE char_id='102'; UPDATE inventory SET value='changed'; UPDATE storage SET value='new shared'");
  const b = f.all('char')[1], bi = f.all('inventory')[1];
  const preimage = join(f.dir, 'preimage.json');
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage });
  assert.deepEqual(f.all('char')[0], a);
  assert.deepEqual(f.all('inventory')[0], inventory);
  assert.deepEqual(f.all('char')[1], b);
  assert.deepEqual(f.all('inventory')[1], bi);
  assert.equal(f.all('storage')[0].value, 'new shared');
  const saved = JSON.parse(await readFile(f.options.file));
  assert.equal(saved.rows.char.length, 1);
  assert.equal(saved.rows.storage, undefined);
  assert.equal(saved.rows.login, undefined);
  const before = JSON.parse(await readFile(preimage));
  assert.equal(before.rows.char[0].zeny, '3939');
  assert.equal(f.queries.some(q => q.sql.startsWith('LOCK TABLES')), false);
}));
