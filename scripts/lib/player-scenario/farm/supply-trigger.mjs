// G8L-93 AUTO_FARM Supply trigger evidence.
//
// Product rule (canonical-m1-world-travel-supply-ui-v1.md, "AUTO_FARM 補給觸發"):
// - The Butterfly Wing is a built-in capability of the Supply journey. It is
//   always available, never consumed and weightless. A state without a
//   Butterfly Wing does not exist.
// - Once SUPPLY_REQUIRED is true the character stops new combat, uses the
//   Butterfly Wing to reach its Saved Town, completes Supply, returns to the
//   original farm map and resumes AUTO_FARM.
// - A character never keeps fighting until death because it has no potions.
// - Red-potion Supply cannot be disabled; it starts on the first authoritative
//   decision cycle (SUPPLY_TRIGGER_INITIAL_DELAY = 0), including at low HP.
// There is no "Supply can be switched off", "missing Butterfly Wing", "safe
// retreat" or "GOAL_BLOCKED instead of Supply" branch; a checker must not
// invent one.
//
// Two distinct reasons (persistent_agent_m1_supply_policy.hpp):
// - RED_POTION_SUPPLY = SUPPLY_REQUIRED: a buy rule's authoritative count is
//   < minAmount (and < maxAmount). This is the only Supply trigger.
// - INVENTORY_MAINTENANCE (「自動背包整理」, never SUPPLY_REQUIRED): weight
//   percent >= weightTriggerPercent or used slots >= inventorySlotTrigger, with
//   a disposable item and an enabled storage/sell service.

export const SUPPLY_PRODUCT_RULE = Object.freeze({
  butterflyWing: Object.freeze({ itemId: 602, builtIn: true, availability: 'ALWAYS', consumption: 0,
    weight: 'N/A', inventoryRequirement: 'N/A' }),
  playerCanDisableSupply: false,
  initialDelayMs: 0,
  onRequired: Object.freeze(['STOP_NEW_COMBAT', 'BUTTERFLY_WING', 'SAVED_TOWN', 'SUPPLY', 'RETURN_TO_FARM_MAP', 'RESUME_AUTO_FARM']),
  forbiddenBranches: Object.freeze(['SUPPLY_DISABLED', 'NO_BUTTERFLY_WING', 'SAFE_RETREAT',
    'GOAL_BLOCKED_INSTEAD_OF_SUPPLY', 'FIGHT_UNTIL_DEATH']),
});

// Live acceptance matrix for the dedicated character (run after deployment).
export const SUPPLY_LIVE_MATRIX = Object.freeze([
  { id: 'A', potion: 21, expect: 'CONTINUE_FARM' },
  { id: 'B', potion: 20, expect: 'CONTINUE_FARM' },
  { id: 'C', potion: 19, expect: 'SUPPLY_NOW_NO_NEW_TARGET' },
  { id: 'D', potion: 0, expect: 'BUTTERFLY_WING_SUPPLY_TO_MAX_RETURN_RESUME' },
  { id: 'E', potion: 0, lowHp: true, expect: 'SUPPLY_NOW_NO_DELAY_NO_TARGET' },
  { id: 'F', potion: 0, expect: 'RETURN_ORIGINAL_MAP_REAL_TARGET_REAL_HIT' },
]);

const OK = 'PASS';
const BAD = 'FAIL';
const NA = 'N/A';
const row = (id, status, value, expected, detail = null) => ({ id, status, value, expected, detail });

// RED_POTION_SUPPLY oracle for one authoritative inventory reading. It never
// reads the Butterfly Wing count, weight or slots.
export function expectedSupplyRequired(policy, reading = {}) {
  const due = [];
  if (!policy || typeof policy !== 'object') return { available: false, required: null, due };
  const count = (itemId) => Number(reading.items?.[itemId] ?? reading.items?.[String(itemId)] ?? 0);
  for (const rule of policy.buyRules ?? []) {
    const current = count(rule.itemId);
    if (current < rule.minAmount && current < rule.maxAmount)
      due.push({ trigger: 'BUY_RULE', itemId: rule.itemId, current, minAmount: rule.minAmount });
  }
  return { available: true, required: due.length > 0, due };
}

// INVENTORY_MAINTENANCE oracle. Separate from Supply; never sets SUPPLY_REQUIRED.
export function expectedInventoryMaintenance(policy, reading = {}) {
  if (!policy || typeof policy !== 'object') return { available: false, reason: null };
  if (reading.disposable !== true || !(policy.storageEnabled || policy.sellEnabled))
    return { available: true, reason: null };
  if (Number.isFinite(reading.weightPercent) && policy.weightTriggerPercent > 0 &&
      reading.weightPercent >= policy.weightTriggerPercent)
    return { available: true, reason: 'INVENTORY_WEIGHT' };
  if (Number.isFinite(reading.usedSlots) && policy.inventorySlotTrigger > 0 &&
      reading.usedSlots >= policy.inventorySlotTrigger)
    return { available: true, reason: 'INVENTORY_SLOTS' };
  return { available: true, reason: null };
}

// The projected policy must keep the consumable trigger armed.
export function supplyPolicyProjection(policy) {
  if (!policy) return row('SUPPLY_POLICY_MANDATORY', NA, null, 'enabled && buyEnabled', 'SUPPLY_POLICY_NOT_SUPPLIED');
  const ok = policy.enabled === true && policy.buyEnabled === true && (policy.buyRules ?? []).length > 0;
  return row('SUPPLY_POLICY_MANDATORY', ok ? OK : BAD,
    { enabled: policy.enabled, buyEnabled: policy.buyEnabled, buyRules: (policy.buyRules ?? []).length },
    'enabled && buyEnabled', ok ? null : 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD');
}

const TARGET_NAMES = new Set(['AUTO_FARM_TARGET', 'POST_SUPPLY_TARGET']);
const COMBAT_NAMES = new Set(['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK', 'AUTO_FARM_HIT', 'POST_SUPPLY_TARGET',
  'POST_SUPPLY_ATTACK', 'POST_SUPPLY_HIT', 'POST_DEATH_ATTACK', 'POST_DEATH_HIT', 'POST_RELOCATION_ATTACK',
  'POST_RELOCATION_HIT']);
const RETURN_NAMES = new Set(['M1_FARM_SWITCH_CONFIRMED', 'SUPPLY_RETURN_TELEPORT_CONFIRMED']);
const DEATH_NAMES = new Set(['DEAD_ENTER', 'IDLE_DEATH_ENTER']);
// Blocks that end a due Supply before the Butterfly Wing leg started.
const PRE_WING_CAUSES = new Set(['SUPPLY_SERVICE_UNAVAILABLE', 'SUPPLY_SERVICE_DISABLED',
  'SAVED_TOWN_ARRIVAL_OR_SERVICE_ROUTE_FAILED', 'SUPPLY_POLICY_UNAVAILABLE', 'SUPPLY_INTENT_PERSIST_FAILED',
  'SUPPLY_HOME_REQUIRED', 'SAVED_TOWN_SERVICE_UNAVAILABLE']);

function blockCause(event) {
  return event.fields?.cause ?? event.reason ?? null;
}

// Journeys of the M1 maintenance owner: ACCEPTED (logged after the Saved Town
// arrival) -> services -> RETURN confirmation. Retries stay in one cycle. kind
// is SUPPLY when a buy rule was due, else INVENTORY_MAINTENANCE.
export function m1SupplyCycles(events = []) {
  const cycles = [];
  let open = null;
  for (const event of events) {
    if (event.name === 'M1_FARM_SUPPLY_ACCEPTED') {
      if (!open) {
        const supply = event.fields?.supply ?? null;
        open = { acceptedIndex: event.index, acceptedAt: event.observedAt ?? null,
          kind: supply && supply !== 'NONE' ? 'SUPPLY' : 'INVENTORY_MAINTENANCE',
          reason: event.reason ?? null, supply,
          maintenance: event.fields?.maintenance ?? null, attempts: 0, blocks: [], returnedIndex: null,
          combatBeforeReturn: [], deathIndex: null };
        cycles.push(open);
      }
      open.attempts += 1;
      continue;
    }
    if (!open) continue;
    if (event.name === 'M1_FARM_SWITCH_BLOCKED') open.blocks.push({ index: event.index, cause: blockCause(event) });
    else if (COMBAT_NAMES.has(event.name)) open.combatBeforeReturn.push({ index: event.index, name: event.name });
    else if (DEATH_NAMES.has(event.name)) open.deathIndex ??= event.index;
    else if (RETURN_NAMES.has(event.name)) { open.returnedIndex = event.index; open = null; }
    else if (event.name === 'AUTO_FARM_STOPPED') open = null;
  }
  return cycles;
}

const ATTACK_START_NAMES = new Set(['AUTO_FARM_ATTACK', 'POST_SUPPLY_ATTACK', 'POST_DEATH_ATTACK', 'POST_RELOCATION_ATTACK']);

// Windows in which Native itself reported red-potion Supply as due. Ends at a
// return confirmation, an explicit stop or a new farm start.
function dueWindows(events = []) {
  const windows = [];
  let open = null;
  for (const event of events) {
    const supply = event.fields?.supply;
    const signal = (event.name === 'M1_FARM_SUPPLY_ACCEPTED' && supply && supply !== 'NONE') ||
      (event.name === 'RECOVERY_BLOCKED' && (supply === 'DEFERRED' || supply === 'UNREACHABLE')) ||
      ((event.name === 'M1_FARM_SWITCH_BLOCKED' || event.name === 'M1_SUPPLY_BLOCKED' || event.name === 'SUPPLY_BLOCKED') &&
        PRE_WING_CAUSES.has(blockCause(event)));
    if (signal && !open) {
      open = { startIndex: event.index, startAt: event.observedAt ?? null, signal: event.name,
        deferred: event.name === 'RECOVERY_BLOCKED' && supply === 'DEFERRED', targets: [], attacks: [],
        acceptedIndex: event.name === 'M1_FARM_SUPPLY_ACCEPTED' ? event.index : null,
        acceptedAt: event.name === 'M1_FARM_SUPPLY_ACCEPTED' ? event.observedAt ?? null : null };
      windows.push(open);
      continue;
    }
    if (!open) continue;
    if (event.name === 'RECOVERY_BLOCKED' && supply === 'DEFERRED') open.deferred = true;
    if (event.name === 'M1_FARM_SUPPLY_ACCEPTED' && open.acceptedIndex === null) {
      open.acceptedIndex = event.index;
      open.acceptedAt = event.observedAt ?? null;
    }
    if (TARGET_NAMES.has(event.name)) open.targets.push(event.index);
    if (ATTACK_START_NAMES.has(event.name)) open.attacks.push(event.index);
    if (RETURN_NAMES.has(event.name) || event.name === 'AUTO_FARM_STOPPED' || event.name === 'AUTO_FARM_STARTED') open = null;
  }
  return windows;
}

// Deaths after low HP found no legal recovery action and Supply never started.
export function missedSupplyDeaths(events = []) {
  const deaths = [];
  let episode = null;
  for (const event of events) {
    if (event.name === 'RECOVERING_ENTER') { episode = { enteredIndex: event.index, blocked: [], accepted: false }; continue; }
    if (!episode) continue;
    if (event.name === 'RECOVERY_BLOCKED') episode.blocked.push(event.fields?.supply ?? null);
    else if (event.name === 'M1_FARM_SUPPLY_ACCEPTED' || event.name === 'SUPPLY_STARTED') episode.accepted = true;
    else if (event.name === 'RECOVERY_COMPLETE') episode = null;
    else if (DEATH_NAMES.has(event.name)) {
      if (episode.blocked.length && !episode.accepted)
        deaths.push({ deathIndex: event.index, supply: [...new Set(episode.blocked)],
          transition: episode.blocked.includes('NOT_ELIGIBLE')
            ? 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD' : 'SUPPLY_DUE_BUTTERFLY_WING_NOT_STARTED' });
      episode = null;
    }
  }
  return deaths;
}

// bundle: { events, policy?, wingReadback?: { before, after } }. Invariants
// cover red-potion Supply only; inventory maintenance journeys are reported
// separately in maintenanceCycles.
export function supplyTriggerInvariants(bundle = {}) {
  const events = bundle.events ?? [];
  const allCycles = m1SupplyCycles(events);
  const cycles = allCycles.filter((cycle) => cycle.kind === 'SUPPLY');
  const maintenanceCycles = allCycles.filter((cycle) => cycle.kind === 'INVENTORY_MAINTENANCE');
  const windows = dueWindows(events);
  const out = [supplyPolicyProjection(bundle.policy ?? null)];

  const newTargets = windows.flatMap((window) => window.targets.map((index) => ({ dueSince: window.startIndex, index })));
  out.push(windows.length
    ? row('SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', newTargets.length ? BAD : OK, newTargets.length, 0, newTargets.slice(0, 5))
    : row('SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', NA, null, 0, 'NO_SUPPLY_REQUIRED_IN_WINDOW'));

  const newAttacks = windows.flatMap((window) => window.attacks.map((index) => ({ dueSince: window.startIndex, index })));
  out.push(windows.length
    ? row('SUPPLY_REQUIRED_TRUE_NO_NEW_ATTACK_INITIATION', newAttacks.length ? BAD : OK, newAttacks.length, 0, newAttacks.slice(0, 5))
    : row('SUPPLY_REQUIRED_TRUE_NO_NEW_ATTACK_INITIATION', NA, null, 0, 'NO_SUPPLY_REQUIRED_IN_WINDOW'));

  // Initial delay: Native deferred a due Supply (RECOVERY_BLOCKED supply=DEFERRED)
  // or, when observation times exist, acceptance came later than the due signal.
  const delayed = windows.filter((window) => window.deferred ||
    (Number.isFinite(window.startAt) && Number.isFinite(window.acceptedAt) && window.acceptedAt > window.startAt))
    .map((window) => ({ dueSince: window.startIndex, deferred: window.deferred,
      delayMs: Number.isFinite(window.startAt) && Number.isFinite(window.acceptedAt) ? window.acceptedAt - window.startAt : null }));
  out.push(windows.length
    ? row('SUPPLY_TRIGGER_INITIAL_DELAY', delayed.length ? BAD : OK, delayed.length ? delayed.length : 0, 0, delayed.slice(0, 5))
    : row('SUPPLY_TRIGGER_INITIAL_DELAY', NA, null, 0, 'NO_SUPPLY_REQUIRED_IN_WINDOW'));

  const notStarted = events.filter((event) =>
    ['M1_FARM_SWITCH_BLOCKED', 'M1_SUPPLY_BLOCKED', 'SUPPLY_BLOCKED'].includes(event.name) &&
    PRE_WING_CAUSES.has(blockCause(event)) &&
    !cycles.some((cycle) => cycle.acceptedIndex < event.index && (cycle.returnedIndex ?? Infinity) > event.index))
    .map((event) => ({ index: event.index, cause: blockCause(event) }));
  out.push(cycles.length || notStarted.length
    ? row('SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS', notStarted.length ? BAD : OK,
      { started: cycles.length, notStarted: notStarted.length }, { notStarted: 0 }, notStarted.slice(0, 5))
    : row('SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS', NA, null, { notStarted: 0 }, 'NO_SUPPLY_REQUIRED_IN_WINDOW'));

  const wing = bundle.wingReadback;
  out.push(wing && Number.isFinite(wing.before) && Number.isFinite(wing.after)
    ? row('BUTTERFLY_WING_CONSUMPTION', wing.before === wing.after ? OK : BAD, wing.before - wing.after, 0, wing)
    : row('BUTTERFLY_WING_CONSUMPTION', NA, null, 0, 'NO_602_READBACK_SOURCE_CONTRACT_ONLY'));

  // A Supply block that names the wing means a wing presence/weight gate exists.
  // SUPPLY_INVENTORY_WEIGHT_BLOCKED concerns the potions being bought, not the wing.
  const weightBlocks = events.filter((event) => /SUPPLY|SWITCH/.test(event.name) && /BLOCK/.test(event.name) &&
    /WING|BUTTERFLY/.test(String(blockCause(event))));
  out.push(row('BUTTERFLY_WING_WEIGHT_CHECK', weightBlocks.length ? BAD : OK, weightBlocks.length ? 'CHECKED' : 'N/A', 'N/A',
    weightBlocks.map((event) => ({ index: event.index, cause: blockCause(event) }))));

  const resumedEarly = cycles.filter((cycle) => cycle.combatBeforeReturn.length);
  out.push(cycles.length
    ? row('SUPPLY_COMPLETE_BEFORE_FARM_RESUME', resumedEarly.length ? BAD : OK, resumedEarly.length, 0,
      resumedEarly.map((cycle) => ({ acceptedIndex: cycle.acceptedIndex, first: cycle.combatBeforeReturn[0] })))
    : row('SUPPLY_COMPLETE_BEFORE_FARM_RESUME', NA, null, 0, 'NO_SUPPLY_CYCLE_IN_WINDOW'));

  const missed = missedSupplyDeaths(events);
  out.push(row('DEATH_CAUSED_BY_MISSED_SUPPLY_TRIGGER', missed.length ? BAD : OK, missed.length, 0, missed.slice(0, 10)));
  return { invariants: out, cycles, maintenanceCycles, dueWindows: windows, missedDeaths: missed };
}
