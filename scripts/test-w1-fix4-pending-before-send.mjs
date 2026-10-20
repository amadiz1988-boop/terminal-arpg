// W1 熱修 fix4（中控裁定：pending 競態第二輪——改設計，不再補；審查 review2-sol 2 MAJOR）。
// 原廠對照：roBrowser 送封包前就先登記「等待這個請求」，回來的封包只解自己那筆；等待狀態一定比回應先存在，所以沒有「早到結果快取」。
// 本專案照做：建立者在送出指令之前就建立帶 commandId 的 pending（pendingRelease.send）；所有結果來源只依 commandId 清自己那筆。
//   F1（review2 M1）建立者自己的受理守門（relocationRequests）還在時，受理回應就是終態：pending 與自己的 durable 都要清，不留下阻塞。
//   F2（review2 M2）送出途中結果先到、之後又來大量別的結果：已拒的 pending 不會被受理回應重開（沒有會淘汰的全域快取）。
// 跑 dashboard.mjs 原文切片（vm）＋真的 pending-release／command-result-push／state-sse／pa-notify-relay／farm-operation-lifecycle。
// 不讀 DB、沒有計時器；變異測試用 W1_HF_STACK 指到被改過的 ops/ro-stack 副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { FakeTransport } from './g211-notify-fixtures.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const stack = process.env.W1_HF_STACK ? resolve(process.env.W1_HF_STACK) : join(root, 'ops/ro-stack');
const imp = (path) => import(pathToFileURL(join(stack, path)).href);
const { createPendingRelease, releasesPending } = await imp('dashboard/pending-release.mjs');
const { createCommandResultPush, STATIC_RECEIPT_ACTIONS } = await imp('command-result-push.mjs');
const { commandOutcome, isTerminalOutcome } = await imp('dashboard/command-outcome.mjs');
const { PaNotifyRelay } = await imp('pa-notify-relay.mjs');
const { StateSseBroker } = await imp('state-sse.mjs');
const { createFarmOperationLifecycle } = await imp('dashboard/farm-operation-lifecycle.mjs');
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');
const releaseSource = readFileSync(join(stack, 'dashboard/pending-release.mjs'), 'utf8');
const between = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return source.slice(a, b);
};

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAR = 7;
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
class HttpError extends Error {
  constructor(statusCode, message, _a, _b, admission) { super(message); this.statusCode = statusCode; this.admission = admission; }
}
// 受理守門：改後是 charId -> request token 的 Map；改前的程式呼叫 add（token 視為 true），讓改前紅燈是行為斷言而不是缺函式。
class Guard extends Map { add(charId) { return this.set(charId, true); } }
// 改前沒有 send：以改前的真實行為代入（先送出、受理回應回來後才 install）。
const sendOf = (real) => real.send ? real.send.bind(real)
  : async (charId, pending, dispatch) => { const admitted = await dispatch(); await real.install(charId, pending, admitted); return admitted; };

function fakeDb() {
  const rows = new Map();
  const sql = async (statement) => {
    const ids = [...statement.matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]);
    const cid = /c\.char_id=(\d+)/.exec(statement)?.[1];
    return ids.map((id) => rows.get(id)).filter((r) => r && (!cid || String(r.charId) === cid)).map((r) => [
      r.commandId, r.charId, r.action, 1, r.status, r.reasonCode ?? '', '', '', '',
    ].join('\t')).join('\n');
  };
  return { rows, sql };
}

// 一個 dashboard：真的接線切片（settleCommandResult、commandResultPush、pendingRelease、relay onEvent）。
function rig({ marker: initial = null } = {}) {
  const db = fakeDb();
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport, clock: () => 1_000_000, commandSource: 'web' });
  transport.up();
  const stateSseBroker = new StateSseBroker({ relay, clock: () => 1_000_000, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => ({ status: 200, body: { character: { charId: CHAR } } }), log() {} });
  stateSseBroker.applySettings({ delta: true, safetyNetMs: 5000, commandSource: 'web' });
  const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write() { return true; }, end() {} });
  stateSseBroker.subscribe({ response, accountId: 1, characterId: CHAR, optIn: true, token: 'page.f4', sessionHash: 's' });
  const state = { marker: initial, reads: 0, unlinks: 0 };
  const pendingRelocations = new Map(), relocationRequests = new Guard();
  const farmOperations = createFarmOperationLifecycle();
  const context = vm.createContext({
    createCommandResultPush, STATIC_RECEIPT_ACTIONS, createPendingRelease, releasesPending, commandOutcome, isTerminalOutcome,
    sql: db.sql, stateSseBroker, persistentAgentResultWake: { listen() {} }, worldTree: { actions: [] }, HttpError,
    farmOperations, pendingRelocations, relocationRequests, console,
    pushReadModel: { accept() {} }, connectionChatCache: { accept() {} }, connectionObservationCache: { accept() {} },
    combatSseBroker: { publish() {} },
    readPersistedRelocation: async () => { state.reads++; return state.marker; },
    clearPersistedRelocation: async () => { state.unlinks++; state.marker = null; },
  });
  const settleFn = between('function settleCommandResult(', 'const commandResultPush = createCommandResultPush({');
  const wiring = between('const commandResultPush = createCommandResultPush({', 'persistentAgentResultWake.listen(');
  const releaseLine = between('const pendingRelease = createPendingRelease(', '\nasync function farmSelectionActivation(');
  vm.runInContext(`${settleFn}\n${wiring}\n${releaseLine}\n
    globalThis.commandResultPush = commandResultPush; globalThis.pendingRelease = pendingRelease;`, context);
  // Web 結果推送：真的 commandResultPush 讀指令列 → onSettled（settleCommandResult）
  const push = async (fields, id) => {
    context.commandResultPush.register(CHAR, id, fields.action ?? 'world_map_teleport');
    db.rows.set(id, { commandId: id, charId: CHAR, action: 'world_map_teleport', ...fields });
    await context.commandResultPush.wake({ characterId: CHAR });
    await tick();
  };
  const real = context.pendingRelease;
  return { context, pendingRelocations, relocationRequests, farmOperations, state, push, send: sendOf(real),
    settle: (real.settle ?? real.onSettled).bind(real),
    close() { for (const v of [...stateSseBroker.viewers]) stateSseBroker.close(v); relay.stop(); } };
}
const trip = (extra = {}) => ({ characterId: CHAR, targetMap: 'prt_fild08', kind: 'world-map-farm', activation: null, requestId: 'req-1', ...extra });
const pendingFor = (commandId, extra = {}) => ({ accountId: 1, charId: CHAR, kind: 'farm', stage: 'WAIT_WORLD_MAP_ARRIVAL',
  targetMap: 'prt_fild08', commandId, requestId: 'req-1', activation: null, deadline: 1, ...extra });
const row = (commandId, status, extra = {}) => ({ commandId, charId: CHAR, action: 'world_map_teleport', status, ...extra });

// ---------- F1：建立者自己的守門還在時就拿到終態，不留下阻塞 ----------
// 真的呼叫路徑：queueServerAgentRelocation（加守門）→ queueServerAgentRelocationPrepared（送出 stop_farm）→ 受理回應已是 REJECTED。
const relocationBody = between('async function releaseSettledTownPending(', '\n// ---------------------------------------------------------------------------');
function relocationFixture({ status = 'REJECTED', agentMode = 'AUTO_FARM', plan = null } = {}) {
  const pendingRelocations = new Map(), relocationRequests = new Guard();
  const state = { marker: null, queued: [], status };
  const files = new Map();
  const context = {
    HttpError, console: { warn() {}, info() {} }, createHash, randomUUID,
    RELOCATION_REASON: { FARM_ROUTE_UNAVAILABLE: 'farm_route_unavailable' }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    instancesRoot: 'fixture-root', instanceId: () => '1', join, observationConfigCache: new Map(), pendingRelocations, relocationRequests,
    farmMapEligibility: () => ({ map: { name: 'Field' }, farmable: true, farmSelectionAvailable: true }),
    readServerAgentReadModel: async () => ({ inventory: [] }), readCharacterSavePoint: async () => ({ map: 'prontera' }),
    serverAgentWarpGraph: async () => ({}), readGrindTarget: async () => ({ mapId: 'other', source: 'PLAYER_OVERRIDE' }),
    planFarmMapChange: () => plan ?? ({ mode: 'DIRECT', policy: 'DIRECT', reason: 'direct',
      steps: [{ kind: 'START' }, { kind: 'DIRECT_TO_TARGET', route: [{ map: 'prontera' }, { map: 'prt_fild08' }] }] }),
    readFile: async (target) => files.get(target), writeJsonAtomic: async (target, value) => { files.set(target, JSON.stringify(value)); },
    writeFile: async (target, value) => { files.set(target, value); }, rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    unlink: async (target) => { files.delete(target); },
    writePersistedRelocation: async (_account, targetMap) => { state.marker = { characterId: CHAR, targetMap, kind: 'route-farm' }; },
    clearPersistedRelocation: async () => { state.marker = null; },
    // 指令列：照呼叫者給的 commandId 寫入（沒給才自己產生，與 queueOwnershipCommand 相同），受理讀回這次的狀態
    queueOwnershipCommand: async (_account, charId, body) => {
      state.atSend = pendingRelocations.get(charId) ?? null; // 送出指令的當下有沒有 pending
      const command = { commandId: String(body.commandId ?? randomUUID()).toLowerCase(), charId, action: body.action, status: state.status,
        ...(state.status === 'REJECTED' ? { reasonCode: 'STOP_NOT_ALLOWED' } : {}) };
      state.queued.push(command); return command;
    },
    getOwnershipCommand: async (_account, _charId, id) => state.queued.find((c) => c.commandId === id) ?? null,
    releasesPending,
    coordinatorDeadlineMsForRouteSteps: () => 60_000, kafraContextForPlan: () => ({ npcName: 'fixture' }),
    createRelocationProgress: () => ({ index: 0 }),
  };
  context.pendingRelease = createPendingRelease({ pendingRelocations, relocationRequests,
    readPersistedRelocation: async () => state.marker, clearPersistedRelocation: async () => { state.marker = null; } });
  const select = vm.runInNewContext(`${relocationBody}\nqueueServerAgentRelocation`, context);
  return { pendingRelocations, relocationRequests, state,
    press: () => select({ accountId: 1, characterId: CHAR }, { liveStatus: { fresh: true, map: 'prontera' }, agentMode, revision: 7 }, 'prt_fild08') };
}

test('F1 install 時不會留下阻塞：建立者自己的守門還在、受理回應已是 REJECTED → pending 與自己的 durable 都清，下一按不被擋', async () => {
  const h = relocationFixture({ status: 'REJECTED' });
  await h.press();
  assert.equal(h.state.queued.length, 1, '前置：送出了一筆 stop_farm');
  assert.equal(h.pendingRelocations.size, 0, '被拒的指令不留 pending');
  assert.equal(h.state.marker, null, '自己那筆 durable 意圖也清掉（不能被自己的受理守門擋住）');
  assert.equal(h.relocationRequests.size, 0, '守門照舊在 finally 收掉');
  h.state.status = 'ACCEPTED';
  await h.press(); // 下一按：沒有殘留的 pending／durable 擋住
  assert.equal(h.state.queued.length, 2, '下一按照常送出');
  assert.equal(h.pendingRelocations.get(CHAR)?.commandId, h.state.queued[1].commandId, '進行中的那筆 pending 帶這次送出的 commandId');
  assert.notEqual(h.state.marker, null, '進行中的意圖留著');
});

test('F1 送出前登記：寫入指令列的當下 pending 已存在，並帶送出用的同一個 commandId', async () => {
  const h = relocationFixture({ status: 'ACCEPTED' });
  await h.press();
  assert.ok(h.state.atSend?.commandId, '送出指令的當下 pending 已經存在');
  assert.equal(h.state.atSend.commandId, h.state.queued[0].commandId, 'pending 的 commandId 就是送出的那個 commandId');
});

test('F1 已在目的地、待機中：起手的 start_farm 與 pending 用同一個送出前定好的 commandId', async () => {
  const h = relocationFixture({ status: 'ACCEPTED', agentMode: 'PERSISTENT_IDLE', plan: { mode: 'ALREADY_AT_DESTINATION', policy: 'DIRECT', reason: 'already_here' } });
  await h.press();
  assert.equal(h.state.queued[0]?.action, 'start_farm');
  assert.equal(h.state.atSend?.commandId, h.state.queued[0].commandId, '送出當下的 pending 帶這個 start_farm 的 id');
  assert.equal(h.pendingRelocations.get(CHAR)?.stage, 'WAIT_FARM');
});

test('F1 守門屬於較新的請求（不是建立者自己的）：清理照舊不刪 durable', async () => {
  const h = rig({ marker: trip() });
  try {
    const mine = {}, newer = {};
    h.relocationRequests.set(CHAR, mine);
    await h.send(CHAR, pendingFor(ID(1)), async () => {
      h.relocationRequests.set(CHAR, newer); // 送出途中換成別的請求在受理（守門 token 不同）
      return row(ID(1), 'REJECTED', { reasonCode: 'X' });
    }, mine);
    assert.equal(h.pendingRelocations.size, 0, '記憶體 pending 照樣釋放');
    assert.deepEqual(h.state.marker, trip(), '較新的請求正在寫意圖：不刪');
  } finally { h.close(); }
});

test('F1 送出失敗：撤回自己那筆 pending；送出途中已被別的 pending 取代就不動', async () => {
  const h = rig({ marker: trip() });
  try {
    await assert.rejects(h.send(CHAR, pendingFor(ID(1)), async () => { throw new Error('write failed'); }), /write failed/);
    assert.equal(h.pendingRelocations.size, 0, '沒送出去的不留 pending');
    const other = pendingFor(ID(2));
    await assert.rejects(h.send(CHAR, pendingFor(ID(3)), async () => { h.pendingRelocations.set(CHAR, other); throw new Error('x'); }));
    assert.equal(h.pendingRelocations.get(CHAR), other, '別人的 pending 不撤');
  } finally { h.close(); }
});

// ---------- F2：送出途中結果先到；大量別的結果；受理回應不重開 ----------
test('F2 大量結果不會重開已拒 pending：送出途中拒絕先推到、再來 300 筆別的拒絕，受理回應 ACCEPTED 也不重開', async () => {
  const h = rig({ marker: trip() });
  try {
    const admitted = await h.send(CHAR, pendingFor(ID(1)), async () => {
      await h.push({ status: 'REJECTED', reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN' }, ID(1)); // HTTP 還沒回，推送先到
      for (let n = 100; n < 400; n++) h.settle(row(ID(n), 'REJECTED', { reasonCode: 'X' }));
      return row(ID(1), 'ACCEPTED'); // 受理讀回時還是 ACCEPTED
    });
    assert.equal(admitted.commandId, ID(1), 'send 回傳受理回應');
    assert.equal(h.pendingRelocations.size, 0, '已拒的 pending 不得因受理回應而重開');
    await tick();
    assert.equal(h.state.marker, null, '自己那筆 durable 也清掉');
    assert.equal(h.state.unlinks, 1, '只清一次');
  } finally { h.close(); }
});

test('F2 只依 commandId 清自己那筆：送出途中來的別人的拒絕、別的角色、CONFIRMED、受理中都不清', async () => {
  const h = rig({ marker: trip() });
  try {
    await h.send(CHAR, pendingFor(ID(1)), async () => {
      await h.push({ status: 'REJECTED', reasonCode: 'X' }, ID(9));
      h.settle({ ...row(ID(1), 'REJECTED', { reasonCode: 'X' }), charId: 8 });
      await h.push({ status: 'CONFIRMED' }, ID(1));
      return row(ID(1), 'ACCEPTED');
    });
    assert.equal(h.pendingRelocations.get(CHAR)?.commandId, ID(1), '不是自己那筆的結果不清');
    h.pendingRelocations.clear();
    await h.send(CHAR, pendingFor(ID(5), { stage: 'WAIT_FARM', activation: { commandId: ID(4) } }), async () => {
      await h.push({ status: 'REJECTED', reasonCode: 'X', action: 'start_farm' }, ID(4));
      return row(ID(5), 'ACCEPTED');
    });
    assert.equal(h.pendingRelocations.size, 0, 'activation 的 start_farm 被拒也算自己那筆');
  } finally { h.close(); }
});

test('F2 受理回應與推送都帶同一個終態：只釋放一次（冪等）；沒有 pending 時的結果什麼都不做', async () => {
  const h = rig({ marker: trip() });
  try {
    await h.send(CHAR, pendingFor(ID(1)), async () => {
      await h.push({ status: 'REJECTED', reasonCode: 'X' }, ID(1));
      return row(ID(1), 'REJECTED', { reasonCode: 'X' });
    });
    await tick();
    assert.equal(h.pendingRelocations.size, 0);
    assert.equal(h.state.unlinks, 1, '同一終態兩個來源：只清一次');
    h.state.marker = trip({ requestId: 'req-9' });
    await h.push({ status: 'REJECTED', reasonCode: 'X' }, ID(7)); // 沒有 pending：不讀、不刪、不記
    h.pendingRelocations.set(CHAR, pendingFor(ID(7)));
    await tick();
    assert.equal(h.pendingRelocations.size, 1, '之後才出現的同 id pending 不會被舊結果清掉（沒有早到快取）');
    assert.equal(h.state.reads, 1, '沒有 pending 的結果不讀 durable');
  } finally { h.close(); }
});

// ---------- 接線 ----------
// 取出 `pendingRelease.send(` 這一次呼叫的完整參數（括號配對）。
const sendCalls = (text) => {
  const calls = [];
  for (let at = text.indexOf('pendingRelease.send('); at >= 0; at = text.indexOf('pendingRelease.send(', at + 1)) {
    let depth = 0, i = at + 'pendingRelease.send'.length;
    for (; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')' && --depth === 0) break; }
    calls.push(text.slice(at, i + 1));
  }
  return calls;
};

test('接線：每個建立 pending 的地方都走 pendingRelease.send（送出前登記）；沒有直接 set、沒有 install、沒有早到快取', () => {
  assert.equal([...source.matchAll(/pendingRelocations\.set\(/g)].length, 0, '直接 set 會在送出之後才登記');
  assert.equal([...source.matchAll(/pendingRelease\.install\(/g)].length, 0, '送出後才 install 的舊寫法要拿掉');
  const calls = sendCalls(source);
  assert.ok(calls.length >= 8, `8 個建立點都要 send（實際 ${calls.length}）`);
  for (const call of calls) {
    assert.ok(!/commandId: command\??\.commandId/.test(call), `pending 的 commandId 要在送出前就定好：${call.slice(0, 120)}`);
    assert.ok(/queueOwnershipCommand|queueArrivedFarmActivation|dispatchWithIntent/.test(call), `送出在 send 裡面：${call.slice(0, 120)}`);
  }
  assert.ok(!/early|EARLY_RESULT_LIMIT|remember\(|takeEarly/.test(releaseSource), '全域早到結果快取與 guard 交錯要拿掉');
});

test('接線：受理守門是 request token；在守門下建立的 pending 都帶建立者自己的 token', () => {
  for (const [start, end] of [
    ['async function queuePlayerWorldMapTeleport(', '\n// G8L-211 W-RELOC:'],
    ['async function queueServerAgentRelocation(', '\n// ---------------------------------------------------------------------------'],
  ]) {
    const body = between(start, end);
    assert.ok(/relocationRequests\.set\(charId, request\)/.test(body), `${start} 用自己的 token 加守門`);
    assert.equal([...body.matchAll(/relocationRequests\.add\(/g)].length, 0);
    for (const call of sendCalls(body)) assert.match(call, /,\s*request\)$/, `${start}：send 帶建立者 token：${call.slice(0, 100)}`);
  }
});

// ---------- 真實呼叫路徑：queuePlayerWorldMapTeleport（彩虹橋／世界地圖）----------
const { teleportStepCommandId } = await imp('persistent-agent/teleport-request-dedupe.mjs');
const worldMapSource = between('async function queuePlayerWorldMapTeleport(', '\n// G8L-211 W-RELOC: a town / World Tree teleport pending');
const selectionRefusalSource = between('function worldMapSelectionRefusal(', '\n// W2 fix17 (review15 B1, layer 1)');
function worldMapFixture({ status = 'ACCEPTED', mode = 'PERSISTENT_IDLE' } = {}) {
  const pendingRelocations = new Map(), relocationRequests = new Guard();
  const state = { marker: null, sent: [], atSend: [], status };
  const row = { kind: 'farm', farmSelectionAvailable: true, townTeleportAvailable: true, landing: { x: 1, y: 2 }, name: 'f' };
  const pendingRelease = createPendingRelease({ pendingRelocations, relocationRequests,
    readPersistedRelocation: async () => state.marker, clearPersistedRelocation: async () => { state.marker = null; } });
  const context = {
    HttpError, String, Number, Date, teleportStepCommandId, randomUUID, pendingRelocations, relocationRequests, pendingRelease,
    farmOperations: { owns: () => true, replaceCurrent() {}, activation: () => null },
    releaseSettledTownPending: async () => {},
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row]]), townRows: new Map([['prontera', { ...row, kind: 'town' }]]) },
    nativeSupplyPolicyCommandEnabled: false,
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'prt_fild08', buttonState: 'AVAILABLE', cost: 100, cooldownSeconds: 60 }], towns: [] }),
    worldMapSelectionRefusal: vm.runInNewContext(`${selectionRefusalSource}\nworldMapSelectionRefusal`, { HttpError }),
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'p' }, mapRoutingIndex: { maps: {} },
    farmSelectionActivation: async () => ({ commandId: randomUUID(), rules: { targetMap: 'prt_fild08' } }),
    writePersistedRelocation: async (_account, targetMap, kind, extra = {}) => { state.marker = { characterId: CHAR, targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { state.marker = null; },
    queueOwnershipCommand: async (_account, charId, body) => {
      state.atSend.push(pendingRelocations.get(charId) ?? null);
      const command = { commandId: String(body.commandId ?? randomUUID()).toLowerCase(), charId, action: body.action, status: state.status,
        ...(state.status === 'REJECTED' ? { reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN' } : {}) };
      state.sent.push(command); return command;
    },
  };
  const teleport = vm.runInNewContext(`${worldMapSource}\nqueuePlayerWorldMapTeleport`, context);
  return { pendingRelocations, relocationRequests, state,
    press: (requestId) => teleport({ accountId: 1, characterId: CHAR }, { liveStatus: { fresh: true, map: 'prontera' }, agentMode: mode, revision: 5 },
      'prt_fild08', 'farm', { requestId }) };
}

test('世界地圖 install 時不留阻塞：建立者自己的守門還在、受理回應已是 REJECTED → pending 與自己的 durable 都清，下一按照常送出', async () => {
  const h = worldMapFixture({ status: 'REJECTED' });
  await h.press(ID(41));
  assert.equal(h.state.sent.length, 1);
  assert.equal(h.pendingRelocations.size, 0, '被拒的傳送不留 pending');
  assert.equal(h.state.marker, null, '自己那筆 durable 意圖也清掉（不能被自己的受理守門擋住）');
  h.state.status = 'ACCEPTED';
  await h.press(ID(42));
  assert.equal(h.state.sent.length, 2, '下一按照常送出，不回 farm_relocation_in_progress');
  assert.notEqual(h.state.marker, null);
});

test('世界地圖送出前登記：pending 在送出當下已存在，id 與送出的相同（傳送＝請求 id 小寫；掛機中先停＝switch-stop id）', async () => {
  const idle = worldMapFixture({ mode: 'PERSISTENT_IDLE' });
  const lower = 'abcdef00-0000-4000-8000-0000000000ab';
  await idle.press(lower.toUpperCase());
  assert.equal(idle.state.sent[0].action, 'world_map_teleport');
  assert.equal(idle.state.sent[0].commandId, lower);
  assert.equal(idle.state.atSend[0]?.commandId, lower, '送出當下的 pending 帶同一個（小寫）commandId');
  const farming = worldMapFixture({ mode: 'AUTO_FARM' });
  await farming.press(ID(44));
  const stopId = teleportStepCommandId(ID(44), 'switch-stop');
  assert.equal(farming.state.sent[0].action, 'stop_farm');
  assert.equal(farming.state.sent[0].commandId, stopId, '先停用 switch-stop 的 id，不與傳送共用');
  assert.equal(farming.state.atSend[0]?.commandId, stopId);
  assert.equal(farming.pendingRelocations.get(CHAR)?.stage, 'WAIT_WORLD_MAP_IDLE');
  const plain = worldMapFixture();
  await plain.press(null);
  assert.ok(plain.state.sent[0].commandId, '沒有請求 id：照舊用隨機 id');
  assert.equal(plain.state.atSend[0]?.commandId, plain.state.sent[0].commandId);
});
