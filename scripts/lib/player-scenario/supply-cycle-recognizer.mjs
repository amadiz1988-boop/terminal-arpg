// Observation only. A Native return confirms service completion, while a
// purchase receipt and TEST_PLAYER Browser acceptance still need separate proof.
export function supplyCycleFlags(events = []) {
  const startIndex = events.findLastIndex(e =>
    e.name === 'SUPPLY_STARTED' || e.name === 'M1_FARM_SUPPLY_ACCEPTED');
  const cycle = startIndex < 0 ? [] : events.slice(startIndex);
  const returnIndex = cycle.findLastIndex(e => e.name === 'SUPPLY_RETURN_TELEPORT_CONFIRMED');
  const blocked = cycle.some(e => ['SUPPLY_BLOCKED', 'M1_SUPPLY_BLOCKED', 'SUPPLY_RETURN_BLOCKED'].includes(e.name));
  const returned = !blocked && returnIndex > 0;
  const afterReturn = returned ? cycle.slice(returnIndex + 1) : [];
  const targets = new Set();
  const attacks = new Set();
  let hits = 0;
  for (const e of afterReturn) {
    if (e.name === 'AUTO_FARM_TARGET' && Number.isSafeInteger(e.targetId) && e.targetId > 0)
      targets.add(e.targetId);
    if (e.name === 'AUTO_FARM_ATTACK' && targets.has(e.targetId)) attacks.add(e.targetId);
    if (e.name === 'AUTO_FARM_HIT' && attacks.has(e.targetId) &&
        Number.isFinite(e.hpBefore) && Number.isFinite(e.hpAfter) && e.hpBefore > e.hpAfter &&
        Number.isFinite(e.damage) && e.damage === e.hpBefore - e.hpAfter) hits++;
  }
  return {supplyStarted: startIndex >= 0, supplyComplete: returned &&
    (cycle[0].name === 'M1_FARM_SUPPLY_ACCEPTED' ||
     cycle.slice(1, returnIndex).some(e => e.name === 'SUPPLY_COMPLETE')),
    returned, blocked, hits, targets: targets.size, attacks: attacks.size};
}

export function supplyCycleFlagsForLines(lines, charId) {
  if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('INVALID_CHARACTER');
  const events = [];
  for (const line of lines) {
    const match = String(line).match(/PersistentAgent: ([A-Z][A-Z0-9_]+)\b(.*)$/);
    if (!match || !new RegExp('\\bcid=' + charId + '\\b').test(match[2])) continue;
    const target = match[2].match(/\btarget=(\d+)\b/);
    const hp = match[2].match(/\bhp=(\d+)->(\d+)\b/);
    const damage = match[2].match(/\bdamage=(\d+)\b/);
    events.push({name: match[1], targetId: target ? Number(target[1]) : null,
      hpBefore: hp ? Number(hp[1]) : null, hpAfter: hp ? Number(hp[2]) : null,
      damage: damage ? Number(damage[1]) : null});
  }
  return supplyCycleFlags(events);
}
