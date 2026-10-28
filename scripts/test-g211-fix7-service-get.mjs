// G8L-211 fix7: real default service GET transports, no network/runtime/sleeps.
import assert from 'node:assert/strict';
import test from 'node:test';
import {snapshot as kafraFixture, syntheticTransfer} from './kafra-test-data.mjs';
const base = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const {RefineController} = await import(new URL('refine-session.mjs', base));
const {CardSynthesisController} = await import(new URL('card-synthesis-session.mjs', base));
const {MerchantController} = await import(new URL('merchant-ui.mjs', base));
const {KafraController} = await import(new URL('kafra-ui.mjs', base));
const {WorldTreeServiceController} = await import(new URL('world-tree/core.mjs', base));
const flush = async () => { for (let i = 0; i < 15; i++) await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
const observe = promise => { const state = {done: false}; promise.then(value => Object.assign(state, {done: true, value}), error => Object.assign(state, {done: true, error})); return state; };
const reply = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
const id = '12345678-1234-4234-8234-123456789abc';
const pending = {commandId: id, charId: 7, accountId: 8, action: 'service_test', operation: 'BUY'};
const snapshot = {charId: 7, accountId: 8, consistent: true, revision: 1, shops: [], categories: [], contentVersion: 'v1'};
const specs = [
  ['refine', RefineController, c => c.read(), c => c.checkResult(), 'refine-pending-7'],
  ['card', CardSynthesisController, c => c.read(), c => c.checkResult(), 'card-synthesis-pending-7'],
  ['merchant', MerchantController, c => c.refresh(), c => c.checkResult(), 'merchant-pending-7'],
  ['kafra', KafraController, c => c.readback(), c => c.check(), 'kafra-pending-7'],
  ['world', WorldTreeServiceController, c => c.read(), c => c.checkResult(), 'world-tree-pending-test-7'],
];
function rig(Ctor, fetchImpl) {
  const saved = {fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, AbortController: globalThis.AbortController};
  let serial = 0; const tasks = new Map(), requests = [], controllers = [], events = [], values = new Map();
  globalThis.setTimeout = (fn, ms) => { tasks.set(++serial, {fn, ms}); return serial; };
  globalThis.clearTimeout = token => tasks.delete(token);
  globalThis.AbortController = class extends saved.AbortController { constructor() { super(); controllers.push(this); } };
  globalThis.fetch = (url, options = {}) => { requests.push({url, options}); return fetchImpl(url, options); };
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
  const controller = new Ctor({storage, results: null, service: {kind: 'TEST', serviceId: 'test'}, handler: {HANDLER: {action: 'service_test'}}, update: (...args) => events.push(args)});
  return {controller, tasks, requests, controllers, events, values,
    expire() { for (const [key, task] of [...tasks]) { tasks.delete(key); task.fn(); } },
    restore() { Object.assign(globalThis, saved); },
  };
}
for (const [name, Ctor, read, check, key] of specs) {
  for (const phase of ['fetch', 'body']) test(`${name} default GET ${phase} deadline settles despite ignored abort`, async () => {
    const late = deferred(); const h = rig(Ctor, () => phase === 'fetch' ? late.promise : Promise.resolve({ok: true, status: 200, json: () => late.promise}));
    try {
      const state = observe(h.controller.request('/api/test')); await flush();
      assert.equal(h.tasks.size, 1, 'default GET must arm one finite deadline');
      assert.equal([...h.tasks.values()][0].ms, 12000, 'shared GET deadline is 12 seconds');
      h.expire(); await flush();
      assert.equal(state.done, true, 'deadline must settle even if fetch/json ignores AbortSignal');
      assert.equal(state.error?.code, 'READ_TIMEOUT');
      assert.equal(state.error?.message, '讀取逾時，請手動重新讀取');
      assert.equal(h.requests[0].options.signal.aborted, true, 'actual fetch receives aborted controller signal');
      assert.equal(h.tasks.size, 0); assert.equal(h.requests.length, 1, 'no automatic reread');
      late.resolve(phase === 'fetch' ? reply({late: true}) : {late: true}); await flush();
      assert.equal(state.error?.code, 'READ_TIMEOUT', 'late completion cannot reverse deadline outcome');
    } finally { h.restore(); }
  });
  for (const phase of ['fetch', 'body']) test(`${name} actual ${phase} read cancels on detach; same-character manual read is fresh`, async () => {
    const late = deferred(); let count = 0;
    const h = rig(Ctor, () => ++count === 1 ? phase === 'fetch' ? late.promise : Promise.resolve({ok: true, status: 200, json: () => late.promise}) : Promise.resolve(reply({...snapshot, manual: true})));
    try {
      const state = observe(read(h.controller)); await flush(); const old = h.controller.waitAbort.signal;
      h.controller.detach(); await flush();
      assert.equal(state.done, true, 'scope cancellation must settle an abort-ignoring GET immediately');
      assert.equal(old.aborted, true); assert.equal(h.requests[0].options.signal.aborted, true);
      assert.equal(h.events.length, name === 'merchant' ? 1 : 0, 'cancelled old scope never emits an error');
      assert.equal(h.tasks.size, 0); assert.equal(h.controller.snapshot, null);
      await read(h.controller); assert.equal(h.controller.snapshot.manual, true);
      assert.equal(h.requests.length, 2, 'only explicit manual reopen reads again');
      late.resolve(phase === 'fetch' ? reply({...snapshot, manual: false, charId: 999}) : {...snapshot, manual: false, charId: 999}); await flush();
      assert.equal(h.controller.snapshot.charId, 7); assert.equal(h.controller.snapshot.manual, true);
      assert.equal(h.tasks.size, 0);
    } finally { h.restore(); }
  });
  test(`${name} command GET timeout preserves original pending and allows manual check`, async () => {
    let count = 0; const h = rig(Ctor, () => ++count === 1 ? new Promise(() => {}) : Promise.resolve(reply({command: {commandId: id, action: pending.action, status: 'REJECTED', reasonCode: 'TEST_REJECTED'}})));
    try {
      h.controller.pending = {...pending}; h.controller.snapshot = {...snapshot}; h.values.set(key, JSON.stringify(pending));
      const state = observe(check(h.controller)); await flush(); h.expire(); await flush();
      assert.equal(state.done, true, 'command read timeout must release busy/checking');
      assert.equal(h.controller.pending.commandId, id); assert.equal(JSON.parse(h.values.get(key)).commandId, id);
      assert.equal(h.controller.busy, false); assert.equal(!!h.controller.checking, false);
      assert.equal(h.requests.length, 1, 'timeout must not trigger a fallback read or POST');
      assert.equal(h.tasks.size, 0); assert.ok(h.events.some(event => event.includes('讀取逾時，請手動重新讀取')));
      await check(h.controller);
      assert.equal(h.requests[1].url, h.requests[0].url, 'explicit check reads the same original command');
      assert.equal(h.requests.length, 2, 'a rejected result needs no projection readback');
      assert.ok(h.requests.every(request => !request.options.method || request.options.method === 'GET'), 'no POST retransmission');
    } finally { h.restore(); }
  });
  for (const phase of ['fetch', 'body']) test(`${name} command ${phase} GET detaches without late pending deletion or error writes`, async () => {
    const late = deferred(); const h = rig(Ctor, () => phase === 'fetch' ? late.promise : Promise.resolve({ok: true, status: 200, json: () => late.promise}));
    try {
      h.controller.pending = {...pending}; h.controller.snapshot = {...snapshot}; h.values.set(key, JSON.stringify(pending));
      const state = observe(check(h.controller)); await flush(); const eventCount = h.events.length;
      h.controller.detach(); await flush();
      assert.equal(state.done, true, 'command GET must release on close without waiting for deadline');
      assert.equal(h.requests[0].options.signal.aborted, true); assert.equal(h.tasks.size, 0);
      assert.equal(h.controller.pending.commandId, id); assert.equal(h.events.length, eventCount);
      const data = {command: {...pending, status: 'REJECTED'}};
      late.resolve(phase === 'fetch' ? reply(data) : data); await flush();
      assert.equal(h.controller.pending.commandId, id); assert.equal(JSON.parse(h.values.get(key)).commandId, id);
      assert.equal(h.events.length, eventCount); assert.equal(h.requests.length, 1);
    } finally { h.restore(); }
  });
  test(`${name} POST ${name === 'world' ? 'remains unbounded and has no scope/read deadline' : 'is bounded by the shared 12s request deadline'}`, async () => {
    const late = deferred(); const h = rig(Ctor, () => late.promise);
    try {
      const state = observe(h.controller.request('/commands', {method: 'POST', body: 'same-intent'})); await flush();
      if (name === 'world') {
        assert.equal(h.tasks.size, 0); assert.equal(h.requests[0].options.signal, undefined);
      } else {
        assert.equal(h.tasks.size, 1); assert.ok(h.requests[0].options.signal);
      }
      assert.equal(state.done, false); assert.equal(h.requests[0].options.body, 'same-intent');
      late.resolve(reply({accepted: true})); await flush(); assert.equal(state.value.accepted, true);
      assert.equal(h.requests.length, 1);
    } finally { h.restore(); }
  });
  test(`${name} existing HTTP error envelope and success survive GET helper`, async () => {
    let count = 0; const h = rig(Ctor, () => Promise.resolve(reply(++count === 1 ? {error: 'EXISTING_ERROR', code: 'DO_NOT_REMAP'} : {fresh: true}, count === 1 ? 409 : 200)));
    try {
      await assert.rejects(h.controller.request('/api/test'), error => error.status === 409 && error.message === 'EXISTING_ERROR');
      assert.deepEqual(await h.controller.request('/api/test'), {fresh: true}); assert.equal(h.tasks.size, 0);
      assert.equal(h.requests[0].options.credentials, 'same-origin');
      if (['refine', 'card', 'world'].includes(name)) assert.equal(h.requests[0].options.cache, 'no-store');
    } finally { h.restore(); }
  });
}

for (const confirmed of [false, true]) test(`kafra submit ${confirmed ? 'confirmed readback' : 'accepted command GET'} timeout never starts fallback GET`, async () => {
  const initial = kafraFixture();
  const h = rig(KafraController, (url, options) => {
    if (options.method !== 'POST') return new Promise(() => {});
    if (!confirmed) return Promise.resolve(reply({}));
    const intent = JSON.parse(options.body), {receipt} = syntheticTransfer(initial, intent);
    return Promise.resolve(reply({command: {commandId: id, action: intent.action, status: 'CONFIRMED', resultingRevision: receipt.resultingRevision, receipt}}));
  });
  try {
    h.controller.newId = () => id; h.controller.snapshot = initial;
    const state = observe(h.controller.submit(initial.inventory[1], 'DEPOSIT', 2)); await flush();
    assert.equal(h.requests.length, 2); assert.equal(h.requests[0].options.method, 'POST');
    assert.equal(h.requests[1].url, confirmed ? '/api/kafra' : `/api/ro/agents/7/ownership/commands/${id}`);
    h.expire(); await flush();
    assert.equal(h.requests.length, 2, 'submit timeout must not issue a third request');
    assert.equal(state.done, true); assert.equal(state.value, true); assert.equal(h.controller.busy, false);
    assert.equal(h.controller.pending.commandId, id); assert.equal(JSON.parse(h.values.get('kafra-pending-7')).commandId, id);
    assert.equal(h.controller.state, 'UNCERTAIN'); assert.equal(h.controller.detail, '讀取逾時，請手動重新讀取');
    assert.equal(h.tasks.size, 0);
  } finally { h.restore(); }
});

test('merchant category read is bounded, leaves no inflight cache and can be manually retried', async () => {
  const h = rig(MerchantController, () => new Promise(() => {}));
  try {
    h.controller.scopeKey = 'test'; h.controller.snapshot = {...snapshot, categories: [{id: 'popular'}], catalogScope: {npcName: 'npc', targetMap: 'map'}, shops: [{buy: []}]};
    const state = observe(h.controller.selectCategory('popular')); await flush(); h.expire(); await flush();
    assert.equal(state.done, true); assert.equal(state.value, false); assert.equal(h.controller.categoryLoading, false);
    assert.equal(h.controller.inflight.size, 0); assert.equal(h.controller.cache.size, 0);
    assert.equal(h.controller.categoryError, '讀取逾時，請手動重新讀取'); assert.equal(h.requests.length, 1);
    const next = observe(h.controller.selectCategory('popular')); await flush(); assert.equal(h.requests.length, 2);
    h.controller.detach(); await flush(); assert.equal(next.done, true); assert.equal(h.tasks.size, 0);
  } finally { h.restore(); }
});

for (const close of [false, true]) test(`merchant confirmed receipt completes without a state read ${close ? 'before close' : 'before the read deadline'}`, async () => {
  const h = rig(MerchantController, () => new Promise(() => {}));
  try {
    h.controller.pending = {...pending}; h.controller.snapshot = {...snapshot}; h.values.set('merchant-pending-7', JSON.stringify(pending));
    const receipt = {commandId: id, npcName: 'ToolDealer', targetMap: 'prontera', operation: 'BUY',
      itemId: 501, inventoryIndex: -1, quantity: 1, unitPrice: 50, totalAmount: 50, zenyBefore: 1000,
      zenyAfter: 950, inventoryGenerationBefore: 10, inventoryGenerationAfter: 11, resultingRevision: 21, status: 'CONFIRMED'};
    const state = observe(h.controller.checkResult({commandId: id, action: 'service_shop_buy', status: 'CONFIRMED', receipt}));
    await flush(); assert.equal(state.done, true); assert.equal(h.requests.length, 0);
    assert.equal(h.controller.state, 'CONFIRMED'); assert.equal(h.controller.pending, null);
    assert.equal(h.values.has('merchant-pending-7'), false); const eventCount = h.events.length;
    if (close) h.controller.detach(); else h.expire(); await flush();
    assert.equal(h.tasks.size, 0); assert.equal(h.requests.length, 0);
    assert.equal(h.controller.state, 'CONFIRMED'); assert.equal(h.controller.pending, null);
    assert.equal(h.events.length, eventCount); assert.deepEqual(h.controller.detail, receipt);
  } finally { h.restore(); }
});

test('merchant malformed JSON keeps legacy empty-body fallback; other services still reject', async () => {
  for (const [name, Ctor] of specs) {
    const h = rig(Ctor, () => Promise.resolve({ok: false, status: 503, json: async () => {throw new SyntaxError('bad json');}}));
    try {
      await assert.rejects(h.controller.request('/api/test'), error => name === 'merchant' ? error.status === 503 && error.message === 'HTTP 503' : error instanceof SyntaxError);
      assert.equal(h.tasks.size, 0);
    } finally { h.restore(); }
  }
});
