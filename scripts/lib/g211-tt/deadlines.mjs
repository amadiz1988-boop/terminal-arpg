// G8L-211 TT: legacy deadlines (plan audit Top10 #1, control ruling 1). Every legacy REASON has its own deadline = the due date of
// the pack that removes it (REASON_OWNER; `waits-native` follows the row's own pack); a row's `until` = the LATEST of its own pack and
// the packs of its reasons. A deadline earlier than a pack that can clear the reason is a deadlock (the date comes, the row turns red,
// nobody can make it green), so it is refused here instead of being found on the day. Pure functions over the table data they are given:
// rules = { packageDue: { pack: { due, extendedBy? } }, reasonOwner: { reason: pack } }.
import { mutant } from './mutant.mjs';

export const dueOf = (rules, pack) => rules.packageDue?.[pack]?.due ?? null;

// [[pack, reason]]: the row's own pack first (reason 'row'), then each legacy reason with its pack (the row can override a reason's pack).
export function ownerPacksOf(row, rules) {
  const packs = [[row.owner, 'row']];
  for (const reason of row.legacy ?? []) {
    const pack = row.reasonOwner?.[reason] ?? (reason === 'waits-native' ? row.owner : rules.reasonOwner?.[reason]);
    packs.push([pack, reason]);
  }
  return packs;
}

// The date the row has to carry: the latest due date among its packs. Unknown packs are reported by checkRowDeadline, not here.
export function requiredUntil(row, rules) {
  let best = { until: null, pack: null, reason: null };
  for (const [pack, reason] of ownerPacksOf(row, rules)) {
    const due = dueOf(rules, pack);
    if (due !== null && (best.until === null || due > best.until)) best = { until: due, pack, reason };
  }
  return best;
}

export function checkRowDeadline(row, rules) {
  if (row.status !== 'legacy') return [];
  const failures = [];
  const packs = ownerPacksOf(row, rules);
  for (const [pack, reason] of packs) if (dueOf(rules, pack) === null) failures.push(`ROW_OWNER_UNKNOWN:${row.id} ${reason === 'row' ? 'owner' : `reason ${reason}`} names pack "${pack}" which has no PACKAGE_DUE`);
  const overrides = Object.keys(row.reasonOwner ?? {});
  for (const reason of overrides) if (!(row.legacy ?? []).includes(reason)) failures.push(`ROW_REASONOWNER_STRAY:${row.id} reasonOwner names ${reason}, which the row does not carry`);
  if (overrides.length && !String(row.why ?? '').trim()) failures.push(`ROW_WHY_MISSING:${row.id} reasonOwner overrides need a why`);
  if (failures.some(line => line.startsWith('ROW_OWNER_UNKNOWN:')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(row.until ?? ''))) return failures;
  const need = requiredUntil(row, rules);
  if (!mutant('M24')) {
    for (const [pack, reason] of packs) {
      const due = dueOf(rules, pack);
      if (row.until < due) failures.push(`ROW_UNTIL_BEFORE_OWNER:${row.id} until=${row.until} is before ${pack} (${reason === 'row' ? 'row owner' : reason}) due ${due}: the row would expire before the pack that can clear it`);
    }
  }
  if (!mutant('M25') && row.until > need.until && !failures.some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:')))
    failures.push(`ROW_UNTIL_AFTER_OWNERS:${row.id} until=${row.until} is later than the last owner pack (${need.pack}, ${need.reason}) due ${need.until}: until is the latest owner due, no slack`);
  return failures;
}

// Field/code groups and pending files carry an owner too: their date may not be earlier than that pack (slack is allowed there).
export function checkGroupDeadline(group, rules) {
  if (mutant('M35')) return [];
  const label = group.scope ?? group.file ?? group.key ?? '?';
  if (!group.owner) return [];
  const due = dueOf(rules, group.owner);
  if (due === null) return [`ROW_OWNER_UNKNOWN:${label} owner "${group.owner}" has no PACKAGE_DUE`];
  return group.until && group.until < due ? [`ROW_UNTIL_BEFORE_OWNER:${label} until=${group.until} is before ${group.owner} due ${due}`] : [];
}

// The rows that would be red with LEGACY_EXPIRED on `day`, each with the packs that were supposed to clear it.
export function expiredOn(day, rows, rules) {
  return rows.filter(row => row.status === 'legacy' && row.until < day).map(row => ({ id: row.id, until: row.until, packs: ownerPacksOf(row, rules) }));
}
