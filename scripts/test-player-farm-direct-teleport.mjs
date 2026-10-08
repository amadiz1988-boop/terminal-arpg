import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { isKafraAction } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { scenario } from './test-player-farm-coordinator-classification.mjs';

const account = { accountId: 1, characterId: 2 };
const starts = (f) => f.calls.filter(x => x.action === 'start_farm');
const arrive = (f, map = 'pay_fild04') => Object.assign(f.observation, {
  map, mode: 'PERSISTENT_IDLE', revision: f.observation.revision + 1,
});
const stop = (f) => f.api.stop(account, {}, { action: 'stop' });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

const remote = scenario();
await remote.select();
assert.ok(remote.durable().activation.rules.combatProfile);
assert.equal(starts(remote).length, 0, 'HTTP acceptance is not arrival');
await remote.api.reconcile();
assert.equal(starts(remote).length, 0, 'CONFIRMED teleport alone is not arrival');
arrive(remote);
await Promise.all([remote.api.reconcile(), remote.api.reconcile(), remote.api.reconcile()]);
assert.equal(starts(remote).length, 1);
assert.equal(starts(remote)[0].commandId, remote.durable().activation.commandId);
remote.observation.mode = 'AUTO_FARM';
await remote.api.reconcile();
await stop(remote);
arrive(remote);
await remote.api.reconcile();
assert.equal(starts(remote).length, 1, 'completed Farm Stop has no restart');

const stale = scenario();
await stale.select();
arrive(stale);
stale.context.readPersistentAgentLiveStatusView = async () => ({ fresh: false, map: 'pay_fild04' });
await stale.api.reconcile();
assert.equal(starts(stale).length, 0);

const corrupt = scenario();
await corrupt.select();
arrive(corrupt);
corrupt.pendingRelocations.get(2).activation.rules.targetMap = 'other_map';
await corrupt.api.reconcile();
assert.equal(starts(corrupt).length, 0, 'mismatched durable rules fail closed');

const race = scenario();
await race.select();
arrive(race);
const blocked = deferred(), entered = deferred();
race.context.readPersistentAgentLiveStatusView = async () => {
  entered.resolve(); await blocked.promise;
  return { fresh: true, map: 'pay_fild04' };
};
const callback = race.api.reconcile();
await entered.promise;
const cancelled = stop(race);
blocked.resolve();
await Promise.all([callback, cancelled]);
assert.equal(starts(race).length, 0, 'Stop fences an already-awaited arrival callback');
assert.equal(race.pendingRelocations.size, 0);
assert.equal(race.durable().cancelled, true);
await race.farmOperations.run(2, () => { throw new Error('cancelled background retry ran'); });

const same = scenario();
arrive(same);
await same.select();
assert.deepEqual(same.calls.map(x => x.action), ['start_farm']);

const town = scenario();
town.context.playerWorldMapProjection.townRows.set('payon', { kind: 'town', townTeleportAvailable: true });
town.context.playerWorldMapAvailability = async () => ({ towns: [{ map: 'payon', buttonState: 'AVAILABLE' }] });
await town.api.select(account, { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 7 }, 'payon', 'town');
arrive(town, 'payon');
await town.api.reconcile();
assert.deepEqual(town.calls.map(x => x.action), ['world_map_teleport']);

const replacement = scenario();
await replacement.select();
replacement.context.playerWorldMapProjection.farmRows.set('ver_tunn', { kind: 'farm', farmSelectionAvailable: true });
replacement.context.playerWorldMapAvailability = async () => ({ maps: [
  { map: 'ver_tunn', buttonState: 'AVAILABLE' }, { map: 'pay_fild04', buttonState: 'AVAILABLE' },
] });
replacement.observation.revision = 8;
await replacement.api.select(account, { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 8 }, 'ver_tunn');
arrive(replacement, 'pay_fild04');
await replacement.api.reconcile();
assert.equal(starts(replacement).length, 0, 'old destination cannot activate');
arrive(replacement, 'ver_tunn');
await replacement.api.reconcile();
assert.equal(starts(replacement).length, 1);
assert.equal(starts(replacement)[0].payload.targetMap, 'ver_tunn');

const invalidReplacement = scenario();
await invalidReplacement.select();
await assert.rejects(invalidReplacement.api.select(account,
  { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 7 }, 'invalid_map'), /farm_relocation_in_progress/);
assert.equal(invalidReplacement.pendingRelocations.get(2).targetMap, 'pay_fild04');

const uncertain = scenario();
await uncertain.select();
arrive(uncertain);
const submit = uncertain.context.queueOwnershipCommand;
let lostReply = true;
uncertain.context.queueOwnershipCommand = async (...args) => {
  const result = await submit(...args);
  if (args[2].action === 'start_farm' && lostReply) { lostReply = false; throw new Error('synthetic_lost_reply'); }
  return result;
};
await uncertain.api.reconcile();
await uncertain.api.reconcile();
assert.equal(new Set(starts(uncertain).map(x => x.commandId)).size, 1, 'uncertain reply reuses one SQL idempotency key');
assert.equal(new Set(starts(uncertain).map(x => x.expectedRevision)).size, 1);

// The production command boundary must fence again after asynchronous policy
// resolution; the VM command stub does not stand in for SQL/Native acceptance.
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const persistedRecoverySource = source.slice(source.indexOf('async function reconcilePersistedRelocations('),
  source.indexOf('// The coordinator deadline is route-aware'));
const deferredRecoverySource = source.slice(source.indexOf('async function reconcileDeferredFarmRestores('),
  source.indexOf('async function reconcileRelocations('));
function restartedObservers(f) {
  Object.assign(f.context, { farmOperations: createFarmOperationLifecycle(),
    isolatedTestMode: false, nativeSupplyPolicyCommandEnabled: false,
    persistedRelocationRecoveryRunning: new Set(), deferredFarmResume: new Map(),
    deferredFarmResumeRunning: new Set(),
    worldMapTeleportCatalog: f.context.playerWorldMapProjection.farmRows,
    farmSwitchReachedTarget: ({ currentMap, targetMap, mode }) => currentMap === targetMap && mode === 'AUTO_FARM',
  });
  return runInNewContext(`${persistedRecoverySource}\n${deferredRecoverySource}\n({ persisted: reconcilePersistedRelocations, deferred: reconcileDeferredFarmRestores })`, f.context);
}
const afterStopRestart = restartedObservers(race);
await afterStopRestart.persisted('2\t1\tPERSISTENT_IDLE');
await afterStopRestart.deferred('2\t1\t9\tpay_fild04\t{"targetMap":"pay_fild04"}');
assert.equal(starts(race).length, 0, 'durable cancellation blocks both restart observers');
uncertain.pendingRelocations.clear();
const afterUncertainRestart = restartedObservers(uncertain);
await afterUncertainRestart.persisted('2\t1\tPERSISTENT_IDLE');
assert.equal(new Set(starts(uncertain).map(x => x.commandId)).size, 1, 'restart reuses durable activation ID');
assert.match(source, /farmOperations\.assertCurrent\(\);\s*if \(action === 'start_farm'\) farmOperations\.recordActivation\(charId, commandId\);\s*await sql\(/);
assert.match(source, /if \(!intent \|\| intent.cancelled \|\|/);
assert.match(source, /if \(cancellation\?\.cancelled && cancellation.characterId === charId\) continue/);
const gate = createFarmOperationLifecycle();
const policyEntered = deferred(), policyRelease = deferred();
let inserts = 0;
const queueSource = source.slice(source.indexOf('async function queueOwnershipCommand('),
  source.indexOf('// P2I canonical job-commit transport.'));
const actualQueue = runInNewContext(`${queueSource}\nqueueOwnershipCommand`, {
  farmOperations: gate, ownershipActions: new Set(['start_farm']), rolloutGatedActions: new Set(),
  isKafraAction,
  runtimeMode: 'production', commandIdPattern: /^[a-f0-9-]{36}$/, randomUUID, createHash,
  nativeSupplyPolicyCommandEnabled: false,
  buildCanonicalFarmRules: async (_account, payload) => {
    policyEntered.resolve(); await policyRelease.promise; return payload;
  },
  sql: async () => { inserts++; throw new Error('unexpected SQL'); },
});
const resolving = gate.run(2, () => actualQueue(account, 2,
  { action: 'start_farm', expectedRevision: 7 }, { targetMap: 'pay_fild04' }));
await policyEntered.promise;
const stopping = gate.cancel(2, async () => {});
policyRelease.resolve();
await assert.rejects(resolving, /farm_intent_cancelled/);
await stopping;
assert.equal(inserts, 0, 'actual queue SQL fence blocks cancellation during policy await');
await tick();
console.log('DIRECT_TELEPORT_FARM_REGRESSION=PASS remote duplicate stop-before stop-after in-flight-stop replacement invalid-replacement same-map town stale-authority uncertain-reply');
