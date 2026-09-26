// Presentation boundary only. No Native request schema or endpoint is invented.
// A production adapter must wait for the D-owned transaction contract.
export const unavailableRefineAdapter = Object.freeze({
  available: false,
  read: async () => ({ items: [], inventoryGeneration: 0, zeny: null }),
});

function identity(item, generation) {
  if (!Number.isSafeInteger(item?.inventoryIndex) || item.inventoryIndex < 0 ||
      !Number.isSafeInteger(item?.itemId) || item.itemId <= 0 ||
      !Number.isSafeInteger(generation) || generation <= 0)
    throw new Error('INVALID_ITEM_IDENTITY');
  return Object.freeze({ inventoryIndex: item.inventoryIndex, itemId: item.itemId,
    inventoryGeneration: generation });
}

export function createRefineSession(adapter = unavailableRefineAdapter) {
  let snapshot = { items: [], inventoryGeneration: 0, zeny: null };
  let pending = false, disposed = false, uncertain = false;
  async function refresh() {
    const value = await adapter.read();
    if (disposed) throw new Error('CLOSED');
    if (!Array.isArray(value?.items) || !Number.isSafeInteger(value.inventoryGeneration))
      throw new Error('INVALID_READBACK');
    for (const item of value.items) identity(item, value.inventoryGeneration);
    snapshot = structuredClone(value);
    return structuredClone(snapshot);
  }
  return {
    get pending() { return pending; },
    get available() { return adapter.available === true && !disposed && !uncertain; },
    refresh,
    select(item) { return identity(item, snapshot.inventoryGeneration); },
    dispose() { disposed = true; },
    async submit(selection) {
      if (disposed || pending || uncertain || adapter.available !== true)
        return { state: 'BLOCKED', reason: '精煉服務尚未就緒，請稍後重新開啟。' };
      const selected = snapshot.items.find(item => item.itemId === selection?.itemId &&
        item.inventoryIndex === selection.inventoryIndex);
      if (!selected || selection.inventoryGeneration !== snapshot.inventoryGeneration)
        return { state: 'REJECTED', reason: '裝備資料已更新，請重新選擇。' };
      const observed = identity(selected, snapshot.inventoryGeneration);
      pending = true;
      try {
        // Test adapter seam, deliberately not a production wire contract.
        const result = await adapter.execute(observed);
        if (disposed) return { state: 'CLOSED' };
        if (result?.state === 'REJECTED' || result?.state === 'BLOCKED') {
          const after = await refresh();
          return { state: result.state, snapshot: after, reason: String(result.reason ?? '精煉要求未執行。') };
        }
        if (result?.state !== 'EXECUTED' || ![0, 1, 2, 3].includes(result.refineResult))
          throw new Error('RESULT_UNCONFIRMED');
        const after = await refresh();
        // Require a fresh snapshot in this blocked candidate. D must define
        // receipt/revision proof for any legal outcome with unchanged generation.
        if (after.inventoryGeneration <= observed.inventoryGeneration)
          throw new Error('READBACK_STALE');
        return { state: 'EXECUTED', refineResult: result.refineResult, snapshot: after,
          item: after.items.find(item => item.inventoryIndex === observed.inventoryIndex &&
            item.itemId === observed.itemId) ?? null };
      } catch {
        // Never retry an ambiguous mutation, including after readback failure.
        uncertain = true;
        return { state: 'UNKNOWN', reason: '結果尚未確認，請重新開啟並核對裝備。' };
      } finally {
        pending = false;
      }
    },
  };
}
