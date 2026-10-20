// W2 fix19 (DECISIONS 2026-10-19「review18 後改變 nothing_to_stop 的做法」，取代 fix16 的「先判斷再寫入」與 fix18 的「逐角色 ready」):
// 停止掛機本來就是冪等的（確保沒有在掛機），所以一律走原流程：取消圍欄 → 取消標記 → cancel 內重讀控制器。
// 重讀後確認真的沒有掛機、也沒有在途的開始，才回 settled:'noop'（新欄位，已處理、無變化）＋白話原因；不是 admission:'refused'（它已經寫過東西）。
// 重讀不確定、或 cancel 過程任何錯誤，就不帶這個欄位（結果未定）。蝴蝶翅膀前的停止維持原行為（PENDING_FARM_CANCELLED、改寫意圖檔）。
// production 原始碼從 dashboard.mjs 切出，用 vm 跑，協作者以替身代之；不連 DB、不連 Native。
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
const PLAIN = '目前沒有進行中的掛機。';

// What the browser would see: the production catch block and json(), exactly as dashboard.mjs runs them (same seam as fix15).
function edge() {
  const publicErrorMessage = runInNewContext(section('function publicErrorMessage(', '\nfunction ') + '\npublicErrorMessage', { Error });
  const refusalCodes = runInNewContext(section('const PLAYER_REFUSAL_CODES = ', '// The code is the message') + '\nPLAYER_REFUSAL_CODES');
  const playerRefusalCode = runInNewContext(section('function playerRefusalCode(', '// END PLAYER_REFUSAL_CODES') + '\nplayerRefusalCode', { String, PLAYER_REFUSAL_CODES: refusalCodes });
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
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
    async send(operation, options = {}, commandId = id(), admit = createItemActionAdmission({ HttpError })) {
      const out = response();
      try {
        const reply = await admit(account, { commandId }, operation, '/api/automation', options);
        out.admissionVerdict = mark.admissionVerdict(reply);
        json(out, reply.status, reply.data, reply.headers);
      } catch (error) { await failed(out, error); }
      return out;
    },
  };
}

// The production stop path (queueCanaryAutomation) over the REAL farm-operation lifecycle and a REAL marker file; everything it
// would reach out to (SQL, Native waits, ownership) is a spy, so the writes and reads are measured, not assumed.
//  `routeRead`  = the controller the /api/automation route read BEFORE queueCanaryAutomation (it can be stale);
//  `reread`     = what the controller reads as inside cancel (fresh), after the stop waited for any start;
//  `waitStatus` = the terminal status of the start this stop waited for.
const IDLE = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', farmRunning: false, actions: { startFarm: true, stopFarm: false },
  actionBlockers: { stopFarm: 'nothing_to_stop' }, revision: 3, liveStatus: { fresh: true, map: 'prt_fild08' }, farmTarget: { targetMap: 'prt_fild08' } };
const FARMING = { ...IDLE, agentMode: 'AUTO_FARM', farmRunning: true, actions: { startFarm: false, stopFarm: true }, actionBlockers: {} };
function rig({ routeRead = null, reread = null, persisted = null, waitStatus = 'CONFIRMED', waitThrows = null, rereadThrows = null, onWait = null, clock = undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fix19-'));
  const markerPath = join(dir, 'relocation-pending.json');
  const spy = { sql: 0, queued: [], waits: 0, reads: 0 };
  const farmOperations = createFarmOperationLifecycle(clock ? { clock } : {});
  const state = { pendingRelocations: new Map(), relocationRequests: new Set(), deferredFarmResume: new Map(), manualRainbowAdmissions: new Map() };
  const idle = IDLE, farming = FARMING;
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, W1_ACTION: { START_FARM: 'start_farm', STOP_FARM: 'stop_farm' }, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    farmOperations, ...state, String, Number, Date,
    // 改前的程式還讀這個旗標；改後的程式不碰它（接線測試保證）。留著只為了讓改前版本跑出行為上的 FAIL，而不是 ReferenceError。
    relocationRecovery: { ready: () => true },
    sql: async () => { spy.sql++; return ''; },
    readPersistedRelocation: async () => persisted,
    persistedRelocationPath: () => markerPath,
    writeJsonAtomic: async (path, value) => { writeFileSync(path, JSON.stringify(value)); },
    waitForResetCommand: async (_account, charId, commandId) => { spy.waits++; if (waitThrows) throw waitThrows(); onWait?.(charId, commandId); return { status: waitStatus }; },
    readCharacterControllerStatus: async () => { spy.reads++; if (rereadThrows) throw rereadThrows(); return reread ?? idle; },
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
  const first = routeRead ?? idle;
  const stop = (options = {}, commandId = id(), admit) => edge().send(async () => ({ status: 202, data: await run(account, first, { action: 'stop', commandId }) }), options, commandId, admit);
  const marker = () => (existsSync(markerPath) ? JSON.parse(readFileSync(markerPath, 'utf8')) : null);
  return { dir, markerPath, spy, farmOperations, ...state, idle, farming, run, stop, marker,
    markerWritten: () => existsSync(markerPath), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const notNoop = (out) => assert.equal(out.payload?.settled, undefined, JSON.stringify(out.payload));

test('fix19 (1): 沒有掛機時按停止 → 走原流程（寫取消標記、cancel 內重讀），回 settled:noop＋白話原因；不是 admission:refused、沒有排任何指令', async () => {
  const h = rig();
  try {
    const out = await h.stop();
    assert.equal(out.status, 202, JSON.stringify(out.payload));
    assert.equal(out.payload.settled, 'noop', JSON.stringify(out.payload));
    assert.equal(out.payload.reason, 'nothing_to_stop');
    assert.equal(out.payload.message, PLAIN);
    assert.equal(out.payload.admission, undefined, '已經寫過東西 → 不是 refused');
    assert.notEqual(out.admissionVerdict, 'refused');
    assert.equal(out.payload.command, undefined, '沒有指令 → 不會有終態推送，所以收尾要靠這個欄位');
    assert.equal(h.markerWritten(), true, '原流程：取消標記照寫');
    assert.equal(h.spy.reads, 1, 'cancel 內重讀控制器一次（判斷用的是重讀後的，不是路由先讀的）');
    assert.deepEqual(h.spy.queued, [], '不得排任何指令');
    assert.equal(h.spy.sql, 0);
  } finally { h.done(); }
});

test('fix19 (1b): 重啟後第一次按停止（沒有任何 Native 推送、沒有 ready 旗標）也一樣：原流程＋noop，不依賴任何記憶體旗標', async () => {
  const h = rig();
  try {
    const out = await h.stop();
    assert.equal(out.payload.settled, 'noop', JSON.stringify(out.payload));
    assert.equal(h.markerWritten(), true);
  } finally { h.done(); }
});

// ---- M1 (review18 PROBE-S1): 開始剛生效時按停止，停止照送 -------------------------------------------------------------------
test('fix19 M1 (PROBE-S1): 路由先讀到的控制器是待機（舊的），讀的期間開始已生效（結案推送到了）→ 停止照送 stop_farm，不得回 noop', async () => {
  const g = rig({ reread: FARMING });
  try {
    const cmd = id();
    await g.run(account, g.idle, { action: 'start', commandId: cmd });
    // the route had read the controller (idle) before this: Native confirmed the start and the pushed result settled it
    g.farmOperations.settleActivation(CHAR, cmd);
    const out = await g.stop();
    notNoop(out);
    assert.deepEqual(g.spy.queued, ['start_farm', 'stop_farm'], '停止照送');
    assert.equal(g.spy.reads >= 1, true, '用 cancel 內重讀的控制器決定');
  } finally { g.done(); }
});

test('fix19 M1b: 開始已受理、結果尚未回來，重讀時已在掛機 → 停止照送，不得回 noop', async () => {
  const g = rig({ reread: FARMING });
  try {
    await g.run(account, g.idle, { action: 'start', commandId: id() });
    assert.equal(g.farmOperations.pendingStart(CHAR), true);
    const out = await g.stop();
    notNoop(out);
    assert.ok(g.spy.queued.includes('stop_farm'));
    assert.equal(g.farmOperations.pendingStart(CHAR), false, '停止等到開始結案後，不再把它算成進行中');
  } finally { g.done(); }
});

test('fix19 M1c: 開始還在受理途中（尚未 INSERT）時按停止 → 照常取消，等開始收尾後才讀，不得回 noop', async () => {
  const g = rig({ reread: FARMING });
  try {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const inflight = g.farmOperations.run(CHAR, () => gate, { explicit: true });
    const pending = g.stop();
    release();
    await inflight.catch(() => {});
    const out = await pending;
    notNoop(out);
    assert.equal(g.markerWritten(), true);
    assert.ok(g.spy.queued.includes('stop_farm'));
  } finally { g.done(); }
});

test('fix19 開始被拒（REJECTED／NOT_FOUND）後按停止、重讀確實待機 → noop（沒有任何東西在跑）', async () => {
  for (const waitStatus of ['REJECTED', 'FAILED', 'NOT_FOUND']) {
    const h = rig({ waitStatus });
    try {
      await h.run(account, h.idle, { action: 'start', commandId: id() });
      const out = await h.stop();
      assert.equal(out.payload.settled, 'noop', `${waitStatus}: ${JSON.stringify(out.payload)}`);
    } finally { h.done(); }
  }
});

// ---- M-R1 (review19 PROBE-R1, fix20): 曾經開始過、早就結案的舊 activation 不是矛盾 --------------------------------------------------------
test('fix20 M-R1 (PROBE-R1): 開始 CONFIRMED → 終態推送 settle → 現在待機 → 按停止 → noop（舊的、停止之前就結案的開始不算矛盾；也不必再讀一次舊指令列）', async () => {
  const h = rig({ waitStatus: 'CONFIRMED' });
  try {
    const cmd = id();
    await h.run(account, h.idle, { action: 'start', commandId: cmd });
    h.farmOperations.settleActivation(CHAR, cmd); // Native confirmed it, the pushed result settled it; the farm has since ended
    const out = await h.stop();
    assert.equal(out.status, 202, JSON.stringify(out.payload));
    assert.equal(out.payload.settled, 'noop', JSON.stringify(out.payload));
    assert.equal(out.payload.message, PLAIN);
    assert.equal(h.spy.waits, 0, '停止之前就結案的開始不必再等、再讀舊指令列');
    assert.deepEqual(h.spy.queued, ['start_farm'], '不得排 stop_farm');
    assert.equal(h.spy.reads, 1, '判斷用的仍是 cancel 內的重讀');
    // PROBE-R1b: pressing stop again stays a noop and still costs no extra command-row read
    const again = await h.stop();
    assert.equal(again.payload.settled, 'noop', JSON.stringify(again.payload));
    assert.equal(h.spy.waits, 0);
  } finally { h.done(); }
});

test('fix20 M-R1b: 停止進來時開始尚未結案，等的期間才 CONFIRMED（結案推送在等待中到了）→ 重讀仍待機是矛盾，不得 noop', async () => {
  const h = rig({ waitStatus: 'CONFIRMED', onWait: (charId, commandId) => h.farmOperations.settleActivation(charId, commandId) });
  try {
    await h.run(account, h.idle, { action: 'start', commandId: id() });
    assert.equal(h.farmOperations.pendingStart(CHAR), true, '前提：停止進來時開始尚未結案');
    const out = await h.stop();
    notNoop(out);
    assert.equal(h.spy.waits, 1, '尚未結案的開始照常等');
    assert.equal(out.payload.admission, undefined);
  } finally { h.done(); }
});

test('fix20 M-R1c: 舊的開始早已結案，但停止進來之後又冒出新的開始（activation 換了）→ 新的當作尚未結案：等它，CONFIRMED＋待機不得 noop', async () => {
  const h = rig({ waitStatus: 'CONFIRMED' });
  try {
    const older = id();
    await h.run(account, h.idle, { action: 'start', commandId: older });
    h.farmOperations.settleActivation(CHAR, older);
    const pending = h.run(account, h.idle, { action: 'stop', commandId: id() }).then((data) => ({ payload: data }), (error) => ({ error }));
    h.farmOperations.recordActivation(CHAR, id()); // a different start shows up after the stop came in, before its cancel body runs
    const out = await pending;
    assert.equal(out.payload?.settled, undefined, JSON.stringify(out.payload ?? out.error?.message));
    assert.equal(h.spy.waits, 1, '換掉的 activation 不是「停止之前就結案的那個」，要等');
  } finally { h.done(); }
});

test('fix20 M-R1d: 舊的開始 A 已結案、新的開始 B 尚未結案 → 停止等 B，CONFIRMED＋待機不得 noop', async () => {
  const h = rig({ waitStatus: 'CONFIRMED' });
  try {
    const a = id();
    await h.run(account, h.idle, { action: 'start', commandId: a });
    h.farmOperations.settleActivation(CHAR, a);
    await h.run(account, h.idle, { action: 'start', commandId: id() });
    const out = await h.stop();
    notNoop(out);
    assert.equal(h.spy.waits, 1);
  } finally { h.done(); }
});

test('fix20 M-R1f: 開始一直沒有終態推送、超過 pendingStart 期限 → 仍算「停止進來時尚未結案」：等它，CONFIRMED＋待機不得 noop（期限只管別處的保護，不當成已結案）', async () => {
  let now = 1_000;
  const h = rig({ waitStatus: 'CONFIRMED', clock: () => now });
  try {
    await h.run(account, h.idle, { action: 'start', commandId: id() });
    now += 400_000;
    assert.equal(h.farmOperations.pendingStart(CHAR), false, '前提：已過 pendingStart 期限');
    const out = await h.stop();
    notNoop(out);
    assert.equal(h.spy.waits, 1);
  } finally { h.done(); }
});

test('fix20 M-R1e: 變異守門——停止之前結案的舊開始，重讀為掛機仍然送 stop_farm（M1 不退步）', async () => {
  const h = rig({ reread: FARMING });
  try {
    const cmd = id();
    await h.run(account, h.idle, { action: 'start', commandId: cmd });
    h.farmOperations.settleActivation(CHAR, cmd);
    const out = await h.stop();
    notNoop(out);
    assert.deepEqual(h.spy.queued, ['start_farm', 'stop_farm']);
  } finally { h.done(); }
});

// ---- review19 m1: 手動選圖／傳送的按壓還在圍欄前讀取時，停止不得回 noop ---------------------------------------------------------------
test('fix20 m1: 手動選圖／傳送的按壓正在受理（manualRainbowAdmissions，還沒到圍欄）→ 停止照原流程但不帶 noop（之後那次按壓會繼續移動並掛機）', async () => {
  const h = rig();
  try {
    h.manualRainbowAdmissions.set(CHAR, 1);
    const out = await h.stop();
    notNoop(out);
    assert.equal(h.markerWritten(), true, '原流程：取消標記照寫');
    h.manualRainbowAdmissions.delete(CHAR);
    const after = await h.stop();
    assert.equal(after.payload.settled, 'noop', '按壓結束後的停止回到 noop');
  } finally { h.done(); }
});

// ---- 不確定就不帶欄位 ----------------------------------------------------------------------------------------------------
test('fix19 不確定：開始已 CONFIRMED，但重讀仍是待機（兩個說法對不上）→ 不帶 settled（結果未定），不標 refused', async () => {
  const h = rig({ waitStatus: 'CONFIRMED' });
  try {
    await h.run(account, h.idle, { action: 'start', commandId: id() });
    const out = await h.stop();
    notNoop(out);
    assert.equal(out.payload.admission, undefined);
    assert.notEqual(out.admissionVerdict, 'refused');
  } finally { h.done(); }
});

for (const [label, patch] of [
  ['控制器讀不到（available:false）', { available: false }],
  ['不是伺服器代理', { controller: 'OPENKORE' }],
  ['不可停止的非待機模式（MANUAL_CONTROL）', { agentMode: 'MANUAL_CONTROL' }],
  ['待機但 Native 掛機統計仍在跑（farmRunning:true）', { farmRunning: true }],
  ['被隔離（blocker 不是 nothing_to_stop）', { actionBlockers: { stopFarm: 'agent_quarantined' } }],
]) {
  test(`fix19 不確定：重讀結果是「${label}」→ 不帶 settled，不標 refused`, async () => {
    const h = rig({ reread: { ...IDLE, ...patch } });
    try {
      const out = await h.stop();
      notNoop(out);
      assert.equal(out.payload.admission, undefined, JSON.stringify(out.payload));
      assert.notEqual(out.admissionVerdict, 'refused');
    } finally { h.done(); }
  });
}

test('fix19 不確定：cancel 過程出錯（等開始結案時丟錯／重讀丟錯）→ 錯誤照原樣出去，沒有 settled', async () => {
  for (const opts of [{ waitThrows: () => new Error('boom') }, { rereadThrows: () => new Error('boom') }]) {
    const h = rig(opts);
    try {
      if (opts.waitThrows) await h.run(account, h.idle, { action: 'start', commandId: id() });
      const out = await h.stop();
      notNoop(out);
      assert.notEqual(out.status, 202, JSON.stringify(out.payload));
    } finally { h.done(); }
  }
});

test('fix19 不確定：開始的結案等不到（farm_activation_settling）→ 沒有 settled', async () => {
  const h = rig({ waitStatus: 'ACCEPTED' });
  try {
    await h.run(account, h.idle, { action: 'start', commandId: id() });
    const out = await h.stop();
    notNoop(out);
    assert.equal(out.status, 409);
    assert.equal(out.payload.code, 'farm_activation_settling');
  } finally { h.done(); }
});

// ---- 換地圖／暫緩恢復進行中：原行為（PENDING_FARM_CANCELLED），不是 noop ---------------------------------------------------
for (const [label, arm] of [
  ['換地圖進行中（pendingRelocations）', (h) => h.pendingRelocations.set(CHAR, { stage: 'WAIT_FARM' })],
  ['換地圖受理中（relocationRequests）', (h) => h.relocationRequests.add(CHAR)],
  ['暫緩恢復掛機（deferredFarmResume）', (h) => h.deferredFarmResume.set(CHAR, { targetMap: 'x' })],
]) {
  test(`fix19 (2c): ${label}時按停止 → 照常取消，PENDING_FARM_CANCELLED，不得回 noop`, async () => {
    const h = rig();
    try {
      arm(h);
      const out = await h.stop();
      notNoop(out);
      assert.equal(out.payload.reason, 'PENDING_FARM_CANCELLED', JSON.stringify(out.payload));
      assert.equal(h.markerWritten(), true);
    } finally { h.done(); }
  });
}

// ---- M3 (review18 PROBE-S2): 蝴蝶翅膀前的停止回到原行為 ---------------------------------------------------------------------
test('fix19 M3 (PROBE-S2): 記憶體是空的、磁碟上還有移動意圖檔 → 停止回 PENDING_FARM_CANCELLED 並把意圖檔改寫成取消標記（蝴蝶翅膀不會再被擋）', async () => {
  const h = rig({ persisted: { targetMap: 'pay_fild01', kind: 'world-map-farm', characterId: CHAR } });
  try {
    const out = await h.stop();
    assert.equal(out.status, 202, JSON.stringify(out.payload));
    assert.equal(out.payload.reason, 'PENDING_FARM_CANCELLED', JSON.stringify(out.payload));
    notNoop(out);
    assert.equal(out.payload.admission, undefined);
    assert.equal(h.marker()?.cancelled, true, '意圖檔被改寫成取消標記');
    assert.equal(h.marker()?.targetMap, undefined);
  } finally { h.done(); }
});

// ---- 冪等／重送 ---------------------------------------------------------------------------------------------------------------
test('fix19 重送：同一個 commandId 再送 → 回同一個 noop 答案，不再取消、不再讀（m7）', async () => {
  const h = rig();
  try {
    const admit = createItemActionAdmission({ HttpError });
    const commandId = id();
    const a = await h.stop({}, commandId, admit);
    const reads = h.spy.reads;
    const b = await h.stop({ resend: true }, commandId, admit);
    assert.equal(a.payload.settled, 'noop');
    assert.equal(b.payload.settled, 'noop', JSON.stringify(b.payload));
    assert.equal(h.spy.reads, reads, '重送走快取，不重做');
  } finally { h.done(); }
});

test('fix19 重送（m7）：不確定的停止（409 nothing_to_stop 未標記）重送 → 仍不標 refused', async () => {
  const h = rig({ reread: { ...IDLE, agentMode: 'MANUAL_CONTROL' } });
  try {
    const first = await h.stop();
    assert.equal(first.payload.code, 'nothing_to_stop');
    const out = await h.stop({ resend: true });
    assert.notEqual(out.payload?.admission, 'refused', JSON.stringify(out.payload));
    assert.notEqual(out.admissionVerdict, 'refused');
  } finally { h.done(); }
});

// ---- 開始結案的記憶體記帳（fix16 留下，fix17 的 hadPrevious 與停止的等待都用它） ---------------------------------------------------------
test('fix19 (3): 開始已有終態後 pendingStart 清掉；別的指令的終態不清', () => {
  const lifecycle = createFarmOperationLifecycle();
  const startId = id();
  lifecycle.recordActivation(CHAR, startId);
  lifecycle.settleActivation(CHAR, 'a-different-command');
  assert.equal(lifecycle.pendingStart(CHAR), true, '別的指令的終態不得清掉這個開始');
  lifecycle.settleActivation(CHAR, startId);
  assert.equal(lifecycle.pendingStart(CHAR), false);
});

test('fix19 (3b): 已受理的開始超過期限仍沒有終態推送 → 不再算進行中（記憶體有上限，期限到只停止保護）', () => {
  let now = 1_000;
  const lifecycle = createFarmOperationLifecycle({ clock: () => now, pendingStartTtlMs: 150_000 });
  lifecycle.recordActivation(CHAR, id());
  now += 149_999; assert.equal(lifecycle.pendingStart(CHAR), true);
  now += 2; assert.equal(lifecycle.pendingStart(CHAR), false);
});

test('fix19 (4): 指令結果推送的終態（settle）會通知 onSettled；未登記的指令不通知', async () => {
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

// ---- 接線：撤掉 fix16 的寫入前判斷與 fix18 的 ready 旗標 ------------------------------------------------------------------------------
test('fix19 (接線): 停止在 cancel 之前不判斷、不丟錯；沒有 relocationRecovery／ready／markReady；noop 只在 cancel 內產生', () => {
  const head = section('async function queueCanaryAutomation(', 'return farmOperations.cancel(charId').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(head, /throw|nothing_to_stop|pendingStart|busy\(/, '寫入前沒有判斷（撤掉 fix16）');
  assert.doesNotMatch(source, /relocationRecovery|relocationMemoryReady|markReady/, '撤掉 fix18 的 ready 旗標');
  const stop = section('async function queueCanaryAutomation(', '\nfunction parseNoviceCommandRow(');
  assert.match(stop, /onSettled|settled: 'noop'/);
  assert.ok(stop.indexOf('farmOperations.startSnapshot(charId)') > 0 && stop.indexOf('farmOperations.startSnapshot(charId)') < stop.indexOf('return farmOperations.cancel(charId'),
    'fix20: 停止進來的那一刻（圍欄之前）就記下當時尚未結案的開始');
  assert.match(stop, /!farmOperations\.settledBefore\(charId, startAtEntry\)/, 'fix20: 停止之前就結案的開始不等');
  assert.equal(stop.split("settled: 'noop'").length - 1, 1, 'noop 只有一個產生點');
  const idx = stop.indexOf("settled: 'noop'");
  assert.ok(idx > stop.indexOf('return farmOperations.cancel(charId'), 'noop 在 cancel 之內');
  assert.ok(idx > stop.indexOf('readCharacterControllerStatus(account, charId'), 'noop 看的是 cancel 內重讀的控制器');
  assert.match(source, /onSettled:\s*\(row\)\s*=>\s*\{?\s*if \(row\.action === 'start_farm'\) farmOperations\.settleActivation\(row\.charId, row\.commandId\)/);
  const handler = section('stateSseBroker.relay?.onEvent((event) => {', '\n// PA_RESULT_V2');
  assert.doesNotMatch(handler, /relocation|Ready/i, 'relay 處理器不再開旗標');
});
