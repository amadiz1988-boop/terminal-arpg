import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { worldMapTeleportDecision } from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import { teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function queuePlayerWorldMapTeleport(');
const end = source.indexOf('\n// ---------------------------------------------------------------------------', start);
assert.ok(start >= 0 && end > start, 'current World Map action is present');

function scenario(agentMode) {
  const calls = [];
  const context = {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, // the real guard API (transparent outside an HTTP scope)
    farmOperations: createFarmOperationLifecycle(),
    teleportStepCommandId,
    grindTargetCommits: new Map(),
    normalizeGrindTarget: runInNewContext('(' + source.slice(source.indexOf('function normalizeGrindTarget('), source.indexOf('\nasync function readCharacterSavePoint(')) + ')', {FARM_MAP_SOURCE:{PLAYER_OVERRIDE:'PLAYER_OVERRIDE'}}),
    readFile: async () => { throw Object.assign(new Error('fixture target absent'), {code:'ENOENT'}); },
    farmSelectionActivation: async () => ({ commandId: 'same-map-command' }),
    queueArrivedFarmActivation: async () => { calls.push('start_farm'); return { commandId: 'same-map-command' }; },
    playerWorldMapProjection: { farmRows: new Map([['pay_fild04', {
      kind: 'farm', farmSelectionAvailable: true, name: 'Payon Field',
    }]]), townRows: new Map() },
    HttpError: class HttpError extends Error {},
    readGrindTarget: async () => ({ mapId: 'pay_fild04' }),
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    mapRoutingIndex: { maps: { pay_fild04: { levelRange: [1, 10] } } },
    writePersistedRelocation: async () => { calls.push('persist_intent'); },
    writeJsonAtomic: async () => { calls.push('write_target'); },
    join: (...parts) => parts.join('/'),
    instancesRoot: '/fixture',
    instanceId: (id) => String(id),
    observationConfigCache: new Map(),
    queueOwnershipCommand: async (_account, _charId, command) => {
      calls.push(command.action);
      return { commandId: 'same-map-command' };
    },
    clearPersistedRelocation: async () => { calls.push('clear_intent'); },
    readFarmMapSupplyPreflight: async () => { throw new Error('cross-map supply invoked'); },
    sql: async () => { throw new Error('unexpected fee or cooldown write'); },
  };
  const action = runInNewContext(source.slice(start, end) + '\nqueuePlayerWorldMapTeleport', context);
  return {
    calls,
    run: () => action(
      { accountId: 1, characterId: 2 },
      { liveStatus: { fresh: true, map: 'pay_fild04' }, agentMode, revision: 7 },
      'pay_fild04', 'farm',
    ),
  };
}

const active = scenario('AUTO_FARM');
const unchanged = await active.run();
assert.equal(unchanged.reason, 'ALREADY_ON_TARGET_MAP');
assert.deepEqual(active.calls, [], 'running farm has no restart, teleport or supply call');

const idle = scenario('PERSISTENT_IDLE');
const started = await idle.run();
assert.equal(started.reason, 'WORLD_MAP_FARM_START_QUEUED');
assert.equal(started.cost, 0);
assert.equal(started.cooldownSeconds, 0);
assert.deepEqual(idle.calls, ['write_target', 'persist_intent', 'start_farm']); // commit must precede the marker/Native wake
// W1 hotfix v2: the start_farm result comes back through the command push; the Web keeps no in-memory relocation

const sameMapPolicy = worldMapTeleportDecision({
  kind: 'farm', currentMap: 'pay_fild04', targetMap: 'pay_fild04',
  baseLevel: 67, minLevel: 10, zeny: 0, availableAt: 9999, nowSeconds: 1000,
});
assert.equal(sameMapPolicy.reason, 'ALREADY_ON_TARGET_MAP');
assert.equal(sameMapPolicy.cost, 0);
assert.equal(sameMapPolicy.cooldownRemaining, 0);
console.log('AUTO_FARM_SAME_MAP_START_PASS cases=3 teleport=0 fee=0 cooldown=0 restart=0');
