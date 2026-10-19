import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as statQueue from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const { createServerAgentStatQueue, parseStatPointReceipt } = statQueue;

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const keys = ['str', 'agi', 'vit', 'int', 'dex', 'luk'];
const stats = (str = 1, statusPoint = 100, revision = 1) => ({
  str, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint,
  domainRevisions: { stat: revision },
});
function between(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
function frontend(character = { charId: 7 }) {
  const requests = [], notice = { textContent: '' };
  let displayed, display, fixtureNow = Date.now();
  const context = {
    crypto: { randomUUID }, performance, setTimeout, clearTimeout,
    Date: { now: () => fixtureNow },
    $: () => notice,
    api: (path, options = {}) => new Promise((resolve, reject) => {
      requests.push({ path, body: options.body ? JSON.parse(options.body) : null, resolve, reject });
    }),
    statCost: value => 2 + Math.floor((value - 1) / 10),
    beginExperienceTrace: () => null, markExperienceRequest() {},
    markExperienceResponse() {}, markExperienceAuthoritative() {}, settleExperienceTrace() {},
    setCharacter: (character, derived) => {
      displayed = { ...display(character, derived) };
    },
    stopStatHold() {},
  };
  const api = runInNewContext(`
    let lastState = { character: ${JSON.stringify(character)}, derived: ${JSON.stringify(stats())} };
    ${between(app, 'let statHoldDelay =', '\nfunction stopStatHold()')}
    ({ addStatusPoint, renderStatQueueProjection, statDisplayDerived, reconcilePendingStatCommands,
      observe: value => {
        lastState.derived = value;
        return renderStatQueueProjection();
      },
      pending: () => statCommandQueue.length,
      raw: () => lastState.derived,
      changeCharacter: () => { lastState = { character: { charId: 8 }, derived: ${JSON.stringify(stats())} }; renderStatQueueProjection(); }
    })`, context);
  display = api.statDisplayDerived;
  return { ...api, requests, notice, displayed: () => displayed, advance: ms => { fixtureNow += ms; } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
function confirm(request, snapshot) {
  request.resolve({ commandId: request.body.commandId, accepted: true,
    command: { commandId: request.body.commandId, status: 'CONFIRMED' },
    ...(snapshot ? { statState: { ...snapshot, remainingStatPoints: snapshot.statusPoint,
      statRevision: snapshot.domainRevisions.stat }, statRevision: snapshot.domainRevisions.stat,
      newValue: snapshot[request.body.stat], remainingStatPoints: snapshot.statusPoint } : {}),
  });
}

test('rapid presses send immediately and background refresh preserves every projection', async () => {
  const f = frontend();
  for (let i = 0; i < 8; i++) void f.addStatusPoint('str');
  assert.equal(f.requests.length, 8);
  assert.equal(new Set(f.requests.map(r => r.body.commandId)).size, 8);
  assert.equal(f.displayed().str, 9);
  f.observe(stats());
  assert.equal(f.displayed().str, 9);
  assert.equal(f.displayed().statusPoint, 84);
  assert.equal(f.raw().str, 1, 'projection must not become the authoritative base');
  for (const request of f.requests) confirm(request);
  await flush();
  assert.equal(f.pending(), 8);
  f.observe(stats(9, 84, 2));
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 9);
  assert.equal(f.notice.textContent, '伺服器已確認能力配點');
});

test('newest ACK absorbs reflected presses once, even when HTTP responses arrive out of order', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str'); void f.addStatusPoint('agi');
  confirm(f.requests[1], stats(3, 96, 3));
  await flush();
  assert.equal(f.displayed().str, 3);
  assert.equal(f.displayed().agi, 2);
  confirm(f.requests[0], stats(2, 98, 2));
  await flush();
  assert.equal(f.displayed().str, 3);
  assert.equal(f.displayed().statusPoint, 94);
  confirm(f.requests[2], { ...stats(3, 94, 4), agi: 2 });
  await flush();
  assert.equal(f.pending(), 0);
  f.observe(stats(2, 98, 2));
  assert.equal(f.displayed().str, 3);
  assert.equal(f.displayed().statusPoint, 94);
});

test('SSE before HTTP is reflected once and rejection removes only the rejected intent', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  f.observe(stats(2, 98, 2));
  assert.equal(f.displayed().str, 3);
  f.requests[0].resolve({ accepted: false, rejected: true, reason: 'stat_cap_reached',
    command: { commandId: f.requests[0].body.commandId, status: 'REJECTED' } });
  await flush();
  assert.equal(f.displayed().str, 2);
  confirm(f.requests[1]);
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
});

test('unknown HTTP outcome retains the projection; explicit rejection rolls it back', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  assert.equal(f.pending(), 1);
  assert.equal(f.displayed().str, 2);
  f.observe(stats());
  assert.equal(f.displayed().str, 2);
  f.observe(stats(2, 98, 2));
  assert.equal(f.pending(), 1, 'an unknown command needs its exact terminal ACK');
  const unknownReadback = f.reconcilePendingStatCommands();
  f.requests[1].resolve({ command: { commandId: f.requests[0].body.commandId, status: 'CONFIRMED' } });
  await unknownReadback;
  assert.equal(f.pending(), 0);
  const rejected = frontend();
  void rejected.addStatusPoint('str');
  rejected.requests[0].reject(Object.assign(new Error('能力點數不足'), {
    status: 409, payload: { reason: 'insufficient_points' },
  }));
  await flush();
  assert.equal(rejected.pending(), 0);
  assert.equal(rejected.displayed().str, 1);
});

test('already sent intents remain projected when a newer snapshot has insufficient points', () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  f.observe(stats(1, 0, 2));
  assert.equal(f.pending(), 2);
  assert.equal(f.displayed().str, 3);
});

test('a queued 202 needs a live revision ACK, and character changes ignore late responses', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].resolve({ accepted: true, commandId: f.requests[0].body.commandId,
    command: { status: 'QUEUED' } });
  await flush();
  assert.equal(f.pending(), 1);
  f.observe(stats(2, 98, 2));
  assert.equal(f.pending(), 1);
  const queuedReadback = f.reconcilePendingStatCommands();
  f.requests[1].resolve({ command: { commandId: f.requests[0].body.commandId, status: 'CONFIRMED' } });
  await queuedReadback;
  assert.equal(f.pending(), 0);
  void f.addStatusPoint('str');
  const lateRequest = f.requests.at(-1);
  f.changeCharacter();
  confirm(lateRequest, stats(3, 96, 3));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1);
});

test('network retry preserves the commandId and scalar ACK fields work without statState', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(new Error('connection lost'));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.requests[1].body, f.requests[0].body);
  f.requests[1].resolve({ accepted: true, commandId: f.requests[1].body.commandId,
    statRevision: 2, newValue: 2, remainingStatPoints: 98 });
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
  assert.equal(f.displayed().statusPoint, 98);
});

test('background command readback rolls back a late rejection after a queued response', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  const commandId = f.requests[0].body.commandId;
  f.requests[0].resolve({ accepted: true, commandId, command: { commandId, status: 'QUEUED' } });
  await flush();
  const readback = f.reconcilePendingStatCommands();
  assert.equal(f.requests[1].path, `/api/ro/agents/7/ownership/commands/${commandId}`);
  f.requests[1].resolve({ command: { commandId, status: 'REJECTED', reasonCode: 'insufficient_points' } });
  await readback;
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1);
  assert.equal(f.notice.textContent, '伺服器已拒絕能力配點');
});

test('an unknown earlier intent cannot consume another confirmed press and hide its late rejection', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  const commandId = f.requests[0].body.commandId;
  f.requests[0].resolve({ accepted: true, commandId, command: { commandId, status: 'QUEUED' } });
  confirm(f.requests[1]);
  await flush();
  f.observe(stats(2, 98, 2));
  const readback = f.reconcilePendingStatCommands();
  assert.equal(f.requests[2]?.path, `/api/ro/agents/7/ownership/commands/${commandId}`);
  f.requests[2].resolve({ command: { commandId, status: 'REJECTED' } });
  await readback;
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
  assert.equal(f.displayed().statusPoint, 98);
});

test('unknown outcome readback is throttled and a nonterminal result keeps its projection', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  const commandId = f.requests[0].body.commandId;
  f.requests[0].reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  const readback = f.reconcilePendingStatCommands();
  await f.reconcilePendingStatCommands();
  assert.equal(f.requests.length, 2, 'one command probe per ordinary background interval');
  f.requests[1].resolve({ command: { commandId, status: 'ACCEPTED' } });
  await readback;
  assert.equal(f.pending(), 1, 'time alone is not a server rejection');
  assert.equal(f.displayed().str, 2);
  f.observe(stats(2, 98, 2));
  assert.equal(f.pending(), 1);
  f.advance(1001);
  const confirmedReadback = f.reconcilePendingStatCommands();
  f.requests[2].resolve({ command: { commandId, status: 'CONFIRMED' } });
  await confirmedReadback;
  assert.equal(f.pending(), 0);
});

const missingCommand = () => Object.assign(new Error('command_not_found'), {
  status: 404, payload: { error: 'command_not_found' },
});
async function probe(f, response) {
  const before = f.requests.length;
  const readback = f.reconcilePendingStatCommands();
  assert.equal(f.requests.length, before + 1);
  if (response instanceof Error) f.requests[before].reject(response);
  else f.requests[before].resolve(response);
  await flush();
  return { readback };
}

test('M1 repeated absence replays once after 12s plus margin, then frees the slot if still absent', async () => {
  const f = frontend();
  const completion = f.addStatusPoint('str');
  const original = f.requests[0];
  original.reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  await probe(f, missingCommand());
  f.advance(14999);
  await probe(f, missingCommand());
  assert.equal(f.requests.filter(r => r.body).length, 1, 'wait through the server window and margin');
  f.advance(1001);
  const replayProbe = await probe(f, missingCommand());
  const replay = f.requests.at(-1);
  assert.equal(f.requests.filter(r => r.body).length, 2, 're-POST exactly once');
  assert.deepEqual(replay.body, original.body, 'reuse the original idempotency key and payload');
  replay.reject(new Error('connection lost'));
  await replayProbe.readback;
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(f.requests.filter(r => r.body).length, 2, 'the absence replay has no transport retry');
  f.advance(1001);
  await probe(f, missingCommand());
  assert.equal(f.pending(), 1, 'allow the replay its own server wait window');
  assert.equal(f.displayed().str, 2);
  f.advance(15000);
  const finalProbe = await probe(f, missingCommand());
  await finalProbe.readback;
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1);
  assert.equal(f.displayed().statusPoint, 100);
  assert.equal((await completion).reason, 'command_not_found');
  void f.addStatusPoint('agi');
  assert.equal(f.requests.filter(r => r.body).length, 3, 'the next press can use the released slot');
});

test('M1 absence replay consumes a confirmed result without another allocation or projection', async () => {
  const f = frontend();
  const completion = f.addStatusPoint('str');
  f.requests[0].reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  await probe(f, missingCommand());
  f.advance(15001);
  const replayProbe = await probe(f, missingCommand());
  const replay = f.requests.at(-1);
  assert.equal(replay.body?.commandId, f.requests[0].body.commandId);
  confirm(replay, stats(2, 98, 2));
  await replayProbe.readback;
  assert.equal((await completion).accepted, true);
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
  assert.equal(f.displayed().statusPoint, 98);
  assert.equal(f.requests.filter(r => r.body).length, 2);
});

test('M1 unreadable results remain visible as errors and never count as confirmed absence', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  f.advance(30000);
  for (const error of [Object.assign(new Error('proxy not found'), { status: 404 }),
    Object.assign(new Error('readback unavailable'), { status: 503 }), new Error('readback offline')]) {
    const check = await probe(f, error);
    await check.readback;
    assert.match(f.notice.textContent, /確認.*失敗/);
    assert.ok(f.notice.textContent.includes(error.message));
    f.advance(1001);
  }
  assert.equal(f.pending(), 1);
  assert.equal(f.displayed().str, 2);
  assert.equal(f.requests.filter(r => r.body).length, 1);
});

test('M2 non-explicit 4xx outcomes await exact terminal readback', async () => {
  for (const status of [401, 403, 404, 408, 429]) {
    const f = frontend();
    void f.addStatusPoint('str');
    const commandId = f.requests[0].body.commandId;
    f.requests[0].reject(Object.assign(new Error('edge failure'), {
      status, ...(status === 403 ? { payload: { error: 'access_denied' } } : {}),
    }));
    await flush();
    assert.equal(f.pending(), 1, `HTTP ${status} alone does not reject a command`);
    assert.equal(f.displayed().str, 2);
    const check = await probe(f, { command: { commandId, status: 'CANCELLED' } });
    await check.readback;
    assert.equal(f.pending(), 0);
    assert.equal(f.displayed().str, 1);
  }
});

test('M2 explicit rejection bodies roll back independently of the HTTP status', async () => {
  for (const payload of [{ rejected: true }, { reason: 'insufficient_points' },
    { accepted: false }, { command: { status: 'REJECTED', reasonCode: 'stat_cap_reached' } }]) {
    const f = frontend();
    const completion = f.addStatusPoint('str');
    f.requests[0].reject(Object.assign(new Error('stat rejected'), { status: 503, payload }));
    await flush();
    assert.equal(f.pending(), 0);
    assert.equal((await completion).accepted, false);
    assert.equal(f.displayed().str, 1);
  }
});

test('L3 switching characters during the network retry delay cancels the retry', async () => {
  const f = frontend();
  const completion = f.addStatusPoint('str');
  f.requests[0].reject(new Error('connection lost'));
  await flush();
  f.changeCharacter();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(f.requests.length, 1, 'do not POST an intent removed by character change');
  assert.equal((await completion).reason, 'character_changed');
  assert.equal(f.pending(), 0);
});

test('L5 invalid display character IDs preserve the existing queue and authoritative base', () => {
  const f = frontend();
  void f.addStatusPoint('str');
  const derived = stats();
  for (const character of [null, {}, { charId: 'invalid' }, { charId: 1.5 },
    { charId: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.equal(f.statDisplayDerived(character, derived), derived);
    assert.equal(f.pending(), 1);
  }
  f.observe(stats());
  assert.equal(f.displayed().str, 2);
});

test('L5 a press without a valid loaded character returns character_required', async () => {
  for (const character of [null, {}, { charId: 'invalid' }, { charId: 1.5 },
    { charId: Number.MAX_SAFE_INTEGER + 1 }]) {
    const f = frontend(character);
    const completion = f.addStatusPoint('str');
    assert.equal(f.requests.length, 0);
    const result = await completion;
    assert.equal(result.accepted, false);
    assert.equal(result.reason, 'character_required');
    assert.equal(f.pending(), 0);
    assert.equal(f.requests.length, 0);
  }
});

test('stat allocation does not call waitForLive and all background stat renders use the projection', () => {
  const allocation = between(app, 'async function processStatCommandQueue(', '\nfunction stopStatHold()');
  assert.doesNotMatch(allocation, /waitForLive\(/);
  const render = between(app, 'function setCharacter(c, derived)', '\nfunction ');
  assert.match(render, /statDisplayDerived\(/);
  for (const marker of ["'combat-stream'", "'event-poll'"])
    assert.match(app.slice(app.indexOf(marker), app.indexOf(marker) + 400), /renderStatQueueProjection/);
});

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
function server({ status = 'CONFIRMED', readConfirmedStatState } = {}) {
  const commandId = randomUUID();
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(keys), commandIdPattern: /^[a-f0-9-]{36}$/,
    withStatCommandLock: (_id, fn) => fn(),
    getOwnershipCommand: async () => { throw new HttpError(404, 'not found'); },
    sql: async () => '', readAgentStateRow: async () => ({ revision: 1 }),
    queueOwnershipCommand: async () => ({ commandId }),
    // G8L-211 N-STAT: a stat point is admitted by the stat domain key; resulting_revision is the unchanged current revision.
    waitForResetCommand: async () => ({ commandId, status, resultingRevision: 1, reasonCode: 'NATIVE_REJECTED' }),
    readConfirmedStatState,
  });
  return () => queue({ characterId: 7, accountId: 1 }, 'str', { commandId });
}
test('CONFIRMED API enriches from the character-scoped reader and preserves absent-state compatibility', async () => {
  const state = { ...stats(2, 98), remainingStatPoints: 98, statRevision: 9 };
  const result = await server({ readConfirmedStatState: async (account, charId, command, stat) => {
    assert.equal(account.accountId, 1); assert.equal(charId, 7);
    assert.equal(command.status, 'CONFIRMED'); assert.equal(stat, 'str'); return state;
  } })();
  assert.equal(result.statState, state);
  assert.equal(result.statRevision, 9);
  assert.equal(result.newValue, 2);
  assert.equal(result.remainingStatPoints, 98);
  assert.equal((await server()()).statState, undefined);
  assert.equal((await server({ readConfirmedStatState: async () => { throw new Error('export not ready'); } })()).statState, undefined);
});
test('queued and rejected commands never expose a success snapshot', async () => {
  for (const status of ['QUEUED', 'REJECTED', 'CANCELLED']) {
    let reads = 0;
    const result = await server({ status, readConfirmedStatState: async () => { reads++; } })();
    assert.equal(reads, 0);
    assert.equal(result.statState, undefined);
    assert.equal(result.rejected, status !== 'QUEUED');
    assert.equal(result.accepted, status === 'QUEUED');
  }
});

test('L3 stat queue rejects a mismatched body character before any command or state access', async () => {
  let accesses = 0;
  const touched = () => { accesses++; throw new Error('unexpected command access'); };
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(keys), commandIdPattern: /^[a-f0-9-]{36}$/,
    withStatCommandLock: touched, getOwnershipCommand: touched, sql: touched,
    readAgentStateRow: touched, queueOwnershipCommand: touched, waitForResetCommand: touched,
  });
  await assert.rejects(queue({ characterId: 8, accountId: 1 }, 'str', {
    commandId: randomUUID(), characterId: 7,
  }), error => error.statusCode === 409 && error.message === 'character_mismatch');
  assert.equal(accesses, 0);
});

test('dashboard reader requires the command receipt and a live export covering it, for the exact character', async () => {
  // G8L-211 P-STAT-0: N-STAT leaves revision unchanged, so coverage is the receipt value, not resultingRevision.
  // Full new/old Native coverage: scripts/test-g211-p-stat-0.mjs.
  // P-ASYNC-1: the factory call sits behind the exact legacy-edge permit (transparent outside an HTTP scope), so cut from the statement start.
  const config = between(dashboard, 'const queueServerAgentStatPoint = ', '\n// SERVER_AGENT skill');
  const hex = value => Buffer.from(JSON.stringify(value)).toString('hex');
  const receipt = hex({ stat: 'str', value: 2, points: 98, applied: 1 });
  let row = `1\t1\t1\t1\t1\t1\t100\t1700000000000\t${receipt}`;
  const reader = runInNewContext(`${config}\nqueueServerAgentStatPoint`, {
    createServerAgentStatQueue: deps => deps.readConfirmedStatState, parseStatPointReceipt, withLegacyHandlerNativeWaitPermit,
    HttpError, baseStats: new Set(keys), commandIdPattern: /./,
    withStatCommandLock() {}, getOwnershipCommand() {}, readOwnershipCommand() {}, readAgentStateRow() {},
    queueOwnershipCommand() {}, waitForResetCommand() {},
    escapeSql: String, decodeHexText: value => Buffer.from(String(value ?? ''), 'hex').toString('utf8'),
    sql: async query => { assert.match(query, /char_id=7/); assert.match(query, /account_id=1/); return row; },
    statDomainState: (_id, value) => value,
  });
  const command = { commandId: randomUUID(), resultingRevision: 1 };
  assert.equal(await reader({ accountId: 1 }, 7, command, 'str'), null, 'export STR 1 is below the receipt value 2');
  row = `2\t1\t1\t1\t1\t1\t98\t1700000000001\t${receipt}`;
  assert.equal((await reader({ accountId: 1 }, 7, command, 'str')).str, 2);
  row = '2\t1\t1\t1\t1\t1\t98\t1700000000001\t';
  assert.equal(await reader({ accountId: 1 }, 7, command, 'str'), null, 'old Native without a receipt: omit statState');
});
