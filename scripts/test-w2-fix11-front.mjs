// W2 fix11 (review10 M2/M3/m6/m7): the browser decides "refused" from one server field, `admission: 'refused'`,
// and the service-entry session clears its pending key on every definite refusal, including the same-ID replay.
// Real modules, injected transport/timers only; no runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
await import(new URL('command-tracking.js', root));
const { requestCommandResponseJson, requestCommandJson, commandAdmissionRefused } = await import(new URL('command-post.mjs', root));
const { ServiceEntrySession } = await import(new URL('service-entry-session.mjs', root));
const id = '11111111-2222-4333-8444-555555555555';
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };

// ---- M3: the field is the only signal ----------------------------------------------------------------------
test('M3: commandAdmissionRefused reads only the server field (no status or code list)', () => {
  const refused = data => commandAdmissionRefused(Object.assign(Error('x'), { status: 503, data }));
  assert.equal(refused({ admission: 'refused', code: 'INVENTORY_INDEX_UNAVAILABLE' }), true);
  assert.equal(refused({ admission: 'refused', code: 'SOMETHING_NEW_5XX' }), true, 'no code allow-list in the browser');
  assert.equal(commandAdmissionRefused(Object.assign(Error('x'), { status: 409, payload: { admission: 'refused' } })), true, 'payload spelling');
  for (const status of [400, 401, 403, 404, 409, 422, 429, 502, 503])
    assert.equal(commandAdmissionRefused(Object.assign(Error('x'), { status, data: { code: 'GACHA_DISABLED', error: 'x' } })), false, `${status} without the field claims nothing`);
  assert.equal(commandAdmissionRefused(Object.assign(Error('x'), { status: 409, acceptanceUnknown: true, data: { admission: 'refused' } })), false);
  assert.equal(commandAdmissionRefused(Object.assign(Error('x'), { status: 502, code: 'NON_JSON_RESPONSE' })), false);
  assert.equal(commandAdmissionRefused(Error('network')), false);
  assert.equal(commandAdmissionRefused(undefined), false);
});

const respond = (status, body, text = false) => new Response(text ? body : JSON.stringify(body), { status, headers: { 'content-type': text ? 'text/html' : 'application/json' } });
const quick = { setTimer: fn => { setImmediate(fn); return 1; }, clearTimer() {}, random: () => 0 };
function transport(...answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(init.headers);
    const next = answers[Math.min(calls.length, answers.length) - 1];
    if (next instanceof Error) throw next;
    return next();
  };
  return { fetchImpl, calls };
}
const post = (fetchImpl, decode) => requestCommandResponseJson(fetchImpl, '/api/item-action', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ commandId: id }), decode, ...quick });

for (const decode of ['json', 'text']) {
  test(`M3/m7 (${decode}): a resend answered with a server-refused body is a refusal, not unknown`, async () => {
    for (const [status, body] of [[409, { error: 'SUPPLY', code: 'SUPPLY_IN_PROGRESS', admission: 'refused' }],
      [503, { error: '背包資料尚未就緒，請稍後再試', code: 'INVENTORY_INDEX_UNAVAILABLE', admission: 'refused' }]]) {
      const t = transport(new TypeError('network'), () => respond(status, body));
      const received = await post(t.fetchImpl, decode);
      assert.equal(t.calls.length, 2); assert.equal(t.calls[1]['x-command-resend'], '1');
      assert.equal(received.response.status, status);
      assert.notEqual(received.acceptanceUnknown, true, `${status}: the server said nothing was stored`);
    }
  });
  test(`M3 (${decode}): a resend answered without the field stays unknown, even for a 4xx`, async () => {
    for (const status of [409, 429, 503]) {
      const t = transport(new TypeError('network'), () => respond(status, { error: 'x', code: 'stale_revision' }));
      assert.equal((await post(t.fetchImpl, decode)).acceptanceUnknown, true, String(status));
    }
  });
}

test('M3: a complete first-attempt 503 carrying the field ends the wait; a proxy 502 does not', async () => {
  const refusedFirst = await requestCommandJson(transport(() => respond(503, { error: 'x', admission: 'refused', code: 'ITEM_ACTION_ADMISSION_CAPACITY' })).fetchImpl,
    '/api/item-action', { method: 'POST', body: JSON.stringify({ commandId: id }), ...quick }).catch(error => error);
  assert.equal(refusedFirst.status, 503); assert.equal(commandAdmissionRefused(refusedFirst), true);
  const proxy = await requestCommandJson(transport(() => respond(502, '<html>bad gateway</html>', true)).fetchImpl,
    '/api/item-action', { method: 'POST', body: JSON.stringify({ commandId: id }), ...quick }).catch(error => error);
  // An HTML gateway page is not JSON: the transport treats it as a lost answer and the wait goes on.
  assert.equal(commandAdmissionRefused(proxy), false); assert.equal(proxy.acceptanceUnknown, true);
  const json502 = await requestCommandJson(transport(() => respond(502, { error: 'Bad Gateway' })).fetchImpl,
    '/api/item-action', { method: 'POST', body: JSON.stringify({ commandId: id }), ...quick }).catch(error => error);
  assert.equal(json502.status, 502); assert.equal(commandAdmissionRefused(json502), false);
});

// ---- M2: the service-entry session -------------------------------------------------------------------------
const storage = () => { const rows = new Map(); return { rows, getItem: k => rows.get(k) ?? null, setItem: (k, v) => rows.set(k, v), removeItem: k => rows.delete(k) }; };
function bus() {
  const c = { AbortController, setTimeout, clearTimeout }; c.globalThis = c;
  runInNewContext(readFileSync(new URL('state-delta.js', root), 'utf8'), c);
  return c.StateDelta.createCommandBus();
}
const owner = rev => ({ ownership: { charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: rev, agentMode: 'PERSISTENT_IDLE' } });
const http = (status, data, extra = {}) => Object.assign(Error(data?.error ?? `HTTP ${status}`), { status, code: data?.code ?? data?.error, payload: data, data, ...extra });
const refusedBody = (error, extra = {}) => ({ error, admission: 'refused', ...extra });
const pendingKey = 'service-entry-pending-7';
const pendingIntent = revision => JSON.stringify({ charId: 7, presentation: 'LOCAL', action: 'service_enter', commandId: id, expectedRevision: revision, serviceKind: 'KAFRA' });
async function enterTwice(request, { seed = false, kinds = ['KAFRA', 'MERCHANT'] } = {}) {
  globalThis.StateDelta = { commands: bus() };
  const store = storage(), events = [];
  if (seed) store.setItem(pendingKey, pendingIntent(4));
  const session = new ServiceEntrySession({ storage: store, newId: () => id, request, update: (state, detail) => events.push([state, detail]) });
  const results = [];
  for (const kind of kinds) { await session.enter(kind, 7, async () => 'ended'); results.push({ kind, keyAfter: store.getItem(pendingKey) !== null, last: events.at(-1) }); }
  return { store, events, results };
}

test('M2: a same-ID replay (after a 404 lookup) refused by the server clears the pending key', async () => {
  const calls = [];
  const request = (path, options = {}) => {
    calls.push([options.method ?? 'GET', path]);
    if (path.endsWith(`/commands/${id}`)) return Promise.reject(http(404, { error: 'not_found' }));
    if (options.method === 'POST') return Promise.reject(http(409, refusedBody('stale_revision')));
    return Promise.resolve(owner(5));
  };
  const { results, events } = await enterTwice(request, { seed: true });
  assert.equal(results[0].keyAfter, false, 'the refused replay stored nothing: the key must not outlive it');
  assert.deepEqual(results[0].last, ['ERROR', 'stale_revision']);
  assert.ok(calls.some(([method]) => method === 'POST'), 'the same-ID replay was attempted');
  assert.equal(events.some(e => e[0] === 'ERROR' && e[1] === 'SERVICE_PREVIOUS_ENTRY_PENDING'), false, 'another service is not blocked by the old key');
});

test('M2: a same-ID replay with an unknown answer (no field, or acceptanceUnknown) keeps the key and keeps waiting', async () => {
  for (const failure of [() => http(409, { error: 'stale_revision' }), () => http(409, refusedBody('stale_revision'), { acceptanceUnknown: true })]) {
    const request = (path, options = {}) => {
      if (path.endsWith(`/commands/${id}`)) return Promise.reject(http(404, { error: 'not_found' }));
      if (options.method === 'POST') return Promise.reject(failure());
      return Promise.resolve(owner(5));
    };
    globalThis.StateDelta = { commands: bus() };
    const store = storage(), events = [];
    store.setItem(pendingKey, pendingIntent(4));
    const session = new ServiceEntrySession({ storage: store, newId: () => id, request, update: (state, detail) => events.push([state, detail]) });
    const entering = session.enter('KAFRA', 7, async () => 'ended');
    await flush();
    assert.equal(store.getItem(pendingKey) !== null, true, 'the first copy may exist: keep the ID');
    assert.equal(events.at(-1)[0], 'CHECKING', 'and keep waiting for the pushed result');
    session.detach(); await entering;
  }
});

test('m6/D3: a first POST refused by the server (any status) clears the key; one without the field keeps it', async () => {
  for (const [status, body, cleared] of [
    [429, refusedBody('SERVICE_ENTRY_COOLDOWN', { code: 'SERVICE_ENTRY_COOLDOWN' }), true],
    [400, refusedBody('invalid_transition'), true], [404, refusedBody('not_found'), true], [409, refusedBody('stale_revision'), true],
    [503, refusedBody('SERVICE_ENTRY_ADMISSION_UNAVAILABLE'), true],
    [409, { error: 'stale_revision' }, false], [502, { error: 'bad gateway' }, false],
  ]) {
    const request = (path, options = {}) => path.endsWith('/ownership') ? Promise.resolve(owner(4)) : Promise.reject(http(status, body));
    globalThis.StateDelta = { commands: bus() };
    const store = storage(), events = [];
    const session = new ServiceEntrySession({ storage: store, newId: () => id, request, update: (state, detail) => events.push([state, detail]) });
    const entering = session.enter('KAFRA', 7, async () => 'ended');
    await flush();
    if (!cleared) { assert.equal(store.getItem(pendingKey) !== null, true, `${status}: unknown keeps the ID and keeps waiting`); session.detach(); }
    await entering;
    if (cleared) {
      assert.equal(store.getItem(pendingKey), null, `${status} with the field`);
      assert.equal(events.at(-1)[0], 'ERROR');
    }
  }
});

test('R5 chain closed: a refused first POST no longer poisons the next entry with a stale revision replay', async () => {
  let posts = 0;
  const request = (path, options = {}) => {
    if (path.endsWith('/ownership')) return Promise.resolve(owner(4 + posts));
    if (options.method === 'POST') { posts++; return Promise.reject(http(posts === 1 ? 429 : 409, refusedBody(posts === 1 ? 'SERVICE_ENTRY_COOLDOWN' : 'stale_revision'))); }
    return Promise.reject(http(404, { error: 'not_found' }));
  };
  const { results } = await enterTwice(request, { kinds: ['KAFRA', 'KAFRA', 'MERCHANT'] });
  assert.deepEqual(results.map(r => r.keyAfter), [false, false, false]);
  assert.equal(results.at(-1).last[1] === 'SERVICE_PREVIOUS_ENTRY_PENDING', false);
});

// ---- m4/m8: the resend backoff timer (new in fix9) ---------------------------------------------------------
test('m4/m8: resends are one-shot timers of 250*2^n*(1+rand/2) ms, at most two, and none after an HTTP answer', async () => {
  const DEADLINE = 99999; // the per-attempt transport deadline also uses the injected timer; tell the two apart
  for (const [random, expected] of [[0, [250, 500]], [0.5, [313, 625]], [1, [375, 750]]]) {
    const timers = [], cleared = [];
    const t = transport(new TypeError('a'), new TypeError('b'), new TypeError('c'), () => respond(202, { ok: true }));
    const error = await requestCommandResponseJson(t.fetchImpl, '/api/item-action', { method: 'POST', body: JSON.stringify({ commandId: id }), timeoutMs: DEADLINE,
      setTimer: (fn, ms) => { const handle = { ms }; timers.push(handle); if (ms !== DEADLINE) setImmediate(fn); return handle; }, clearTimer: handle => cleared.push(handle), random: () => random }).catch(e => e);
    const backoff = timers.filter(handle => handle.ms !== DEADLINE);
    assert.deepEqual(backoff.map(handle => handle.ms), expected, 'random=' + random);
    assert.equal(t.calls.length, 3, 'one original + two resends, never a fourth');
    assert.equal(error.acceptanceUnknown, true);
    for (const handle of backoff) assert.ok(cleared.includes(handle), 'every backoff timer is cleared');
    assert.deepEqual(t.calls.map(h => h?.['x-command-resend']), [undefined, '1', '1']);
  }
  const timers = [];
  const t = transport(() => respond(409, { error: 'x' }), () => respond(202, { ok: true }));
  const received = await requestCommandResponseJson(t.fetchImpl, '/api/item-action', { method: 'POST', body: JSON.stringify({ commandId: id }), timeoutMs: DEADLINE,
    setTimer: (fn, ms) => { timers.push(ms); return 1; }, clearTimer() {}, random: () => 0 });
  assert.equal(received.response.status, 409); assert.equal(t.calls.length, 1); assert.deepEqual(timers.filter(ms => ms !== DEADLINE), [], 'a received answer is never resent');
});
