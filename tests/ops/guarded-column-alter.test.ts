import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  GUARDED_COLUMNS, columnMatches, ensureGuardedColumn, columnIsCurrentByKey,
  normalizeColumnDefault, normalizeColumnType, parseColumnRow,
} from '../../ops/ro-stack/guarded-column-alter.mjs';

const fakeSql = (rowByColumn: Record<string, string>) => {
  const calls: string[] = [];
  const run = async (statement: string) => {
    calls.push(statement);
    if (!statement.startsWith('SELECT')) return '';
    const column = /COLUMN_NAME='(\w+)'/.exec(statement)![1];
    return rowByColumn[column] ?? '';
  };
  return { run, calls };
};
const alters = (calls: string[]) => calls.filter((c) => c.startsWith('ALTER'));

// Execute the actual startup block with an in-memory SQL runner, without booting
// dashboard.mjs or connecting to a database.
const dashboard = readFileSync(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const volumeBlock = dashboard.match(/\/\/ One-time \(G8L-230\):[\s\S]*?(?=\r?\nfunction cookie\()/)?.[0];
if (!volumeBlock) throw new Error('Volume startup block not found');
const migrateVolumes = (sql: (statement: string) => Promise<string>) => runInNewContext(
  `(async () => { ${volumeBlock} })()`, { sql, columnIsCurrentByKey, ensureGuardedColumn },
  { timeout: 1000 },
) as Promise<void>;
type Volumes = Record<'music_volume' | 'sound_volume', number>;
const volumeSql = (defaults: Volumes, rows: Volumes[]) => {
  const calls: string[] = [];
  let failMusic = false;
  const run = async (statement: string) => {
    calls.push(statement);
    if (statement.startsWith('SELECT')) {
      const column = /COLUMN_NAME='(music_volume|sound_volume)'/.exec(statement)![1] as keyof Volumes;
      return `tinyint(3) unsigned\tNO\t${defaults[column]}`;
    }
    if (statement === 'UPDATE web_preferences SET music_volume=20,sound_volume=35 WHERE music_volume=40 AND sound_volume=70;') {
      for (const row of rows) {
        if (row.music_volume === 40 && row.sound_volume === 70) Object.assign(row, { music_volume: 20, sound_volume: 35 });
      }
      return '';
    }
    const alter = /MODIFY COLUMN (music_volume|sound_volume) TINYINT UNSIGNED NOT NULL DEFAULT (\d+);$/.exec(statement);
    if (!alter) throw new Error(`Unexpected SQL: ${statement}`);
    if (alter[1] === 'music_volume' && failMusic) {
      failMusic = false;
      throw new Error('music ALTER failed');
    }
    defaults[alter[1] as keyof Volumes] = Number(alter[2]);
    return '';
  };
  return {
    calls, defaults, rows,
    boot: () => migrateVolumes(run),
    failNextMusicAlter: () => { failMusic = true; },
  };
};
const updates = (calls: string[]) => calls.filter((c) => c.startsWith('UPDATE'));

describe('volume startup migration', () => {
  it('does not repeat UPDATE after sound succeeds and music fails', async () => {
    const db = volumeSql({ music_volume: 40, sound_volume: 70 }, [{ music_volume: 40, sound_volume: 70 }]);
    db.failNextMusicAlter();
    await expect(db.boot()).rejects.toThrow('music ALTER failed');
    expect(db.defaults).toEqual({ music_volume: 40, sound_volume: 35 });
    expect(db.rows[0]).toEqual({ music_volume: 20, sound_volume: 35 });
    expect(alters(db.calls).map((s) => /MODIFY COLUMN (\w+)/.exec(s)![1])).toEqual(['sound_volume', 'music_volume']);
    Object.assign(db.rows[0], { music_volume: 40, sound_volume: 70 });
    const beforeRestart = db.calls.length;
    await db.boot();
    expect(updates(db.calls.slice(beforeRestart))).toHaveLength(0);
    expect(db.rows[0]).toEqual({ music_volume: 40, sound_volume: 70 });
    expect(db.defaults).toEqual({ music_volume: 20, sound_volume: 35 });
    expect(updates(db.calls)).toHaveLength(1);
  });
  it('resumes from current sound and stale music without overwriting deliberate 40/70', async () => {
    const db = volumeSql({ music_volume: 40, sound_volume: 35 }, [{ music_volume: 40, sound_volume: 70 }]);
    await db.boot();
    await db.boot();
    expect(updates(db.calls)).toHaveLength(0);
    expect(alters(db.calls)).toHaveLength(1);
    expect(db.defaults).toEqual({ music_volume: 20, sound_volume: 35 });
    expect(db.rows[0]).toEqual({ music_volume: 40, sound_volume: 70 });
  });
  it('migrates stale defaults once across two boots and preserves customized rows', async () => {
    const db = volumeSql({ music_volume: 40, sound_volume: 70 }, [{ music_volume: 40, sound_volume: 70 }, { music_volume: 12, sound_volume: 17 }]);
    await db.boot();
    const firstBoot = JSON.stringify({ defaults: db.defaults, rows: db.rows });
    await db.boot();
    expect(JSON.stringify({ defaults: db.defaults, rows: db.rows })).toBe(firstBoot);
    expect(updates(db.calls)).toHaveLength(1);
    expect(alters(db.calls)).toHaveLength(2);
    expect(db.rows).toEqual([{ music_volume: 20, sound_volume: 35 }, { music_volume: 12, sound_volume: 17 }]);
  });
  it.each([
    { name: 'fresh install', rows: [] },
    { name: 'completed migration', rows: [{ music_volume: 40, sound_volume: 70 }, { music_volume: 20, sound_volume: 35 }] },
  ])('leaves $name unchanged across two boots', async ({ rows }) => {
    const db = volumeSql({ music_volume: 20, sound_volume: 35 }, rows);
    const initial = JSON.stringify({ defaults: db.defaults, rows: db.rows });
    await db.boot();
    expect(JSON.stringify({ defaults: db.defaults, rows: db.rows })).toBe(initial);
    await db.boot();
    expect(JSON.stringify({ defaults: db.defaults, rows: db.rows })).toBe(initial);
    expect(updates(db.calls)).toHaveLength(0);
    expect(alters(db.calls)).toHaveLength(0);
  });
});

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
