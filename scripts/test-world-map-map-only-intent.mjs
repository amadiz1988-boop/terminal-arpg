import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function queuePlayerWorldMapTeleport(');
const end = source.indexOf('\n// ---------------------------------------------------------------------------', start);
assert.ok(start >= 0 && end > start);
const section = (from, to) => {
  const begin = source.indexOf(from), finish = source.indexOf(to, begin);
  assert.ok(begin >= 0 && finish > begin, from);
  return source.slice(begin, finish);
};
const helpers = section('async function ensureIdleFarmSupplyPolicy(', '\n// G8L-197: one press')
  + section('function worldMapSelectionRefusal(', '\n// W2 fix17');

function fixture(supplyAllowed) {
  const commands = [];
  const writes = [];
  const context = {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, teleportStepCommandId,
    farmOperations: createFarmOperationLifecycle(),
    getOwnershipStatus: async () => ({revision: 7, targetRules: {supplyPolicy: {enabled: true}}}),
    grindTargetCommits: new Map(), observationConfigCache: new Map(),
    normalizeGrindTarget: runInNewContext('(' + section('function normalizeGrindTarget(', '\nasync function readCharacterSavePoint(') + ')', {FARM_MAP_SOURCE: {PLAYER_OVERRIDE: 'PLAYER_OVERRIDE'}}),
    readFile: async () => { throw Object.assign(Error('fixture target absent'), {code: 'ENOENT'}); },
    writeJsonAtomic: async (_path, value) => { writes.push(value); },
    join: (...parts) => parts.join('/'), instancesRoot: '/fixture', instanceId: String,
    farmSelectionActivation: async (_account, targetMap) => ({
      commandId: 'map-only-activation', rules: { targetMap },
    }),
    sql: async () => assert.fail('map-only intent must not query or write SQL'),
    playerWorldMapProjection: { farmRows: new Map([['tur_dun05', {
      map: 'tur_dun05', kind: 'farm', farmSelectionAvailable: true,
      name: 'Turtle Dungeon', minLevel: 90, landing: null,
    }]]), townRows: new Map() },
    HttpError: class HttpError extends Error { constructor(status, message) {
      super(message); this.status = status;
    } },
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    mapRoutingIndex: { maps: { tur_dun05: { levelRange: { min: 90, max: 94 } } } },
    nativeSupplyPolicyCommandEnabled: true,
    readFarmMapSupplyPreflight: async () => ({ allowed: supplyAllowed,
      reason: supplyAllowed ? null : 'SUPPLY_REQUIRED' }),
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'tur_dun05',
      buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 60 }] }),
    loadNativeSupplyPolicy: async () => ({ enabled: true }),
    writePersistedRelocation: async () => {},
    clearPersistedRelocation: async () => {},
    queueOwnershipCommand: async (_account, _char, command, payload) => {
      commands.push({ command, payload });
      return { commandId: 'map-only-command' };
    },
  };
  const action = runInNewContext(helpers + source.slice(start, end) + '\nqueuePlayerWorldMapTeleport', context);
  return { commands, writes, run: () => action(
    { accountId: 1, characterId: 2 },
    { liveStatus: { fresh: true, map: 'prontera' },
      agentMode: 'PERSISTENT_IDLE', revision: 7 }, 'tur_dun05', 'farm'),
  };
}

const ready = fixture(true);
const queued = await ready.run();
assert.equal(queued.reason, 'WORLD_MAP_TELEPORT_QUEUED');
assert.equal(ready.commands.length, 1);
assert.equal(ready.commands[0].command.action, 'world_map_teleport');
assert.equal(ready.commands[0].payload.targetMap, 'tur_dun05');
assert.equal(ready.commands[0].payload.anchorX, 0);
assert.equal(ready.commands[0].payload.anchorY, 0);
assert.equal(ready.writes.length, 1);
assert.equal(ready.writes[0].mapId, 'tur_dun05');
assert.equal('landing' in ready.writes[0], false);
assert.doesNotMatch(source.slice(start, end), /pendingRelocations|reconcileRelocations/);

const supply = fixture(false);
await assert.rejects(supply.run(), (error) => error.status === 409 &&
  error.message === 'WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE');
assert.equal(supply.commands.length, 0,
  'legacy supply-switch contract must not receive a guessed coordinate');
assert.equal(supply.writes.length, 0, 'missing supply landing refuses before committing a target');
assert.match(source, /anchorX: row\.landing\?\.x \?\? 0, anchorY: row\.landing\?\.y \?\? 0/);
console.log('WORLD_MAP_MAP_ONLY_INTENT_PASS cases=2 mapLevel=0,0 supplyFailClosed=YES');
