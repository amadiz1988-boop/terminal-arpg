// G8L-211 round 7 regressions. Real app/broker with isolated transport and DOM doubles.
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
    positionTimer:null,eventTimer:null,streamWatchdog:null,afkLabelHold:null, POLL_RETRY_MAX_MS:30000,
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
for (const empty of [false, true]) test('r7 A-R1 ring replay restores authority before a new events read, empty='+empty, async()=>{
  const h=controlFixture(), c=h.c;
  Object.assign(c,{eventPollActive:false,eventPollRestartRequested:false,nativeLogGeneration:1,eventPollFailures:0,
    eventApiUrl:()=>'/api/events',eventPollInterval:()=>1000,combatStreamActive:false});
  for(const n of ['updateNativeLogMap','renderNativeCombatDelta','renderNativeLogFreshness','renderEventDelta','renderGameplayLogDelta'])c[n]=()=>{};
  load(c,'async function pollEvents()', 'function setCharacterHeader');
  const b=brokerFixture({loadState:()=>new Promise(()=>{})});
  try {
    vm.runInContext('openStateStream()',c);
    const first=b.open(7,'page.a'); b.transport.emit(full(1,{hp:[20,100]}));
    deliver(first,h.streams.at(-1)); h.streams.at(-1).onerror();
    if(!empty)b.transport.emit(delta(2,{hp:[30,100]}));
    vm.runInContext('openStateStream()',c);
    const q=new URL(h.streams.at(-1).url,'http://fixture').searchParams;
    const resumed=b.open(7,q.get('token'),{resume:q.get('resume')==='1',lastEventId:q.get('lastEventId')});
    assert.equal(frames(resumed,'full').length,0);
    assert.equal(frames(resumed,'delta').length,empty?0:1);
    deliver(resumed,h.streams.at(-1));
    const pending=vm.runInContext('pollEvents()',c);
    h.resolve({interest:'COMBAT_PAGE',lines:[],live:{hp:10,cold:'kept',domainRevisions:{vitals:10}}}); await pending;
    assert.equal(c.lastState.derived.hp,empty?20:30);
    assert.equal(c.lastState.derived.cold,'kept');
    assert.equal(h.client.lastId(),empty?'e1:1':'e1:2');
    h.client.suspend();
    assert.equal(h.client.authoritative({derived:{hp:40}},h.client.version()).derived.hp,40,'hub-down fresh fallback');
  } finally {b.close();}
});
test('r7 A-R1 consecutive delta alone re-arms authority; unrelated heartbeat does not',()=>{
  const h=appFixture(); h.client.handle('full',full(1));h.client.suspend();
  for(const heartbeat of [{timestamp:1},{epoch:'other',seq:1},{epoch:'e1',seq:0}]){
    h.client.handle('heartbeat',heartbeat);
    assert.equal(h.client.authoritative({derived:{hp:40}}).derived.hp,40);
  }
  h.client.handle('delta',delta(2,{hp:[20,100]}));
  assert.equal(h.client.authoritative({derived:{hp:10}}).derived.hp,20);
});
for(const pushed of [true,false])test('r7 A-R2 deferred position preserves map full with fallback, pushed='+pushed,async()=>{
  const h=appFixture(),c=h.c;const renders=[];
  Object.assign(c,{authenticated:true,positionTimer:null,positionInFlight:false,minimapLive:null,
    policyForInterest:()=>({positionPollMs:500}),setTimeout:()=>1,StateDelta:context.StateDelta});
  c.renderMinimap=live=>{c.minimapLive=live;renders.push({map:live.map,x:live.playerX,y:live.playerY});};
  load(c,'function positionPollInterval(', '// G8L-211: /api/state push.');
  load(c,'const stateDeltaClient =', 'function reopenStateStream');
  const client=vm.runInContext('stateDeltaClient',c);
  client.handle('full',full(1,{map:'oldmap',x:1,y:1}));
  if(!pushed)client.suspend();
  const pending=vm.runInContext('pollLivePosition()',c);
  if(pushed)client.handle('full',{...full(2,{map:'newmap',x:20,y:20}),ts:300});
  h.resolve({available:true,map:'oldmap',x:10,y:10,updatedAt:200});await pending;
  assert.equal(c.positionTimer,1,'next position poll remains scheduled');
  assert.equal(c.positionInFlight,false);
  assert.equal(c.lastState.derived.map,pushed?'newmap':'oldmap');
  assert.equal(c.lastState.derived.playerX,pushed?20:10);
  assert.equal(renders.at(-1).map,pushed?'newmap':'oldmap');
  assert.equal(renders.at(-1).x,pushed?20:10);
  if(pushed){assert.equal(c.lastState.character.map,'newmap');assert.equal(c.lastState.character.x,20);}
});
for(const competitor of [true,false])test('r7 B-F1 legacy state resume preserves current holder, competitor='+competitor,async()=>{
  const h=controlFixture(),c=h.c; let nextToken=0;
  c.stateStreamSession=createStreamSession(()=> 'page.'+(++nextToken));
  const broker=new StateSseBroker({changeCheckMs:60000,heartbeatMs:60000,loadState:async()=>({status:200,body:{character:{charId:7},derived:{},baseExpGained:0,jobExpGained:0}})});
  const open=()=>{const q=new URL(h.streams.at(-1).url,'http://fixture').searchParams;const r=response();broker.subscribe({response:r,accountId:7,characterId:7,optIn:true,token:q.get('token'),resume:q.get('resume')==='1'});return r;};
  try {
    vm.runInContext('openStateStream()',c);const a=open();await settle();assert.equal(frames(a,'state').length,1);deliver(a,h.streams.at(-1));
    broker.close([...broker.viewers][0]);
    const b=response();if(competitor)broker.subscribe({response:b,accountId:7,characterId:7,optIn:true,token:'page.b'});
    vm.runInContext('closeStateStream();openStateStream()',c);const resumed=open();
    assert.equal(frames(b,'taken').length,0,'automatic resume must never evict newer page');
    assert.equal(new URL(h.streams.at(-1).url,'http://fixture').searchParams.get('resume'),'1');
    if(competitor){
      assert.equal(frames(resumed,'taken').length,1);deliver(resumed,h.streams.at(-1));
      assert.equal(c.stateStreamSession.isTaken(),true);
      vm.runInContext('continueHere()',c);const fresh=open();
      assert.equal(new URL(h.streams.at(-1).url,'http://fixture').searchParams.has('resume'),false);
      assert.equal(frames(b,'taken').length,1,'explicit button takes over');assert.equal(fresh.writableEnded,undefined);
    }else{assert.equal(frames(resumed,'taken').length,0);assert.equal(broker.viewers.size,1);}
  }finally{for(const v of [...broker.viewers])broker.close(v);}
});
test('r7 B-F2 notify CI entry includes review6 and review7 and preserves polling guard',()=>{
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const command=pkg.scripts['test:g211-notify'];
  for(const file of ['scripts/test-g211-review6.mjs','scripts/test-g211-review7.mjs'])assert.ok(command.split(/\s+/).includes(file),file);
  assert.match(command,/&& node scripts\/check-no-state-polling\.mjs/);
  const ci=readFileSync(new URL('../.github/workflows/ci.yml',import.meta.url),'utf8');
  assert.match(ci,/run: npm run test:g211-notify/);
});
