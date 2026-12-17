import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {readResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const source = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8');
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 30; i++) await Promise.resolve();};
function fixture({module, fetch} = {}) {
  const timers = new Map(); let next = 0, calls = 0, imports = 0, signal;
  const context = vm.createContext({AbortController,
    setTimeout: (callback, delay) => {timers.set(++next, {callback, delay}); return next;},
    clearTimeout: id => timers.delete(id),
    loadTransport: () => {imports++; return module ?? Promise.resolve({readResponseJson});},
    fetch: (_url, options) => {calls++; signal = options.signal; return fetch?.() ?? Promise.resolve({ok: true, json: async () => ({value: 7})});},
  });
  context.window = context;
  vm.runInContext(source('command-tracking.js').replace("import('/http-read.mjs?v=g211-w2-f-http')", 'loadTransport()'), context);
  const app = playerPageSource(), start = app.indexOf('async function readClassicAsset(');
  const end = app.indexOf('\nasync function loadItemIconManifest', start);
  assert.ok(start >= 0 && end > start);
  const code = app.slice(start, end).replace("import('/http-read.mjs?v=g211-w2-f-http')", 'loadTransport()');
  vm.runInContext(code, context);
  return {timers, get calls() {return calls;}, get imports() {return imports;}, get signal() {return signal;},
    load(options = {}) {return context.readClassicAsset('/asset', {setTimer: context.setTimeout, clearTimer: context.clearTimeout, ...options});},
    deadline() {const first = timers.values().next().value; assert.ok(first); assert.ok(first.delay > 0 && first.delay <= 12000); first.callback();},
  };
}

test('classic asset module load has a deadline before import settles; late import cannot fetch', async () => {
  const late = deferred(), f = fixture({module: late.promise});
  const work = f.load(), rejection = assert.rejects(work, {name: 'TimeoutError'});
  assert.equal(f.timers.size, 1, 'the original asset deadline starts before module loading');
  await flush(); assert.equal(f.imports, 1); assert.equal(f.calls, 0);
  f.deadline(); await rejection;
  late.resolve({readResponseJson}); await flush();
  assert.equal(f.calls, 0); assert.equal(f.timers.size, 0);
});

for (const stage of ['headers', 'body', 'decode']) test(`classic asset ${stage} retains the original module-inclusive deadline and rejects late work`, async () => {
  const late = deferred(); let decodes = 0;
  const f = fixture({fetch: () => stage === 'headers' ? late.promise : Promise.resolve({ok: true, json: () => late.promise})});
  const work = f.load(stage === 'decode' ? {decode: () => {decodes++; return late.promise;}} : {});
  const rejection = assert.rejects(work, {name: 'TimeoutError'});
  assert.equal(f.timers.size, 1, 'module loading is already inside the original deadline');
  const originalDeadline = [...f.timers.values()][0];
  await flush(); assert.equal(f.calls, 1);
  assert.ok([...f.timers.values()].includes(originalDeadline), 'the deadline is not restarted after module loading');
  originalDeadline.callback(); await rejection;
  assert.equal(f.signal.aborted, true); assert.equal(f.timers.size, 0);
  late.resolve(stage === 'headers' ? {ok: true, json: () => {decodes++; return Promise.resolve({late: true});}} : {late: true});
  await flush(); assert.equal(decodes, stage === 'decode' ? 1 : 0); assert.equal(f.timers.size, 0);
});

test('classic asset cancellation during module loading settles and never starts transport late', async () => {
  const late = deferred(), owner = new AbortController(), f = fixture({module: late.promise});
  const work = f.load({signal: owner.signal}), rejection = assert.rejects(work, {name: 'AbortError'});
  assert.equal(f.timers.size, 1);
  await flush(); assert.equal(f.imports, 1); assert.equal(f.calls, 0);
  owner.abort(); assert.equal(f.timers.size, 0, 'cancellation releases the deadline without awaiting import');
  await rejection;
  late.resolve({readResponseJson}); await flush();
  assert.equal(f.calls, 0); assert.equal(f.timers.size, 0);
});

test('classic asset successful module and real body decoding release every deadline', async () => {
  const f = fixture();
  const result = await f.load();
  assert.deepEqual(result, {value: 7}); assert.equal(f.calls, 1); assert.equal(f.timers.size, 0);
});
