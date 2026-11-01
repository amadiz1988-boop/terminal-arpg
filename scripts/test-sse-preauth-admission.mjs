import test from 'node:test';
import assert from 'node:assert/strict';
import {barrier, routeFixture} from './lib/sse-preauth-route-fixture.mjs';
import {WEB_ADMISSION_REASONS} from './g211-tt/registers.mjs';
import {ObservationInterest} from '../ops/ro-stack/web-observation.mjs';
import {createHook} from 'node:async_hooks';
import {createServer, request as httpRequest} from 'node:http';
import {EventEmitter, once} from 'node:events';
import {trackStateLoadQuery} from '../ops/ro-stack/state-load-context.mjs';
import mysql from 'mysql2/promise';
import {createDashboardDatabase} from '../ops/ro-stack/dashboard-db.mjs';

// D5-A: DECISIONS.md 2026-10-30, SQL-preauth C is not the viewer limit.
const busy = response => {
  assert.equal(response.statusCode, 503);
  assert.equal(response.headers['retry-after'], '1');
  assert.deepEqual(response.body, {error: 'SSE_ADMISSION_BUSY', code: 'SSE_ADMISSION_BUSY'});
};

test('C full rejects all connect entry paths and query accountId before session SELECT/cold cache', {timeout: 15_000}, async t => {
  const held = barrier(); let cold = 0;
  const h = routeFixture({auth: () => held.promise, cache: async () => {cold++;}});
  t.after(async () => {held.resolve(''); await h.drain(); h.close();});
  h.attempt(); h.attempt();
  // One event-loop turn drains the finite middleware chain; no wall-clock wait.
  await new Promise(setImmediate);
  for (const path of ['/api/state-stream?delta=1&accountId=1', '/api/session?view=entry&accountId=2',
    '/api/combat-stream?accountId=3']) {
    const refused = h.attempt(path);
    await new Promise(setImmediate);
    busy(refused.response);
    await refused.done;
  }
  assert.equal(h.calls.length, 2, 'only C session SELECTs');
  assert.equal(cold, 0);
});

for (const event of ['close', 'error']) test(`client ${event} during auth does not release running SQL early or start cold cache/SSE`, {timeout: 15_000}, async t => {
  const held = barrier(); let cold = 0;
  const h = routeFixture({concurrency: '1', auth: () => held.promise, cache: async () => {cold++;}});
  t.after(async () => {held.resolve(''); await h.drain(); h.close();});
  const first = h.attempt();
  await new Promise(setImmediate);
  first.request.socket.destroyed = true; first.response.destroyed = true;
  first.response.on('error', () => {});
  first.response.emit(event, event === 'error' ? Error('client error') : undefined);
  const refused = h.attempt(); await new Promise(setImmediate); busy(refused.response); await refused.done;
  held.resolve([1, 'user', 'M', 1, 'hero', 0, 0, 0, 1000000, 'NULL', 0, 1, 1, 'NULL'].join('\t'));
  await first.done;
  assert.equal(cold, 0, 'closed auth must not start cold cache');
  assert.equal(h.broker.viewers.size, 0, 'closed request must not subscribe');
  const next = h.attempt(); await next.done;
  assert.equal(next.response.statusCode, 200, 'slot returns when running work settles');
});

test('cold cache failures drain every already-started branch before returning the slot', {timeout: 15_000}, async t => {
  const held = barrier(), entered = barrier();
  const h = routeFixture({concurrency: '1', cache: async domain => {
    if (domain === 'chat') throw Error('cold cache failed');
    entered.resolve(); return held.promise;
  }});
  t.after(async () => {held.resolve(); await h.drain(); h.close();});
  const first = h.attempt(); await entered.promise;
  await new Promise(setImmediate);
  const refused = h.attempt();
  await new Promise(setImmediate);
  busy(refused.response);
  assert.equal(h.calls.length, 1, 'cache rejection must not release other running work');
  held.resolve(); await first.done; await refused.done;
});

test('nested cache loader failure cannot release a still-running tracked SQL query', {timeout: 15_000}, async t => {
  const held = barrier(), entered = barrier();
  const h = routeFixture({concurrency: '1', cache: async domain => {
    if (domain !== 'capability') return;
    const pending = trackStateLoadQuery(() => held.promise);
    entered.resolve();
    // Real capability loaders swallow load failures, not sibling query lifetime.
    await Promise.all([Promise.reject(Error('nested SQL failed')), pending]).catch(() => {});
  }});
  t.after(async () => {held.resolve(); await h.drain(); h.close();});
  const first = h.attempt(); await entered.promise; await new Promise(setImmediate);
  const refused = h.attempt(); await new Promise(setImmediate); busy(refused.response);
  assert.equal(h.calls.length, 1);
  held.resolve(); await first.done; await refused.done;
});

const row = id => [id, 'user', 'M', id, 'hero', 0, 0, 0, 1000000, 'NULL', 0, 1, 1, 'NULL'].join('\t');

test('real acquisition timeout cannot return a slot before the raw pool waiter settles', {timeout: 15_000}, async t => {
  const held = barrier(); let acquisitions = 0, queries = 0, releases = 0;
  const connection = {query: async () => {queries++; return [[row(1).split('\t')]];}, release() {releases++;}};
  t.mock.method(mysql, 'createPool', () => ({
    getConnection: () => ++acquisitions === 1 ? held.promise : Promise.resolve(connection), end: async () => {},
  }));
  t.mock.timers.enable({apis: ['setTimeout']});
  const db = createDashboardDatabase({acquireTimeoutMs: 5});
  const h = routeFixture({concurrency: '1', auth: statement => db.queryText(statement)});
  t.after(async () => {held.resolve(connection); await h.drain(); h.close(); await db.close();});
  const first = h.attempt(); await new Promise(setImmediate);
  assert.equal(acquisitions, 1);
  t.mock.timers.tick(5); await new Promise(setImmediate);
  const refused = h.attempt(); await new Promise(setImmediate); busy(refused.response);
  assert.equal(acquisitions, 1, 'expired acquire still owns admission until the driver settles');
  held.resolve(connection); await first.done; await refused.done;
  assert.equal(first.response.statusCode, 400);
  assert.equal(queries, 0, 'expired acquisition must never execute late SQL');
  assert.equal(releases, 1);
  const next = h.attempt(); await next.done;
  assert.equal(next.response.statusCode, 200);
  assert.equal(queries, 1);
});

test('N=1000 overlapping public route attempts start exactly C SQL, with no timer or waiting chain', {timeout: 15_000}, async t => {
  const held = barrier(); let cold = 0, timers = 0;
  const h = routeFixture({concurrency: '16', auth: () => held.promise, cache: async () => {cold++;}});
  const watch = createHook({init(_id, type) {if (type === 'Timeout') timers++;}});
  t.after(async () => {watch.disable(); held.resolve(''); await h.drain(); h.close();});
  watch.enable();
  const attempts = Array.from({length: 1000}, (_, i) => h.attempt(`/api/state-stream?delta=1&accountId=${i}`));
  await new Promise(setImmediate);
  watch.disable();
  assert.equal(h.calls.length, 16);
  assert.equal(cold, 0);
  assert.equal(timers, 0, 'preauth work creates no timer/poll loop');
  assert.equal(attempts.filter(a => a.response.statusCode === 0).length, 16);
  for (const a of attempts.slice(16)) {busy(a.response); await a.done;}
  held.resolve(''); await h.drain();
  assert.equal(h.calls.length, 16, 'refused work is not queued for later');
  t.diagnostic('attempts=1000 authSQL=16 preauthPending=16 refused=984 newTimers=0 coldCache=0 queuedLater=0');
});

for (const [concurrency, poolSize, expected, warning] of [
  [null, 8, 16, 0], [null, 3, 6, 0], ['1', 8, 1, 0], ['64', 8, 64, 0],
  ['0', 8, 16, 1], ['65', 8, 16, 1], ['banana', 8, 16, 1],
  ['1.5', 8, 16, 1], ['', 8, 16, 1],
]) test(`env ${String(concurrency)} pool ${poolSize}: public concurrency ${expected}, warning ${warning}`, {timeout: 15_000}, async t => {
  const held = barrier();
  const h = routeFixture({concurrency, poolSize, auth: () => held.promise});
  t.after(async () => {held.resolve(''); await h.drain(); h.close();});
  const attempts = Array.from({length: expected + 2}, () => h.attempt());
  await new Promise(setImmediate);
  assert.equal(h.calls.length, expected);
  for (const a of attempts.slice(expected)) busy(a.response);
  assert.equal(h.warnings.length, warning, 'invalid config warns once at startup, not per refusal');
});

for (const failure of ['throw', 'reject', 'unauthenticated', 'no-cookie'])
  test(`auth ${failure} returns its preauth slot`, {timeout: 15_000}, async t => {
    let calls = 0;
    const h = routeFixture({concurrency: '1', auth: () => {
      calls++;
      if (calls > 1 || failure === 'no-cookie') return row(calls);
      if (failure === 'throw') throw Error('auth failed');
      if (failure === 'reject') return Promise.reject(Error('auth failed'));
      return '';
    }});
    t.after(() => h.close());
    const failed = h.attempt(undefined, {token: failure === 'no-cookie' ? '' : 'ok'});
    await failed.done;
    assert.equal(failed.response.statusCode, ['no-cookie', 'unauthenticated'].includes(failure) ? 401 : 400);
    const next = h.attempt(); await next.done;
    assert.equal(next.response.statusCode, 200);
  });

test('successful SSE connections retain viewers but return preauth slots immediately', {timeout: 15_000}, async t => {
  const h = routeFixture({concurrency: '1'}); t.after(() => h.close());
  for (let i = 1; i <= 3; i++) {
    const a = h.attempt(); await a.done;
    assert.equal(a.response.statusCode, 200);
    assert.equal(h.broker.viewers.size, i, 'real broker long connections remain alive');
  }
  assert.equal(h.calls.length, 3);
  assert.equal(WEB_ADMISSION_REASONS.SSE_ADMISSION_BUSY.http, 503);
});

for (const event of ['close', 'error']) test(`client ${event} during cold cache cannot subscribe and returns slot on completion`, {timeout: 15_000}, async t => {
  const held = barrier(), entered = barrier();
  const h = routeFixture({concurrency: '1', cache: () => {entered.resolve(); return held.promise;}});
  t.after(async () => {held.resolve(); await h.drain(); h.close();});
  const first = h.attempt(); await entered.promise;
  first.request.socket.destroyed = true; first.response.destroyed = true;
  first.response.on('error', () => {}); first.response.emit(event, Error('disconnect'));
  const refused = h.attempt(); await new Promise(setImmediate); busy(refused.response); await refused.done;
  held.resolve(); await first.done;
  assert.equal(h.broker.viewers.size, 0);
  const next = h.attempt(); await next.done; assert.equal(next.response.statusCode, 200);
});

// state-sse.mjs subscribe() now refuses a closed request itself (#490), so only combat-stream, whose broker has
// no such guard, still depends on the route-level disconnect check after sessionAccount returns.
const combatPath = '/api/combat-stream?viewer=viewer-1&interest=' + ObservationInterest.COMBAT_PAGE;
for (const event of ['close', 'error']) test(`client ${event} after cold cache returns cannot write presence or subscribe combat-stream`, {timeout: 15_000}, async t => {
  const held = barrier(), entered = barrier(); let hold = false;
  // C=2 so a leaked slot fails the final assertion quickly instead of hanging the held attempt.
  const h = routeFixture({concurrency: '2', cache: () => hold ? (entered.resolve(), held.promise) : undefined});
  t.after(async () => {held.resolve(); await h.drain(); h.close();});
  const live = h.attempt(combatPath); await live.done;
  assert.deepEqual([h.combat.presence, h.combat.subscribed], [['viewer-1'], ['viewer-1']], 'a connected client does subscribe');
  hold = true;
  const first = h.attempt(combatPath); await entered.promise;
  first.request.socket.destroyed = true; first.response.destroyed = true;
  first.response.on('error', () => {}); first.response.emit(event, Error('disconnect'));
  held.resolve(); await first.done;
  assert.deepEqual([h.combat.presence, h.combat.subscribed], [['viewer-1'], ['viewer-1']], 'disconnected request adds nothing');
  const next = h.attempt(); await next.done; assert.equal(next.response.statusCode, 200);
});

for (const closed of ['aborted', 'destroyed', 'writableEnded']) test(`broker admission after ${closed} cannot evict the live route holder`, {timeout: 15_000}, async t => {
  const h = routeFixture(); t.after(() => h.close());
  const token = 'preauth-live-holder';
  const live = h.attempt(`/api/state-stream?delta=1&token=${token}`); await live.done;
  assert.equal(live.response.statusCode, 200);
  assert.equal(h.broker.canWrite(1, token), true);
  const request = Object.assign(new EventEmitter(), {aborted: closed === 'aborted'});
  const response = Object.assign(new EventEmitter(), {
    destroyed: closed === 'destroyed', writableEnded: closed === 'writableEnded',
    writeHead() {}, write() {return true;}, end() {this.writableEnded = true;},
  });
  // Public broker boundary also covers disconnects after the route guard, while rollout settings await.
  const accepted = h.broker.subscribe({request, response, accountId: 1, characterId: 1,
    optIn: true, token: 'preauth-closed-replacement'});
  assert.equal(accepted, false);
  assert.equal(h.broker.canWrite(1, token), true, 'closed replacement must preserve the live holder');
});

test('ordinary session reads do not consume connect slots', {timeout: 15_000}, async t => {
  const held = barrier(); const h = routeFixture({concurrency: '1', auth: () => held.promise});
  t.after(async () => {held.resolve(''); await h.drain(); h.close();});
  h.attempt(); await new Promise(setImmediate);
  const read = h.attempt('/api/session'); await read.done;
  assert.equal(read.response.statusCode, 200);
  assert.equal(h.calls.length, 1);
});

test('real HTTP client abort during SELECT cannot create a late SSE and does not strand admission', {timeout: 15_000}, async t => {
  const held = barrier(), entered = barrier(); let sqlCalls = 0;
  const h = routeFixture({concurrency: '1', auth: () => {entered.resolve(); return ++sqlCalls === 1 ? held.promise : row(sqlCalls);}});
  const server = createServer((req, res) => {void h.run(req, res);});
  t.after(async () => {held.resolve(''); await h.drain(); h.close(); server.closeAllConnections(); await new Promise(done => server.close(done));});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const options = {host: '127.0.0.1', port: server.address().port, path: '/api/state-stream?delta=1', headers: {cookie: 'ro_session=ok'}};
  const client = httpRequest(options); client.on('error', () => {}); client.end();
  await entered.promise;
  const closed = once(h.requests[0].response, 'close');
  client.destroy(); await closed;
  held.resolve(row(1)); await h.drain();
  assert.equal(h.broker.viewers.size, 0);
  const response = await new Promise((done, fail) => {const req = httpRequest(options, done); req.on('error', fail); req.end();});
  assert.equal(response.statusCode, 200);
  response.destroy();
});
