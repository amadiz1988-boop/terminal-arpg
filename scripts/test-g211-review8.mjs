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
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){}, setTimeout, clearTimeout, console: { error() {}, warn() {} },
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
    positionTimer:null,eventTimer:null,streamWatchdog:null,afkLabelHold:null, POLL_RETRY_MAX_MS:30000,
    stateStream:null,stateStreamInterest:null,stateStreamRetryTimer:null,stateStreamSeenAt:0,stateStreamRetryMs:2000,
    interest:'COMBAT_PAGE', currentWebInterest:()=>c.interest,
    EventSource: class { constructor(url){ this.url=url; this.listeners={}; streams.push(this); } addEventListener(t,fn){this.listeners[t]=fn;} close(){} },
  });
  for(const name of ['closeCombatStream','stopWebActivityHeartbeat','restartWebActivityHeartbeat','restartPositionPolling','restartEventPolling','applyChatReadiness','renderSocialDelta']) c[name]=()=>{};
  c.loadEventsOnce = () => {}; c.socialLoadActive = false;
  load(c,'async function loadSocialOnce()', 'function parseFld2');
  load(c,'function showStateStreamTaken', "$('#stateStreamTakenContinue')?.addEventListener");
  load(c,'function closeStateStream()', '// G8L-211: pushed full');
  load(c,'function openStateStream(', 'async function loadEventsOnce()');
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

test('r8 A-R1 missing full never sends fallback state or clears REJECT', async () => {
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
    assert.ok(!r.writes.some(x => x.includes('event: state\n')), 'no API fallback state');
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
    assert.ok(r.writes.some(x => x.includes('event: state\n') && x.includes('id: legacy\n')), 'legacy state resets the SSE id');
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

const item = (i, n, id = 501) => ({ i, id, n });
test('r8 fix8b interleaved: every field in one batch and across 300 ms batches ends at its latest value', () => {
  const h = appFixture(), s = () => h.c.lastState;
  h.client.handle('full', full(1, { map: 'field', x: 1, y: 1, sp: [5, 50], zeny: 100, weight: [10, 500], inv: { gen: 1, d: [item(2, 3)] } }));
  // 300 ms batch 1: several fields in the same batch, each its own delta frame.
  h.client.handle('delta', delta(2, { hp: [20, 100] }));
  h.client.handle('delta', delta(3, { sp: [6, 50], zeny: 150, weight: [12, 500] }));
  h.client.handle('delta', delta(4, { map: 'other', x: 7, y: 8 }));
  h.client.handle('delta', delta(5, { inv: { gen: 2, d: [item(2, 5), item(3, 1, 502)] } }));
  assert.deepEqual([s().character.hp, s().derived.sp, s().derived.zeny, s().derived.weight, s().derived.map, s().derived.playerX, s().derived.playerY], [20, 6, 150, 12, 'other', 7, 8]);
  // Between batches only the position changes: HP/SP/zeny/weight/items stay.
  h.client.handle('delta', delta(6, { y: 9 }));
  assert.deepEqual([s().character.hp, s().derived.sp, s().derived.zeny, s().derived.weight, s().derived.playerX, s().derived.playerY], [20, 6, 150, 12, 7, 9]);
  // Batch 2: HP and items again, an item removal, position untouched.
  h.client.handle('delta', delta(7, { hp: [30, 100], inv: { gen: 3, d: [item(3, 0, 502)] } }));
  h.client.handle('delta', delta(8, { sp: [9, 50], weight: [8, 500], zeny: 90 }));
  const inv = s().inventory;
  assert.equal(JSON.stringify(inv.map(x => [x.inventoryIndex, x.amount])), '[[2,5]]');
  assert.deepEqual([s().character.hp, s().character.sp, s().character.zeny, s().derived.weight, s().derived.map, s().derived.playerX, s().derived.playerY], [30, 9, 90, 8, 'other', 7, 9]);
  assert.equal(s().inventoryGeneration, 3);
});

function eventsPositionFixture() {
  const h = positionFixture(), c = h.c;
  Object.assign(c, { ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE', QUEST_PAGE: 'QUEST_PAGE' },
    eventPollActive: false, eventPollRestartRequested: false, nativeLogGeneration: 1, eventPollFailures: 0, combatStreamActive: false,
    eventApiUrl: () => '/api/events', eventPollInterval: () => 1000, eventTimer: null, POLL_RETRY_MAX_MS: 30000 });
  for (const name of ['updateNativeLogMap', 'renderNativeCombatDelta', 'renderNativeLogFreshness', 'renderEventDelta', 'renderGameplayLogDelta', 'setCharacterHeader', 'renderJobChange', 'renderTaskActionLog']) c[name] = () => {};
  load(c, 'function mergeCombatLive', 'async function recoverCombatStream');
  load(c, 'async function loadEventsOnce()', 'function setCharacterHeader');
  return h;
}

test('r8 B-F3 gone then flag-off closes the stream without an API load', async () => {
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
    assert.equal(b.loads(), before, 'no disable-triggered load');
    assert.equal(frames(r, 'state').length, 0, 'no fallback state');
    assert.equal(b.broker.viewers.size, 0);
    assert.equal(r.writableEnded, true);
    assert.equal(b.transport.subs.size, 0);
  } finally { b.close(); }
});
test('r8 CI notify entry lists review8', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.scripts['test:g211-notify'].split(/\s+/).includes('scripts/test-g211-review8.mjs'));
});
