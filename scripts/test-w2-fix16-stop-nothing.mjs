// W2 fix16 (DECISIONS 2026-10-19「停止掛機 nothing_to_stop 改成先判斷再寫入」): 停止掛機先讀記憶體判斷，沒有進行中的掛機、
// 也沒有已受理尚未生效的開始，才明標 refused（目前沒有進行中的掛機。）且什麼都不寫（取消標記檔、SQL、取消柵欄）；只要有任一，
// 照原流程寫取消標記。判斷只讀記憶體，0 SQL。production 原始碼從 dashboard.mjs 切出，用 vm 跑，協作者以替身代之；不連 DB、不連 Native。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import * as mark from '../ops/ro-stack/command-admission-mark.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';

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

// What the browser would see: the production catch block and json(), exactly as dashboard.mjs runs them (same seam as fix15).
function edge() {
  const publicErrorMessage = runInNewContext(section('function publicErrorMessage(', '\nfunction ') + '\npublicErrorMessage', { Error });
  const refusalCodes = runInNewContext(section('const PLAYER_REFUSAL_CODES = ', '// The code is the message') + '\nPLAYER_REFUSAL_CODES');
  const playerRefusalCode = runInNewContext(section('function playerRefusalCode(', '// END PLAYER_REFUSAL_CODES') + '\nplayerRefusalCode', { String, PLAYER_REFUSAL_CODES: refusalCodes });
  const context = {
    HttpError, httpErrorStatus, codedErrorBody, publicErrorMessage, playerRefusalCode,
    console: { error(...a) { if (process.env.DBG) console.log(...a); } }, Buffer, performance, addWebLatencyDuration() {}, securityHeaders: {}, JSON,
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
    async send(operation) {
      const out = response();
      try {
        const reply = await createItemActionAdmission({ HttpError })(account, { commandId: id() }, operation, '/api/automation', {});
        out.admissionVerdict = mark.admissionVerdict(reply);
        json(out, reply.status, reply.data, reply.headers);
      } catch (error) { await failed(out, error); }
      return out;
    },
  };
}

// The production stop path (queueCanaryAutomation) over the REAL farm-operation lifecycle and a REAL marker file; everything it
// would reach out to (SQL, Native waits, ownership) is a spy, so "0 SQL" and "marker not written" are measured, not assumed.
function rig({ farmingAfter = false, recoveryReady = true, recovery = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fix16-'));
  const markerPath = join(dir, 'relocation-pending.json');
  const spy = { sql: 0, queued: [], waits: 0, reads: 0 };
  const farmOperations = createFarmOperationLifecycle();
  const state = { pendingRelocations: new Map(), relocationRequests: new Set(), deferredFarmResume: new Map() };
  const idle = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', actions: { startFarm: true, stopFarm: false },
    actionBlockers: { stopFarm: 'nothing_to_stop' }, revision: 3, liveStatus: { fresh: true, map: 'prt_fild08' }, farmTarget: { targetMap: 'prt_fild08' } };
  const farming = { ...idle, agentMode: 'PERSISTENT_FARM', actions: { startFarm: false, stopFarm: true }, actionBlockers: {} };
  const context = {
    HttpError, W1_ACTION: { START_FARM: 'start_farm', STOP_FARM: 'stop_farm' }, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    farmOperations, ...state, String, Number, Date,
    // fix17: the explicit "relocation memory is authoritative" flag; the stop decision reads it
    relocationRecovery: recovery ?? { ready: () => recoveryReady },
    sql: async () => { spy.sql++; return ''; },
    readPersistedRelocation: async () => null,
    persistedRelocationPath: () => markerPath,
    writeJsonAtomic: async (path, value) => { writeFileSync(path, JSON.stringify(value)); },
    waitForResetCommand: async () => { spy.waits++; return { status: 'CONFIRMED' }; },
    readCharacterControllerStatus: async () => { spy.reads++; return farmingAfter ? farming : idle; },
    getOwnershipStatus: async () => ({}),
    farmMapEligibility: () => ({ map: {}, farmable: true, farmSelectionAvailable: true }),
    teleportRequestId: (value) => value, buildW1CommandPayload: () => ({}),
    queuePlayerWorldMapTeleport: async () => { throw new Error('unexpected relocation'); },
    queueOwnershipCommand: async (_account, charId, command) => {
      spy.queued.push(command.action);
      // production queueOwnershipCommand records the activation right before its INSERT (dashboard.mjs, action === 'start_farm')
      if (command.action === 'start_farm') farmOperations.recordActivation(charId, command.commandId);
      return { commandId: command.commandId ?? id(), status: 'QUEUED' };
    },
    clearPersistedRelocation: async () => {},
  };
  const run = runInNewContext(section('async function queueCanaryAutomation(', '\nfunction parseNoviceCommandRow(') + '\nqueueCanaryAutomation', context);
  const stop = () => edge().send(async () => ({ status: 202, data: await run(account, idle, { action: 'stop', commandId: id() }) }));
  return { dir, markerPath, spy, farmOperations, ...state, idle, farming, run, stop,
    markerWritten: () => existsSync(markerPath), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('fix16 (1): 沒有掛機時按停止 → 明標 refused、白話原因 code、取消標記檔不存在、0 SQL、不留取消柵欄', async () => {
  const h = rig();
  try {
    const out = await h.stop();
    assert.equal(out.status, 409, JSON.stringify(out.payload));
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    assert.equal(out.payload.code, 'nothing_to_stop', JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), false, '取消標記檔不得被寫');
    assert.equal(h.spy.sql, 0, '0 SQL');
    assert.deepEqual(h.spy.queued, [], '不得排任何指令');
    assert.equal(await h.farmOperations.run(CHAR, async () => 'ran'), 'ran', '被拒的停止不得留下 stopped 柵欄（之後非明示的操作照常執行）');
  } finally { h.done(); }
});

test('fix16 (2a): start 已受理、尚未生效時按停止 → 照常取消（寫取消標記），不得回 nothing_to_stop', async () => {
  const h = rig({ farmingAfter: true });
  try {
    const started = await h.run(account, h.idle, { action: 'start', commandId: id() }).then(() => null, (error) => error);
    // the start was queued; the Native result has not come back, so the controller still reads idle
    assert.equal(started, null);
    assert.ok(h.spy.queued.includes('start_farm'));
    const out = await h.stop();
    assert.notEqual(out.payload?.code, 'nothing_to_stop', JSON.stringify(out.payload));
    assert.equal(out.payload?.admission, undefined, JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), true, '有已受理的開始 → 照原流程寫取消標記');
    assert.ok(h.spy.queued.includes('stop_farm'), 'stop_farm 照常排入');
    assert.equal(h.farmOperations.pendingStart(CHAR), false, '停止等到開始指令結案後，不再把它算成進行中');
  } finally { h.done(); }
});

test('fix16 (2b): start 還在受理途中（尚未 INSERT）時按停止 → 照常取消，不得回 nothing_to_stop', async () => {
  const h = rig({ farmingAfter: true });
  try {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const inflight = h.farmOperations.run(CHAR, () => gate, { explicit: true });
    const out = await h.stop();
    release();
    await inflight.catch(() => {});
    assert.notEqual(out.payload?.code, 'nothing_to_stop', JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), true);
  } finally { h.done(); }
});

for (const [label, arm] of [
  ['換地圖進行中（pendingRelocations）', (h) => h.pendingRelocations.set(CHAR, { stage: 'WAIT_FARM' })],
  ['換地圖受理中（relocationRequests）', (h) => h.relocationRequests.add(CHAR)],
  ['暫緩恢復掛機（deferredFarmResume）', (h) => h.deferredFarmResume.set(CHAR, { targetMap: 'x' })],
]) {
  test(`fix16 (2c): ${label}時按停止 → 照常取消，不得回 nothing_to_stop`, async () => {
    const h = rig();
    try {
      arm(h);
      const out = await h.stop();
      assert.notEqual(out.payload?.code, 'nothing_to_stop', JSON.stringify(out.payload));
      assert.equal(h.markerWritten(), true);
    } finally { h.done(); }
  });
}

test('fix16 (3): 開始已有終態（CONFIRMED／REJECTED）後按停止 → 又回到 refused、0 寫入', async () => {
  const h = rig();
  try {
    const startId = id();
    h.farmOperations.recordActivation(CHAR, startId);
    h.farmOperations.settleActivation(CHAR, 'a-different-command');
    assert.equal(h.farmOperations.pendingStart(CHAR), true, '別的指令的終態不得清掉這個開始');
    h.farmOperations.settleActivation(CHAR, startId);
    assert.equal(h.farmOperations.pendingStart(CHAR), false);
    const out = await h.stop();
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), false);
    assert.equal(h.spy.sql, 0);
  } finally { h.done(); }
});

test('fix16 (3b): 已受理的開始超過期限仍沒有終態推送 → 不再算進行中（記憶體有上限，期限到只停止保護）', () => {
  let now = 1_000;
  const lifecycle = createFarmOperationLifecycle({ clock: () => now, pendingStartTtlMs: 150_000 });
  lifecycle.recordActivation(CHAR, id());
  now += 149_999; assert.equal(lifecycle.pendingStart(CHAR), true);
  now += 2; assert.equal(lifecycle.pendingStart(CHAR), false);
});

test('fix16 (4): 指令結果推送的終態（settle）會通知 onSettled；未登記的指令不通知', async () => {
  const settled = [];
  const row = (status, commandId) => [commandId, CHAR, 'start_farm', 3, status, status === 'REJECTED' ? 'farm_route_unavailable' : '', '', '', ''].join('\t');
  const rows = new Map();
  const broker = { settings: { commandSource: 'web' }, byCharacter: new Map([[CHAR, new Set([{ delta: true, closed: false, accountId: 3 }])]]),
    publish() {}, clearWake() {}, expectWake() {} };
  const push = createCommandResultPush({ sql: async () => [...rows.values()].join('\n'), broker, log() {}, onSettled: (view) => settled.push(view) });
  const rejected = id(), pending = id(), stranger = id();
  push.register(CHAR, rejected, 'start_farm'); push.register(CHAR, pending, 'start_farm');
  rows.set(rejected, row('REJECTED', rejected)); rows.set(pending, row('ACCEPTED', pending)); rows.set(stranger, row('CONFIRMED', stranger));
  await push.wake({ characterId: CHAR });
  assert.deepEqual(settled.map((v) => [v.commandId, v.action]), [[rejected, 'start_farm']]);
});

test('fix16 (5): 接線 — dashboard 把 start_farm 的終態接到 settleActivation，停止判斷在 cancel 之前', () => {
  assert.match(source, /onSettled:\s*\(row\)\s*=>\s*\{?\s*if \(row\.action === 'start_farm'\) farmOperations\.settleActivation\(row\.charId, row\.commandId\)/);
  const stop = section('async function queueCanaryAutomation(', 'return farmOperations.cancel(charId');
  assert.match(stop, /nothing_to_stop/, '先判斷再寫入');
  assert.match(stop, /pendingStart\(charId\)/);
  assert.match(stop, /farmOperations\.busy\(charId\)/);
});


// ---- fix17 (DECISIONS 2026-10-19「fix16 重啟空窗」): 重啟後、recovery 完成前記憶體不是權威，不能判「沒有進行中的掛機」 ----------------------
test('fix17 (ready 前): recovery 還沒完成時按停止 → 不得回 nothing_to_stop／refused，照原流程寫取消標記（結果未定）', async () => {
  const h = rig({ recoveryReady: false });
  try {
    const out = await h.stop();
    assert.equal(out.payload?.admission, undefined, JSON.stringify(out.payload));
    assert.notEqual(out.admissionVerdict, 'refused');
    assert.equal(h.markerWritten(), true, 'ready 之前一律走原流程（寫取消標記）');
  } finally { h.done(); }
});

test('fix17 (ready 後): 旗標打開後同樣的情況回到 refused、0 寫入、0 SQL', async () => {
  const h = rig({ recoveryReady: true });
  try {
    const out = await h.stop();
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    assert.equal(out.payload.code, 'nothing_to_stop');
    assert.equal(h.markerWritten(), false);
    assert.equal(h.spy.sql, 0);
  } finally { h.done(); }
});

// ---- fix18 (DECISIONS 2026-10-19「重啟後記憶體可信的訊號要逐角色」): ready 是逐角色的，訊號是「本次程序啟動後 Native 對該角色推的 full」 ----------
// The real production pieces, cut from dashboard.mjs and run in vm: the per-character gate, the relay onEvent handler that opens it,
// and the listen callback (server starts accepting requests). Nothing reads a file, polls or reconciles at startup.
const GATE_PATTERN = /^(?:let|const) relocationMemoryReady[\s\S]*?(?=\nconst farmOperations = createFarmOperationLifecycle\(\);)/m;
function boot() {
  const gateSource = source.match(GATE_PATTERN);
  assert.ok(gateSource, 'production source seam: relocation recovery gate');
  const relocationRecovery = runInNewContext(gateSource[0] + '\nrelocationRecovery', { Set, Number });
  let listener = null;
  const seen = [];
  runInNewContext(section('stateSseBroker.relay?.onEvent((event) => {', '\n// PA_RESULT_V2'), {
    stateSseBroker: { relay: { onEvent(fn) { listener = fn; } } }, relocationRecovery,
    pushReadModel: { accept: (event) => seen.push(event) }, connectionChatCache: { accept() {} }, connectionObservationCache: { accept() {} },
    combatSseBroker: { publish() {} },
  });
  assert.equal(typeof listener, 'function', 'the relay onEvent handler is wired');
  const listenBody = section('dashboardServer.listen(port, host, () => {', '\n});').replace('dashboardServer.listen(port, host, () => {', '');
  const serverStarted = runInNewContext('(() => {' + listenBody + '\n})', { console: { log() {} }, relocationRecovery, port: 0, host: 'x' });
  return { relocationRecovery, push: (event) => listener(event), serverStarted, seen };
}
const full = (cid) => ({ type: 'full', cid, epoch: 'e1', seq: 1, f: { mode: 'PERSISTENT_IDLE' } });

test('fix18 (1): 重啟後尚未收到該角色的 Native 推送（伺服器已開始接受請求）時按停止 → 不得回 refused，照原流程寫取消標記', async () => {
  const b = boot();
  b.serverStarted();
  assert.equal(b.relocationRecovery.ready(CHAR), false, 'listen 不代表記憶體可信');
  const h = rig({ recovery: b.relocationRecovery });
  try {
    const out = await h.stop();
    assert.equal(out.payload?.admission, undefined, JSON.stringify(out.payload));
    assert.notEqual(out.payload?.code, 'nothing_to_stop');
    assert.equal(h.markerWritten(), true, '推送之前一律走原流程（寫取消標記、結果未定）');
  } finally { h.done(); }
});

test('fix18 (2): 收到該角色的 Native full 之後、沒在掛機 → 停止回 refused（nothing_to_stop）、0 寫入、0 SQL', async () => {
  const b = boot();
  b.serverStarted();
  b.push(full(CHAR));
  assert.equal(b.relocationRecovery.ready(CHAR), true);
  const h = rig({ recovery: b.relocationRecovery });
  try {
    const out = await h.stop();
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    assert.equal(out.payload.code, 'nothing_to_stop');
    assert.equal(h.markerWritten(), false);
    assert.equal(h.spy.sql, 0);
  } finally { h.done(); }
});

test('fix18 (3): 別的角色收到推送不影響本角色 — 本角色仍不得回 refused', async () => {
  const b = boot();
  b.serverStarted();
  b.push(full(CHAR + 1));
  assert.equal(b.relocationRecovery.ready(CHAR + 1), true);
  assert.equal(b.relocationRecovery.ready(CHAR), false, '逐角色：別人的推送不開本角色');
  const h = rig({ recovery: b.relocationRecovery });
  try {
    const out = await h.stop();
    assert.equal(out.payload?.admission, undefined, JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), true);
  } finally { h.done(); }
});

test('fix18 (4): 只有 Native 的 full 會打開 — delta／gone／released／position／service／reset／reject／resync 等都不算', () => {
  const b = boot();
  const others = ['delta', 'gone', 'released', 'position', 'service', 'reset', 'reject', 'resync', 'social', 'gameplay', 'command', 'mail', 'diary', 'voice', 'combat'];
  for (const type of others) b.push({ type, cid: CHAR, epoch: 'e1', seq: 2, f: { mode: 'PERSISTENT_IDLE' } });
  assert.equal(b.relocationRecovery.ready(CHAR), false);
  assert.equal(b.seen.length, others.length, 'the handler still forwards every event as before');
  b.push(full(CHAR));
  assert.equal(b.relocationRecovery.ready(CHAR), true);
});

test('fix18 (5): 旗標是記憶體裡有上限的集合；超過上限丟最舊（回到原流程，安全方向），不是無限成長', () => {
  const b = boot();
  const limit = 4096;
  for (let id = 1; id <= limit + 10; id++) b.relocationRecovery.markReady(id);
  assert.equal(b.relocationRecovery.ready(1), false, '最舊的被丟');
  assert.equal(b.relocationRecovery.ready(limit + 10), true);
  b.relocationRecovery.markReady('abc'); b.relocationRecovery.markReady(undefined);
  assert.equal(b.relocationRecovery.ready('abc'), false);
  assert.equal(b.relocationRecovery.ready(undefined), false);
});

test('fix18 (接線): 停止判斷帶角色問旗標；markReady 只在 relay 的 full 處理一處呼叫；listen 回呼不開旗標；旗標本體沒有讀檔／計時／SQL', () => {
  const stop = section('async function queueCanaryAutomation(', 'return farmOperations.cancel(charId');
  assert.match(stop, /relocationRecovery\.ready\(charId\)/);
  assert.ok(stop.indexOf('relocationRecovery.ready(charId)') < stop.indexOf("throw new HttpError(409, 'nothing_to_stop'"));
  assert.equal(source.split('relocationRecovery.markReady(').length - 1, 1, 'markReady 只有一個呼叫點');
  const handler = section('stateSseBroker.relay?.onEvent((event) => {', '\n// PA_RESULT_V2');
  assert.match(handler, /event\.type === 'full'[^\n]*relocationRecovery\.markReady\(event\.cid\)/);
  const listen = section('dashboardServer.listen(port, host, () => {', '\n});');
  assert.doesNotMatch(listen, /relocationRecovery|markReady/);
  const gate = source.match(GATE_PATTERN)[0];
  assert.doesNotMatch(gate.replace(/\/\/[^\n]*/g, ''), /readFile|setInterval|setTimeout|sql\(|await /);
});
