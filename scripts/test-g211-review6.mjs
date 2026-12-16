import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211: contract regressions for review4 F1-F8 and web-B F1-F8. No runtime/DB.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, mirrorFingerprint } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
import { createCombatLog } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { base as combatBase, events as combatEvents, item as combatItem } from './fixtures/g285-combat-frame.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const context = { setTimeout, clearTimeout };
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: context});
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
  for (const name of ['resetAppCommandScope', 'applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setAfkStatus', 'setCharacter', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  vm.runInContext(source.slice(source.indexOf('const characterBaseStatKeys'), source.indexOf('function characterCommandMeta')), c);
  vm.runInContext(source.slice(source.indexOf('const afkStatusSupplyPhases'), source.indexOf('// G8L-211: the only writer')), c);
  c.setAfkStatus = label => { c.label = label; };
  vm.runInContext(source.slice(source.indexOf('async function refreshOnce'), source.indexOf('function applyGameEntryLeanState')), c);
  const client = createDeltaClient({ getState: () => c.lastState, apply: p => vm.runInContext('lastState = mergeDashboardState(lastState, next)', Object.assign(c, { next: p })), fullState() {}, reconnect() {} });
  c.stateDeltaClient = client;
  return { c, client, calls: () => calls, resolve: body => resolveApi(body) };
}

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function load(c, start, end) { runClassicAppInContext(app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start) + start.length)), c, app); }
// G8L-285 removes both legacy events reads and combat-live merges. Real
// combat frames now render rows independently of all authoritative state fields.
for (const suspend of [false, true]) test('A-R1 combat push cannot roll back hot fields, suspend=' + suspend, () => {
  const h = appFixture(), rows = [];
  h.client.handle('full', full(1));
  h.client.handle('delta', delta(2, {hp:[20,100]}));
  if (suspend) h.client.suspend();
  const log = createCombatLog({renderEvent: row => rows.push(row), renderMarker() {}, requestBase() {}});
  const ctx = {characterId:150001,generation:1,taken:false};
  log.handle(combatBase(),ctx); log.handle(combatEvents([combatItem(1)]),ctx);
  assert.equal(h.c.lastState.derived.hp,20); assert.equal(h.client.lastId(),'e1:2');
  assert.equal(rows.length,1); assert.equal(h.calls(),0);
});
test('A-R1 retired LOG live readers remain absent', () => {
  assert.doesNotMatch(app,/function mergeCombatLive\(|function loadEventsOnce\(/);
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
  load(c,'function openStateStream(', 'function setCharacterHeader');
  return {...h,timers,streams};
}
for(const inFlight of [false,true]) test('A-R2 actual continueHere starts one social read and no timer, inFlight=' + inFlight,async()=>{
  const h=controlFixture(); const c=h.c; const reads=[];
  c.api=()=>new Promise(resolve=>reads.push(resolve));
  c.restartStatePolling=()=>{};
  if(inFlight) void vm.runInContext('loadSocialOnce()',c);
  vm.runInContext('stateStreamTakenOver()',c);
  const before=reads.length;
  vm.runInContext('continueHere(); continueHere()',c);
  assert.equal(reads.length-before,1, 'one read for the new owner, even on a duplicate press');
  if(inFlight) {
    reads[0]({cursor:99,events:[]}); await settle();
    assert.equal(c.socialCursor,null, 'the old owner cannot adopt its late result');
    assert.ok(c.socialLoadActive, 'the old finally cannot release the new read');
  }
  reads.at(-1)({cursor:1,events:[]}); await settle();
  assert.equal(c.socialCursor,1);
  assert.equal(h.timers.size,0); assert.equal(c.socialLoadActive,false);
});
test('A-R4 actual page restart carries last id through broker and sends Native-compatible SUB',()=>{
  const h=controlFixture(); const {transport,sockets}=transportFixture(); const relay=new PaNotifyRelay({transport});
  const broker=new StateSseBroker({relay,loadState:async()=>({status:200,body:{character:{charId:7}}})}); broker.applySettings({delta:true});
  try {
    vm.runInContext('restartStatePolling()',h.c);
    h.streams[0].listeners.full({data:JSON.stringify(full(10))});
    h.c.interest='INVENTORY_PAGE'; vm.runInContext('restartStatePolling()',h.c);
    assert.equal(h.streams.length,1,'PK-W3: an interest change stays on the same stream');
    vm.runInContext('closeStateStreamTemporarily(); openStateStream()',h.c); // a real restart (reopenStateStream's two steps): carries the last id
    assert.equal(h.streams.length,2);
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
