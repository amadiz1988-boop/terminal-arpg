import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

// 12/24: 拍賣場 and 轉蛋 open inside the game page and have no stream of their own. The real caller is the game page's one
// stream (app.js, its own statements) and, on it, the receiver every panel uses (service-shell.mjs connectPagePush).
// Only the browser/HTTP and Native transport boundaries are fixtures: the broker, the relay, StateEventSource, the delta
// client, the lock, the retry and the C8 replay are the product's.
const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
it('service combat receiver has its exact F028 registry row and the F147 residual route is retired (G8L-211 PK-W1)', () => {
  const registry = JSON.parse(readFileSync(new URL('../../docs/g211/flow-registry.json', import.meta.url), 'utf8'));
  expect(registry.entries).toContainEqual({kind:'sse-event', file:'ops/ro-stack/dashboard/service-push.mjs', key:'listen:combat', flow:'F028'});
  expect(registry.entries.filter((e: {key: string; flow: string}) => e.flow === 'F147' || /combat-snapshot/.test(e.key))).toEqual([]);
  expect(registry.retiredFlows).toContainEqual(expect.objectContaining({id: 'F147', owner: 'PK-W1'}));
});
// One line per behaviour: the change, the scenario that must see it, and the assertion that names it.
const APP = '/dashboard/app.js', SHELL = '/dashboard/service-shell.mjs', DELTA = '/state-delta.js';
const mutations = [
  {name: 'native-default', scenario: 'capacity', file: APP, from: "(typeof fetch === 'function' && globalThis.StateDelta?.StateEventSource) || EventSource", to: 'EventSource', assertion: 'the page opens one fetch stream'},
  {name: 'discard-retry-after', scenario: 'capacity', file: DELTA,
    from: "retryAfterMs: response.status === 503 || response.status === 429 ? retryAfterMs(response.headers.get('retry-after')) : 0",
    to: 'retryAfterMs: 0', assertion: 'zero attempts below Retry-After floor'},
  {name: 'page-drops-retry-after', scenario: 'http503', file: APP, from: 'connectionDropped(error?.retryAfterMs ?? 0,', to: 'connectionDropped(0,', assertion: 'zero attempts below Retry-After floor'},
  {name: 'foreground-skips-the-floor', scenario: 'hidden', file: APP, from: 'if (retryRemaining > 0) stateStreamResubscribe', to: 'if (false) stateStreamResubscribe', assertion: 'zero attempts below Retry-After floor'},
  {name: 'no-reconnect', scenario: 'disabled', file: APP, from: 'if (!connectionLock.isExpired?.()) stateStreamResubscribe?.start(retryAfterMs);', to: '', assertion: 'a lost connection comes back by itself'},
  {name: 'reject-floor-ignored', scenario: 'reject', file: APP, from: 'connectionDropped(retryMs, true)', to: 'connectionDropped(0, true)', assertion: 'a refused seat waits as long as the server said'},
  {name: 'capacity-is-a-plain-loss', scenario: 'repeated429', file: APP, from: 'error?.status === 429 || error?.status === 503', to: 'false', assertion: 'two automatic retry opportunities'},
  {name: '503-is-a-plain-loss', scenario: 'repeated503', file: APP, from: ' || error?.status === 503', to: '', assertion: 'two automatic retry opportunities'},
  {name: 'reject-is-a-plain-loss', scenario: 'repeated-reject', file: APP, from: 'connectionDropped(retryMs, true)', to: 'connectionDropped(retryMs)', assertion: 'ends the shared allowance'},
  {name: 'waiting-is-a-loss', scenario: 'healthy-reconnect', file: APP, from: 'stateStreamWaiting.start(stream);', to: '', assertion: 'healthy broker no-full must outlive disconnect deadline'},
  {name: 'heartbeat-is-not-life', scenario: 'waiting', file: APP, from: '    stateStreamSeenAt = Date.now();\n    stateStreamSeenStream = stream;\n    stream.heard = true;', to: '', assertion: 'waiting for Native'},
  {name: 'taken-reclaims', scenario: 'taken', file: APP, from: 'stateStreamSession.markTaken(); ', to: '', assertion: 'never takes the character back'},
  {name: 'panel-not-told-taken', scenario: 'taken', file: SHELL, from: 'watchTaken(); onTaken(); }', to: 'watchTaken(); }', assertion: 'each open panel hears the takeover once'},
  {name: 'no-recovery-deadline', scenario: 'disconnect', file: DELTA, from: '}, deadlineMs);', to: '}, Infinity);', assertion: 'keeps the 30 s deadline'},
  {name: 'silence-not-noticed', scenario: 'hub-down', file: APP, from: '&& !stateStreamHealthy()) {', to: '&& false) {', assertion: 'a silent hub loses the stream'},
  {name: 'panel-not-told-back', scenario: 'healthy-reconnect', file: SHELL, from: "listen('native:reenter', () => onReenter({reason: 'reconnect'}));", to: '', assertion: 'each open panel hears once that the connection is back'},
  {name: 'heartbeat-unlocks', scenario: 'healthy-reconnect', file: APP, from: 'const heard = () => {', to: 'const heard = () => { connectionLock?.restored();', assertion: 'a heartbeat must not unlock'},
  {name: 'no-command-replay', scenario: 'c8', file: APP, from: 'commandReplayClient() : null)?.full(data);', to: 'commandReplayClient() : null);', assertion: 'C8 full reads each accepted pending ID exactly once'},
  {name: 'restore-does-not-reopen', scenario: 'restored', file: APP, from: '  restartCombatDelivery();\n  restartStatePolling();\n  void loadSocialOnce();', to: '  restartCombatDelivery();', assertion: 'a restored page opens one stream again'},
  {name: 'panel-hears-anyone', scenario: 'panels', file: SHELL, from: 'if (!own(state)) return;', to: '', assertion: "another character's state never reaches a panel"},
  {name: 'panel-outlives-close', scenario: 'panels', file: SHELL, from: 'return {stop: () => life.abort(),', to: 'return {stop: () => {},', assertion: 'a closed panel hears nothing'},
  {name: 'second-stream', scenario: 'panels', file: APP, from: '  if (stateStream) return;\n  closeStateStreamTemporarily();', to: '', assertion: 'one stream however often a panel or a tab opens'},
];
// VM modules read their source through fs; ordinary ESM imports go through registerHooks.
// Both use the same in-memory mutation, never a copied/modified product source file.
function mutationImport(mutation: typeof mutations[number]) {
  const preload = `import fs from 'node:fs';import {registerHooks,syncBuiltinESMExports} from 'node:module';
    const mutation=${JSON.stringify(mutation)};
    const mutate=(path,text)=>{if(!String(path).replaceAll('\\\\','/').endsWith(mutation.file))return text;
      if(typeof text!=='string')text=text.toString('utf8');
      if(text.split(mutation.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');
      return text.replace(mutation.from,mutation.to);};
    const read=fs.readFileSync;fs.readFileSync=function(path,...args){return mutate(path,read.call(this,path,...args));};
    syncBuiltinESMExports();
    registerHooks({load(url,context,next){const result=next(url,context);return result.source?{...result,source:mutate(url,result.source)}:result;}});`;
  return 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64');
}
const fixture = String.raw`
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {mock} from 'node:test';
import ts from 'typescript';
const [root, scenario] = process.argv.slice(1);
if(scenario==='healthy-reconnect')mock.timers.enable({apis:['setInterval']});
const base = pathToFileURL(root + '/');
const {StateSseBroker} = await import(new URL('ops/ro-stack/state-sse.mjs', base));
const {PaNotifyRelay} = await import(new URL('ops/ro-stack/pa-notify-relay.mjs', base));
const {FakeTransport, full} = await import(new URL('scripts/g211-notify-fixtures.mjs', base));
const {playerPageSource} = await import(new URL('scripts/lib/player-page-source.mjs', base));
const {browserRecoveryFixture} = await import(new URL('scripts/lib/browser-recovery-fixture.mjs', base));
const shared = browserRecoveryFixture();
const drain = async () => {for (let n = 0; n < 16; n++) await new Promise(setImmediate);};
let now = 1700000000000, serial = 0;
const timers = new Map(), requests = [], streams = [], navigations = [];
const setTimer = (fn, ms = 0, every = 0) => {const id = ++serial; timers.set(id, {fn, at: now + ms, every}); return id;};
const advance = async ms => {
  const until = now + ms;
  for (let limit = 0; ; limit++) {
    assert.ok(limit < 500, 'bounded fixture timers');
    const next = [...timers].filter(([, t]) => t.at <= until).sort((a,b) => a[1].at - b[1].at)[0];
    if (!next) break;
    now = next[1].at; if (next[1].every) next[1].at += next[1].every; else timers.delete(next[0]); next[1].fn(); await drain();
  }
  now = until; if(scenario==='healthy-reconnect')mock.timers.tick(ms); await drain();
};
class Node extends EventTarget {
  constructor(tag = 'div') {super(); this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.hidden = false; this.inert = false; this.disabled = false; this.textContent = ''; this.paused = true; this.style = {setProperty(){}}; const classes = new Set(); this.classList = {contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k), toggle(k,v) {const on = v ?? !classes.has(k); if (on) classes.add(k); else classes.delete(k); return on;}};}
  append(...nodes) {this.children.push(...nodes);}
  appendChild(node) {this.append(node); return node;}
  replaceChildren(...nodes) {this.children = nodes;}
  setAttribute() {} removeAttribute() {} getAttribute() {return null;}
  getBoundingClientRect() {return {top:0,left:0,right:100,bottom:100,width:100,height:100};}
  querySelectorAll() {return [];}
  contains() {return false;}
  play() {return Promise.resolve();} pause() {this.paused = true;} focus() {}
}
const nodes = new Map(), node = key => {if (!nodes.has(key)) nodes.set(key, new Node()); return nodes.get(key);};
const document = Object.assign(new EventTarget(), {hidden: false, visibilityState: 'visible', body: new Node('body'), documentElement: new Node('html'),
  querySelector: node, querySelectorAll: () => [], createElement: tag => new Node(tag)});
// Node keeps the removal of a {signal} listener weakly and can lose it to the garbage collector; a browser never does.
const window = new class extends EventTarget {
  addEventListener(type,fn,options={}) {const {signal,...rest}=typeof options==='object'?options:{capture:options};super.addEventListener(type,fn,rest);
    signal?.addEventListener('abort',()=>this.removeEventListener(type,fn,rest),{once:true});}
}();
let nativeReject;
const transport = new FakeTransport();transport.onReject = listener => {nativeReject=listener;};
const relay = new PaNotifyRelay({transport, clock: () => now, random: () => 0}); transport.up();
let stateReads = 0;
const broker = new StateSseBroker({relay, clock: () => now, heartbeatMs: scenario==='healthy-reconnect'?10000:600000, changeCheckMs: 600000,
  loadState: async () => {stateReads++; throw Error('no state/DB reads');}, log(){}});
broker.applySettings({delta:true});
const response = data => new Response(JSON.stringify(data), {headers:{'content-type':'application/json'}});
let disabled = scenario === 'disabled', http503 = scenario === 'http503';
if (scenario === 'capacity' || scenario === 'hidden' || scenario === 'repeated429') broker.maximumViewers = 0;
if (disabled) broker.applySettings({delta:true,enabled:false});
function streamFetch(url, options) {
  let controller, status, headers, ended = false;
  const body = new ReadableStream({start(c){controller = c;}});
  const record = {url, signal:options.signal, aborted:false, response:null}; streams.push(record);
  const res = Object.assign(new EventEmitter(), {
    writeHead(code,h){status=code;headers=h;},
    write(text){if (!ended) controller.enqueue(new TextEncoder().encode(text)); return true;},
    end(text){if (ended) return; if(text) this.write(text); ended=true;controller.close();}
  });
  record.response = res;
  options.signal.addEventListener('abort', () => {record.aborted=true;res.emit('close');res.end();}, {once:true});
  if(http503 || scenario==='repeated503') {http503=false;res.writeHead(503,{'content-type':'application/json','retry-after':new Date(now+30000).toUTCString()});res.end('{}');}
  else {
    const q = new URL(url,'http://fixture.invalid').searchParams;
    broker.subscribe({response:res,accountId:8,characterId:7,optIn:true,token:q.get('token'),resume:q.has('resume'),forceFull:q.has('full')});
  }
  record.status=status;record.headers=headers;
  return new Response(body,{status,headers});
}
const id = '923e4567-e89b-42d3-a456-426614174000';
const command = {commandId:id,accountId:8,charId:7,action:'service_enter',status:'CONFIRMED'};
const fetcher = async (url,options={}) => {
  url=String(url);requests.push({url,method:options.method??'GET'});
  if(url.startsWith('/api/state-stream?')) return streamFetch(url,options);
  if(url.startsWith('/api/ro/agents/7/ownership/commands/')) return response({command});
  throw Error('unexpected API read '+url);
};
const math = Object.create(Math);math.random=()=>0; // zero jitter, exact real 30-second header boundary
const context = vm.createContext({console,structuredClone,URL,URLSearchParams,AbortController,TextDecoder,TextEncoder,Response,Event,EventTarget,
  crypto:{randomUUID:()=> 'fixture-token-'+(++serial)}, Date:class extends Date {static now(){return now;}}, Math:math,
  setTimeout:setTimer,clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>setTimer(fn,ms,ms),CustomEvent,Headers,performance:{now:()=>now},dispatchEvent:window.dispatchEvent.bind(window),$:node,clearInterval:id=>timers.delete(id),
  requestAnimationFrame(){},innerWidth:1280,innerHeight:720,Audio:Node,
  document,window,addEventListener:window.addEventListener.bind(window),removeEventListener:window.removeEventListener.bind(window),
  localStorage:shared.storage,sessionStorage:shared.storage,navigator:{locks:shared.locks},fetch:fetcher,
  location:{pathname:'/',search:'',assign:url=>navigations.push(url)},
  EventSource:class {addEventListener(){} close(){}}}); // the browser's own is never used: no fetch stream then
window.location=context.location;
const modules = new Map();
function moduleFor(url) {
  const clean = new URL(url);clean.search='';clean.hash='';const key=clean.href;
  if(!modules.has(key)) modules.set(key,new vm.SourceTextModule(readFileSync(clean,'utf8'),{context,identifier:key,
    initializeImportMeta(meta){meta.url=key;},importModuleDynamically:async(spec,ref)=>{const m=moduleFor(new URL(spec,ref.identifier));if(m.status==='unlinked')await m.link(link);if(m.status==='linked')await m.evaluate();return m;}}));
  return modules.get(key);
}
const link=(spec,ref)=>moduleFor(new URL(spec,ref.identifier));
const load=async file=>{const m=moduleFor(new URL('ops/ro-stack/dashboard/'+file,base));if(m.status==='unlinked')await m.link(link);if(m.status==='linked')await m.evaluate();return m.namespace;};
// The page's own statements for its stream, by name; what they call outside the connection is a stand-in.
const app=playerPageSource(),ast=ts.createSourceFile('app.js',app,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const functions=new Set(['stateStreamHealthy','closeStateStream','closeStateStreamTemporarily','connectionDropped','reopenStateStream','commandReplayClient','openStateStream','restartStatePolling','showStateStreamTaken','stateStreamTakenOver']);
const variables=new Set(['stateStreamWaiting','stateStreamShown','stateStreamResubscribe']);
const picked=ast.statements.filter(s=>{
  if(ts.isFunctionDeclaration(s))return functions.has(s.name?.text);
  if(ts.isVariableStatement(s))return s.declarationList.declarations.some(d=>variables.has(d.name.getText(ast)));
  if(!ts.isExpressionStatement(s))return false;
  const text=s.getText(ast);
  return text.startsWith('connectionLock = ')||text.startsWith('globalThis.stateWriter = ')||text.startsWith("document.addEventListener('visibilitychange'")&&text.includes('stateStreamResubscribe')||/^window\.addEventListener\('page(?:hide|show)'/.test(text)&&text.includes('reportWebPresence');
}).map(s=>s.getText(ast));
assert.equal(picked.length,functions.size+variables.size+5,'the page statements of the stream are all found');
let panels=[];
try {
  for(const file of ['state-delta.js','command-tracking.js','state-delta-commands.js','state-delta-view.js'])await load(file);
  context.paintConnectionLock=({locked})=>{node('#game').inert=locked;};
  const stage=[
    "let stateStream=null,stateStreamSeenAt=0,stateStreamSeenStream=null,connectionLock=null,pushApplyFailed=false,inventoryLoading=false,streamWatchdog=null;",
    "let lastState={character:{charId:7},derived:{}},classicAuthLifetime=new AbortController(),classicAuthEpoch=0,audioSaveTimer=null,petSettingsSaveTimer=null,nativeLogCharacterId=0,ownSkillSound=null;const gameEntryBootstrap={character:{accountId:8,charId:7}};",
    "const authenticated=true,webViewerId='fixture',afkLabelHold=null,ObservationInterest={NO_WEB:'none',QUEST_PAGE:'quest'};",
    "const currentWebInterest=()=>'combat',policyForInterest=()=>({statePollMs:document.hidden?0:5000}),entryCharacterId=()=>7;",
    "const setInventoryLoading=v=>{inventoryLoading=v;},closeCombatStream=()=>{},restartCombatDelivery=()=>{},reportWebPresence=()=>{},loadSocialOnce=()=>{},reconcilePendingStatCommands=()=>{};",
    "const resetAppCommandScope=()=>CommandTracking.cancelAll();",
    "const applyPushed=p=>{lastState={...lastState,...p,character:{...lastState.character,...p.character},derived:{...lastState.derived,...p.derived}};return true;};",
    "const stateStreamSession=StateDelta.createStreamSession(()=>crypto.randomUUID());",
    "const stateDeltaClient=StateDelta.createDeltaClient({getState:()=>lastState,apply:applyPushed,fullState:applyPushed,reconnect:id=>reopenStateStream(id)});",
    ...picked,
    "this.page={start:()=>restartStatePolling({loadQuest:false}),taken:()=>stateStreamSession.isTaken()};",
  ].join('\n');
  vm.runInContext(stage,context,{importModuleDynamically:async spec=>{if(!/^\/(?:http-read|command-post)\.mjs/.test(spec))throw Error('not part of the connection: '+spec);const m=moduleFor(new URL('ops/ro-stack/dashboard'+spec.split('?')[0],base));if(m.status==='unlinked')await m.link(link);if(m.status==='linked')await m.evaluate();return m;}});
  const {connectPagePush}=await load('service-shell.mjs');
  // What 轉蛋 and 拍賣場 hold while they are open.
  const openPanel=()=>{const got={states:0,maps:[],back:0,taken:0,mail:0};
    got.stop=connectPagePush({characterId:7,onState:()=>{got.states++;},onPosition:({map})=>got.maps.push(map),onReenter:()=>{got.back++;},onTaken:()=>{got.taken++;},onMail:()=>{got.mail++;}}).stop;panels.push(got);return got;};
  openPanel();openPanel(); // two services opened one after the other
  context.page.start();await drain();
  assert.equal(streams.length,1,'the page opens one fetch stream: '+JSON.stringify(requests));
  const panel=node('#game');
  const emit = async(type,data) => {streams.at(-1).response.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n');await drain();};
  const pushFull=async(seq=1,extra={})=>{transport.emit({...full(seq,{map:'g8l_hub',x:19,y:16}),...extra});await drain();};
  const heard=(key,times,why)=>assert.deepEqual(panels.map(p=>p[key]),panels.map(()=>times),why);
  const visible=async hidden=>{document.hidden=hidden;document.visibilityState=hidden?'hidden':'visible';document.dispatchEvent(new Event('visibilitychange'));await drain();};
  if(scenario==='capacity'||scenario==='http503'||scenario==='hidden') {
    assert.equal(streams[0].status,scenario==='http503'?503:429);
    assert.equal(scenario==='http503'?Date.parse(streams[0].headers['retry-after'])-now:Number(streams[0].headers['retry-after'])*1000,30000);
    assert.equal(panel.inert,true);
    if(scenario==='hidden'){await advance(10000);await visible(true);await advance(10000);await visible(false);await advance(9999);}
    else await advance(29999);
    assert.equal(streams.length,1,'zero attempts below Retry-After floor');assert.deepEqual(navigations,[]);
    broker.maximumViewers=100;
    await advance(1);assert.equal(streams.length,2,'exactly one retry at actual 30s boundary');assert.deepEqual(navigations,[]);
    await pushFull();assert.equal(panel.inert,false,'accepted Native full clears capacity lock');
    heard('back',1,'each open panel hears once that the connection is back');
  } else if(scenario==='repeated429'||scenario==='repeated503'||scenario==='repeated-reject') {
    const refuse=async()=>{if(scenario==='repeated-reject'){nativeReject({cid:7,token:transport.tokens.get(7)});await drain();}};
    await refuse();
    for(let i=0;i<2;i++) {
      if(i===0){await advance(1000);await visible(true);await visible(false);}
      await advance(scenario==='repeated-reject'?(i===0?3999:4999):(i===0?28999:29999));
      assert.equal(streams.length,i+1,'refusal Retry-After floor');
      await advance(1);assert.equal(streams.length,i+2,'two automatic retry opportunities');await refuse();
    }
    assert.deepEqual(navigations,['/?disconnected=1'],'the third refusal ends the shared allowance');
    await advance(120000);assert.equal(streams.length,3,'capacity refusal retries are bounded');
  } else if(scenario==='healthy-reconnect') {
    await pushFull();streams[0].response.end();await drain();assert.equal(panel.inert,true);
    await advance(1000);assert.equal(streams.length,2);
    // Exercise the actual broker heartbeat producer, not an invented hubHealthy frame.
    for(let i=0;i<8;i++){assert.ok(i||broker.heartbeatTimer,'broker heartbeat is active');await advance(5000);}
    assert.deepEqual(navigations,[],'healthy broker no-full must outlive disconnect deadline');
    assert.equal(panel.inert,true,'a heartbeat must not unlock without a baseline');heard('back',0,'no baseline, not back yet');
    await pushFull(2);assert.equal(panel.inert,false);heard('back',1,'each open panel hears once that the connection is back');
  } else if(scenario==='disabled') {
    assert.equal(streams[0].status,503);assert.equal(streams[0].headers['retry-after'],undefined,'real disabled broker supplies no header');
    broker.applySettings({enabled:true,delta:true});await advance(1000);assert.equal(streams.length,2,'a lost connection comes back by itself');await pushFull();assert.equal(panel.inert,false);
  } else if(scenario==='reject') {
    nativeReject({cid:7,token:transport.tokens.get(7)});await drain();assert.equal(relay.metrics.rejects,1);assert.equal(streams[0].aborted,true);
    await advance(4999);assert.equal(streams.length,1,'a refused seat waits as long as the server said');assert.deepEqual(navigations,[]);
    assert.equal(transport.calls.filter(c=>c[0]==='SUB').length,1,'relay never retries a rejected Native SUB');
    await advance(1);assert.equal(streams.length,2);assert.equal(transport.calls.filter(c=>c[0]==='SUB').length,2);assert.equal(new URL(streams[1].url,'http://fixture.invalid').searchParams.has('resume'),false);
    await pushFull();assert.equal(panel.inert,false);
  } else if(scenario==='waiting') {
    for(let i=0;i<4;i++){await emit('heartbeat',{hubHealthy:true});await advance(20000);}
    assert.equal(streams.length,1,'waiting for Native is not a lost connection');assert.deepEqual(navigations,[]);heard('states',0,'nothing to show before the baseline');
    await pushFull();assert.equal(panel.inert,false);heard('states',1,'the baseline reaches each open panel once');
    await emit('gone',{v:1,cid:7,epoch:'e1',seq:2,r:'NOT_RESIDENT'});await advance(20000);await emit('heartbeat',{hubHealthy:true});await advance(20000);
    assert.equal(streams.length,1,'waiting for Native is not a lost connection');assert.deepEqual(navigations,[]);await pushFull(3);assert.equal(panel.inert,false);
  } else if(scenario==='taken') {
    await pushFull();transport.taken(7,transport.tokens.get(7));await drain();
    assert.equal(context.page.taken(),true,'never takes the character back');assert.equal(streams[0].aborted,true);heard('taken',1,'each open panel hears the takeover once');
    await visible(true);await advance(60000);await visible(false);
    const show=new Event('pageshow');Object.defineProperty(show,'persisted',{value:true});window.dispatchEvent(show);await advance(60000);
    assert.equal(streams.length,1,'never takes the character back');
  } else if(scenario==='hub-down') {
    transport.up(false);await advance(4000);await broker.tick();await drain();
    await advance(context.StateDelta.connectionHealth.silenceMs - 4000); // silence and the following recovery deadline are separate clocks
    assert.equal(streams[0].aborted,true,'a silent hub loses the stream');assert.equal(panel.inert,true);
    await advance(29999);assert.deepEqual(navigations,[]);await advance(1);assert.deepEqual(navigations,['/?disconnected=1'],'hub loss keeps the 30 s deadline');
  } else if(scenario==='disconnect') {
    await pushFull();streams[0].response.end();await drain();assert.equal(panel.inert,true);
    await advance(29999);assert.deepEqual(navigations,[]);await advance(1);assert.deepEqual(navigations,['/?disconnected=1'],'a real disconnect keeps the 30 s deadline');
  } else if(scenario==='restored') {
    await pushFull();for(const type of ['pagehide','pageshow']){const event=new Event(type);Object.defineProperty(event,'persisted',{value:true});window.dispatchEvent(event);await drain();}
    assert.equal(streams[0].aborted,true,'a page put away closes its stream');assert.equal(streams.length,2,'a restored page opens one stream again');
    await pushFull(2);assert.equal(panel.inert,false);heard('states',2,'open panels go on after a restore');
    streams[1].response.end();await drain();assert.equal(panel.inert,true);await advance(30000);assert.deepEqual(navigations,['/?disconnected=1'],'a restored page keeps the 30 s deadline');
  } else if(scenario==='panels') {
    await pushFull();const maps=want=>assert.deepEqual(panels.map(p=>p.maps),panels.map(()=>want),'every open panel follows the map, in order');maps(['g8l_hub']);
    transport.emit({v:1,t:'delta',cid:7,epoch:'e1',seq:2,ts:now,f:{map:'pay_dun00'}});await drain();maps(['g8l_hub','pay_dun00']);
    await emit('full',full(4,{map:'g8l_hub'},'foreign',99));maps(['g8l_hub','pay_dun00']);
    window.dispatchEvent(new CustomEvent('native:state',{detail:{character:{charId:99},derived:{map:'prontera'}}}));
    assert.deepEqual(panels.map(p=>p.maps),panels.map(()=>['g8l_hub','pay_dun00']),"another character's state never reaches a panel");
    const third=openPanel();context.page.start();context.page.start();await drain();await visible(true);await visible(false);
    assert.equal(streams.length,1,'one stream however often a panel or a tab opens');
    third.stop();panels.pop();await pushFull(3);maps(['g8l_hub','pay_dun00','g8l_hub']);assert.deepEqual(third.maps,[],'a closed panel hears nothing');
    assert.equal(streams[0].aborted,false,'closing a panel leaves the connection alone');
    assert.equal(requests.some(r=>/^\/api\/(?:gacha|auction)/.test(r.url)),false,'a pushed map never reads the service again');
  } else if(scenario==='c8') {
    await pushFull();
    await context.CommandTracking.post(async()=>({data:{command:{...command,status:'QUEUED'}}}),{commandId:id,charId:7});await drain();
    await pushFull(2,{epoch:'e2'});await drain();
    const reads=requests.filter(r=>r.url.startsWith('/api/ro/agents/7/ownership/commands/'));assert.equal(reads.length,1,'C8 full reads each accepted pending ID exactly once');
    assert.equal(context.StateDelta.commands.latest(id)?.status,'CONFIRMED');
    await emit('command',{cid:99,command:{...command,charId:99,status:'REJECTED'}});
    assert.equal(context.StateDelta.commands.latest(id)?.status,'CONFIRMED','foreign command cannot overwrite terminal');
  } else throw Error('unknown scenario');
  const before=streams.length,told=JSON.stringify(panels);for(const p of panels)p.stop();
  window.dispatchEvent(new CustomEvent('native:state',{detail:{character:{charId:7},derived:{map:'g8l_hub'}}}));window.dispatchEvent(new CustomEvent('native:reenter'));
  assert.equal(JSON.stringify(panels),told,'a closed panel hears nothing');
  node('#game').classList.add('hidden');context.page.start();await drain(); // left the game: 選角 closes the stream (restartStatePolling)
  assert.ok(streams.every(s=>s.aborted||s.status!==200),'leaving the game aborts every accepted fetch stream');
  const afterStop=[...navigations];await visible(true);await visible(false);await advance(60000);assert.equal(streams.length,before,'a page that left the game never opens a stream');assert.deepEqual(navigations,afterStop);
  assert.equal(stateReads,0,'no state/DB reads');assert.equal(transport.snapshots.length,streams.filter(s=>s.status===200).length,'one bounded initial SNAP per accepted no-mirror connect, no waiting/event SNAP');
  assert.equal(requests.some(r=>/combat-snapshot|live-position|\/api\/state\?/.test(r.url)),false);
  assert.equal(requests.some(r=>r.method!=='GET'),false,'fixture must not send game writes');
  console.log(JSON.stringify({scenario,streams:streams.length,stateReads,commandReads:requests.filter(r=>r.url.startsWith('/api/ro/agents/7/ownership/commands/')).length,virtualMs:now-1700000000000}));
} finally {
  context.CommandTracking?.cancelAll();for(const s of streams)if(!s.signal.aborted)s.response.emit('close');
  for(const v of [...broker.viewers])broker.close(v);relay.stop();
}
`;

const scenarios = ['capacity', 'http503', 'disabled', 'reject', 'hidden', 'waiting', 'taken', 'disconnect', 'hub-down', 'c8',
  'healthy-reconnect', 'repeated429', 'repeated503', 'repeated-reject', 'panels', 'restored'];
it('every scenario has a mutant of its own', () => {
  expect(scenarios.filter(name => !mutations.some(mutation => mutation.scenario === name))).toEqual([]);
});
for (const scenario of scenarios) it(`the game page's one stream, with panels open: ${scenario}`, async () => {
  const {stdout, stderr} = await run(process.execPath, ['--max-old-space-size=1024', '--experimental-vm-modules',
    '--input-type=module', '-e', fixture, root, scenario], {
    cwd: root, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
  }).catch(error => {throw new Error(`${scenario}: ${error.stderr || error.message}`);});
  console.log(stdout.trim());
  expect(stderr.replace(/\(node:\d+\) ExperimentalWarning: VM Modules is an experimental feature and might change at any time\r?\n/g, '')
    .replace(/\(Use .* to show where the warning was created\)\r?\n/g, '').trim()).toBe('');
}, 40_000);

for (const mutation of mutations)
  it(`mutant killed: ${mutation.name}`, async () => {
    const result = await run(process.execPath, ['--max-old-space-size=1024', '--experimental-vm-modules',
      '--import=' + mutationImport(mutation), '--input-type=module', '-e', fixture, root, mutation.scenario], {
      cwd: root, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
    }).then(value => ({code: 0, stderr: value.stderr}), error => ({code: error.code, stderr: String(error.stderr)}));
    expect(result.code, 'mutant must fail through a public-behavior assertion').toBe(1);
    expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]');
    expect(result.stderr).toContain(mutation.assertion);
    expect(result.stderr).not.toMatch(/(?:TypeError|ReferenceError|SyntaxError|MUTATION_TARGET_NOT_UNIQUE)/);
    console.log(`CALLER_MUTATION_KILLED ${mutation.name}`);
  }, 40_000);
