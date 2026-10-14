import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createControllerStatus } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { worldMapTeleportDecision } from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import { farmMapSupplyPreflight, farmSwitchRetryState, mayRetryFarmSwitch } from '../ops/ro-stack/persistent-agent/farm-map-supply-preflight.mjs';
import { loadCanonicalConfig, saveCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';

// Baseline mode substitutes dashboard source only; imported helpers stay current.
const dashboardSource = process.env.G8L191_SOURCE_REF
  ? execFileSync('git', ['show', `${process.env.G8L191_SOURCE_REF}:ops/ro-stack/dashboard.mjs`], { encoding: 'utf8' })
  : readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function dashboardFunction(start: string, end: string) {
  return dashboardSource.slice(dashboardSource.indexOf(start), dashboardSource.indexOf(end, dashboardSource.indexOf(start)));
}

const row = { charId: 900002, accountId: 900001, controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentEnabled: true,
  revision: 42, agentMode: 'PERSISTENT_IDLE', targetRules: JSON.stringify({
    _pendingFarmSwitch: { stage: 'BLOCKED', reason: 'SUPPLY_INVENTORY_WEIGHT_BLOCKED' },
  }) };
const controllerStatus = createControllerStatus as unknown as (input: {
  charId: number; stateRow: typeof row; rollout: { allowed: boolean };
  liveStatus: { available: boolean; resident: boolean }; farmRunning: boolean;
}) => ReturnType<typeof createControllerStatus>;
const view = (stateRow = row) => controllerStatus({ charId: row.charId, stateRow,
  rollout: { allowed: true }, liveStatus: { available: true, resident: true }, farmRunning: false });

describe('G8L-191 blocked farm wake path', () => {
  const poorTravel = { kind: 'farm', currentMap: 'g8l_hub', targetMap: 'gef_fild02',
    baseLevel: 90, minLevel: 10, zeny: 0, nowSeconds: 1000 };
  it('keeps the canonical fare for an unfunded character', () => {
    expect(worldMapTeleportDecision(poorTravel).reason).toBe('INSUFFICIENT_ZENY');
  });
  it('preserves the canonical level, fare and cooldown gates', () => {
    expect(worldMapTeleportDecision({ ...poorTravel, baseLevel: 1 }).reason).toBe('LEVEL_TOO_LOW');
    expect(worldMapTeleportDecision({ ...poorTravel, availableAt: 1001 }).reason).toBe('WORLD_MAP_TELEPORT_COOLDOWN');
    expect(worldMapTeleportDecision({ ...poorTravel, zeny: 100 }).cost).toBe(100);
  });
  it('exposes Stop for a resident BLOCKED idle parent', () => {
    expect(view().actions.stopFarm).toBe(true);
    expect(view().actionBlockers.stopFarm).toBeUndefined();
  });
  it('exposes Stop if persisting BLOCKED failed and the old stage remains', () => {
    expect(view({ ...row, targetRules: JSON.stringify({ _pendingFarmSwitch: { stage: 'RETURN_PENDING' } }) }).actions.stopFarm).toBe(true);
    expect(view({ ...row, targetRules: '{"_pendingFarmSwitch":[]}' }).actions.stopFarm).toBe(false);
  });
  it('keeps ordinary idle and quarantined parents gated', () => {
    expect(view({ ...row, targetRules: '{}' }).actions.stopFarm).toBe(false);
    expect(view({ ...row, ownershipState: 'QUARANTINED' }).actions.stopFarm).toBe(false);
  });
  it('does not treat malformed rules as a cancellable pending command', () => {
    expect(view({ ...row, targetRules: '{' }).actions.stopFarm).toBe(false);
  });
  for (const reason of ['SUPPLY_INVENTORY_WEIGHT_BLOCKED', 'SUPPLY_RETRY_LIMIT', 'SUPPLY_RETURN_FUNDS_BLOCKED', 'SUPPLY_STAGE_SAVE_UNAVAILABLE']) {
    it(`Rainbow intent stops and rereads ${reason} before queuing travel`, async () => {
      const source = dashboardSource;
      const code = source.slice(source.indexOf('async function queueManualRainbowIntent('),
        source.indexOf('async function queuePlayerWorldMapTeleport('));
      let stopped = false;
      const commands: unknown[] = [];
      const pending = { stage: reason === 'SUPPLY_STAGE_SAVE_UNAVAILABLE' ? 'RETURN_PENDING' : 'BLOCKED', reason, commandId: 'failed-switch' };
      class HttpError extends Error { constructor(public status: number, public code: string) { super(code); } }
      const ctx = vm.createContext({
        HttpError, SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
        playerWorldMapProjection: { farmRows: new Map([['gef_fild02', { kind: 'farm', farmSelectionAvailable: true }]]) },
        randomUUID: () => 'fresh-intent', pendingRelocations: new Map(), deferredFarmResume: new Map(),
        farmOperations: { cancel: async (_id: number, fn: () => unknown) => fn(), activation: () => null,
          assertCurrent() {}, run: async (_id: number, fn: () => unknown) => fn() },
        writeJsonAtomic: async () => {}, persistedRelocationPath: () => 'isolated-fixture',
        readPersistedRelocation: async () => ({ manualIntent: { intentId: 'fresh-intent' } }),
        readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT',
          agentMode: 'PERSISTENT_IDLE', revision: stopped ? 43 : 42 }),
        readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 0, hp: 100,
          revision: stopped ? 43 : 42, runtimePhase: stopped ? 'IDLE' : 'RECOVERY_BLOCKED' }),
        readAgentStateRow: async () => ({ ...row, targetRules: JSON.stringify({ _pendingFarmSwitch: pending }) }),
        getOwnershipCommand: async () => ({ status: 'REJECTED' }),
        queueOwnershipCommand: async (_account: unknown, _id: number, command: unknown, payload: unknown) => {
          commands.push({ command, payload }); stopped = true; return { commandId: 'stop', status: 'CONFIRMED', resultingRevision: 43 };
        },
        waitForResetCommand: async () => ({ status: 'CONFIRMED', resultingRevision: 43 }),
        sleep: async () => {}, queuePlayerWorldMapTeleport: async (_a: unknown, controller: unknown) => controller,
      });
      if (pending.stage !== 'BLOCKED') {
        await expect(vm.runInContext(`${code}\nqueueManualRainbowIntent({accountId:900001, characterId:900002}, 'gef_fild02', 'farm')`, ctx)).rejects.toThrow('WORLD_MAP_BUSY');
        expect(commands).toEqual([]);
        return;
      }
      const result = await vm.runInContext(`${code}\nqueueManualRainbowIntent({accountId:900001, characterId:900002}, 'gef_fild02', 'farm')`, ctx);
      expect(result.revision).toBe(43);
      expect(commands).toEqual([{ command: { action: 'stop_farm', expectedRevision: 42 }, payload: undefined }]);
    });
  }
  it('routes an authoritative over-capacity snapshot to supply instead of treating it as missing', () => {
    expect(farmMapSupplyPreflight({ accountId: 900001, charId: 900002, resident: true,
      revision: 42, map: 'g8l_hub', ageMs: 0, inventorySlots: 10, inventoryMaxSlots: 100,
      weight: 1130, maxWeight: 1000, supplyRequired: true, supplyReason: 'SUPPLY_REQUIRED' },
    { accountId: 900001, charId: 900002, revision: 42, currentMap: 'g8l_hub', maxAgeMs: 15000 }))
      .toMatchObject({ reason: 'SUPPLY_REQUIRED', supplyReason: 'INVENTORY_WEIGHT' });
  });
  for (const stage of ['WAIT_WORLD_MAP_IDLE', 'WAIT_WORLD_MAP_ARRIVAL']) {
    it(`persists bounded retry and backoff when ${stage} is rejected for supply`, async () => {
      let intent = { attempts: 0, retryAfter: 0, blockedReason: '' };
      const pendingRelocations = new Map([[900002, { accountId: 900001, charId: 900002,
        targetMap: 'gef_fild02', kind: 'farm', stage, commandId: 'failed', deadline: Infinity }]]);
      const ctx = vm.createContext({ console: { warn() {} }, pendingRelocations,
        farmOperations: { owns: () => true, assertCurrent() {} },
        relocationAccount: () => ({ accountId: 900001, characterId: 900002 }),
        readAgentStateRow: async () => ({ agentMode: 'PERSISTENT_IDLE', revision: 42, controlOwner: 'SERVER_AGENT' }),
        SERVER_AGENT_OWNER: 'SERVER_AGENT',
        readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: 'g8l_hub' }),
        readCharacterSavePoint: async () => ({ map: 'g8l_hub' }), readServerAgentDialog: async () => ({ active: false }),
        getOwnershipCommand: async () => ({ status: 'REJECTED', reasonCode: 'SUPPLY_REQUIRED' }),
        readPersistedRelocation: async () => intent,
        writePersistedRelocation: async (_a: unknown, _t: unknown, _k: unknown, extra: typeof intent) => { intent = extra; },
      });
      await vm.runInContext(`${dashboardFunction('async function reconcileRelocations(', 'const relocationRequests =')}\nreconcileRelocations()`, ctx);
      expect(intent.attempts).toBe(1);
      expect(intent.blockedReason).toBe('SUPPLY_REQUIRED');
      expect(intent.retryAfter).toBeGreaterThan(Date.now());
      expect(mayRetryFarmSwitch(intent, 42)).toBe(false);
      expect(pendingRelocations.size).toBe(0);
    });
  }
  it('does not redispatch an exhausted persisted town intent', async () => {
    let queued = 0;
    const ctx = vm.createContext({ console: { warn() {} }, isolatedTestMode: false,
      farmOperations: { owns: () => true }, pendingRelocations: new Map(), persistedRelocationRecoveryRunning: new Set(),
      nativeSupplyPolicyCommandEnabled: false, SERVER_AGENT_OWNER: 'SERVER_AGENT', mayRetryFarmSwitch, farmSwitchRetryState,
      instancesRoot: 'isolated-fixture',
      loadCanonicalConfig: async () => ({ config: { revision: 0 } }),
      writePersistedRelocation: async () => {},
      readPersistedRelocation: async () => ({ targetMap: 'prontera', kind: 'world-map-town', characterId: 900002,
        blockedReason: 'SUPPLY_REQUIRED', attempts: 3, retryAfter: 0 }),
      readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT',
        revision: 42, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'g8l_hub' } }),
      queuePlayerWorldMapTeleport: async () => { queued++; },
    });
    await vm.runInContext(`${dashboardFunction('async function reconcilePersistedRelocations(', '// The coordinator deadline')}\nreconcilePersistedRelocations('900002\\t900001')`, ctx);
    expect(queued).toBe(0);
  });
  it('immediately resets both bounds for a new player settings revision', () => {
    const intent = { attempts: 3, attemptRevision: 42, attemptRevisionSource: 'player-config',
      retryAfter: Date.now() + 300000, blockedReason: 'SUPPLY_REQUIRED' };
    expect(mayRetryFarmSwitch(intent, 42)).toBe(false);
    expect(mayRetryFarmSwitch(intent, 43)).toBe(true);
    expect(farmSwitchRetryState(intent, 43)).toMatchObject({ attempts: 0, retryAfter: 0,
      attemptRevision: 43, blockedReason: null });
    expect(mayRetryFarmSwitch(intent, 41)).toBe(false);
    expect(mayRetryFarmSwitch(intent, NaN)).toBe(false);
  });
  it('preserves bounds when migrating a legacy Native revision marker', () => {
    const legacy = { attempts: 3, attemptRevision: 900, retryAfter: 300000 };
    const migrated = farmSwitchRetryState(legacy, 1);
    expect(migrated).toMatchObject({ attemptRevision: 1, attemptRevisionSource: 'player-config',
      attempts: 3, retryAfter: 300000 });
    expect(mayRetryFarmSwitch(legacy, 1, 400000)).toBe(false);
  });
  for (const supplyReason of ['', 'SUPPLY_ITEM_LOW']) {
    it(`blocks overweight travel when old Native reports ${supplyReason || 'no capability'}`, () => {
      expect(farmMapSupplyPreflight({ accountId: 900001, charId: 900002, resident: true,
        revision: 42, map: 'g8l_hub', ageMs: 0, inventorySlots: 10, inventoryMaxSlots: 100,
        weight: 1130, maxWeight: 1000, supplyRequired: Boolean(supplyReason), supplyReason },
      { accountId: 900001, charId: 900002, revision: 42, currentMap: 'g8l_hub', maxAgeMs: 15000 }))
        .toMatchObject({ allowed: false, reason: 'NATIVE_FARM_SWITCH_CAPABILITY_UNAVAILABLE' });
    });
  }
  it('keeps stale overweight Native capability readback unavailable', () => {
    expect(farmMapSupplyPreflight({ accountId: 900001, charId: 900002, resident: true,
      revision: 42, map: 'g8l_hub', ageMs: 15001, inventorySlots: 10, inventoryMaxSlots: 100,
      weight: 1130, maxWeight: 1000, supplyRequired: true, supplyReason: 'SUPPLY_REQUIRED' },
    { accountId: 900001, charId: 900002, revision: 42, currentMap: 'g8l_hub', maxAgeMs: 15000 }))
      .toMatchObject({ allowed: false, reason: 'SUPPLY_PREFLIGHT_UNAVAILABLE' });
  });
  it('ignores system Native revisions and persists a player reset before immediate evaluation', async () => {
    const instancesRoot = await mkdtemp(join(tmpdir(), 'g8l191-player-revision-'));
    try {
    const identity = { instancesRoot, accountId: 900001, characterId: 900002 };
    let nativeRevision = 42;
    let intent = { targetMap: 'gef_fild02', kind: 'world-map-farm', characterId: 900002,
      attemptRevision: 0, attemptRevisionSource: 'player-config', attempts: 3,
      retryAfter: Date.now() + 300000, blockedReason: 'SUPPLY_REQUIRED' };
    const writes: unknown[] = [];
    let queued = 0;
    const ctx = vm.createContext({ console: { warn() {} }, isolatedTestMode: false,
      farmOperations: { owns: () => true }, pendingRelocations: new Map(), persistedRelocationRecoveryRunning: new Set(),
      nativeSupplyPolicyCommandEnabled: false, SERVER_AGENT_OWNER: 'SERVER_AGENT', mayRetryFarmSwitch, farmSwitchRetryState,
      instancesRoot,
      loadCanonicalConfig: async (options: typeof identity & { persistMigration: boolean }) => {
        expect(options.persistMigration).toBe(false);
        return loadCanonicalConfig(options);
      },
      readPersistedRelocation: async () => intent,
      writePersistedRelocation: async (_a: unknown, _t: unknown, _k: unknown, extra: typeof intent) => {
        intent = extra; writes.push({ ...extra });
      },
      readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT',
        revision: nativeRevision, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'g8l_hub' } }),
      queuePlayerWorldMapTeleport: async () => {
        expect(intent.attempts).toBe(0); expect(intent.retryAfter).toBe(0);
        queued++; nativeRevision++;
      },
    });
    const reconcile = () => vm.runInContext(`${dashboardFunction('async function reconcilePersistedRelocations(', '// The coordinator deadline')}\nreconcilePersistedRelocations('900002\\t900001')`, ctx);
    await reconcile();
    nativeRevision++;
    await reconcile();
    expect(queued).toBe(0); expect(writes).toEqual([]);
    const current = await loadCanonicalConfig({ ...identity, persistMigration: false });
    expect(current.config.revision).toBe(0);
    current.config.supply.services.buy.rules[0].minAmount++;
    await saveCanonicalConfig({ ...identity, config: current.config, expectedRevision: 0 });
    await reconcile();
    expect(queued).toBe(1); expect(writes).toHaveLength(1);
    expect(intent.attemptRevision).toBe(1);
    intent.attempts = 3;
    intent.retryAfter = Date.now() + 300000;
    await reconcile();
    expect(queued).toBe(1);
    expect((await loadCanonicalConfig({ ...identity, persistMigration: false })).config.revision).toBe(1);
    } finally {
      await rm(instancesRoot, { recursive: true, force: true });
    }
  });
  it('evaluates the durable intent once immediately after a player config save', async () => {
    const calls: string[] = [];
    const ctx = vm.createContext({ validateCanonicalConfig: () => [],
      loadCanonicalConfig: async () => ({ config: { revision: 0 } }), instancesRoot: 'isolated-fixture',
      configWriteAdmission: () => ({ ok: true }), nativeSupplyPolicyCommandEnabled: false,
      saveCanonicalConfig: async () => { calls.push('player-save'); return { config: { revision: 1 } }; },
      nativeSupplyConfigExecution: async () => ({}),
      configureSavedNativeSupplyPolicy: async () => ({}),
      reconcilePersistedRelocations: async (row: string) => { calls.push(row); },
      canonicalToOpenKorePreview: () => ({}), console,
    });
    await vm.runInContext(`${dashboardFunction('async function savePlayerConfig(', '// SERVER_AGENT stat allocation:')}\nsavePlayerConfig({accountId:900001,characterId:900002},{config:{revision:0},expectedRevision:0})`, ctx);
    expect(calls).toEqual(['player-save', '900002\t900001']);
  });
  it('preserves retry bounds when a system arrival dispatch persists its activation', async () => {
    const intent = { targetMap: 'gef_fild02', characterId: 900002, attempts: 2,
      attemptRevision: 7, attemptRevisionSource: 'player-config', retryAfter: 300000,
      blockedReason: 'SUPPLY_REQUIRED', activation: { commandId: 'same-command',
        rules: { targetMap: 'gef_fild02' } } };
    let persisted: typeof intent | undefined;
    const ctx = vm.createContext({
      readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: 'gef_fild02' }),
      farmOperations: { assertCurrent() {} }, commandIdPattern: /^same-command$/,
      readPersistedRelocation: async () => intent,
      writePersistedRelocation: async (_a: unknown, _t: unknown, _k: unknown, extra: typeof intent) => { persisted = extra; },
      queueOwnershipCommand: async () => ({ commandId: 'same-command' }), HttpError: Error,
    });
    await vm.runInContext(`${dashboardFunction('async function queueArrivedFarmActivation(', 'async function ensureIdleFarmSupplyPolicy(')}\nqueueArrivedFarmActivation({accountId:900001,characterId:900002},{targetMap:'gef_fild02',activation:${JSON.stringify(intent.activation)}},900)`, ctx);
    expect(persisted).toMatchObject({ attempts: 2, attemptRevision: 7, retryAfter: 300000 });
  });
});
