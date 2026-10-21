// PR-W1 fix2 (D7=D)：Native 把「整理後仍超過門檻」的角色停在世界樹待機（_farmRestore STANDBY，reason＝下列三碼之一；玩家旅程 phase＝
// RECOVERY_BLOCKED，Native 自己的旅程 phase＝INV_MAINT_BLOCKED）。這時玩家按彩虹橋／狩獵去掛機圖，指令必須送到 Native，由 Native（fix3）
// 用同一個原因拒絕；Dashboard 不能自己回 WORLD_MAP_BUSY（那會讓玩家看到「角色正在進行其他傳送或行動」而不是真正的原因）。
// 規則仍是 Native 的：這裡只放行 Native 定義的待機原因，其他未知原因照舊擋下（W2 fix22 review21 M-1）。
// 跑的是 dashboard.mjs 真的 queueManualRainbowIntent（與 test-g112-manual-rainbow-intent 同一段原始碼）；W1_D7_SOURCE 指到被改過的 dashboard.mjs 副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import * as teleportDedupe from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { NATIVE_CAPACITY_BLOCK } from './lib/w1-d7-native-reasons.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(process.env.W1_D7_SOURCE ? resolve(process.env.W1_D7_SOURCE) : new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const slice = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
const body = slice('const teleportRequests = createTeleportRequestDedupe();', 'async function queuePlayerWorldMapTeleport(');
const account = { accountId: 1, characterId: 2 };
const state = (phase, revision = 7, hp = 10) => ({ available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision,
  liveStatus: { fresh: true, resident: true, hp, revision, phase: 'IDLE', runtimePhase: phase, ageMs: 0, map: 'g8l_hub' } });
const standbyState = (reason, pending = null) => ({ charId: 2, accountId: 1, agentEnabled: true, controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE', revision: 7, targetMap: 'old', lastCommandId: 'settled-command',
  targetRules: JSON.stringify({ targetMap: 'old', _farmRestore: { version: 1, state: 'STANDBY', reason, targetMap: 'old' },
    ...(pending ? { _pendingFarmSwitch: pending } : {}) }) });
function setup(states, nativeState, lastCommand = { status: 'CONFIRMED' }) {
  let marker, reads = 0, selected;
  const calls = [], farmOperations = createFarmOperationLifecycle();
  const pendingRelocations = new Map([[2, { targetMap: 'old' }]]), deferredFarmResume = new Map([[2, {}]]);
  const api = runInNewContext(body + '\nqueueManualRainbowIntent', {
    ...teleportDedupe, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    Map, Number, Date, farmOperations, pendingRelocations, deferredFarmResume, LIVE_STATUS_MAX_AGE_MS: 15000,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', randomUUID: () => 'manual-1', nativeSupplyPolicyCommandEnabled: false,
    liveStatusViewOf: (_charId, live) => ({ fresh: true, ...live }),
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'field', buttonState: 'AVAILABLE' }], towns: [{ map: 'town', buttonState: 'AVAILABLE' }] }),
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    playerWorldMapProjection: { farmRows: new Map([['field', { kind: 'farm', farmSelectionAvailable: true }]]),
      townRows: new Map([['town', { kind: 'town', townTeleportAvailable: true }]]) },
    persistedRelocationPath: () => 'memory', writeJsonAtomic: async (_, value) => { marker = value; },
    readPersistedRelocation: async () => marker,
    readCharacterControllerStatus: async () => { selected = states[Math.min(reads++, states.length - 1)]; return selected; },
    readPersistentAgentLiveStatusRow: async () => selected.liveStatus,
    readAgentStateRow: async () => nativeState, getOwnershipCommand: async () => lastCommand,
    queueOwnershipCommand: async (...args) => { calls.push(args); return { commandId: 'stop-1' }; },
    waitForResetCommand: async () => ({ status: 'CONFIRMED' }), awaitLiveRevision: async () => true,
    queuePlayerWorldMapTeleport: async (_, current, map, kind) => { calls.push({ map, kind, revision: current.revision }); return { map, kind }; },
  });
  return { run: (kind = 'farm') => api(account, kind === 'farm' ? 'field' : 'town', kind), calls };
}

for (const [code] of Object.entries(NATIVE_CAPACITY_BLOCK))
  for (const phase of ['RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED'])
    for (const kind of ['farm', 'town'])
      for (const blocked of [false, true])
        test(`${code}／${phase}／${kind}／${blocked ? '含 BLOCKED 旅程列' : '只有待機標記'}：指令送到 Native（不被 Dashboard 擋成 WORLD_MAP_BUSY）`, async () => {
          const native = standbyState(code, blocked ? { stage: 'BLOCKED', reason: code, commandId: 'service-command' } : null);
          const before = native.targetRules;
          const f = setup([state(phase)], native); await f.run(kind);
          assert.equal(f.calls.length, 1); assert.equal(f.calls[0].kind, kind); assert.equal(f.calls[0].revision, 7);
          assert.equal(f.calls.some((call) => Array.isArray(call)), false, '待機沒有假的 Stop');
          assert.equal(native.targetRules, before, 'Dashboard 不改待機標記（規則在 Native）');
        });

test('未知的待機原因（含三碼的未來變種）照舊擋下：WORLD_MAP_BUSY，不送指令', async () => {
  for (const reason of ['INVENTORY_FULL_FUTURE_CODE', 'STORAGE_FULL_V2', 'UNKNOWN', 'DEATH_RETURN_INVALID_CONTEXT']) {
    const f = setup([state('RECOVERY_BLOCKED')], standbyState(reason));
    await assert.rejects(f.run(), /WORLD_MAP_BUSY/, reason); assert.equal(f.calls.length, 0);
  }
});

test('三碼待機標記仍要通過原有的全部核對（改一項就擋下）', async () => {
  for (const patch of [{ revision: 8 }, { accountId: 9 }, { controlOwner: 'PLAYER' }, { ownershipState: 'PLAYER' }, { runtimeState: 'INACTIVE' },
    { agentEnabled: false }, { targetRules: '{}' }, { targetRules: '{invalid' }]) {
    const f = setup([state('RECOVERY_BLOCKED')], { ...standbyState('STORAGE_FULL'), ...patch });
    await assert.rejects(f.run(), /WORLD_MAP_BUSY/); assert.equal(f.calls.length, 0);
  }
  const queued = setup([state('RECOVERY_BLOCKED')], standbyState('INVENTORY_FULL_NO_STORAGE', { stage: 'BLOCKED', commandId: 'service-command' }), { status: 'QUEUED' });
  await assert.rejects(queued.run(), /WORLD_MAP_BUSY/); assert.equal(queued.calls.length, 0);
  const walking = setup([state('RECOVERY_BLOCKED')], standbyState('STORAGE_FULL', { stage: 'ACCEPTED' }));
  await assert.rejects(walking.run(), /WORLD_MAP_BUSY/); assert.equal(walking.calls.length, 0);
});

test('對照：原本就放行的待機原因照舊放行（FREQUENT_DEATH_STANDBY／SUPPLY_RETURN_FUNDS_BLOCKED）', async () => {
  for (const reason of ['FREQUENT_DEATH_STANDBY', 'SUPPLY_RETURN_FUNDS_BLOCKED']) {
    const f = setup([state('RECOVERY_BLOCKED')], standbyState(reason)); await f.run('farm');
    assert.equal(f.calls.length, 1, reason);
  }
});
