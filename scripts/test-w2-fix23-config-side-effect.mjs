// W2 fix23 (review22 m-2): ensureIdleFarmSupplyPolicy() may queue and confirm a Native configure_supply_policy command (a standby character whose
// target rules have no supplyPolicy). That is a side effect: a refusal that comes after it - from the same function or later in
// queuePlayerWorldMapTeleport - is not a refusal with 0 side effects and must not be marked refused (error.manualTravelWrote, read by
// claimManualRefusal). Production source is cut out of dashboard.mjs and run in a vm with stubbed collaborators (no DB, no Native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(process.env.DASH || new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const failure = (promise) => promise.then(() => null, (error) => error);
const account = { accountId: 3, characterId: 7 };
const controller = Object.freeze({ available: true, controller: 'SERVER_AGENT', revision: 5, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prontera', revision: 5 } });

function ensureRig({ targetRules = {}, ownershipRevision = 5, applied = { applied: true, command: { status: 'CONFIRMED', resultingRevision: 6 } }, pushed = true,
  fresh = { available: true, controller: 'SERVER_AGENT', revision: 6, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prontera', revision: 6 } } } = {}) {
  const calls = [];
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, Number, Object, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    getOwnershipStatus: async () => ({ revision: ownershipRevision, targetRules }),
    configureSavedNativeSupplyPolicy: async () => { calls.push('configure'); return applied; },
    awaitLiveRevision: async () => pushed, farmOperations: { assertCurrent() {} },
    // W-S-12: after the wait the controller is the entry read with the pushed fields laid over it (0 SQL)
    mirrorControllerStatus: () => fresh,
  };
  const run = runInNewContext(section('async function ensureIdleFarmSupplyPolicy(', '\n// G8L-197: one press') + '\nensureIdleFarmSupplyPolicy', context);
  return { run: () => run(account, controller), calls };
}

test('fix23 m-2：已有 supplyPolicy → 沒有送設定指令，原樣回傳（不是副作用）', async () => {
  const rig = ensureRig({ targetRules: { supplyPolicy: {} } });
  assert.equal(await rig.run(), controller);
  assert.deepEqual(rig.calls, []);
});

test('fix23 m-2：送設定指令之前的拒絕（版本不符）→ 沒有副作用標記', async () => {
  const rig = ensureRig({ ownershipRevision: 9 });
  const error = await failure(rig.run());
  assert.equal(error?.message, 'revision_conflict');
  assert.equal(error.manualTravelWrote, undefined);
  assert.deepEqual(rig.calls, []);
});

for (const [label, options, code] of [
  ['設定指令沒有確認', { applied: { applied: false, reason: 'SUPPLY_POLICY_REJECTED' } }, 'SUPPLY_POLICY_REJECTED'],
  ['設定指令確認但收據沒有版本', { applied: { applied: true, command: { status: 'CONFIRMED', resultingRevision: null } } }, 'SUPPLY_POLICY_UNAVAILABLE'],
  ['設定指令確認但等不到即時推送', { pushed: false }, 'SUPPLY_PREFLIGHT_UNAVAILABLE'],
  ['設定指令確認後角色不再待機', { fresh: { available: true, controller: 'SERVER_AGENT', revision: 6, agentMode: 'AUTO_FARM' } }, 'WORLD_MAP_BUSY'],
  ['設定指令確認後版本又變了', { fresh: { available: true, controller: 'SERVER_AGENT', revision: 7, agentMode: 'PERSISTENT_IDLE' } }, 'revision_conflict'],
  ['設定指令確認後位置不同版', { fresh: { available: true, controller: 'SERVER_AGENT', revision: 6, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prontera', revision: 5 } } }, 'SUPPLY_PREFLIGHT_UNAVAILABLE'],
]) {
  test(`fix23 m-2：送出設定指令之後的拒絕（${label}）→ 帶副作用標記 manualTravelWrote`, async () => {
    const rig = ensureRig(options);
    const error = await failure(rig.run());
    assert.equal(error?.message, code, String(error?.message));
    assert.equal(error.manualTravelWrote, true);
    assert.deepEqual(rig.calls, ['configure']);
  });
}

test('fix23 m-2：設定指令成功 → 回傳新讀的狀態（和傳入的不是同一個物件），呼叫端據此知道指令已送', async () => {
  const rig = ensureRig();
  const result = await rig.run();
  assert.notEqual(result, controller);
  assert.equal(result.revision, 6);
});

// ---- queuePlayerWorldMapTeleport: a refusal after a successful policy write carries the mark, one without a write does not ---------------
function teleportRig({ ensured }) {
  const row = { kind: 'farm', farmSelectionAvailable: true, name: '測試地圖', landing: { x: 1, y: 1 } };
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, Number, String, Object, Date, Promise, Set, Map, RegExp, teleportStepCommandId,
    farmOperations: { owns: () => true, run: async (_c, work) => work(), activation: () => null },
    releaseSettledTownPending: async () => {}, pendingRelocations: new Map(), relocationRequests: new Set(),
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row]]), townRows: new Map() },
    nativeSupplyPolicyCommandEnabled: true,
    ensureIdleFarmSupplyPolicy: async (_account, current) => ensured(current),
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'prt_fild08', buttonState: 'WORLD_MAP_TELEPORT_COOLDOWN', cost: 500, currentZeny: 100, cooldownSeconds: 30 }], towns: [] }),
    worldMapSelectionRefusal: runInNewContext(section('function worldMapSelectionRefusal(', '\n}\n') + '\n}\nworldMapSelectionRefusal', { HttpError }),
  };
  return runInNewContext(section('async function queuePlayerWorldMapTeleport(', '\n// ---------------------------------------------------------------------------') + '\nqueuePlayerWorldMapTeleport', context);
}

test('fix23 m-2：待機＋已寫入供給設定（回傳新物件）後，傳送被拒（冷卻）→ 帶 manualTravelWrote；錯誤本身仍是冷卻', async () => {
  const run = teleportRig({ ensured: (current) => ({ ...current, revision: 6 }) });
  const error = await failure(run(account, controller, 'prt_fild08', 'farm', { requestId: null }));
  assert.equal(error?.message, 'WORLD_MAP_TELEPORT_COOLDOWN', String(error?.message));
  assert.equal(error.manualTravelWrote, true);
});

test('fix23 m-2：待機＋沒有寫入供給設定（原物件）→ 同一個冷卻拒絕沒有 manualTravelWrote（仍可標 refused）', async () => {
  const run = teleportRig({ ensured: (current) => current });
  const error = await failure(run(account, controller, 'prt_fild08', 'farm', { requestId: null }));
  assert.equal(error?.message, 'WORLD_MAP_TELEPORT_COOLDOWN', String(error?.message));
  assert.equal(error.manualTravelWrote, undefined);
});
