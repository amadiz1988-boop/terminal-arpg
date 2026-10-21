import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import * as rescue from '../ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs';
import * as sort from '../ops/ro-stack/dashboard/admin/server-ops-sort.mjs';
import * as display from '../ops/ro-stack/dashboard/admin/server-ops-display.mjs';
const flush = async () => {for (let i = 0; i < 10; i++) await new Promise(setImmediate);};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const response = (body, status = 200) => ({ok: status < 400, status, text: async () => JSON.stringify(body)});
const rid = '11111111-2222-4333-8444-555555555555';
for (const stage of ['headers', 'body']) test(`Admin rescue ${stage} deadline settles even if transport ignores abort`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = deferred(), calls = [];
  const api = rescue.createRescueApi({fetchImpl: async (path, options) => {calls.push({path, options});
    return stage === 'headers' ? pending.promise : {ok: true, status: 200, text: () => pending.promise};}});
  let result; const work = api.readState(7).then(value => {result = value;});
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.ok(result, 'the actual request wrapper must settle without a fetch abort rejection');
  assert.equal(result.ok, false); assert.equal(result.status, 0); assert.equal(calls[0].options.signal.aborted, true);
  pending.resolve(stage === 'headers' ? response({state: {revision: 99}}) : JSON.stringify({state: {revision: 99}}));
  await work; assert.equal(result.state, null); assert.equal(calls.length, 1);
});

test('Admin rescue unknown POST preserves its generated ID and never issues a new action or world read', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const calls = [], pending = deferred(); let ids = 0, result;
  const api = rescue.createRescueApi({requestId: () => {ids++; return rid;}, fetchImpl: async (path, options) => {calls.push({path, options}); return pending.promise;}});
  const work = api.run('stopAfk', 7, {state: {revision: 4}}).then(value => {result = value;});
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.ok(result, 'unknown acceptance must be bounded'); assert.equal(result.phase, 'unknown');
  assert.equal(result.requestId, rid); assert.equal(result.resultUrl, `/api/admin/characters/7/rescue-commands/${rid}`);
  assert.equal(calls.length, 1); assert.equal(ids, 1);
  pending.resolve(response({ok: true, state: 'QUEUED', requestId: rid}, 202)); await work;
  assert.equal(calls.length, 1, 'late POST response cannot start the result GET');
});

test('Admin manual result continuation reads the exact original ID once, without a POST or world read', async () => {
  const calls = []; let ids = 0;
  const api = rescue.createRescueApi({requestId: () => {ids++; return rid;}, fetchImpl: async (path, options) => {
    calls.push({path, options});
    return response(options.method === 'POST' ? {ok: true, state: 'QUEUED', charId: 7, requestId: rid} : {ok: true, charId: 7, requestId: rid, state: calls.length === 2 ? 'PENDING' : 'CONFIRMED'});
  }});
  const first = await api.run('stopAfk', 7, {state: {revision: 4}});
  assert.equal(first.phase, 'pending'); assert.equal(calls.length, 2);
  const last = await api.readResult('stopAfk', 7, first);
  assert.equal(last.phase, 'confirmed'); assert.equal(last.requestId, rid); assert.equal(ids, 1);
  assert.equal(calls.length, 3); assert.equal(calls[2].path, first.resultUrl); assert.equal(calls[2].options.method, 'GET');
});

test('Admin canceled POST cannot report late progress or begin a result read', async () => {
  const pending = deferred(), calls = [], progress = [], controller = new AbortController();
  const api = rescue.createRescueApi({requestId: () => rid, fetchImpl: async (path, options) => {calls.push({path, options}); return pending.promise;}});
  const work = api.run('stopAfk', 7, {state: {revision: 4}, signal: controller.signal, onProgress: p => progress.push(p.phase)});
  await flush(); controller.abort(); pending.resolve(response({ok: true, state: 'QUEUED', requestId: rid}, 202));
  await flush(); assert.deepEqual(progress, ['submitting']); assert.equal(calls.length, 1);
  await work;
});

class Node {
  constructor() {this.nodes = new Map(); this.listeners = new Map(); this.flags = new Set(); this.value = ''; this.dataset = {}; this.textContent = ''; this.disabled = false;
    this.classList = {add: key => this.flags.add(key), remove: key => this.flags.delete(key), contains: key => this.flags.has(key)};}
  set innerHTML(value) {this.html = value; this.nodes.clear();}
  get innerHTML() {return this.html;}
  querySelector(key) {if (!this.nodes.has(key)) this.nodes.set(key, new Node()); return this.nodes.get(key);}
  querySelectorAll() {return [];}
  addEventListener(name, fn) {this.listeners.set(name, fn);}
  click(event) {return this.listeners.get('click')?.(event);}
}
function page({api = {}, fetch = async () => response({}), characters = [{charId: 7, name: 'A'}, {charId: 8, name: 'B'}]} = {}) {
  const nodes = new Map(), buttons = new Map(), window = new EventTarget(); window.location = {};
  const document = {getElementById(key) {if (!nodes.has(key)) nodes.set(key, new Node()); return nodes.get(key);}, querySelectorAll: selector => buttons.get(selector) ?? [], querySelector: () => null};
  const full = readFileSync(new URL('../ops/ro-stack/dashboard/admin/server-ops.js', import.meta.url), 'utf8');
  const source = full.replace(/^import [\s\S]*? from '[^']+';\r?\n/gm, '').split('/* ---------- boot ---------- */')[0];
  const navigation = full.split('\n').find(line => line.startsWith("window.addEventListener('hashchange'"));
  assert.ok(navigation, 'exercise the actual hash navigation handler');
  const context = {console, ...http, ...sort, ...display, ...rescue, AbortController, Event, setTimeout, clearTimeout, document, window,
    location: {hash: '#characters'}, createRescueApi: () => api, fetch};
  const result = vm.runInNewContext(source + '\nrender = () => {}; renderTop = () => {};\n' + navigation + '\n({state, wireViewHandlers, runRescue, runLifecycle, runAdminFarm, loadCharacters, refresh, refreshCharacters, checkRescue, openSupportDebug, confirmRescue, navigate(tab) {location.hash = "#" + tab; window.dispatchEvent(new Event("hashchange"));}})', context);
  result.state.characters = characters;
  return {...result, nodes, buttons, window, context};
}

test('Admin UI PENDING stays pending, retains the original identity, and does not reload world state', async () => {
  let reads = 0;
  const final = {phase: 'pending', requestId: rid, resultUrl: `/api/admin/characters/7/rescue-commands/${rid}`, commandId: rid};
  const h = page({api: {action: () => ({label: '停止掛機'}), run: async () => final}, fetch: async () => {reads++; return response({characters: []});}});
  await h.runRescue(7, 'stopAfk', {revision: 4});
  const action = h.state.charActions[7];
  assert.equal(action.status, 'pending'); assert.equal(action.requestId, rid); assert.equal(action.resultUrl, final.resultUrl);
  assert.doesNotMatch(action.message, /失敗|readback_mismatch/); assert.equal(reads, 0);
});

test('Admin lifecycle transport rejection always releases its busy lock', async () => {
  const h = page({fetch: async () => {throw Error('offline');}});
  await h.runLifecycle('restart').catch(() => {});
  assert.equal(h.state.busy, false);
});

test('closing the support modal cancels late navigation from its POST', async () => {
  const pending = deferred(), h = page({fetch: () => pending.promise});
  h.openSupportDebug(7);
  const box = h.nodes.get('modal').querySelector('.box');
  box.querySelector('#supportReason').value = 'fixture'; box.querySelector('#supportMode').value = 'OBSERVE_ONLY'; box.querySelector('#supportTtl').value = '15';
  const work = box.querySelector('[data-confirm]').click(); await flush();
  box.querySelector('[data-cancel]').click(); pending.resolve(response({supportSession: {supportSessionId: 'fixture'}}));
  await work; assert.equal(h.window.location.href, undefined);
});

test('rescue modal A cannot overwrite B after its delayed state read', async () => {
  const pending = deferred();
  const empty = {ok: false, deployed: false, state: null};
  const h = page({api: {readState: charId => charId === 7 ? pending.promise : Promise.resolve(empty), isAvailable: () => false}});
  const old = h.confirmRescue(7); await h.confirmRescue(8);
  const box = h.nodes.get('modal').querySelector('.box'), before = box.innerHTML;
  assert.match(before, /B/); pending.resolve(empty); await old; assert.equal(box.innerHTML, before);
});

for (const boundary of ['pagehide', 'tab-return']) test(`Admin ${boundary} cancels support navigation even after returning to the same view`, async () => {
  const pending = deferred(), h = page({fetch: () => pending.promise});
  h.openSupportDebug(7);
  const box = h.nodes.get('modal').querySelector('.box');
  const work = box.querySelector('[data-confirm]').click(); await flush();
  if (boundary === 'pagehide') h.window.dispatchEvent(new Event('pagehide'));
  else {h.navigate('servers'); h.navigate('characters');}
  pending.resolve(response({supportSession: {supportSessionId: 'late'}}));
  await work; assert.equal(h.window.location.href, undefined);
});

test('Admin pagehide releases the lifecycle spinner without allowing an old finally to unlock a new action', async () => {
  const pending = deferred(), h = page({fetch: () => pending.promise});
  const work = h.runLifecycle('restart'); await flush(); assert.equal(h.state.busy, true);
  h.window.dispatchEvent(new Event('pagehide')); await flush();
  assert.equal(h.state.busy, false);
  pending.resolve(response({state: 'RUNNING'})); await work;
  assert.equal(h.state.events.length, 0, 'no late event adoption after leaving');
});

test('Admin unknown lifecycle acceptance stops spinning but blocks another POST', async () => {
  let calls = 0;
  const h = page({fetch: async () => {calls++; throw Error('offline');}});
  await h.runLifecycle('restart'); assert.equal(h.state.busy, false);
  await h.runLifecycle('restart'); assert.equal(calls, 1, 'unknown acceptance is not permission to dispatch again');
});

for (const failure of ['success', 'error']) test(`Admin character ${failure} read cannot overwrite a newer read`, async () => {
  const pending = deferred(); let calls = 0;
  const h = page({fetch: async () => ++calls === 1 ? pending.promise : response({characters: [{charId: 8, name: 'new'}]})});
  const old = h.loadCharacters().catch(() => {}); await flush(); await h.loadCharacters();
  pending.resolve(failure === 'success' ? response({characters: [{charId: 7, name: 'old'}]}) : response({error: 'old error'}, 503));
  await old; assert.equal(h.state.characters[0].name, 'new'); assert.equal(h.state.characters.length, 1);
});

test('Admin pagehide prevents a pending read from adopting state', async () => {
  const pending = deferred(), h = page({fetch: () => pending.promise});
  const old = h.loadCharacters().catch(() => {}); await flush(); h.window.dispatchEvent(new Event('pagehide'));
  pending.resolve(response({characters: [{charId: 99, name: 'late'}]})); await old;
  assert.equal(h.state.characters[0].charId, 7);
});

test('Admin farm transport rejection settles as unknown, without readback or another activation', async () => {
  const calls = [], h = page({fetch: async (path, options) => {calls.push({path, options}); throw Error('offline');}});
  await h.runAdminFarm(7).catch(() => {});
  assert.equal(h.state.charActions[7].status, 'pending');
  await h.runAdminFarm(7).catch(() => {});
  assert.equal(calls.length, 1); assert.equal(calls[0].options.method, 'POST');
});

test('Admin farm canceled activation cannot dispatch start_farm or refresh characters', async () => {
  const pending = deferred(), calls = [];
  const h = page({fetch: async (path, options) => {calls.push({path, options}); return pending.promise;}});
  const work = h.runAdminFarm(7).catch(() => {}); await flush(); h.navigate('servers'); h.navigate('characters');
  pending.resolve(response({ok: true})); await work;
  assert.equal(calls.length, 1); assert.notEqual(h.state.charActions[7].status, 'confirmed');
});

test('Admin manual UI continuation is single flight and retains the exact original identity', async () => {
  const pending = deferred(), reads = [], final = {phase: 'pending', requestId: rid, resultUrl: `/api/admin/characters/7/rescue-commands/${rid}`, commandId: rid};
  let submits = 0;
  const h = page({api: {action: () => ({label: '停止掛機'}), run: async () => {submits++; return final;}, readResult: async (id, charId, prior) => {reads.push({id, charId, prior}); return pending.promise;}}});
  await h.runRescue(7, 'stopAfk', {revision: 4});
  const work = h.checkRescue(7); await flush(); await h.checkRescue(7);
  pending.resolve({...final, phase: 'confirmed'}); await work;
  assert.equal(submits, 1); assert.equal(reads.length, 1); assert.equal(reads[0].prior.requestId, rid);
  assert.equal(h.state.charActions[7].status, 'confirmed'); assert.equal(h.state.charActions[7].resultUrl, final.resultUrl);
});

test('Admin rescue records its original request identity before the POST can hang', async () => {
  const pending = deferred(), progress = [];
  const api = rescue.createRescueApi({requestId: () => rid, fetchImpl: () => pending.promise});
  const work = api.run('stopAfk', 7, {state: {revision: 4}, onProgress: p => progress.push(p)});
  await flush();
  try {
    assert.equal(progress[0].requestId, rid);
    assert.equal(progress[0].resultUrl, `/api/admin/characters/7/rescue-commands/${rid}`);
  } finally {pending.resolve(response({ok: false, error: 'stale_revision'}, 409)); await work;}
});

test('Admin rescue preserves the submitted identity when its view is closed', async () => {
  const pending = deferred(), identity = {requestId: rid, resultUrl: `/api/admin/characters/7/rescue-commands/${rid}`};
  const h = page({api: {action: () => ({label: '停止掛機'}), run: async (id, charId, options) => {options.onProgress({phase: 'submitting', ...identity}); return pending.promise;}}});
  const work = h.runRescue(7, 'stopAfk', {revision: 4}); await flush(); h.navigate('servers');
  assert.equal(h.state.charActions[7].status, 'pending');
  assert.equal(h.state.charActions[7].requestId, rid); assert.equal(h.state.charActions[7].resultUrl, identity.resultUrl);
  pending.resolve({...identity, phase: 'confirmed'}); await work;
  assert.equal(h.state.charActions[7].status, 'pending');
});

for (const action of ['rescue', 'farm']) test(`Admin ${action} cannot adopt a reply for the same character with a changed account owner`, async () => {
  const pending = deferred(), calls = [];
  const h = page({api: {action: () => ({label: '停止掛機'}), run: () => pending.promise}, fetch: async path => {calls.push(path); return pending.promise;}, characters: [{charId: 7, name: 'A', accountId: 10, controlOwner: 'SERVER_AGENT'}]});
  const work = action === 'rescue' ? h.runRescue(7, 'stopAfk', {revision: 4}) : h.runAdminFarm(7);
  await flush(); h.state.characters = [{charId: 7, name: 'new owner', accountId: 11, controlOwner: 'PLAYER'}];
  pending.resolve(action === 'rescue' ? {phase: 'confirmed', requestId: rid} : response({ok: true})); await work;
  assert.notEqual(h.state.charActions[7].status, 'confirmed'); assert.equal(h.state.events.length, 0);
  assert.equal(calls.length, action === 'farm' ? 1 : 0);
});

for (const failure of ['offline', 'server-error']) test(`Admin E3 lifecycle ${failure} keeps exact unknown text and its lock through status GET`, async () => {
  const calls = [], h = page({fetch: async (path, options) => {
    calls.push({path, options});
    if (options.method === 'POST') {if (failure === 'offline') throw Error('offline'); return response({}, 503);}
    return response({lifecycleState: 'RUNNING', connectivity: []});
  }});
  await h.runLifecycle('restart');
  assert.equal(h.state.events.at(-1).message, '結果未定，請看伺服器狀態');
  await h.refresh(true);
  assert.equal(h.state.status.lifecycleState, 'RUNNING');
  assert.equal(h.state.lifecyclePending, 'restart', 'current status does not prove the original action succeeded');
  await h.runLifecycle('start');
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
});

for (const failure of ['offline', 'server-error']) test(`Admin E3 support ${failure} cannot be reissued by reopening the modal`, async () => {
  const calls = [], h = page({fetch: async (path, options) => {
    calls.push({path, options}); if (failure === 'offline') throw Error('offline'); return response({}, 503);
  }});
  h.openSupportDebug(7);
  await h.nodes.get('modal').querySelector('.box').querySelector('[data-confirm]').click();
  assert.equal(h.state.events.at(-1).message, '結果未定，請看伺服器狀態');
  h.openSupportDebug(7);
  await h.nodes.get('modal').querySelector('.box').querySelector('[data-confirm]').click();
  assert.equal(calls.length, 1); assert.equal(h.window.location.href, undefined);
});

function metaButton(h) {
  const button = new Node(), row = new Node(); button.dataset.saveMeta = '7';
  row.querySelector('[data-origin-edit]').value = 'ADMIN'; row.querySelector('[data-role-edit]').value = 'TEST';
  h.buttons.set('[data-save-meta]', [button]); h.wireViewHandlers();
  return {button, click: () => button.click({target: {closest: () => row}})};
}

test('Admin metadata unknown acceptance stays disabled without a readback or duplicate POST', async () => {
  const calls = [], h = page({fetch: async (path, options) => {calls.push({path, options}); throw Error('offline');}});
  const save = metaButton(h);
  await save.click().catch(() => {}); assert.equal(save.button.disabled, true);
  await save.click().catch(() => {}); assert.equal(calls.length, 1); assert.equal(calls[0].options.method, 'POST');
});

test('Admin metadata response after a tab roundtrip cannot publish an event or reload the roster', async () => {
  const pending = deferred(), calls = [];
  const h = page({fetch: async path => {calls.push(path); return pending.promise;}}), save = metaButton(h);
  const work = save.click().catch(() => {}); await flush(); h.navigate('servers'); h.navigate('characters');
  pending.resolve(response({characterOrigin: 'ADMIN', characterRole: 'TEST'})); await work;
  assert.equal(calls.length, 1); assert.equal(h.state.events.length, 0);
});
