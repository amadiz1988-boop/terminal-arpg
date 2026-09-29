// G8L-93 AUTO_FARM Supply trigger tests (source/synthetic; no runtime access).
//
// Product rule under test: the Butterfly Wing is built into Supply (always
// available, never consumed, weightless). SUPPLY_REQUIRED stops new combat and
// starts Butterfly Wing -> Saved Town -> Supply -> return -> resume. A character
// never fights on to death without potions. No "missing wing", "safe retreat"
// or GOAL_BLOCKED branch exists in this flow. Red-potion Supply cannot be
// disabled and starts with no initial delay. Weight/slot pressure is
// INVENTORY_MAINTENANCE (「自動背包整理」), never a Supply trigger.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultCanonicalConfig, GHOST_ISLAND_SUPPLY_CONFIG_SCHEMA } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configControlVisible } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { nativeEventsForChar } from './lib/player-scenario/farm/events.mjs';
import { expectedSupplyRequired, expectedInventoryMaintenance, supplyPolicyProjection, supplyTriggerInvariants,
  SUPPLY_PRODUCT_RULE, SUPPLY_LIVE_MATRIX } from './lib/player-scenario/farm/supply-trigger.mjs';
import { replayNativeLog } from './lib/player-scenario/farm/replay.mjs';
import { parseArgs } from './auto-farm-validation.mjs';

let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };
const CID = 150105;
const line = (name, fields = '') => '[Status]: PersistentAgent: ' + name + ' cid=' + CID + (fields ? ' ' + fields : '') + '.';
const events = (lines) => nativeEventsForChar(lines, CID);
const byId = (result) => Object.fromEntries(result.invariants.map((entry) => [entry.id, entry]));

// Projection: the default character config must arm the consumable trigger.
const policy = nativeSupplyPolicy(defaultCanonicalConfig());
eq([policy.enabled, policy.buyEnabled], [true, true], 'default projection keeps Supply mandatory');
eq(supplyPolicyProjection(policy).status, 'PASS', 'mandatory policy passes');
const oldProjection = { ...policy, enabled: false };
eq(supplyPolicyProjection(oldProjection).status, 'FAIL', 'pre-G8L-93 projection is detected');
eq(supplyPolicyProjection(oldProjection).detail, 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD', 'names the broken transition');
const everyToggleOff = defaultCanonicalConfig();
everyToggleOff.supply.enabled = false;
everyToggleOff.supply.services.buy.enabled = false;
eq([nativeSupplyPolicy(everyToggleOff).enabled, nativeSupplyPolicy(everyToggleOff).buyEnabled], [true, true],
  'no stored toggle can disable red-potion Supply');
eq(SUPPLY_PRODUCT_RULE.playerCanDisableSupply, false, 'product rule: Supply cannot be disabled');
eq(SUPPLY_PRODUCT_RULE.initialDelayMs, 0, 'product rule: SUPPLY_TRIGGER_INITIAL_DELAY = 0');
eq(SUPPLY_PRODUCT_RULE.butterflyWing, { itemId: 602, builtIn: true, availability: 'ALWAYS', consumption: 0,
  weight: 'N/A', inventoryRequirement: 'N/A' }, 'Butterfly Wing is built-in transport');

// Settings UI: the purchase switch is hidden; supply.enabled is labelled as inventory maintenance.
const supplyField = (path) => GHOST_ISLAND_SUPPLY_CONFIG_SCHEMA.fields.find((field) => field.path === path);
eq(configControlVisible('supply.services.buy.enabled'), false, 'purchase switch removed from the settings UI');
eq(supplyField('supply.enabled').label, '自動背包整理', 'supply.enabled renamed to inventory maintenance');
eq(GHOST_ISLAND_SUPPLY_CONFIG_SCHEMA.fields.some((field) => /自動補給|需存在/.test(field.label)), false,
  'no label implies Supply can be switched off or the wing must be present');

// Start gate: every AUTO_FARM start resolves the Saved Town services and rejects with SUPPLY_HOME_REQUIRED.
const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
eq(/if \(farmRules\.supplyPolicy\.enabled\) \{\s*const services = await nativeSupplyServicePlan\(account\)/.test(dashboard), true,
  'start_farm resolves Supply services when the (always true) policy is enabled');
eq(/async function nativeSupplyServicePlan[\s\S]*?throw new HttpError\(409, 'SUPPLY_HOME_REQUIRED'\)/.test(dashboard), true,
  'missing Saved Town services reject the start with SUPPLY_HOME_REQUIRED');
eq(SUPPLY_LIVE_MATRIX.map((row) => row.id + ':' + row.potion), ['A:21', 'B:20', 'C:19', 'D:0', 'E:0', 'F:0'],
  'live acceptance matrix A-F');

// RED_POTION_SUPPLY: BUY_RULE 501 min 20 max 100. The wing count and weight are ignored.
const buy = (count, extra = {}) => expectedSupplyRequired(policy, { items: { 501: count, 602: 0 }, weightPercent: 99, usedSlots: 10, ...extra });
eq(buy(21).required, false, 'before the trigger: no Supply');
eq(buy(20).required, false, 'at minAmount: still supplied');
eq(buy(19).due.map((entry) => entry.trigger), ['BUY_RULE'], 'first due count starts Supply');
eq(buy(0).required, true, 'already below: stays due');
eq(buy(0, { items: { 501: 0, 602: 1 }, weightPercent: 0 }).due, buy(0).due, 'wing count and weight never change the buy trigger');
eq(expectedSupplyRequired({ ...policy, buyRules: [{ itemId: 501, minAmount: 0, maxAmount: 100 }] },
  { items: { 501: 0 } }).required, false, 'minAmount 0 never supplies by that rule');
eq(expectedSupplyRequired({ ...policy, storageEnabled: true }, { items: { 501: 50 }, disposable: true,
  weightPercent: 88, usedSlots: 100 }).required, false, 'weight and slots never set SUPPLY_REQUIRED');

// INVENTORY_MAINTENANCE: weight/slot, only with a disposable item and a service.
const maintenance = { ...policy, storageEnabled: true, sellEnabled: false };
const pressure = (reading) => expectedInventoryMaintenance(maintenance, { disposable: true, ...reading }).reason;
eq(pressure({ weightPercent: 74, usedSlots: 10 }), null, 'weight below maintenance threshold');
eq(pressure({ weightPercent: 75, usedSlots: 10 }), 'INVENTORY_WEIGHT', 'weight at maintenance threshold');
eq(pressure({ weightPercent: 76, usedSlots: 10 }), 'INVENTORY_WEIGHT', 'weight above maintenance threshold');
eq(pressure({ weightPercent: 10, usedSlots: 98 }), null, 'slots below maintenance threshold');
eq(pressure({ weightPercent: 10, usedSlots: 99 }), 'INVENTORY_SLOTS', 'slots at maintenance threshold');
eq(pressure({ weightPercent: 10, usedSlots: 100 }), 'INVENTORY_SLOTS', 'slots above maintenance threshold');
eq(expectedInventoryMaintenance(policy, { disposable: true, weightPercent: 88 }).reason, null,
  '「自動背包整理」 off keeps maintenance off');

// Happy cycle: due -> accepted at Saved Town -> return -> resume.
const happy = supplyTriggerInvariants({ policy, wingReadback: { before: 1, after: 1 }, events: events([
  line('AUTO_FARM_HIT', 'target=1001 hp=50->40 damage=10'),
  line('M1_FARM_SUPPLY_ACCEPTED', 'map=pay_fild04 reason=SUPPLY_ITEM_LOW supply=SUPPLY_ITEM_LOW maintenance=NONE storage=0 sell=0 attempt=1'),
  line('M1_FARM_SWITCH_CONFIRMED', 'map=pay_fild04 command= revision=9'),
  line('SUPPLY_RETURN_TELEPORT_CONFIRMED', 'map=pay_fild04 x=100 y=100 cost=0 cooldown=60 entity=1'),
  line('POST_SUPPLY_TARGET', 'target=1002 mob=1002 distance=3'),
]) });
const happyIds = byId(happy);
for (const id of ['SUPPLY_POLICY_MANDATORY', 'SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', 'SUPPLY_REQUIRED_TRUE_NO_NEW_ATTACK_INITIATION',
  'SUPPLY_TRIGGER_INITIAL_DELAY', 'SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS', 'BUTTERFLY_WING_CONSUMPTION',
  'BUTTERFLY_WING_WEIGHT_CHECK', 'SUPPLY_COMPLETE_BEFORE_FARM_RESUME', 'DEATH_CAUSED_BY_MISSED_SUPPLY_TRIGGER'])
  eq(happyIds[id].status, 'PASS', 'happy cycle ' + id);
eq(happyIds.BUTTERFLY_WING_CONSUMPTION.value, 0, 'BUTTERFLY_WING_CONSUMPTION = 0');
eq(happyIds.BUTTERFLY_WING_WEIGHT_CHECK.value, 'N/A', 'BUTTERFLY_WING_WEIGHT_CHECK = N/A');
eq(happy.cycles[0].returnedIndex !== null, true, 'cycle closes on return');

// Combat before the return confirmation breaks both no-new-target and resume order.
const early = byId(supplyTriggerInvariants({ events: events([
  line('M1_FARM_SUPPLY_ACCEPTED', 'map=pay_fild04 reason=SUPPLY_ITEM_LOW supply=SUPPLY_ITEM_LOW maintenance=NONE storage=0 sell=0 attempt=1'),
  line('AUTO_FARM_TARGET', 'target=1003 mob=1002 distance=2'),
  line('M1_FARM_SWITCH_CONFIRMED', 'map=pay_fild04 command= revision=9'),
]) }));
eq(early.SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET.status, 'FAIL', 'target while Supply is due');
eq(early.SUPPLY_COMPLETE_BEFORE_FARM_RESUME.status, 'FAIL', 'combat before Supply completed');
eq(byId(supplyTriggerInvariants({ events: events([
  line('M1_FARM_SUPPLY_ACCEPTED', 'map=pay_fild04 reason=SUPPLY_ITEM_LOW supply=SUPPLY_ITEM_LOW maintenance=NONE storage=0 sell=0 attempt=1'),
  line('AUTO_FARM_ATTACK', 'target=1003'),
]) })).SUPPLY_REQUIRED_TRUE_NO_NEW_ATTACK_INITIATION.status, 'FAIL', 'attack initiation while Supply is due');

// Low HP with a due potion: a deferred Supply is an initial delay.
eq(byId(supplyTriggerInvariants({ events: events([
  line('RECOVERING_ENTER', 'hp=30/300 threshold=30 safe=60 sp=10/10 threshold=0 safe=0 entity=1'),
  line('RECOVERY_BLOCKED', 'hp=20/300 sp=10/10 supply=DEFERRED reason=NO_LEGAL_RECOVERY_ACTION mode=AUTO_FARM entity=1'),
  line('M1_FARM_SUPPLY_ACCEPTED', 'map=pay_fild04 reason=SUPPLY_ITEM_LOW supply=SUPPLY_ITEM_LOW maintenance=NONE storage=0 sell=0 attempt=1'),
]) })).SUPPLY_TRIGGER_INITIAL_DELAY.status, 'FAIL', 'deferred low-HP Supply is a delay');

// A weight-only maintenance journey is not a Supply cycle.
const maintenanceOnly = supplyTriggerInvariants({ events: events([
  line('M1_FARM_SUPPLY_ACCEPTED', 'map=pay_fild04 reason=INVENTORY_WEIGHT supply=NONE maintenance=INVENTORY_WEIGHT storage=1 sell=0 attempt=1'),
  line('M1_FARM_SWITCH_CONFIRMED', 'map=pay_fild04 command= revision=9'),
]) });
eq([maintenanceOnly.cycles.length, maintenanceOnly.maintenanceCycles.length], [0, 1], 'maintenance stays separate from Supply');
eq(byId(maintenanceOnly).SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET.status, 'N/A', 'maintenance journey opens no Supply window');

// Native said Supply was due, but the farm acquired a target first.
eq(byId(supplyTriggerInvariants({ events: events([
  line('RECOVERING_ENTER', 'hp=30/300 threshold=30 safe=60 sp=10/10 threshold=0 safe=0 entity=1'),
  line('RECOVERY_BLOCKED', 'hp=20/300 sp=10/10 supply=DEFERRED reason=NO_LEGAL_RECOVERY_ACTION mode=AUTO_FARM entity=1'),
  line('AUTO_FARM_TARGET', 'target=1004 mob=1002 distance=2'),
]) })).SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET.status, 'FAIL', 'due window rejects new targets');

// Supply due but the Butterfly Wing leg never started.
const notStarted = byId(supplyTriggerInvariants({ events: events([
  line('M1_FARM_SWITCH_BLOCKED', 'target=pay_fild04 stage=BLOCKED reason=SUPPLY_SERVICE_UNAVAILABLE cause=SUPPLY_SERVICE_UNAVAILABLE revision=9'),
]) }));
eq(notStarted.SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS.status, 'FAIL', 'pre-wing block is a failure');
eq(byId(supplyTriggerInvariants({ events: [], wingReadback: { before: 1, after: 0 } })).BUTTERFLY_WING_CONSUMPTION.status,
  'FAIL', 'a consumed wing fails');
eq(byId(supplyTriggerInvariants({ events: [] })).SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET.status, 'N/A', 'no due window is N/A');

// The 150105 pattern: 0 potions, projection off, low HP, NOT_ELIGIBLE, death.
const deathLines = [
  line('AUTO_FARM_TARGET', 'target=1005 mob=1002 distance=2'),
  line('AUTO_FARM_HIT', 'target=1005 hp=50->40 damage=10'),
  line('RECOVERING_ENTER', 'hp=30/300 threshold=30 safe=60 sp=10/10 threshold=0 safe=0 entity=1'),
  line('RECOVERY_BLOCKED', 'hp=20/300 sp=10/10 supply=NOT_ELIGIBLE reason=NO_LEGAL_RECOVERY_ACTION mode=AUTO_FARM entity=1'),
  line('DEAD_ENTER', 'map=pay_fild04'),
];
const missed = supplyTriggerInvariants({ events: events(deathLines), policy: oldProjection });
eq(byId(missed).DEATH_CAUSED_BY_MISSED_SUPPLY_TRIGGER.value, 1, 'missed trigger death counted');
eq(missed.missedDeaths[0].transition, 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD', 'NOT_ELIGIBLE maps to the trigger transition');
const replay = replayNativeLog({ path: 'synthetic', charId: CID, lines: deathLines, supplyPolicy: oldProjection }).toJSON();
eq(replay.status, 'FAIL', 'replay fails on a missed trigger death');
eq(replay.failure.FAILURE_LAYER, 'SUPPLY_TRIGGER', 'replay names the Supply trigger layer');
eq(replay.failure.FIRST_BROKEN_TRANSITION, 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD', 'replay names the first broken transition');
eq(replay.invariants.find((entry) => entry.id === 'SUPPLY_POLICY_MANDATORY').status, 'FAIL', 'replay checks the projected policy');

// CLI: --supply-policy feeds the governing start_farm policy into replay-log.
eq(parseArgs(['--profile', 'replay-log', '--log', 'x.log', '--char', '150105', '--supply-policy', 'p.json']).supplyPolicy,
  'p.json', 'replay-log accepts --supply-policy');

console.log('AUTO_FARM_SUPPLY_TRIGGER_TEST_PASS checks=' + checks);
