// G8L-211 fix8: actual four service POST wrappers + submit paths, offline only.
// Fake timers advance transport deadlines, never Native/gameplay time. No sleeps,
// runtime, DB, network, retries, or source-code substitute of the tested wrappers.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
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
function rig(Ctor, fetchImpl, results = null) {
  const saved = {fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout};
  let serial = 0;
  const tasks = new Map(), requests = [], events = [], values = new Map();
  globalThis.setTimeout = (fn, ms) => {tasks.set(++serial, {fn, ms}); return serial;};
  globalThis.clearTimeout = token => tasks.delete(token);
  globalThis.fetch = (url, options = {}) => {requests.push({url, options}); return fetchImpl(url, options);};
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
  const controller = new Ctor({storage, results, newId: () => id, update: (...args) => events.push(args)});
  return {controller, tasks, requests, events, values,
    expire() {for (const [key, task] of [...tasks]) {tasks.delete(key); task.fn();}},
    restore() {controller.detach(); Object.assign(globalThis, saved);},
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
        } else {
          // W2 fix9 decision: only unknown acceptance gets two same-ID resends.
          // Advance each transport deadline and each bounded exponential backoff.
          for (let step = 0; step < 5; step++) {h.expire(); await flush();}
        }
        await flush();
        assert.equal(state.done, true, 'submit must release on transport deadline or close');
        assert.equal(state.value, true); assert.equal(h.controller.busy, false);
        assert.equal(h.controller.pending, pending, 'deadline/cancel cannot roll back an already sent command');
        assert.equal(h.values.get(key), stored, 'exact original intent remains recoverable');
        assert.equal(h.requests.length, count + (detach ? 0 : 2), 'only unknown acceptance resends twice; cancellation never retries');
        assert.ok(h.requests.slice(count).every(row => row.options.method === 'POST' && row.options.body === post.options.body), 'resends preserve the entire exact command payload');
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
        assert.equal(h.requests.length, count + (detach ? 0 : 2)); assert.equal(h.tasks.size, 0);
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

// ---- POST deadline keeps the original command observed (real state-delta bus + CommandTracking) ----
// Bus timers are separate from the transport timers of rig(): fireBus() is the observer's own deadline, expire() the POST's.
function busHarness() {
  const timers = new Map(); let serial = 0;
  const ctx = {AbortController, console, setTimeout, clearTimeout}; ctx.globalThis = ctx;
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), ctx);
  const bus = ctx.StateDelta.createCommandBus({setTimer: (fn, ms) => {const n = ++serial; timers.set(n, {fn, ms}); return n;}, clearTimer: n => timers.delete(n)});
  return {bus, timers, fireBus() {for (const [n, t] of [...timers]) {timers.delete(n); t.fn();}}};
}
const stalledPost = (phase, late, snapshotRef) => (_url, options) => options.method === 'POST'
  ? phase === 'headers' ? late.promise : Promise.resolve({ok: true, status: 202, json: () => late.promise})
  : Promise.resolve(reply(snapshotRef()));
const commandRow = (post, status, reasonCode = null) => ({commandId: id, charId: 7, action: JSON.parse(post.options.body).action, status, reasonCode});
const getsAfter = (h, post) => h.requests.slice(h.requests.indexOf(post) + 1);

for (const [name, Ctor, key] of specs) {
  for (const phase of ['headers', 'body']) {
    test(`${name} POST ${phase} deadline: original id still awaits push; late Native REJECTED clears pending without extra GET`, async () => {
      const late = deferred(), b = busHarness(); let snapshot;
      const h = rig(Ctor, stalledPost(phase, late, () => snapshot), b.bus);
      try {
        const setup = setupSubmit(name, h.controller); snapshot = setup.snapshot;
        setup.submit(); await flush();
        const post = h.requests.find(row => row.options.method === 'POST');
        assert.ok(post, 'POST reached the real wrapper');
        h.expire(); await flush();                                   // transport deadline (headers/body)
        assert.deepEqual(Array.from(b.bus.pending()), [id], 'the original id must still be observed on the push bus after the POST deadline');
        assert.equal(JSON.parse(h.values.get(key)).commandId, id);
        assert.equal(getsAfter(h, post).length, 0, 'no GET (neither command row nor whole package) while waiting');
        assert.equal(b.bus.latest(id), null, 'a synthetic QUEUED first row only means still waiting; nothing terminal is fabricated');
        assert.ok(!['CONFIRMED', 'REJECTED', 'CLOSED'].includes(h.controller.state), `non-terminal while waiting, got ${h.controller.state}`);
        b.fireBus(); await flush();                                  // the observer's own deadline: feedback only
        assert.deepEqual(Array.from(b.bus.pending()), [id], 'observer deadline must not stop listening');
        assert.equal(JSON.parse(h.values.get(key)).commandId, id);
        assert.ok(!['CONFIRMED', 'REJECTED', 'CLOSED'].includes(h.controller.state));
        assert.equal(getsAfter(h, post).length, 0);
        b.bus.deliver({command: commandRow(post, 'REJECTED', 'LATE_NATIVE_REJECT')}); await flush();
        assert.equal(h.controller.state, 'REJECTED', 'late Native REJECTED reaches the original id');
        assert.equal(h.values.has(key), false, 'pending intent cleared');
        assert.equal(h.controller.pending, null);
        assert.deepEqual(Array.from(b.bus.pending()), []);
        const reads = getsAfter(h, post);
        if (name === 'kafra') assert.ok(reads.length <= 1 && reads.every(row => row.url === '/api/kafra'), 'only the single authoritative terminal readback is allowed');
        else assert.equal(reads.length, 0, 'no extra GET after the terminal push');
        assert.equal(h.requests.filter(row => row.options.method === 'POST').length, 1, 'never resent');
        late.resolve(phase === 'headers' ? reply({command: commandRow(post, 'CONFIRMED')}, 202) : {command: commandRow(post, 'CONFIRMED')}); await flush();
        assert.equal(h.controller.state, 'REJECTED', 'late HTTP body cannot overwrite the pushed terminal state');
      } finally {h.restore();}
    });
    test(`${name} POST ${phase} deadline then detach: observer cancelled, intent id kept, later push inert`, async () => {
      const late = deferred(), b = busHarness(); let snapshot;
      const h = rig(Ctor, stalledPost(phase, late, () => snapshot), b.bus);
      try {
        const setup = setupSubmit(name, h.controller); snapshot = setup.snapshot;
        setup.submit(); await flush();
        const post = h.requests.find(row => row.options.method === 'POST');
        h.expire(); await flush();
        assert.deepEqual(Array.from(b.bus.pending()), [id], 'precondition: observer exists after the POST deadline');
        h.controller.detach(); await flush();
        assert.deepEqual(Array.from(b.bus.pending()), [], 'detach must cancel the observer immediately');
        assert.equal(JSON.parse(h.values.get(key)).commandId, id, 'intent id retained for the next generation');
        const count = h.requests.length, events = h.events.length;
        b.bus.deliver({command: commandRow(post, 'REJECTED', 'AFTER_DETACH')}); await flush();
        assert.equal(JSON.parse(h.values.get(key)).commandId, id, 'old generation cannot clear the retained intent');
        assert.equal(h.requests.length, count); assert.equal(h.events.length, events);
      } finally {h.restore();}
    });
    test(`${name} existing follow path accepts a synthetic QUEUED first (POST ok, no GET), only waits for the authoritative push`, async () => {
      const b = busHarness(); let snapshot, post;
      const h = rig(Ctor, (_url, options) => options.method === 'POST'
        ? Promise.resolve(reply({command: commandRow({options}, 'QUEUED')}, 202)) : Promise.resolve(reply(snapshot)), b.bus);
      try {
        const setup = setupSubmit(name, h.controller); snapshot = setup.snapshot;
        setup.submit(); await flush();
        post = h.requests.find(row => row.options.method === 'POST');
        assert.deepEqual(Array.from(b.bus.pending()), [id]); assert.equal(getsAfter(h, post).length, 0);
        assert.ok(!['CONFIRMED', 'REJECTED', 'CLOSED'].includes(h.controller.state));
        b.bus.deliver({command: commandRow(post, 'REJECTED', 'NATIVE_REJECT')}); await flush();
        assert.equal(h.controller.state, 'REJECTED'); assert.equal(h.values.has(key), false);
        if (name !== 'kafra') assert.equal(getsAfter(h, post).length, 0);
      } finally {h.restore();}
    });
  }
}
