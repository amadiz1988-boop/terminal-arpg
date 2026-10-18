// W2 fix17 (DECISIONS 2026-10-19「review15 B1」): a manual teleport press that is REFUSED must not have side effects.
//  layer 1: the refusals that only need a read (cooldown, level, Zeny, destination, controller owner, busy state, position) are
//           decided BEFORE the fence (farmOperations.cancel) -> refused, and the earlier trip is untouched (pending, durable
//           marker, deferred resume, no cancel generation, no stop command).
//  layer 2: a refusal that can only be known after the fence is marked refused only when there was no earlier trip to cancel;
//           with an earlier trip (already cancelled by the fence) it stays 結果未定.
// Production source is cut out of dashboard.mjs and run in a vm with stubbed collaborators (no DB, no Native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import * as mark from '../ops/ro-stack/command-admission-mark.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { manualTravelIntent, teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const CHAR = 7;
const id = () => randomUUID();
const failure = promise => promise.then(() => null, error => error);
const verdict = error => mark.admissionVerdict(error);

// What the browser would see: the production catch block and json(), exactly as dashboard.mjs runs them (same seam as fix15).
function edge() {
  const publicErrorMessage = runInNewContext(section('function publicErrorMessage(', '\nfunction ') + '\npublicErrorMessage', { Error });
  const refusalCodes = runInNewContext(section('const PLAYER_REFUSAL_CODES = ', '// The code is the message') + '\nPLAYER_REFUSAL_CODES');
  const playerRefusalCode = runInNewContext(section('function playerRefusalCode(', '// END PLAYER_REFUSAL_CODES') + '\nplayerRefusalCode', { String, PLAYER_REFUSAL_CODES: refusalCodes });
  const context = {
    HttpError, httpErrorStatus, codedErrorBody, publicErrorMessage, playerRefusalCode,
    console: { error() {} }, Buffer, performance, addWebLatencyDuration() {}, securityHeaders: {}, JSON,
    queueFullResponse: () => null, requestMetricUrl: new URL('http://x/api/automation'), request: { method: 'POST' },
    databaseQueueFull: () => false,
  };
  context.withAdmission = mark.withAdmission; context.admissionVerdict = mark.admissionVerdict;
  const json = runInNewContext(section('function json(response, status, body', '\nfunction requestOrigin(') + '\njson', context);
  context.json = json;
  const failed = runInNewContext('(async (response, error) => {' + section('  } catch (error) {\n    response.admissionVerdict = admissionVerdict(error);', '\n}\n\nconst dashboardServer')
    .replace('  } catch (error) {\n', '').replace(/\n  \}$/, '') + '\n})', context);
  const response = () => ({ playerCommandRoute: true, writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } });
  return {
    async send(operation, namespace = '/api/world-map-teleport', options = {}) {
      const out = response();
      try {
        const reply = await createItemActionAdmission({ HttpError })(account, { commandId: id() }, operation, namespace, options);
        out.admissionVerdict = mark.admissionVerdict(reply);
        json(out, reply.status, reply.data, reply.headers);
      } catch (error) { await failed(out, error); }
      return out;
    },
  };
}

// The manual press over the REAL farm-operation lifecycle (cancel is counted) and spies for every write.
function manual({ teleportThrows = null, button = 'AVAILABLE', controller = {}, live = {}, supply = false, preflightAllowed = true } = {}) {
  const store = new Map(), cleared = [], queued = [], cancels = [], activationIds = new Set();
  const pendingRelocations = new Map(), relocationRequests = new Set(), deferredFarmResume = new Map();
  const lifecycle = createFarmOperationLifecycle();
  const farmOperations = { ...lifecycle, cancel: (charId, work) => { cancels.push(charId); return lifecycle.cancel(charId, work); } };
  const row = { kind: 'farm', farmSelectionAvailable: true, townTeleportAvailable: true };
  const buttonFor = (map) => ({ map, buttonState: button, cost: 500, currentZeny: 100, cooldownRemaining: 30 });
  const spy = { availability: 0, preflight: 0 };
  const context = {
    HttpError, randomUUID, manualTravelIntent, teleportStepCommandId, pendingRelocations, relocationRequests, deferredFarmResume,
    manualRainbowAdmissions: new Map(), farmOperations,
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row], ['pay_fild01', row]]), townRows: new Map([['prontera', { ...row, kind: 'town' }]]) },
    readAgentStateRow: async () => ({ revision: 5 }), readPersistedRelocation: async () => store.get('marker') ?? null,
    persistedRelocationPath: () => 'marker', writeJsonAtomic: async (path, value) => { store.set(path, value); },
    clearPersistedRelocation: async () => { store.delete('marker'); cleared.push(true); },
    // an earlier start whose command already ended: the proof that nothing of this press was queued can then succeed, so only
    // "there was an earlier trip" keeps the refusal from being claimed
    getOwnershipCommand: async (_a, _c, commandId) => {
      if (activationIds.has(commandId)) return { status: 'CONFIRMED' };
      throw Object.assign(new Error('command_not_found'), { statusCode: 404 });
    },
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT', revision: 5, agentMode: 'PERSISTENT_IDLE',
      liveStatus: { fresh: true, map: 'prontera' }, ...controller }),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 10, revision: 5, hp: 100, runtimePhase: 'IDLE', ...live }),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT', awaitLiveRevision: async () => true,
    waitForResetCommand: async () => ({ status: 'CONFIRMED' }),
    queueOwnershipCommand: async (_a, _c, command) => { queued.push(command.action); return { commandId: id() }; },
    queuePlayerWorldMapTeleport: async () => { throw teleportThrows(); },
    playerWorldMapAvailability: async () => { spy.availability++; return { maps: [buttonFor('prt_fild08'), buttonFor('pay_fild01')], towns: [buttonFor('prontera')] }; },
    nativeSupplyPolicyCommandEnabled: supply,
    readFarmMapSupplyPreflight: async () => { spy.preflight++; return { allowed: preflightAllowed }; },
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean, Number,
  };
  const run = runInNewContext(section('function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(') + '\nqueueManualRainbowIntentOnce', context);
  // an earlier trip is in flight: its pending relocation, durable marker and deferred resume
  const earlierMarker = { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } };
  const earlier = { pending: { kind: 'farm', targetMap: 'pay_fild01', stage: 'WAIT_WORLD_MAP_ARRIVAL', commandId: 'earlier' }, deferred: { targetMap: 'pay_fild01' } };
  const startTrip = () => {
    pendingRelocations.set(CHAR, earlier.pending); store.set('marker', earlierMarker); deferredFarmResume.set(CHAR, earlier.deferred);
  };
  const intact = () => pendingRelocations.get(CHAR) === earlier.pending && store.get('marker') === earlierMarker &&
    deferredFarmResume.get(CHAR) === earlier.deferred && cancels.length === 0 && queued.length === 0 && cleared.length === 0;
  return { run, store, cleared, queued, cancels, pendingRelocations, deferredFarmResume, farmOperations, spy, startTrip, intact, activationIds };
}
const press = (m, mapId = 'prt_fild08', kind = 'farm') => m.run(account, mapId, kind, id(), undefined, false);
const cooldown = () => new HttpError(409, 'WORLD_MAP_TELEPORT_COOLDOWN', 0, '', 'refused'); // what queuePlayerWorldMapTeleport throws

// ---- layer 1: read-only refusals happen before the fence -----------------------------------------------------------------
for (const [label, opts, code, status] of [
  ['冷卻', { button: 'WORLD_MAP_TELEPORT_COOLDOWN' }, 'WORLD_MAP_TELEPORT_COOLDOWN', 409],
  ['等級不足', { button: 'LEVEL_TOO_LOW' }, 'LEVEL_TOO_LOW', 409],
  ['Zeny 不足', { button: 'INSUFFICIENT_ZENY' }, 'INSUFFICIENT_ZENY', 409],
  ['玩家狀態不明', { button: 'PLAYER_STATE_UNAVAILABLE' }, 'PLAYER_STATE_UNAVAILABLE', 409],
  ['不是伺服器代理', { controller: { controller: 'OPENKORE' } }, 'SERVER_AGENT_REQUIRED', 409],
  ['控制器不可用', { controller: { available: false } }, 'SERVER_AGENT_REQUIRED', 409],
  ['角色忙碌（移動中）', { live: { runtimePhase: 'NAVIGATING' } }, 'WORLD_MAP_BUSY', 409],
  ['位置不明', { controller: { liveStatus: { fresh: false } } }, 'agent_position_unavailable', 503],
]) {
  test(`fix17 圍欄前 (${label}): 走路途中按傳送被拒 → refused，上一趟（pending／持久標記／暫緩恢復）完全沒動，沒有取消柵欄、沒有 stop`, async () => {
    const m = manual({ ...opts, teleportThrows: () => new Error('must not reach the post-fence teleport') });
    m.startTrip();
    const out = await edge().send(() => press(m));
    assert.equal(out.status, status, JSON.stringify(out.payload));
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    if (status === 409) assert.equal(out.payload.code, code, JSON.stringify(out.payload));
    assert.equal(m.pendingRelocations.get(CHAR)?.commandId, 'earlier', '上一趟的 pending 還在');
    assert.equal(m.store.get('marker')?.activation?.commandId, 'act-earlier', '上一趟的持久標記還在、沒被覆蓋');
    assert.equal(m.deferredFarmResume.has(CHAR), true, '暫緩恢復還在');
    assert.deepEqual(m.cancels, [], '沒有取消柵欄（world generation 不變）');
    assert.deepEqual(m.queued, [], '沒有 stop／傳送指令');
    assert.equal(m.cleared.length, 0, '沒有清掉任何持久標記');
    assert.equal(m.intact(), true);
  });
}

test('fix17 圍欄前：城鎮傳送遇冷卻同樣在圍欄前被拒，上一趟照常', async () => {
  const m = manual({ button: 'WORLD_MAP_TELEPORT_COOLDOWN', controller: { liveStatus: { fresh: true, map: 'prt_fild08' } }, teleportThrows: () => new Error('unreachable') });
  m.startTrip();
  const out = await edge().send(() => press(m, 'prontera', 'town'));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.equal(m.intact(), true);
});

test('fix17 圍欄前：已經在目標地圖不是拒絕（照原流程走到圍欄之後）', async () => {
  const m = manual({ button: 'ALREADY_ON_TARGET_MAP', controller: { liveStatus: { fresh: true, map: 'prt_fild08' } },
    teleportThrows: () => new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused') });
  await failure(press(m));
  assert.equal(m.cancels.length, 1, '同地圖是成功路徑，不在圍欄前攔');
});

test('fix17 圍欄前：補給政策開啟、需要補給時沒有冷卻檢查（保持原行為），照原流程進圍欄', async () => {
  const m = manual({ supply: true, preflightAllowed: false, button: 'WORLD_MAP_TELEPORT_COOLDOWN',
    teleportThrows: () => new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused') });
  await failure(press(m));
  assert.equal(m.spy.preflight, 1, '先看補給預檢');
  assert.equal(m.spy.availability, 0, '補給路徑本來就不看冷卻，圍欄前也不看');
  assert.equal(m.cancels.length, 1);
  const allowed = manual({ supply: true, preflightAllowed: true, button: 'WORLD_MAP_TELEPORT_COOLDOWN', teleportThrows: () => new Error('unreachable') });
  allowed.startTrip();
  const out = await edge().send(() => press(allowed));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(allowed.intact(), true, '補給預檢通過後冷卻照樣在圍欄前被拒');
});

test('fix17 圍欄前：讀取型檢查通過時照原流程（圍欄、寫入標記、送出）', async () => {
  const m = manual({ teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.equal(m.cancels.length, 1, '通過檢查才進圍欄');
  assert.equal(out.payload.admission, 'refused', '沒有上一趟 → 圍欄後的拒絕照舊標 refused');
});

// ---- layer 2: after the fence, refused only when there was no earlier trip to cancel ---------------------------------------
for (const [label, arm] of [
  ['pending 移動', (m) => m.pendingRelocations.set(CHAR, { kind: 'farm', stage: 'WAIT_WORLD_MAP_ARRIVAL', commandId: 'earlier' })],
  ['暫緩恢復', (m) => m.deferredFarmResume.set(CHAR, { targetMap: 'pay_fild01' })],
  ['持久移動意圖', (m) => m.store.set('marker', { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm' })],
  ['已受理未生效的開始', (m) => { const start = id(); m.activationIds.add(start); m.farmOperations.recordActivation(CHAR, start); }],
]) {
  test(`fix17 圍欄後 (${label}): 有上一趟且已被圍欄取消，之後的拒絕不得標 refused（結果未定）`, async () => {
    const m = manual({ teleportThrows: cooldown });
    arm(m);
    const out = await edge().send(() => press(m));
    assert.equal(m.cancels.length, 1, '圍欄確實取消了上一趟');
    assert.equal(out.status, 409, JSON.stringify(out.payload));
    assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
    assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN', '原因碼仍帶給頁面（白話原因）');
  });
}

test('fix17 圍欄後：被內層標了 refused 的拒絕，有上一趟時也要撤回標記', async () => {
  const m = manual({ teleportThrows: () => new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused') });
  m.startTrip();
  const error = await failure(press(m));
  assert.notEqual(verdict(error), 'refused');
  assert.equal(Object.hasOwn(error, 'admission'), false);
});

test('fix17 圍欄後：已被取消的上一趟只有「沒有可取消的上一趟」才算 refused — 沒有上一趟時 4xx 仍標 refused（不回退）', async () => {
  const m = manual({ teleportThrows: () => new HttpError(409, 'WORLD_MAP_BUSY') });
  const error = await failure(press(m));
  assert.equal(error.manualTravelUnqueued, true);
  assert.equal(verdict(error), 'refused');
});

test('fix17 圍欄後：停止留下的單純取消標記（沒有移動意圖）不算上一趟 — 之後的拒絕仍標 refused', async () => {
  const m = manual({ teleportThrows: cooldown });
  m.store.set('marker', { cancelled: true, characterId: CHAR, createdAt: 1 });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
});

test('fix17 圍欄前：模式不是待機也不是掛機（即使即時資料不一致）→ WORLD_MAP_BUSY refused，上一趟照常', async () => {
  const m = manual({ controller: { agentMode: 'MANUAL_CONTROL' }, live: { revision: 99 }, teleportThrows: () => new Error('unreachable') });
  m.startTrip();
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_BUSY');
  assert.equal(m.intact(), true);
});

// ---- review15 probe (rerun/probe-review15-manual.mjs), now with the corrected expectation --------------------------------------
test('review15 probe: 先放一筆上一趟移動，再按一次碰到冷卻 → refused 且上一趟仍在', async () => {
  const m = manual({ button: 'WORLD_MAP_TELEPORT_COOLDOWN', teleportThrows: cooldown });
  m.pendingRelocations.set(CHAR, { kind: 'farm', targetMap: 'pay_fild01', stage: 'WAIT_WORLD_MAP_ARRIVAL', commandId: 'earlier' });
  m.store.set('marker', { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } });
  m.deferredFarmResume.set(CHAR, { targetMap: 'pay_fild01' });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(m.pendingRelocations.has(CHAR), true);
  assert.equal(m.store.has('marker'), true);
  assert.equal(m.deferredFarmResume.has(CHAR), true);
});
test('review15 probe 2: 角色移動中（NAVIGATING）按傳送 → WORLD_MAP_BUSY refused，上一趟 pending 仍在', async () => {
  const m = manual({ live: { runtimePhase: 'NAVIGATING' }, teleportThrows: cooldown });
  m.pendingRelocations.set(CHAR, { kind: 'town', targetMap: 'prontera', stage: 'WAIT_WORLD_MAP_ARRIVAL', commandId: 'earlier' });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_BUSY');
  assert.equal(m.pendingRelocations.has(CHAR), true, 'pending still there');
});
