// G8L-211 round 8 regressions. Real app/broker with isolated transport and DOM doubles.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
const context = { setTimeout, clearTimeout };
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const { createDeltaClient, createStreamSession } = context.StateDelta;
const settle = () => new Promise(resolve => setImmediate(resolve));
const frames = (r, type) => r.writes.filter(x => x.includes('event: ' + type + '\n')).map(x => JSON.parse(x.split('\n').find(l => l.startsWith('data: ')).slice(6)));
function response() { return Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return !this.blocked; }, end() { this.writableEnded = true; } }); }
function brokerFixture(options = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: options.clock });
  transport.up();
  let loads = 0;
  const broker = new StateSseBroker({ relay, minimumLoadIntervalMs: 1000, changeCheckMs: 60000, heartbeatMs: 60000,
    loadState: async viewer => { loads++; return { status: 200, body: { character: { charId: viewer.characterId }, cold: 'kept' } }; }, ...options });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const open = (cid = 7, token = 'token.' + cid, extra = {}) => { const r = response(); broker.subscribe({ response: r, accountId: cid, characterId: cid, optIn: true, token, ...extra }); return r; };
  const close = () => { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); };
  return { broker, relay, transport, open, close, loads: () => loads };
}

function appFixture() {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  let resolveApi, calls = 0;
  const nodes = new Map();
  const element = selector => { if (!nodes.has(selector)) nodes.set(selector, { classList: { toggle() {} }, textContent: '', disabled: false }); return nodes.get(selector); };
  const c = vm.createContext({ setTimeout, clearTimeout, console: { error() {}, warn() {} },
    lastState: { character: { charId: 7, hp: 10 }, derived: { hp: 10, domainRevisions: { vitals: 10 } }, baseExpGained: 0, jobExpGained: 0 },
    stateStreamSession: createStreamSession(() => 'page.a'),
    api: () => { calls++; return new Promise(resolve => { resolveApi = resolve; }); },
    currentWebInterest: () => 'COMBAT_PAGE', window: { dispatchEvent() {} }, Event: class {},
    $: element, nodes, statCommandQueue: [], optimisticItemActions: new Map(), taskInProgress: () => false, afkStatusLabel: () => '掛機中', document: { activeElement: null }, duration: () => '',
  });
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setAfkStatus', 'setCharacter', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  vm.runInContext(source.slice(source.indexOf('const characterBaseStatKeys'), source.indexOf('function characterCommandMeta')), c);
  vm.runInContext(source.slice(source.indexOf('const afkStatusSupplyPhases'), source.indexOf('// G8L-211: the only writer')), c);
  c.setAfkStatus = label => { c.label = label; };
  vm.runInContext(source.slice(source.indexOf('async function refreshOnce'), source.indexOf('function applyGameEntryLeanState')), c);
  const client = createDeltaClient({ getState: () => c.lastState, apply: p => vm.runInContext('lastState = mergeDashboardState(lastState, next)', Object.assign(c, { next: p })), fullState() {}, reconnect() {} });
  c.stateDeltaClient = client;
  return { c, client, calls: () => calls, resolve: body => resolveApi(body) };
}


const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function load(c, start, end) { vm.runInContext(app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start) + start.length)), c); }
function controlFixture() {
  const h = appFixture(), c = h.c, timers = new Set(), streams = [];
  const element = () => ({classList:{contains:()=>false,toggle(){}},focus(){},addEventListener(){}});
  Object.assign(c, { authenticated:true, performance, $:element, clearInterval(){}, setInterval:()=>1,
    setTimeout(fn){ const t={fn}; timers.add(t); return t; }, clearTimeout:t=>timers.delete(t),
    socialTimer:null, socialPollActive:false, socialCursor:null, socialPollFailures:0, chatReady:false, chatCapabilities:null,
    ObservationInterest:{NO_WEB:'NO_WEB',COMBAT_PAGE:'COMBAT_PAGE'}, policyForInterest:()=>({socialPollMs:1000,statePollMs:1000}),
    positionTimer:null,eventTimer:null,statePoll:null,afkLabelHold:null, POLL_RETRY_MAX_MS:30000,
    stateStream:null,stateStreamInterest:null,stateStreamRetryTimer:null,stateStreamSeenAt:0,stateStreamRetryMs:2000,
    interest:'COMBAT_PAGE', currentWebInterest:()=>c.interest,
    EventSource: class { constructor(url){ this.url=url; this.listeners={}; streams.push(this); } addEventListener(t,fn){this.listeners[t]=fn;} close(){} },
  });
  for(const name of ['closeCombatStream','stopWebActivityHeartbeat','restartWebActivityHeartbeat','restartPositionPolling','restartEventPolling','applyChatReadiness','renderSocialDelta']) c[name]=()=>{};
  load(c,'async function pollSocial()', 'function parseFld2');
  load(c,'function showStateStreamTaken', "$('#stateStreamTakenContinue')?.addEventListener");
  load(c,'function closeStateStream()', '// G8L-211: pushed full');
  load(c,'function openStateStream(', 'async function pollEvents()');
  return {...h,timers,streams};
}

function deliver(r, stream) {
  for (const chunk of r.writes) {
    const type = chunk.match(/event: (\w+)/)?.[1];
    const data = chunk.split('\n').find(line => line.startsWith('data: '))?.slice(6);
    if (type && data) stream.listeners[type]?.({data});
  }
}
function deliver8(r, stream) {
  for (const chunk of r.writes) {
    const type = chunk.match(/event: (\w+)/)?.[1];
    const data = chunk.split('\n').find(line => line.startsWith('data: '))?.slice(6);
    const lastEventId = chunk.split('\n').find(line => line.startsWith('id: '))?.slice(4) ?? '';
    if (type && data) stream.listeners[type]?.({ data, lastEventId });
  }
}
const resumeFlag = h => new URL(h.streams.at(-1).url, 'http://fixture').searchParams.get('resume');

test('r8 A-R1 delta fallback state neither confirms Native ownership nor clears REJECT', async () => {
  const h = controlFixture(), c = h.c;
  c.stateStreamSession = createStreamSession(() => 'page.a');
  const b = brokerFixture({ fullWaitMs: 0 });
  try {
    vm.runInContext('openStateStream()', c);
    const stream = h.streams.at(-1);
    const r = b.open(7, 'page.a');
    stream.listeners.reject?.({ data: '{}' });
    assert.equal(c.stateStreamSession.isRejected(), true);
    await settle(); b.broker.tick?.(); await settle();
    assert.equal(frames(r, 'full').length, 0);
    assert.ok(r.writes.some(x => x.includes('event: state\n') && x.includes('id: fallback\n')), 'delta fallback state is marked');
    deliver8(r, stream);
    assert.equal(c.stateStreamSession.isRejected(), true, 'fallback keeps the rejection');
    assert.equal(c.stateStreamSession.connect().resume, false, 'fresh SUB intent kept');
    b.transport.emit(full(1, { hp: [20, 100] }));
  } finally { b.close(); }
});
test('r8 A-R1 control: flag-off legacy state still confirms the stream', async () => {
  const h = controlFixture(), c = h.c;
  c.stateStreamSession = createStreamSession(() => 'page.a');
  const broker = new StateSseBroker({ changeCheckMs: 60000, heartbeatMs: 60000, loadState: async () => ({ status: 200, body: { character: { charId: 7 }, derived: {}, baseExpGained: 0, jobExpGained: 0 } }) });
  try {
    vm.runInContext('openStateStream()', c);
    const r = response(); broker.subscribe({ response: r, accountId: 7, characterId: 7, optIn: true, token: 'page.a' });
    await settle();
    assert.ok(!r.writes.some(x => x.includes('id: fallback')));
    deliver8(r, h.streams.at(-1));
    assert.equal(c.stateStreamSession.connect().resume, true);
  } finally { for (const v of [...broker.viewers]) broker.close(v); }
});
test('r8 A-R2 HP-only deltas keep the position version; map/x/y and full bump it', () => {
  const h = appFixture();
  h.client.handle('full', full(1, { map: 'field', x: 1, y: 1 }));
  const base = h.client.positionVersion();
  h.client.handle('delta', delta(2, { hp: [20, 100] }));
  h.client.handle('delta', delta(3, { zeny: 5 }));
  assert.equal(h.client.positionVersion(), base);
  assert.ok(h.client.version() > 0);
  h.client.handle('delta', delta(4, { x: 5 }));
  assert.equal(h.client.positionVersion(), base + 1);
  h.client.handle('delta', delta(5, { map: 'other', x: 1, y: 1 }));
  assert.equal(h.client.positionVersion(), base + 2);
  h.client.handle('full', full(6, { map: 'other', x: 2, y: 2 }));
  assert.equal(h.client.positionVersion(), base + 3);
});
test('r8 A-R2 renderer adopts newer position read across HP-only deltas', async () => {
  const h = controlFixture(), c = h.c, renders = [];
  Object.assign(c, { authenticated: true, positionTimer: null, positionInFlight: false, minimapLive: null,
    policyForInterest: () => ({ positionPollMs: 500 }), setTimeout: () => 1, StateDelta: context.StateDelta });
  c.renderMinimap = live => { renders.push(live.playerX); };
  load(c, 'function positionPollInterval(', '// G8L-211: /api/state push.');
  load(c, 'const stateDeltaClient =', 'function reopenStateStream');
  const client = vm.runInContext('stateDeltaClient', c);
  client.handle('full', full(1, { map: 'field', x: 1, y: 1 }));
  for (let n = 0; n < 3; n++) {
    const pending = vm.runInContext('pollLivePosition()', c);
    client.handle('delta', delta(n + 2, { hp: [20 + n, 100] }));
    h.resolve({ available: true, map: 'field', x: 10 + n, y: 20, updatedAt: 2000 + n });
    await pending;
    assert.equal(c.lastState.derived.playerX, 10 + n);
  }
  assert.equal(renders.at(-1), 12);
});
test('r8 B-F3 gone then flag-off returns the viewer to legacy API loading', async () => {
  let now = 100000;
  const b = brokerFixture({ clock: () => now });
  try {
    const r = b.open(7, 'page.a');
    b.transport.emit(full(1, { hp: [20, 100] }));
    await settle();
    b.transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, ts: 1, r: 'logout' });
    assert.equal([...b.broker.viewers][0].gone, true);
    const before = b.loads();
    now += 5000;
    b.broker.applySettings({ delta: false });
    await settle();
    assert.ok(b.loads() > before, 'legacy load resumes');
    assert.ok(frames(r, 'state').length >= 1, 'legacy state delivered');
    assert.equal([...b.broker.viewers][0].gone, false);
    assert.equal(b.transport.subs.size, 0);
  } finally { b.close(); }
});
test('r8 CI notify entry lists review8', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.scripts['test:g211-notify'].split(/\s+/).includes('scripts/test-g211-review8.mjs'));
});
