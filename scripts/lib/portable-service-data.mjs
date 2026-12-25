// G8L-211 the portable storage and shop (user, 12/24): one character's bag, storage and the svcsnap bodies Native pushes for it (CONTRACT.md P1/P4: the World Tree format),
// with Native's own answers to portable_transact (persistent_agent_service.cpp portable_storage / portable_shop). Shared by the unit and the browser test.
// paged: the Native of 12/25 (one storage page per content, item rows as short arrays, 100 rows a trade, several kinds in one purchase); false: the one before it.
import fs from 'node:fs';
import {identity} from '../kafra-test-data.mjs';
import {expandServiceBody, itemRow} from '../../ops/ro-stack/persistent-agent/svcsnap-rows.mjs';
export const CID = 9, AID = 3;
const stackable = id => id < 1000 || id >= 60000, stacks = row => (row.identity ? row.identity.uniqueId === '0' : stackable(row.itemId));
// Native's compact_item_row: what is zero at the end is left out.
export function compactRow(slot, amount, v) {
  const cut = list => { while (list.length && !Number(list.at(-1)) && !Array.isArray(list.at(-1))) list.pop(); return list.length ? list : 0; };
  const options = v.options.map(o => [o.id, o.value, o.param]); while (options.length && options.at(-1).every(n => !n)) options.pop();
  const row = [slot, v.itemId, amount, v.internalId, v.uniqueId, v.equip, v.identify, v.refine, v.attribute, cut([...v.cards]), options.length ? options : 0, v.expireTime, v.favorite, v.bound, v.equipSwitch, v.enchantGrade];
  while (row.length > 3 && !Array.isArray(row.at(-1)) && !Number(row.at(-1))) row.pop(); return row;
}
// What pa-notify-relay.mjs makes of the bytes; `bytes`: of the body Native sends (the limit is on those).
export const wireBytes = body => Buffer.byteLength(JSON.stringify(body));
export const received = body => expandServiceBody(JSON.parse(JSON.stringify(body)));
// The world's rows from Native's: the real 407 slots and 89 bag rows of 150075, or made ones: fullRow is a slot with
// everything on it, the ids and numbers at the end of their type and the small fields at the game's own most; richRow the same with numbers as long as the game's own get.
const rowsOf = (list, slot) => list.map(row => { const {amount, itemId, itemIdentity} = itemRow(row, slot); return {[slot]: row[0], itemId, amount, identity: itemIdentity, unique: itemIdentity.uniqueId, equipMask: itemIdentity.equip, fv: itemIdentity.favorite}; });
export function real407() { const data = JSON.parse(fs.readFileSync(new URL('../fixtures/portable-storage-407.json', import.meta.url), 'utf8')); return {storage: rowsOf(data.storage, 'storageIndex'), bag: rowsOf(data.bag, 'inventoryIndex')}; }
export const fullRow = (slot, itemId = 4294967295, n = slot) => [slot, itemId, 1, 4294967295, String(18446744073709551615n - BigInt(n)), 0, 1, 20, 1, [4294967295, 4294967295, 4294967295, 4294967295],
  Array.from({length: 5}, () => [32767, -32768, 127]), 4294967295, 0, 4, 2147483647, 4];
export const richRow = (slot, itemId = 1599999) => [slot, itemId, 1, 99999999, String(999567216947200 + slot), 0, 1, 20, 0, [1599999, 1599999, 1599999, 1599999], Array.from({length: 5}, () => [999, 9999, 0]), 1999999999, 0, 4, 0, 4];
export const fullRows = (count, slot, itemId, make = fullRow) => rowsOf(Array.from({length: count}, (_, i) => make(i, itemId)), slot);
export function portableWorld({map = 'prt_fild08', paged = false, bag = null, storage = null, pages = null} = {}) {
  const w = {paged, revision: 20, generation: 10, zeny: 1000, saving: false,
    bag: [{inventoryIndex: 2, itemId: 501, amount: 30}, {inventoryIndex: 3, itemId: 909, amount: 40}, {inventoryIndex: 4, itemId: 1201, amount: 1, unique: '71'}, {inventoryIndex: 5, itemId: 914, amount: 12}, {inventoryIndex: 6, itemId: 2301, amount: 1, unique: '72', equipMask: 16}],
    storage: [{storageIndex: 0, itemId: 912, amount: 200}, {storageIndex: 1, itemId: 1101, amount: 1, unique: '80'}], second: [{storageIndex: 0, itemId: 938, amount: 7}],
    price: {501: 25, 909: 3, 1201: 50, 914: 2, 2301: 10}};
  if (bag) w.bag = bag; if (storage) w.storage = storage; const stores = pages ?? {0: w.storage, 1: w.second}, limit = paged ? 100 : 50;
  const id = row => ({...(row.identity ?? identity(row.itemId)), uniqueId: row.unique ?? '0', equip: row.equipMask ?? 0, favorite: row.fv ?? 0});
  const touch = () => { w.revision += 1; w.generation += 1; };
  // The page's own pushed bag (state-delta.js nativeSlot: no itemIdentity).
  w.state = () => ({character: {charId: CID, zeny: w.zeny}, automationNative: {revision: w.revision}, inventoryGeneration: w.generation,
    inventory: w.bag.map(({unique, full, unsellable, identity: own, ...row}) => ({equipMask: 0, refine: 0, cardIds: [0, 0, 0, 0], fv: 0, b: 0, name: `道具${row.itemId}`, ...(own ? {refine: own.refine, cardIds: own.cards, b: own.bound} : {}), category: (own ? own.uniqueId === '0' : stackable(row.itemId)) ? 'etc' : 'equipment', ...row, inventoryGeneration: w.generation}))});
  w.loot = row => { w.bag.push(row); touch(); };
  const place = (storId, rows) => ({storId, revision: 5, storageGeneration: 4, updatedAt: 1, available: true, activeCommandId: '', snapshot: {schemaVersion: 1, accountId: AID, storId, capacity: 600, usedSlots: rows.length,
    entries: rows.map(row => paged ? compactRow(row.storageIndex, row.amount, id(row)) : {storageIndex: row.storageIndex, itemId: row.itemId, amount: row.amount, itemIdentity: id(row)})}});
  w.body = (kind, {page = 0, bag = true} = {}) => ({schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision: w.revision, inventoryGeneration: w.generation,
    status: {resident: true, hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny: w.zeny, map, x: 150, y: 180, runtimePhase: 'COMBAT', supplyItemId: 501, supplyItemAmount: 2, inventorySlots: w.bag.length, inventoryMaxSlots: 100, weight: 1, maxWeight: 9,
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_FARM'},
    character: {baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1, jobExp: 1, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0, skillPoint: 0}, skills: [], quests: [],
    ...(paged && !bag ? {} : {inventory: w.bag.map(row => paged ? compactRow(row.inventoryIndex, row.amount, id(row)) : {inventoryIndex: row.inventoryIndex, itemId: row.itemId, amount: row.amount, equipMask: row.equipMask ?? 0, identified: true, refine: 0, cardIds: [...id(row).cards], itemIdentity: id(row)})}),
    ...(kind === 'KAFRA' ? {...(paged ? {page, batchMax: limit, pages: Object.entries(stores).map(([storId, rows]) => [Number(storId), rows.length, 600])} : {}),
      storages: Object.entries(stores).filter(([storId]) => !paged || Number(storId) === page).map(([storId, rows]) => place(Number(storId), rows))} : {shop: {schemaVersion: 1, available: true, truncated: false, batchMax: limit, ...(paged ? {buyBatchMax: limit} : {}), map, zeny: w.zeny, shops: [{npcName: '#G8L_Merchant', targetMap: map, x: 1, y: 1, shopType: 'NORMAL_ZENY', stockPolicy: 'UNLIMITED', displayName: '商人',
      buy: [{itemId: 501, displayItemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000}, {itemId: 1201, displayItemId: 1201, unitPrice: 50, maxQuantityPerCommand: 1}],
      sell: w.bag.filter(row => !row.equipMask && w.price[row.itemId]).map(row => ({inventoryIndex: row.inventoryIndex, inventoryGeneration: w.generation, itemId: row.itemId, amount: row.amount, unitPrice: w.price[row.itemId]}))}]}})});
  // Native's answer to one portable_transact: {reason} or {receipt}. A storage move goes as far as it can, a sale is all or nothing.
  w.transact = p => {
    if ((p.inputs?.length ?? 0) > limit) return {reason: 'invalid_payload'};
    if (p.operation === 'BUY' && p.inputs) { // all of them or none (npc_buylist)
      const offer = new Map(w.body('MERCHANT').shop.shops[0].buy.map(row => [row.itemId, row])), before = w.zeny, total = p.inputs.reduce((n, line) => n + offer.get(line.itemId)?.unitPrice * line.quantity, 0);
      if (!paged || !Number.isFinite(total)) return {reason: 'BUY_ITEM_NOT_IN_SHOP'}; if (total > w.zeny) return {reason: 'INSUFFICIENT_ZENY'}; w.zeny -= total;
      for (const line of p.inputs) w.bag.push({inventoryIndex: 200 + w.bag.length, itemId: line.itemId, amount: line.quantity, ...(stackable(line.itemId) ? {} : {unique: String(900 + w.bag.length)})}); touch();
      return {receipt: {operation: 'BUY', lines: p.inputs.map(line => [line.itemId, line.quantity, offer.get(line.itemId).unitPrice]), totalAmount: total, zenyBefore: before, zenyAfter: w.zeny, status: 'CONFIRMED'}}; }
    if (p.operation === 'BUY') { const total = 50 * p.quantity; if (total > w.zeny) return {reason: 'INSUFFICIENT_ZENY'}; const before = w.zeny; w.zeny -= total; const own = stackable(p.itemId) && w.bag.find(row => row.itemId === p.itemId); if (own) own.amount += p.quantity; else w.bag.push({inventoryIndex: 200 + w.bag.length, itemId: p.itemId, amount: p.quantity, unique: String(900 + w.bag.length)}); touch();
      return {receipt: {operation: 'BUY', itemId: p.itemId, quantity: p.quantity, unitPrice: 50, zenyBefore: before, zenyAfter: w.zeny, status: 'CONFIRMED'}}; }
    const take = p.operation === 'WITHDRAW', key = take ? 'storageIndex' : 'inventoryIndex', store = stores[p.storId ?? 0], from = take ? store : w.bag, lines = []; let stoppedAt = null;
    const fits = line => { const row = from.find(r => r[key] === line[key]); return row?.itemId === line.itemId && row.amount >= line.quantity && (line.itemIdentity ? line.itemIdentity.uniqueId === (row.unique ?? '0') : stacks(row)) && row; };
    if (p.operation === 'SELL' && p.inputs.some(line => fits(line)?.fv)) return {reason: 'ITEM_LOCKED'};
    if (p.operation === 'SELL' && p.inputs.some(line => fits(line)?.unsellable)) return {reason: 'SELL_RESTRICTED_OR_INVALID'}; // the row is not named
    if (!fits(p.inputs[0]) || p.operation === 'SELL' && !p.inputs.every(fits)) return {reason: take ? 'STORAGE_IDENTITY_MISMATCH' : 'INVENTORY_IDENTITY_MISMATCH'};
    const before = w.zeny;
    for (const line of p.inputs) {
      const row = fits(line); if (!row) { stoppedAt = {index: line[key], itemId: line.itemId, reason: 'INVENTORY_IDENTITY_MISMATCH'}; break; }
      if (row.full) { stoppedAt = {index: line[key], itemId: line.itemId, reason: 'STORAGE_STACK_FULL'}; break; }
      row.amount -= line.quantity; if (!row.amount) from.splice(from.indexOf(row), 1);
      if (p.operation === 'SELL') { w.zeny += w.price[line.itemId] * line.quantity; lines.push([line[key], line.itemId, line.quantity, w.price[line.itemId]]); continue; }
      const to = take ? w.bag : store, slot = take ? 'inventoryIndex' : 'storageIndex', same = stacks(row) && to.find(r => r.itemId === line.itemId && stacks(r));
      if (same) same.amount += line.quantity; else to.push({[slot]: 20 + to.length + w.generation, itemId: line.itemId, amount: line.quantity, ...(row.unique ? {unique: row.unique} : {}), ...(row.identity ? {identity: row.identity} : {})});
      lines.push([line[key], line.itemId, line.quantity]);
    }
    if (!lines.length) return {reason: stoppedAt.reason}; // nothing moved: a refusal, and the receipt is not kept
    touch();
    return {receipt: p.operation === 'SELL' ? {operation: 'SELL', lines, totalAmount: w.zeny - before, zenyBefore: before, zenyAfter: w.zeny, status: 'CONFIRMED'}
      : {operation: p.operation, storId: p.storId, lines, stoppedAt, usedSlotsAfter: store.length, capacityAfter: 600, status: 'CONFIRMED'}};
  };
  return w;
}
