// Dedicated AUTO_FARM fixture lifecycle. This is an admission/readback guard,
// not a second gameplay authority. The transport must be an admitted Native
// test adapter; the existing fixed TEST_PLAYER fixture is not interchangeable.
import { DEDICATED_CHARACTER } from './fixture.mjs';
import { isDeepStrictEqual } from 'node:util';

export const MATRIX_FIXTURE_GAP = 'GAP-G8L93-DEDICATED-SUPPLY-MATRIX-FIXTURE';
export const MATRIX_POLICY = Object.freeze({ itemId: 501, minAmount: 20, maxAmount: 100,
  enabled: true, buyEnabled: true });
const METHODS = ['admission', 'capture', 'prepare', 'readback', 'restore'];
const same = isDeepStrictEqual;

export function requireFixtureReceipt(value, operation, charId, baselineId) {
  if (value?.status !== 'CONFIRMED' || !value.commandId || !value.receiptId ||
      value.charId !== charId || value.operation !== operation ||
      (baselineId && value.baselineId !== baselineId))
    throw new Error('FIXTURE_' + operation.toUpperCase() + '_NOT_CONFIRMED');
  return value;
}

export function createSupplyMatrixFixture(transport = null) {
  let admission = null;
  let baseline = null;
  let dirty = false;
  let restoreAttempted = false;
  return {
    async admit(charId) {
      if (!transport || METHODS.some((name) => typeof transport[name] !== 'function'))
        return { ok: false, reason: MATRIX_FIXTURE_GAP };
      const result = await transport.admission(charId);
      const identity = result?.identity;
      const ok = result?.authority === 'RATHENA' && result?.admitted === true &&
        identity?.charId === charId && charId !== 150105 && identity?.isTest === true &&
        identity?.groupId === 0 && identity?.name === DEDICATED_CHARACTER.characterName &&
        identity?.username === DEDICATED_CHARACTER.username &&
        result.home?.authoritative === true && result.home?.supplyServiceLegal === true &&
        result.capabilities?.deterministicPotion === true && result.capabilities?.lowHp === true &&
        result.capabilities?.durableBaseline === true && result.capabilities?.restore === true;
      if (ok) admission = result;
      return { ok, reason: ok ? null : 'DEDICATED_SUPPLY_FIXTURE_NOT_ADMITTED', admission: result };
    },
    async capture() {
      if (!admission || baseline) throw new Error('FIXTURE_CAPTURE_NOT_ALLOWED');
      const value = await transport.capture(admission.identity.charId);
      requireFixtureReceipt(value, 'capture', admission.identity.charId);
      if (!value.baselineId || value.durable !== true || !value.before ||
          value.before.runtimeMode !== 'PERSISTENT_IDLE' || !value.before.map ||
          !Number.isInteger(value.before.hp) || value.before.hp <= 0)
        throw new Error('FIXTURE_BASELINE_NOT_DURABLE_IDLE');
      baseline = value;
      return value;
    },
    async prepare(testCase) {
      if (!baseline || restoreAttempted) throw new Error('FIXTURE_PREPARE_WITHOUT_BASELINE');
      // Mark dirty before submission. Even a lost reply must enter cleanup.
      dirty = true;
      const value = await transport.prepare({ charId: admission.identity.charId,
        baselineId: baseline.baselineId, caseId: testCase.id, potion: testCase.potion,
        hpProfile: testCase.lowHp ? 'ONE_HP' : 'FULL_HP', policy: MATRIX_POLICY });
      requireFixtureReceipt(value, 'prepare', admission.identity.charId, baseline.baselineId);
      const read = await transport.readback(admission.identity.charId);
      if (read?.authority !== 'RATHENA' || read.charId !== admission.identity.charId ||
          read.runtimeMode !== 'PERSISTENT_IDLE' || read.potion !== testCase.potion ||
          !same(read.policy, MATRIX_POLICY) || read.map !== baseline.before.map ||
          read.home?.map !== admission.home.map || read.home?.supplyServiceLegal !== true ||
          !Number.isInteger(read.hp) || !Number.isInteger(read.maxHp) || read.maxHp <= 1 ||
          read.hp !== (testCase.lowHp ? 1 : read.maxHp))
        throw new Error('FIXTURE_PRECONDITION_READBACK_MISMATCH');
      return { command: value, readback: read };
    },
    async cleanup() {
      if (!baseline || !dirty) return { status: 'NOT_NEEDED' };
      if (restoreAttempted) throw new Error('FIXTURE_RESTORE_ALREADY_ATTEMPTED');
      restoreAttempted = true; // No automatic resubmission of ambiguous mutations.
      const value = await transport.restore({ charId: admission.identity.charId,
        baselineId: baseline.baselineId });
      requireFixtureReceipt(value, 'restore', admission.identity.charId, baseline.baselineId);
      const read = await transport.readback(admission.identity.charId);
      if (read?.authority !== 'RATHENA' || read.charId !== admission.identity.charId ||
          !same(read.restoredBaseline, baseline.before))
        throw new Error('FIXTURE_CLEANUP_READBACK_MISMATCH');
      dirty = false;
      return { command: value, readback: read, status: 'RESTORED' };
    },
  };
}
