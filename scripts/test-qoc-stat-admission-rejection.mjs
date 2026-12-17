// G8L-211 P-ASYNC-Q 配點（F040）: the stat handler accepts with one INSERT and the result comes back on the push.
// Server: the CONFIRMED allocate_stat_point view (GET; PK-W4: the page gets Native's frame) carries N-STAT's receipt {stat,value,points,applied} (鐵律 2: the result
// carries the changed cell). Browser (real app.js stat code + real W2 bus): a refusal the server marked
// admission:'refused' before anything was stored closes the intent with no retry, and any such refusal (429 included)
// stops the press-and-hold repeat; an unmarked failure stays 結果未定 and keeps its observer. Offline, no runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = name => readFileSync(new URL(name, dash), 'utf8');
const app = playerPageSource();
function between(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start); return source.slice(a, b);
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
const base = () => ({ str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 100, domainRevisions: { stat: 1 } });

// ---- server: the CONFIRMED command view carries the stat receipt
test('S1 a CONFIRMED allocate_stat_point view carries the N-STAT receipt (the changed cell), REJECTED carries none', async () => {
  const id = randomUUID(), receipt = { stat: 'str', value: 12, points: 41, applied: 1 };
  const rows = new Map([[id, { action: 'allocate_stat_point', status: 'CONFIRMED', reason: '', result: JSON.stringify(receipt) }]]);
  // Answers commandViewSql like MariaDB: the receipt column is result_json only for actions in the SQL's whitelist.
  const sql = async (statement) => {
    const ids = [...statement.matchAll(/'([0-9a-f-]{36})'/g)].map(m => m[1]).filter(x => rows.has(x));
    const whitelist = /WHEN c\.action IN \(([^)]*)\) THEN c\.result_json/.exec(statement)?.[1] ?? '';
    return ids.map(x => { const r = rows.get(x); const listed = whitelist.includes(`'${r.action}'`);
      return [x, 7, r.action, 5, r.status, r.reason, r.status === 'CONFIRMED' ? 6 : '', 1760000000000,
        listed ? Buffer.from(r.result).toString('hex') : ''].join('\t'); }).join('\n');
  };
  const frames = [];
  const broker = { settings: {}, byCharacter: new Map([[7, new Set([{ delta: true, closed: false, accountId: 1 }])]]),
    publish: frame => frames.push(frame) };
  const push = createCommandResultPush({ sql, broker, log: () => {} });
  // G8L-211 PK-W4: the page gets Native's frame (no Web read on a wake); the Web's GET view of the row carries the same receipt.
  const read = x => push.readView({ accountId: 1, characterId: 7 }, 7, x);
  push.register(7, id, 'allocate_stat_point');
  const confirmed = await read(id);
  assert.deepEqual(confirmed.receipt, receipt);
  const rejected = randomUUID();
  rows.set(rejected, { action: 'allocate_stat_point', status: 'REJECTED', reason: 'insufficient_status_points', result: '' });
  push.register(7, rejected, 'allocate_stat_point');
  const refused = await read(rejected);
  assert.equal(refused.receipt, null);
  assert.equal(refused.reasonCode, 'insufficient_status_points');
  assert.equal(frames.length, 0, 'the Web builds no result frame');
});

// ---- browser: real app.js stat code on the real W2 command bus (same harness as test-g211-fix6-app.mjs)
function harness() {
  const timers = new Map(), nodes = new Map(), requests = [], holds = [];
  let timerId = 0;
  const node = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', classList: { toggle() {} } }); return nodes.get(key); };
  const c = {
    console, AbortController, crypto: { randomUUID }, performance,
    addEventListener() {},
    setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id),
    setInterval() {}, clearInterval() {}, $: node,
    statCost: value => 2 + Math.floor((value - 1) / 10),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceResponse() {}, markExperienceAuthoritative() {}, settleExperienceTrace() {},
    stopStatHold: () => holds.push('stop'),
    setCharacter: (character, derived) => { c.project(character, derived); },
    api: (path, options = {}) => new Promise((resolve, reject) => requests.push({ path, body: options.body ? JSON.parse(options.body) : null, resolve, reject })),
    stateStreamSession: { isTaken: () => false },
    window: { dispatchEvent() {} }, Event: class {},
  };
  c.globalThis = c;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: c});
  if (existsSync(new URL('command-tracking.js', dash))) loadDashboardCore({files: ['command-tracking'], context: c});
  loadDashboardCore({files: ['state-delta-commands'], autoRequires: false, context: c});
  runInNewContext(`let lastState = { character: { charId: 7 }, derived: ${JSON.stringify(base())} };
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${between(app, 'let statHoldDelay =', '\nfunction stopStatHold()')}
    this.project = statDisplayDerived;
    this.add = addStatusPoint;
    this.pendingIntents = () => statCommandQueue.length;
  `, c);
  return { c, timers, node, requests, holds, bus: c.StateDelta.commands };
}
// What the browser sees for an HTTP error (app.js api(): status, payload = JSON body).
const httpError = (status, body) => Object.assign(new Error(body.error ?? body.code), { status, payload: body, data: body });

for (const [status, body] of [
  [503, { error: '系統狀態暫時無法讀取，已停止操作以保護角色', code: 'agent_status_unavailable', admission: 'refused' }],
  [422, { error: 'stale_revision', code: 'stale_revision', admission: 'refused' }],
  [429, { error: '操作太快，這次沒有送出', code: 'PLAYER_COMMAND_RATE_LIMITED', admission: 'refused' }],
]) {
  test(`S2 a ${status} ${body.code} marked refused closes the stat intent, does not retry, and stops the hold repeat`, async () => {
    const h = harness(), done = h.c.add('str');
    assert.equal(h.requests.length, 1);
    h.requests[0].reject(httpError(status, body));
    await flush();
    assert.equal(h.c.pendingIntents(), 0, 'nothing was stored, so no push will ever close this intent');
    assert.equal((await done).accepted, false);
    assert.equal(h.requests.length, 1, 'a refusal is not retried');
    assert.ok(h.holds.length >= 1, 'a refused press stops the press-and-hold repeat (F040: 429 must not keep firing)');
  });
}

test('S3 an unmarked failure (proxy 502, no admission field) stays 結果未定: the intent and its observer remain, no retry', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.requests[0].reject(httpError(502, { error: 'Bad Gateway' }));
  await flush();
  assert.equal(h.c.pendingIntents(), 1);
  assert.deepEqual([...h.bus.pending()], [id]);
  assert.equal(h.requests.length, 1);
  assert.equal(h.holds.length, 0);
  h.bus.deliver({ command: { commandId: id, charId: 7, status: 'REJECTED', reasonCode: 'insufficient_status_points' } });
  await flush();
  assert.equal((await done).accepted, false);
  assert.equal(h.c.pendingIntents(), 0);
});

test('S4 a 202 QUEUED keeps the intent until the pushed result; the 15 s deadline only says 結果確認中', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.requests[0].resolve({ commandId: id, stat: 'str', outcome: 'PENDING', accepted: true, rejected: false, reason: null,
    command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'QUEUED', reasonCode: null } });
  await flush();
  assert.equal(h.c.pendingIntents(), 1);
  const deadline = [...h.timers].find(([, t]) => t.ms === 15000);
  assert.ok(deadline, 'one deadline for the first wait');
  h.timers.delete(deadline[0]); deadline[1].fn(); await flush();
  assert.match(h.node('#statNotice').textContent, /結果確認中/);
  assert.equal(h.c.pendingIntents(), 1, 'a deadline is not a failure');
  h.bus.deliver({ command: { commandId: id, charId: 7, status: 'CONFIRMED', receipt: { stat: 'str', value: 2, points: 98, applied: 1 } } });
  h.c.project({ charId: 7 }, { ...base(), str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
  await flush();
  assert.equal((await done).accepted, true);
  assert.equal(h.requests.length, 1);
});
