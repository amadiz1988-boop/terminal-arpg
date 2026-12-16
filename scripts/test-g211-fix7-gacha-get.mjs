// G8L-211 fix7: real GET consumers, deterministic deadlines; no runtime/network/sleep.
import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createGachaClient, createGachaHub} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const helperUrl = new URL('http-read.mjs', dashboard);
const transport = existsSync(helperUrl) ? await import(helperUrl) : {};
const app = readFileSync(new URL('poc/gacha-v1/app.js', dashboard), 'utf8');
const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
const deferred = () => {let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b;}); return {promise, resolve, reject};};
const pending = {charId: 7, operation: 'redeem', body: {commandId: 'get-original', expectedRevision: 10}, uncertain: true};
const memory = () => {const values = new Map([['ghost-island.gacha.pending.v1', JSON.stringify(pending)]]); return {getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k)};};
function clock() {
  let id = 0; const tasks = new Map();
  return {tasks, setTimer: (fn, ms) => {tasks.set(++id, {fn, ms}); return id;}, clearTimer: i => tasks.delete(i),
    fire() {for (const [key, {fn}] of [...tasks]) {tasks.delete(key); fn();}}};
}
const reply = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
const observe = promise => {const state = {done: false}; promise.then(value => Object.assign(state, {done: true, value}), error => Object.assign(state, {done: true, error})); return state;};
const slice = (from, to) => {const start = app.indexOf(from); assert.ok(start >= 0, from); return app.slice(start, app.indexOf(to, start));};
function rig({page = 'gacha', onHub = false, request} = {}) {
  const timer = clock(), requests = [], listeners = new Map(), buttons = [], renderings = [];
  const entry = {charId: 7, accountId: 8, onHub, available: true, native: {admission: {service_gacha_redeem: true}}};
  const ctx = {AbortController, LIVE: true, liveEntry: entry, page, busy: false, revealOpen: false, servicePush: null,
    pools: {}, cardCatalog: null, redeemSnapshot: null, transactionMessage: '', client: createGachaClient({storage: memory(), request: (...args) => ctx.fetch(...args)}),
    fetch: (url, options) => {requests.push({url, options}); return request ? request(url, options) : Promise.resolve(reply({...entry, onHub: true}));},
    // The current product has no helper. This fallback is its existing unbounded GET, so pre-fail is an assertion, not import failure.
    readJson: (fetchImpl, url, options) => transport.readJson ? transport.readJson(fetchImpl, url, {...options, ...timer}) : fetchImpl(url, options).then(r => r.json()),
    connectServicePush: options => {ctx.pushOptions = options; return {stop() {ctx.stopped = true;}};},
    addEventListener: (name, fn) => listeners.set(name, fn), window: {addEventListener: (name, fn) => listeners.set(name, fn)},
    renderPages() {renderings.push(ctx.transactionMessage);}, wallet() {}, loadGachaPage: () => ctx.refreshEntry(),
    globalThis: {StateDelta: {automationReasonText: () => '暫時無法使用'}},
    el: (tag, cls, text) => {const node = {tag, textContent: text, append() {}}; buttons.push(node); return node;},
    $: () => ({})};
  ctx.gachaHub = createGachaHub({read: () => ctx.refreshEntry(), changed: () => {if (!ctx.disposed) renderings.push('hub');}});
  const scope = slice('let liveScope', 'async function refreshEntry(');
  runInNewContext(scope + '\n' + slice('async function refreshEntry(', 'async function settleLive(') + '\n' + slice('const closedReason =', 'const save =') + '\n' + slice('async function queryPending(', 'function renderPages()') + '\nthis.closedReason = closedReason;', ctx);
  ctx.gachaHub.adopt(entry);
  return {ctx, timer, requests, listeners, buttons, renderings,
    hide() {ctx.disposed = true; listeners.get('pagehide')();},
    retryButton() {ctx.pendingControls({append() {}}); return buttons.find(b => b.textContent === '重新讀取轉蛋狀態');}};
}

for (const phase of ['fetch', 'json']) test(`entry arrival ${phase} never settles: deadline aborts, exposes manual retry, no polling`, async () => {
  const stuck = deferred(); let attempts = 0;
  const h = rig({request: () => {attempts++; return phase === 'fetch' ? stuck.promise : Promise.resolve({ok: true, status: 200, json: () => stuck.promise});}});
  h.ctx.gachaHub.pushed('g8l_hub'); await flush();
  h.timer.fire(); await flush();
  assert.equal(h.ctx.gachaHub.recovery(), 'error', 'deadline must finish an arrival even when transport ignores abort');
  assert.equal(h.requests[0].options.signal.aborted, true, 'own AbortController aborts the actual GET');
  assert.equal(h.timer.tasks.size, 0); assert.match(h.ctx.closedReason('draw'), /讀取失敗/);
  const button = h.retryButton(); assert.ok(button, 'manual one-shot recovery must be present');
  for (let i = 0; i < 25; i++) h.ctx.gachaHub.pushed('g8l_hub'); await flush(); assert.equal(attempts, 1);
  const a = button.onclick(), b = button.onclick(); await flush(); assert.equal(attempts, 2, 'concurrent retry clicks coalesce');
  h.timer.fire(); await Promise.all([a,b]); assert.equal(h.ctx.gachaHub.recovery(), 'error'); assert.equal(attempts, 2);
  stuck.resolve(phase === 'fetch' ? reply({charId: 99, onHub: true}) : {charId: 99, onHub: true}); await flush();
  assert.equal(h.ctx.liveEntry.charId, 7, 'late transport must never mutate the current view');
});

for (const phase of ['fetch', 'json']) test(`kafra ${phase} never settles: failed read does not silently leave exchange loading`, async () => {
  const h = rig({page: 'exchange', onHub: true, request: url => url === '/api/gacha' ? Promise.resolve(reply({charId: 7, accountId: 8, onHub: true})) : phase === 'fetch' ? new Promise(() => {}) : Promise.resolve({ok: true, status: 200, json: () => new Promise(() => {})})});
  const state = observe(h.ctx.refreshEntry()); await flush(); h.timer.fire(); await flush();
  assert.equal(state.done, true, 'entire refresh must settle when kafra body never returns');
  assert.ok(state.error, 'do not present an unavailable readback as successful entry');
  assert.match(h.ctx.closedReason('redeem'), /讀取失敗/); assert.ok(h.retryButton());
  assert.equal(h.ctx.redeemSnapshot, null); assert.equal(h.timer.tasks.size, 0);
});

for (const action of ['hide', 'tab', 'close']) test(`${action} cancels in-flight GET immediately even if it ignores AbortSignal`, async () => {
  const h = rig({request: () => new Promise(() => {})}); const state = observe(h.ctx.refreshEntry()); await flush();
  if (action === 'hide') h.hide();
  if (action === 'tab') {
    const button = {dataset: {page: 'exchange'}}; h.ctx.document = {querySelectorAll: () => [button]};
    runInNewContext(slice("document.querySelectorAll('#pages button').forEach((b) => (b.onclick", '// LIVE reads'), h.ctx);
    button.onclick();
  }
  if (action === 'close') {
    const button = {}; h.ctx.$ = () => button; h.ctx.bgm = {pause() {}}; h.ctx.location = {assign() {}};
    runInNewContext(slice("$('#closeBtn').onclick", '\nNONEXISTENT'), h.ctx); button.onclick();
  }
  await flush(); assert.equal(state.done, true, 'cancel must settle independently of fetch');
  assert.equal(h.requests[0].options.signal.aborted, true); assert.equal(h.ctx.liveEntry.onHub, false);
  if (action !== 'tab') assert.equal(h.timer.tasks.size, 0);
  else {h.hide(); await flush(); assert.equal(h.timer.tasks.size, 0);}
});

test('arrival generations share an in-flight read without spawning duplicates', async () => {
  let reads = 0; const done = deferred();
  const hub = createGachaHub({read: () => {reads++; return done.promise;}});
  hub.adopt({onHub: false}); hub.pushed('g8l_hub'); await flush();
  hub.pushed('field'); hub.pushed('g8l_hub'); await flush();
  assert.equal(reads, 1, 'new arrival must share old bounded read; no automatic retry');
  done.reject(Error('network')); await flush(); assert.equal(hub.recovery(), 'error');
});

test('initial GET error and manual reread do not need a known map; concurrent refresh calls coalesce', async () => {
  const h = rig({request: () => new Promise(() => {})}); h.ctx.liveEntry = null;
  h.ctx.gachaHub = createGachaHub({read: () => h.ctx.refreshEntry()});
  const a = observe(h.ctx.refreshEntry()), b = observe(h.ctx.refreshEntry()); await flush(); assert.equal(h.requests.length, 1);
  h.timer.fire(); await flush(); assert.equal(a.done, true); assert.equal(b.done, true);
  assert.match(h.ctx.closedReason('draw'), /讀取失敗/); const button = h.retryButton(); assert.ok(button);
  const retry = button.onclick(); await flush(); assert.equal(h.requests.length, 2); h.hide(); await retry;
});

test('timed-out old body cannot overwrite successful manual recovery', async () => {
  const old = deferred(); let count = 0;
  const h = rig({request: url => ++count === 1 ? Promise.resolve({ok: true, status: 200, json: () => old.promise}) : Promise.resolve(reply(url === '/api/kafra' ? {charId: 7, accountId: 8, consistent: true} : {charId: 7, accountId: 8, onHub: true, available: true, recovered: true}))});
  h.ctx.gachaHub.pushed('g8l_hub'); await flush(); h.timer.fire(); await flush();
  const button = h.retryButton(); assert.ok(button); await button.onclick(); assert.equal(h.ctx.liveEntry.recovered, true);
  old.resolve({charId: 7, accountId: 8, onHub: true, recovered: false}); await flush();
  assert.equal(h.ctx.liveEntry.recovered, true); assert.equal(h.ctx.gachaHub.recovery(), null);
  assert.deepEqual(h.requests.map(r => r.url), ['/api/gacha', '/api/gacha', '/api/kafra']); assert.equal(count, 3);
});

for (const phase of ['fetch', 'json']) test(`client original command GET ${phase} has bounded lifetime and preserves unknown pending`, async () => {
  const timer = clock(), requests = [], controller = new AbortController();
  const client = createGachaClient({storage: memory(), request: (url, options) => {requests.push({url, options}); return phase === 'fetch' ? new Promise(() => {}) : Promise.resolve({ok: true, status: 200, json: () => new Promise(() => {})});}});
  const state = observe(client.readback(7, {signal: controller.signal, ...timer})); await flush(); timer.fire(); await flush();
  assert.equal(state.done, true, 'lookup must finish even when request/json ignores abort'); assert.ok(state.error);
  assert.equal(requests[0].options.signal.aborted, true); assert.equal(client.pending.body.commandId, 'get-original');
  assert.equal(client.pending.uncertain, true); assert.equal(requests.length, 1); assert.equal(timer.tasks.size, 0);
});

test('queryPending passes view scope cancellation to real client GET and releases busy', async () => {
  const h = rig({onHub: true, request: () => new Promise(() => {})});
  // Inject only deterministic timers; retain the production client's readback implementation and abort option.
  const original = h.ctx.client.readback.bind(h.ctx.client);
  h.ctx.client.readback = (charId, options) => original(charId, {...options, ...h.timer});
  const state = observe(h.ctx.queryPending()); await flush(); h.timer.fire(); await flush();
  assert.equal(state.done, true); assert.equal(h.ctx.busy, false); assert.match(h.ctx.transactionMessage, /讀取失敗/);
  assert.equal(h.ctx.client.pending.body.commandId, 'get-original'); assert.equal(h.requests.length, 1);
  const next = observe(h.ctx.queryPending()); await flush(); h.hide(); await flush();
  assert.equal(next.done, true); assert.equal(h.requests[1].options.signal.aborted, true); assert.equal(h.timer.tasks.size, 0);
});

// W2 contract (DECISIONS 2026-10-18 未知受理結案): a single 404 is never a terminal answer. The original id stays
// stored for the next C8 re-entry read, whether or not the intent was already marked uncertain.
test('a single 404 never clears the stored intent, uncertain or not; cancellation never clears it either', async () => {
  for (const uncertain of [false, true]) {
    const storage = memory(); storage.setItem('ghost-island.gacha.pending.v1', JSON.stringify({...pending, uncertain}));
    const client = createGachaClient({storage, request: async () => reply({error: 'command_not_found'}, 404)});
    await assert.rejects(client.readback(7), error => error.status === 404);
    assert.equal(client.pending?.body.commandId, pending.body.commandId, 'original id kept for the next recovery read');
    assert.ok(storage.getItem('ghost-island.gacha.pending.v1'), 'persisted intent survives a page reload');
  }
  const other = createGachaClient({storage: memory(), request: async () => reply({error: 'command_not_found'}, 404)});
  await assert.rejects(other.readback(7), error => error.status === 404); assert.ok(other.pending);
});

test('POST remains outside read transport: no read deadline, no automatic resend or false failure', async () => {
  const timer = clock(), requests = [];
  const client = createGachaClient({storage: memory(), request: (url, options) => {requests.push({url, options}); return new Promise(() => {});}});
  // Stored intent is uncertain: submit is blocked rather than converted to a GET/retry.
  await assert.rejects(client.submit('redeem', {charId: 7}, {}), /GACHA_RESULT_UNKNOWN/);
  assert.equal(requests.length, 0); assert.equal(timer.tasks.size, 0); assert.ok(client.pending);
  const storage = memory(); storage.setItem('ghost-island.gacha.pending.v1', JSON.stringify({...pending, uncertain: false}));
  const fresh = createGachaClient({storage, request: (url, options) => {requests.push({url, options}); return new Promise(() => {});}});
  const state = observe(fresh.submit('redeem', {charId: 7}, {})); await flush(); timer.fire(); await flush();
  assert.equal(state.done, false); assert.equal(requests.length, 1); assert.equal(requests[0].options.method, 'POST'); assert.ok(fresh.pending);
});

for (const phase of ['fetch', 'json']) test(`shared readResponseJson ${phase}: one deadline covers full response and preserves non-ok envelope`, async () => {
  assert.equal(typeof transport.readResponseJson, 'function', 'shared bounded GET helper must exist');
  const timer = clock(), requests = [];
  const state = observe(transport.readResponseJson((url, options) => {requests.push(options); return phase === 'fetch' ? new Promise(() => {}) : Promise.resolve({ok: true, json: () => new Promise(() => {})});}, '/api/example', {...timer}));
  await flush(); assert.equal(timer.tasks.size, 1); assert.equal([...timer.tasks.values()][0].ms, 12000);
  timer.fire(); await flush(); assert.equal(state.done, true); assert.equal(state.error.code, 'READ_TIMEOUT');
  assert.equal(requests[0].signal.aborted, true); assert.equal(timer.tasks.size, 0);
  const data = {command: {commandId: 'original', status: 'ACCEPTED'}, error: 'backend_not_ready'};
  const result = await transport.readResponseJson(async () => reply(data, 503), '/api/example', {...timer});
  assert.equal(result.response.status, 503); assert.deepEqual(result.data, data); assert.equal(timer.tasks.size, 0);
});

test('shared helper cancels before dispatch and removes parent abort listener/timer after settlement', async () => {
  assert.equal(typeof transport.readJson, 'function'); const timer = clock(), controller = new AbortController(); let calls = 0, adds = 0, removes = 0;
  const originalAdd = controller.signal.addEventListener.bind(controller.signal), originalRemove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (...args) => {adds++; originalAdd(...args);}; controller.signal.removeEventListener = (...args) => {removes++; originalRemove(...args);};
  assert.deepEqual(await transport.readJson(async () => reply({ok: true}), '/api/example', {...timer, signal: controller.signal}), {ok: true});
  assert.equal(adds, removes); assert.equal(timer.tasks.size, 0); controller.abort();
  await assert.rejects(transport.readJson(async () => {calls++; return reply({});}, '/api/example', {...timer, signal: controller.signal}), error => error.name === 'AbortError');
  assert.equal(calls, 0); assert.equal(timer.tasks.size, 0);
});

test('shared helper keeps HTTP error data, rejects malformed json, and never accepts a write method', async () => {
  assert.equal(typeof transport.readJson, 'function'); const timer = clock(); const data = {error: 'command_not_found', command: {status: 'UNCERTAIN'}};
  await assert.rejects(transport.readJson(async () => reply(data, 404), '/api/example', {...timer}), error => error.status === 404 && error.data === data);
  await assert.rejects(transport.readJson(async () => ({ok: true, json() {throw Error('bad json');}}), '/api/example', {...timer}), /bad json/);
  let calls = 0; await assert.rejects(transport.readJson(async () => {calls++; return reply({});}, '/api/example', {...timer, method: 'POST'}));
  assert.equal(calls, 0); assert.equal(timer.tasks.size, 0);
});

function bootstrapRig(request) {
  const h = rig({onHub: true, request});
  h.ctx.client = {pending: null}; h.ctx.SRC = {gods: '/gods/', exchange: '/exchange/'};
  h.ctx.params = new URLSearchParams(); h.ctx.tick = () => {h.ticks = (h.ticks || 0) + 1;};
  h.ctx.window.roAssetResolver = {load: () => new Promise(() => {})};
  h.ctx.$ = () => ({replaceChildren(...nodes) {h.pageNodes = nodes;}});
  h.ctx.renderPages = () => h.ctx.pendingControls({append(...nodes) {h.pageNodes = nodes;}});
  runInNewContext(slice('const unavailablePage =', '// ---------- World Tree music'), h.ctx);
  return h;
}
for (const target of ['manifest-fetch', 'manifest-json', 'catalog-fetch', 'catalog-json']) test(`bootstrap ${target} is bounded, explicit retry coalesces, optional asset loader cannot block it`, async () => {
  let recover = false;
  const h = bootstrapRig(url => {
    const stuck = !recover && (target.startsWith('manifest') ? url === '/gods/manifest-r2.json' : url === '/card-synthesis-pools.json');
    if (stuck) return target.endsWith('fetch') ? new Promise(() => {}) : Promise.resolve({ok: true, json: () => new Promise(() => {})});
    return Promise.resolve(reply(url === '/api/gacha' ? {charId: 7, accountId: 8, onHub: true} : {machines: {}, timeline: {}}));
  });
  assert.equal(typeof h.ctx.loadGachaPage, 'function'); const first = observe(h.ctx.loadGachaPage());
  await flush(); h.timer.fire(); await flush(); assert.equal(first.done, true); assert.equal(first.value, false);
  const button = h.pageNodes?.find(n => n.textContent === '重新讀取轉蛋狀態'); assert.ok(button);
  const count = h.requests.length; await flush(); assert.equal(h.requests.length, count, 'no automatic retry');
  recover = true; await Promise.all([button.onclick(), button.onclick()]);
  assert.equal(h.requests.length, count + 5, 'one explicit bootstrap: three manifests, one entry, one catalog');
  assert.ok(h.ctx.cardCatalog); assert.equal(h.timer.tasks.size, 0); assert.equal(h.ticks, 1, 'manual retries must not start duplicate animation loops');
});

test('bootstrap canceled generation does not block the next deliberate entry', async () => {
  const h = bootstrapRig(() => new Promise(() => {})); await flush(); const old = observe(h.ctx.loadGachaPage());
  h.ctx.abortLiveScope(true); const next = observe(h.ctx.loadGachaPage()); await flush();
  assert.equal(old.done, true); assert.equal(h.requests.length, 6, 'new generation must not coalesce with canceled bootstrap');
  assert.equal(next.done, false); h.hide(); await flush(); assert.equal(next.done, true); assert.equal(h.timer.tasks.size, 0);
});

test('all app-owned JSON GETs use the bounded helper, including bootstrap manifests/catalog', () => {
  assert.doesNotMatch(app, /\bfetch\(/, 'no direct unbounded JSON GET remains in this controller');
  assert.match(app, /readJson\(fetch,\s*['"]\/card-synthesis-pools\.json/);
});

// PK-W3 (W-C-52): the entry was read once when the page opened and the push keeps it; switching pages reads only what is missing
// (the exchange page on the World Tree needs its storage readback once), never the entry again.
for (const onHub of [false, true]) test(`PK-W3: 5 page switches on an opened page (World Tree ${onHub}) read nothing but, on the World Tree, the exchange page's one readback`, async () => {
  const h = rig({onHub, request: url => Promise.resolve(reply(url === '/api/kafra' ? {charId: 7, accountId: 8, consistent: true} : {charId: 7, accountId: 8, onHub, available: true}))});
  h.ctx.cardCatalog = {};
  const buttons = ['gacha', 'exchange'].map(page => ({dataset: {page}}));
  h.ctx.document = {querySelectorAll: () => buttons};
  runInNewContext(slice("document.querySelectorAll('#pages button').forEach((b) => (b.onclick", '// LIVE reads'), h.ctx);
  for (const page of ['exchange', 'gacha', 'exchange', 'gacha', 'exchange']) {buttons.find(b => b.dataset.page === page).onclick(); await flush();}
  assert.deepEqual(h.requests.map(r => r.url), onHub ? ['/api/gacha', '/api/kafra'] : [], onHub ? 'the readback the exchange page lacked, once' : 'nothing');
  if (onHub) assert.equal(h.ctx.redeemSnapshot?.consistent, true);
});
