export const commandId = '123e4567-e89b-42d3-a456-426614174000';
export function identity(itemId = 501, refine = 0) {
  return { internalId: 1, itemId, equip: 0, identify: 1, refine, attribute: 0, expireTime: 0,
    favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0',
    cards: [0,0,0,0], options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) };
}
export function snapshot() {
  return { accountId: 8, charId: 7, storId: 0, revision: 20, inventoryGeneration: 10, storageGeneration: 30,
    consistent: true, available: true, map: 'prontera', capacity: 600, usedSlots: 2,
    service: { npc: 'kaf_prontera2', map: 'prontera', storageMenuIndex: 2 },
    inventory: [0,4].map((i, n) => ({ inventoryIndex: i, inventoryGeneration: 10, itemId: 501, amount: 5,
      itemIdentity: identity(501, n), name: '測試物品' })),
    storage: [1,3].map((i, n) => ({ storageIndex: i, itemId: 501, amount: 4,
      itemIdentity: identity(501, n), name: '測試物品' })) };
}
const slots = (rows, index) => Array.from({ length: 10 }, (_, i) => {
  const r = rows.find(r => r[index] === i); return r ? { amount: r.amount, itemIdentity: r.itemIdentity } : null;
});
// Presentation fixture only. These synthetic balances are never runtime authority.
export function syntheticTransfer(before, p) {
  const after = structuredClone(before), deposit = p.action === 'service_storage_deposit';
  const source = deposit ? after.inventory : after.storage, destination = deposit ? after.storage : after.inventory;
  const sourceKey = deposit ? 'inventoryIndex' : 'storageIndex', destinationKey = deposit ? 'storageIndex' : 'inventoryIndex';
  const row = source.find(r => r[sourceKey] === p[sourceKey]);
  const target = destination.find(r => JSON.stringify(r.itemIdentity) === JSON.stringify(row.itemIdentity));
  const sourceBefore = row.amount, destBefore = target.amount;
  row.amount -= p.quantity; target.amount += p.quantity;
  if (!row.amount) source.splice(source.indexOf(row), 1);
  after.revision++; after.inventoryGeneration++; after.storageGeneration++;
  after.inventory.forEach(r => { r.inventoryGeneration = after.inventoryGeneration; });
  after.usedSlots = after.storage.length;
  return { after, receipt: { commandId: p.commandId, operation: deposit ? 'DEPOSIT' : 'WITHDRAW',
    accountId: p.accountId, charId: p.charId, storId: 0, sourceIndex: p[sourceKey], destinationIndex: target[destinationKey],
    itemId: p.itemId, amount: p.quantity, itemIdentity: p.itemIdentity,
    inventoryGenerationBefore: before.inventoryGeneration, inventoryGenerationAfter: after.inventoryGeneration,
    storageGenerationBefore: before.storageGeneration, storageGenerationAfter: after.storageGeneration,
    sourceAmountBefore: sourceBefore, sourceAmountAfter: sourceBefore - p.quantity,
    destinationAmountBefore: destBefore, destinationAmountAfter: destBefore + p.quantity,
    capacityBefore: before.capacity, capacityAfter: after.capacity, resultingRevision: after.revision,
    zenyBefore: 100, zenyAfter: 90, storageTicketsBefore: 0, storageTicketsAfter: 0,
    inventoryBefore: slots(before.inventory, 'inventoryIndex'), storageBefore: slots(before.storage, 'storageIndex'),
    outcome: 'CONFIRMED', reason: 'OK', inventoryAfter: slots(after.inventory, 'inventoryIndex'),
    storageAfter: slots(after.storage, 'storageIndex') } };
}
