import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { resolveItemAsset } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { MERCHANT_CATEGORIES, projectMerchantCategory } from '../../ops/ro-stack/merchant-category-projection.mjs';
import { categoryFixture } from '../../scripts/fixtures/merchant-category.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const items = JSON.parse(read('../../docs/ro-asset-index/items.json')).entries;
const equipment = JSON.parse(read('../../docs/ro-asset-index/equipment.json')).entries;
// Native g8l_service_hub_merchant.txt:13: 1750,1; item_db_equip.yml:31503 has View:1750.
const arrow = { itemId: 1750, displayItemId: 1750, unitPrice: 1, maxQuantityPerCommand: 30000 };
const expected = new Map([...equipment, ...items].map(entry => [entry.itemId, entry]));
const nameOf = (entry: Record<string, string>) => entry.canonicalZhHant ?? entry.zhHantName ?? entry.enName;

type Row = { itemId: number; unitPrice: number; name?: string | null; icon?: string | null };
const project = projectMerchantCategory as unknown as (snapshot: unknown, options: unknown) => { shops: { buy: Row[] }[] };

function catalogRows(): Row[] {
  const native = categoryFixture();
  native.shops[0].buy = native.shops[0].buy.map(row => row.itemId === arrow.itemId ? arrow : row);
  return MERCHANT_CATEGORIES.flatMap(({ id: category }: { id: string }) => project(native, {
    accountId: 2000163, sessionScope: 'q10', params: new URLSearchParams({ category }),
    resolveMetadata: resolveItemAsset,
  }).shops[0].buy);
}

describe('Q10 merchant product identity, not sprite identity', () => {
  it('keeps the legitimate 1 Zeny Arrow and never lists the anniversary balloon', () => {
    const rows = catalogRows();
    const offered = rows.find(row => row.itemId === 1750);
    expect(offered).toMatchObject({ itemId: 1750, unitPrice: 1, name: '箭矢' });
    expect(offered?.icon).toBe(expected.get(1750).icon.webPath);
    expect(rows.some(row => row.itemId === 31503 || /回歸二週年紀念氣球/.test(row.name ?? ''))).toBe(false);
  });

  it('all 348 merchant names and icons belong to their own item, with no event costume substitutions', () => {
    const rows = catalogRows();
    expect(rows).toHaveLength(348);
    for (const row of rows) {
      const entry = expected.get(row.itemId);
      if (entry) {
        expect(row.name, String(row.itemId)).toBe(nameOf(entry));
        expect(row.icon, String(row.itemId)).toBe(entry.icon?.webPath ?? null);
      } else {
        expect(row.name, String(row.itemId)).toBeNull();
        expect(row.icon, String(row.itemId)).toBeNull();
      }
      expect(row.name ?? '').not.toMatch(/^\(服飾\)/u);
    }
  });

  it('the browser resolves merchant rows by itemId even when an event costume has that viewId', async () => {
    const payload = { version: 'q10', indexes: { items, equipment } };
    const context = vm.createContext({
      window: {}, console: { debug() {} }, AbortController, setTimeout, clearTimeout,
      fetch: async () => ({ ok: true, status: 200, json: async () => payload }),
    });
    loadDashboardCore({files: ['command-tracking'], context: context});
    vm.runInContext(read('../../ops/ro-stack/dashboard/ro-asset-resolver.js'), context);
    const resolver = context.window.roAssetResolver;
    await resolver.load(true);
    for (const row of categoryFixture().shops[0].buy) {
      const entry = expected.get(row.itemId);
      if (entry) {
        const resolved = resolver.resolveItemAsset(row);
        expect(resolved.itemId, String(row.itemId)).toBe(row.itemId);
        expect(resolved.name, String(row.itemId)).toBe(nameOf(entry));
      }
    }
    expect(resolver.resolveItemAsset(arrow)).toMatchObject({ itemId: 1750, name: '箭矢' });
    // A real balloon remains addressable outside the ordinary merchant: this is not a blacklist.
    expect(resolver.resolveItemAsset({ itemId: 31503 }).itemId).toBe(31503);
  }, 60000);
});
