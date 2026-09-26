// Source characterization only: known gaps below are not acceptance PASS.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { W1_ACTION, buildW1CommandPayload } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const browser = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source boundary: ${start}`);
  return source.slice(a, b);
}
const selectSource = between('async function queuePlayerWorldMapTeleport(', 'async function queueServerAgentRelocation(');
const reconcileSource = between('async function reconcileRelocations()', 'const relocationRequests =');
const stopSource = between('async function queueCanaryAutomation(', 'function parseNoviceCommandRow(');
const clearSource = between('async function clearPersistedRelocation(', 'const persistedRelocationRecoveryRunning =');
const account = { accountId: 1, characterId: 2 };
function scenario() {
  const calls = [], pendingRelocations = new Map();
  const observation = { map: 'prontera', mode: 'PERSISTENT_IDLE', revision: 7 };
  let durable = false;
  const context = {
    console, pendingRelocations, relocationRequests: new Set(),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', W1_ACTION, buildW1CommandPayload,
    nativeSupplyPolicyCommandEnabled: true,
    HttpError: class extends Error {},
    playerWorldMapProjection: { farmRows: new Map([['pay_fild04', {
      kind: 'farm', farmSelectionAvailable: true, name: 'Field', landing: { x: 10, y: 10 },
    }]]), townRows: new Map() },
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    mapRoutingIndex: { maps: {} },
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'pay_fild04', buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 60 }] }),
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    loadNativeSupplyPolicy: async () => nativeSupplyPolicy(defaultCanonicalConfig()),
    writePersistedRelocation: async () => { durable = true; },
    persistedRelocationPath: () => '/in-memory-only',
    unlink: async () => { durable = false; },
    queueOwnershipCommand: async (_account, _charId, body, payload) => {
      const commandId = `synthetic-${calls.length + 1}`;
      calls.push({ ...body, payload, commandId });
      return { commandId, status: 'CONFIRMED' };
    },
    getOwnershipCommand: async () => ({ status: 'CONFIRMED' }),
    readAgentStateRow: async () => ({ controlOwner: 'SERVER_AGENT', agentMode: observation.mode, revision: observation.revision }),
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: observation.map }),
    readCharacterSavePoint: async () => ({ map: 'prontera' }),
    readServerAgentDialog: async () => ({ active: false }),
    relocationAccount: () => account,
    join: (...parts) => parts.join('/'), instancesRoot: '/in-memory-only', instanceId: String,
    writeJsonAtomic: async () => {}, observationConfigCache: new Map(),
  };
  const api = runInNewContext(`${clearSource}\n${selectSource}\n${reconcileSource}\n${stopSource}\n({ select: queuePlayerWorldMapTeleport, reconcile: reconcileRelocations, stop: queueCanaryAutomation })`, context);
  return { calls, pendingRelocations, observation, api, durable: () => durable,
    select: () => api.select(account, { liveStatus: { fresh: true, map: observation.map }, agentMode: observation.mode, revision: observation.revision }, 'pay_fild04') };
}

const normal = scenario();
await normal.select();
assert.deepEqual(normal.calls.map(x => x.action), ['world_map_teleport']);
assert.equal(normal.pendingRelocations.get(2).stage, 'WAIT_WORLD_MAP_ARRIVAL');
await normal.api.reconcile();
assert.equal(normal.calls.length, 1, 'no start before authoritative arrival');
Object.assign(normal.observation, { map: 'pay_fild04', revision: 8 });
await normal.api.reconcile();
assert.deepEqual(normal.calls.map(x => x.action), ['world_map_teleport', 'start_farm']);
assert.equal(normal.pendingRelocations.get(2).stage, 'WAIT_FARM');
assert.ok(normal.calls.every(x => !('parentId' in x) && !('parentIntentId' in (x.payload ?? {}))));
await normal.api.reconcile();
assert.equal(normal.calls.length, 2, 'ordinary repeated poll does not duplicate start');
normal.observation.mode = 'AUTO_FARM';
await normal.api.reconcile();
assert.equal(normal.pendingRelocations.size, 0);
assert.equal(normal.durable(), false);

// Nearest source state: an existing navigation pending arrival and a legal
// NAVIGATING Stop admission. Native responses are mocked, not live evidence.
const stopped = scenario();
await stopped.select();
stopped.pendingRelocations.get(2).stage = 'WAIT_ARRIVAL';
await stopped.api.stop(account, { actions: { stopFarm: true }, actionBlockers: {},
  agentMode: 'NAVIGATING', revision: 8 }, { action: 'stop' });
assert.equal(stopped.durable(), false, 'disk intent cleared');
assert.equal(stopped.pendingRelocations.size, 1, 'KNOWN GAP: memory intent survives Stop');
Object.assign(stopped.observation, { map: 'pay_fild04', mode: 'PERSISTENT_IDLE', revision: 9 });
await stopped.api.reconcile();
assert.deepEqual(stopped.calls.map(x => x.action), ['world_map_teleport', 'stop_farm', 'start_farm'],
  'KNOWN GAP: late authoritative arrival can emit a start after Stop');

const worldMapBrowser = browser.slice(browser.indexOf('async function selectWorldMap(mapId)'), browser.indexOf('async function selectWorldMap(mapId)') + 15000);
assert.match(worldMapBrowser, /api\('\/api\/grind-target'/);
assert.match(worldMapBrowser, /JSON\.stringify\(\{ mapId \}\)/);
assert.match(browser, /\$\('#stop'\)\.onclick = \(\) => act\('stop'\)/);
assert.match(stopSource, /clearPersistedRelocation\(account\)/);
assert.doesNotMatch(clearSource, /pendingRelocations|deferredFarmResume/);

const config = defaultCanonicalConfig();
const row = defaultConfigRow('itemUse');
Object.assign(row, { item: '501' });
Object.assign(row.conditions, { hp: '< 45%', timeout: 2 });
config.combat.itemUse = [row];
config.combat.travel.flyWing.enabled = false;
const projected = resolveFarmExecutionProfile(config, { survivalEnabled: true });
assert.equal(projected.ok, true);
assert.deepEqual(projected.payload.hpPotionRules, [{ itemId: 501, belowPercent: 45, timeoutMs: 2000 }]);
assert.equal(projected.payload.huntRelocationEnabled, false);
assert.equal('hpThresholdPct' in projected.payload, false);
assert.equal('hpSafePct' in projected.payload, false);
const changed = structuredClone(config);
changed.combat.travel.teleport.hp = '35%';
assert.equal(configWriteAdmission(config, changed, { editable: true,
  capabilities: m1ConfigExecutionCapabilities(true, true) }).ok, false);
config.supply.enabled = true;
config.supply.services.storage.enabled = false;
config.supply.services.sell.enabled = true;
const policy = nativeSupplyPolicy(config);
assert.equal(policy.enabled, true);
assert.equal(policy.storageEnabled, false);
assert.equal(policy.sellEnabled, true);
assert.equal(policy.buyEnabled, config.supply.services.buy.enabled);

console.log(JSON.stringify({ characterization: 'PASS', authority: 'SOURCE_VM_MOCK_ONLY',
  coordinator: 'TRAVEL_THEN_SEPARATE_START_FARM', travelCommands: 1, startCommands: 1,
  sameParent: false, repeatedPollExtraStart: 0, stopMemoryCancellation: 'KNOWN_GAP_REPRODUCED',
  postStopStartCommands: 1, settingsProjection: 'PASS', productAcceptance: 'BLOCKED' }, null, 2));
