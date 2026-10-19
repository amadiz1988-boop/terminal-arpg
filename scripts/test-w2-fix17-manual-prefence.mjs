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
import { stoppableAgentModes, createLiveStatusView, withDashboardSupplyPhase } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(process.env.DASH || new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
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
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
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
function manual({ teleportThrows = null, button = 'AVAILABLE', controller = {}, live = {}, supply = false, preflightAllowed = true, duringFirstRead = null, failRestore = false, afterFirstRead = null, stateRow = {}, stopStatus = 'CONFIRMED', stopReason = 'revision_conflict', afterStopLive = {}, hideStopRow = false } = {}) {
  const store = new Map(), cleared = [], queued = [], cancels = [], activationIds = new Set(), teleported = [];
  const stopRows = new Map(), pendingRelocations = new Map(), relocationRequests = new Set(), deferredFarmResume = new Map();
  const lifecycle = createFarmOperationLifecycle();
  const farmOperations = { ...lifecycle, cancel: (charId, work) => { cancels.push(charId); return lifecycle.cancel(charId, work); } };
  const row = { kind: 'farm', farmSelectionAvailable: true, townTeleportAvailable: true };
  const buttonFor = (map) => ({ map, buttonState: button, cost: 500, currentZeny: 100, cooldownRemaining: 30 });
  const spy = { availability: 0, preflight: 0 };
  let firstReadDone = false, writes = 0, reads = 0;
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    stoppableAgentModes, HttpError, randomUUID, manualTravelIntent, teleportStepCommandId, pendingRelocations, relocationRequests, deferredFarmResume,
    manualRainbowAdmissions: new Map(), farmOperations,
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row], ['pay_fild01', row]]), townRows: new Map([['prontera', { ...row, kind: 'town' }]]) },
    readAgentStateRow: async () => ({ revision: 5, ...stateRow }), readPersistedRelocation: async () => store.get('marker') ?? null,
    persistedRelocationPath: () => 'marker', writeJsonAtomic: async (path, value) => { if (failRestore && writes++ >= 1) throw new Error('disk'); store.set(path, value); },
    clearPersistedRelocation: async () => { store.delete('marker'); cleared.push(true); },
    // an earlier start whose command already ended: the proof that nothing of this press was queued can then succeed, so only
    // "there was an earlier trip" keeps the refusal from being claimed
    getOwnershipCommand: async (_a, _c, commandId) => {
      if (activationIds.has(commandId)) return { status: 'CONFIRMED' };
      // W2 fix22: the real command table has the stop row once stop_farm was queued (the rig used to answer 404, which hid it)
      if (stopRows.has(commandId) && !hideStopRow) return { commandId, status: stopStatus };
      throw Object.assign(new Error('command_not_found'), { statusCode: 404 });
    },
    // once stop_farm is queued the character is idle (what the post-fence loop waits for), so the rig reads controller / live only before it
    readCharacterControllerStatus: async () => (duringFirstRead && !firstReadDone && (firstReadDone = true, duringFirstRead(), true), { available: true, controller: 'SERVER_AGENT', revision: 5, agentMode: 'PERSISTENT_IDLE',
      liveStatus: { fresh: true, map: 'prontera' }, ...(queued.includes('stop_farm') ? {} : (reads++ > 0 && afterFirstRead) || controller) }),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 10, revision: 5, hp: 100, map: 'prontera', runtimePhase: 'IDLE', ...(queued.includes('stop_farm') ? afterStopLive : live) }),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT', awaitLiveRevision: async () => true,
    // W2 fix23 (review22 M-1): the production helper that turns the second (same-revision) live row into the position the teleport uses
    ...(source.includes('function liveStatusViewOf(') ? { liveStatusViewOf: runInNewContext(section('function liveStatusViewOf(', '\nasync function readPersistentAgentLiveStatusView(') + '\nliveStatusViewOf',
      { createLiveStatusView, withDashboardSupplyPhase, pendingRelocations, Number, LIVE_STATUS_MAX_AGE_MS: 5000 }) } : {}),
    waitForResetCommand: async () => (stopStatus === 'CONFIRMED' ? { status: 'CONFIRMED', resultingRevision: 5 } : { status: stopStatus, reasonCode: stopReason }),
    queueOwnershipCommand: async (_a, _c, command) => { queued.push(command.action); const commandId = command.commandId ?? id(); if (command.action === 'stop_farm') stopRows.set(commandId, true); return { commandId }; },
    queuePlayerWorldMapTeleport: async (_account, controller) => { if (teleportThrows) throw teleportThrows(); queued.push('teleport'); teleported.push(controller); return { ok: true }; },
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
  return { run, store, cleared, queued, cancels, pendingRelocations, deferredFarmResume, farmOperations, spy, startTrip, intact, activationIds, teleported };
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

// ---- fix19 M2 (review18 PROBE-M1, DECISIONS 2026-10-19「review18 後改變 nothing_to_stop 的做法」): 圍欄前的模式檢查只拒絕「停止也改變不了」的模式 ----------
// 可停止的模式（NAVIGATING／SERVICE_INTERACTION…）配上補給、死亡回程、庫存維護階段，以前是先停再傳送；圍欄前不得把它們當成忙碌拒掉。
for (const [mode, phase] of [['NAVIGATING', 'SUPPLY_RETURN'], ['SERVICE_INTERACTION', 'SUPPLY_BUY'], ['NAVIGATING', 'DEATH_RETURN'],
  ['AUTO_QUEST', 'INVENTORY_MAINTENANCE'], ['NPC_INTERACTION', 'RETURN_TO_FARM']]) {
  test(`fix19 M2 (${mode}＋${phase}): 可停止的模式＋補給／死亡回程階段按傳送 → 不在圍欄前被拒，先停（stop_farm）再傳送`, async () => {
    const m = manual({ controller: { agentMode: mode }, live: { runtimePhase: phase } });
    const result = await press(m);
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(m.queued, ['stop_farm', 'teleport'], '先停再傳送，跟以前一樣');
    assert.equal(m.cancels.length, 1, '進了圍欄');
  });
}

test('fix19 M2：停止也改變不了的模式（MANUAL_CONTROL）＋補給階段（即時資料一致）→ 仍在圍欄前 WORLD_MAP_BUSY refused，上一趟照常', async () => {
  const m = manual({ controller: { agentMode: 'MANUAL_CONTROL' }, live: { runtimePhase: 'SUPPLY_RETURN' }, teleportThrows: () => new Error('unreachable') });
  m.startTrip();
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_BUSY');
  assert.equal(m.intact(), true);
});

test('fix19 M2：可停止的模式但階段不是補給類（NAVIGATING 走路中）→ 仍在圍欄前 WORLD_MAP_BUSY refused（既有行為不變）', async () => {
  const m = manual({ controller: { agentMode: 'NAVIGATING' }, live: { runtimePhase: 'NAVIGATING' }, teleportThrows: () => new Error('unreachable') });
  m.startTrip();
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_BUSY');
  assert.equal(m.intact(), true);
});

// ---- m7：圍欄前每個 refused 點的重送（HTTP resend）不得標 refused ---------------------------------------------------------------
for (const [label, opts] of [
  ['冷卻', { button: 'WORLD_MAP_TELEPORT_COOLDOWN' }],
  ['等級不足', { button: 'LEVEL_TOO_LOW' }],
  ['不是伺服器代理', { controller: { controller: 'OPENKORE' } }],
  ['角色忙碌', { live: { runtimePhase: 'NAVIGATING' } }],
  ['位置不明', { controller: { liveStatus: { fresh: false } } }],
  ['不能停止的模式', { controller: { agentMode: 'MANUAL_CONTROL' } }],
]) {
  test(`fix19 m7 (${label}): 圍欄前的拒絕，同一個請求被標記為重送再來 → 不標 refused（第一份是否已受理未知）`, async () => {
    const m = manual({ ...opts, teleportThrows: () => new Error('unreachable') });
    const first = await edge().send(() => press(m));
    assert.equal(first.payload.admission, 'refused', '第一次嘗試仍明標 refused：' + JSON.stringify(first.payload));
    const out = await edge().send(() => press(m), '/api/world-map-teleport', { resend: true });
    assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
    assert.notEqual(out.admissionVerdict, 'refused');
  });
}

// ---- review18 m1 / m2: 「上一趟」要算對 --------------------------------------------------------------------------------------------
test('fix19 m1：本次程序早就開始過掛機、而且那個開始已有終態 → 它不是「上一趟」，圍欄後的拒絕仍標 refused', async () => {
  const m = manual({ teleportThrows: cooldown });
  const start = id(); m.activationIds.add(start);
  m.farmOperations.recordActivation(CHAR, start);
  m.farmOperations.settleActivation(CHAR, start); // its terminal result was pushed long ago
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
});

test('fix19 m2：圍欄前讀取的期間，另一個分頁受理了開始 → 那個開始被圍欄取消，圍欄後的拒絕不得標 refused', async () => {
  const start = id();
  let m;
  m = manual({ teleportThrows: cooldown, duringFirstRead: () => { m.activationIds.add(start); m.farmOperations.recordActivation(CHAR, start); } });
  const out = await edge().send(() => press(m));
  assert.equal(m.cancels.length, 1, '圍欄取消了那個開始');
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
});

// ---- review19 m4: 同一個 requestId 的重送（意圖檔已存在、cancel 已跑過）不跑圍欄前的拒絕檢查 ----------------------------------------------
test('fix20 m4：重送同一個 requestId（意圖檔已在、cancel 已跑過）→ 不再做圍欄前的讀取拒絕（冷卻也不擋），不會在副作用之後被標成 refused', async () => {
  const m = manual({ button: 'WORLD_MAP_TELEPORT_COOLDOWN', teleportThrows: () => new Error('after the fence') });
  const requestId = id();
  m.store.set('marker', { cancelled: true, characterId: CHAR, createdAt: 1,
    manualIntent: { intentId: id(), targetMap: 'prt_fild08', kind: 'farm', requestId, stage: 'STOPPING' } });
  const error = await failure(m.run(account, 'prt_fild08', 'farm', requestId, undefined, false));
  assert.equal(m.spy.availability, 0, '重送不做圍欄前的冷卻／等級／Zeny 檢查');
  assert.notEqual(error?.code, 'WORLD_MAP_TELEPORT_COOLDOWN', String(error?.message));
  assert.notEqual(verdict(error), 'refused', '副作用（第一次的 cancel）已發生，不能標 refused');
  assert.equal(m.cancels.length, 0, '重送走 run，不再 cancel');
});

// ---- fix21 M2 (整合預演 r4 §2 M2, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」) -------------------------------------------------------
// Native exports the live row every 500 ms, so right after a state change it trails the state row by 1~3 revisions (r4: state 340 / live
// 337). The state row is the authority. The live row is read for two fields only: hp and runtimePhase (the state row carries neither),
// and they count only when the live row IS this state revision; otherwise they are unknown and Native rechecks the revision on the stop
// and on the teleport command. No waiting loop.
for (const trail of [1, 2, 3]) {
  test(`fix21 M2 (live 列落後 state 列 ${trail} 版): 掛機中按傳送 → 先停再傳送（不得因兩列版本不同而 MANUAL_TRAVEL_SETTLEMENT_TIMEOUT）`, async () => {
    const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { revision: 5 - trail, runtimePhase: 'FARMING' } });
    const result = await failure(press(m));
    assert.equal(result?.message, undefined, String(result?.message));
    assert.deepEqual(m.queued, ['stop_farm', 'teleport'], '先停再傳送');
  });
}

for (const [mode, phase] of [['NAVIGATING', 'FARMING'], ['SERVICE_INTERACTION', 'IDLE'], ['NAVIGATING', 'SUPPLY_RETURN']]) {
  test(`fix21 M2 (r4 補給剛開始, ${mode}＋即時列還寫著 ${phase}，落後 3 版): 先停再傳送`, async () => {
    const m = manual({ controller: { agentMode: mode }, live: { revision: 2, runtimePhase: phase } });
    const result = await failure(press(m));
    assert.equal(result?.message, undefined, String(result?.message));
    assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  });
}

test('fix21 M2：待機（state 列）＋即時列落後且還寫著掛機階段 → 不需要停止；fix22 起位置在落後列上不可信，所以不直接傳送', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 3, runtimePhase: 'FARMING' }, teleportThrows: () => new Error('unreachable') });
  const error = await failure(press(m));
  assert.equal(error?.message, 'WORLD_MAP_STATUS_SYNCING', String(error?.message));
  assert.deepEqual(m.queued, [], '沒有停止、沒有傳送');
});

test('fix21 M2：即時列落後時它的 hp=0 是舊資料，不當成死亡（版本相同才採用 hp）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { revision: 3, hp: 0, runtimePhase: 'FARMING' } });
  const result = await failure(press(m));
  assert.equal(result?.message, undefined, String(result?.message));
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
});

test('fix21 M2：版本相同且 hp=0（確定死亡）→ 仍然不停止、不傳送（既有行為不變）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  const error = await failure(press(m));
  assert.equal(error?.message, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.deepEqual(m.queued, []);
});

test('fix21 M2：即時列根本不可用（不在線上／資料太舊）→ 判斷不了，不停止也不傳送', async () => {
  for (const live of [{ resident: false }, { ageMs: 60_000 }]) {
    const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { ...live, revision: 3 }, teleportThrows: () => new Error('unreachable') });
    const error = await failure(press(m));
    assert.equal(error?.message, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', JSON.stringify(live));
    assert.deepEqual(m.queued, []);
  }
});

// M2-2: a refusal after the fence is refused when the earlier trip was not cancelled (only a durable record, restored byte for byte) and
// nothing was written; an earlier trip that is alive in this process (pending, deferred, an unsettled start) was cancelled, so it stays unknown.
test('fix21 M2：上一趟只剩持久標記（記憶體裡沒有進行中的東西）且證明沒寫任何指令 → 標 refused，標記原樣還原', async () => {
  const m = manual({ teleportThrows: cooldown });
  const record = { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } };
  m.store.set('marker', record);
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.deepEqual(m.store.get('marker'), record, '持久標記原樣還原（上一趟沒被取消）');
  assert.deepEqual(m.queued, []);
});

test('fix21 M2：持久標記還原失敗 → 不能證明上一趟沒被取消，不標 refused', async () => {
  const m = manual({ teleportThrows: cooldown, failRestore: true });
  m.store.set('marker', { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm' });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
});

// M2-3: the unknown path needs a closer. A refusal in the prepare phase (before the teleport can be queued) means this press ends with
// no teleport: the body says so (settled:'ended') and the page closes the wait. No row is ever pushed for it.
test('fix21 M2-3：圍欄後、傳送送出前失敗（有進行中的上一趟，不能標 refused）→ 回應帶 settled:ended，頁面據此結案', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  m.startTrip();
  const out = await edge().send(() => press(m));
  assert.equal(out.status, 409, JSON.stringify(out.payload));
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
});

test('fix21 M2-3：標了 refused 的拒絕不另外帶 settled（本來就結案）', async () => {
  const m = manual({ teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused');
  assert.equal(out.payload.settled, undefined);
});

test('fix21 M2-3：傳送已進入送出階段才失敗（傳送列可能已寫）→ 不帶 settled（不能保證沒有傳送）', async () => {
  const m = manual({ teleportThrows: () => new HttpError(503, 'MANUAL_TRAVEL_REVISION_UNAVAILABLE') });
  m.startTrip();
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, undefined, JSON.stringify(out.payload));
});

test('fix21 M2：圍欄之後才發現模式變成停止也改變不了的（MANUAL_CONTROL），即時列落後 → WORLD_MAP_BUSY，不停止', async () => {
  const m = manual({ controller: { agentMode: 'NAVIGATING' }, live: { revision: 2, runtimePhase: 'NAVIGATING' }, afterFirstRead: { agentMode: 'MANUAL_CONTROL' },
    teleportThrows: () => new Error('unreachable') });
  const error = await failure(press(m));
  assert.equal(error?.message, 'WORLD_MAP_BUSY');
  assert.deepEqual(m.queued, []);
});

test('fix21 M2：準備階段證明失敗（確定死亡）＋上一趟只剩持久標記 → refused，標記原樣還原；沒有結案旗', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  const record = { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } };
  m.store.set('marker', record);
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.settled, undefined, 'refused already ends the wait');
  assert.deepEqual(m.store.get('marker'), record, '持久標記原樣還原');
});

test('fix21 M2：準備階段失敗、持久標記還原失敗 → 不標 refused，但仍帶結案旗（頁面照樣結案）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { hp: 0, runtimePhase: 'DEATH_WAIT' }, failRestore: true, teleportThrows: () => new Error('unreachable') });
  m.store.set('marker', { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm' });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
});

// ---- fix22 M-a (review21 M-1, DECISIONS 2026-10-19「review21 的三個 major」): 待機＋live 落後時不得直接傳送 ---------------------------------------
// With the live row behind the state row, the phase (hp, standby, death) is unknown AND the position is the old one. A standby character
// must not skip the standby / death checks, and nothing that needs the position may run on the old row. The standby facts come from the
// state row (authoritative); the position needs a live row at the SAME revision, so a lagging row never teleports directly.
const standbyRules = (reason = 'FREQUENT_DEATH_STANDBY') => JSON.stringify({ targetMap: 'pay_fild01',
  _farmRestore: { version: 1, state: 'STANDBY', reason, targetMap: 'pay_fild01' } });
for (const trail of [1, 2, 3]) {
  for (const phase of ['IDLE', 'FARMING', 'NAVIGATING', 'SUPPLY_RETURN']) {
    test(`fix22 M-a (待機＋live 落後 ${trail} 版＋階段 ${phase}): 不直接傳送，也不停止（stop 對待機沒有意義）`, async () => {
      const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 5 - trail, runtimePhase: phase }, teleportThrows: () => new Error('unreachable') });
      const error = await failure(press(m));
      assert.equal(error?.message, 'WORLD_MAP_STATUS_SYNCING', String(error?.message));
      assert.deepEqual(m.queued, []);
    });
  }
  test(`fix22 M-a (待命 STANDBY，state 列說的＋live 落後 ${trail} 版): 不得直接傳送`, async () => {
    const stateRow = { targetRules: standbyRules(), lastCommandId: 'switch-open', revision: 5 };
    const lagging = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 5 - trail, runtimePhase: 'IDLE' }, stateRow, teleportThrows: () => new Error('unreachable') });
    const error = await failure(press(lagging));
    assert.equal(error?.message, 'WORLD_MAP_BUSY', String(error?.message));
    assert.deepEqual(lagging.queued, []);
  });
  test(`fix22 M-a (死亡 hp=0＋live 落後 ${trail} 版): 舊資料裡的死亡不當作活著 — 不得直接傳送`, async () => {
    const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 5 - trail, hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
    const error = await failure(press(m));
    assert.equal(error?.message, 'WORLD_MAP_BUSY', String(error?.message));
    assert.deepEqual(m.queued, []);
  });
}

test('fix22 M-a：版本相同的待機（IDLE、活著）仍然直接傳送（沒有多一步）', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { runtimePhase: 'IDLE' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(m.queued, ['teleport']);
});

test('fix22 M-a：版本相同的待機＋state 列說待命且命令未結案 → WORLD_MAP_BUSY（落後時要同一個答案，不是更寬鬆）', async () => {
  const stateRow = { targetRules: standbyRules(), lastCommandId: 'switch-open', revision: 5 };
  const same = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { runtimePhase: 'FREQUENT_DEATH_STANDBY' }, stateRow, teleportThrows: () => new Error('unreachable') });
  const error = await failure(press(same));
  assert.equal(error?.message, 'WORLD_MAP_BUSY');
  assert.deepEqual(same.queued, []);
});

test('fix22 M-a：待機＋落後的拒絕，沒有上一趟 → 標 refused 並帶白話碼；有上一趟 → 帶結案旗', async () => {
  const first = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 4 }, teleportThrows: () => new Error('unreachable') });
  const noPrevious = await edge().send(() => press(first));
  assert.equal(noPrevious.payload.code, 'WORLD_MAP_STATUS_SYNCING', JSON.stringify(noPrevious.payload));
  assert.equal(noPrevious.payload.admission, 'refused', JSON.stringify(noPrevious.payload));
  const second = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 4 }, teleportThrows: () => new Error('unreachable') });
  second.startTrip();
  const withPrevious = await edge().send(() => press(second));
  assert.equal(withPrevious.payload.code, 'WORLD_MAP_STATUS_SYNCING', JSON.stringify(withPrevious.payload));
  assert.equal(withPrevious.payload.admission, undefined);
  assert.equal(withPrevious.payload.settled, 'ended', '有收尾者');
});

test('fix22 M-a：掛機中（AUTO_FARM）live 落後 → 仍然先停再傳送（落後不是拒絕的理由）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, live: { revision: 3, runtimePhase: 'FARMING' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
});

// ---- fix22 M-b (review21 M-2): 這次按的 stop 已確認 → 不是 0 副作用，之後的拒絕不得標 refused，持久紀錄也不寫回 ------------------------------
test('fix22 M-b：掛機中＋這次的 stop 已 CONFIRMED，之後傳送被拒（沒有上一趟）→ 不標 refused', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.notEqual(out.admissionVerdict, 'refused');
});

test('fix22 M-b：掛機中＋上一趟只剩持久紀錄＋stop 已確認，之後傳送被拒 → 不標 refused，紀錄不寫回（掛機已被這次停掉）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, teleportThrows: cooldown });
  const record = { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } };
  m.store.set('marker', record);
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.notDeepEqual(m.store.get('marker'), record, '舊紀錄不得寫回');
});

test('fix22 M-b：stop 已確認後準備階段失敗（確定死亡）→ 不標 refused，紀錄不寫回', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, afterStopLive: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  const record = { characterId: CHAR, targetMap: 'pay_fild01', kind: 'world-map-farm', activation: { commandId: 'act-earlier' } };
  m.store.set('marker', record);
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.notDeepEqual(m.store.get('marker'), record);
});

test('fix22 M-b：Native 拒絕了這次的 stop（REJECTED，掛機沒停）→ 仍是 0 副作用，可標 refused（不回退）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus: 'REJECTED', teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.code, 'revision_conflict', JSON.stringify(out.payload));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
});

test('fix22 M-b：stop 的列變成 FAILED／CANCELLED（不是乾淨的 REJECTED）→ 掛機可能已停，不標 refused', async () => {
  for (const stopStatus of ['FAILED', 'CANCELLED']) {
    const m = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus, teleportThrows: () => new Error('unreachable') });
    const out = await edge().send(() => press(m));
    assert.equal(out.payload.admission, undefined, stopStatus + ' ' + JSON.stringify(out.payload));
  }
});

// ---- fix22 m-1 (review21 m-1): the closer says whether the stop is involved -----------------------------------------------------------
test('fix22 m-1（fix23 改）：沒有 stop、有上一趟、準備階段失敗 → settled:ended；有 stop 已確認、準備階段失敗 → 也是 settled:ended（已確認是已知結果，fix23 m-1；未定的停止才是 closed，見下）', async () => {
  const noStop = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 4 }, teleportThrows: () => new Error('unreachable') });
  noStop.startTrip();
  assert.equal((await edge().send(() => press(noStop))).payload.settled, 'ended');
  const stopped = manual({ controller: { agentMode: 'AUTO_FARM' }, afterStopLive: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  stopped.startTrip();
  const out = await edge().send(() => press(stopped));
  assert.deepEqual(stopped.queued, ['stop_farm']);
  assert.equal(out.payload.admission, undefined);
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
});

test('fix22 m-1（fix23 改）：傳送階段被拒（證明沒寫傳送列）＋stop 已確認 → settled:ended；沒有 stop、有上一趟 → settled:ended；都不標 refused', async () => {
  const stopped = manual({ controller: { agentMode: 'AUTO_FARM' }, teleportThrows: cooldown });
  const a = await edge().send(() => press(stopped));
  assert.equal(a.payload.admission, undefined);
  assert.equal(a.payload.settled, 'ended', JSON.stringify(a.payload));
  const idle = manual({ teleportThrows: cooldown });
  idle.startTrip();
  const b = await edge().send(() => press(idle));
  assert.equal(b.payload.admission, undefined);
  assert.equal(b.payload.settled, 'ended', JSON.stringify(b.payload));
});

test('fix22 m-1：傳送階段失敗但不能證明沒寫傳送列（503）→ 不帶 settled（維持 fix21）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, teleportThrows: () => new HttpError(503, 'MANUAL_TRAVEL_REVISION_UNAVAILABLE') });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, undefined, JSON.stringify(out.payload));
});

// ---- fix22 M-c：Native 的停止拒絕碼只在頁面有白話時照樣帶出，其他收成 MANUAL_TRAVEL_STOP_UNCONFIRMED ---------------------------------------------
test('fix22 M-c：Native 拒絕 stop 的碼不在清單 → 頁面收到的是有白話的 MANUAL_TRAVEL_STOP_UNCONFIRMED；在清單的照原碼', async () => {
  const unknown = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus: 'REJECTED', stopReason: 'SOME_NATIVE_ONLY_REASON', teleportThrows: () => new Error('unreachable') });
  const a = await edge().send(() => press(unknown));
  assert.equal(a.payload.code, 'MANUAL_TRAVEL_STOP_UNCONFIRMED', JSON.stringify(a.payload));
  const known = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus: 'REJECTED', stopReason: 'not_resident', teleportThrows: () => new Error('unreachable') });
  const b = await edge().send(() => press(known));
  assert.equal(b.payload.code, 'not_resident', JSON.stringify(b.payload));
});

test('fix22 M-a：state 列說有進行中的換圖（_pendingFarmSwitch 不是 BLOCKED）＋live 落後 → WORLD_MAP_BUSY，不直接傳送', async () => {
  const stateRow = { targetRules: JSON.stringify({ targetMap: 'pay_fild01', _pendingFarmSwitch: { stage: 'WAIT_ARRIVAL', commandId: 'switch-open' } }), revision: 5 };
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 4, runtimePhase: 'IDLE' }, stateRow, teleportThrows: () => new Error('unreachable') });
  const error = await failure(press(m));
  assert.equal(error?.message, 'WORLD_MAP_BUSY', String(error?.message));
  assert.deepEqual(m.queued, []);
  const blocked = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, live: { revision: 4, runtimePhase: 'IDLE' },
    stateRow: { targetRules: JSON.stringify({ _pendingFarmSwitch: { stage: 'BLOCKED' } }), revision: 5 }, teleportThrows: () => new Error('unreachable') });
  assert.equal((await failure(press(blocked)))?.message, 'WORLD_MAP_STATUS_SYNCING', 'BLOCKED 的換圖不算進行中，只是同步中');
});

test('fix22 M-b：stop 已 CONFIRMED（收據）但 stop 的列這時讀不到 → 仍然不標 refused（收據本身就是副作用的證據）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, hideStopRow: true, teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
});

test('fix22 M-b／m-1：stop 送出了但結果還沒定（PENDING，等不到收據）→ 不標 refused，回應帶 settled:closed（停止可能已生效）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus: 'PENDING', stopReason: null, teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_STOP_UNCONFIRMED', JSON.stringify(out.payload));
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.equal(out.payload.settled, 'closed', JSON.stringify(out.payload));
});

// ---- fix23 M-1 (review22 M-1, DECISIONS 2026-10-19「review21 的三個 major」M-a): 傳送用的位置要和 state 同版 --------------------------------
// The version check reads the live row a second time (readPersistentAgentLiveStatusRow); the position the teleport used came from the EARLIER,
// parallel read in readCharacterControllerStatus, which nothing compared with the state revision. When the first read trailed and the second
// caught up, `liveSame` was true but the position was the old revision's. The teleport now gets the position of the row that passed the check.
const positionOf = (m) => ({ revision: m.teleported[0]?.liveStatus?.revision, map: m.teleported[0]?.liveStatus?.map });
test('fix23 M-1：待機＋第一次讀的位置落後（rev 4、舊圖）、第二次讀已追上（rev 5、新圖）→ 傳送用 state 同版（rev 5）的位置', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prt_fild08', revision: 4 } },
    live: { revision: 5, runtimePhase: 'IDLE', map: 'pay_fild01' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(positionOf(m), { revision: 5, map: 'pay_fild01' }, '位置是 state 同版那一列的，不是舊的 rev 4 / prt_fild08');
});
test('fix23 M-1：待機＋位置同版 → 傳送拿到的仍是同版位置（沒有多一步、沒有拒絕）', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'pay_fild01', revision: 5 } },
    live: { revision: 5, runtimePhase: 'IDLE', map: 'pay_fild01' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(m.queued, ['teleport']);
  assert.deepEqual(positionOf(m), { revision: 5, map: 'pay_fild01' });
});
test('fix23 M-1：位置來源列沒有地圖 → 傳送拿到的位置是「不明」（不是舊列的圖）', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prt_fild08', revision: 4 } },
    live: { revision: 5, runtimePhase: 'IDLE', map: '' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.equal(m.teleported[0].liveStatus.map, null);
});
test('fix23 M-1：待命 STANDBY（命令已結案）放行時，傳送用的位置也是 state 同版那一列的', async () => {
  const rules = JSON.stringify({ targetMap: 'pay_fild01', _farmRestore: { version: 1, state: 'STANDBY', reason: 'FREQUENT_DEATH_STANDBY', targetMap: 'pay_fild01' } });
  const stateRow = { charId: CHAR, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE',
    agentMode: 'PERSISTENT_IDLE', revision: 5, targetMap: 'pay_fild01', targetRules: rules, lastCommandId: 'switch-open' };
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prt_fild08', revision: 4 } },
    live: { revision: 5, runtimePhase: 'FREQUENT_DEATH_STANDBY', map: 'pay_fild01' }, stateRow });
  m.activationIds.add('switch-open');
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(positionOf(m), { revision: 5, map: 'pay_fild01' });
});
test('fix23 M-1：掛機中先停、停後那一輪追上 → 傳送用停後那一列的位置（不是第一輪舊列的）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM', liveStatus: { fresh: true, map: 'prt_fild08', revision: 3 } },
    live: { revision: 5, runtimePhase: 'FARMING', map: 'prt_fild08' }, afterStopLive: { revision: 5, runtimePhase: 'IDLE', map: 'pay_fild01' } });
  assert.deepEqual(await press(m), { ok: true });
  assert.deepEqual(m.queued, ['stop_farm', 'teleport']);
  assert.deepEqual(positionOf(m), { revision: 5, map: 'pay_fild01' });
});

// ---- fix23 m-1 (review22 m-1): a CONFIRMED stop is a known result - the body says settled:'ended' with the real reason ------------------
// settled:'closed' stays for a stop whose result is not known (pending / failed / lookup lost): the page then says the stop is unconfirmed.
test('fix23 m-1：stop 已確認＋傳送被拒（冷卻）→ settled:ended 帶冷卻碼（停止已確認，頁面顯示真正的原因，不是「結果未定」）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN', JSON.stringify(out.payload));
});
test('fix23 m-1：stop 已確認＋準備階段失敗（確定死亡）→ settled:ended 帶原因碼', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, afterStopLive: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', JSON.stringify(out.payload));
  assert.equal(out.payload.admission, undefined);
});
test('fix23 m-1：收據 CONFIRMED 但 stop 的列這時讀不到 → 仍然是已確認（settled:ended）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, hideStopRow: true, teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
});
for (const [label, opts] of [['stop 失敗（FAILED）', { stopStatus: 'FAILED', stopReason: 'agent_quarantined' }], ['stop 取消（CANCELLED）', { stopStatus: 'CANCELLED', stopReason: 'x' }],
  ['stop 送出後等不到收據（PENDING）', { stopStatus: 'PENDING', stopReason: null }]]) {
  test(`fix23 m-1：${label} — 停止是否生效不明 → 仍是 settled:closed，不標 refused`, async () => {
    const m = manual({ controller: { agentMode: 'AUTO_FARM' }, ...opts, teleportThrows: () => new Error('unreachable') });
    const out = await edge().send(() => press(m));
    assert.equal(out.payload.settled, 'closed', JSON.stringify(out.payload));
    assert.equal(out.payload.admission, undefined);
  });
}

// ---- fix23 m-2 (review22 m-2): a Native supply-policy command was sent before the refusal -> never marked refused ---------------------------
test('fix23 m-2：傳送被拒前已送出供給設定指令（manualTravelWrote）→ 不標 refused，回應 settled:ended 帶原因碼', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, teleportThrows: () => Object.assign(cooldown(), { manualTravelWrote: true }) });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
  assert.notEqual(out.admissionVerdict, 'refused');
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
});
test('fix23 m-2：同樣的拒絕沒有寫入標記 → 仍然標 refused（對照，沒有放寬）', async () => {
  const m = manual({ controller: { agentMode: 'PERSISTENT_IDLE' }, teleportThrows: cooldown });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
});

// ---- fix27 (整合預演 r6 M-A, DECISIONS 2026-10-19「r6 M-A」): stop CONFIRMED but the rows cannot say the character may be teleported (supply still being
// cancelled, Native settles it ~1 s later) → an explicit terminal of its own: settled:'stopped_only', code MANUAL_TRAVEL_STOPPED_ONLY, never refused ---------
test('fix27 r6 M-A：stop 已確認、補給尚未落定（live 同版、階段 SUPPLY）→ 回應 settled:stopped_only＋專屬碼，不標 refused，傳送沒送', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, afterStopLive: { runtimePhase: 'SUPPLY' }, teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.equal(out.status, 409, JSON.stringify(out.payload));
  assert.deepEqual(m.queued, ['stop_farm']);
  assert.equal(out.payload.settled, 'stopped_only', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_STOPPED_ONLY', JSON.stringify(out.payload));
  assert.equal(out.payload.admission, undefined, 'stop 是副作用，不能標 refused');
  assert.notEqual(out.admissionVerdict, 'refused');
});
test('fix27 r6 M-A：stop 已確認、已知死亡 → 仍是 settled:ended＋原因碼（不是「再按一次」）', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, afterStopLive: { hp: 0, runtimePhase: 'DEATH_WAIT' }, teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, 'ended', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
});
test('fix27 r6 M-A：沒有 stop（待機、live 不可用）而超時 → 維持 settled:ended / 未定的舊行為，不出現 stopped_only', async () => {
  const m = manual({ controller: { agentMode: 'AUTO_FARM' }, stopStatus: 'PENDING', stopReason: null, teleportThrows: () => new Error('unreachable') });
  const out = await edge().send(() => press(m));
  assert.equal(out.payload.settled, 'closed', JSON.stringify(out.payload));
  assert.notEqual(out.payload.code, 'MANUAL_TRAVEL_STOPPED_ONLY');
});
