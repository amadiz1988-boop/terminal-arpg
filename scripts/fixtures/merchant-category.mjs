// Synthetic source catalog only. No DB, private assets or Native mutation.
import { readFileSync } from 'node:fs';
export const mapping = JSON.parse(readFileSync(new URL('../../ops/ro-stack/dashboard/merchant-category-map.json', import.meta.url)));
export function categoryFixture() {
  return { charId: 150105, map: 'g8l_hub', revision: 20, inventoryGeneration: 10,
    zeny: 100000, inventory: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2 }],
    consistent: true, available: true,
    shops: [{ npcName: 'G8L_HubMerchant', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY',
      buy: Object.keys(mapping.items).map(Number).map(itemId => ({ itemId, unitPrice: itemId === 501 ? 50 : itemId, maxQuantityPerCommand: 30000 })),
      sell: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2, unitPrice: 25 }] }] };
}
