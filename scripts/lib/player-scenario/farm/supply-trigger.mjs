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
// There is no "missing Butterfly Wing", "safe retreat" or GOAL_BLOCKED branch
// in this flow; a checker must not invent one.
//
// Native triggers (persistent_agent_m1_supply_policy.hpp):
// - BUY_RULE: authoritative count < minAmount (and < maxAmount).
// - INVENTORY_WEIGHT: weight percent >= weightTriggerPercent, with a disposable
//   item and an enabled storage/sell service.
// - INVENTORY_SLOTS: used slots >= inventorySlotTrigger, same conditions.

export const SUPPLY_PRODUCT_RULE = Object.freeze({
  butterflyWing: Object.freeze({ itemId: 602, builtIn: true, alwaysAvailable: true, consumed: false, weight: 0 }),
  onRequired: Object.freeze(['STOP_NEW_COMBAT', 'BUTTERFLY_WING', 'SAVED_TOWN', 'SUPPLY', 'RETURN_TO_FARM_MAP', 'RESUME_AUTO_FARM']),
  forbiddenBranches: Object.freeze(['NO_BUTTERFLY_WING', 'SAFE_RETREAT', 'GOAL_BLOCKED_INSTEAD_OF_SUPPLY', 'FIGHT_UNTIL_DEATH']),
});

const OK = 'PASS';
const BAD = 'FAIL';
const NA = 'N/A';
const row = (id, status, value, expected, detail = null) => ({ id, status, value, expected, detail });

// Oracle for one authoritative inventory reading. Returns which triggers are
// due; it never reads the Butterfly Wing count or the character's weight for
// the consumable trigger.
export function expectedSupplyRequired(policy, reading = {}) {
  const due = [];
  if (!policy || typeof policy !== 'object') return { available: false, required: null, due };
  const count = (itemId) => Number(reading.items?.[itemId] ?? reading.items?.[String(itemId)] ?? 0);
  for (const rule of policy.buyRules ?? []) {
    const current = count(rule.itemId);
    if (current < rule.minAmount && current < rule.maxAmount)
      due.push({ trigger: 'BUY_RULE', itemId: rule.itemId, current, minAmount: rule.minAmount });
  }
  const disposable = reading.disposable === true;
  if (disposable && (policy.storageEnabled || policy.sellEnabled)) {
    if (Number.isFinite(reading.weightPercent) && policy.weightTriggerPercent > 0 &&
        reading.weightPercent >= policy.weightTriggerPercent)
      due.push({ trigger: 'INVENTORY_WEIGHT', current: reading.weightPercent, threshold: policy.weightTriggerPercent });
    else if (Number.isFinite(reading.usedSlots) && policy.inventorySlotTrigger > 0 &&
        reading.usedSlots >= policy.inventorySlotTrigger)
      due.push({ trigger: 'INVENTORY_SLOTS', current: reading.usedSlots, threshold: policy.inventorySlotTrigger });
  }
  return { available: true, required: due.length > 0, due };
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

// Supply cycles of the M1 journey: ACCEPTED (logged after the Saved Town
// arrival) -> services -> RETURN confirmation. Retries stay in one cycle.
export function m1SupplyCycles(events = []) {
  const cycles = [];
  let open = null;
  for (const event of events) {
    if (event.name === 'M1_FARM_SUPPLY_ACCEPTED') {
      if (!open) {
        open = { acceptedIndex: event.index, reason: event.reason ?? null, supply: event.fields?.supply ?? null,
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

// Windows in which Native itself reported Supply as due. Ends at a return
// confirmation, an explicit stop or a new farm start.
function dueWindows(events = []) {
  const windows = [];
  let open = null;
  for (const event of events) {
    const supply = event.fields?.supply;
    const signal = event.name === 'M1_FARM_SUPPLY_ACCEPTED' ||
      (event.name === 'RECOVERY_BLOCKED' && (supply === 'DEFERRED' || supply === 'UNREACHABLE')) ||
      ((event.name === 'M1_FARM_SWITCH_BLOCKED' || event.name === 'M1_SUPPLY_BLOCKED' || event.name === 'SUPPLY_BLOCKED') &&
        PRE_WING_CAUSES.has(blockCause(event)));
    if (signal && !open) { open = { startIndex: event.index, signal: event.name, targets: [] }; windows.push(open); continue; }
    if (!open) continue;
    if (TARGET_NAMES.has(event.name)) open.targets.push(event.index);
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

// bundle: { events, policy?, wingReadback?: { before, after } }
export function supplyTriggerInvariants(bundle = {}) {
  const events = bundle.events ?? [];
  const cycles = m1SupplyCycles(events);
  const windows = dueWindows(events);
  const out = [supplyPolicyProjection(bundle.policy ?? null)];

  const newTargets = windows.flatMap((window) => window.targets.map((index) => ({ dueSince: window.startIndex, index })));
  out.push(windows.length
    ? row('SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', newTargets.length ? BAD : OK, newTargets.length, 0, newTargets.slice(0, 5))
    : row('SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', NA, null, 0, 'NO_SUPPLY_REQUIRED_IN_WINDOW'));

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

  const weightBlocks = events.filter((event) => /SUPPLY|SWITCH/.test(event.name) && /BLOCK/.test(event.name) &&
    /WING|WEIGHT/.test(String(blockCause(event))));
  out.push(row('BUTTERFLY_WING_WEIGHT_CHECK', weightBlocks.length ? BAD : OK, weightBlocks.length ? 'CHECKED' : 'N/A', 'N/A',
    weightBlocks.map((event) => ({ index: event.index, cause: blockCause(event) }))));

  const resumedEarly = cycles.filter((cycle) => cycle.combatBeforeReturn.length);
  out.push(cycles.length
    ? row('SUPPLY_COMPLETE_BEFORE_FARM_RESUME', resumedEarly.length ? BAD : OK, resumedEarly.length, 0,
      resumedEarly.map((cycle) => ({ acceptedIndex: cycle.acceptedIndex, first: cycle.combatBeforeReturn[0] })))
    : row('SUPPLY_COMPLETE_BEFORE_FARM_RESUME', NA, null, 0, 'NO_SUPPLY_CYCLE_IN_WINDOW'));

  const missed = missedSupplyDeaths(events);
  out.push(row('DEATH_CAUSED_BY_MISSED_SUPPLY_TRIGGER', missed.length ? BAD : OK, missed.length, 0, missed.slice(0, 10)));
  return { invariants: out, cycles, dueWindows: windows, missedDeaths: missed };
}

