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
  global.GhostIslandItemOptimistic = Object.freeze({ project });
})(globalThis);
