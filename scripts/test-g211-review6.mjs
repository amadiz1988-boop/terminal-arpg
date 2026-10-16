import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211: contract regressions for review4 F1-F8 and web-B F1-F8. No runtime/DB.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import vm from 'node:vm';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, mirrorFingerprint } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
const context = { setTimeout, clearTimeout };
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const { createDeltaClient, createStreamSession, project } = context.StateDelta;
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
const frames = (r, type) => r.writes.filter(x => x.includes('event: ' + type + '\n')).map(x => JSON.parse(x.split('\n').find(l => l.startsWith('data: ')).slice(6)));
function response() { return Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return !this.blocked; }, end() { this.writableEnded = true; } }); }
function transportFixture() {
  const sockets = [], timers = [];
  const transport = new TcpHubTransport({ port: 1, connect: () => {
    const socket = Object.assign(new EventEmitter(), { writes: [], setEncoding() {}, setNoDelay() {}, write(x) { this.writes.push(x); return !this.blocked; }, destroy() { this.destroyed = true; } });
    sockets.push(socket); return socket;
  }, setTimer: fn => { const t = { fn }; timers.push(t); return t; }, clearTimer: t => { t.cleared = true; } });
  transport.start(); return { transport, sockets, timers };
}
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
    stateStreamSession: createStreamSession(() => 'page.a'), connectionLock: null,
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
function liveFixture() {
  const h = appFixture(), c = h.c;
  Object.assign(c, { authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE', QUEST_PAGE: 'QUEST_PAGE' },
    eventPollActive: false, eventPollRestartRequested: false, nativeLogGeneration: 1, eventPollFailures: 0, combatStreamActive: false,
    eventApiUrl: () => '/api/events', eventPollInterval: () => 1000, eventTimer: null, performance,
    setTimeout: () => 1, clearTimeout() {}, POLL_RETRY_MAX_MS: 30000, renders: [] });
  for (const name of ['updateNativeLogMap','renderNativeCombatDelta','renderNativeLogFreshness','renderEventDelta','renderGameplayLogDelta','setCharacterHeader','renderJobChange','renderTaskActionLog']) c[name] = () => {};
  c.renderMinimap = live => c.renders.push(live);
  load(c, 'function mergeCombatLive', 'async function recoverCombatStream');
  load(c, 'async function loadEventsOnce()', 'function setCharacterHeader');
  return h;
}
for (const suspend of [false, true]) test('A-R1 deferred events live preserves newer hot fields and accepts cold fields, suspend=' + suspend, async () => {
  const h = liveFixture(); h.client.handle('full', full(1));
  const pending = vm.runInContext('loadEventsOnce()', h.c);
  h.client.handle('delta', delta(2, {hp:[20,100]})); if (suspend) h.client.suspend();
  h.resolve({ interest:'COMBAT_PAGE', lines:[], live:{hp:10, cold:'kept', domainRevisions:{vitals:10}} }); await pending;
  assert.equal(h.c.lastState.derived.hp,20); assert.equal(h.c.lastState.derived.cold,'kept');
  assert.ok(h.c.renders.every(live => live.hp === 20)); assert.equal(h.client.lastId(),'e1:2');
});
test('A-R1 real combat live merge preserves notify hot fields', () => {
  const h=liveFixture(); h.client.handle('full',full(1)); h.client.handle('delta',delta(2,{hp:[20,100]}));
  vm.runInContext('mergeCombatLive({hp:10,cold:"combat",domainRevisions:{vitals:10}})',h.c);
  assert.equal(h.c.lastState.derived.hp,20); assert.equal(h.c.lastState.derived.cold,'combat');
});
function controlFixture() {
  const h = appFixture(), c = h.c, timers = new Set(), streams = [];
  const element = () => ({classList:{contains:()=>false,toggle(){}},focus(){},addEventListener(){}});
  Object.assign(c, { StateDelta: { ...context.StateDelta, createConnectionLock() {}, createResubscriber() {} }, authenticated:true, performance, $:element, clearInterval(){}, setInterval:()=>1,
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
for(const inFlight of [false,true]) test('A-R2 actual continueHere starts one social read and no timer, inFlight=' + inFlight,async()=>{
  const h=controlFixture(); const c=h.c; let calls=0, resolve;
  c.api=()=>{calls++; return new Promise(r=>{resolve=r;});};
  c.restartStatePolling=()=>{};
  if(inFlight) void vm.runInContext('loadSocialOnce()',c);

  vm.runInContext('stateStreamTakenOver(); continueHere(); continueHere()',c);
  assert.equal(calls,1); resolve({cursor:1,events:[]}); await settle();
  assert.equal(h.timers.size,0); assert.equal(c.socialLoadActive,false);
});
test('A-R4 actual page restart carries last id through broker and sends Native-compatible SUB',()=>{
  const h=controlFixture(); const {transport,sockets}=transportFixture(); const relay=new PaNotifyRelay({transport});
  const broker=new StateSseBroker({relay,loadState:async()=>({status:200,body:{character:{charId:7}}})}); broker.applySettings({delta:true});
  try {
    vm.runInContext('restartStatePolling()',h.c);
    h.streams[0].listeners.full({data:JSON.stringify(full(10))});
    h.c.interest='INVENTORY_PAGE'; vm.runInContext('restartStatePolling()',h.c);
    const query=new URL(h.streams.at(-1).url,'http://fixture').searchParams;
    assert.equal(query.get('lastEventId'),'e1:10'); assert.equal(query.get('lastCid'),'7');
    broker.subscribe({response:response(),accountId:7,characterId:7,optIn:true,token:query.get('token'),resume:query.get('resume')==='1',lastEventId:query.get('lastEventId')});
    sockets[0].emit('connect'); assert.equal(sockets[0].writes[0],'SUB 7 page.a\n');
  } finally { for(const v of [...broker.viewers])broker.close(v);relay.stop(); }
});

test('B-F1 deferred API cannot roll back newer full/delta after hub down; only Native full resumes delivery',async()=>{
  const pending=[]; const h=brokerFixture({minimumLoadIntervalMs:0,fullWaitMs:0,loadState:()=>new Promise(resolve=>pending.push(resolve))});
  try {
    const r=h.open(); h.transport.emit(full(1));
    wakeForAction(h.broker,7); // explicit action owns the deferred read
    h.transport.emit(delta(2,{hp:[20,100]})); h.transport.up(false);
    pending.shift()({status:200,body:{character:{charId:7,hp:10},derived:{hp:10}}}); await settle();
    assert.equal(frames(r,'state').length,0,'stale in-flight body must be dropped');
    const v=[...h.broker.viewers][0]; if(!pending.length){v.dirty=true;void h.broker.flush();}
    pending.shift()({status:200,body:{character:{charId:7,hp:30},derived:{hp:30}}}); await settle();
    assert.equal(frames(r,'state').length,0, 'fresh body cannot replace the missing Native authority');
    h.transport.up(true); h.transport.emit(full(3,{hp:[40,100]}));
    assert.equal(frames(r,'full').at(-1).f.hp[0],40);
  } finally { h.close(); for(const resolve of pending)resolve({status:200,body:{character:{charId:7}}}); await settle(); }
});
for(const terminal of ['full','gone']) test('B-F2 pending fresh SUB ignores old '+terminal+' before drain/disconnect',()=>{
  const {transport,sockets,timers}=transportFixture(); const seen=[];transport.onEvent(e=>seen.push(e));
  try {
    transport.subscribe(7,'page.a'); sockets[0].emit('connect'); sockets[0].emit('data',JSON.stringify(full(1))+'\n');
    sockets[0].blocked=true;transport.send('PING');transport.subscribe(7,'page.b');
    sockets[0].emit('data',JSON.stringify(terminal==='full'?full(2):{v:1,t:'gone',cid:7,epoch:'e1',seq:2})+'\n');
    assert.equal(transport.subscriptions.get(7).established,false);assert.equal(seen.length,1,'old frame must not confirm browser session either');
    sockets[0].emit('close');timers.at(-1).fn();sockets[1].emit('connect');
    assert.equal(sockets[1].writes[0],'SUB 7 page.b\n');
    sockets[1].emit('data',JSON.stringify(full(3))+'\n');sockets[1].emit('close');timers.at(-1).fn();sockets[2].emit('connect');
    assert.equal(sockets[2].writes[0],'SUB 7 page.b\n');
  }finally{transport.stop();}
});
test('B-F2 drain writes pending SUB once and write(false) still permits confirmation',()=>{
  const {transport,sockets}=transportFixture();
  try{transport.subscribe(7,'page.a');sockets[0].emit('connect');sockets[0].blocked=true;transport.send('PING');transport.subscribe(7,'page.b');
    sockets[0].emit('drain');assert.equal(sockets[0].writes.at(-1),'SUB 7 page.b\n');
    sockets[0].emit('data',JSON.stringify(full(2))+'\n');assert.equal(transport.subscriptions.get(7).established,true);
    assert.equal(sockets[0].writes.filter(x=>x==='SUB 7 page.b\n').length,1);
  }finally{transport.stop();}
});
