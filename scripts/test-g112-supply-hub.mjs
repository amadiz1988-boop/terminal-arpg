import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { buildTerminalRoute, buildWarpGraph } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE } from '../ops/ro-stack/persistent-agent/supply-town-services.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

// Execute the actual Dashboard functions without starting services or writing fixtures.
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function buildCanonicalFarmRules(');
const end = source.indexOf('// True when the character is owned', start);
assert.ok(start > 0 && end > start);
const body = source.slice(start, end);
const merchant = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/merchant.json', import.meta.url)));
const storage = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/kafra.json', import.meta.url)));
const plain = value => JSON.parse(JSON.stringify(value));
function setup({ save = { map: 'payon' }, enabled = true, flag = true, graph = new Map(), failure } = {}) {
  let reads = 0;
  const api = runInNewContext(body + '\n({ buildCanonicalFarmRules, nativeSupplyServicePlan })', {
    Map, Number, Object, SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE, buildTerminalRoute,
    instancesRoot: 'unused', nativeSupplyPolicyCommandEnabled: flag,
    loadCanonicalConfig: async () => ({ config: { combat: { profile: 'NORMAL' } } }),
    resolveFarmExecutionProfile: () => ({ ok: true, payload: { skillEnabled: false } }),
    nativeSupplyPolicy: () => ({ enabled }),
    readCharacterSavePoint: async () => { reads++; if (failure === 'save') throw Error('save unavailable'); return save; },
    serverAgentWarpGraph: async () => { if (failure === 'graph') throw Error('graph unavailable'); return graph; },
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    console: { warn() {} },
  });
  return { ...api, reads: () => reads };
}
const account = { accountId: 1, characterId: 2 };
function hub(plan) {
  assert.equal(plan.shopNpcName, merchant.npcId);
  assert.equal(plan.storageNpcName, storage.npcId);
  assert.equal(plan.storageMenuIndex, 1);
  assert.deepEqual(plain(plan.shopServiceRoute), [{ map: 'g8l_hub', x: merchant.position.approachX, y: merchant.position.approachY }]);
  assert.deepEqual(plain(plan.storageServiceRoute), [{ map: 'g8l_hub', x: storage.position.approachX, y: storage.position.approachY }]);
}
let checks = 0;
for (const options of [{}, { enabled: false }, { flag: false }, { save: null },
  { save: { map: 'unsupported' } }, { failure: 'save' }, { failure: 'graph' },
  { save: { map: 'prontera' } }]) {
  const api = setup(options);
  hub(await api.nativeSupplyServicePlan(account));
  assert.equal(api.reads(), 0, 'normal supply does not read the savepoint');
  const rules = await api.buildCanonicalFarmRules(account, { targetMap: 'prt_fild08', deathSupplyServicePlan: { spoofed: true } });
  hub(rules);
  assert.equal(rules.targetMap, 'prt_fild08');
  assert.deepEqual(plain(rules.supplyServiceRoute), plain(rules.shopServiceRoute));
  assert.equal(rules.supplyNpcName, merchant.npcId);
  hub(rules.deathSupplyServicePlan);
  assert.deepEqual(plain(rules.deathSupplyServicePlan.supplyServiceRoute), plain(rules.shopServiceRoute));
  assert.equal(rules.deathSupplyServicePlan.supplyNpcName, merchant.npcId);
  assert.equal(api.reads(), 0, 'death supply never reads a legacy savepoint');
  checks++;
}
// An old indoor-merchant savepoint cannot redirect death maintenance away from Hub.
const graph = buildWarpGraph([{ map: 'prontera', x: 100, y: 100, to: 'prt_in', toX: 1, toY: 1, name: 'fixture', xs: 1, ys: 1 }]);
const rules = await setup({ save: { map: 'prontera' }, graph }).buildCanonicalFarmRules(account, {});
hub(rules);
hub(rules.deathSupplyServicePlan);
assert.doesNotMatch(body, /SUPPLY_HOME_REQUIRED/);
console.log(`G112_SUPPLY_HUB_PASS scenarios=${checks + 1}`);

// Actual idle-policy admission and world-map coordinator, with bounded Native
// command/readback doubles. These do not establish a live purchase or return.
const admissionStart = source.indexOf('async function ensureIdleFarmSupplyPolicy(');
const admissionEnd = source.indexOf('\n// ---------------------------------------------------------------------------', source.indexOf('async function queuePlayerWorldMapTeleport(', admissionStart));
assert.ok(admissionStart > 0 && admissionEnd > admissionStart);
const ensureEnd = source.indexOf('const teleportRequests =', admissionStart);
const queueStart = source.indexOf('async function queuePlayerWorldMapTeleport(', ensureEnd);
assert.ok(ensureEnd > admissionStart && queueStart > ensureEnd);
const refusalStart = source.indexOf('function worldMapSelectionRefusal(');
const refusalEnd = source.indexOf('\n// W2 fix17', refusalStart);
assert.ok(refusalStart > 0 && refusalEnd > refusalStart);
const admissionBody = source.slice(admissionStart, ensureEnd) + '\n' + source.slice(refusalStart, refusalEnd) + '\n' + source.slice(queueStart, admissionEnd);
const initial = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE',
  revision: 664, liveStatus: { fresh: true, revision: 664, map: 'g8l_hub' } };
const farmAccount = { accountId: 2000102, characterId: 150069 };
function admission({ stored = null, applied = true, receipt = 'CONFIRMED',
  stale = 0, busy = false, pushed = true, ownershipRevision = 664, controller = initial } = {}) {
  const calls = [], pending = new Map();
  let reads = 0, sleeps = 0;
  const hubApi = setup();
  const api = runInNewContext(admissionBody + '\n({ ensureIdleFarmSupplyPolicy, queuePlayerWorldMapTeleport })', {
    Map, Set, Number, Object, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    nativeSupplyPolicyCommandEnabled: true,
    farmOperations: createFarmOperationLifecycle(), pendingRelocations: pending,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, teleportStepCommandId,
    grindTargetCommits: new Map(), observationConfigCache: new Map(),
    readFile: async () => { throw Object.assign(Error('fixture absent'), {code: 'ENOENT'}); },
    unlink: async () => {}, writeJsonAtomic: async () => {},
    join: (...parts) => parts.join('/'), instancesRoot: '/fixture', instanceId: String,
    normalizeGrindTarget: runInNewContext('(' + source.slice(source.indexOf('function normalizeGrindTarget('), source.indexOf('\nasync function readCharacterSavePoint(')) + ')', {FARM_MAP_SOURCE: {PLAYER_OVERRIDE: 'PLAYER_OVERRIDE'}}), FARM_MAP_SOURCE: {PLAYER_OVERRIDE: 'PLAYER_OVERRIDE'}, mapRoutingIndex: {maps: {}},
    awaitLiveRevision: async (charId, revision) => {
      assert.equal(charId, farmAccount.characterId); assert.equal(revision, 665); return pushed;
    },
    playerWorldMapProjection: { farmRows: new Map([['prt_fild10', {
      kind: 'farm', farmSelectionAvailable: true, landing: { x: 23, y: 122 },
    }]]), townRows: new Map([['prontera', { kind: 'town', townTeleportAvailable: true }]]) },
    getOwnershipStatus: async () => ({ revision: ownershipRevision, targetRules: stored }),
    configureSavedNativeSupplyPolicy: async () => { calls.push('configure_supply_policy');
      return { applied, reason: 'SUPPLY_POLICY_REJECTED', command: { status: receipt, resultingRevision: 665 } }; },
    readCharacterControllerStatus: async () => { reads++; return { ...controller,
      controller: 'SERVER_AGENT', agentMode: busy ? 'AUTO_FARM' : 'PERSISTENT_IDLE', revision: 665,
      liveStatus: { fresh: true, revision: reads <= stale ? 664 : 665, map: 'g8l_hub' } }; },
    sleep: async () => { sleeps++; },
    readFarmMapSupplyPreflight: async (_account, status) => {
      calls.push(`preflight:${status.revision}`);
      return { allowed: false, reason: 'SUPPLY_REQUIRED', supplyReason: 'SUPPLY_ITEM_LOW' };
    },
    writePersistedRelocation: async () => {},
    nativeSupplyServicePlan: hubApi.nativeSupplyServicePlan,
    buildCanonicalFarmRules: hubApi.buildCanonicalFarmRules,
    loadNativeSupplyPolicy: async () => ({ enabled: true }),
    queueOwnershipCommand: async (_account, _char, command, payload) => {
      calls.push({ ...command, payload }); return { commandId: 'prepare-once' };
    },
    playerWorldMapAvailability: async () => ({ towns: [{ map: 'prontera', buttonState: 'AVAILABLE', cost: 100, cooldownSeconds: 60 }] }),
    clearPersistedRelocation: async () => {},
  });
  return { ...api, calls, pending, reads: () => reads, sleeps: () => sleeps };
}
// dashboard.mjs ensureIdleFarmSupplyPolicy: confirmed Native revision push, then exactly one
// read at that revision; stale:1 must now refuse, not retry until it happens to become fresh.
const missingPolicy = admission();
const accepted = await missingPolicy.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10');
assert.equal(accepted.reason, 'WORLD_MAP_SUPPLY_QUEUED');
assert.equal(missingPolicy.calls[0], 'configure_supply_policy');
assert.equal(missingPolicy.calls[1], 'preflight:665');
assert.equal(missingPolicy.calls[2].action, 'prepare_farm_switch');
assert.equal(missingPolicy.calls[2].expectedRevision, 665);
assert.equal(missingPolicy.calls[2].payload.shopNpcName, 'G8L_HubMerchant');
assert.equal(missingPolicy.calls[2].payload.farmRules.targetMap, 'prt_fild10');
assert.equal(accepted.command.commandId, 'prepare-once');
assert.equal(missingPolicy.pending.size, 0, 'Native owns supply arrival; no Web trip record');
assert.equal(missingPolicy.reads(), 1, 'one read only after the pushed policy revision');
assert.equal(missingPolicy.sleeps(), 0, 'no timed readback loop');
const configured = admission({ stored: { supplyPolicy: { enabled: true } } });
await configured.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10');
assert.equal(configured.calls[0], 'preflight:664', 'confirmed Native policy is not overwritten');
for (const options of [{ applied: false }, { receipt: 'QUEUED' }, { busy: true }, { ownershipRevision: 665 }, { stale: 1 }, { stale: 10 }, {pushed: false}]) {
  const denied = admission(options);
  await assert.rejects(denied.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10'));
  assert.equal(denied.calls.some(call => typeof call === 'object'), false, 'denial cannot enqueue teleport/prepare');
  assert.equal(denied.reads(), options.busy || options.stale ? 1 : 0, 'only a confirmed push permits one read');
  assert.equal(denied.sleeps(), 0, 'no retry or timer readback');
}
const town = admission();
await town.queuePlayerWorldMapTeleport(farmAccount, initial, 'prontera', 'town');
assert.equal(town.calls.length, 1);
assert.equal(town.calls[0].action, 'world_map_teleport', 'town travel does not configure supply');
console.log('G112_IDLE_SUPPLY_ADMISSION_PASS scenarios=9 live=NOT_RUN');
