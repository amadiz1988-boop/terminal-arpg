// G8L-211 G2 asset-coverage-gate (scripts/check-asset-coverage.mjs): Native look universe x per-screen library key snapshots -> have / missing,
// baseline may only shrink. Mutation cases below each break ONE key in a copy of the committed snapshots and must turn the gate red.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { KEYS_DIR, packInts, rblKeySet, rblKeys, unpackInts } from '../../scripts/lib/asset-coverage-keys.mjs';
import { PATHS, compareBaseline, computeCoverage, gachaPool, loadContext } from '../../scripts/lib/asset-coverage.mjs';
import { resolveItemIcon } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { absentProblems, checkSnapshots } from '../../scripts/check-asset-coverage.mjs';

const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
// loadContext is plain .mjs: its context is a bag of Legacy tables and snapshot sets, read by name here.
// oxlint-disable-next-line no-explicit-any
type Any = any;
type Ctx = Record<string, Any>;
const context = async (opts: Record<string, unknown> = {}) => (await loadContext(opts)) as Ctx;
const baseline = readJson(PATHS.baseline);
type Cells = Record<string, { missing: number; absent: number; fallback: number; have: number; total: number; byValue: Record<string, number> }>;
let cells: Cells;
const dirs: string[] = [];
/** A copy of the committed snapshots with `edit(name, json)` applied to one of them; returns the dir. */
function mutated(name: string, edit: (json: Any) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'asset-keys-'));
  dirs.push(dir);
  cpSync(KEYS_DIR, dir, { recursive: true });
  const json = readJson(join(dir, `${name}.json`));
  edit(json);
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(json));
  return dir;
}
const gate = async (opts: Record<string, unknown> = {}) => {
  const ctx = await loadContext(opts);
  return { ctx, ...compareBaseline(computeCoverage(ctx), baseline) };
};

beforeAll(async () => { cells = computeCoverage(await loadContext()) as Cells; }, 60_000);
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe('committed state', () => {
  it('passes against the committed baseline (no cell worse, no new missing value)', () => {
    expect(compareBaseline(cells, baseline).problems).toEqual([]);
  });

  it('snapshots are registered and fresh against the committed showcase manifest / rbl record', () => {
    expect(checkSnapshots()).toEqual([]);
  });

  it('original-absent list matches the universe and client tables it was made from', async () => {
    expect(absentProblems(await loadContext())).toEqual([]);
  });

  it('known facts hold: refs draw no weapon/shield; the Legacy-only eye (A1) lacks nothing the client has bar 6 job rows; 原廠無 is counted apart from missing', () => {
    // appearance-loader.mjs:100-102: RAP1 legacy refs have no weapon/shield shard, so the three paper-doll pages draw none.
    expect(cells['charselect_equip/weapon_view_job'].have).toBe(0);
    expect(cells['charselect_equip/shield_view'].have).toBe(0);
    // A1 (#708): every Native monster is in the tree but the 1299 the client has no sprite for (the TW monsters among them are drawn from their own files, held by test-g211-odin-rbl-closure.mjs).
    expect(cells['odin_eye/monster']).toMatchObject({ have: 1217, missing: 0, absent: 1299 });
    // A1: every map the record lists as covered is whole in the tree; the rest (world.uncovered: the client lacks their .gnd / textures) are 原廠無.
    // Derived from the record, not pinned (#718 moved g8l_hub from uncovered to covered: 1244/22 -> 1245/21).
    const world = readJson(PATHS.rblRecord).world, absentMaps = Object.keys(world.uncovered).length;
    expect(cells['odin_eye/map']).toMatchObject({ total: world.maps.length, have: world.maps.length - absentMaps, missing: 0, absent: absentMaps });
    // A3 (#713): the client view index lifted the paper-doll pages' head lookups; 2750 robe x job the original client has no file for.
    expect(cells['charselect_equip/robe_view_job']).toMatchObject({ absent: 2750 });
    expect(cells['charselect_equip/head_top'].missing).toBeLessThan(10);
    // R3: the gacha pool is drawn on every screen that draws a character (the fallback page is not one): zero missing, no 原廠無 exemption.
    for (const screen of ['charselect_equip', 'ranking', 'odin_eye']) expect(cells[screen + '/gacha_pool']).toMatchObject({ missing: 0, absent: 0 });
    expect(cells['ranking_fallback/gacha_pool']).toBeUndefined();
    for (const c of Object.values(cells)) expect(c.have + c.fallback + c.missing + c.absent).toBe(c.total);
  });

  it('CLI exits 0 and prints PASS', () => {
    const r = spawnSync(process.execPath, ['scripts/check-asset-coverage.mjs'], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/ASSET_COVERAGE PASS/);
  }, 60_000);
});

describe('mutation: one broken key in one library turns the gate red', () => {
  it('showcase: delete one weaponByView key (view 1)', async () => {
    const dir = mutated('showcase', (j) => { expect(j.weaponByView['1']).toBeTruthy(); delete j.weaponByView['1']; });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('ranking_fallback/weapon_view_job'))).toBe(true);
  }, 60_000);

  it('rap1 legacy refs: drop one head view the pages draw today', async () => {
    const dir = mutated('rap1', (j) => { const ids = unpackInts(j.legacy.head.male); j.legacy.head.male = packInts(ids.filter((id: number) => id !== 2)); });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('charselect_equip/head_top') || p.startsWith('charselect_equip/head_mid') || p.startsWith('charselect_equip/head_low'))).toBe(true);
  }, 60_000);

  it('rbl: drop the .spr of one hat file plan B has today', async () => {
    const ctx = await context();
    const hat = ctx.DBeye.getHatPath(2, 1); // view 2, male: Legacy path (cp949 as latin1)
    expect(ctx.rblHas(`${hat}.spr`)).toBe(true);
    const base = hat.slice(0, hat.lastIndexOf('/')), name = hat.slice(hat.lastIndexOf('/') + 1);
    const dir = mutated('rbl', (j) => { const dirKey = base.slice(5); j.files[dirKey] = j.files[dirKey].map((e: string) => (e.startsWith(`${name}.`) ? e.replace('s', '') : e)); });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('odin_eye/head_top'))).toBe(true);
  }, 60_000);

  it('universe: a new value that no library has is a new missing value, not a pass', async () => {
    const uni = readJson(PATHS.universe);
    uni.robe.push({ view: 999999, at: 'test', client: true, items: [1] });
    const r = await gate({ universe: uni });
    expect(r.problems.some((p: string) => p.includes('值 999999'))).toBe(true);
  }, 60_000);

  it('original-absent list cannot hide a gap: remove one entry and the cell turns red', async () => {
    const absent = readJson(PATHS.absent);
    absent.absent.robe_view_job.shift();
    const r = await gate({ absent });
    expect(r.problems.some((p: string) => p.startsWith('charselect_equip/robe_view_job'))).toBe(true);
  }, 60_000);
});

describe('R3 gacha pool: zero tolerance, the baseline cannot hide it', () => {
  it('counts the 2,767 pooled item icons separately from costume layers', () => {
    expect(cells['gacha/gacha_item_icon']).toMatchObject({ total: 2767, have: 2258, fallback: 509, missing: 0, absent: 0 });
  });
  it('losing one pooled icon or admitting a guessed private URL fails the gate', async () => {
    const ctx = await loadContext();
    const id = gachaPool().ids.find(id => resolveItemIcon(id)?.startsWith('/api/gacha/assets/'))!;
    expect(id).toBeTruthy();
    const broken = computeCoverage(ctx, itemId => itemId === id ? '/api/gacha/assets/gods/item-icons/0.png' : resolveItemIcon(itemId));
    expect(broken['gacha/gacha_item_icon']).toMatchObject({ missing: 1, absent: 0, byValue: { [id]: 1 } });
    expect(compareBaseline(broken, baseline).problems).toContainEqual(expect.stringContaining('gacha/gacha_item_icon：缺 1 格'));
  }, 60_000);
  it('a pooled item whose hat the eye tree lacks is red on odin_eye/gacha_pool (even though the baseline says 0)', async () => {
    const ctx = await context();
    const pick = gachaPool().rows.find((r) => r.roles.length === 1 && r.roles[0] === 'headTop')!;
    const hat = ctx.DBeye.getHatPath(pick.view, 1);
    const base = hat.slice(0, hat.lastIndexOf('/')), name = hat.slice(hat.lastIndexOf('/') + 1);
    const dir = mutated('rbl', (j) => { const k = base.slice(5); j.files[k] = j.files[k].map((e: string) => (e.startsWith(`${name}.`) ? e.replace('s', '') : e)); });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('odin_eye/gacha_pool') && p.includes('0 容忍') && p.includes(String(pick.id)))).toBe(true);
  }, 60_000);

  it('an item the original client has no file for gets no 原廠無 exemption in the pool', async () => {
    const absent = readJson(PATHS.absent);
    const pick = gachaPool().rows.find((r) => r.roles[0] === 'robe')!;
    absent.absent.gacha_pool = [`${pick.id}|robe|50-male`]; // even if listed, the zero-tolerance category ignores it
    const ctx = await loadContext({ absent });
    expect(computeCoverage(ctx)['charselect_equip/gacha_pool'].absent).toBe(0);
  }, 60_000);

  it('the pool excludes every item gacha-pulled-for-assets.json took out, and the 6 invisible ones have no look layer', () => {
    const pool = gachaPool();
    const pulledFile = readJson(PATHS.gachaPulled).items.map((i: { itemId: number }) => i.itemId); // 18 (#711) + 7 (#719, pool v6) = 25 today; derived, not pinned
    expect(pool.pulled).toEqual(pulledFile);
    expect(new Set(pool.pulled).size).toBe(pulledFile.length);
    for (const id of pool.pulled) expect(pool.ids).not.toContain(id);
    expect(pool.unknown).toEqual([]); // every pooled id has an equipment.json row (view / slot)
    expect(pool.noLook).toEqual([19602, 19603, 19604, 20506, 20531, 31292]);
    expect(pool.rows).toHaveLength(pool.ids.length - pool.noLook.length); // one row per pooled id that has a look layer (2767 - 6 = 2761 at poolVersion v6)
  });
});

describe('map category (A1 world.uncovered is 原廠無, but may not grow)', () => {
  it('a covered map that drops out of the tree without being listed uncovered is a missing map', async () => {
    const dir = mutated('rbl', (j) => { j.maps.covered = j.maps.covered.filter((m: string) => m !== 'prontera'); });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('odin_eye/map'))).toBe(true);
  }, 60_000);

  it('moving a covered map to uncovered grows the 原廠無 list: red', async () => {
    const dir = mutated('rbl', (j) => { j.maps.covered = j.maps.covered.filter((m: string) => m !== 'prontera'); j.maps.uncovered.push('prontera'); });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('odin_eye/map') && p.includes('原廠無清單不准變長'))).toBe(true);
  }, 60_000);

  it('the eye reads the page-installed tables: dropping an accname row makes a hat missing on odin_eye', async () => {
    const dir = mutated('rbl', (j) => { const id = Object.keys(j.tables.hat)[0]; delete j.tables.hat[id]; });
    const r = await gate({ keysDir: dir });
    expect(r.problems.some((p: string) => p.startsWith('odin_eye/'))).toBe(true);
  }, 60_000);
});

describe('baseline only shrinks', () => {
  const cell = (missing: number, byValue: Record<string, number>) => ({ total: 9, have: 9 - missing, fallback: 0, missing, absent: 0, byValue });
  const base = (c: ReturnType<typeof cell>) => ({ cells: { 'ranking/robe_view_job': c } });

  it('more missing than the baseline is red; fewer is only a hint to lower the baseline', () => {
    expect(compareBaseline({ 'ranking/robe_view_job': cell(3, { 5: 3 }) }, base(cell(2, { 5: 2 }))).problems).toHaveLength(2);
    const fewer = compareBaseline({ 'ranking/robe_view_job': cell(1, { 5: 1 }) }, base(cell(2, { 5: 2 })));
    expect(fewer.problems).toEqual([]);
    expect(fewer.improved).toHaveLength(1);
  });

  it('same total but a different value missing is red (one fixed, one new)', () => {
    const r = compareBaseline({ 'ranking/robe_view_job': cell(2, { 5: 1, 7: 1 }) }, base(cell(2, { 5: 2 })));
    expect(r.problems).toEqual([expect.stringContaining('值 7')]);
  });

  it('a screen x category the baseline does not know, or no longer computes, is red', () => {
    expect(compareBaseline({ 'ranking/new_cat': cell(1, { 1: 1 }) }, { cells: {} }).problems).toHaveLength(1);
    expect(compareBaseline({}, base(cell(0, {}))).problems).toHaveLength(1);
    expect(compareBaseline({ 'ranking/new_cat': cell(0, {}) }, { cells: {} }).problems).toEqual([]);
  });

  it('--write-baseline refuses when a cell is worse than the baseline, and lowers it when the library improved (CLI)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'asset-baseline-')); dirs.push(dir);
    const file = join(dir, 'baseline.json'), run = () => spawnSync(process.execPath, ['scripts/check-asset-coverage.mjs', '--baseline', file, '--write-baseline'], { encoding: 'utf8' });
    const worse = structuredClone(baseline); worse.cells['charselect_equip/weapon_view_job'].missing -= 1; // the library now looks worse than this baseline
    writeFileSync(file, JSON.stringify(worse));
    const refused = run();
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/基準只准減/);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(worse); // untouched
    const better = structuredClone(baseline); better.cells['charselect_equip/weapon_view_job'].missing += 1; // the library improved
    writeFileSync(file, JSON.stringify(better));
    expect(run().status).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).cells).toEqual(baseline.cells);
  }, 60_000);
});

describe('registration and freshness', () => {
  it('a snapshot file no scene registered, or a registered one missing, is red', () => {
    const extra = mutated('rbl', () => {});
    writeFileSync(join(extra, 'newlib.json'), '{}');
    expect(checkSnapshots({ keysDir: extra }).join('\n')).toMatch(/newlib\.json 沒有登記/);
    const gone = mutated('rbl', () => {});
    rmSync(join(gone, 'rap1.json'));
    expect(checkSnapshots({ keysDir: gone }).join('\n')).toMatch(/缺鍵快照 rap1\.json/);
  });

  it('a showcase snapshot that no longer matches the committed manifest is red (generator forgot to rewrite it)', () => {
    const dir = mutated('showcase', (j) => { delete j.weaponByView['1']; });
    expect(checkSnapshots({ keysDir: dir }).join('\n')).toMatch(/showcase 鍵快照與 .*manifest\.json 不一致/);
  });

  it('an rbl snapshot that no longer matches the committed record is red', () => {
    const dir = mutated('rbl', (j) => { j.files = {}; });
    expect(checkSnapshots({ keysDir: dir }).join('\n')).toMatch(/rbl 鍵快照與 .*不一致/);
  });

  it('an original-absent list made from another universe or client table is red', async () => {
    const ctx = await context();
    expect(absentProblems({ ...ctx, absent: { ...ctx.absent, universeSources: { native: 'x' } } })).toHaveLength(1);
    expect(absentProblems({ ...ctx, absent: { ...ctx.absent, clientSources: {} } })).toHaveLength(1);
    expect(absentProblems({ ...ctx, absent: null })).toHaveLength(1);
  }, 60_000);
});

describe('snapshot helpers', () => {
  it('packInts / unpackInts round-trip, sorted and de-duplicated', () => {
    expect(packInts([5, 1, 2, 3, 3, 9, 10, 11, 12])).toBe('1-3,5,9-12');
    expect(unpackInts('1-3,5,9-12')).toEqual([1, 2, 3, 5, 9, 10, 11, 12]);
    expect(unpackInts('')).toEqual([]);
    expect(packInts([])).toBe('');
  });

  it('rblKeys keeps paper-doll / monster / palette paths only and rblKeySet gives the original paths back', () => {
    const robe = 'data/sprite/\xb7\xce\xba\xea/x/y.act', body = 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/a.spr', pal = 'data/palette/\xb8\xf6/p.pal';
    const index = { treeSha256: 't', scope: { jobs: [0, 1], sexes: [0, 1], hairs: [1], mobs: [1002], maps: ['a_map'], mobsAbsent: [7] }, files: { [robe]: 'a', [body]: 'b', [pal]: 'c', 'data/wav/z.wav': 'd', 'data/texture/t.bmp': 'e' } };
    const snap = rblKeys(index, { world: { uncovered: { b_map: 'x' } }, paperdoll: { tables: { hat: { 1: 'h' } } } });
    expect([...rblKeySet(snap)].sort((a, b) => a.localeCompare(b))).toEqual([robe, body, pal].sort((a, b) => a.localeCompare(b)));
    expect(snap.scope).toEqual({ jobs: '0,1', sexes: [0, 1], hairs: '1', mobs: '1002', mobsAbsent: '7' });
    expect(snap.maps).toEqual({ covered: ['a_map'], uncovered: ['b_map'] });
    expect(snap.tables).toEqual({ hat: { 1: 'h' }, robe: {}, classNum: {} });
    expect(() => rblKeys({ ...index, files: { 'data/palette/x.bmp': 'f' } })).toThrow(/副檔名/);
  });
});
