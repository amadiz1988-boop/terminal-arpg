// G8L-211: a numeric itemId must resolve to the entry whose itemId it is. viewId (sprite number) shares
// numbers with other entries' itemIds (2107 is the 鏡盾 itemId and the viewId of costume 420058).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { resolveItemAsset } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { auctionItemPresentation } from '../../ops/ro-stack/auction-read-model.mjs';
import { MERCHANT_CATEGORIES, projectMerchantCategory } from '../../ops/ro-stack/merchant-category-projection.mjs';
import { categoryFixture } from '../../scripts/fixtures/merchant-category.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';

const root = process.cwd();
type Entry = { itemId: number; canonicalZhHant?: string; zhHantName?: string; enName?: string };
const catalog = (file: string) => JSON.parse(fs.readFileSync(path.join(root, 'docs/ro-asset-index', file), 'utf8')).entries as Entry[];
const items = catalog('items.json');
const equipment = catalog('equipment.json');
const itemIds = [...new Set([...items, ...equipment].map((entry) => entry.itemId))];
const collisionIds = [
  [2107, '鏡盾'], [1222, '大馬士革短劍'], [1750, '箭矢'],
] as const;

type Row = { itemId: number; name?: string | null };
const project = projectMerchantCategory as unknown as (snapshot: unknown, options: unknown) => { shops: { buy: Row[] }[] };

it('all 632 hash-named card illustrations are WebP files named by their own bytes, the same in both indexes', () => {
  type Art = { webPath?: string; webSha256?: string; assetRole?: string };
  const art = (list: object[], pick: (row: { cardArt?: Art }) => Art | undefined) => new Map(list.map((row) => [(row as Entry).itemId, pick(row as { cardArt?: Art })] as const)
    .filter(([, value]) => value?.webPath?.startsWith('/ro/client/items/card-art/')));
  const shown = art(items, (row) => row.cardArt);
  expect(shown.size).toBe(632);
  for (const [id, value] of shown) {
    expect(value!.webPath).toBe(`/ro/client/items/card-art/${id}.${value!.webSha256!.slice(0, 16)}.webp`);
    expect(resolveItemAsset(id).cardArt?.webPath).toBe(value!.webPath);
  }
  const provenance = JSON.parse(fs.readFileSync(path.join(root, 'docs/ro-asset-index/item-art-provenance.json'), 'utf8').replace(/^\uFEFF/, '')).items as object[];
  expect(art(provenance, (row) => row.cardArt)).toEqual(shown);
});

describe('numeric itemId lookups never hit another entry\'s viewId', () => {
  it('resolves every indexed itemId back to itself (server resolver, full catalog)', () => {
    expect(itemIds.length).toBeGreaterThan(3000);
    const wrong = itemIds.filter((id) => resolveItemAsset(id).itemId !== id);
    expect(wrong).toEqual([]);
    expect(itemIds.filter((id) => resolveItemAsset(String(id)).itemId !== id)).toEqual([]);
    expect(itemIds.filter((id) => resolveItemAsset({ itemId: id }).itemId !== id)).toEqual([]);
  });

  it('known collisions return the real item and never a costume', () => {
    for (const [id, name] of collisionIds) {
      const resolved = resolveItemAsset(id);
      expect(resolved.itemId).toBe(id);
      expect(resolved.name).toBe(name);
      expect(String(resolved.name)).not.toMatch(/^\(服飾\)/u);
    }
  });

  it('viewId stays reachable only through an explicit {viewId} query', () => {
    expect(resolveItemAsset({ viewId: 2107 }).itemId).not.toBe(2107);
    expect(resolveItemAsset({ itemId: 2107, viewId: 940 }).itemId).toBe(2107);
    // A real but unknown itemId must not fall through to a viewId match.
    const unknown = 99999999;
    expect(resolveItemAsset({ itemId: unknown, viewId: 2107 }).itemId).toBeUndefined();
  });

  it('merchant projection metadata matches every one of the 348 offers', () => {
    const native = categoryFixture();
    const offered: number[] = native.shops[0].buy.map((row: { itemId: number }) => row.itemId);
    expect(offered).toHaveLength(348);
    const byId = new Map([...equipment, ...items].reverse().map((entry) => [entry.itemId, entry]));
    const seen: { id: number; itemId?: number }[] = [];
    const rows: Row[] = [];
    for (const { id: category } of MERCHANT_CATEGORIES) {
      const params = new URLSearchParams({ category });
      const result = project(native, {
        accountId: 2000163, sessionScope: 'test', params,
        resolveMetadata: (id: number) => { const r = resolveItemAsset(id); seen.push({ id, itemId: r.itemId }); return r; },
      });
      rows.push(...result.shops[0].buy);
    }
    expect(rows).toHaveLength(348);
    expect(rows.filter((row) => String(row.name ?? '').startsWith('(服飾)'))).toEqual([]);
    // Indexed ids resolve to themselves; ids the catalog does not contain stay missing, never a lookalike.
    expect(seen.filter((row) => (byId.has(row.id) ? row.itemId !== row.id : row.itemId !== undefined))).toEqual([]);
    for (const row of rows) {
      const entry = byId.get(row.itemId);
      if (entry) expect(row.name).toBe(entry.canonicalZhHant ?? entry.zhHantName ?? entry.enName);
    }
  });

  it('auction presentation shows the real name for colliding ids', () => {
    for (const [id, name] of collisionIds) {
      const presentation = auctionItemPresentation(id);
      expect(presentation.itemId).toBe(id);
      expect(presentation.name).toBe(name);
      expect(presentation.name).not.toMatch(/^\(服飾\)/u);
    }
  });

  it('dashboard resolver (browser copy) resolves every itemId to itself', async () => {
    const payload = { version: 'test', indexes: { items, equipment } };
    const context = vm.createContext({
      window: {}, console: { debug() {} }, AbortController, setTimeout, clearTimeout,
      fetch: async () => ({ ok: true, status: 200, json: async () => structuredClone(payload) }),
    });
    loadDashboardCore({files: ['command-tracking'], context: context});
    vm.runInContext(fs.readFileSync(path.join(root, 'ops/ro-stack/dashboard/ro-asset-resolver.js'), 'utf8'), context);
    const resolver = (context as unknown as { window: { roAssetResolver: Record<string, (q: unknown) => { itemId?: number; name?: string }> & { load(force: boolean): Promise<void> } } }).window.roAssetResolver;
    await resolver.load(true);
    expect(itemIds.filter((id) => resolver.resolveItemAsset(id).itemId !== id)).toEqual([]);
    expect(itemIds.filter((id) => resolver.resolveItemAsset({ itemId: id }).itemId !== id)).toEqual([]);
    expect(itemIds.filter((id) => resolver.resolveItemAsset(String(id)).itemId !== id)).toEqual([]);
    for (const [id, name] of collisionIds) expect(resolver.resolveItemAsset(id).name).toBe(name);
    const equipIds = [...new Set(equipment.map((entry) => entry.itemId))];
    expect(equipIds.filter((id) => resolver.resolveEquipmentAsset(id).itemId !== id)).toEqual([]);
  }, 60000);
});
