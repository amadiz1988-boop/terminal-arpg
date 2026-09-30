// A-F is executed, not inferred from the policy oracle. Fixture operations only
// establish/restore prerequisites. Player start/stop, Supply, purchases, return
// and real hits remain the canonical runtime's responsibility.
import { SUPPLY_LIVE_MATRIX } from './supply-trigger.mjs';
import { createSupplyMatrixFixture, MATRIX_POLICY } from './supply-matrix-fixture.mjs';
import { ScenarioResult, STATUS } from './report.mjs';

export function supplyMatrixPlan() {
  return SUPPLY_LIVE_MATRIX.map((row) => ({ ...row, policy: MATRIX_POLICY,
    hpProfile: row.lowHp ? 'ONE_HP' : 'FULL_HP', setup: 'AUTHORITATIVE_DEDICATED_FIXTURE',
    cleanup: 'DURABLE_BASELINE_RESTORE', mutationRequires: '--execute' }));
}

function check(result, id, ok, detail, layer, transition = id) {
  result.invariants.push({ id, status: ok ? 'PASS' : 'FAIL', value: ok, expected: true, detail });
  if (!ok) result.fail({ layer, expected: id, actual: JSON.stringify(detail).slice(0, 500), transition });
  return ok;
}

// Observation is a case-scoped window from the real Player start command. A
// polling timestamp cannot prove the first authoritative decision cycle.
export function verifySupplyMatrixCase(testCase, evidence) {
  const result = new ScenarioResult('S_supply_matrix_' + testCase.id, testCase);
  result.evidence.observation = evidence;
  const events = evidence?.events ?? [];
  const first = evidence?.firstDecision;
  if (!first || first.authority !== 'RATHENA' || !Number.isInteger(first.cycle) ||
      !Number.isInteger(first.firstCycle) || first.potion !== testCase.potion ||
      typeof first.supplyRequired !== 'boolean')
    return result.block('FIRST_AUTHORITATIVE_DECISION_EVIDENCE_MISSING').finish();
  const due = testCase.potion < MATRIX_POLICY.minAmount;
  check(result, 'SUPPLY_REQUIRED_AT_EXPECTED_THRESHOLD', first.supplyRequired === due,
    first, 'SUPPLY_TRIGGER', 'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD');
  const scoped = events.every((row) => row.charId === evidence.charId &&
    Number.isInteger(row.sequence)) && events.every((row, i) => i === 0 || row.sequence > events[i - 1].sequence);
  if (!scoped) return result.fail({ layer: 'EVENT_LEDGER', expected: 'case-scoped ordered Native events',
    actual: 'UNSCOPED_OR_REORDERED_EVIDENCE' }).finish();
  const combat = events.filter((row) => ['AUTO_FARM_TARGET', 'AUTO_FARM_ATTACK', 'AUTO_FARM_HIT'].includes(row.name));
  const deaths = events.filter((row) => ['DEAD_ENTER', 'IDLE_DEATH_ENTER'].includes(row.name));
  check(result, 'DEATH_CAUSED_BY_MISSED_SUPPLY_TRIGGER', deaths.length === 0,
    { deaths: deaths.length }, 'DEATH');
  if (evidence.errors?.length) result.fail({ layer: 'READ_MODEL', expected: 'complete evidence window',
    actual: JSON.stringify(evidence.errors).slice(0, 300) });
  if (!due) {
    if (evidence.minimumPotion < MATRIX_POLICY.minAmount)
      return result.block('OBSERVATION_LEFT_NO_SUPPLY_PRECONDITION').finish();
    check(result, 'NO_SUPPLY_BEFORE_TRIGGER', evidence.windowComplete === true &&
      evidence.minimumPotion >= MATRIX_POLICY.minAmount &&
      !events.some((row) => ['SUPPLY_STARTED', 'M1_FARM_SUPPLY_ACCEPTED', 'BUTTERFLY_WING_STARTED'].includes(row.name)),
    { windowComplete: evidence.windowComplete, minimumPotion: evidence.minimumPotion }, 'SUPPLY_TRIGGER');
    check(result, 'CONTINUE_FARM', combat.some((target) => target.name === 'AUTO_FARM_TARGET' &&
      Number.isInteger(target.targetId) && target.targetId > 0 && combat.some((hit) =>
        hit.name === 'AUTO_FARM_HIT' && hit.sequence > target.sequence &&
        hit.targetId === target.targetId && hit.damage > 0)),
    { combat }, 'COMBAT');
    return result.finish();
  }
  if (!check(result, 'SUPPLY_TRIGGER_INITIAL_DELAY', first.cycle === first.firstCycle &&
      first.initialDelayMs === 0, first, 'SUPPLY_TRIGGER')) return result.finish();
  const wing = events.find((row) => row.name === 'BUTTERFLY_WING_STARTED');
  const town = events.find((row) => row.name === 'SAVED_TOWN_ARRIVED');
  const complete = events.find((row) => row.name === 'SUPPLY_COMPLETE');
  const returned = events.find((row) => row.name === 'SUPPLY_RETURN_TELEPORT_CONFIRMED');
  const beforeComplete = combat.filter((row) => !complete || row.sequence < complete.sequence);
  check(result, 'SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET', !beforeComplete.some((row) => row.name === 'AUTO_FARM_TARGET'),
    beforeComplete, 'TARGET_SELECTION');
  check(result, 'SUPPLY_REQUIRED_TRUE_NO_NEW_ATTACK_INITIATION',
    !beforeComplete.some((row) => ['AUTO_FARM_ATTACK', 'AUTO_FARM_HIT'].includes(row.name)), beforeComplete, 'COMBAT');
  check(result, 'SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS', Boolean(wing) &&
    wing.cycle === first.firstCycle, wing ?? null, 'SUPPLY_NAVIGATION');
  check(result, 'BUTTERFLY_WING_CONSUMPTION', Boolean(wing) && wing.consumption === 0 &&
    wing.inventoryBefore === wing.inventoryAfter && Number.isInteger(wing.inventoryBefore), wing ?? null, 'INVENTORY_READBACK');
  check(result, 'BUTTERFLY_WING_WEIGHT_CHECK', wing?.weightCheck === 'N/A' &&
    wing?.inventoryRequirement === 'N/A' && wing?.availability === 'ALWAYS', wing ?? null, 'SUPPLY_NAVIGATION');
  check(result, 'SAVED_TOWN_ARRIVAL', Boolean(wing && town) && town.sequence > wing.sequence &&
    town.map === evidence.homeMap, town ?? null, 'SUPPLY_NAVIGATION');
  const purchase = evidence.purchase;
  const purchased = evidence.purchaseReadback;
  check(result, 'SUPPLY_TO_MAX_WITH_RECEIPT_AND_READBACK', Boolean(town && complete) &&
    complete.sequence > town.sequence && complete.count === MATRIX_POLICY.maxAmount &&
    purchase?.authority === 'RATHENA' && purchase.charId === evidence.charId &&
    Boolean(purchase.receiptId) && purchase.itemId === MATRIX_POLICY.itemId &&
    purchase.inventoryAfter === MATRIX_POLICY.maxAmount && purchase.zenyAfter < purchase.zenyBefore &&
    Number.isInteger(purchase.quantity) && purchase.quantity > 0 &&
    purchase.inventoryAfter - purchase.inventoryBefore === purchase.quantity &&
    purchased?.authority === 'RATHENA' && purchased?.charId === evidence.charId &&
    purchased?.receiptId === purchase.receiptId && purchased?.potion === MATRIX_POLICY.maxAmount &&
    purchased?.zeny === purchase.zenyAfter,
  { complete, purchase, readback: purchased }, 'MERCHANT_TRANSACTION');
  check(result, 'SUPPLY_COMPLETE_BEFORE_FARM_RESUME', Boolean(complete && returned) &&
    returned.sequence > complete.sequence && !combat.some((row) => row.sequence < returned.sequence),
  { complete, returned, combat }, 'SUPPLY_RETURN');
  check(result, 'RETURN_ORIGINAL_FARM_MAP', returned?.map === evidence.originalMap &&
    Boolean(returned?.receiptId) && evidence.finalState?.map === evidence.originalMap &&
    evidence.finalState?.runtimeMode === 'AUTO_FARM', { returned, finalState: evidence.finalState }, 'SUPPLY_RETURN');
  const target = combat.find((row) => returned && row.sequence > returned.sequence && row.name === 'AUTO_FARM_TARGET');
  const hit = combat.find((row) => target && row.sequence > target.sequence && row.name === 'AUTO_FARM_HIT' &&
    row.targetId === target.targetId && row.damage > 0);
  check(result, 'RETURN_TO_FARM_REAL_TARGET_REAL_HIT', Boolean(target && hit), { target, hit }, 'COMBAT');
  return result.finish();
}

// Uses the existing Player command path and observer. observation() must read
// a Native case trace/receipts; it cannot synthesize them from polling or an
// oracle. No such dedicated Native adapter is admitted at the current tuple.
export function createSupplyMatrixDriver(ctx, { openObserver, submit }) {
  let observer;
  let startCommandId;
  return {
    async open(testCase, pre) {
      observer = await openObserver(ctx);
      if (observer.first?.map !== pre.map || observer.first?.runtimeMode !== 'PERSISTENT_IDLE')
        throw new Error('MATRIX_OBSERVER_PRECONDITION_MISMATCH');
    },
    async start(testCase) {
      const result = new ScenarioResult('S_supply_matrix_' + testCase.id);
      const sent = await submit(ctx, result, 'supply-matrix:' + testCase.id + ':start', () => ctx.api.automation('start'));
      startCommandId = sent.entry.commandId;
      return { ...sent.entry, receipt: sent.terminal?.receipt ?? null };
    },
    async observe(testCase, timeoutMs) {
      const transport = ctx.supplyMatrixFixtureTransport;
      if (typeof transport?.observation !== 'function') throw new Error('NATIVE_SUPPLY_MATRIX_TRACE_UNAVAILABLE');
      // The adapter owns the bounded, authenticated Native trace read, with
      // start boundary, case identity and durable receipt correlation.
      const evidence = await transport.observation({ charId: ctx.charId, caseId: testCase.id,
        startCommandId, window: observer.summary().mapLog, timeoutMs });
      await observer.poll();
      return { ...evidence, observer: observer.summary(), errors: [...(evidence.errors ?? []), ...observer.errors] };
    },
    async stop(testCase) {
      const result = new ScenarioResult('S_supply_matrix_' + testCase.id);
      const sent = await submit(ctx, result, 'supply-matrix:' + testCase.id + ':stop', () => ctx.api.automation('stop'));
      return { ...sent.entry, receipt: sent.terminal?.receipt ?? null };
    },
  };
}

export async function runSupplyMatrix(ctx, dependencies = {}) {
  const result = new ScenarioResult('S_supply_matrix', { matrix: 'A-F', evidenceKind: 'RUNTIME_REQUIRED' });
  result.evidence.plan = supplyMatrixPlan();
  result.evidence.cases = [];
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  // The default transport fails closed until a dedicated Native fixture is
  // admitted. Never fall back to TEST_PLAYER, SQL writes or generic GM items.
  const driver = dependencies.driver ?? ctx.supplyMatrixDriver;
  const transport = dependencies.transport ?? ctx.supplyMatrixFixtureTransport;
  for (const testCase of SUPPLY_LIVE_MATRIX) {
    const fixture = createSupplyMatrixFixture(transport);
    const child = new ScenarioResult('S_supply_matrix_' + testCase.id, testCase);
    let captured = false;
    let started = false;
    let stopped = false;
    try {
      const admitted = await fixture.admit(ctx.charId);
      if (!admitted.ok) {
        child.block(admitted.reason);
      } else if (!driver || ['open', 'start', 'observe', 'stop'].some((name) => typeof driver[name] !== 'function')) {
        child.block('SUPPLY_MATRIX_AUTHORITATIVE_DRIVER_REQUIRED');
      } else {
        child.evidence.baseline = await fixture.capture(); captured = true;
        child.evidence.fixture = await fixture.prepare(testCase);
        await driver.open(testCase, child.evidence.fixture.readback);
        started = true; // A lost start response also requires stop/cleanup.
        const command = await driver.start(testCase);
        child.commands.push(command);
        if (command?.outcome !== 'CONFIRMED' || !command.commandId)
          child.fail({ layer: 'COMMAND_TERMINAL', expected: 'Player start CONFIRMED',
            actual: command?.outcome ?? 'NO_COMMAND' });
        else {
          const observation = await driver.observe(testCase, ctx.timeouts?.supplyMs ?? 300_000);
          if (observation.charId !== ctx.charId || observation.originalMap !== child.evidence.fixture.readback.map ||
              observation.caseId !== testCase.id || observation.startCommandId !== command.commandId)
            child.fail({ layer: 'EVENT_LEDGER', expected: 'exact fixture identity and original map', actual: 'CASE_BINDING_MISMATCH' });
          else {
            const verified = verifySupplyMatrixCase(testCase, observation);
            child.invariants = verified.invariants;
            child.evidence.observation = verified.evidence.observation;
            if (verified.failure) { child.failure = verified.failure; child.status = STATUS.FAIL; }
            else child.status = verified.status;
            if (verified.blockedReason) child.blockedReason = verified.blockedReason;
          }
        }
      }
    } catch (error) {
      child.fail({ layer: 'FIXTURE', expected: 'bounded fixture/Player execution', actual: error.message });
    } finally {
      if (started) {
        try {
          const stopCommand = await driver.stop(testCase); child.commands.push(stopCommand);
          if (stopCommand?.outcome !== 'CONFIRMED' || !stopCommand.commandId) throw new Error('PLAYER_STOP_NOT_CONFIRMED');
          // Set only after authoritative terminal confirmation.
          child.evidence.playerStopped = true;
        } catch (error) {
          child.evidence.cleanupFailure = error.message;
          child.fail({ layer: 'COMMAND_TERMINAL', expected: 'Player stop CONFIRMED before restore', actual: error.message });
        }
      }
      stopped = !started || child.evidence.playerStopped === true;
      if (captured && stopped) {
        try { child.evidence.cleanup = await fixture.cleanup(); }
        catch (error) {
          child.evidence.cleanupFailure = error.message;
          child.fail({ layer: 'FIXTURE', expected: 'durable baseline restored and read back', actual: error.message });
        }
      }
      if (captured && !stopped) child.evidence.baselineRestorePending = true;
      child.finish(); result.evidence.cases.push(child.toJSON());
    }
    // A failed, ambiguous or blocked case cannot contaminate the next fixture.
    if (child.status !== STATUS.PASS) break;
  }
  const failed = result.evidence.cases.find((row) => row.status === STATUS.FAIL);
  const blocked = result.evidence.cases.find((row) => row.status === STATUS.BLOCKED);
  if (failed) { result.failure = failed.failure; return result.finish(STATUS.FAIL); }
  if (blocked) return result.block(blocked.blockedReason).finish();
  if (result.evidence.cases.length !== SUPPLY_LIVE_MATRIX.length)
    return result.block('SUPPLY_MATRIX_INCOMPLETE').finish();
  return result.finish();
}
