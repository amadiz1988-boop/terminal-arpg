// G8L-211 the portable storage and shop (user, 12/24): one character's bag, storage and the svcsnap bodies Native pushes for it (CONTRACT.md P1/P4: the World Tree format),
// with Native's own answers to portable_transact (persistent_agent_service.cpp portable_storage / portable_shop). Shared by the unit and the browser test.
import {identity} from '../kafra-test-data.mjs';
export const CID = 9, AID = 3;
const stackable = id => id < 1000 || id >= 60000;
export function portableWorld({map = 'prt_fild08'} = {}) {
  const w = {revision: 20, generation: 10, zeny: 1000, saving: false,
    bag: [{inventoryIndex: 2, itemId: 501, amount: 30}, {inventoryIndex: 3, itemId: 909, amount: 40}, {inventoryIndex: 4, itemId: 1201, amount: 1, unique: '71'}, {inventoryIndex: 5, itemId: 914, amount: 12}, {inventoryIndex: 6, itemId: 2301, amount: 1, unique: '72', equipMask: 16}],
    storage: [{storageIndex: 0, itemId: 912, amount: 200}, {storageIndex: 1, itemId: 1101, amount: 1, unique: '80'}], second: [{storageIndex: 0, itemId: 938, amount: 7}],
    price: {501: 25, 909: 3, 1201: 50, 914: 2, 2301: 10}};
  const id = row => ({...identity(row.itemId), uniqueId: row.unique ?? '0', equip: row.equipMask ?? 0, favorite: row.fv ?? 0});
  const touch = () => { w.revision += 1; w.generation += 1; };
  // The page's own pushed bag (state-delta.js nativeSlot: no itemIdentity).
  w.state = () => ({character: {charId: CID, zeny: w.zeny}, automationNative: {revision: w.revision}, inventoryGeneration: w.generation,
    inventory: w.bag.map(({unique, full, unsellable, ...row}) => ({equipMask: 0, refine: 0, cardIds: [0, 0, 0, 0], fv: 0, b: 0, name: `道具${row.itemId}`, category: stackable(row.itemId) ? 'etc' : 'equipment', ...row, inventoryGeneration: w.generation}))});
  w.loot = row => { w.bag.push(row); touch(); };
  const place = (storId, rows) => ({storId, revision: 5, storageGeneration: 4, updatedAt: 1, available: true, activeCommandId: '', snapshot: {schemaVersion: 1, accountId: AID, storId, capacity: 600, usedSlots: rows.length,
    entries: rows.map(row => ({storageIndex: row.storageIndex, itemId: row.itemId, amount: row.amount, itemIdentity: id(row)}))}});
  w.body = kind => ({schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision: w.revision, inventoryGeneration: w.generation,
    status: {resident: true, hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny: w.zeny, map, x: 150, y: 180, runtimePhase: 'COMBAT', supplyItemId: 501, supplyItemAmount: 2, inventorySlots: w.bag.length, inventoryMaxSlots: 100, weight: 1, maxWeight: 9,
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_FARM'},
    character: {baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1, jobExp: 1, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0, skillPoint: 0}, skills: [], quests: [],
    inventory: w.bag.map(row => ({inventoryIndex: row.inventoryIndex, itemId: row.itemId, amount: row.amount, equipMask: row.equipMask ?? 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0], itemIdentity: id(row)})),
    ...(kind === 'KAFRA' ? {storages: [place(0, w.storage), place(1, w.second)]} : {shop: {schemaVersion: 1, available: true, truncated: false, batchMax: 50, map, zeny: w.zeny, shops: [{npcName: '#G8L_Merchant', targetMap: map, x: 1, y: 1, shopType: 'NORMAL_ZENY', stockPolicy: 'UNLIMITED', displayName: '商人',
      buy: [{itemId: 501, displayItemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000}, {itemId: 1201, displayItemId: 1201, unitPrice: 50, maxQuantityPerCommand: 1}],
      sell: w.bag.filter(row => !row.equipMask && w.price[row.itemId]).map(row => ({inventoryIndex: row.inventoryIndex, inventoryGeneration: w.generation, itemId: row.itemId, amount: row.amount, unitPrice: w.price[row.itemId]}))}]}})});
  // Native's answer to one portable_transact: {reason} or {receipt}. A storage move goes as far as it can, a sale is all or nothing.
  w.transact = p => {
    if (p.operation === 'BUY') { const total = 50 * p.quantity; if (total > w.zeny) return {reason: 'INSUFFICIENT_ZENY'}; const before = w.zeny; w.zeny -= total; w.bag.find(row => row.itemId === p.itemId).amount += p.quantity; touch();
      return {receipt: {operation: 'BUY', itemId: p.itemId, quantity: p.quantity, unitPrice: 50, zenyBefore: before, zenyAfter: w.zeny, status: 'CONFIRMED'}}; }
    const take = p.operation === 'WITHDRAW', key = take ? 'storageIndex' : 'inventoryIndex', store = p.storId ? w.second : w.storage, from = take ? store : w.bag, lines = []; let stoppedAt = null;
    const fits = line => { const row = from.find(r => r[key] === line[key]); return row?.itemId === line.itemId && row.amount >= line.quantity && (line.itemIdentity ? line.itemIdentity.uniqueId === (row.unique ?? '0') : stackable(line.itemId)) && row; };
    if (p.operation === 'SELL' && p.inputs.some(line => fits(line)?.fv)) return {reason: 'ITEM_LOCKED'};
    if (p.operation === 'SELL' && p.inputs.some(line => fits(line)?.unsellable)) return {reason: 'SELL_RESTRICTED_OR_INVALID'}; // the row is not named
    if (!fits(p.inputs[0]) || p.operation === 'SELL' && !p.inputs.every(fits)) return {reason: take ? 'STORAGE_IDENTITY_MISMATCH' : 'INVENTORY_IDENTITY_MISMATCH'};
    const before = w.zeny;
    for (const line of p.inputs) {
      const row = fits(line); if (!row) { stoppedAt = {index: line[key], itemId: line.itemId, reason: 'INVENTORY_IDENTITY_MISMATCH'}; break; }
      if (row.full) { stoppedAt = {index: line[key], itemId: line.itemId, reason: 'STORAGE_STACK_FULL'}; break; }
      row.amount -= line.quantity; if (!row.amount) from.splice(from.indexOf(row), 1);
      if (p.operation === 'SELL') { w.zeny += w.price[line.itemId] * line.quantity; lines.push([line[key], line.itemId, line.quantity, w.price[line.itemId]]); continue; }
      const to = take ? w.bag : store, slot = take ? 'inventoryIndex' : 'storageIndex', same = stackable(line.itemId) && to.find(r => r.itemId === line.itemId);
      if (same) same.amount += line.quantity; else to.push({[slot]: 20 + to.length + w.generation, itemId: line.itemId, amount: line.quantity, ...(row.unique ? {unique: row.unique} : {})});
      lines.push([line[key], line.itemId, line.quantity]);
    }
    if (!lines.length) return {reason: stoppedAt.reason}; // nothing moved: a refusal, and the receipt is not kept
    touch();
    return {receipt: p.operation === 'SELL' ? {operation: 'SELL', lines, totalAmount: w.zeny - before, zenyBefore: before, zenyAfter: w.zeny, status: 'CONFIRMED'}
      : {operation: p.operation, storId: p.storId, lines, stoppedAt, usedSlotsAfter: store.length, capacityAfter: 600, status: 'CONFIRMED'}};
  };
  return w;
}
