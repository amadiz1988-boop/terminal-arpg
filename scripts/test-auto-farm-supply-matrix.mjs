// Offline component evidence only. These fakes never contact a runtime and
// their PASS is not Native, transaction, live A-F or Browser acceptance.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { runSupplyMatrix, supplyMatrixPlan, verifySupplyMatrixCase } from './lib/player-scenario/farm/supply-matrix.mjs';
import { createSupplyMatrixFixture, MATRIX_POLICY } from './lib/player-scenario/farm/supply-matrix-fixture.mjs';
import { SUPPLY_LIVE_MATRIX } from './lib/player-scenario/farm/supply-trigger.mjs';
import { DEDICATED_CHARACTER } from './lib/player-scenario/farm/fixture.mjs';
import { SCENARIOS, PROFILES } from './lib/player-scenario/farm/scenarios.mjs';
import { parseArgs } from './auto-farm-validation.mjs';

const CHAR = 999999; // Synthetic identity, never a fixture grant.
const clone = structuredClone;
function trace(row) {
  const event = (sequence, name, more = {}) => ({ charId: CHAR, sequence, name, ...more });
  const evidence = { charId: CHAR, caseId: row.id, startCommandId: 'unit-start-' + row.id,
    originalMap: 'prt_fild01', homeMap: 'prontera',
    firstDecision: { authority: 'RATHENA', firstCycle: 10, cycle: 10, potion: row.potion,
      supplyRequired: row.potion < 20, initialDelayMs: 0 }, windowComplete: true,
    minimumPotion: row.potion, finalState: { map: 'prt_fild01', runtimeMode: 'AUTO_FARM' }, errors: [] };
  if (row.potion >= 20) return { ...evidence, events: [
    event(1, 'AUTO_FARM_TARGET', { targetId: 123 }), event(2, 'AUTO_FARM_HIT', { targetId: 123, damage: 5 })] };
  return { ...evidence, purchase: { authority: 'RATHENA', charId: CHAR, receiptId: 'unit-purchase', itemId: 501,
    quantity: 100 - row.potion, inventoryBefore: row.potion, inventoryAfter: 100,
    zenyBefore: 20000, zenyAfter: 15000 },
    purchaseReadback: { authority: 'RATHENA', charId: CHAR, receiptId: 'unit-purchase', potion: 100, zeny: 15000 }, events: [
    event(1, 'BUTTERFLY_WING_STARTED', { cycle: 10, consumption: 0, inventoryBefore: 0, inventoryAfter: 0,
      weightCheck: 'N/A', inventoryRequirement: 'N/A', availability: 'ALWAYS' }),
    event(2, 'SAVED_TOWN_ARRIVED', { map: 'prontera' }),
    event(3, 'SUPPLY_COMPLETE', { count: 100 }),
    event(4, 'SUPPLY_RETURN_TELEPORT_CONFIRMED', { map: 'prt_fild01', receiptId: 'unit-return' }),
    event(5, 'AUTO_FARM_TARGET', { targetId: 123 }), event(6, 'AUTO_FARM_HIT', { targetId: 123, damage: 5 })] };
}

function rig({ admissionEdit, prepareThrow, prepareReadEdit, traceEdit, cleanupEdit, stopOutcome } = {}) {
  const calls = [];
  let baseline = null, current = null;
  const receipt = (operation) => ({ status: 'CONFIRMED', commandId: 'unit-' + operation,
    receiptId: 'unit-receipt-' + operation, charId: CHAR, operation, baselineId: 'unit-baseline' });
  const transport = {
    async admission() {
      calls.push('admission');
      const value = { authority: 'RATHENA', admitted: true, identity: { charId: CHAR, isTest: true, groupId: 0,
        name: DEDICATED_CHARACTER.characterName, username: DEDICATED_CHARACTER.username },
      home: { authoritative: true, map: 'prontera', supplyServiceLegal: true },
      capabilities: { deterministicPotion: true, lowHp: true, durableBaseline: true, restore: true } };
      admissionEdit?.(value); return value;
    },
    async capture() {
      calls.push('capture'); baseline = { runtimeMode: 'PERSISTENT_IDLE', map: 'prt_fild01', hp: 100,
        maxHp: 100, potion: 7, zeny: 20000, wing: 0, home: { map: 'prontera' }, policy: { minAmount: 5 } };
      return { ...receipt('capture'), durable: true, before: clone(baseline) };
    },
    async prepare(request) {
      calls.push(['prepare', request]);
      current = { ...clone(baseline), authority: 'RATHENA', charId: CHAR, potion: request.potion,
        hp: request.hpProfile === 'ONE_HP' ? 1 : 100, policy: request.policy,
        home: { map: 'prontera', supplyServiceLegal: true } };
      if (prepareThrow) throw new Error('LOST_SETUP_RESPONSE');
      prepareReadEdit?.(current); return receipt('prepare');
    },
    async readback() { calls.push('readback'); return current; },
    async restore() {
      calls.push('restore'); current = { authority: 'RATHENA', charId: CHAR, restoredBaseline: clone(baseline) };
      cleanupEdit?.(current); return receipt('restore');
    },
  };
  const driver = {
    async open(row) { calls.push(['open', row.id]); },
    async start(row) { calls.push(['start', row.id]); return { commandId: 'unit-start-' + row.id, outcome: 'CONFIRMED' }; },
    async observe(row) { calls.push(['observe', row.id]); const value = trace(row); traceEdit?.(value); return value; },
    async stop(row) { calls.push(['stop', row.id]); return { commandId: 'unit-stop-' + row.id, outcome: stopOutcome ?? 'CONFIRMED' }; },
  };
  return { transport, driver, calls };
}

test('A-F reaches scenario registry and offline CLI without login', async () => {
  assert.deepEqual(PROFILES['supply-matrix'], ['supply-matrix']);
  assert.equal(typeof SCENARIOS['supply-matrix'], 'function');
  assert.deepEqual(supplyMatrixPlan().map(row => [row.id, row.potion]), [['A',21],['B',20],['C',19],['D',0],['E',0],['F',0]]);
  assert.equal(parseArgs(['--profile', 'supply-matrix']).execute, false);
  for (const flag of ['--allow-char', '--keep-running', '--provision'])
    assert.throws(() => parseArgs(['--profile','supply-matrix','--execute',flag]), /DEDICATED_BASELINE_CLEANUP/);
  const dry = spawnSync(process.execPath, ['scripts/auto-farm-validation.mjs', '--profile','supply-matrix',
    '--origin','http://127.0.0.1:1','--out','.local/supply-matrix-unit-dry','--json'], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).SCENARIOS[0].status, 'DRY_RUN');
  assert.equal(JSON.parse(dry.stdout).SCENARIOS[0].evidence.plan.length, 6);
  const liveGate = spawnSync(process.execPath, ['scripts/auto-farm-validation.mjs', '--profile','supply-matrix','--execute',
    '--origin','http://127.0.0.1:1','--out','.local/supply-matrix-unit-block','--json'], { encoding: 'utf8' });
  assert.equal(liveGate.status, 2);
  assert.equal(JSON.parse(liveGate.stdout).SCENARIOS[0].status, 'BLOCKED');
});

test('dry-run never admits, captures, prepares, starts or restores', async () => {
  const r = rig(); const outcome = await runSupplyMatrix({ execute: false, charId: CHAR }, r);
  assert.equal(outcome.status, 'DRY_RUN'); assert.deepEqual(r.calls, []);
});

test('A/B requires a positive hit on the acquired target', () => {
  const row = SUPPLY_LIVE_MATRIX[0]; const value = trace(row);
  value.events[1].targetId += 1;
  assert.equal(verifySupplyMatrixCase(row, value).status, 'FAIL');
});

test('restore readback from another character cannot confirm cleanup', async () => {
  const r = rig({ cleanupEdit: value => { value.charId = 150105; } });
  const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL');
  assert.equal(result.evidence.cases.length, 1);
  assert.equal(result.evidence.cases[0].evidence.cleanupFailure, 'FIXTURE_CLEANUP_READBACK_MISMATCH');
});

test('all six cases run deterministic setup, real-path driver contract, and restore before next', async () => {
  const r = rig(); const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'PASS', JSON.stringify(result));
  assert.deepEqual(result.evidence.cases.map(row => row.meta.id), ['A','B','C','D','E','F']);
  const prepared = r.calls.filter(row => Array.isArray(row) && row[0] === 'prepare').map(row => row[1]);
  assert.deepEqual(prepared.map(row => row.potion), [21,20,19,0,0,0]);
  assert.deepEqual(prepared.map(row => row.hpProfile), ['FULL_HP','FULL_HP','FULL_HP','FULL_HP','ONE_HP','FULL_HP']);
  assert.ok(prepared.every(row => row.policy === MATRIX_POLICY));
  assert.equal(r.calls.filter(row => row === 'restore').length, 6);
  for (const row of result.evidence.cases) assert.equal(row.evidence.cleanup.status, 'RESTORED');
});

for (const row of SUPPLY_LIVE_MATRIX) test(row.id + ': threshold and closed loop assertions', () => {
  assert.equal(verifySupplyMatrixCase(row, trace(row)).status, 'PASS');
  const missed = trace(row); missed.firstDecision.supplyRequired = !missed.firstDecision.supplyRequired;
  const bad = verifySupplyMatrixCase(row, missed);
  assert.equal(bad.status, 'FAIL'); assert.equal(bad.failure.FIRST_BROKEN_TRANSITION,
    'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD');
});

const supply = SUPPLY_LIVE_MATRIX.find(row => row.id === 'E');
const defects = {
  delay: value => { value.firstDecision.cycle += 1; value.firstDecision.initialDelayMs = 3000; },
  newTarget: value => { value.events[0] = { charId: CHAR, sequence: 1, name: 'AUTO_FARM_TARGET' }; },
  newAttack: value => { value.events[1] = { charId: CHAR, sequence: 2, name: 'AUTO_FARM_ATTACK' }; },
  wingConsumed: value => { value.events[0].consumption = 1; },
  weightGate: value => { value.events[0].weightCheck = 'UNDER_90'; },
  wrongHome: value => { value.events[1].map = 'geffen'; },
  insufficientStock: value => { value.events[2].count = 99; },
  missingPurchaseReceipt: value => { value.purchase.receiptId = null; },
  wrongPurchaseIdentity: value => { value.purchase.charId = 150105; },
  missingReadback: value => { value.purchaseReadback = null; },
  wrongReadbackZeny: value => { value.purchaseReadback.zeny = 20000; },
  badQuantity: value => { value.purchase.quantity = 1; },
  freePurchase: value => { value.purchase.zenyAfter = value.purchase.zenyBefore; },
  wrongReturn: value => { value.events[3].map = 'prt_fild02'; },
  missingReturnReceipt: value => { value.events[3].receiptId = null; },
  fakeHit: value => { value.events[5].damage = 0; },
  wrongTarget: value => { value.events[5].targetId = 999; },
  wrongIdentity: value => { value.events[0].charId = 150105; },
  replayedEvent: value => { value.events[1].sequence = 1; },
  death: value => { value.events.push({ charId: CHAR, sequence: 7, name: 'DEAD_ENTER' }); },
  observerError: value => { value.errors = ['ROTATED_LOG']; },
};
for (const [name, edit] of Object.entries(defects)) test('rejects ' + name, () => {
  const value = trace(supply); edit(value);
  assert.equal(verifySupplyMatrixCase(supply, value).status, 'FAIL');
});

test('poll time or oracle cannot replace missing first Native decision', () => {
  const value = trace(supply); value.firstDecision = null; value.observedAt = Date.now();
  assert.equal(verifySupplyMatrixCase(supply, value).status, 'BLOCKED');
});

test('A/B window that falls below threshold is inconclusive, not a product regression', () => {
  const value = trace(SUPPLY_LIVE_MATRIX[0]); value.minimumPotion = 19;
  assert.equal(verifySupplyMatrixCase(SUPPLY_LIVE_MATRIX[0], value).status, 'BLOCKED');
});

test('another case or replayed start command cannot be reused as evidence', async () => {
  const r = rig({ traceEdit: value => { value.startCommandId = 'stale-start'; } });
  const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL'); assert.equal(result.failure.FAILURE_LAYER, 'EVENT_LEDGER');
  assert.equal(result.evidence.cases.length, 1);
});

test('rejects non-test, wrong role/name, missing home and undeclared capabilities before capture', async () => {
  for (const edit of [a => { a.identity.isTest = false; }, a => { a.identity.groupId = 99; },
    a => { a.identity.name = 'TEST_PLAYER'; }, a => { a.home.supplyServiceLegal = false; },
    a => { a.capabilities.durableBaseline = false; }]) {
    const r = rig({ admissionEdit: edit }); const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
    assert.equal(result.status, 'BLOCKED'); assert.deepEqual(r.calls, ['admission']);
  }
  assert.equal((await createSupplyMatrixFixture().admit(CHAR)).ok, false);
  const r = rig(); assert.equal((await createSupplyMatrixFixture(r.transport).admit(150105)).ok, false);
});

test('lost setup response is not retried and restores baseline once', async () => {
  const r = rig({ prepareThrow: true }); const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL'); assert.equal(result.evidence.cases.length, 1);
  assert.equal(r.calls.filter(row => row === 'restore').length, 1);
  assert.equal(r.calls.filter(row => Array.isArray(row) && row[0] === 'prepare').length, 1);
  assert.equal(r.calls.filter(row => Array.isArray(row) && row[0] === 'start').length, 0);
});

test('wrong setup readback fails before Player start and restores baseline', async () => {
  const r = rig({ prepareReadEdit: read => { read.potion = 19; } });
  const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL'); assert.equal(r.calls.filter(row => row === 'restore').length, 1);
  assert.equal(r.calls.filter(row => Array.isArray(row) && row[0] === 'start').length, 0);
});

test('failure still stops and cleans up; original first broken transition stays', async () => {
  const r = rig({ traceEdit: value => { value.firstDecision.supplyRequired = true; },
    cleanupEdit: value => { value.restoredBaseline.hp = 1; } });
  const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL'); assert.equal(result.evidence.cases.length, 1);
  assert.equal(result.failure.FIRST_BROKEN_TRANSITION, 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD');
  assert.equal(result.evidence.cases[0].evidence.cleanupFailure, 'FIXTURE_CLEANUP_READBACK_MISMATCH');
});

test('uncertain stop forbids restore and prevents running another case', async () => {
  const r = rig({ stopOutcome: 'UNCERTAIN' }); const result = await runSupplyMatrix({ execute: true, charId: CHAR }, r);
  assert.equal(result.status, 'FAIL'); assert.equal(result.evidence.cases.length, 1);
  assert.equal(r.calls.filter(row => row === 'restore').length, 0);
  assert.equal(result.evidence.cases[0].evidence.baselineRestorePending, true);
});
