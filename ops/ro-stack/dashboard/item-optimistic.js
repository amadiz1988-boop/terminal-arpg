// G8L-201: optimistic inventory projection for use/equip/unequip while the server confirms.
// Projections are idempotent against the pre-action snapshot, so re-applying them to a fresh
// server inventory never double-counts. A refused action only drops its projection (no snapshot is restored).
(function (global) {
  'use strict';
  function projectItem(item, pending) {
    if (pending.action === 'equip')
      return { ...item, equipped: true, equipMask: Number(item.equipMask || item.equipTarget || 0) };
    if (pending.action === 'unequip') return { ...item, equipped: false, equipMask: 0 };
    if (pending.action !== 'use' || pending.keepAmount) return item;
    const amount = Math.min(Number(item.amount), Number(pending.beforeAmount) - 1);
    return amount > 0 ? { ...item, amount } : null;
  }
  function project(items, pendingActions) {
    const pending = [...(pendingActions ?? [])];
    if (!Array.isArray(items) || !pending.length) return items;
    return items.flatMap((item) => {
      let next = item;
      for (const entry of pending) if (next && entry.matches(item)) next = projectItem(next, entry);
      return next ? [next] : [];
    });
  }
  // G8L-211 W2 fix5 (審查 MAJOR-2): a confirmed action changes only its own slot of the pushed base inventory: the pushed entry
  // (after) when that slot's push arrived, otherwise the action's own projection (a CONFIRMED row ahead of the slot's push), and a
  // card or a used-up stack leaves the bag. Other pending actions are never written into the base, so a later refusal of one of
  // them withdraws only its projection. generation (P-EQUIP) is the pushed bag generation, stamped on every slot.
  function confirmSlot(items, matches, after, generation, pending = null) {
    const base = (Array.isArray(items) ? items : []).map((item) =>
      Number.isInteger(generation) ? { ...item, inventoryGeneration: generation } : item);
    return base.flatMap((item) => {
      if (!matches(item)) return [item];
      if (after) return [{ ...item, amount: Number(after.amount), equipped: Boolean(after.equipped), equipMask: Number(after.equipMask ?? 0),
        equipTarget: Number(after.equipTarget ?? item.equipTarget ?? 0) }];
      const next = pending && pending.action !== 'card' ? projectItem(item, pending) : null;
      return next ? [next] : [];
    });
  }
  global.GhostIslandItemOptimistic = Object.freeze({ project, confirmSlot });
})(globalThis);
