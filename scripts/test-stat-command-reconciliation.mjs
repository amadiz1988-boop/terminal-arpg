import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as statQueue from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const { createServerAgentStatQueue, parseStatPointReceipt } = statQueue;

const app = playerPageSource();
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
// B2 (D31): the stat press is admitted over HTTP and settled by the pushed row / pushed stat values (rAthena clif.cpp packet_db
// dispatch owns the result; roBrowser NetworkManager hookPacket reacts to the push). The real state-delta bus (fake timers),
// CommandTracking and app command scope run in the same context; only the browser platform is supplied. Retired here: the
// command readback GET, the M1 absence replay and the in-queue transport retry (lost acceptance belongs to CommandTracking.post).
const dashboardFile = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const classic = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'].map(dashboardFile).join('\n;\n');
function frontend(character = { charId: 7 }) {
  const requests = [], notice = { textContent: '' }, timers = new Map();
  let displayed, display, fixtureNow = Date.now(), nextTimer = 1;
  const context = {
    crypto: { randomUUID }, performance, setTimeout, clearTimeout, AbortController, console,
    stateStreamSession: { isTaken: () => false, generation: () => 1 },
    fixtureSetTimer: (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; },
    fixtureClearTimer: id => timers.delete(id),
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
  context.globalThis = context;
  const api = runInNewContext(`${classic}
    ;globalThis.StateDelta.commands = globalThis.StateDelta.createCommandBus({ setTimer: fixtureSetTimer, clearTimer: fixtureClearTimer });
    let lastState = { character: ${JSON.stringify(character)}, derived: ${JSON.stringify(stats())} };
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${between(app, 'let statHoldDelay =', '\nfunction stopStatHold()')}
    ({ addStatusPoint, renderStatQueueProjection, statDisplayDerived, reconcilePendingStatCommands,
      observe: value => {
        lastState.derived = value;
        return renderStatQueueProjection();
      },
      pending: () => statCommandQueue.length,
      raw: () => lastState.derived,
      push: command => globalThis.StateDelta.commands.deliver({ command }),
      changeCharacter: () => { lastState = { character: { charId: 8 }, derived: ${JSON.stringify(stats())} }; renderStatQueueProjection(); }
    })`, context);
  display = api.statDisplayDerived;
  const fire = ms => { const due = [...timers].filter(([, t]) => t.ms === ms); for (const [id] of due) timers.delete(id); for (const [, t] of due) t.fn(); return due.length; };
  return { ...api, requests, notice, timers, fire, displayed: () => displayed, advance: ms => { fixtureNow += ms; } };
}
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const row = (request, status, extra = {}) => ({ commandId: request.body.commandId, charId: 7, action: 'allocate_stat_point', status, reasonCode: null, ...extra });
const receipt = (request, value = 2, points = 98) => ({ stat: request.body.stat, value, points, applied: 1 });
function confirm(request, snapshot = stats(2, 98, 2)) {
  request.resolve({ commandId: request.body.commandId, accepted: true,
    command: row(request, 'CONFIRMED', { receipt: receipt(request, snapshot[request.body.stat], snapshot.statusPoint) }),
    // Neither receipt values nor legacy HTTP fields supply displayed values; only Native field deltas do.
    statState: { ...snapshot, remainingStatPoints: snapshot.statusPoint, statRevision: snapshot.domainRevisions.stat },
    statRevision: snapshot.domainRevisions.stat, newValue: snapshot[request.body.stat], remainingStatPoints: snapshot.statusPoint,
  });
}
const lost = () => Object.assign(new Error('這筆指令仍在確認中，繼續等候伺服器推送'), { acceptanceUnknown: true });
const refused = (reason, status = 409) => Object.assign(new Error('能力配點遭拒絕'), { status, payload: { admission: 'refused', reason } });

test('rapid presses send immediately without numeric optimism; each exact receipt settles once', async () => {
  const f = frontend();
  for (let i = 0; i < 8; i++) void f.addStatusPoint('str');
  assert.equal(f.requests.length, 8);
  assert.equal(new Set(f.requests.map(r => r.body.commandId)).size, 8);
  assert.equal(f.displayed().str, 1);
  f.observe(stats());
  assert.equal(f.displayed().str, 1);
  assert.equal(f.displayed().statusPoint, 100);
  assert.equal(f.raw().str, 1, 'pending must not change the authoritative base');
  for (const request of f.requests) request.resolve({ accepted: true, command: row(request, 'CONFIRMED') });
  await flush();
  assert.equal(f.pending(), 8, 'a terminal row without receipt retains its bounded stale slot');
  f.observe(stats(9, 84, 2));
  assert.equal(f.pending(), 8, 'even matching stat snapshots never infer completion');
  f.requests.forEach((request, index) => f.push(row(request, 'CONFIRMED', { receipt: receipt(request, index + 2, 98 - index * 2) })));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 9);
  assert.equal(f.displayed().statusPoint, 84);
  assert.equal(f.notice.textContent, '伺服器已確認能力配點');
});

test('Native fields own displayed values while out-of-order ACKs settle only their own presses', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str'); void f.addStatusPoint('agi');
  f.observe(stats(3, 96, 3));
  confirm(f.requests[1], stats(3, 96, 3));
  await flush();
  assert.equal(f.displayed().str, 3);
  assert.equal(f.displayed().agi, 1, 'unconfirmed skill/stat fields are not locally incremented');
  confirm(f.requests[0], stats(2, 98, 2));
  await flush();
  assert.equal(f.displayed().str, 3);
  assert.equal(f.displayed().statusPoint, 96);
  confirm(f.requests[2], { ...stats(3, 94, 4), agi: 2 });
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 3, 'receipts cannot replace the most recent Native field values');
  assert.equal(f.displayed().agi, 1);
  assert.equal(f.displayed().statusPoint, 96);
  f.observe(stats(2, 98, 2));
  assert.equal(f.displayed().str, 3, 'lower-revision Native fields cannot overwrite the newer stat state');
  assert.equal(f.displayed().statusPoint, 96);
  f.observe(stats(4, 92, 4));
  assert.equal(f.displayed().str, 4, 'newer Native fields, not receipt order, update displayed values');
  assert.equal(f.displayed().statusPoint, 92);
});

test('SSE before HTTP is reflected once and rejection removes only the rejected intent', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  f.observe(stats(2, 98, 2));
  assert.equal(f.displayed().str, 2);
  f.requests[0].resolve({ accepted: false, rejected: true, reason: 'stat_cap_reached',
    command: row(f.requests[0], 'REJECTED', { reasonCode: 'stat_cap_reached' }) });
  await flush();
  assert.equal(f.displayed().str, 2);
  assert.equal(f.notice.textContent, '伺服器已拒絕能力配點');
  assert.equal(f.displayed().str, 2, 'rejection cannot erase the actual Native push');
  confirm(f.requests[1]);
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
});

test('unknown HTTP outcome retains the projection; the pushed row decides; an admission refusal rolls it back', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(Object.assign(new Error('伺服器暫時無法回應'), { status: 503 }));
  await flush();
  assert.equal(f.pending(), 1);
  assert.equal(f.displayed().str, 1);
  f.observe(stats());
  assert.equal(f.displayed().str, 1);
  f.observe(stats(2, 98, 2));
  assert.equal(f.pending(), 1, 'an unknown command needs its exact terminal row');
  f.push(row(f.requests[0], 'CONFIRMED', { receipt: receipt(f.requests[0]) }));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.requests.length, 1, 'no readback GET');
  const rejected = frontend();
  void rejected.addStatusPoint('str');
  rejected.requests[0].reject(refused('insufficient_points'));
  await flush();
  assert.equal(rejected.pending(), 0);
  assert.equal(rejected.displayed().str, 1);
  assert.equal(rejected.notice.textContent, '伺服器已拒絕能力配點');
});

test('UNKNOWN_CLOSED reconciliation resolves uncertainty without rollback until a newer Native stat revision', async () => {
  const f = frontend();
  const completion = f.addStatusPoint('str');
  const request = f.requests[0];
  request.resolve({ accepted: true, command: row(request, 'QUEUED') });
  await flush();
  f.push(row(request, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }));
  // Run the shipped synchronous reconciliation before the bus waiter's async continuation.
  f.reconcilePendingStatCommands();
  assert.equal(f.notice.textContent, '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
  assert.equal(f.pending(), 1, 'closed uncertainty retains its projection until Native updates the stat domain');
  assert.equal(f.displayed().str, 1);
  assert.equal(f.displayed().statusPoint, 100);
  const result = await completion;
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'RUNTIME_RESTARTED_RESULT_UNKNOWN');
  f.observe(stats());
  assert.equal(f.pending(), 1, 'an unchanged revision cannot settle a closed intent');
  f.observe(stats(1, 100, 2));
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1, 'the newer Native values, not uncertainty, remove the projection');
  assert.equal(f.displayed().statusPoint, 100);
  await flush();
  assert.equal(f.requests.length, 1, 'no readback GET or replacement POST');
  assert.equal(f.timers.size, 0);
});

test('already sent intents remain projected when a newer snapshot has insufficient points', () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  f.observe(stats(1, 0, 2));
  assert.equal(f.pending(), 2);
  assert.equal(f.displayed().str, 1);
  assert.equal(f.displayed().statusPoint, 0);
});

test('a queued 202 needs the pushed row and values, and character changes ignore late responses', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].resolve({ accepted: true, commandId: f.requests[0].body.commandId, command: row(f.requests[0], 'QUEUED') });
  await flush();
  assert.equal(f.pending(), 1);
  f.observe(stats(2, 98, 2));
  assert.equal(f.pending(), 1, 'reflected values without a CONFIRMED row do not settle');
  f.push(row(f.requests[0], 'CONFIRMED', { receipt: receipt(f.requests[0]) }));
  await flush();
  assert.equal(f.pending(), 0);
  void f.addStatusPoint('str');
  const lateRequest = f.requests.at(-1);
  f.changeCharacter();
  confirm(lateRequest, stats(3, 96, 3));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1);
  assert.equal(f.requests.length, 2, 'no readback and no resend');
});

test('lost acceptance keeps the slot without a Web re-POST; scalar ACK values neither mutate nor confirm', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(lost());
  await flush();
  assert.equal(f.notice.textContent, '結果確認中');
  assert.equal(f.requests.length, 1, 'the stat queue itself never re-POSTs');
  assert.equal(f.pending(), 1);
  assert.equal(f.displayed().str, 1);
  const g = frontend();
  void g.addStatusPoint('str');
  g.requests[0].resolve({ accepted: true, commandId: g.requests[0].body.commandId,
    statRevision: 2, newValue: 2, remainingStatPoints: 98 });
  await flush();
  assert.equal(g.displayed().str, 1);
  assert.equal(g.displayed().statusPoint, 100);
  assert.equal(g.pending(), 1, 'K2: an accept is not a confirmation');
  g.push(row(g.requests[0], 'CONFIRMED', { receipt: receipt(g.requests[0]) }));
  await flush();
  assert.equal(g.pending(), 0);
  assert.equal(g.displayed().str, 1, 'matching receipt settles without applying its value');
  assert.equal(g.displayed().statusPoint, 100);
  g.observe(stats(2, 98, 2));
  assert.equal(g.displayed().str, 2);
  assert.equal(g.displayed().statusPoint, 98);
});

test('a late pushed rejection after a queued response rolls back', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  const commandId = f.requests[0].body.commandId;
  f.requests[0].resolve({ accepted: true, commandId, command: row(f.requests[0], 'QUEUED') });
  await flush();
  f.push(row(f.requests[0], 'REJECTED', { reasonCode: 'insufficient_points' }));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 1);
  assert.equal(f.notice.textContent, '伺服器已拒絕能力配點');
  assert.equal(f.requests.length, 1);
});

test('an unknown earlier intent cannot consume another confirmed press and hide its late rejection', async () => {
  const f = frontend();
  void f.addStatusPoint('str'); void f.addStatusPoint('str');
  const commandId = f.requests[0].body.commandId;
  f.requests[0].resolve({ accepted: true, commandId, command: row(f.requests[0], 'QUEUED') });
  confirm(f.requests[1]);
  await flush();
  f.observe(stats(2, 98, 2));
  f.push(row(f.requests[0], 'REJECTED'));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.displayed().str, 2);
  assert.equal(f.displayed().statusPoint, 98);
});

test('time alone is not a rejection: a nonterminal row and the 15 s deadline keep the projection', async () => {
  const f = frontend();
  void f.addStatusPoint('str');
  f.requests[0].reject(Object.assign(new Error('伺服器暫時無法回應'), { status: 503 }));
  await flush();
  f.push(row(f.requests[0], 'ACCEPTED'));
  await flush();
  assert.equal(f.pending(), 1, 'ACCEPTED is not a result');
  assert.equal(f.fire(15_000), 1, 'one 15 s deadline');
  await flush();
  assert.equal(f.notice.textContent, '結果確認中');
  assert.equal(f.pending(), 1, 'the deadline is not a rollback');
  assert.equal(f.displayed().str, 1);
  assert.equal(f.timers.size, 0, 'no timer after the deadline');
  f.observe(stats(2, 98, 2));
  f.push(row(f.requests[0], 'CONFIRMED', { receipt: receipt(f.requests[0]) }));
  await flush();
  assert.equal(f.pending(), 0);
  assert.equal(f.requests.length, 1, 'no readback and no replay');
});

test('M2 non-explicit 4xx outcomes await the exact pushed terminal row', async () => {
  for (const status of [401, 403, 404, 408, 429]) {
    const f = frontend();
    void f.addStatusPoint('str');
    f.requests[0].reject(Object.assign(new Error('邊緣錯誤'), {
      status, ...(status === 403 ? { payload: { error: 'access_denied' } } : {}),
    }));
    await flush();
    assert.equal(f.pending(), 1, `HTTP ${status} alone does not reject a command`);
    assert.equal(f.displayed().str, 1);
    f.push(row(f.requests[0], 'CANCELLED'));
    await flush();
    assert.equal(f.pending(), 0);
    assert.equal(f.displayed().str, 1);
  }
});

test('M2 an explicit admission refusal or terminal row rolls back independently of the HTTP status', async () => {
  for (const make of [request => ({ admission: 'refused', rejected: true }), request => ({ admission: 'refused', reason: 'insufficient_points' }),
    request => ({ admission: 'refused', accepted: false }), request => ({ command: row(request, 'REJECTED', { reasonCode: 'stat_cap_reached' }) })]) {
    const f = frontend();
    const completion = f.addStatusPoint('str');
    f.requests[0].reject(Object.assign(new Error('能力配點遭拒絕'), { status: 503, payload: make(f.requests[0]) }));
    await flush();
    assert.equal(f.pending(), 0);
    assert.equal((await completion).accepted, false);
    assert.equal(f.displayed().str, 1);
  }
});

test('L3 switching characters while the result is unknown settles the intent as character_changed without a POST', async () => {
  const f = frontend();
  const completion = f.addStatusPoint('str');
  f.requests[0].reject(lost());
  await flush();
  f.changeCharacter();
  await flush();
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
  assert.equal(f.displayed().str, 1);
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

test('stat allocation does not call waitForLive and every stat render goes through the projection', () => {
  const allocation = between(app, 'async function processStatCommandQueue(', '\nfunction stopStatHold()');
  assert.doesNotMatch(allocation, /waitForLive\(/);
  assert.doesNotMatch(allocation, /ownership\/commands\//, 'no command readback');
  const render = between(app, 'function setCharacter(c, derived)', '\nfunction ');
  assert.match(render, /statDisplayDerived\(/);
});

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
// G8L-211 P-ASYNC-Q: the stat handler returns at the INSERT and never holds a CONFIRMED row, so it has no snapshot to add:
// receipt values remain on the result contract; only Native field deltas update the UI (r2 prompt:23–26).
// These replace the old "CONFIRMED API enriches from the reader" tests, whose reader no longer exists.
function server(status = 'QUEUED') {
  const commandId = randomUUID(), STATE = Symbol('push-mirror.revision');
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(keys), commandIdPattern: /^[a-f0-9-]{36}$/, STATE_REVISION: STATE,
    queueOwnershipCommand: async (_a, _c, body) => {
      assert.equal(body.expectedRevision, STATE);
      return { commandId, status, resultingRevision: null, reasonCode: status === 'QUEUED' ? null : 'NATIVE_REJECTED' };
    },
  });
  return () => queue({ characterId: 7, accountId: 1 }, 'str', { commandId });
}
test('the stat 202 never carries a stat snapshot; the value comes on the push', async () => {
  for (const status of ['QUEUED', 'CONFIRMED', 'REJECTED', 'CANCELLED']) {
    const result = await server(status)();
    for (const key of ['statState', 'statRevision', 'newValue', 'remainingStatPoints']) assert.equal(result[key], undefined, `${status} ${key}`);
    assert.equal(result.rejected, status === 'REJECTED' || status === 'CANCELLED');
    assert.equal(result.accepted, status === 'QUEUED' || status === 'CONFIRMED');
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
