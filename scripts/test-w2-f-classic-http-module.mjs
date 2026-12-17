import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const app = playerPageSource();
const tracking = readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8');
const commandPost = readFileSync(new URL('../ops/ro-stack/dashboard/command-post.mjs', import.meta.url), 'utf8');
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 40; i++) await Promise.resolve();};
const sections = {
  telemetry: ['async function sendClassicTelemetry(', '\nfunction flushWebExperienceTelemetry'],
  presence: ['async function reportWebPresence(', '\n// G8L-211: no web-activity heartbeat'],
  replay: ['function commandReplayClient()', '\nfunction openStateStream('],
  api: ['const api = async', '\nconst characterBaseStatKeys'],
};
function fixture(kind, {module, transport} = {}) {
  const timers = new Map(), requests = []; let next = 0, calls = 0, imports = 0, signal, replay, token = 'original';
  const writer = {token: () => token, isCurrent: () => true};
  const context = vm.createContext({AbortController, Headers, URL, crypto: {randomUUID: () => 'id'},
    performance: {now: () => 0}, location: {href: 'https://fixture.invalid/'},
    setTimeout: (callback, delay) => {timers.set(++next, {callback, delay}); return next;},
    clearTimeout: id => timers.delete(id),
    requestResponseJson: http.requestResponseJson,
    loadTransport: () => {imports++; return module ?? Promise.resolve(kind === 'command' || kind === 'replay-abandon' ? context.commandTransport : context.httpTransport);},
    fetch: (_url, options) => {calls++; requests.push(options); signal = options.signal; return transport?.(options, calls) ?? Promise.resolve({ok: true, status: 200,
      headers: new Headers({'content-type': 'application/json'}), json: async () => ({command: {commandId: 'id'}}), text: async () => '{}'});},
    authenticated: true, stateWriter: writer, connectionLock: null, inventoryLoading: false,
    stateStreamSession: {isTaken: () => false, generation: () => 1, connect: () => ({token})},
    currentWebInterest: () => 'IDLE_PAGE', currentWebViewMode: () => 'low', webViewerId: 'viewer',
    lastState: {character: {charId: 7}}, LOGIN_DOWN_MESSAGE: '服務暫時無法連線',
  });
  context.window = context;
  context.httpTransport = Object.fromEntries(['requestResponseJson', 'readResponseJson'].map(name => [name,
    (fetchImpl, url, options) => http[name](fetchImpl, url, {setTimer: context.setTimeout, clearTimer: context.clearTimeout, ...options})]));
  vm.runInContext(tracking, context);
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  context.StateDelta.createCommandReplay = options => {replay = options; return options;};
  context.stateFetch = context.fetch;
  vm.runInContext(commandPost.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '') +
    '\nglobalThis.commandTransport = {requestCommandResponseJson, abandonCommand};', context);
  const [start, end] = sections[kind === 'command' ? 'api' : kind.startsWith('replay-') ? 'replay' : kind];
  const at = app.indexOf(start), until = app.indexOf(end, at);
  assert.ok(at >= 0 && until > at, start);
  vm.runInContext(app.slice(at, until).replace(/import\('\/(?:http-read|command-post)\.mjs[^']*'\)/g, 'loadTransport()'), context);
  const invoke = () => {
    if (kind.startsWith('replay-')) {
      vm.runInContext('commandReplayClient()', context);
      return kind === 'replay-read' ? replay.read(7, 'id', {}) : replay.abandon(7, 'id', {});
    }
    if (kind === 'telemetry') return vm.runInContext("sendClassicTelemetry('/api/telemetry', {method: 'POST'})", context);
    if (kind === 'presence') return vm.runInContext('reportWebPresence()', context);
    return vm.runInContext(kind === 'command' ? "api('/api/social', {method: 'POST', command: true, body: '{}', setTimer: setTimeout, clearTimer: clearTimeout, random: () => 0})" : "api('/api/session')", context);
  };
  return {context, timers, requests, invoke, get calls() {return calls;}, get imports() {return imports;}, get signal() {return signal;},
    replaceOwner() {token = 'replacement';}, cancel() {context.CommandTracking.cancelAll();},
    deadline() {const first = timers.values().next().value; assert.ok(first); assert.ok(first.delay > 0 && first.delay <= 12000); first.callback();},
  };
}

for (const kind of ['api', 'command', 'telemetry', 'presence', 'replay-read', 'replay-abandon']) {
  test(`classic ${kind}: the deadline starts before a hung module and late import cannot send`, async () => {
    const late = deferred(), f = fixture(kind, {module: late.promise});
    let settled = false;
    const work = f.invoke().then(() => {settled = true;}, () => {settled = true;});
    assert.equal(f.timers.size, 1, 'module import must already be covered by the HTTP deadline');
    await flush(); assert.equal(f.imports, 1); assert.equal(f.calls, 0);
    f.deadline(); await flush(); assert.equal(settled, true, 'a hung module must settle without its cooperation');
    late.resolve(http); await flush(); await work;
    assert.equal(f.calls, 0); assert.equal(f.timers.size, 0);
  });
  test(`classic ${kind}: cancellation during import settles and releases its deadline`, async () => {
    const late = deferred(), f = fixture(kind, {module: late.promise});
    let settled = false;
    const work = f.invoke().then(() => {settled = true;}, () => {settled = true;});
    await flush(); assert.equal(f.imports, 1);
    f.cancel(); await flush();
    assert.equal(settled, true, 'cancelAll must settle the original caller while import remains pending');
    assert.equal(f.timers.size, 0);
    late.resolve(http); await flush(); await work; assert.equal(f.calls, 0);
  });
}

for (const kind of ['telemetry', 'presence', 'replay-read']) {
  test(`classic ${kind}: changed writer token during import prevents a stale request`, async () => {
    const late = deferred(), f = fixture(kind, {module: late.promise});
    const work = f.invoke().catch(() => {}); await flush(); f.replaceOwner();
    late.resolve(http); await work;
    assert.equal(f.calls, 0, 'late module completion must not recapture a new writer as the original owner');
    assert.equal(f.timers.size, 0);
  });
}

for (const kind of ['api', 'replay-read']) for (const stage of ['headers', 'body']) {
  test(`classic ${kind}: ${stage} stays within the original module-inclusive deadline`, async () => {
    const late = deferred(), f = fixture(kind, {transport: () => stage === 'headers' ? late.promise : Promise.resolve({
      ok: true, status: 200, headers: new Headers({'content-type': 'application/json'}), json: () => late.promise, text: () => late.promise,
    })});
    let settled = false;
    const work = f.invoke().then(() => {settled = true;}, () => {settled = true;});
    assert.equal(f.timers.size, 1, 'deadline must exist before the module promise settles');
    const original = [...f.timers.values()][0];
    await flush(); assert.equal(f.calls, 1);
    assert.ok([...f.timers.values()].includes(original), 'module completion cannot restart the original deadline');
    assert.equal(f.timers.size, 1, 'transport cannot create a second deadline after module loading');
    original.callback(); await flush(); assert.equal(settled, true); assert.equal(f.signal.aborted, true);
    late.resolve(stage === 'headers' ? {ok: true, json: async () => ({}), text: async () => '{}'} : '{}');
    await work; await flush(); assert.equal(f.timers.size, 0);
  });
}

test('classic command first-attempt deadline preserves the same-ID bounded resend chain', async () => {
  const f = fixture('command', {transport: (_options, count) => count === 1 ? new Promise(() => {}) :
    Promise.resolve({ok: true, status: 202, headers: new Headers({'content-type': 'application/json'}), text: async () => '{"command":{"commandId":"id"}}'})});
  let settled = false;
  const work = f.invoke().then(value => {settled = true; return value;});
  work.catch(() => {});
  assert.equal(f.timers.size, 1, 'first attempt starts before import');
  const original = [...f.timers.values()][0];
  await flush(); assert.equal(f.calls, 1); assert.ok([...f.timers.values()].includes(original));
  original.callback(); await flush();
  assert.equal(settled, false, 'first acceptance loss must not cancel the whole resend chain');
  assert.equal(f.requests[0].signal.aborted, true);
  const backoff = [...f.timers.values()][0]; assert.equal(backoff.delay, 250); backoff.callback();
  await flush(); assert.equal(f.calls, 2, 'the resend needs a fresh finite HTTP deadline');
  await work;
  assert.equal(f.calls, 2); assert.equal(f.requests[0].body, f.requests[1].body);
  assert.equal(f.requests[1].headers.get('x-command-resend'), '1'); assert.equal(f.timers.size, 0);
});

test('classic telemetry remains headers-only after module loading', async () => {
  let bodies = 0;
  const f = fixture('telemetry', {transport: async () => ({ok: true, json: () => {bodies++; return new Promise(() => {});}, text: () => {bodies++; return new Promise(() => {});}})});
  const work = f.invoke(); await flush();
  assert.equal(f.calls, 1); assert.equal(bodies, 0, 'headers-only transport must not enter a body decoder');
  await work; assert.equal(f.timers.size, 0);
});
