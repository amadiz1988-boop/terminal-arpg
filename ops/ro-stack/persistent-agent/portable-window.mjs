// The portable storage and shop (Native portable_open / portable_transact): the window's content is the last snapshot Native pushed for it, handed out in the shapes of the
// World Tree windows. The character may be hunting, so its revision and bag have moved on since: nothing is compared with the push mirror here (service-snapshots.mjs
// current() does that for the World Tree). The page lays its own live bag over these rows and Native checks every slot of a command again.
import {kafraSnapshot, validItemIdentity} from '../dashboard/kafra-contract.mjs';
import {merchantSnapshot} from '../dashboard/merchant-contract.mjs';
import {kafraSnapshotRows, snapshotLiveRow, snapshotMerchantRow, snapshotReadModel} from './service-snapshots.mjs';

export const PORTABLE_KINDS = Object.freeze(['KAFRA', 'MERCHANT']);

export function portableWindow(body, {charId, accountId}) {
  const none = {charId, accountId, available: false, consistent: false};
  if (body?.charId !== charId || body.accountId !== accountId || !body.status || !body.character) return none;
  const row = snapshotLiveRow(body, 0), live = {...row, fresh: true}, model = snapshotReadModel(body, true);
  const state = {charId, accountId, revision: body.revision, agentEnabled: true, controlOwner: row.controlOwner, ownershipState: row.ownershipState, agentMode: 'PERSISTENT_IDLE'};
  if (body.serviceKind === 'MERCHANT') {
    const window = merchantSnapshot({charId, accountId, state, live, model, catalogRow: snapshotMerchantRow(body)});
    return window.consistent ? {...window, accountId, inventory: model.inventory} : none; // with the identities: an unstackable item is named by its own
  }
  const rows = body.serviceKind === 'KAFRA' ? kafraSnapshotRows(body) : null;
  if (!rows) return none;
  // The row's revision is of the storage's last save, not of the character now.
  const window = kafraSnapshot({charId, accountId, state, live, model, service: {batchMax: 50}, extensionRows: rows.extensionRows,
    storageRow: {...rows.storageRow, revision: body.revision, available: true, activeCommandId: ''}});
  return window.consistent ? window : none;
}

// Exactly Native's strict payloads (persistent_agent_commands.json portable_open / portable_transact); null = refused here.
const whole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
export function portablePayload(action, body) {
  if (action === 'portable_open') return PORTABLE_KINDS.includes(body.serviceKind) ? {serviceKind: body.serviceKind} : null;
  const {operation, storId, inputs, itemId, quantity} = body, line = (id, n) => whole(id, 1, 0xffffffff) && whole(n, 1, 30000);
  if (operation === 'BUY') return line(itemId, quantity) ? {operation, itemId, quantity} : null;
  const storage = operation === 'DEPOSIT' || operation === 'WITHDRAW', slot = operation === 'WITHDRAW' ? 'storageIndex' : 'inventoryIndex';
  if (!storage && operation !== 'SELL' || storage && !whole(storId, 0, 8) || !Array.isArray(inputs) || inputs.length < 1 || inputs.length > 50 ||
      new Set(inputs.map(input => input?.[slot])).size !== inputs.length ||
      !inputs.every(input => whole(input?.[slot], 0, 9999) && line(input.itemId, input.quantity) &&
        (input.itemIdentity === undefined || validItemIdentity(input.itemIdentity) && input.itemIdentity.itemId === input.itemId))) return null;
  return {operation, ...(storage ? {storId} : {}), inputs: inputs.map(input => ({[slot]: input[slot], itemId: input.itemId, quantity: input.quantity,
    ...(input.itemIdentity === undefined ? {} : {itemIdentity: input.itemIdentity})}))};
}
