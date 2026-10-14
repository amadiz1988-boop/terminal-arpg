import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('async function reconcileDeferredFarmRestores('),
  source.indexOf('async function reconcileRelocations('));
const marker = (state = 'DEFERRED', reason = 'OFF_TARGET_MAP') =>
  ({ version: 1, state, reason, targetMap: 'field' });
function fixture(rules = { targetMap: 'field', _farmRestore: marker() }, options = {}) {
  const calls = [], operations = createFarmOperationLifecycle();
  let time = 100000;
  const authority = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: 7,
    ...options.authority };
  const context = {
    isolatedTestMode: false, SERVER_AGENT_OWNER: 'SERVER_AGENT', console: { warn() {} },
    Date: { now: () => time }, farmOperations: operations,
    deferredFarmResume: new Map(), deferredFarmResumeRunning: new Set(), pendingRelocations: new Map(),
    readPersistedRelocation: async () => options.cancelled ? { cancelled: true, characterId: 2 } : null,
    readCharacterControllerStatus: async () => ({ ...authority }),
    readPersistentAgentLiveStatusView: async () => options.live ??
      ({ fresh: true, map: options.onTarget ? 'field' : 'hub' }),
    queuePlayerWorldMapTeleport: async (_account, _controller, target, kind) => {
      operations.assertCurrent(); calls.push({ action: 'teleport', target, kind });
      context.pendingRelocations.set(2, { targetMap: target });
    },
    queueOwnershipCommand: async (_account, _id, command, payload) => {
      operations.assertCurrent(); calls.push({ action: command.action, target: payload.targetMap });
      authority.agentMode = 'AUTO_FARM'; authority.revision++;
    },
  };
  if (options.pending) context.pendingRelocations.set(2, {});
  const api = runInNewContext(body + '\nreconcileDeferredFarmRestores', context);
  const row = () => [2, 1, 7, 'field', typeof rules === 'string' ? rules : JSON.stringify(rules)].join('\t');
  return { calls, context, operations, authority, tick: async () => { await api(row()); time += 30000; } };
}

for (const reason of ['FREQUENT_DEATH_STANDBY', 'SUPPLY_RETURN_FUNDS_BLOCKED', 'SUPPLY_STORAGE_CAPACITY_OR_TRANSACTION_FAILED']) {
  test('standby survives timer cycles and observer restart: ' + reason, async () => {
    const durable = { targetMap: 'field', _farmRestore: marker('STANDBY', reason) };
    for (let restart = 0; restart < 2; restart++) {
      const f = fixture(JSON.parse(JSON.stringify(durable)));
      for (let cycle = 0; cycle < 3; cycle++) await f.tick();
      assert.deepEqual(f.calls, []);
      assert.equal(durable.targetMap, 'field');
    }
  });
}
for (const [name, restore] of [
  ['missing', undefined], ['null', null], ['unknown version', { ...marker(), version: 2 }],
  ['string version', { ...marker(), version: '1' }], ['unknown state', { ...marker(), state: 'READY' }],
  ['wrong map', { ...marker(), targetMap: 'other' }], ['missing reason', { ...marker(), reason: undefined }],
  ['forged reason', { ...marker(), reason: 'PLAYER_REQUEST' }], ['scalar', 'DEFERRED'],
]) test('does not auto-resume ' + name, async () => {
  const f = fixture({ targetMap: 'field', _farmRestore: restore });
  await f.tick(); await f.tick(); assert.deepEqual(f.calls, []);
});
test('malformed rules remain idle', async () => {
  const f = fixture('{invalid'); await f.tick(); assert.deepEqual(f.calls, []);
});
for (const [name, extra, options] of [
  ['Stop tombstone', { _farmContinuationCancelled: true }, {}],
  ['pending blocked service', { _pendingFarmSwitch: { stage: 'BLOCKED' } }, {}],
  ['persisted cancellation', {}, { cancelled: true }],
  ['pending relocation', {}, { pending: true }],
  ['foreign owner', {}, { authority: { controller: 'PLAYER' } }],
  ['stale revision', {}, { authority: { revision: 8 } }],
  ['active mode', {}, { authority: { agentMode: 'AUTO_FARM' } }],
  ['stale live map', {}, { live: { fresh: false, map: 'hub' } }],
]) test('existing refusal preserved: ' + name, async () => {
  const f = fixture({ targetMap: 'field', _farmRestore: marker(), ...extra }, options);
  await f.tick(); assert.deepEqual(f.calls, []);
});
test('validated restart returns only to original target once while relocation pending', async () => {
  const f = fixture(); await f.tick(); await f.tick(); await f.tick();
  assert.deepEqual(f.calls, [{ action: 'teleport', target: 'field', kind: 'farm' }]);
});
test('validated restart already on target starts once after authoritative transition', async () => {
  const f = fixture(undefined, { onTarget: true }); await f.tick(); await f.tick();
  assert.deepEqual(f.calls, [{ action: 'start_farm', target: 'field' }]);
});
test('Stop fences an awaited automatic restore callback', async () => {
  const f = fixture();
  let release, enter;
  const blocked = new Promise(r => { release = r; });
  const entered = new Promise(r => { enter = r; });
  f.context.readPersistentAgentLiveStatusView = async () => { enter(); await blocked; return { fresh: true, map: 'hub' }; };
  const tick = f.tick(); await entered;
  const stopped = f.operations.cancel(2, async () => {});
  release(); await Promise.all([tick, stopped]);
  assert.deepEqual(f.calls, []);
});
// These tests execute the Web consumer with transport doubles. Native marker
// production, SQL CAS and live restart acceptance have separate owner evidence.
