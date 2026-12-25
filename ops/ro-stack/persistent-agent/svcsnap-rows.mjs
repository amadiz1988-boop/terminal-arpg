// The item rows of a service snapshot, as Native sends them: one short array per slot (persistent_agent_export.cpp compact_item_row), what is zero at its end left out. One full
// storage page (600 slots) and the bag, every piece refined, with 4 cards, 5 options and a unique id, then fit the 32 parts of one snapshot (188,160 bytes); as objects 407 real
// ones did not (150075, 12/25). Put back here, once, in the shape every window reads; the keys in Native's order (the auction compares the text). Rows that are objects (an older
// Native) stay as they are. An array this cannot read makes the snapshot lost, never half.
export const SVCSNAP_BYTES_MAX = 32 * 5880; // persistent_agent_notify.hpp svcsnap_parts_max x svcsnap_chunk_bytes
const FIELDS = 16;
const whole = value => Number.isSafeInteger(value) && value >= 0;

export function itemRow(row, slot) {
  if (!Array.isArray(row)) return row;
  const [index, itemId, amount, internalId = 0, uniqueId = '0', equip = 0, identify = 0, refine = 0, attribute = 0, cards, options, expireTime = 0, favorite = 0, bound = 0, equipSwitch = 0, enchantGrade = 0] = row;
  if (row.length < 3 || row.length > FIELDS || ![index, itemId, amount, internalId, equip, identify, refine, attribute, expireTime, favorite, bound, equipSwitch, enchantGrade].every(whole) ||
      (cards && !(Array.isArray(cards) && cards.length <= 4)) || (options && !(Array.isArray(options) && options.length <= 5))) throw Error('SVCSNAP_ROW_INVALID');
  const itemIdentity = {attribute, bound, cards: Array.from({length: 4}, (_, i) => cards?.[i] ?? 0), enchantGrade, equip, equipSwitch, expireTime, favorite, identify, internalId, itemId,
    options: Array.from({length: 5}, (_, i) => { const [id = 0, value = 0, param = 0] = options?.[i] || []; return {id, param, value}; }), refine, uniqueId: String(uniqueId)};
  if (slot === 'storageIndex') return {amount, itemId, itemIdentity, storageIndex: index};
  return {amount, cardIds: [...itemIdentity.cards], equipMask: equip, identified: identify !== 0, inventoryIndex: index, itemId, itemIdentity, refine};
}

export function expandServiceBody(body) {
  if (Array.isArray(body.inventory)) body.inventory = body.inventory.map(row => itemRow(row, 'inventoryIndex'));
  for (const place of Array.isArray(body.storages) ? body.storages : [])
    if (Array.isArray(place?.snapshot?.entries)) place.snapshot.entries = place.snapshot.entries.map(row => itemRow(row, 'storageIndex'));
  return body;
}
