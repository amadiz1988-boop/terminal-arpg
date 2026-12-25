// The portable storage and shop (Native portable_open / portable_transact): the window's content is the last snapshot Native pushed for it, handed out in the shapes of the
// World Tree windows. The character may be hunting, so its revision and bag have moved on since: nothing is compared with the push mirror here (service-snapshots.mjs
// current() does that for the World Tree). The page lays its own live bag over these rows and Native checks every slot of a command again.
import {kafraSnapshot, validItemIdentity} from '../dashboard/kafra-contract.mjs';
import {merchantSnapshot} from '../dashboard/merchant-contract.mjs';
import {snapshotLiveRow, snapshotMerchantRow, snapshotReadModel} from './service-snapshots.mjs';

export const PORTABLE_KINDS = Object.freeze(['KAFRA', 'MERCHANT']);

// One storage at a time (user, 12/25): `page` is the one on screen. A Native that sends one page says so in the body (`page`, and every storage's use in `pages`); an older one sends
// all of them and this server picks. view: the content's name (service-snapshots.mjs view), needed by a trade.
export function portableWindow(body, {charId, accountId, page = 0, view = null}) {
  const none = {charId, accountId, available: false, consistent: false};
  if (body?.charId !== charId || body.accountId !== accountId || !body.status || !body.character) return none;
  const row = snapshotLiveRow(body, 0), live = {...row, fresh: true}, model = snapshotReadModel(body, true);
  const state = {charId, accountId, revision: body.revision, agentEnabled: true, controlOwner: row.controlOwner, ownershipState: row.ownershipState, agentMode: 'PERSISTENT_IDLE'};
  if (body.serviceKind === 'MERCHANT') {
    const window = merchantSnapshot({charId, accountId, state, live, model, catalogRow: snapshotMerchantRow(body)});
    return window.consistent ? {...window, accountId, view, inventory: model.inventory} : none; // with the identities: an unstackable item is named by its own
  }
  if (body.serviceKind !== 'KAFRA' || !Array.isArray(body.storages)) return none;
  const paged = body.page !== undefined, places = body.storages.filter(place => place?.snapshot && typeof place.snapshot === 'object'), shown = paged ? body.page : page;
  const place = places.find(entry => entry.storId === shown && entry.snapshot.storId === shown) ?? null;
  if (!place) return none;
  // The row's revision is of the storage's last save, not of the character now.
  const window = kafraSnapshot({charId, accountId, state, live, model, service: {batchMax: body.batchMax ?? 50},
    storageRow: {generation: place.storageGeneration, updatedAt: Date.now(), snapshot: {...place.snapshot, storId: 0}, revision: body.revision, available: true, activeCommandId: ''}});
  const pages = paged ? body.pages : places.map(({storId, snapshot}) => [storId, snapshot.usedSlots, snapshot.capacity]);
  return window.consistent ? {...window, storId: shown, paged, view, pages: pages.map(([storId, usedSlots, capacity]) => ({storId, usedSlots, capacity}))} : none;
}

// Exactly Native's strict payloads (persistent_agent_commands.json portable_open / portable_transact); null = refused here. A list is 100 rows at most and fits the request limit
// (8,192 bytes): a row is its slot, item and amount, and `own` where the player saw a piece with an identity; the server adds that identity (100 pieces of equipment with
// theirs were 40 KB, 12/25). content: {body, view} of now; a row of another content is not sent: MOVED.
export const PORTABLE_MOVED = 'STALE_INVENTORY_GENERATION', PORTABLE_LINES_MAX = 100;
const whole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
export function portablePayload(action, body, content = null) {
  if (action === 'portable_open') return !PORTABLE_KINDS.includes(body.serviceKind) || body.storId !== undefined && (body.serviceKind !== 'KAFRA' || !whole(body.storId, 0, 8)) ? null
    : {serviceKind: body.serviceKind, ...(body.storId === undefined ? {} : {storId: body.storId, ...(body.bag === false ? {bag: false} : {})})}; // one page; without the bag when only the page changes
  const {operation, storId, inputs, itemId, quantity} = body, line = (id, n) => whole(id, 1, 0xffffffff) && whole(n, 1, 30000);
  const list = Array.isArray(inputs) && inputs.length >= 1 && inputs.length <= PORTABLE_LINES_MAX;
  if (operation === 'BUY') {
    if (itemId === undefined && list) return inputs.every(input => line(input?.itemId, input?.quantity)) ? {operation, inputs: inputs.map(input => ({itemId: input.itemId, quantity: input.quantity}))} : null;
    return line(itemId, quantity) ? {operation, itemId, quantity} : null;
  }
  const storage = operation === 'DEPOSIT' || operation === 'WITHDRAW', slot = operation === 'WITHDRAW' ? 'storageIndex' : 'inventoryIndex';
  if (!storage && operation !== 'SELL' || storage && !whole(storId, 0, 8) || !list ||
      new Set(inputs.map(input => input?.[slot])).size !== inputs.length ||
      !inputs.every(input => whole(input?.[slot], 0, 9999) && line(input.itemId, input.quantity) &&
        (input.itemIdentity === undefined || validItemIdentity(input.itemIdentity) && input.itemIdentity.itemId === input.itemId))) return null;
  const rows = new Map();
  if (inputs.some(input => input.own)) {
    if (!content?.view || content.view !== body.view) return {moved: true};
    const from = operation === 'WITHDRAW' ? content.body.storages?.find(place => place?.storId === storId)?.snapshot?.entries : content.body.inventory;
    for (const row of from ?? []) rows.set(row[slot], row);
  }
  const lines = [];
  for (const input of inputs) {
    const row = input.own && rows.get(input[slot]), itemIdentity = input.own ? row?.itemId === input.itemId && row.itemIdentity : input.itemIdentity;
    if (itemIdentity === false || input.own && !validItemIdentity(itemIdentity)) return {moved: true};
    lines.push({[slot]: input[slot], itemId: input.itemId, quantity: input.quantity, ...(itemIdentity === undefined ? {} : {itemIdentity})});
  }
  return {operation, ...(storage ? {storId} : {}), inputs: lines};
}
