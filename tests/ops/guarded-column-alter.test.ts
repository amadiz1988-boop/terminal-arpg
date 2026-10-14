import { describe, it, expect } from 'vitest';
import {
  GUARDED_COLUMNS, columnMatches, ensureGuardedColumn, columnIsCurrentByKey,
  normalizeColumnDefault, normalizeColumnType, parseColumnRow,
} from '../../ops/ro-stack/guarded-column-alter.mjs';

const fakeSql = (rowByColumn: Record<string, string>) => {
  const calls: string[] = [];
  const run = async (statement: string) => {
    calls.push(statement);
    if (!/^SELECT/.test(statement)) return '';
    const column = /COLUMN_NAME='(\w+)'/.exec(statement)![1];
    return rowByColumn[column] ?? '';
  };
  return { run, calls };
};
const alters = (calls: string[]) => calls.filter((c) => c.startsWith('ALTER'));

describe('guarded column alter', () => {
  it('skips ALTER when the live definition matches (10.x and 11.x int types)', async () => {
    for (const row of ['smallint(5) unsigned\tNO\t500', 'smallint unsigned\tNO\t\'500\'']) {
      const { run, calls } = fakeSql({ damage_float_scale: row });
      expect(await ensureGuardedColumn(run, 'damageFloatScale')).toBe(false);
      expect(alters(calls)).toHaveLength(0);
    }
  });
  it('skips ALTER for enum with different spacing and NULL default', async () => {
    const { run, calls } = fakeSql({ intent: "enum('LOGIN', 'LINK', 'REAUTH')\tNO\tNULL" });
    expect(await ensureGuardedColumn(run, 'oauthIntent')).toBe(false);
    expect(alters(calls)).toHaveLength(0);
  });
  it('ALTER WAIT 5 when the enum lacks REAUTH', async () => {
    const { run, calls } = fakeSql({ intent: "enum('LOGIN','LINK')\tNO\tNULL" });
    expect(await ensureGuardedColumn(run, 'oauthIntent')).toBe(true);
    expect(alters(calls)).toEqual(["ALTER TABLE web_oauth_state WAIT 5 MODIFY COLUMN intent ENUM('LOGIN','LINK','REAUTH') NOT NULL;"]);
  });
  it('ALTER when default differs, nullability differs, or column row is missing', async () => {
    for (const row of ['smallint(5) unsigned\tNO\t400', 'smallint(5) unsigned\tYES\t500', 'int(10) unsigned\tNO\t500', '']) {
      const { run, calls } = fakeSql({ pet_companion_size: row });
      expect(await ensureGuardedColumn(run, 'petCompanionSize')).toBe(true);
      expect(alters(calls)).toEqual(['ALTER TABLE web_preferences WAIT 5 MODIFY COLUMN pet_companion_size SMALLINT UNSIGNED NOT NULL DEFAULT 72;']);
    }
  });
  it('normalizes quoted defaults and NULL', () => {
    expect(normalizeColumnDefault("'500'")).toBe('500');
    expect(normalizeColumnDefault('500')).toBe('500');
    expect(normalizeColumnDefault('NULL')).toBeNull();
    expect(normalizeColumnDefault(undefined)).toBeNull();
    expect(normalizeColumnType('TINYINT(3) UNSIGNED')).toBe('tinyint unsigned');
    expect(normalizeColumnType('tinyint(1)')).toBe('tinyint(1)');
    expect(parseColumnRow('')).toBeNull();
    expect(columnMatches(null, GUARDED_COLUMNS.musicVolume)).toBe(false);
  });
  it('volume defaults follow code spec 20/35, stale 40/70 triggers ALTER', async () => {
    expect(GUARDED_COLUMNS.musicVolume.columnDefault).toBe('20');
    expect(GUARDED_COLUMNS.soundVolume.columnDefault).toBe('35');
    const stale = fakeSql({ music_volume: 'tinyint(3) unsigned\tNO\t40', sound_volume: 'tinyint(3) unsigned\tNO\t70' });
    expect(await columnIsCurrentByKey(stale.run, 'musicVolume')).toBe(false);
    await ensureGuardedColumn(stale.run, 'musicVolume');
    await ensureGuardedColumn(stale.run, 'soundVolume');
    expect(alters(stale.calls)).toEqual([
      'ALTER TABLE web_preferences WAIT 5 MODIFY COLUMN music_volume TINYINT UNSIGNED NOT NULL DEFAULT 20;',
      'ALTER TABLE web_preferences WAIT 5 MODIFY COLUMN sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 35;',
    ]);
    const ok = fakeSql({ music_volume: 'tinyint(3) unsigned\tNO\t20', sound_volume: "tinyint unsigned\tNO\t'35'" });
    expect(await columnIsCurrentByKey(ok.run, 'musicVolume')).toBe(true);
    expect(await columnIsCurrentByKey(ok.run, 'soundVolume')).toBe(true);
  });
});
