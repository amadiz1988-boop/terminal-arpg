// Isolated admission regression. Native owns remote arrival; no Web coordinator is reconstructed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { W1_ACTION, buildW1CommandPayload } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
const browser = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source boundary: ${start}`);
  return source.slice(a, b);
}
const selectSource = between('async function queuePlayerWorldMapTeleport(', '\nasync function adoptWorldMapFarmTarget(');
const activationSource = between('async function farmSelectionActivation(', 'async function ensureIdleFarmSupplyPolicy(');
const commitSource = between('async function adoptWorldMapFarmTarget(', '\n// ---------------------------------------------------------------------------');
const refusalSource = between('function worldMapSelectionRefusal(', '\n// W2 fix17');
const stopSource = between('async function queueCanaryAutomation(', 'function parseNoviceCommandRow(');
const clearSource = between('async function clearPersistedRelocation(', 'async function farmSelectionActivation(');
assert.doesNotMatch(source, /async function (?:reconcileRelocations|queueServerAgentRelocation)\(/);
const account = { accountId: 1, characterId: 2 };
export function scenario() {
  const calls = [], pendingRelocations = new Map();
  const observation = { map: 'prontera', mode: 'PERSISTENT_IDLE', revision: 7 };
  let durable = null;
  const farmOperations = createFarmOperationLifecycle();
  let serial = 0;
  const context = {
    console, pendingRelocations, relocationRequests: new Set(), farmOperations,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, teleportStepCommandId,
    grindTargetCommits: new Map(),
    readFile: async () => { throw Object.assign(new Error('memory-only absence'), {code: 'ENOENT'}); },
    normalizeGrindTarget: runInNewContext('(' + between('function normalizeGrindTarget(', '\nasync function readCharacterSavePoint(') + ')', {FARM_MAP_SOURCE: {PLAYER_OVERRIDE: 'PLAYER_OVERRIDE'}}),
    deferredFarmResume: new Map(), randomUUID: () => `activation-${++serial}`,
    commandIdPattern: /^activation-\d+$/,
    buildCanonicalFarmRules: async (_account, rules) => ({ ...rules, combatProfile: 'MELEE_DAMAGE' }),
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT',
      liveStatus: { fresh: true, map: observation.map }, agentMode: observation.mode, revision: observation.revision,
      actions: { stopFarm: observation.mode !== 'PERSISTENT_IDLE' }, actionBlockers: { stopFarm: 'nothing_to_stop' } }),
    waitForResetCommand: async () => ({ status: 'CONFIRMED' }),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', W1_ACTION, buildW1CommandPayload,
    nativeSupplyPolicyCommandEnabled: false, // supply admission is exercised by test-g112-supply-hub
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    playerWorldMapProjection: { farmRows: new Map([['pay_fild04', {
      kind: 'farm', farmSelectionAvailable: true, name: 'Field', landing: { x: 10, y: 10 },
    }]]), townRows: new Map() },
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    mapRoutingIndex: { maps: {} },
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'pay_fild04', buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 60 }] }),
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    loadNativeSupplyPolicy: async () => nativeSupplyPolicy(defaultCanonicalConfig()),
    writePersistedRelocation: async (_account, targetMap, kind, extra = {}) => {
      farmOperations.assertCurrent(); durable = { targetMap, kind, ...extra };
    },
    readPersistedRelocation: async () => durable,
    persistedRelocationPath: () => '/in-memory-only',
    unlink: async () => { durable = null; },
    queueOwnershipCommand: async (_account, _charId, body, payload) => {
      farmOperations.assertCurrent();
      const commandId = body.commandId ?? `synthetic-${calls.length + 1}`;
      if (body.action === 'start_farm') farmOperations.recordActivation(2, commandId);
      calls.push({ ...body, payload, commandId });
      return { commandId, status: 'CONFIRMED' };
    },
    getOwnershipCommand: async () => ({ status: 'CONFIRMED' }),
    readAgentStateRow: async () => ({ controlOwner: 'SERVER_AGENT', agentMode: observation.mode, revision: observation.revision }),
    getOwnershipStatus: async () => ({ revision: observation.revision,
      targetRules: { supplyPolicy: nativeSupplyPolicy(defaultCanonicalConfig()) } }),
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: observation.map }),
    readCharacterSavePoint: async () => ({ map: 'prontera' }),
    readServerAgentDialog: async () => ({ active: false }),
    relocationAccount: () => account,
    join: (...parts) => parts.join('/'), instancesRoot: '/in-memory-only', instanceId: String,
    writeJsonAtomic: async (_path, value) => { if (value.cancelled) durable = value; }, observationConfigCache: new Map(),
    coordinatorDeadlineMsForRouteSteps: () => 60000,
    readGrindTarget: async () => ({ mapId: observation.map }),
  };
  const api = runInNewContext(`${clearSource}\n${activationSource}\n${refusalSource}\n${selectSource}\n${commitSource}\n${stopSource}\n({ select: queuePlayerWorldMapTeleport, stop: queueCanaryAutomation })`, context);
  return { calls, pendingRelocations, observation, api, context, farmOperations, durable: () => durable,
    select: () => api.select(account, { liveStatus: { fresh: true, map: observation.map }, agentMode: observation.mode, revision: observation.revision }, 'pay_fild04') };
}

// Importers get the fixture without running unrelated classification assertions.
if (process.argv[1] && new URL(import.meta.url).pathname.endsWith('/' + process.argv[1].replaceAll('\\', '/').split('/').at(-1))) {
const normal = scenario();
await normal.select();
assert.deepEqual(normal.calls.map(x => x.action), ['world_map_teleport']);
assert.equal(normal.pendingRelocations.size, 0, 'Native owns arrival; no Web arrival record');
assert.equal(normal.calls[0].payload.farmRules.targetMap, 'pay_fild04');
assert.equal(normal.calls[0].payload.farmRules.combatProfile, 'MELEE_DAMAGE');
assert.equal(normal.api.reconcile, undefined, 'no fixture may reconstruct the retired arrival loop');
assert.ok(normal.calls.every(x => !('parentId' in x) && !('parentIntentId' in (x.payload ?? {}))));

const worldMapBrowser = browser.slice(browser.indexOf('async function selectWorldMap(mapId)'), browser.indexOf('async function selectWorldMap(mapId)') + 15000);
assert.match(worldMapBrowser, /api\('\/api\/grind-target'/);
assert.match(worldMapBrowser, /JSON\.stringify\(\{mapId, requestId: commandId, commandId\}\)/);
assert.match(worldMapBrowser, /waitForWorldMapAuthority\(state => state\.player\?\.currentMap === mapId && state\.player\?\.phase === 'AUTO_FARM'/);
assert.match(browser, /\$\('#stop'\)\.onclick = \(\) => act\('stop'\)/);
assert.match(stopSource, /farmOperations\.cancel\(charId/);
assert.match(stopSource, /cancelled: true, characterId: charId/);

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
config.supply.services.storage.enabled = false;
config.supply.services.sell.enabled = true;
const policy = nativeSupplyPolicy(config);
assert.equal(Object.hasOwn(policy, 'enabled'), false);
assert.equal(policy.storageEnabled, false);
assert.equal(policy.sellEnabled, true);
assert.equal(policy.buyEnabled, config.supply.services.buy.enabled);

console.log(JSON.stringify({ regression: 'PASS', authority: 'SOURCE_VM_MOCK_ONLY',
  coordinator: 'RETIRED_NATIVE_OWNS_ARRIVAL', travelCommands: 1, webArrivalStartCommands: 0,
  settingsProjection: 'PASS', liveAcceptance: 'NOT_RUN' }, null, 2));
}
