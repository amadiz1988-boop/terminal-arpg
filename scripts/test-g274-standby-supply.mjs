// Offline replay of the production adapters. No Dashboard startup, SQL or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createLiveStatusView, buildW1CommandPayload } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { nativeFarmRunning } from '../ops/ro-stack/web-observation.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { teleportRequestId, teleportStepCommandId, manualTravelIntent } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import '../ops/ro-stack/dashboard/supply-travel-guard.js';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const { isSupplyTravelItemBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT } = globalThis.SupplyTravelGuard;

if (process.argv.includes('--json')) {
  const run = spawnSync(process.execPath, ['--test', '--test-timeout=120000', fileURLToPath(import.meta.url)],
    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 128 * 1024 });
  console.log(JSON.stringify({ result: run.status === 0 ? 'PASS' : 'FAIL',
    scope: 'OFFLINE_ADAPTER_REPLAY', output: run.stdout, error: run.stderr }));
  process.exit(run.status === 0 ? 0 : 1);
}
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
function fn(name) {
  const asyncStart = source.indexOf(`async function ${name}(`);
  const start = asyncStart >= 0 ? asyncStart : source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const end = source.indexOf('\n}', start) + 2;
  return source.slice(start, end);
}
class HttpError extends Error { constructor(status, message) { super(message); this.statusCode = status; } }
const account = { accountId: 1, characterId: 2 };
const pending = { internal: true, kind: 'farm', stage: 'SAVED_TOWN_TRAVEL', targetMap: 'prt_fild08' };
const live = (overrides = {}) => createLiveStatusView({ resident: true, ageMs: 0,
  runtimePhase: 'NAVIGATING', agentMode: 'AUTO_FARM', targetRules: { _pendingFarmSwitch: pending }, ...overrides });

test('M1 supply navigation is running and projects 補給中; normal navigation stays idle', () => {
  const supply = live();
  assert.equal(supply.supplyPhase, 'SUPPLY');
  assert.equal(nativeFarmRunning({}, false, { serverAgentReadModel: true, runtimePhase: supply.phase,
    supplyPhase: supply.supplyPhase }), true);
  for (const targetRules of [null, {}, { _pendingFarmSwitch: { ...pending, stage: 'BLOCKED' } },
    { _pendingFarmSwitch: { ...pending, stage: 'ARRIVED_PAID' } }])
    assert.equal(live({ targetRules }).supplyPhase, null);
  assert.equal(live({ agentMode: 'PERSISTENT_IDLE' }).supplyPhase, 'SUPPLY');
  assert.equal(live({ targetRules: { _farmContinuationCancelled: true,
    _pendingFarmSwitch: pending } }).supplyPhase, null);
});

test('M1 supply stays projected through Hub travel, services and return for farm and idle parents', () => {
  // Native origin/main e57b8b82 uses HUB_TRAVEL; the live DB also retains it
  // as stageBeforeBlock. SAVED_TOWN_TRAVEL is the death/older-town route.
  const stages = ['ACCEPTED', 'HUB_TRAVEL', 'SAVED_TOWN_TRAVEL', 'STORING',
    'STORED', 'SELLING_AND_BUYING', 'RETURN_PENDING'];
  for (const agentMode of ['AUTO_FARM', 'PERSISTENT_IDLE']) {
    for (const runtimePhase of ['NAVIGATING', 'AUTO_FARM', 'IDLE']) {
      for (const stage of stages) {
        const row = live({ agentMode, runtimePhase,
          targetRules: JSON.stringify({ _pendingFarmSwitch: { ...pending, stage } }) });
        assert.equal(row.supplyPhase, 'SUPPLY', `${agentMode}/${runtimePhase}/${stage}`);
      }
    }
  }
});

test('M1 projection ends at completion, cancellation or blocking and excludes unrelated navigation', () => {
  for (const stage of ['BLOCKED', 'ARRIVED_PAID', 'COMPLETED', 'FUTURE_STAGE'])
    assert.equal(live({ targetRules: { _pendingFarmSwitch: { ...pending, stage } } }).supplyPhase, null);
  for (const runtimePhase of ['DEAD', 'RESPAWNING', 'RECOVERY_BLOCKED',
    'SUPPLY_RETURN_FUNDS_BLOCKED', 'RELEASING', 'FUTURE_PHASE'])
    assert.equal(live({ runtimePhase }).supplyPhase, null);
  assert.equal(live({ agentMode: 'GO_MAP' }).supplyPhase, null);
  assert.equal(live({ targetRules: '{malformed' }).supplyPhase, null);
  assert.equal(live({ targetRules: { _pendingFarmSwitch: { ...pending, kind: 'town' } } }).supplyPhase, null);
});

test('SQL live-status parser carries the same-revision Native supply rules', async () => {
  const code = source.slice(source.indexOf('function parsePersistentAgentLiveStatusRow('),
    source.indexOf('\nasync function readPersistentAgentLiveStatusView('));
  let query;
  const fields = [2, 1, 8, 1, 100, 100, 10, 10, 20, 'g8l_hub', 1, 1,
    'NAVIGATING', 501, 0, 'SERVER_AGENT', 'SERVER_AGENT', 'ACTIVE', 'AUTO_FARM',
    '2026-10-15 20:00:00', 0, 1, 100, JSON.stringify({ _pendingFarmSwitch: pending })];
  const read = vm.runInNewContext(`${code}; readPersistentAgentLiveStatusRow`, {
    sql: async q => { query = q; return fields.join('\t'); },
    mirrorConfirms: () => false, stateSseBroker: {}, // PK-N5 2a R6: no mirror here, the row keeps its own age
  });
  assert.equal(createLiveStatusView(await read(2)).supplyPhase, 'SUPPLY');
  assert.match(query, /s\.revision\s*=\s*persistent_agent_live_status\.revision/);
  fields[23] = '';
  assert.equal(createLiveStatusView(await read(2)).supplyPhase, null);
});

function itemHarness({ itemId = 602, stopStatus = 'CONFIRMED', mode = 'AUTO_FARM' } = {}) {
  const commands = [];
  const lifecycle = createFarmOperationLifecycle();
  let revision = 8;
  const item = { itemId, inventoryIndex: 3, inventoryGeneration: 44 };
  // G8L-211 P-ASYNC-Q: use_item asks queueOwnershipCommand for the push mirror revision.
  // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
  const context = vm.createContext({ ITEM_ACTIONS, HttpError, Number, Set, Map, Date, STATE_REVISION: Symbol('push-mirror.revision'),
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    isSupplyTravelItemBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production',
    instanceId: () => 'test', currentCharacterLiveSnapshot: async () => ({
      serverAgentReadModel: true, inventory: [item] }), findInventoryEntry: rows => rows[0],
    equipmentRestriction: () => null, farmOperations: lifecycle,
    readPersistedRelocation: async () => null,
    readAgentStateRow: async () => ({ revision, agentMode: mode }),
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT',
      agentMode: mode, revision, actions: { stopFarm: true }, actionBlockers: {} }),
    queueCanaryAutomation: async (_a, _c, body) => {
      assert.equal(body.action, 'stop');
      commands.push({ action: 'stop_farm', expectedRevision: revision });
      return { command: { commandId: 'stop', status: 'QUEUED' } };
    },
    waitForResetCommand: async () => {
      if (stopStatus === 'CONFIRMED') { revision++; mode = 'PERSISTENT_IDLE'; }
      return { status: stopStatus, resultingRevision: revision };
    },
    queueOwnershipCommand: async (_a, _id, body) => { commands.push(body); return body; },
  });
  vm.runInContext(fn('queueItemAction'), context);
  return { run: context.queueItemAction, commands };
}
test('Butterfly Wing stops and confirms before use, preserving exact inventory identity', async () => {
  const h = itemHarness();
  await h.run(account, { action: 'use', inventoryIndex: 3, inventoryGeneration: 44, commandId: 'wing' });
  assert.deepEqual(h.commands.map(c => c.action), ['stop_farm', 'use_item']);
  assert.equal(h.commands[1].expectedRevision, 9);
  assert.equal(h.commands[1].itemId, 602);
  assert.equal(h.commands[1].inventoryIndex, 3);
  assert.equal(h.commands[1].inventoryGeneration, 44);
  assert.equal(h.commands[1].commandId, 'wing');
});
test('unconfirmed stop prevents Butterfly Wing use; Fly Wing retains its direct path', async () => {
  for (const stopStatus of ['QUEUED', 'FAILED', 'REJECTED']) {
    const h = itemHarness({ stopStatus });
    await assert.rejects(h.run(account, { action: 'use', inventoryIndex: 3 }));
    assert.deepEqual(h.commands.map(c => c.action), ['stop_farm']);
  }
  const fly = itemHarness({ itemId: 601 });
  await fly.run(account, { action: 'use', inventoryIndex: 3 });
  assert.deepEqual(fly.commands.map(c => c.action), ['use_item']);
});

function startHarness({ delay = 2500, conflict = false, startMap = 'g8l_hub', cancelAt = null } = {}) {
  let clock = 0, configured = false, map = startMap, mode = 'PERSISTENT_IDLE';
  const commands = [];
  const farmOperations = createFarmOperationLifecycle();
  let cancellation = null;
  const controller = () => ({ available: true, controller: 'SERVER_AGENT',
    agentMode: mode, revision: configured ? (conflict ? 10 : 9) : 8,
    farmTarget: { targetMap: 'prt_fild08' }, actions: { startFarm: true },
    liveStatus: { fresh: true, map, revision: configured && clock >= delay ? 9 : 8 } });
  const row = { kind: 'farm', farmSelectionAvailable: true, map: 'prt_fild08' };
  // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
  const context = vm.createContext({ HttpError, Number, Object, Date: { now: () => clock }, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', W1_ACTION: { START_FARM: 'start_farm', STOP_FARM: 'stop_farm' },
    farmOperations, grindTargetCommits: new Map(),
    readFile: async () => { throw Object.assign(Error('fixture target absent'), {code: 'ENOENT'}); },
    normalizeGrindTarget: vm.runInNewContext('(' + fn('normalizeGrindTarget') + ')', {FARM_MAP_SOURCE: {PLAYER_OVERRIDE: 'PLAYER_OVERRIDE'}}),
    unlink: async () => {},
    buildW1CommandPayload,
    manualRainbowAdmissions: new Map(), nativeSupplyPolicyCommandEnabled: true,
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row]]) },
    teleportRequestId, teleportStepCommandId, manualTravelIntent,
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    playerWorldMapAvailability: async () => ({ maps: [{ ...row, buttonState: 'AVAILABLE' }] }),
    mapRoutingIndex: { maps: {} }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    readPersistedRelocation: async () => null, buildCanonicalFarmRules: async (_a, rules) => rules,
    randomUUID, join, instancesRoot: 'fixture', instanceId: () => 'test', commandIdPattern: /^[a-f0-9-]{36}$/,
    writePersistedRelocation: async () => {}, clearPersistedRelocation: async () => {},
    writeJsonAtomic: async () => {}, observationConfigCache: new Map(),
    readPersistentAgentLiveStatusView: async () => controller().liveStatus,
    readAgentStateRow: async () => ({ ...controller(), controlOwner: 'SERVER_AGENT' }),
    readCharacterSavePoint: async () => ({}), readServerAgentDialog: async () => null,
    relocationAccount: () => account, console,
    getOwnershipCommand: async () => ({ status: 'CONFIRMED' }),
    loadNativeSupplyPolicy: async () => ({}),
    coordinatorDeadlineMsForRouteSteps: () => 300000,
    queueOwnershipCommand: async (_a, _id, body, payload) => {
      commands.push({ ...body, ...payload });
      return { ...body, commandId: body.commandId ?? randomUUID(), status: 'QUEUED' };
    },
    farmMapEligibility: () => ({ map: {}, farmable: true, farmSelectionAvailable: true }),
    getOwnershipStatus: async () => ({ revision: 8, targetRules: {} }),
    configureSavedNativeSupplyPolicy: async () => {
      commands.push({ action: 'configure_supply_policy' }); configured = true;
      return { applied: true, command: { status: 'CONFIRMED', resultingRevision: 9 } };
    },
    readCharacterControllerStatus: async () => controller(),
    // Replay the single Native live push, not the deleted polling coordinator.
    awaitLiveRevision: async () => {
      clock = Math.min(delay, 15000);
      if (cancelAt !== null && clock >= cancelAt) {
        clock = cancelAt; cancellation = farmOperations.cancel(2, async () => {});
      }
      return delay <= 15000;
    },
  });
  vm.runInContext(['ensureIdleFarmSupplyPolicy', 'queueCanaryAutomation', 'queuePlayerWorldMapTeleport',
    'farmSelectionActivation', 'queueArrivedFarmActivation', 'worldMapSelectionRefusal',
    'adoptWorldMapFarmTarget', 'commitGrindTarget', 'commandMayBeStored'].map(fn).join('\n'), context);
  return { run: () => context.queueCanaryAutomation(account, controller(), { action: 'start' }), commands,
    clock: () => clock, cancelled: () => cancellation };
}
test('idle hunt waits for the policy live push then sends one travel command; Native owns arrival', async () => {
  const h = startHarness();
  const result = await h.run();
  assert.equal(result.targetMap, 'prt_fild08');
  assert.deepEqual(h.commands.map(c => c.action), ['configure_supply_policy', 'world_map_teleport']);
  assert.equal(h.commands[1].targetMap, 'prt_fild08');
  assert.equal(h.commands[1].expectedRevision, 9);
  assert.equal(source.includes('async function reconcileRelocations('), false, 'no Web arrival loop or follow-up start');
});
test('idle hunt rejects revision conflict and missing export without issuing farm travel', async () => {
  for (const options of [{ conflict: true }, { delay: 16000 }]) {
    const h = startHarness(options);
    await assert.rejects(h.run());
    assert.deepEqual(h.commands.map(c => c.action), ['configure_supply_policy']);
  }
});

test('idle hunt already on the configured map sends start_farm without travel', async () => {
  const h = startHarness({ startMap: 'prt_fild08' });
  await h.run();
  assert.deepEqual(h.commands.map(c => c.action), ['start_farm']);
  assert.equal(h.commands[0].targetMap, 'prt_fild08');
  assert.equal(h.commands[0].deathRecoveryEnabled, true);
  assert.equal(h.commands[0].expectedRevision, 8);
});

test('Stop or Butterfly Wing cancels the policy wait before its single live-push continuation', async () => {
  const h = startHarness({ delay: 14000, cancelAt: 250 });
  await assert.rejects(h.run(), /farm_intent_cancelled/);
  await h.cancelled();
  assert.equal(h.clock(), 250);
  assert.deepEqual(h.commands.map(c => c.action), ['configure_supply_policy']);
});

test('Hub idle supply is Native-only; blocked and arrived stay idle, stale rows remain explicitly stale', () => {
  const idleHub = targetRules => createLiveStatusView({ resident: true, ageMs: 0, map: 'g8l_hub',
    runtimePhase: 'IDLE', agentMode: 'PERSISTENT_IDLE', targetRules });
  for (const targetRules of [null, {}, { _pendingFarmSwitch: { ...pending, stage: 'BLOCKED' } },
    { _pendingFarmSwitch: { ...pending, stage: 'ARRIVED_PAID' } }]) {
    const view = idleHub(targetRules);
    assert.equal(view.supplyPhase, null);
    assert.equal(nativeFarmRunning({}, false, { serverAgentReadModel: true,
      runtimePhase: view.phase, supplyPhase: view.supplyPhase }), false);
  }
  assert.equal(idleHub({ _pendingFarmSwitch: { ...pending, stage: 'HUB_TRAVEL' } }).supplyPhase, 'SUPPLY');
  const stale = createLiveStatusView({ resident: true, ageMs: 60_000, runtimePhase: 'IDLE',
    agentMode: 'PERSISTENT_IDLE', targetRules: { _pendingFarmSwitch: pending } });
  assert.equal(stale.fresh, false);
  assert.equal(stale.stale, true);
  assert.equal(stale.supplyPhase, 'SUPPLY'); // Keep the Native projection; freshness is not another supply authority.
});

test('Dashboard shared live-status read returns the unmodified Native projection', async () => {
  const code = [fn('liveStatusViewOf'), fn('readPersistentAgentLiveStatusView')].join('\n');
  const row = { resident: true, ageMs: 0, runtimePhase: 'IDLE', agentMode: 'PERSISTENT_IDLE' };
  const read = vm.runInNewContext(code + '; readPersistentAgentLiveStatusView', {
    createLiveStatusView, LIVE_STATUS_MAX_AGE_MS: 15000,
    pushedLiveStatusRow: async () => row,
  });
  assert.deepEqual(await read(2), createLiveStatusView(row, { maxAgeMs: 15000 }));
  row.targetRules = { _pendingFarmSwitch: pending };
  assert.equal((await read(2)).supplyPhase, 'SUPPLY');
});
