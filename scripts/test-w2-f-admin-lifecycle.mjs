import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import * as rescue from '../ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs';
import * as sort from '../ops/ro-stack/dashboard/admin/server-ops-sort.mjs';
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
    return response(options.method === 'POST' ? {ok: true, state: 'QUEUED', requestId: rid} : {ok: true, state: calls.length === 2 ? 'PENDING' : 'CONFIRMED'});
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
  click() {return this.listeners.get('click')?.();}
}
function page({api = {}, fetch = async () => response({}), characters = [{charId: 7, name: 'A'}, {charId: 8, name: 'B'}]} = {}) {
  const nodes = new Map(), window = new EventTarget(); window.location = {};
  const document = {getElementById(key) {if (!nodes.has(key)) nodes.set(key, new Node()); return nodes.get(key);}, querySelectorAll: () => []};
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/admin/server-ops.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*? from '[^']+';\r?\n/gm, '').split('/* ---------- boot ---------- */')[0];
  const context = {console, ...http, ...sort, ...rescue, AbortController, setTimeout, clearTimeout, document, window,
    location: {hash: '#characters'}, createRescueApi: () => api, fetch};
  const result = vm.runInNewContext(source + '\nrender = () => {}; renderTop = () => {}; ({state, runRescue, runLifecycle, openSupportDebug, confirmRescue})', context);
  result.state.characters = characters;
  return {...result, nodes, window, context};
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
