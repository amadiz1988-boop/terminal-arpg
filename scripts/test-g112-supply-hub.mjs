import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { buildTerminalRoute, buildWarpGraph } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE } from '../ops/ro-stack/persistent-agent/supply-town-services.mjs';

// Execute the actual Dashboard functions without starting services or writing fixtures.
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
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
  if (options.save !== undefined || options.failure) {
    assert.equal(Object.hasOwn(rules, 'deathSupplyServicePlan'), false, 'unavailable death plan never blocks farm or preserves caller data');
  } else {
    const death = rules.deathSupplyServicePlan;
    assert.equal(death.shopNpcName, SUPPLY_TOWN_SERVICES.payon.npc);
    assert.equal(death.storageNpcName, SUPPLY_TOWN_STORAGE.payon.npc);
    assert.equal(death.storageMenuIndex, 2);
    assert.deepEqual(plain(death.shopServiceRoute), [{ map: 'payon', x: 159, y: 96 }]);
    assert.deepEqual(plain(death.supplyServiceRoute), plain(death.shopServiceRoute));
    assert.equal(death.supplyNpcName, death.shopNpcName);
  }
  checks++;
}
// A saved town with an indoor merchant retains its physical warp route.
const graph = buildWarpGraph([{ map: 'prontera', x: 100, y: 100, to: 'prt_in', toX: 1, toY: 1, name: 'fixture', xs: 1, ys: 1 }]);
const rules = await setup({ save: { map: 'prontera' }, graph }).buildCanonicalFarmRules(account, {});
hub(rules);
assert.deepEqual(plain(rules.deathSupplyServicePlan.shopServiceRoute), buildTerminalRoute(graph, 'prontera', 'prt_in', 126, 76));
assert.equal(rules.deathSupplyServicePlan.shopNpcName, SUPPLY_TOWN_SERVICES.prontera.npc);
assert.doesNotMatch(body, /SUPPLY_HOME_REQUIRED/);
console.log(`G112_SUPPLY_HUB_PASS scenarios=${checks + 1}`);

// Actual idle-policy admission and world-map coordinator, with bounded Native
// command/readback doubles. These do not establish a live purchase or return.
const admissionStart = source.indexOf('async function ensureIdleFarmSupplyPolicy(');
const admissionEnd = source.indexOf('async function queueServerAgentRelocation(', admissionStart);
assert.ok(admissionStart > 0 && admissionEnd > admissionStart);
const admissionBody = source.slice(admissionStart, admissionEnd);
const initial = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE',
  revision: 664, liveStatus: { fresh: true, revision: 664, map: 'g8l_hub' } };
const farmAccount = { accountId: 2000102, characterId: 150069 };
function admission({ stored = null, applied = true, receipt = 'CONFIRMED',
  stale = 0, busy = false, ownershipRevision = 664, controller = initial } = {}) {
  const calls = [], pending = new Map();
  let reads = 0, sleeps = 0;
  const hubApi = setup();
  const api = runInNewContext(admissionBody + '\n({ ensureIdleFarmSupplyPolicy, queuePlayerWorldMapTeleport })', {
    Map, Set, Number, Object, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    nativeSupplyPolicyCommandEnabled: true,
    farmOperations: { owns: () => true }, pendingRelocations: pending, relocationRequests: new Set(),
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
const missingPolicy = admission({ stale: 1 });
const accepted = await missingPolicy.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10');
assert.equal(accepted.reason, 'WORLD_MAP_SUPPLY_QUEUED');
assert.equal(missingPolicy.calls[0], 'configure_supply_policy');
assert.equal(missingPolicy.calls[1], 'preflight:665');
assert.equal(missingPolicy.calls[2].action, 'prepare_farm_switch');
assert.equal(missingPolicy.calls[2].expectedRevision, 665);
assert.equal(missingPolicy.calls[2].payload.shopNpcName, 'G8L_HubMerchant');
assert.equal(missingPolicy.calls[2].payload.farmRules.targetMap, 'prt_fild10');
assert.equal(missingPolicy.pending.get(150069).stage, 'WAIT_PREPARED_FARM');
assert.equal(missingPolicy.sleeps(), 1);
await assert.rejects(missingPolicy.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10'), /farm_relocation_in_progress/);
assert.equal(missingPolicy.calls.filter(call => call === 'configure_supply_policy').length, 1);
const configured = admission({ stored: { supplyPolicy: { enabled: true } } });
await configured.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10');
assert.equal(configured.calls[0], 'preflight:664', 'confirmed Native policy is not overwritten');
for (const options of [{ applied: false }, { receipt: 'QUEUED' }, { busy: true }, { ownershipRevision: 665 }, { stale: 10 }]) {
  const denied = admission(options);
  await assert.rejects(denied.queuePlayerWorldMapTeleport(farmAccount, initial, 'prt_fild10'));
  assert.equal(denied.calls.some(call => typeof call === 'object'), false, 'denial cannot enqueue teleport/prepare');
  assert.ok(denied.reads() <= 5 && denied.sleeps() <= 4);
}
const town = admission();
await town.queuePlayerWorldMapTeleport(farmAccount, initial, 'prontera', 'town');
assert.equal(town.calls.length, 1);
assert.equal(town.calls[0].action, 'world_map_teleport', 'town travel does not configure supply');
console.log('G112_IDLE_SUPPLY_ADMISSION_PASS scenarios=9 live=NOT_RUN');
