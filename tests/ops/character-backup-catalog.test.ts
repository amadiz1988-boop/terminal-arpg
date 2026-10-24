import { it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
import { fixture, target } from '../../scripts/lib/character-backup-fixture.mjs';

// DDL/ownership sources: dashboard.mjs web_account_reauth and permanent release
// ledger; voice-message-service.mjs VOICE_SCHEMA_SQL. None are rewindable state.
const excluded = {
  web_account_reauth: { account_id: '10', provider: 'fixture', verified_at: '1' },
  web_character_releases: { char_id: '101', account_id: '10', char_name: 'A', previous_char_num: '0', released_char_num: '64' },
  web_social_blocks: { account_id: '10', blocked_char_id: '102' },
  web_social_voice: { voice_id: 'voice', account_id: '10', char_id: '101' },
  web_voice_reports: { voice_id: 'voice', reporter_account_id: '10', reporter_char_id: '101', sender_char_id: '102' },
};

it('five Web auth/social/safety tables neither block backup nor rewind on restore', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-catalog-'));
  try {
    for (const [name, row] of Object.entries(excluded))
      f.add(name, [row], [Object.keys(row)[0]]);
    const file = join(dir, 'before.json');
    const options = { db: f.db, target, charId: 101, accountId: 10, file };
    const backup = await runCharacterBackup({ ...options, action: 'backup' });
    const saved = JSON.parse(await readFile(file, 'utf8'));
    for (const name of Object.keys(excluded)) {
      expect(saved.rows).not.toHaveProperty(name);
      const column = Object.keys(excluded[name as keyof typeof excluded])[0];
      f.sql.exec(`UPDATE ${name} SET ${column}='changed'`);
    }
    f.sql.exec("UPDATE skill SET lv='5' WHERE char_id='101'");
    const result = await runCharacterBackup({ ...options, action: 'restore', expectedSha256: backup.sha256, preimage: join(dir, 'preimage.json') });
    expect(result.status).toBe('RESTORED');
    expect(f.all('skill')[0].lv).toBe('2');
    for (const name of Object.keys(excluded)) {
      const column = Object.keys(excluded[name as keyof typeof excluded])[0];
      expect(f.all(name)[0][column]).toBe('changed');
      expect(f.queries.some(q => q.sql.includes('`' + name + '`'))).toBe(false);
    }
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});
