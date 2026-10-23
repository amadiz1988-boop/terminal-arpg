import test from 'node:test';
import assert from 'node:assert/strict';
import {readDashboardTestFile as readFileSync} from './lib/dashboard-asset-version-test.mjs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
const flush = async () => {for (let i = 0; i < 10; i++) await new Promise(setImmediate);};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const response = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
function page(fetch) {
  const nodes = new Map(), window = new EventTarget();
  const document = {getElementById(id) {if (!nodes.has(id)) nodes.set(id, {innerHTML: '', classList: {toggle() {}}}); return nodes.get(id);}};
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/admin/observatory.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*? from '[^']+';\r?\n/gm, '').split('/* ── Controls wiring & bootstrap ── */')[0];
  const context = {console, ...http, AbortController, setTimeout, clearTimeout, window, document, fetch};
  const api = vm.runInNewContext(source + '\n({loadAndRender, setWindow, state: () => ({liveData, synthData, observatoryData, window_})})', context);
  return {...api, window, nodes};
}
for (const stage of ['headers', 'body']) test(`Observatory ${stage} deadline ends an ignored-abort request`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = deferred(), calls = [];
  const h = page(async (url, options) => {calls.push({url, options}); return stage === 'headers' ? pending.promise : {ok: true, json: () => pending.promise};});
  let done = false; const work = h.loadAndRender().then(() => {done = true;}); await flush();
  t.mock.timers.tick(12_000); await flush();
  assert.equal(done, true); assert.equal(calls[0].options.signal.aborted, true); assert.equal(calls.length, 1);
  assert.match(h.nodes.get('obsContent').innerHTML, /載入失敗/);
  pending.resolve(stage === 'headers' ? response({status: 'late'}) : {status: 'late'}); await work;
  assert.equal(h.state().observatoryData, null);
});

test('Observatory old window cannot mix a new summary with an old observatory response', async () => {
  const pending = deferred(), calls = [];
  const h = page(async url => {calls.push(url); return calls.length === 1 ? pending.promise : response(url.endsWith('/observatory') ? {status: 'new'} : {actions: [], marker: '24h'});});
  const old = h.loadAndRender(); await flush(); h.setWindow('24h'); await flush();
  assert.equal(h.state().liveData.marker, '24h'); const before = h.nodes.get('obsContent').innerHTML;
  pending.resolve(response({status: 'old'})); await old;
  assert.equal(h.state().observatoryData.status, 'new'); assert.equal(h.nodes.get('obsContent').innerHTML, before);
  assert.equal(calls.length, 3, 'obsolete load must not begin another summary read');
});

test('Observatory pagehide stops fallback and late rendering', async () => {
  const pending = deferred(), calls = [];
  const h = page(async (url, options) => {calls.push({url, options}); return pending.promise;});
  const work = h.loadAndRender(); await flush(); h.window.dispatchEvent(new Event('pagehide'));
  const before = h.nodes.get('obsContent').innerHTML;
  pending.resolve(response({status: 'late'})); await work;
  assert.equal(calls.length, 1); assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(h.nodes.get('obsContent').innerHTML, before); assert.equal(h.state().observatoryData, null);
});

test('Observatory uses one finite plain-summary fallback for the captured window', async () => {
  const calls = [];
  const h = page(async url => {calls.push(url); return url.includes('source=live') ? response({}, 404) : response({actions: [], marker: 'fallback'});});
  await h.loadAndRender();
  assert.equal(calls.length, 3); assert.equal(calls[2], '/api/admin/web-experience/summary?window=1h');
  assert.equal(h.state().liveData.marker, 'fallback');
});

test('Observatory HTML loads its bounded transport import as a module', () => {
  const html = readFileSync(new URL('../ops/ro-stack/dashboard/admin/observatory.html', import.meta.url), 'utf8');
  // G8L-211 controller D31: the module URL carries its content-hash version (PR326 import map).
  assert.match(html, /<script\s+type="module"\s+src="\/admin\/observatory\.js\?v=[0-9a-f]{16}"/);
});
