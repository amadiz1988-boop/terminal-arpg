// World Tree handler item_exchange (template priced-command-service@1).
// The player gives an exact quantity of one configured input item plus the configured
// Zeny fee. Native validates and decides the granted item; the Web never names it.
const int = (x, min = 0) => Number.isSafeInteger(x) && x >= min;
export const HANDLER = Object.freeze({id: 'item_exchange', action: 'service_item_exchange', operation: 'ITEM_EXCHANGE',
  status: 'READY', selectionKeys: Object.freeze(['inputs'])});
const PARAM_KEYS = ['inputItemId', 'inputQuantity', 'rewardNote'];

export function validateParams(p) {
  if (!p || typeof p !== 'object' || Object.keys(p).some(k => !PARAM_KEYS.includes(k)) ||
      !int(p.inputItemId, 1) || !int(p.inputQuantity, 1) || p.inputQuantity > 100 ||
      (p.rewardNote !== undefined && (typeof p.rewardNote !== 'string' || p.rewardNote.length > 64)))
    throw Error('ITEM_EXCHANGE_PARAMS_INVALID');
}

export function project(model, params) {
  const rows = model.inventory.filter(r => r.itemId === params.inputItemId && int(r.amount, 1) && r.equipMask === 0)
    .map(r => ({inventoryIndex: r.inventoryIndex, itemId: r.itemId, amount: r.amount}));
  return {inputItemId: params.inputItemId, inputQuantity: params.inputQuantity, rows,
    owned: rows.reduce((n, r) => n + r.amount, 0)};
}

// Lowest inventory index first; a deterministic default selection for the UI.
export function allocate(options) {
  let need = options.inputQuantity; const inputs = [];
  for (const r of [...options.rows].sort((a, b) => a.inventoryIndex - b.inventoryIndex)) {
    if (need <= 0) break;
    const quantity = Math.min(need, r.amount); need -= quantity;
    inputs.push({inventoryIndex: r.inventoryIndex, itemId: r.itemId, quantity});
  }
  return need === 0 ? inputs : null;
}

export function buildSelection(snapshot, selection, params) {
  const options = snapshot.options, lines = selection?.inputs;
  if (options.owned < params.inputQuantity) throw Error('ITEM_INSUFFICIENT');
  if (!Array.isArray(lines) || !lines.length || lines.length > 10) throw Error('SERVICE_SELECTION_STALE');
  const seen = new Set(); let total = 0;
  const inputs = lines.map(line => {
    if (!line || Object.keys(line).some(k => !['inventoryIndex', 'itemId', 'quantity'].includes(k))) throw Error('SERVICE_SELECTION_STALE');
    const row = options.rows.find(r => r.inventoryIndex === line.inventoryIndex && r.itemId === line.itemId);
    if (!row || seen.has(row.inventoryIndex) || !int(line.quantity, 1) || line.quantity > row.amount) throw Error('SERVICE_SELECTION_STALE');
    seen.add(row.inventoryIndex); total += line.quantity;
    return {inventoryIndex: row.inventoryIndex, itemId: row.itemId, quantity: line.quantity};
  });
  if (total !== params.inputQuantity) throw Error('SERVICE_SELECTION_STALE');
  return {inputs};
}

const lineOk = l => l && int(l.inventoryIndex) && int(l.itemId, 1) && int(l.quantity, 1);
export function parseReceipt(v, params) {
  return int(v.resultItemId, 1) && int(v.resultAmount, 1) && Array.isArray(v.inputs) && v.inputs.length > 0 &&
    v.inputs.every(l => lineOk(l) && l.itemId === params.inputItemId) &&
    v.inputs.reduce((n, l) => n + l.quantity, 0) === params.inputQuantity;
}
export function receiptMatches(receipt, pending) {
  return receipt.inputs.length === pending.inputs.length && receipt.inputs.every((l, i) =>
    l.inventoryIndex === pending.inputs[i].inventoryIndex && l.itemId === pending.inputs[i].itemId && l.quantity === pending.inputs[i].quantity);
}
export function readbackReady(snapshot, receipt) {
  return snapshot.inventory.some(r => r.itemId === receipt.resultItemId && int(r.amount, 1));
}
