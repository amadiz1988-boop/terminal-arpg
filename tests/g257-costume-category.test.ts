import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { resolveItemAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/character-query.mjs', import.meta.url), 'utf8');
const fn = (name: string) => source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))![0];
const context = {
  resolveItemAsset,
  inventoryCatalog: {}, equipmentCatalog: {},
  equipmentRestriction: (_id: number, _job: number, identified: boolean) => identified ? '' : '此裝備尚未鑑定',
  localizedItemName: (_id: number, name: string) => name,
};
const project = runInNewContext(
  ['indexedCatalogEntry', 'catalogEntry', 'inventoryItemFacts', 'serverAgentInventoryItems'].map(fn).join('\n') + '\nserverAgentInventoryItems', context,
);

describe('G8L-257 costume metadata projection', () => {
  for (const [id, aegisName] of [[20516, 'C_Wings_of_Michael'], [20521, 'C_BlackCatBag_TW']] as const) {
    it(`projects ${id} from committed Armor / Costume_Garment metadata`, () => {
      const indexed = resolveItemAsset(id);
      expect(indexed.aegisName).toBe(aegisName);
      expect(indexed.type).toBe('Armor');
      expect(indexed.equipLocations).toEqual(['Costume_Garment']);
      const [item] = project({ inventory: [{ itemId: id, equipMask: 0, identified: true,
        inventoryIndex: 7, inventoryGeneration: 40, amount: 1 }] });
      expect(item).toMatchObject({ category: 'equipment', equippable: true, canEquip: true,
        equipTarget: 8192, equipMask: 0, equipped: false, inventoryIndex: 7, inventoryGeneration: 40 });
      const [unidentified] = project({ inventory: [{ itemId: id, equipMask: 0, identified: false }] });
      expect(unidentified.canEquip).toBe(false);
    });
  }
});
