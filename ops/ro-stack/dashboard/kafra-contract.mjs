const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = (s) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(s ?? ''));
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
export const isKafraAction = (s) => ['service_storage_deposit', 'service_storage_withdraw'].includes(s);
export function kafraServiceProjection(map, snapshot, legacyService = null) {
  if (map !== 'g8l_hub') return legacyService;
  const service = snapshot?.service;
  // Hub availability is published by Native. Never manufacture a ready endpoint
  // from the player's map or from a Browser-supplied NPC name.
  return service?.map === 'g8l_hub' && service.npc === '#G8L_HubStorage' && service.storageMenuIndex === 1
    ? service : null;
}
export function sameIdentity(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a).sort();
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && sameIdentity(a[k], b[k]));
}
export function validItemIdentity(v) {
  return v && typeof v === 'object' &&
    ['internalId','itemId','equip','identify','refine','attribute','expireTime','favorite','bound','equipSwitch','enchantGrade'].every(k => int(v[k])) &&
    int(v.itemId, 1) && typeof v.uniqueId === 'string' && /^\d{1,20}$/.test(v.uniqueId) &&
    Array.isArray(v.cards) && v.cards.length === 4 && v.cards.every(n => int(n)) &&
    Array.isArray(v.options) && v.options.length === 5 && v.options.every(o => o &&
      int(o.id) && Number.isSafeInteger(o.value) && int(o.param));
}
const validRows = (rows, index) => Array.isArray(rows) &&
  new Set(rows.map(r => r?.[index])).size === rows.length && rows.every(r =>
    int(r?.[index]) && int(r.itemId, 1) && int(r.amount, 1) &&
    validItemIdentity(r.itemIdentity) && r.itemIdentity.itemId === r.itemId);

// Deposit hint for admins: Butterfly/Fly Wings, ammo, equipment and healing
// items stay with the character. Classification comes from the asset index.
const KEEP_ITEM_IDS = new Set([601, 602, 60201, 60202, 60203]);
const KEEP_ITEM_TYPES = new Set(['Healing', 'Ammo', 'Weapon', 'Armor']);
export function kafraItemStorable(row, asset) {
  if (KEEP_ITEM_IDS.has(row?.itemId)) return false;
  if (KEEP_ITEM_TYPES.has(asset?.type) || asset?.category === 'equipment' || asset?.equipment === true) return false;
  return !row?.itemIdentity?.equip;
}

// G8L-287 A: Native exports the extension storages 1..8 (rAthena premiumStorage, inter_server.yml Storages) to the same
// live_storage table once saved and closed, in the main storage's snapshot format with storId = its number. A row that fails
// the main storage's own checks is left out, never shown. G8L-211 F1 (Native #384): a listed storage can be withdrawn from
// (never deposited to) with its own row's generation; a row Native is moving items in (active command) is shown, not usable.
export function kafraExtensionStorages(rows, accountId) {
  const seen = new Set();
  return (Array.isArray(rows) ? rows : []).filter(r => {
    const v = r?.snapshot;
    if (!int(r?.storId, 1) || r.storId > 8 || seen.has(r.storId) || v?.schemaVersion !== 1 || v.accountId !== accountId ||
        v.storId !== r.storId || !int(v.capacity, 1) || !validRows(v.entries, 'storageIndex') ||
        v.entries.length !== v.usedSlots) return false;
    seen.add(r.storId); return true;
  }).sort((a, b) => a.storId - b.storId)
    .map(({ storId, generation, activeCommandId, snapshot: v }) => ({ storId, capacity: v.capacity, usedSlots: v.usedSlots,
      storage: v.entries, storageGeneration: generation, available: int(generation, 1) && !activeCommandId }));
}
// G8L-211 F1: the storage a withdraw takes from: the main storage (storId 0) or a listed extension storage 1..8.
// A storage without a row is null, so no command can name it.
export function kafraStorage(snapshot, storId) {
  if (!snapshot?.consistent) return null;
  if (storId === 0) return { storId: 0, storage: snapshot.storage, storageGeneration: snapshot.storageGeneration, available: true };
  return (snapshot.extensions ?? []).find(e => e.storId === storId) ?? null;
}
// Native #384 persistent_agent_service.cpp:304: storId > (withdraw ? 8 : 0) is refused.
const withdrawStorId = (deposit, storId) => int(storId) && storId <= (deposit ? 0 : 8);

export function kafraSnapshot({ accountId, charId, state, live, model, storageRow, service, extensionRows, now = Date.now() }) {
  const unavailable = reason => ({ accountId, charId, available: false, consistent: false, reason });
  if (state?.accountId !== accountId || state?.charId !== charId || !state.agentEnabled ||
      state.controlOwner !== 'SERVER_AGENT' || state.ownershipState !== 'SERVER_AGENT')
    return unavailable('KAFRA_OWNER_UNAVAILABLE');
  const revision = model?.character?.revision;
  const inventoryGeneration = model?.character?.inventoryGeneration;
  const value = storageRow?.snapshot;
  if (!live?.fresh || live.accountId !== accountId || !int(revision) || !int(inventoryGeneration, 1) ||
      state.revision !== revision || live.revision !== revision || storageRow?.revision !== revision ||
      !int(storageRow?.generation, 1) || !int(storageRow?.updatedAt, 1) ||
      now - storageRow.updatedAt > 15000 || storageRow.updatedAt > now + 1000 ||
      value?.schemaVersion !== 1 || value.accountId !== accountId || value.storId !== 0 ||
      !int(value.capacity, 1) || !int(value.usedSlots) ||
      !validRows(value.entries, 'storageIndex') || value.entries.length !== value.usedSlots ||
      !validRows(model.inventory, 'inventoryIndex') ||
      model.inventory.some(r => r.inventoryGeneration !== inventoryGeneration))
    return unavailable('KAFRA_READBACK_STALE');
  const available = storageRow.available === true && !storageRow.activeCommandId && Boolean(service) &&
    state.agentMode === 'PERSISTENT_IDLE';
  const extensions = kafraExtensionStorages(extensionRows, accountId);
  return { accountId, charId, storId: 0, revision, inventoryGeneration,
    storageGeneration: storageRow.generation, inventory: model.inventory,
    storage: value.entries, capacity: value.capacity, usedSlots: value.usedSlots,
    map: live.map, service, consistent: true, available,
    reason: available ? null : 'KAFRA_SERVICE_UNAVAILABLE', ...(extensions.length ? { extensions } : {}) };
}

export function normalizeKafraPayload(body, accountId, charId) {
  const deposit = body.action === 'service_storage_deposit';
  const index = deposit ? 'inventoryIndex' : 'storageIndex';
  // Several rows in one command: `inputs` in place of the single row's fields. How many is Native's word (service.batchMax, validateKafraSelection).
  const many = body.inputs !== undefined, line = v => int(v?.[index]) && int(v.itemId, 1) && int(v.quantity, 1) && v.quantity <= 30000;
  if (!isKafraAction(body.action) || body.accountId !== accountId || body.charId !== charId ||
      !withdrawStorId(deposit, body.storId) || !int(body.inventoryGeneration, 1) || !int(body.storageGeneration, 1) ||
      (many ? !Array.isArray(body.inputs) || body.inputs.length < 2 || body.inputs.length > 100 || !body.inputs.every(line) ||
          new Set(body.inputs.map(v => v[index])).size !== body.inputs.length || body.itemId !== undefined || body[index] !== undefined
        : !line(body) || !validItemIdentity(body.itemIdentity) || body.itemIdentity.itemId !== body.itemId) || typeof body.npcName !== 'string' ||
      !/^[A-Za-z0-9_ #:-]{1,64}$/.test(body.npcName) || !/^[a-z0-9_]{1,31}$/.test(body.targetMap) ||
      !int(body.storageMenuIndex, 1) || body.storageMenuIndex > 8)
    throw new Error('KAFRA_INTENT_INVALID');
  if (many) return { npcName: body.npcName, targetMap: body.targetMap, accountId, charId, storId: body.storId,
    inventoryGeneration: body.inventoryGeneration, storageGeneration: body.storageGeneration, storageMenuIndex: body.storageMenuIndex,
    inputs: body.inputs.map(v => ({ [index]: v[index], itemId: v.itemId, quantity: v.quantity })) };
  // Fixed field order retains the existing payload-hash idempotency convention.
  return { npcName: body.npcName, targetMap: body.targetMap, accountId, charId, storId: body.storId,
    itemId: body.itemId, quantity: body.quantity, inventoryGeneration: body.inventoryGeneration,
    storageGeneration: body.storageGeneration, storageMenuIndex: body.storageMenuIndex,
    [index]: body[index], itemIdentity: canonical(body.itemIdentity) };
}
export function kafraCommandPayload(snapshot, row, operation, quantity, commandId) {
  const deposit = operation === 'DEPOSIT';
  const index = deposit ? 'inventoryIndex' : 'storageIndex';
  // A withdraw names the storage that holds this exact row object; deposits go to the main storage only.
  const source = deposit ? kafraStorage(snapshot, 0)
    : [kafraStorage(snapshot, 0), ...(snapshot?.extensions ?? [])].find(s => s?.storage?.includes(row));
  const rows = deposit ? snapshot?.inventory : source?.storage;
  if (!['DEPOSIT','WITHDRAW'].includes(operation) || !uuid(commandId) ||
      !snapshot?.consistent || !snapshot.available || !source?.available || !rows?.includes(row) || !int(quantity, 1) || quantity > row.amount ||
      deposit && row.inventoryGeneration !== snapshot.inventoryGeneration)
    throw new Error('KAFRA_SELECTION_STALE');
  const action = deposit ? 'service_storage_deposit' : 'service_storage_withdraw';
  return { action, commandId, expectedRevision: snapshot.revision,
    ...normalizeKafraPayload({ action, accountId: snapshot.accountId, charId: snapshot.charId,
      storId: source.storId, npcName: snapshot.service.npc, targetMap: snapshot.service.map,
      storageMenuIndex: snapshot.service.storageMenuIndex, itemId: row.itemId, quantity,
      inventoryGeneration: snapshot.inventoryGeneration, storageGeneration: source.storageGeneration,
      [index]: row[index], itemIdentity: row.itemIdentity }, snapshot.accountId, snapshot.charId) };
}
// picks = [{row, quantity}] of one storage. Every row passes the single transfer's own checks; Native moves them in order up to the first that cannot.
export function kafraBatchPayload(snapshot, picks, operation, commandId) {
  const singles = picks.map(({ row, quantity }) => kafraCommandPayload(snapshot, row, operation, quantity, commandId));
  if (!int(snapshot?.service?.batchMax, 2) || picks.length > snapshot.service.batchMax || singles.some(v => v.storId !== singles[0].storId)) throw new Error('KAFRA_SELECTION_STALE');
  const { action, expectedRevision, npcName, targetMap, storId, storageMenuIndex, inventoryGeneration, storageGeneration } = singles[0], { accountId, charId } = snapshot;
  return { action, commandId, expectedRevision,
    ...normalizeKafraPayload({ action, accountId, charId, npcName, targetMap, storId, storageMenuIndex, inventoryGeneration, storageGeneration, inputs: singles }, accountId, charId) };
}
export function validateKafraSelection(snapshot, body) {
  const operation = body.action === 'service_storage_deposit' ? 'DEPOSIT' : 'WITHDRAW';
  const index = operation === 'DEPOSIT' ? 'inventoryIndex' : 'storageIndex';
  const source = kafraStorage(snapshot, operation === 'DEPOSIT' ? 0 : body.storId);
  const rows = operation === 'DEPOSIT' ? snapshot.inventory : source?.storage;
  if (body.inputs !== undefined) {
    const picks = body.inputs.map(v => ({ row: rows?.find(r => r[index] === v[index] && r.itemId === v.itemId), quantity: v.quantity }));
    if (snapshot.revision !== body.expectedRevision || picks.some(p => !p.row) ||
        !sameIdentity(normalizeKafraPayload(body, snapshot.accountId, snapshot.charId),
          normalizeKafraPayload(kafraBatchPayload(snapshot, picks, operation, body.commandId), snapshot.accountId, snapshot.charId))) throw new Error('KAFRA_SELECTION_STALE');
    return;
  }
  const row = rows?.find(r => r[index] === body[index]);
  if (snapshot.revision !== body.expectedRevision || snapshot.inventoryGeneration !== body.inventoryGeneration ||
      source?.storageGeneration !== body.storageGeneration || !row || row.itemId !== body.itemId ||
      !sameIdentity(row.itemIdentity, body.itemIdentity)) throw new Error('KAFRA_SELECTION_STALE');
  const expected = kafraCommandPayload(snapshot, row, operation, body.quantity, body.commandId);
  if (!sameIdentity(normalizeKafraPayload(body, snapshot.accountId, snapshot.charId),
      normalizeKafraPayload(expected, snapshot.accountId, snapshot.charId))) throw new Error('KAFRA_SELECTION_STALE');
}
const SLOT_ARRAYS = ['inventoryBefore','storageBefore','inventoryAfter','storageAfter'];
const transferable = value => Object.fromEntries(Object.entries(value ?? {}).filter(([k]) =>
  !['internalId','equip','equipSwitch','favorite'].includes(k)));
export function parseKafraReceipt(r) {
  if (!r || !uuid(r.commandId) || !['DEPOSIT','WITHDRAW'].includes(r.operation) ||
      !int(r.accountId, 1) || !int(r.charId, 1) || !withdrawStorId(r.operation === 'DEPOSIT', r.storId) ||
      !['CONFIRMED','REJECTED','UNCERTAIN'].includes(r.outcome) || typeof r.reason !== 'string') return null;
  if (r.outcome !== 'CONFIRMED') return r;
  // Several rows: `lines` moved in order ([slot, item, quantity]) and where Native stopped.
  if (r.lines !== undefined) return Array.isArray(r.lines) && r.lines.length > 0 && r.lines.every(v => Array.isArray(v) && v.length === 3 && int(v[0]) && int(v[1], 1) && int(v[2], 1)) &&
    (r.stoppedAt === null || int(r.stoppedAt?.index) && typeof r.stoppedAt.reason === 'string') &&
    int(r.resultingRevision, 1) && int(r.inventoryGenerationAfter, 1) && int(r.storageGenerationAfter, 1) ? r : null;
  const amounts = ['sourceAmountBefore','sourceAmountAfter','destinationAmountBefore','destinationAmountAfter'];
  if (!int(r.sourceIndex) || !int(r.destinationIndex) || !int(r.itemId, 1) || !int(r.amount, 1) ||
      !validItemIdentity(r.itemIdentity) || r.itemIdentity.itemId !== r.itemId ||
      !['inventoryGenerationBefore','inventoryGenerationAfter','storageGenerationBefore','storageGenerationAfter',
        'resultingRevision','capacityBefore','capacityAfter'].every(k => int(r[k], 1)) ||
      !amounts.every(k => int(r[k])) || r.sourceAmountBefore - r.sourceAmountAfter !== r.amount ||
      r.destinationAmountAfter - r.destinationAmountBefore !== r.amount ||
      r.inventoryGenerationAfter <= r.inventoryGenerationBefore || r.storageGenerationAfter <= r.storageGenerationBefore ||
      !['zenyBefore','zenyAfter','storageTicketsBefore','storageTicketsAfter'].every(k => int(r[k]))) return null;
  // G8L-211 (指令結果推送合約 v0.4 §8.1): pushed and HTTP receipts omit the four whole-slot arrays (command.rx names them).
  // They are validated when present (server-internal reads); either all four are present or none is.
  const arrays = SLOT_ARRAYS.filter(k => r[k] !== undefined);
  if (arrays.length === 0) return r;
  if (arrays.length !== SLOT_ARRAYS.length || !SLOT_ARRAYS.every(k => Array.isArray(r[k]) && r[k].every(v => v === null ||
        int(v?.amount, 1) && validItemIdentity(v.itemIdentity)))) return null;
  const [sourceBefore, sourceAfter, destBefore, destAfter] = r.operation === 'DEPOSIT'
    ? [r.inventoryBefore, r.inventoryAfter, r.storageBefore, r.storageAfter]
    : [r.storageBefore, r.storageAfter, r.inventoryBefore, r.inventoryAfter];
  if (sourceBefore.length !== sourceAfter.length || destBefore.length !== destAfter.length ||
      sourceBefore[r.sourceIndex]?.amount !== r.sourceAmountBefore ||
      (sourceAfter[r.sourceIndex]?.amount ?? 0) !== r.sourceAmountAfter ||
      (destBefore[r.destinationIndex]?.amount ?? 0) !== r.destinationAmountBefore ||
      destAfter[r.destinationIndex]?.amount !== r.destinationAmountAfter ||
      !sameIdentity(sourceBefore[r.sourceIndex]?.itemIdentity, r.itemIdentity) ||
      sourceAfter[r.sourceIndex] && !sameIdentity(sourceAfter[r.sourceIndex].itemIdentity, r.itemIdentity) ||
      !sameIdentity(transferable(destAfter[r.destinationIndex]?.itemIdentity), transferable(r.itemIdentity)) ||
      destBefore[r.destinationIndex] && !sameIdentity(transferable(destBefore[r.destinationIndex].itemIdentity), transferable(r.itemIdentity)) ||
      sourceBefore.some((v, i) => i !== r.sourceIndex && !sameIdentity(v, sourceAfter[i])) ||
      destBefore.some((v, i) => i !== r.destinationIndex && !sameIdentity(v, destAfter[i]))) return null;
  return r;
}
export function receiptMatchesIntent(r, p) {
  if (p.inputs) { // the rows asked for, from the first one on; all of them unless it says where it stopped
    const index = p.action === 'service_storage_deposit' ? 'inventoryIndex' : 'storageIndex', next = p.inputs[r?.lines?.length];
    return r?.commandId === p.commandId && r.accountId === p.accountId && r.charId === p.charId && r.storId === p.storId &&
      r.operation === (index === 'inventoryIndex' ? 'DEPOSIT' : 'WITHDRAW') && r.resultingRevision > p.expectedRevision && Array.isArray(r.lines) &&
      r.lines.every((v, i) => p.inputs[i]?.[index] === v[0] && p.inputs[i].itemId === v[1] && p.inputs[i].quantity === v[2]) &&
      (r.stoppedAt ? next?.[index] === r.stoppedAt.index : !next);
  }
  return r?.commandId === p.commandId && r.accountId === p.accountId && r.charId === p.charId &&
    r.operation === (p.action === 'service_storage_deposit' ? 'DEPOSIT' : 'WITHDRAW') &&
    r.storId === p.storId && r.itemId === p.itemId && r.amount === p.quantity &&
    r.resultingRevision > p.expectedRevision &&
    r.sourceIndex === (p.inventoryIndex ?? p.storageIndex) && sameIdentity(r.itemIdentity, p.itemIdentity) &&
    r.inventoryGenerationBefore === p.inventoryGeneration && r.storageGenerationBefore === p.storageGeneration;
}
const rowsMatch = (rows, slots, index) => rows.length === slots.filter(Boolean).length &&
  rows.every(r => slots[r[index]]?.amount === r.amount && sameIdentity(slots[r[index]]?.itemIdentity, r.itemIdentity));
// Without the slot arrays (§8.1) only the two slots the transfer touched are compared: the source slot holds the source
// amount after (none at 0) with the exact identity, the destination slot the destination amount after (transferable identity).
function slotMatches(rows, index, slot, amount, identity, exact) {
  const row = Array.isArray(rows) ? rows.find(candidate => candidate?.[index] === slot) : undefined;
  if (amount === 0) return !row;
  return row?.amount === amount && (exact ? sameIdentity(row.itemIdentity, identity)
    : sameIdentity(transferable(row?.itemIdentity), transferable(identity)));
}
function sideMatches(snapshot, r, side) {
  if (r.lines) return true; // no slot amounts in it: the generations say the rows are the ones after it
  const inventory = side === 'inventory', rows = inventory ? snapshot.inventory : kafraStorage(snapshot, r.storId).storage;
  const index = inventory ? 'inventoryIndex' : 'storageIndex', after = inventory ? r.inventoryAfter : r.storageAfter;
  if (Array.isArray(after)) return rowsMatch(rows, after, index);
  const source = (r.operation === 'DEPOSIT') === inventory;
  return source ? slotMatches(rows, index, r.sourceIndex, r.sourceAmountAfter, r.itemIdentity, true)
    : slotMatches(rows, index, r.destinationIndex, r.destinationAmountAfter, r.itemIdentity, false);
}
export function kafraReadbackReady(snapshot, receipt, intent) {
  const r = parseKafraReceipt(receipt);
  // G8L-211 F1: the storage side is the receipt's storage (main or the extension storage withdrawn from).
  const storage = r && kafraStorage(snapshot, r.storId);
  return Boolean(r?.outcome === 'CONFIRMED' && receiptMatchesIntent(r, intent) && storage &&
    snapshot.charId === r.charId && snapshot.accountId === r.accountId &&
    snapshot.revision >= r.resultingRevision && snapshot.inventoryGeneration >= r.inventoryGenerationAfter &&
    storage.storageGeneration >= r.storageGenerationAfter &&
    (snapshot.inventoryGeneration > r.inventoryGenerationAfter || sideMatches(snapshot, r, 'inventory')) &&
    (storage.storageGeneration > r.storageGenerationAfter || sideMatches(snapshot, r, 'storage')));
}
// G8L-211 PK-W2 (W-C-15): Native's CONFIRMED storage result carries the slots it changed (roBrowser Storage.js:206-211
// ADD_ITEM_TO_STORE / DELETE_ITEM_FROM_STORE). Returns the snapshot with them applied, or null (not this character, not
// newer than what is shown, malformed): the caller then reads /api/kafra once, as before. Never mutates its input.
export function applyKafraValues(snapshot, values, intent) {
  const v = values;
  if (!snapshot?.consistent || !v || typeof v !== 'object' || v.storId !== 0 || snapshot.storId !== 0 ||
      v.charId !== intent?.charId || v.accountId !== intent.accountId ||
      snapshot.charId !== v.charId || snapshot.accountId !== v.accountId ||
      !int(v.revision, 1) || !int(v.inventoryGeneration, 1) || !int(v.storageGeneration, 1) ||
      v.revision <= snapshot.revision || v.inventoryGeneration < snapshot.inventoryGeneration ||
      v.storageGeneration < snapshot.storageGeneration || !Array.isArray(v.inventory) || !Array.isArray(v.storage)) return null;
  const merge = (rows, cells, index, extra) => {
    if (!cells.every(c => int(c?.[index]) && int(c.amount) &&
        (c.amount === 0 || int(c.itemId, 1) && validItemIdentity(c.itemIdentity) && c.itemIdentity.itemId === c.itemId))) return null;
    const touched = new Set(cells.map(c => c[index]));
    if (touched.size !== cells.length) return null;
    const kept = rows.filter(r => !touched.has(r[index])).map(r => ({...r, ...extra}));
    const added = cells.filter(c => c.amount > 0).map(c => ({[index]: c[index], itemId: c.itemId, amount: c.amount,
      itemIdentity: c.itemIdentity, ...extra}));
    return [...kept, ...added].sort((a, b) => a[index] - b[index]);
  };
  const inventory = merge(snapshot.inventory ?? [], v.inventory, 'inventoryIndex', {inventoryGeneration: v.inventoryGeneration});
  const storage = merge(snapshot.storage ?? [], v.storage, 'storageIndex', {});
  if (!inventory || !storage) return null;
  return {...snapshot, revision: v.revision, inventoryGeneration: v.inventoryGeneration,
    storageGeneration: v.storageGeneration, inventory, storage, usedSlots: storage.length};
}
