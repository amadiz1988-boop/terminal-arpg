// 上鎖 (user, 12/24): the star on one bag slot = rAthena's favorite, set by Native's item_lock. The state shown is the pushed slot's `fv`; a server that sends no fv has no
// star key. Until the answer the key shows what was asked for. setItemLock resolves to '' (done or the character changed) or the reason it was refused.
export async function setItemLock(item, locked) {
  const meta = characterCommandMeta('inventory'), charId = meta.characterId, {commandId} = meta, scope = appCommandScope(charId), bus = globalThis.StateDelta;
  const settled = bus.settleItemCommand({commandId, charId, isCurrent: scope.isCurrent, signal: scope.signal});
  api('/api/item-action', {method: 'POST', command: true, ...scope, headers: {'content-type': 'application/json'},
    body: JSON.stringify({action: 'lock', locked, itemId: item.itemId, inventoryIndex: item.inventoryIndex, ...meta})})
    .then(posted => { if (scope.isCurrent() && !bus.commands.isTerminal(bus.commands.latest(commandId, charId))) deliverAppCommand(posted, commandId, charId); },
      error => { if (scope.isCurrent()) rejectAppCommand(error, commandId, charId); });
  const {rejected} = await settled;
  return rejected ? bus.itemRefusalText(rejected) : '';
}

// The merchant's snapshot rows have no fv and no category until the first pushed bag: the page's own bag has both. Without either word on the category the row stays without one,
// and is asked about before a sale (bag-junk.mjs isValuable).
export function withLock(row) {
  if (row.fv !== undefined && row.category) return row;
  const own = typeof lastState !== 'undefined' && lastState?.inventory?.find(item => item.inventoryIndex === row.inventoryIndex && item.itemId === row.itemId), fv = row.fv ?? (own || {}).fv;
  const category = row.category ?? (own || {}).category ?? globalThis.roAssetResolver?.resolveItemAsset?.(row)?.category;
  return {...row, ...(fv === undefined ? {} : {fv}), ...(category ? {category} : {})};
}

// The same key in 道具說明 (player-items.js openCardArtPreview).
globalThis.paintItemLockKey = item => {
  const key = document.querySelector('#cardArtPreviewLock'); if (!key) return;
  let locked = Boolean(Number(item?.fv));
  const paint = () => { key.textContent = locked ? '★ 已上鎖' : '☆ 上鎖'; key.title = locked ? '點一下解鎖' : '上鎖的不會被賣掉'; key.setAttribute('aria-pressed', String(locked)); };
  key.classList.toggle('hidden', item?.fv === undefined || !Number.isInteger(item.inventoryIndex)); key.disabled = false; paint();
  key.onclick = async () => {
    locked = !locked; key.disabled = true; paint();
    const reason = await setItemLock(item, locked); if (item !== shown) return; // another item is open now
    if (reason) { locked = !locked; paint(); const note = document.querySelector('#cardArtPreviewMeta'); note.textContent = reason; note.hidden = false; }
    key.disabled = false;
  };
  shown = item;
};
let shown = null;
