// G8L-211 gacha pool gate: every pool item must be wearable (check W) and resolve a paper-doll asset (check A, RAP1 store resolver level).
// W / invisible / exception-table tests read the REAL Native snapshot. W has no allow-all: only the sourced W_EXCEPTIONS table is excused and it
// must equal the actual failure set (an extra or a missing entry is red). Invisible costumes (19602/19603/19604/20506/20531/31292) are W only.
// Native source: GHOST_ISLAND_NATIVE_ROOT (or G108_NATIVE_ROOT) = a checkout/snapshot that holds conf/gacha_*.json and db/.
// Check A (RAP1 store resolver level) is tested here against a small fixture store built by the repo's own writer (tests/ops/fixtures/gacha-wear-rap1-store.mjs),
// including missing-entry negatives. The full-pool A check against the DEPLOYED store is the pre-deploy step `npm run audit:gacha-predeploy`.
// Browser pixel check is the manual tool scripts/audit-gacha-paperdoll-render.mjs (pre-deploy), not this test.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as wear from '../../scripts/audit-gacha-wearable.mjs';
import { FIXTURE_JOBS, HEAD_VIEWS, ROBE_VIEW, buildFixtureStore } from './fixtures/gacha-wear-rap1-store.mjs';

type Reason = { category: string; detail: string };
type Row = {
  id: number; name: string; machines: string[]; invisible: boolean; wearOk: boolean; wearReasons: Reason[];
  formalAsset: { ok: boolean; problems: string[] } | null;
};
const api = wear as unknown as {
  INVISIBLE_IDS: readonly number[];
  loadItemDb(root: string): Map<number, Record<string, unknown>>;
  auditWear(item: unknown, memberships: { machine: string; tier: string }[]): { exists: boolean; reasons: Reason[]; doram: string[] };
  auditPool(options: { nativeRoot: string; webRoot: string; rap1?: unknown }): Promise<{ poolVersion: string; rows: Row[] }>;
  loadRap1Store(dir: string): Promise<unknown>;
  checkWearExceptions(rows: Row[]): { clean: boolean; unexpected: { id: number }[]; stale: { id: number }[] };
};

const temps: string[] = [];
afterAll(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
function fakeNative(equip: string, imported = ''): string {
  const root = mkdtempSync(join(tmpdir(), 'gacha-wear-'));
  temps.push(root);
  mkdirSync(join(root, 'db/re'), { recursive: true }); mkdirSync(join(root, 'db/import'), { recursive: true });
  writeFileSync(join(root, 'db/re/item_db_equip.yml'), `Header:\n  Type: ITEM_DB\n  Version: 3\nBody:\n${equip}`);
  writeFileSync(join(root, 'db/import/item_db.yml'), `Header:\n  Type: ITEM_DB\n  Version: 3\nBody:\n${imported}`);
  return root;
}
const costume = (id: number, extra = '', loc = 'Costume_Head_Top') =>
  `  - Id: ${id}\n    AegisName: C_${id}\n    Name: Costume ${id}\n    Type: Armor\n    Locations:\n      ${loc}: true\n    View: ${id}\n${extra}`;

describe('audit-gacha-wearable: item_db semantics (synthetic db)', () => {
  it('mirrors rAthena: a Jobs node replaces the mask, Locations merge per key, import overrides the base file', () => {
    const root = fakeNative(
      costume(1, '    EquipLevelMin: 100\n    Jobs:\n      Knight: true\n') + costume(2, '    Gender: Female\n'),
      '  - Id: 1\n    EquipLevelMin: 1\n    Jobs:\n      All: true\n      Novice: false\n  - Id: 2\n    Locations:\n      Costume_Head_Mid: true\n');
    const db = api.loadItemDb(root);
    expect((db.get(1) as { elvMin: number }).elvMin).toBe(1);
    expect(api.auditWear(db.get(1), [{ machine: 'head_top_a', tier: 'E' }]).reasons.map((r) => r.category)).toEqual(['職業限制']);
    const two = api.auditWear(db.get(2), [{ machine: 'head_top_a', tier: 'E' }]);
    expect(two.reasons.map((r) => r.category).sort()).toEqual(['不能穿-部位', '性別限制']);
  });
  it('reports each restriction class and a missing id', () => {
    const root = fakeNative(
      costume(10, '    EquipLevelMin: 70\n') + costume(11, '    EquipLevelMax: 99\n') + costume(12, '', 'Costume_Head_Low') +
      costume(13, '    Jobs:\n      Swordman: true\n'));
    const db = api.loadItemDb(root);
    const cats = (id: number, machine = 'head_top_a') => api.auditWear(db.get(id), [{ machine, tier: 'E' }]).reasons.map((r) => r.category);
    expect(cats(10)).toEqual(['等級限制']);
    expect(cats(11)).toEqual(['等級限制']);
    expect(cats(12)).toEqual(['不能穿-部位']);
    expect(cats(12, 'head_low')).toEqual([]);
    expect(cats(13)).toEqual(['職業限制']);
    expect(api.auditWear(undefined, [{ machine: 'head_top_a', tier: 'E' }]).reasons[0].category).toBe('不能穿-不存在');
  });
});

describe('audit-gacha-wearable: type and RAP1 store asset resolution (synthetic store)', () => {
  // Real resolveAppearance (the adapter the page calls) over a tiny in-memory store; the look API only maps ids 1:1.
  const lookApi = { lookAsset: (_kind: string, value: number) => ({ found: true, valid: true, spriteId: value }) };
  const entry = { female: { obj: 'obj/f.rap', enc: 1, dec: 1, groups: 'SWDA' }, male: { obj: 'obj/m.rap', enc: 1, dec: 1, groups: 'SWDA' } };
  const robe = { obj: 'obj/r.rap', enc: 1, dec: 1, groups: 'SWDA', spr: 'shared', topLayer: 0, pass: {} };
  const makeStore = (over: { head?: Record<string, unknown>; robes?: Record<string, Record<string, unknown>> } = {}) => {
    const shards = new Map<string, unknown>([
      ['hd', { kind: 'head', entries: over.head ?? { 7: entry } }],
      ['js-novice-male', { kind: 'jobsex', robe: over.robes?.['novice-male'] ?? { 9: robe } }],
      ['js-novice-female', { kind: 'jobsex', robe: over.robes?.['novice-female'] ?? { 9: robe } }],
    ]);
    const root = {
      schema: 'ro-appearance-root-v1', jobMap: { 0: 'novice' }, hairMap: { 2: 5 },
      shards: { head: [['hd', 1, 100]], jobsex: { 'novice-male': 'js-novice-male', 'novice-female': 'js-novice-female' } },
    };
    return { root, shards };
  };
  const mod = wear as unknown as {
    resolveRap1Asset: (item: unknown, rap1: unknown, webRoot: string, deps: unknown) => Promise<{ ok: boolean; problems: string[] }>;
  };
  // PLAYER universe in the repo has 26 jobs; the synthetic store only has novice, so the robe tests use a one-job web root.
  const oneJobWeb = (() => {
    const dir = mkdtempSync(join(tmpdir(), 'gacha-wear-web-')); temps.push(dir);
    mkdirSync(join(dir, 'scripts/data'), { recursive: true });
    writeFileSync(join(dir, 'scripts/data/ro-player-job-universe.json'), JSON.stringify({ jobs: [{ id: 0, sexes: ['male', 'female'] }] }));
    return dir;
  })();
  const resolve = async (item: unknown, store: unknown, web = oneJobWeb) => {
    const { resolveAppearance } = await import('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs');
    return mod.resolveRap1Asset(item, store, web, { resolveAppearance, lookApi });
  };
  const head = (view: number) => ({ id: 1, view, locations: new Set(['Costume_Head_Top']) });

  it('only Armor can be worn', () => {
    const root = fakeNative('  - Id: 5\n    AegisName: E_5\n    Name: Etc 5\n    Type: Etc\n    Locations:\n      Costume_Head_Top: true\n');
    expect(api.auditWear(api.loadItemDb(root).get(5), [{ machine: 'head_top_a', tier: 'E' }]).reasons.map((r) => r.category)).toEqual(['不能穿-類型']);
  });
  it('View=0 and a missing store fail; a head entry with both sexes resolves; one sex or no stand group does not', async () => {
    expect((await resolve(head(0), makeStore())).problems[0]).toContain('View=0');
    expect((await resolve(head(7), null)).problems[0]).toContain('沒有 RAP1 store');
    expect((await resolve(head(7), makeStore())).ok).toBe(true);
    expect((await resolve(head(8), makeStore())).ok).toBe(false);
    expect((await resolve(head(7), makeStore({ head: { 7: { male: entry.male } } }))).ok).toBe(false);
    expect((await resolve(head(7), makeStore({ head: { 7: { male: entry.male, female: { ...entry.female, groups: 'WDA' } } } }))).ok).toBe(false);
  });
  it('garment resolves through the job robe entries (not hard-coded null) and fails when one identity lacks it', async () => {
    const garment = { id: 2, view: 9, locations: new Set(['Costume_Garment']) };
    expect((await resolve(garment, makeStore())).ok).toBe(true);
    const missing = await resolve(garment, makeStore({ robes: { 'novice-female': {} } }));
    expect(missing.ok).toBe(false);
    expect(missing.problems[0]).toContain('robe 9');
    expect((await resolve({ id: 3, view: 10, locations: new Set(['Costume_Garment']) }, makeStore())).ok).toBe(false);
  });
});

describe('audit-gacha-wearable: W exception table must equal the real failure set', () => {
  const fail = (id: number, category = '職業限制') => ({ id, wearOk: false, wearReasons: [{ category, detail: 'x' }] });
  const pass = (id: number) => ({ id, wearOk: true, wearReasons: [] });
  const check = wear as unknown as {
    W_EXCEPTIONS: readonly { id: number; categories: readonly string[]; source: string; reason: string }[];
    checkWearExceptions: (rows: unknown[], table?: unknown[]) => { clean: boolean; unexpected: { id: number }[]; stale: { id: number }[] };
  };
  const table = check.W_EXCEPTIONS.map((e) => ({ ...e }));
  const rows = [...table.map((e) => fail(e.id)), pass(1), pass(2)];
  it('the declared table is the six Novice-restricted items, every row carries its source', () => {
    expect(table.map((e) => e.id)).toEqual([20525, 20577, 20579, 21300, 31737, 400055]);
    for (const e of table) { expect(e.source).toMatch(/^DECISIONS:1388/); expect(e.reason.length).toBeGreaterThan(0); }
  });
  it('is clean when the table equals the failure set', () => {
    expect(check.checkWearExceptions(rows, table)).toMatchObject({ clean: true, unexpected: [], stale: [] });
  });
  it('is red when the table has one item too many (stale exception)', () => {
    const result = check.checkWearExceptions(rows, [...table, { ...table[0], id: 1 }]);
    expect(result.clean).toBe(false);
    expect(result.stale.map((s) => s.id)).toEqual([1]);
  });
  it('is red when the table has one item too few (a real failure is not excused)', () => {
    const result = check.checkWearExceptions(rows, table.slice(1));
    expect(result.clean).toBe(false);
    expect(result.unexpected.map((s) => s.id)).toEqual([table[0].id]);
  });
  it('is red when an excused item now fails for another reason', () => {
    const result = check.checkWearExceptions([fail(table[0].id, '性別限制'), ...rows.slice(1)], table);
    expect(result.clean).toBe(false);
    expect(result.unexpected.map((s) => s.id)).toEqual([table[0].id]);
  });
});

describe('audit-gacha-wearable: invisible costumes', () => {
  it('requires W but never an asset for the six invisible ids, and still requires one for a normal id', async () => {
    const root = fakeNative(costume(19602) + costume(19600));
    mkdirSync(join(root, 'conf'), { recursive: true });
    const machines = Object.fromEntries(['head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].map((m) => [m, { tiers: {}, D: [], E: m === 'head_top_a' ? [19602, 19600] : [] }]));
    writeFileSync(join(root, 'conf/gacha_costume_pools.json'), JSON.stringify({ poolVersion: 'synthetic', machines }));
    writeFileSync(join(root, 'conf/gacha_shared_rewards.json'), JSON.stringify({ poolVersion: 'synthetic', rewards: [] }));
    const emptyStore = { root: { jobMap: {}, hairMap: {}, shards: { head: [], jobsex: {} } }, shards: new Map() };
    const rows = (await api.auditPool({ nativeRoot: root, webRoot: join(import.meta.dirname, '../..'), rap1: emptyStore })).rows;
    const invisible = rows.find((r) => r.id === 19602)!, normal = rows.find((r) => r.id === 19600)!;
    expect(invisible.invisible).toBe(true);
    expect(invisible.formalAsset).toBeNull();
    expect(invisible.wearOk).toBe(true);
    expect(normal.invisible).toBe(false);
    expect(normal.formalAsset?.ok).toBe(false);
  }, 60_000);
});

describe('gacha pool gate (real Native snapshot, no allow-all)', () => {
  const nativeRoot = process.env.GHOST_ISLAND_NATIVE_ROOT ?? process.env.G108_NATIVE_ROOT ?? '';
  const webRoot = join(import.meta.dirname, '../..');
  let wearAudit: { poolVersion: string; rows: Row[] } | undefined;
  const itNative = it.skipIf(!nativeRoot && !process.env.CI); // CI without Native stays red (needNative)
  if (!nativeRoot) console.warn('SKIP 缺素材：Native 原始碼（設 G108_NATIVE_ROOT 指到 ghost-island-rathena）');
  const needNative = () => expect(nativeRoot, 'set GHOST_ISLAND_NATIVE_ROOT to a Native checkout/snapshot that has conf/gacha_*.json and db/').not.toBe('');
  const loadWear = async () => { needNative(); wearAudit ??= await api.auditPool({ nativeRoot, webRoot }); return wearAudit; };
  const describeFailures = (rows: Row[], pick: (row: Row) => string) =>
    `${rows.length} item(s)${rows.length > 80 ? ' (first 80 listed)' : ''}:\n${rows.slice(0, 80).map((r) => `${r.id} ${r.name} [${r.machines.join('+')}] ${pick(r)}`).join('\n')}`;

  itNative('invisible costumes that are in the pool are checked for W only (no asset requirement)', async () => {
    for (const row of (await loadWear()).rows.filter((r) => api.INVISIBLE_IDS.includes(r.id))) {
      expect(row.invisible).toBe(true);
      expect(row.formalAsset).toBeNull();
    }
  }, 120_000);

  itNative('every pool item (invisible included) can be worn by every job, both genders, level 1 (check W); only the sourced exceptions fail, and they all do', async () => {
    const rows = (await loadWear()).rows;
    const result = api.checkWearExceptions(rows);
    const detail = describeFailures(rows.filter((r) => !r.wearOk), (r) => r.wearReasons.map((x) => `${x.category}:${x.detail}`).join('; '));
    expect(result.unexpected, `unexpected W failures (not in the exception table)\n${detail}`).toEqual([]);
    expect(result.stale, 'stale W exceptions (listed but not failing / not in pool)').toEqual([]);
  }, 120_000);
});

describe('audit-gacha-wearable: check A on a repo fixture RAP1 store (no env var, no skip)', () => {
  const tool = join(import.meta.dirname, '../../scripts/audit-gacha-wearable.mjs');
  const exceptionIds = wear.W_EXCEPTIONS.map((e: { id: number }) => e.id);
  const VIEWS = { top: HEAD_VIEWS.headTop, mid: HEAD_VIEWS.headMid, low: HEAD_VIEWS.headBottom };
  // Pool: one visible item per slot (ids 7001..7004), one invisible (19602), one with a view the store never had (7005),
  // plus the six sourced W exceptions (Swordman-only head tops on a store view) so the CLI gate sees the real exception table.
  const poolIds = { top: 7001, mid: 7002, low: 7003, robe: 7004, unknown: 7005 };
  const makeNative = () => {
    const equip = [
      costume(poolIds.top, '').replace(`View: ${poolIds.top}`, `View: ${VIEWS.top}`),
      costume(poolIds.mid, '', 'Costume_Head_Mid').replace(`View: ${poolIds.mid}`, `View: ${VIEWS.mid}`),
      costume(poolIds.low, '', 'Costume_Head_Low').replace(`View: ${poolIds.low}`, `View: ${VIEWS.low}`),
      costume(poolIds.robe, '', 'Costume_Garment').replace(`View: ${poolIds.robe}`, `View: ${ROBE_VIEW}`),
      costume(poolIds.unknown, '').replace(`View: ${poolIds.unknown}`, 'View: 555'),
      costume(19602),
      ...exceptionIds.map((id: number) => costume(id, '    Jobs:\n      Swordman: true\n').replace(`View: ${id}`, `View: ${VIEWS.top}`)),
    ].join('');
    const root = fakeNative(equip);
    mkdirSync(join(root, 'conf'), { recursive: true });
    const byMachine: Record<string, number[]> = { head_top_a: [poolIds.top, poolIds.unknown, 19602, ...exceptionIds], head_mid: [poolIds.mid], head_low: [poolIds.low], garment: [poolIds.robe] };
    const machines = Object.fromEntries(['head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].map((m) => [m, { tiers: {}, D: [], E: byMachine[m] ?? [] }]));
    writeFileSync(join(root, 'conf/gacha_costume_pools.json'), JSON.stringify({ poolVersion: 'fixture', machines }));
    writeFileSync(join(root, 'conf/gacha_shared_rewards.json'), JSON.stringify({ poolVersion: 'fixture', rewards: [] }));
    return root;
  };
  // Web root whose job universe is exactly the fixture store's identities (novice, knight; both sexes).
  const webRoot = (() => {
    const dir = mkdtempSync(join(tmpdir(), 'gacha-wear-fx-web-')); temps.push(dir);
    mkdirSync(join(dir, 'scripts/data'), { recursive: true });
    writeFileSync(join(dir, 'scripts/data/ro-player-job-universe.json'), JSON.stringify({ jobs: FIXTURE_JOBS.map((j) => ({ id: j.id, sexes: ['male', 'female'] })) }));
    return dir;
  })();
  const lookApi = { lookAsset: (_kind: string, value: number) => ({ found: true, valid: true, spriteId: value }) };
  const store = (options = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'gacha-wear-fx-store-')); temps.push(dir);
    buildFixtureStore(dir, options);
    return dir;
  };
  const audit = async (storeDir: string) => {
    const { resolveAppearance } = await import('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs');
    const result = await api.auditPool({ nativeRoot: makeNative(), webRoot, rap1: await api.loadRap1Store(storeDir), deps: { resolveAppearance, lookApi } } as never);
    const failed = new Map(result.rows.filter((r) => !r.invisible && !r.formalAsset?.ok).map((r) => [r.id, r.formalAsset?.problems?.[0] ?? '']));
    return { result, failed };
  };
  const summarize = wear.summarize as (r: unknown) => { assetPass: number; assetFail: number; wExceptionsClean: boolean };

  it('a complete fixture store: every visible item resolves (head both sexes, robe for every job identity); only the unknown view fails', async () => {
    const { result, failed } = await audit(store());
    expect([...failed.keys()]).toEqual([poolIds.unknown]);
    expect(failed.get(poolIds.unknown)).toContain('555');
    expect(result.rows.find((r) => r.id === 19602)?.formalAsset).toBeNull();
    expect(summarize(result)).toMatchObject({ assetFail: 1, assetPass: result.rows.length - 2, wExceptionsClean: true });
  }, 120_000);
  it('fixture store missing a head entry (one sex) turns that item red and only that item', async () => {
    const { failed } = await audit(store({ omitHead: [[VIEWS.mid, 'female']] }));
    expect([...failed.keys()].sort((a, b) => a - b)).toEqual([poolIds.mid, poolIds.unknown]);
    expect(failed.get(poolIds.mid)).toContain('headMid');
  }, 120_000);
  it('fixture store missing a robe for one job identity turns the garment red (a cape needs every identity)', async () => {
    const { failed } = await audit(store({ omitRobe: [['knight', 'female']] }));
    expect([...failed.keys()].sort((a, b) => a - b)).toEqual([poolIds.robe, poolIds.unknown]);
    expect(failed.get(poolIds.robe)).toContain(`robe ${ROBE_VIEW}`);
  }, 120_000);
  it('fixture store missing a head view that the exception items share turns every one of them red', async () => {
    const { failed } = await audit(store({ omitHead: [[VIEWS.top, 'male']] }));
    for (const id of [poolIds.top, ...exceptionIds]) expect(failed.has(id), `item ${id}`).toBe(true);
  }, 120_000);

  it('CLI gate: exit 0 when only A-clean items remain, exit 1 when the store lacks an entry, exit 2 without --store in pre-deploy mode', () => {
    // The unknown-view item is a deliberate A failure, so the CLI runs on a pool without it.
    const run = (storeDir: string | null, extra: string[] = []) => spawnSync(process.execPath, [tool, '--native', makeNativeWithoutUnknown(), '--web', webRoot, ...(storeDir ? ['--store', storeDir] : []), ...extra], { encoding: 'utf8', timeout: 110_000 });
    const clean = run(store());
    expect(clean.status, clean.stderr).toBe(0);
    expect(JSON.parse(clean.stdout)).toMatchObject({ assetChecked: true, assetFail: 0, wExceptionsClean: true });
    const broken = run(store({ omitRobe: [['novice', 'male']] }));
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain('GACHA_AUDIT_FAIL');
    expect(broken.stderr).toContain('A: 1 visible');
    const noStore = run(null, ['--require-store']);
    expect(noStore.status).toBe(2);
  }, 120_000);
  function makeNativeWithoutUnknown() {
    const root = makeNative();
    const file = join(root, 'conf/gacha_costume_pools.json');
    const pools = JSON.parse(readFileSync(file, 'utf8'));
    pools.machines.head_top_a.E = pools.machines.head_top_a.E.filter((id: number) => id !== poolIds.unknown);
    writeFileSync(file, JSON.stringify(pools));
    return root;
  }
});
