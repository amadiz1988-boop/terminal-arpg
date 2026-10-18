// G8L-211 fix8: actual four service POST wrappers + submit paths, offline only.
// Fake timers advance transport deadlines, never Native/gameplay time. No sleeps,
// runtime, DB, network, retries, or source-code substitute of the tested wrappers.
import assert from 'node:assert/strict';
import test from 'node:test';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {snapshot as kafraSnapshot} from './kafra-test-data.mjs';
import {refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {input as refineInput} from './fixtures/refine.mjs';

const id = '11111111-2222-4333-8444-555555555555';
const specs = [
  ['kafra', KafraController, 'kafra-pending-7'],
  ['merchant', MerchantController, 'merchant-pending-7'],
  ['refine', RefineController, 'refine-pending-7'],
  ['card', CardSynthesisController, 'card-synthesis-pending-7'],
];
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const observe = promise => {
  const state = {done: false};
  promise.then(value => Object.assign(state, {done: true, value}), error => Object.assign(state, {done: true, error}));
  return state;
};
const reply = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
function rig(Ctor, fetchImpl) {
  const saved = {fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout};
  let serial = 0;
  const tasks = new Map(), requests = [], events = [], values = new Map();
  globalThis.setTimeout = (fn, ms) => {tasks.set(++serial, {fn, ms}); return serial;};
  globalThis.clearTimeout = token => tasks.delete(token);
  globalThis.fetch = (url, options = {}) => {requests.push({url, options}); return fetchImpl(url, options);};
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
  const controller = new Ctor({storage, results: null, newId: () => id, update: (...args) => events.push(args)});
  return {controller, tasks, requests, events, values,
    expire() {for (const [key, task] of [...tasks]) {tasks.delete(key); task.fn();}},
    restore() {Object.assign(globalThis, saved);},
  };
}
function setupSubmit(name, c) {
  let snapshot, submit;
  if (name === 'kafra') {
    snapshot = kafraSnapshot();
    submit = () => c.submit(snapshot.inventory[1], 'DEPOSIT', 2);
  } else if (name === 'merchant') {
    const shop = {npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
      buy: [{itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000}], sell: []};
    snapshot = {charId: 7, accountId: 8, revision: 20, inventoryGeneration: 10,
      zeny: 1000, available: true, consistent: true, inventory: [], shops: [shop]};
    submit = () => c.submit(shop, shop.buy[0], 'BUY', 1);
  } else if (name === 'refine') {
    snapshot = refineSnapshot(refineInput());
    c.snapshot = snapshot; c.loadedAt = c.now();
    assert.equal(c.select(snapshot.items[0], snapshot.items[0].options[0], false, snapshot.services[0]), true);
    submit = () => c.submit({riskConfirmed: true});
  } else {
    snapshot = {charId: 7, accountId: 8, revision: 20, inventoryGeneration: 10,
      expiresInMs: 15000, zeny: 1000000, consistent: true, available: true,
      services: [{npcName: 'G8L_HubCardSynthesis', targetMap: 'g8l_hub'}],
      pools: [{name: 'BOSS', inputCount: 3, zenyCost: 100000}],
      holdings: [{inventoryIndex: 2, itemId: 4001, amount: 3, pool: 'BOSS', synthesisEligible: true}]};
    c.snapshot = snapshot;
    assert.equal(c.select('BOSS', [{inventoryIndex: 2, itemId: 4001, quantity: 3}], snapshot.services[0]), true);
    submit = () => c.submit();
  }
  c.snapshot = snapshot;
  return {snapshot, submit};
}
const assertUncertainText = text => {
  assert.equal(typeof text, 'string');
  assert.match(text, /結果.*(?:確認中|未定)|確認.*結果/, 'POST timeout is an unresolved result, not a read failure');
  assert.doesNotMatch(text, /REQUEST_TIMEOUT|CANCELLED|READ_TIMEOUT|遭拒絕|已失敗|手動重新讀取/);
};

for (const [name, Ctor, key] of specs) {
  for (const phase of ['headers', 'body']) {
    test(`${name} real POST ${phase} has one 12s deadline even when abort is ignored`, async () => {
      const late = deferred(), abort = new AbortController();
      const h = rig(Ctor, () => phase === 'headers' ? late.promise : Promise.resolve({ok: true, status: 202, json: () => late.promise}));
      try {
        const body = JSON.stringify({commandId: id, quantity: 3});
        const state = observe(h.controller.request('/commands', {method: 'POST', headers: {'Content-Type': 'application/json'}, body, signal: abort.signal}));
        await flush();
        assert.equal(h.tasks.size, 1, 'POST headers AND body must be bounded');
        assert.equal([...h.tasks.values()][0].ms, 12000);
        assert.equal(h.requests.length, 1); assert.equal(h.requests[0].options.method, 'POST');
        assert.equal(h.requests[0].options.credentials, 'same-origin');
        if (name === 'refine' || name === 'card') assert.equal(h.requests[0].options.cache, 'no-store');
        assert.equal(h.requests[0].options.body, body);
        assert.equal(h.requests[0].options.headers['Content-Type'], 'application/json');
        h.expire(); await flush();
        assert.equal(state.done, true, 'ignored abort cannot leave transport pending forever');
        assert.equal(state.error?.code, 'REQUEST_TIMEOUT'); assertUncertainText(state.error.message);
        assert.equal(h.requests[0].options.signal.aborted, true);
        assert.equal(h.tasks.size, 0); assert.equal(h.requests.length, 1, 'no timeout retry or fallback GET');
        late.resolve(phase === 'headers' ? reply({accepted: true}) : {accepted: true}); await flush();
        assert.equal(state.error.code, 'REQUEST_TIMEOUT'); assert.equal(h.requests.length, 1);
      } finally {h.restore();}
    });
    test(`${name} real POST ${phase} caller cancellation settles without waiting for deadline`, async () => {
      const late = deferred(), abort = new AbortController();
      const h = rig(Ctor, () => phase === 'headers' ? late.promise : Promise.resolve({ok: true, status: 202, json: () => late.promise}));
      try {
        const state = observe(h.controller.request('/commands', {method: 'POST', body: 'unchanged', signal: abort.signal}));
        await flush(); abort.abort(); await flush();
        assert.equal(state.done, true, 'caller cancellation settles even when fetch/body ignores abort');
        assert.equal(state.error?.code, 'CANCELLED'); assert.equal(h.tasks.size, 0);
        assert.equal(h.requests[0].options.signal.aborted, true); assert.equal(h.requests.length, 1);
        late.resolve(phase === 'headers' ? reply({late: true}) : {late: true}); await flush();
        assert.equal(state.error.code, 'CANCELLED'); assert.equal(h.requests.length, 1);
      } finally {h.restore();}
    });
    for (const detach of [false, true]) test(`${name} actual submit stalled POST ${phase}: ${detach ? 'detach suppresses old completion' : 'timeout keeps intent without reread'}`, async () => {
      const late = deferred(); let snapshot;
      const h = rig(Ctor, (_url, options) => options.method === 'POST'
        ? phase === 'headers' ? late.promise : Promise.resolve({ok: true, status: 202, json: () => late.promise})
        : Promise.resolve(reply(snapshot)));
      try {
        const setup = setupSubmit(name, h.controller); snapshot = setup.snapshot;
        const state = observe(setup.submit()); await flush();
        const postIndex = h.requests.findIndex(row => row.options.method === 'POST');
        assert.ok(postIndex >= 0, 'real selection/preflight must reach real default POST wrapper');
        assert.equal(postIndex, name === 'refine' || name === 'card' ? 1 : 0, 'preserve existing preflight only');
        const post = h.requests[postIndex], count = h.requests.length, pending = h.controller.pending;
        const stored = h.values.get(key), eventCount = h.events.length;
        assert.equal(JSON.parse(post.options.body).commandId, id);
        assert.equal(JSON.parse(stored).commandId, id);
        if (detach) {
          h.controller.detach();
          h.controller.snapshot = {charId: 999, accountId: 998, marker: 'new-generation'};
          h.controller.state = 'READY'; h.controller.detail = 'new-generation';
        } else h.expire();
        await flush();
        assert.equal(state.done, true, 'submit must release on transport deadline or close');
        assert.equal(state.value, true); assert.equal(h.controller.busy, false);
        assert.equal(h.controller.pending, pending, 'deadline/cancel cannot roll back an already sent command');
        assert.equal(h.values.get(key), stored, 'exact original intent remains recoverable');
        assert.equal(h.requests.length, count, 'POST deadline/cancel cannot trigger GET or resend');
        assert.equal(h.tasks.size, 0); assert.equal(post.options.signal.aborted, true);
        if (detach) {
          assert.equal(h.events.length, eventCount, 'old request cannot emit into next generation');
          assert.equal(h.controller.state, 'READY'); assert.equal(h.controller.detail, 'new-generation');
        } else {
          assert.equal(h.controller.state, 'UNCERTAIN'); assertUncertainText(h.controller.detail);
        }
        const final = {command: {commandId: id, action: pending.action, status: 'REJECTED', reasonCode: 'LATE_RESULT'}};
        late.resolve(phase === 'headers' ? reply(final) : final); await flush();
        assert.equal(h.controller.pending, pending); assert.equal(h.values.get(key), stored);
        assert.equal(h.requests.length, count); assert.equal(h.tasks.size, 0);
        if (detach) {assert.equal(h.events.length, eventCount); assert.equal(h.controller.snapshot.marker, 'new-generation');}
        else assert.equal(h.controller.state, 'UNCERTAIN', 'late HTTP result must not revive expired side effects');
      } finally {h.restore();}
    });
  }
  test(`${name} POST success and authoritative HTTP refusal preserve existing envelope`, async () => {
    let count = 0;
    const h = rig(Ctor, () => Promise.resolve(++count === 1 ? reply({accepted: id}, 202) : reply({error: 'EXISTING_REJECTION'}, 422)));
    try {
      assert.deepEqual(await h.controller.request('/commands', {method: 'POST', body: 'same-intent'}), {accepted: id});
      await assert.rejects(h.controller.request('/commands', {method: 'POST', body: 'same-intent'}), error => error.status === 422 && error.message === 'EXISTING_REJECTION');
      assert.equal(h.tasks.size, 0); assert.equal(h.requests.length, 2);
    } finally {h.restore();}
  });
  test(`${name} POST malformed JSON retains existing merchant-only fallback`, async () => {
    const h = rig(Ctor, () => Promise.resolve({ok: false, status: 503, json: async () => {throw new SyntaxError('bad json');}}));
    try {
      await assert.rejects(h.controller.request('/commands', {method: 'POST'}), error => name === 'merchant'
        ? error.status === 503 && error.message === 'HTTP 503' : error instanceof SyntaxError);
      assert.equal(h.tasks.size, 0); assert.equal(h.requests.length, 1);
    } finally {h.restore();}
  });
}

// Isolate the forbidden catch branch independently of helper adoption: the prior
// Kafra catch excluded READ_TIMEOUT only, so REQUEST_TIMEOUT/CANCELLED issued GET.
for (const code of ['REQUEST_TIMEOUT', 'CANCELLED']) test(`kafra ${code} routing never invokes automatic readback or clears intent`, async () => {
  const h = rig(KafraController, () => {throw Error('unexpected network');});
  try {
    const setup = setupSubmit('kafra', h.controller), calls = [];
    h.controller.request = async (url, options) => {
      calls.push({url, options});
      if (options?.method === 'POST') throw Object.assign(Error('交易結果確認中'), {code});
      return setup.snapshot;
    };
    assert.equal(await setup.submit(), true);
    assert.equal(calls.length, 1, `${code} is not permission for a fallback GET`);
    assert.equal(calls[0].options.method, 'POST'); assert.equal(h.controller.state, 'UNCERTAIN');
    assert.equal(h.controller.busy, false); assert.equal(h.controller.pending.commandId, id);
    assert.equal(JSON.parse(h.values.get('kafra-pending-7')).commandId, id);
  } finally {h.restore();}
});
