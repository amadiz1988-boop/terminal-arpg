const integer = (value, minimum = 0) =>
  Number.isSafeInteger(value) && value >= minimum;

export function merchantCatalogIdentity(snapshot) {
  const scope = snapshot?.catalogScope, shop = snapshot?.shops?.[0];
  if (!snapshot?.consistent || !snapshot.available || !Array.isArray(snapshot.shops) || snapshot.shops.length !== 1 ||
      !scope || !integer(scope.accountId, 1) || scope.charId !== snapshot.charId ||
      typeof scope.sessionScope !== 'string' || !scope.sessionScope ||
      scope.npcName !== shop.npcName || scope.targetMap !== snapshot.map ||
      scope.targetMap !== shop.targetMap || !/^[a-f0-9]{64}$/.test(snapshot.contentVersion ?? '')) return null;
  return JSON.stringify([scope.accountId, scope.charId, scope.sessionScope, scope.npcName, scope.targetMap]);
}

export function parseMerchantCatalog(value) {
  if (!value || typeof value !== 'object' || value.schemaVersion !== 1 ||
      typeof value.available !== 'boolean' || !Array.isArray(value.shops) ||
      !integer(value.zeny) || typeof value.map !== 'string')
    return null;
  for (const shop of value.shops) {
    if (!shop || typeof shop.npcName !== 'string' ||
        typeof shop.targetMap !== 'string' || shop.shopType !== 'NORMAL_ZENY' ||
        !Array.isArray(shop.buy) || !Array.isArray(shop.sell)) return null;
    if (shop.buy.some((row) => !row || !integer(row.itemId, 1) ||
        !integer(row.unitPrice) || !integer(row.maxQuantityPerCommand, 1))) return null;
    if (shop.sell.some((row) => !row || !integer(row.inventoryIndex) ||
        !integer(row.inventoryGeneration, 1) || !integer(row.itemId, 1) ||
        !integer(row.amount, 1) || !integer(row.unitPrice, 1))) return null;
  }
  return value;
}

// The sell list (trade-list.mjs): a sell row says whether the player locked that item (favorite: Native's shop buys it anyway while conf hide_fav_sell is no) and whether it
// is plain (not bound, not rented). No identity = no word.
const withLock = (shops, inventory) => {
  const ids = new Map(inventory.map(row => [row.inventoryIndex, row.itemIdentity]));
  return shops.map(shop => ({ ...shop, sell: shop.sell.map(row => {
    const id = ids.get(row.inventoryIndex);
    return id?.itemId === row.itemId && [id.favorite, id.bound, id.expireTime].every(value => integer(value))
      ? { ...row, locked: id.favorite > 0, plain: !id.bound && !id.expireTime } : row;
  }) }));
};

export function merchantSnapshot({ charId, accountId, state, live, model, catalogRow }) {
  const unavailable = (reason) => ({ charId, available: false, consistent: false, reason });
  if (!state || state.charId !== charId || state.accountId !== accountId ||
      !state.agentEnabled || state.controlOwner !== 'SERVER_AGENT' ||
      state.ownershipState !== 'SERVER_AGENT') return unavailable('MERCHANT_OWNER_UNAVAILABLE');
  if (!live?.fresh || live.accountId !== accountId ||
      !integer(live.revision) || !integer(live.zeny) ||
      !model?.character || !catalogRow) return unavailable('MERCHANT_READBACK_UNAVAILABLE');
  const catalog = parseMerchantCatalog(catalogRow.catalog);
  const revision = model.character.revision;
  const generation = model.character.inventoryGeneration;
  if (!catalog || !integer(revision) || !integer(generation, 1) ||
      !integer(catalogRow.revision) || !integer(catalogRow.inventoryGeneration, 1) ||
      !Array.isArray(model.inventory) ||
      state.revision !== revision || live.revision !== revision ||
      catalogRow.revision !== revision || catalogRow.inventoryGeneration !== generation ||
      model.inventory.some((row) => row.inventoryGeneration !== generation) ||
      catalog.map !== live.map || catalog.zeny !== live.zeny)
    return unavailable('MERCHANT_SNAPSHOT_STALE');
  return {
    charId,
    revision,
    inventoryGeneration: generation,
    zeny: live.zeny,
    map: live.map,
    inventory: model.inventory.map(({ itemIdentity: _itemIdentity, ...row }) => row),
    shops: withLock(catalog.shops, model.inventory),
    available: catalog.available,
    consistent: true,
    truncated: catalog.truncated === true,
    ...(integer(catalog.batchMax, 2) ? { batchMax: catalog.batchMax } : {}), // service_shop_sell takes this many `inputs`; absent: one row per command
    ...(integer(catalog.buyBatchMax, 2) ? { buyBatchMax: catalog.buyBatchMax } : {}), // service_shop_buy likewise
    reason: catalog.available ? null : 'MERCHANT_CATALOG_UNAVAILABLE',
  };
}

const sellLine = line => Array.isArray(line) && line.length === 4 && integer(line[0]) && line.slice(1).every(part => integer(part, 1)); // [slot, item, quantity, unit price]
const buyLine = line => Array.isArray(line) && line.length === 3 && integer(line[0], 1) && integer(line[1], 1) && integer(line[2]); // [item, quantity, unit price]
export function parseMerchantReceipt(value) {
  if (!value || typeof value !== 'object' || value.status !== 'CONFIRMED' ||
      !/^[0-9a-f-]{36}$/i.test(String(value.commandId ?? '')) ||
      !['BUY', 'SELL'].includes(value.operation) ||
      typeof value.npcName !== 'string' || typeof value.targetMap !== 'string' ||
      (value.lines === undefined
        ? !integer(value.itemId, 1) || !integer(value.quantity, 1) || !integer(value.unitPrice) ||
          !integer(value.inventoryIndex, value.operation === 'BUY' ? -1 : 0)
        : !Array.isArray(value.lines) || !value.lines.length || !value.lines.every(value.operation === 'SELL' ? sellLine : buyLine)) ||
      !integer(value.totalAmount) ||
      !integer(value.zenyBefore) || !integer(value.zenyAfter) ||
      !integer(value.inventoryGenerationBefore, 1) ||
      !integer(value.inventoryGenerationAfter, 1) ||
      !integer(value.resultingRevision, 1)) return null;
  return value;
}

export function merchantReadbackReady(snapshot, receipt, commandId) {
  return snapshot?.consistent === true &&
    receipt?.commandId === commandId &&
    integer(snapshot.revision, receipt.resultingRevision) &&
    integer(snapshot.inventoryGeneration, receipt.inventoryGenerationAfter) &&
    (snapshot.revision !== receipt.resultingRevision ||
      snapshot.zeny === receipt.zenyAfter) &&
    integer(snapshot.zeny) && Array.isArray(snapshot.inventory);
}

export function merchantCommandPayload(snapshot, shop, row, operation, quantity, commandId) {
  if (!snapshot?.consistent || !snapshot.available ||
      !['BUY', 'SELL'].includes(operation) || !integer(quantity, 1) ||
      !/^[0-9a-f-]{36}$/i.test(String(commandId ?? ''))) throw new Error('MERCHANT_INTENT_INVALID');
  const offered = operation === 'BUY' ? shop?.buy : shop?.sell;
  if (!snapshot.shops.includes(shop) || !offered?.includes(row) ||
      quantity > (operation === 'BUY' ? row.maxQuantityPerCommand : row.amount))
    throw new Error('MERCHANT_SELECTION_STALE');
  const payload = {
    action: operation === 'BUY' ? 'service_shop_buy' : 'service_shop_sell',
    commandId,
    expectedRevision: snapshot.revision,
    npcName: shop.npcName,
    targetMap: shop.targetMap,
    itemId: row.itemId,
    quantity,
  };
  if (operation === 'SELL') {
    if (!integer(row.inventoryIndex) ||
        row.inventoryGeneration !== snapshot.inventoryGeneration ||
        !snapshot.inventory.some((item) => item.inventoryIndex === row.inventoryIndex &&
          item.itemId === row.itemId && item.amount >= quantity &&
          item.inventoryGeneration === row.inventoryGeneration))
      throw new Error('MERCHANT_SELECTION_STALE');
    payload.inventoryIndex = row.inventoryIndex;
    payload.inventoryGeneration = row.inventoryGeneration;
  }
  return payload;
}

// Several rows in one sale (Native sells all of them or none): picks = [{row, quantity}], rows of shop.sell. Every row passes the single sale's own checks.
export function merchantSellPayload(snapshot, shop, picks, commandId) {
  if (!integer(snapshot?.batchMax, 2) || picks.length < 2 || picks.length > snapshot.batchMax ||
      new Set(picks.map(pick => pick.row.inventoryIndex)).size !== picks.length) throw new Error('MERCHANT_INTENT_INVALID');
  for (const { row, quantity } of picks) merchantCommandPayload(snapshot, shop, row, 'SELL', quantity, commandId);
  return { action: 'service_shop_sell', commandId, expectedRevision: snapshot.revision, npcName: shop.npcName, targetMap: shop.targetMap,
    inventoryGeneration: snapshot.inventoryGeneration, inputs: picks.map(({ row, quantity }) => ({ inventoryIndex: row.inventoryIndex, itemId: row.itemId, quantity })) };
}
// Several kinds in one purchase, all of them or none. The same item may come more than once (equipment: one piece per line).
export function merchantBuyPayload(snapshot, shop, picks, commandId) {
  if (!integer(snapshot?.buyBatchMax, 2) || picks.length < 2 || picks.length > snapshot.buyBatchMax) throw new Error('MERCHANT_INTENT_INVALID');
  for (const { row, quantity } of picks) merchantCommandPayload(snapshot, shop, row, 'BUY', quantity, commandId);
  return { action: 'service_shop_buy', commandId, expectedRevision: snapshot.revision, npcName: shop.npcName, targetMap: shop.targetMap,
    inputs: picks.map(({ row, quantity }) => ({ itemId: row.itemId, quantity })) };
}
export function merchantBuyInputs(snapshot, body, expectedRevision) {
  const shop = snapshot?.shops?.find(entry => entry.npcName === body.npcName && entry.targetMap === body.targetMap && entry.targetMap === snapshot.map);
  const offers = new Map((shop?.buy ?? []).map(row => [row.itemId, row]));
  const picks = (Array.isArray(body.inputs) ? body.inputs : []).map(input => ({ quantity: input?.quantity, row: offers.get(input?.itemId) }));
  if (snapshot?.revision !== expectedRevision || picks.some(pick => !pick.row)) throw new Error('MERCHANT_SELECTION_STALE');
  return { npcName: shop.npcName, targetMap: shop.targetMap, inputs: merchantBuyPayload(snapshot, shop, picks, body.commandId).inputs };
}
// The server's side of a sale: the command payload rebuilt from its own snapshot, or a throw.
export function merchantSellInputs(snapshot, body, expectedRevision) {
  const shop = snapshot?.shops?.find(entry => entry.npcName === body.npcName && entry.targetMap === body.targetMap && entry.targetMap === snapshot.map);
  const picks = (Array.isArray(body.inputs) ? body.inputs : []).map(input => ({ quantity: input?.quantity,
    row: shop?.sell.find(row => row.inventoryIndex === input?.inventoryIndex && row.itemId === input.itemId) }));
  if (snapshot?.revision !== expectedRevision || snapshot.inventoryGeneration !== body.inventoryGeneration || picks.some(pick => !pick.row)) throw new Error('MERCHANT_SELECTION_STALE');
  const { inputs } = merchantSellPayload(snapshot, shop, picks, body.commandId);
  return { npcName: shop.npcName, targetMap: shop.targetMap, inventoryGeneration: snapshot.inventoryGeneration, inputs };
}
