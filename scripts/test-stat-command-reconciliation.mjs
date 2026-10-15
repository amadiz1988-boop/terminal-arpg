import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';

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
function frontend() {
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
    let lastState = { character: { charId: 7 }, derived: ${JSON.stringify(stats())} };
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
    waitForResetCommand: async () => ({ commandId, status, resultingRevision: 2, reasonCode: 'NATIVE_REJECTED' }),
    readConfirmedStatState,
  });
  return () => queue({ characterId: 7, accountId: 1 }, 'str', { commandId });
}
test('CONFIRMED API enriches from the character-scoped reader and preserves absent-state compatibility', async () => {
  const state = { ...stats(2, 98), remainingStatPoints: 98, statRevision: 9 };
  const result = await server({ readConfirmedStatState: async (account, charId, command) => {
    assert.equal(account.accountId, 1); assert.equal(charId, 7);
    assert.equal(command.status, 'CONFIRMED'); return state;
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

test('dashboard reader requires a live export covering the command revision and exact character', async () => {
  const config = between(dashboard, 'const queueServerAgentStatPoint = createServerAgentStatQueue({', '\n// SERVER_AGENT skill');
  let row = '1\t1\t1\t1\t1\t1\t100\t1700000000000';
  const reader = runInNewContext(`${config}\nqueueServerAgentStatPoint`, {
    createServerAgentStatQueue: deps => deps.readConfirmedStatState,
    HttpError, baseStats: new Set(keys), commandIdPattern: /./,
    withStatCommandLock() {}, getOwnershipCommand() {}, readAgentStateRow() {},
    queueOwnershipCommand() {}, waitForResetCommand() {},
    sql: async query => { assert.match(query, /char_id=7/); assert.match(query, /account_id=1/); return row; },
    statDomainState: (_id, value) => value,
  });
  assert.equal(await reader({ accountId: 1 }, 7, { resultingRevision: 2 }), null);
  row = '2\t2\t1\t1\t1\t1\t1\t98\t1700000000001';
  assert.equal((await reader({ accountId: 1 }, 7, { resultingRevision: 2 })).str, 2);
});
