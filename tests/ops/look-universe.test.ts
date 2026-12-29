// Native look universe (scripts/build-look-universe.mjs): every look value rAthena can push, derived from Native, never hand-listed.
// Expected values come from rAthena src/common/mmo.hpp enum e_job (4059 JOB_GUILLOTINE_CROSS, 4023 JOB_BABY, 4252 JOB_DRAGON_KNIGHT),
// pc.cpp pc_mapid2jobid (`sex?JOB_BARD:JOB_DANCER`) and the client iteminfo ClassNum of Jur (1250) = 16 (katar, #704).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LOOK_UNIVERSE_PATH, LOOK_CLIENT_PATH, buildLookUniverse, deriveLookUniverse, formatJson, jobRows, legacyDb, monsterRows, parseItems, readNative,
} from '../../scripts/build-look-universe.mjs';

type Job = { id: number; const: string; sexes: string[]; at: string[] };
type Row = { view: number; items: number[]; at: string; client?: boolean };
const universe = JSON.parse(readFileSync(LOOK_UNIVERSE_PATH, 'utf8'));
const client = JSON.parse(readFileSync(LOOK_CLIENT_PATH, 'utf8'));
const job = (id: number): Job | undefined => universe.jobs.find((j: Job) => j.id === id);
const nativeRoot = process.env.G108_NATIVE_ROOT ?? process.env.GHOST_ISLAND_NATIVE_ROOT ?? '';
const itNative = it.skipIf(!nativeRoot && !process.env.CI); // CI without Native stays red (needNative)
if (!nativeRoot) console.warn('SKIP 缺素材：Native 原始碼（設 G108_NATIVE_ROOT 指到 manifest.nativeSha 那一版）');
const needNative = () => expect(nativeRoot, 'set G108_NATIVE_ROOT to the Native snapshot (CI: manifest.nativeSha)').not.toBe('');

describe('committed look universe', () => {
  it('lists rebirth / baby / third / fourth jobs that the World Tree subset leaves out, both sexes, with file:line', () => {
    for (const [id, name] of [[4059, 'JOB_GUILLOTINE_CROSS'], [4023, 'JOB_BABY'], [4252, 'JOB_DRAGON_KNIGHT']] as const) {
      expect(job(id)?.const, `job ${id}`).toBe(name);
      expect(job(id)?.sexes).toEqual(['male', 'female']);
      expect(job(id)?.at[0]).toMatch(/^src\/common\/mmo\.hpp:\d+$/);
    }
    expect(job(19)?.sexes).toEqual(['male']);
    expect(job(20)?.sexes).toEqual(['female']);
    expect(universe.jobs.some((j: Job) => /^JOB_MAX|_(START|END)$/.test(j.const))).toBe(false);
  });

  it('World Tree job universe is a subset (same id and sex)', () => {
    const open = JSON.parse(readFileSync(new URL('../../scripts/data/ro-player-job-universe.json', import.meta.url), 'utf8'));
    for (const j of open.jobs as { id: number; sexes: string[] }[])
      for (const sex of j.sexes) expect(job(j.id)?.sexes, `${j.id}:${sex}`).toContain(sex);
    expect(universe.jobs.length).toBeGreaterThan(open.jobs.length);
  });

  it('weapon values are client views: Jur (katar 1250) is view 16 through Legacy getWeaponViewID', async () => {
    expect(universe.weapon.find((r: Row) => r.view === 16)?.items).toContain(1250);
    const { DB } = await legacyDb(client.classNum);
    expect(DB.getWeaponViewID(1250)).toBe(16);
    expect(DB.getWeaponViewID(0)).toBe(0);
    // Without the client ClassNum the static Legacy table decides: the conversion really reads the client table.
    const { DB: off } = await legacyDb({ 1250: 7 });
    expect(off.getWeaponViewID(1250)).toBe(7);
  });

  it('every value carries a Native or Legacy file:line', () => {
    const lines = [...universe.weapon, ...universe.shield, ...universe.head.top, ...universe.head.mid, ...universe.head.low, ...universe.robe,
      ...universe.monster, ...universe.hatfx].map((r: { at: string }) => r.at);
    for (const at of lines) expect(at).toMatch(/^(db|npc|src)\/[^:]+:\d+$/);
    for (const [k, list] of Object.entries(universe.rule as Record<string, string[]>)) expect(list.length, k).toBeGreaterThan(0);
  });
});

describe('derivation from Native', () => {
  const ENUM = 'enum e_job {\n\tJOB_NOVICE,\n\tJOB_BARD = 19,\n\tJOB_DANCER,\n\tJOB_MAX_BASIC,\n\tJOB_GUILLOTINE_CROSS = 4059,\n\tJOB_SECOND_JOB_START = 4331,\n\tJOB_X_2ND,\n\tJOB_MAX,\n};';
  const PC = '\t\tcase MAPID_BARDDANCER:            return sex?JOB_BARD:JOB_DANCER;\n';

  it('jobRows: every e_job id, sentinels out; removing one enum row drops that id', () => {
    expect(jobRows(ENUM, PC).map(r => [r.id, r.sexes.join('/')])).toEqual([[0, 'male/female'], [19, 'male'], [20, 'female'], [4059, 'male/female'], [4332, 'male/female']]);
    expect(jobRows(ENUM.replace('\tJOB_GUILLOTINE_CROSS = 4059,\n', ''), PC).map(r => r.id)).not.toContain(4059);
    expect(() => jobRows(ENUM, 'return JOB_BARD;')).toThrow(/sex branch/);
  });

  it('monsterRows follows the npc load chain: import, delnpc, permanent spawns, literal script monsters', () => {
    const files: Record<string, string> = {
      'npc/re/scripts_main.conf': 'npc: npc/a.txt\nimport: npc/more.conf\nnpc: npc/gone.txt\ndelnpc: npc/gone.txt\n',
      'npc/more.conf': 'npc: npc/b.txt\nnpc: npc/missing.txt\n',
      'npc/a.txt': 'prontera,0,0\tmonster\tPoring\t1002,10,0,0\n//prt,0,0\tmonster\tX\t1003,1\n',
      'npc/b.txt': '\tmonster "prontera",0,0,"--ja--",1004,1,"";\n\tmonster "prontera",0,0,"--ja--",9999,1,"";\n',
      'npc/gone.txt': 'prontera,0,0\tboss_monster\tBaphomet\t1039,1\n',
    };
    const rows = monsterRows((p: string) => files[p] ?? null, new Set([1002, 1004, 1039]));
    expect(rows).toEqual([{ id: 1002, kind: 'spawn', at: 'npc/a.txt:1' }, { id: 1004, kind: 'script', at: 'npc/b.txt:1' }]);
  });

  it('parseItems: locations, View, AliasName, file:line; only hateffect ...,true adds an effect', () => {
    const yml = `Body:
  - Id: 5001
    AegisName: Hat_A
    Type: Armor
    Locations:
      Head_Top: true
      Head_Mid: false
    View: 7
    Script: |
      hateffect HAT_EF_A,true;
    UnEquipScript: |
      hateffect(HAT_EF_A,false);
  - Id: 5002
    AegisName: Hat_B
    Type: Armor
    UnEquipScript: |
      hateffect HAT_EF_B,false;
`;
    const [a, b] = parseItems([['db/x.yml', yml]]);
    expect([a.id, a.view, [...a.locs], a.hat, a.at]).toEqual([5001, 7, ['Head_Top'], ['HAT_EF_A'], 'db/x.yml:2']);
    expect([b.id, b.view, b.hat, b.at]).toEqual([5002, 0, [], 'db/x.yml:13']);
  });

  itNative('a weapon with AliasName is converted through the alias nameid (itemdb.cpp view_id)', async () => {
    needNative();
    const native = readNative(nativeRoot);
    const alias = '  - Id: 990001\n    AegisName: Alias_Of_Jur\n    Name: Alias\n    Type: Weapon\n    AliasName: Jur\n';
    const { universe: u } = await deriveLookUniverse({ ...native, itemFiles: [...native.itemFiles, ['db/import/item_db.yml', `Body:\n${alias}`]] }, client);
    expect(u.weapon.find((r: Row) => r.view === 16)?.items).toContain(990001);
  }, 120_000);

  itNative('real Native snapshot regenerates the committed file byte for byte', async () => {
    needNative();
    expect(formatJson(await buildLookUniverse(nativeRoot, client))).toBe(readFileSync(LOOK_UNIVERSE_PATH, 'utf8').replaceAll('\r\n', '\n'));
  }, 120_000);

  itNative('mutant: deleting one e_job row from Native makes the universe stale (--check would be red)', async () => {
    needNative();
    const native = readNative(nativeRoot);
    const row = /^\s*JOB_GUILLOTINE_CROSS,?.*\n/m.exec(native.enum);
    expect(row, 'JOB_GUILLOTINE_CROSS row').not.toBeNull();
    const { universe: mutated } = await deriveLookUniverse({ ...native, enum: native.enum.replace(row![0], '') }, client);
    // 4059 is implicit in e_job, so the following ids shift too: either way the committed jobs no longer match.
    expect(mutated.jobs.map((j: Job) => j.const)).not.toContain('JOB_GUILLOTINE_CROSS');
    expect(mutated.jobs.length).toBe(universe.jobs.length - 1);
    expect(JSON.stringify(mutated.jobs)).not.toBe(JSON.stringify(universe.jobs));
  }, 120_000);

  itNative('a Native weapon missing from the client extract fails loudly instead of guessing a view', async () => {
    needNative();
    const classNum = { ...client.classNum }; delete classNum[1250];
    await expect(deriveLookUniverse(readNative(nativeRoot), { ...client, classNum })).rejects.toThrow(/rerun with --client/);
  }, 120_000);
});
