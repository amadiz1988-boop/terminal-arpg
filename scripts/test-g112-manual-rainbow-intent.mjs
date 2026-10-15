import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import * as teleportDedupe from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const slice = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
const body = slice('const teleportRequests = createTeleportRequestDedupe();', 'async function queuePlayerWorldMapTeleport(');
const account = { accountId: 1, characterId: 2 };
const state = (phase, revision = 7, hp = 10) => ({ available: true, controller: 'SERVER_AGENT',
  agentMode: phase === 'AUTO_FARM' ? 'AUTO_FARM' : 'PERSISTENT_IDLE', revision,
  liveStatus: { fresh: true, resident: true, hp, revision, phase: 'IDLE', runtimePhase: phase, ageMs: 0 } });
function setup({ states = [state('DEATH_TOWN_MAINTENANCE'), state('DEATH_TOWN_MAINTENANCE', 8), state('IDLE', 8)],
  receipt = { status: 'CONFIRMED', resultingRevision: 8 }, hook,
  nativeState = null, lastCommand = { status: 'CONFIRMED' } } = {}) {
  let marker, reads = 0, sleeps = 0, selected;
  const calls = [], farmOperations = createFarmOperationLifecycle();
  const pendingRelocations = new Map([[2, { targetMap: 'old' }]]), deferredFarmResume = new Map([[2, {}]]);
  const api = runInNewContext(body + '\nqueueManualRainbowIntent', {
    ...teleportDedupe, Map, Number, Date, farmOperations, pendingRelocations, deferredFarmResume, LIVE_STATUS_MAX_AGE_MS: 15000,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', randomUUID: () => 'manual-1',
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    playerWorldMapProjection: { farmRows: new Map([['field', { kind: 'farm', farmSelectionAvailable: true }]]),
      townRows: new Map([['town', { kind: 'town', townTeleportAvailable: true }]]) },
    persistedRelocationPath: () => 'memory', writeJsonAtomic: async (_, value) => { marker = value; },
    readPersistedRelocation: async () => marker,
    readCharacterControllerStatus: async () => { selected = states[Math.min(reads++, states.length - 1)]; return selected; },
    readPersistentAgentLiveStatusRow: async () => selected.liveStatus,
    readAgentStateRow: async () => nativeState,
    getOwnershipCommand: async () => lastCommand,
    queueOwnershipCommand: async (...args) => { calls.push(args); return { commandId: 'stop-1' }; },
    waitForResetCommand: async () => receipt,
    sleep: async () => { sleeps++; if (hook) await hook({ farmOperations }); },
    queuePlayerWorldMapTeleport: async (_, current, map, kind) => {
      assert.equal(pendingRelocations.size, 0); assert.equal(deferredFarmResume.size, 0);
      calls.push({ map, kind, revision: current.revision }); return { map, kind };
    },
  });
  return { run: (kind = 'farm') => api(account, kind === 'farm' ? 'field' : 'town', kind),
    calls, farmOperations, marker: () => marker, reads: () => reads, sleeps: () => sleeps };
}
let checks = 0;
const standbyState = (reason = 'FREQUENT_DEATH_STANDBY') => ({ charId: 2, accountId: 1,
  agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE', revision: 7, targetMap: 'old',
  lastCommandId: 'settled-command', targetRules: JSON.stringify({ targetMap: 'old',
    _farmRestore: { version: 1, state: 'STANDBY', reason, targetMap: 'old' } }) });
for (const [phase, reason] of [['FREQUENT_DEATH_STANDBY', 'FREQUENT_DEATH_STANDBY'],
  ['RECOVERY_BLOCKED', 'SUPPLY_RETURN_FUNDS_BLOCKED'],
  ['SUPPLY_RETURN_FUNDS_BLOCKED', 'SUPPLY_RETURN_FUNDS_BLOCKED'],
  ['DEATH_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_FUNDS_BLOCKED'],
  ['DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY', 'DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY']]) {
  for (const kind of ['farm', 'town']) {
    const nativeState = standbyState(reason), before = nativeState.targetRules;
    const f = setup({ states: [state(phase)], nativeState }); await f.run(kind);
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].kind, kind);
    assert.equal(f.calls[0].revision, 7); assert.equal(nativeState.targetRules, before);
    assert.equal(f.calls.some(call => Array.isArray(call)), false, 'idle standby has no fake Stop'); checks++;
  }
}
for (const patch of [{ revision: 8 }, { accountId: 9 }, { controlOwner: 'PLAYER' },
  { ownershipState: 'PLAYER' }, { runtimeState: 'INACTIVE' }, { agentEnabled: false },
  { targetRules: '{}' }, { targetRules: '{invalid' }]) {
  const f = setup({ states: [state('FREQUENT_DEATH_STANDBY')], nativeState: { ...standbyState(), ...patch } });
  await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0); checks++;
}
for (const rulesPatch of [{ _farmRestore: { version: 2, state: 'STANDBY' } },
  { _farmContinuationCancelled: true }, { _pendingFarmSwitch: { stage: 'ACCEPTED' } },
  { _farmRestore: { version: 1, state: 'DEFERRED', reason: 'OFF_TARGET_MAP', targetMap: 'old' } }]) {
  const nativeState = standbyState();
  nativeState.targetRules = JSON.stringify({ ...JSON.parse(nativeState.targetRules), ...rulesPatch });
  const f = setup({ states: [state('FREQUENT_DEATH_STANDBY')], nativeState });
  await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0); checks++;
}
const pendingStandby = setup({ states: [state('FREQUENT_DEATH_STANDBY')],
  nativeState: standbyState(), lastCommand: { status: 'QUEUED' } });
await assert.rejects(pendingStandby.run(), /WORLD_MAP_BUSY/);
assert.equal(pendingStandby.calls.length, 0); checks++;
for (const reason of ['DEATH_RETURN_INVALID_CONTEXT', 'UNKNOWN', 'SUPPLY_STORAGE_CAPACITY_OR_TRANSACTION_FAILED']) {
  const f = setup({ states: [state('RECOVERY_BLOCKED')], nativeState: standbyState(reason) });
  await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0); checks++;
}
for (const phase of ['SUPPLY_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_FUNDS_BLOCKED']) {
  const f = setup({ states: [state(phase)], nativeState: null });
  await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0); checks++;
}
for (const status of ['CONFIRMED', 'QUEUED']) {
  const nativeState = standbyState('SUPPLY_RETURN_FUNDS_BLOCKED');
  const rules = JSON.parse(nativeState.targetRules);
  rules._pendingFarmSwitch = { stage: 'BLOCKED', commandId: 'service-command' };
  nativeState.targetRules = JSON.stringify(rules);
  const f = setup({ states: [state('RECOVERY_BLOCKED')], nativeState, lastCommand: { status } });
  if (status === 'CONFIRMED') {
    await f.run(); assert.equal(f.calls[0].kind, 'farm');
    assert.equal(JSON.parse(nativeState.targetRules)._pendingFarmSwitch.stage, 'BLOCKED', 'Native prepare keeps blocked-service admission');
  } else { await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0); }
  checks++;
}
for (const kind of ['farm', 'town']) {
  const test = setup(); await test.run(kind);
  assert.equal(test.calls.length, 2); assert.equal(test.calls[0][2].action, 'stop_farm');
  assert.equal(test.calls[0].length, 3, 'Stop has no nextFarmMap payload');
  assert.equal(test.calls[1].revision, 8); assert.equal(test.calls[1].kind, kind);
  assert.equal(test.sleeps(), 2, 'raw death maintenance is not presentation IDLE');
  let resumed = false; await test.farmOperations.run(2, () => { resumed = true; });
  assert.equal(resumed, true, 'new explicit farm can reconcile after cancellation'); checks++;
}
for (const options of [
  { receipt: { status: 'QUEUED' } }, { receipt: { status: 'REJECTED', reasonCode: 'DENIED' } },
  { receipt: { status: 'CONFIRMED' } }, { states: [state('DEATH_TOWN_MAINTENANCE'), state('IDLE', 9)] },
  { states: [state('DEATH_TOWN_MAINTENANCE'), state('DEATH_TOWN_MAINTENANCE', 8)] },
  { states: [state('DEAD', 7, 0)] },
  { states: [{ ...state('IDLE'), controller: 'PLAYER' }] },
  { states: [{ ...state('IDLE'), liveStatus: { ...state('IDLE').liveStatus, revision: 6 } }] },
  { states: [{ ...state('IDLE'), liveStatus: { ...state('IDLE').liveStatus, ageMs: 16000 } }] },
]) {
  const test = setup(options); await assert.rejects(test.run());
  assert.equal(test.calls.some(call => call.kind), false); assert.ok(test.reads() <= 40);
  assert.ok(test.calls.length <= 1, 'no repeated Stop');
  assert.equal(test.marker().cancelled, true); assert.equal(test.marker().manualIntent.targetMap, 'field'); checks++;
}
const death = setup({ states: [state('DEAD', 7, 0), state('AUTO_FARM'), state('IDLE', 8)] });
await death.run(); assert.equal(death.calls.length, 2); checks++;
const delayedRevision = setup({ states: [state('AUTO_FARM'), state('IDLE', 7), state('IDLE', 8)] });
await delayedRevision.run(); assert.equal(delayedRevision.calls[1].revision, 8); checks++;
// The real coordinator must create a new explicit farm activation after the fence.
const actualQueue = slice('async function queuePlayerWorldMapTeleport(', 'async function queueServerAgentRelocation(');
const operations = createFarmOperationLifecycle(); let activated = 0;
const queueContext = {
  ...teleportDedupe, farmOperations: operations, pendingRelocations: new Map(), relocationRequests: new Set(),
  playerWorldMapProjection: { farmRows: new Map([['field', { kind: 'farm', farmSelectionAvailable: true }]]) },
  mapRoutingIndex: { maps: {} }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
  farmSelectionActivation: async (_, map, recovering) => {
    assert.equal(recovering, false); return { commandId: 'new-start', rules: { targetMap: map } };
  },
  writePersistedRelocation: async () => {}, writeJsonAtomic: async () => {}, join: () => 'memory',
  instancesRoot: '', instanceId: () => 'test', observationConfigCache: new Map(),
  queueArrivedFarmActivation: async (_, pending) => {
    assert.equal(pending.activation.commandId, 'new-start'); activated++; return { commandId: 'new-start' };
  }, coordinatorDeadlineMsForRouteSteps: () => 1000,
};
const queue = runInNewContext(actualQueue + '\nqueuePlayerWorldMapTeleport', queueContext);
await operations.cancel(2, async () => {});
await queue(account, { ...state('IDLE', 8), liveStatus: { fresh: true, map: 'field' } }, 'field', 'farm');
assert.equal(activated, 1); checks++;
for (const mode of ['PERSISTENT_IDLE', 'AUTO_FARM']) {
  const ctx = {...queueContext, farmOperations:createFarmOperationLifecycle(), pendingRelocations:new Map(),
    relocationRequests:new Set(), nativeSupplyPolicyCommandEnabled:false,
    playerWorldMapAvailability:async()=>({maps:[{map:'field',buttonState:'AVAILABLE',cost:0,cooldownSeconds:0}]}),
    queueOwnershipCommand:async(_,__,command)=>({...command,charId:2,status:'QUEUED'}),
    HttpError:class extends Error{constructor(status,message){super(message);this.status=status;}}};
  const run=runInNewContext(actualQueue+'\nqueuePlayerWorldMapTeleport',ctx);
  const requestId='33333333-3333-4333-8333-333333333333';
  const reply=await run(account,{...state('IDLE'),agentMode:mode,liveStatus:{fresh:true,map:'origin'}},'field','farm',{requestId});
  const teleportId=teleportDedupe.teleportStepCommandId(requestId,'teleport');
  assert.equal(reply.farmCommand.commandId,'new-start');assert.equal(reply.farmCommand.charId,2);
  assert.equal((reply.teleportCommand||reply.command).commandId,teleportId);
  assert.equal(reply.command.action,mode==='AUTO_FARM'?'stop_farm':'world_map_teleport');checks++;
}
const interrupted = setup({ hook: async ({ farmOperations }) => { void farmOperations.cancel(2, async () => {}); } });
await assert.rejects(interrupted.run(), /farm_intent_cancelled/); assert.equal(interrupted.calls.length, 1); checks++;
// Exercise actual API handler and readback with injected transports only.
const handler = slice("    if (url.pathname === '/api/saved-town'", "    if (url.pathname === '/api/job-change'");
let queued = 0;
const save = runInNewContext('(async function(mapId) {\n' + handler + '\n})', {
  account, url: { pathname: '/api/saved-town' }, request: { method: 'POST' }, response: {},
  requestBody: async () => ({ mapId: 'prontera' }), SERVER_AGENT_OWNER: 'SERVER_AGENT',
  HttpError: class extends Error { constructor(status, message) { super(message); } }, queueOwnershipCommand: async () => { queued++; },
});
await assert.rejects(save(), /HUB_SAVE_REQUIRED/); assert.equal(queued, 0); checks++;
let savePayload;
const saveHub = runInNewContext('(async function() {\n' + handler + '\n})', {
  account, url: { pathname: '/api/saved-town' }, request: { method: 'POST' }, response: {},
  requestBody: async () => ({ mapId: 'g8l_hub' }), SERVER_AGENT_OWNER: 'SERVER_AGENT',
  HttpError: class extends Error { constructor(status, message) { super(message); } },
  readCharacterControllerStatus: async () => ({ ...state('IDLE'), liveStatus: { fresh: true, map: 'g8l_hub' } }),
  queueOwnershipCommand: async (_, __, command, payload) => { savePayload = payload; return { status: 'QUEUED' }; },
  json: (_, status, value) => ({ status, ...value }),
});
const acceptedSave = await saveHub(); assert.equal(acceptedSave.status, 202);
assert.equal(acceptedSave.command.status, 'QUEUED');
assert.equal(JSON.stringify(savePayload), JSON.stringify({ targetMap: 'g8l_hub', saveX: 19, saveY: 16 })); checks++;
const availabilityBody = slice('async function playerWorldMapAvailability(', 'const webExperienceRegistry');
for (const [saved, valid] of [['prontera\t150\t33', false], ['g8l_hub\t19\t16', true], ['g8l_hub\t1\t1', false]]) {
  const get = runInNewContext(availabilityBody + '\nplayerWorldMapAvailability', {
    sql: async () => '10\t100\t0\t' + saved, readPersistentAgentLiveStatusView: async () => null,
    worldMapTownFlagMaps: new Set(['prontera']), playerWorldMapProjection: { farmRows: new Map(),
      townRows: new Map([['prontera', { map: 'prontera', kind: 'town' }], ['g8l_hub', { map: 'g8l_hub', kind: 'town' }]]) },
  });
  const result = await get(account); assert.equal(result.player.savedTownSetupRequired, !valid);
  assert.equal(result.towns[0].savedPoint, null); assert.equal(result.towns[0].saveAvailable, false);
  assert.equal(result.towns[1].saveAvailable, true); checks++;
}
assert.match(source, /manualIntent: value.manualIntent/);
assert.match(source, /queueManualRainbowIntent\(account, body.mapId, 'farm', body.requestId\)/);
assert.match(source, /queueManualRainbowIntent\(account, body.mapId, 'town', body.requestId\)/);
console.log(`G112_MANUAL_RAINBOW_PASS scenarios=${checks} live=NOT_RUN`);
