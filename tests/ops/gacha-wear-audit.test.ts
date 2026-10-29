// G8L-211 gacha pool gate: every pool item must be wearable (check W) and resolve a paper-doll asset (check A, resolver level).
// The pool tests read the REAL Native snapshot and are deliberately not allow-listed: an item that fails stays red and is listed in
// the failure message. Invisible costumes (19602/19603/19604/20506/20531/31292) are checked for W only.
// Native source: GHOST_ISLAND_NATIVE_ROOT (or G108_NATIVE_ROOT) = a checkout/snapshot that holds conf/gacha_*.json and db/.
// Browser pixel check is the manual tool scripts/audit-gacha-paperdoll-render.mjs (pre-deploy), not this test.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as wear from '../../scripts/audit-gacha-wearable.mjs';

type Reason = { category: string; detail: string };
type Row = {
  id: number; name: string; machines: string[]; invisible: boolean; wearOk: boolean; wearReasons: Reason[];
  formalAsset: { ok: boolean; problems: string[] } | null;
};
const api = wear as unknown as {
  INVISIBLE_IDS: readonly number[];
  loadItemDb(root: string): Map<number, Record<string, unknown>>;
  auditWear(item: unknown, memberships: { machine: string; tier: string }[]): { exists: boolean; reasons: Reason[]; doram: string[] };
  auditPool(options: { nativeRoot: string; webRoot: string }): { poolVersion: string; rows: Row[] };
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

describe('audit-gacha-wearable: type and formal asset resolution', () => {
  const formal = wear as unknown as {
    resolveFormalAsset: (item: unknown, manifest: unknown, assetRoot: string | null, lookApi: unknown) => { ok: boolean; problems: string[] };
  };
  const resolve = (item: unknown, manifest: unknown, assetRoot: string | null, lookApi: unknown) => formal.resolveFormalAsset(item, manifest, assetRoot, lookApi);
  const lookApi = { lookAsset: (_kind: string, value: number) => ({ spriteId: value, itemId: 900 + value }) };
  const entry = { male: { stand: { src: '/ro/client/showcase/equipment/a.png?v=1' } }, female: { stand: { src: '/ro/client/showcase/equipment/b.png?v=1' } } };
  const manifest = { equipment: { headTop: { 907: entry }, headgearByView: {} } };
  it('only Armor can be worn', () => {
    const root = fakeNative('  - Id: 5\n    AegisName: E_5\n    Name: Etc 5\n    Type: Etc\n    Locations:\n      Costume_Head_Top: true\n');
    expect(api.auditWear(api.loadItemDb(root).get(5), [{ machine: 'head_top_a', tier: 'E' }]).reasons.map((r) => r.category)).toEqual(['不能穿-類型']);
  });
  it('View=0 has no appearance, a manifest entry for both sexes resolves, one sex is not enough', () => {
    const item = (view: number) => ({ id: 7, view, locations: new Set(['Costume_Head_Top']) });
    expect(resolve(item(0), manifest, null, lookApi).problems[0]).toContain('View=0');
    expect(resolve(item(7), manifest, null, lookApi).ok).toBe(true);
    expect(resolve(item(8), manifest, null, lookApi).ok).toBe(false);
    expect(resolve(item(7), { equipment: { headTop: { 907: { male: entry.male } }, headgearByView: {} } }, null, lookApi).ok).toBe(false);
  });
  it('garment never resolves through the formal path (resolver hard-codes the layer to null)', () => {
    expect(resolve({ id: 9, view: 9, locations: new Set(['Costume_Garment']) }, manifest, null, lookApi).ok).toBe(false);
  });
});

describe('audit-gacha-wearable: invisible costumes', () => {
  it('requires W but never an asset for the six invisible ids, and still requires one for a normal id', () => {
    const root = fakeNative(costume(19602) + costume(19600));
    mkdirSync(join(root, 'conf'), { recursive: true });
    const machines = Object.fromEntries(['head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].map((m) => [m, { tiers: {}, D: [], E: m === 'head_top_a' ? [19602, 19600] : [] }]));
    writeFileSync(join(root, 'conf/gacha_costume_pools.json'), JSON.stringify({ poolVersion: 'synthetic', machines }));
    writeFileSync(join(root, 'conf/gacha_shared_rewards.json'), JSON.stringify({ poolVersion: 'synthetic', rewards: [] }));
    const rows = api.auditPool({ nativeRoot: root, webRoot: join(import.meta.dirname, '../..') }).rows;
    const invisible = rows.find((r) => r.id === 19602)!, normal = rows.find((r) => r.id === 19600)!;
    expect(invisible.invisible).toBe(true);
    expect(invisible.formalAsset).toBeNull();
    expect(invisible.wearOk).toBe(true);
    expect(normal.invisible).toBe(false);
    expect(normal.formalAsset?.ok).toBe(false);
  }, 60_000);
});

describe('gacha pool gate (real Native snapshot, no allow-list)', () => {
  const nativeRoot = process.env.GHOST_ISLAND_NATIVE_ROOT ?? process.env.G108_NATIVE_ROOT ?? '';
  const webRoot = join(import.meta.dirname, '../..');
  let audit: { poolVersion: string; rows: Row[] };
  const load = () => {
    expect(nativeRoot, 'set GHOST_ISLAND_NATIVE_ROOT to a Native checkout/snapshot that has conf/gacha_*.json and db/').not.toBe('');
    audit ??= api.auditPool({ nativeRoot, webRoot });
    return audit;
  };
  const describeFailures = (rows: Row[], pick: (row: Row) => string) =>
    `${rows.length} item(s)${rows.length > 80 ? ' (first 80 listed)' : ''}:\n${rows.slice(0, 80).map((r) => `${r.id} ${r.name} [${r.machines.join('+')}] ${pick(r)}`).join('\n')}`;

  it('invisible costumes that are in the pool are checked for W only (no asset requirement)', () => {
    for (const row of load().rows.filter((r) => api.INVISIBLE_IDS.includes(r.id))) {
      expect(row.invisible).toBe(true);
      expect(row.formalAsset).toBeNull();
    }
  }, 120_000);

  it('every pool item (invisible included) can be worn by every job, both genders, level 1 (check W)', () => {
    const failed = load().rows.filter((r) => !r.wearOk);
    expect(failed.length, describeFailures(failed, (r) => r.wearReasons.map((x) => `${x.category}:${x.detail}`).join('; '))).toBe(0);
  }, 120_000);

  it('every visible pool item resolves a paper-doll asset for both genders through the formal look path (check A, asset level)', () => {
    const failed = load().rows.filter((r) => !r.invisible && !r.formalAsset?.ok);
    expect(failed.length, describeFailures(failed, (r) => r.formalAsset?.problems?.[0] ?? 'unresolved')).toBe(0);
  }, 120_000);
});
