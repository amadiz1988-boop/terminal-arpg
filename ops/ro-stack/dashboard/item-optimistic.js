// G8L-201: optimistic inventory projection for use/equip/unequip while the server confirms.
// Projections are idempotent against the pre-action snapshot, so re-applying them to a fresh
// server inventory never double-counts; callers keep their own rollback snapshot.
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
  // G8L-211 W-LOOK (costume paperdoll v5 §3.2.4-8): a confirmed equip/unequip changes only that one worn entry of the
  // model. matches(entry) finds the confirmed item; entry is its new worn row (null: taken off). Putting it on also takes
  // off what was worn at an overlapping position (rAthena unequips it). Every other row stays as it was, so an optimistic
  // row of another command still in flight never enters the model.
  function confirmEquipment(equipment, matches, entry) {
    const rest = (Array.isArray(equipment) ? equipment : []).filter((item) => !matches(item));
    if (!entry) return rest;
    const mask = Number(entry.equipMask || 0);
    return [...rest.filter((item) => (Number(item.equipMask || 0) & mask) === 0), entry];
  }
  global.GhostIslandItemOptimistic = Object.freeze({ project, confirmEquipment });
})(globalThis);
