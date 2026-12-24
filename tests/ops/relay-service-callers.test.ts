import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

// PLAN ①b/c/e: execute the unchanged, complete service entry modules, not extracted callbacks.
// Only the browser/HTTP and Native transport boundaries are fixtures. In particular neither
// connectServicePush, StateEventSource, the delta client, nor C8 replay is substituted.
const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
it('service combat receiver has its exact F028 registry row and the F147 residual route is retired (G8L-211 PK-W1)', () => {
  const registry = JSON.parse(readFileSync(new URL('../../docs/g211/flow-registry.json', import.meta.url), 'utf8'));
  expect(registry.entries).toContainEqual({kind:'sse-event', file:'ops/ro-stack/dashboard/service-push.mjs', key:'listen:combat', flow:'F028'});
  expect(registry.entries.filter((e: {key: string; flow: string}) => e.flow === 'F147' || /combat-snapshot/.test(e.key))).toEqual([]);
  expect(registry.retiredFlows).toContainEqual(expect.objectContaining({id: 'F147', owner: 'PK-W1'}));
});
const mutations = [
  {name: 'native-default', file: '/service-push.mjs',
    from: 'EventSourceImpl = globalThis.StateDelta.StateEventSource', to: 'EventSourceImpl = globalThis.EventSource',
    assertion: 'real caller must open one fetch stream'},
  {name: 'discard-retry-after', file: '/state-delta.js',
    from: "retryAfterMs: response.status === 503 || response.status === 429 ? retryAfterMs(response.headers.get('retry-after')) : 0",
    to: 'retryAfterMs: 0', assertion: 'zero attempts below Retry-After floor'},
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
const [root, caller, scenario] = process.argv.slice(1);
if(scenario==='healthy-reconnect')mock.timers.enable({apis:['setInterval']});
const base = pathToFileURL(root + '/');
const {StateSseBroker} = await import(new URL('ops/ro-stack/state-sse.mjs', base));
const {PaNotifyRelay} = await import(new URL('ops/ro-stack/pa-notify-relay.mjs', base));
const {FakeTransport, full} = await import(new URL('scripts/g211-notify-fixtures.mjs', base));
const {browserRecoveryFixture} = await import(new URL('scripts/lib/browser-recovery-fixture.mjs', base));
const shared = browserRecoveryFixture();
const drain = async () => {for (let n = 0; n < 16; n++) await new Promise(setImmediate);};
let now = 1700000000000, serial = 0;
const timers = new Map(), requests = [], streams = [], navigations = [];
const setTimer = (fn, ms = 0) => {const id = ++serial; timers.set(id, {fn, at: now + ms}); return id;};
const advance = async ms => {
  const until = now + ms;
  for (let limit = 0; ; limit++) {
    assert.ok(limit < 500, 'bounded fixture timers');
    const next = [...timers].filter(([, t]) => t.at <= until).sort((a,b) => a[1].at - b[1].at)[0];
    if (!next) break;
    now = next[1].at; timers.delete(next[0]); next[1].fn(); await drain();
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
  play() {return Promise.resolve();} pause() {this.paused = true;}
}
const nodes = new Map(), node = key => {if (!nodes.has(key)) nodes.set(key, new Node()); return nodes.get(key);};
const document = Object.assign(new EventTarget(), {hidden: false, body: new Node('body'), documentElement: new Node('html'),
  querySelector: node, querySelectorAll: () => [], createElement: tag => new Node(tag)});
const window = new EventTarget();
let nativeReject;
const transport = new FakeTransport();transport.onReject = listener => {nativeReject=listener;};
const relay = new PaNotifyRelay({transport, clock: () => now, random: () => 0}); transport.up();
let stateReads = 0;
const broker = new StateSseBroker({relay, clock: () => now, heartbeatMs: scenario==='healthy-reconnect'?10000:600000, changeCheckMs: 600000,
  loadState: async () => {stateReads++; throw Error('no state/DB reads');}, log(){}});
broker.applySettings({delta:true});
const snapshot = {accountId:8,charId:7,consistent:true,revision:10,map:'g8l_hub',onHub:true,available:false,
  native:{revision:10,wallet:{balance:100},admission:{service_gacha_draw:false}},
  mail:[],attachments:[],items:{},market:[],myListings:[],orders:[],myOrders:[],inventory:[],watches:[],watchListings:[],watchOrders:[]};
if(scenario==='native-map') {snapshot.available=true;snapshot.native.admission.service_gacha_draw=true;snapshot.native.machines={refine:{prices:{'1':5,'10':50},admission:{'1':true,'10':true}}};}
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
  if(url==='/api/gacha' || url.startsWith('/api/auction/snapshot?')) return response(snapshot);
  if(url==='/api/preferences') return response({preferences:{}});
  if(url.endsWith('/gods/pools.json')) return response({machines:{multi: {label: '綜合',prizes:[]}},shared:[]});
  if(url.endsWith('/gods/manifest-r2.json')) return response({machines:[{name:'轉蛋',idleFocus:[0.5,0.5]}],timeline:{}});
  if(url.endsWith('/exchange/manifest.json')) return response({scene:{name:'兌換',idleFocus:[0.5,0.5]}});
  if(url.startsWith('/api/ro/agents/7/ownership/commands/')) return response({command});
  if(!url.startsWith('/api/')) return response({});
  throw Error('unexpected API read '+url);
};
const math = Object.create(Math);math.random=()=>0; // zero jitter, exact real 30-second header boundary
const context = vm.createContext({console,structuredClone,URL,URLSearchParams,AbortController,TextDecoder,TextEncoder,Response,Event,EventTarget,
  crypto:{randomUUID:()=> 'fixture-token-'+(++serial)}, Date:class extends Date {static now(){return now;}}, Math:math,
  setTimeout:setTimer,clearTimeout:id=>timers.delete(id),setInterval:setTimer,clearInterval:id=>timers.delete(id),
  requestAnimationFrame(){},innerWidth:1280,innerHeight:720,Audio:Node,
  document,window,addEventListener:window.addEventListener.bind(window),removeEventListener:window.removeEventListener.bind(window),
  localStorage:shared.storage,sessionStorage:shared.storage,navigator:{locks:shared.locks},fetch:fetcher,
  location:{pathname:'/poc/'+caller+'-v1/live.html',search:'',assign:url=>navigations.push(url)},
  EventSource:class {constructor(){throw Error('native EventSource must not be used');}}});
window.location=context.location;
const modules = new Map();
function moduleFor(url) {
  const clean = new URL(url);clean.search='';clean.hash='';const key=clean.href;
  if(!modules.has(key)) modules.set(key,new vm.SourceTextModule(readFileSync(clean,'utf8'),{context,identifier:key,
    initializeImportMeta(meta){meta.url=key;},importModuleDynamically:async(spec,ref)=>{const m=moduleFor(new URL(spec,ref.identifier));if(m.status==='unlinked')await m.link(link);if(m.status==='linked')await m.evaluate();return m;}}));
  return modules.get(key);
}
const link=(spec,ref)=>moduleFor(new URL(spec,ref.identifier));
const entry=moduleFor(new URL('ops/ro-stack/dashboard/poc/'+caller+'-v1/'+(caller==='gacha'?'app.js':'live-bootstrap.mjs'),base));
try {
  await entry.link(link);await entry.evaluate();await drain();
  assert.equal(streams.length,1,'real caller must open one fetch stream: '+node('.preview-note').textContent+' '+JSON.stringify(requests));
  const panel=node(caller==='gacha'?'#win':'#auction');
  const emit = async(type,data) => {streams.at(-1).response.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n');await drain();};
  const pushFull=async(seq=1,extra={})=>{transport.emit({...full(seq,{map:'g8l_hub',x:19,y:16}),...extra});await drain();};
  const stop=async()=>{if(caller==='gacha')node('#closeBtn').onclick();else window.AUCTION_LIVE.close();await drain();};
  const visible=async hidden=>{document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'));await drain();};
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
  } else if(scenario==='repeated429'||scenario==='repeated503'||scenario==='repeated-reject') {
    const refuse=async()=>{if(scenario==='repeated-reject'){nativeReject({cid:7,token:transport.tokens.get(7)});await drain();}};
    await refuse();
    for(let i=0;i<2;i++) {
      if(i===0){await advance(1000);await visible(true);await visible(false);}
      await advance(scenario==='repeated-reject'?(i===0?3999:4999):(i===0?28999:29999));
      assert.equal(streams.length,i+1,'refusal Retry-After floor');
      await advance(1);assert.equal(streams.length,i+2,'two automatic retry opportunities');await refuse();
    }
    assert.deepEqual(navigations,['/?disconnected=1'],'third capacity refusal terminates the shared allowance');
    await advance(120000);assert.equal(streams.length,3,'capacity refusal retries are bounded');
  } else if(scenario==='healthy-reconnect') {
    await pushFull();streams[0].response.end();await drain();assert.equal(panel.inert,true);
    await advance(1000);assert.equal(streams.length,2);
    // Exercise the actual broker heartbeat producer, not an invented hubHealthy frame.
    for(let i=0;i<8;i++){await advance(5000);broker.heartbeatTimer?null:assert.fail('broker heartbeat is active');}
    assert.deepEqual(navigations,[],'healthy broker no-full must outlive disconnect deadline');
    assert.equal(panel.inert,true,'heartbeat must not unlock writes without baseline');
    await pushFull(2);assert.equal(panel.inert,false);
  } else if(scenario==='disabled') {
    assert.equal(streams[0].status,503);assert.equal(streams[0].headers['retry-after'],undefined,'real disabled broker supplies no header');
    broker.applySettings({enabled:true,delta:true});await advance(1000);assert.equal(streams.length,2);await pushFull();assert.equal(panel.inert,false);
  } else if(scenario==='reject') {
    nativeReject({cid:7,token:transport.tokens.get(7)});await drain();assert.equal(relay.metrics.rejects,1);assert.equal(streams[0].aborted,true);
    await advance(4999);assert.equal(streams.length,1);assert.deepEqual(navigations,[]);
    assert.equal(transport.calls.filter(c=>c[0]==='SUB').length,1,'relay never retries a rejected Native SUB');
    await advance(1);assert.equal(streams.length,2);assert.equal(transport.calls.filter(c=>c[0]==='SUB').length,2);assert.equal(new URL(streams[1].url,'http://fixture.invalid').searchParams.has('resume'),false);
    await pushFull();assert.equal(panel.inert,false);
  } else if(scenario==='waiting') {
    for(let i=0;i<4;i++){await emit('heartbeat',{hubHealthy:true});await advance(20000);}
    assert.equal(streams.length,1);assert.deepEqual(navigations,[]);assert.equal(panel.inert,true,'no Native baseline must not unlock writes');
    await pushFull();assert.equal(panel.inert,false);
    await emit('gone',{v:1,cid:7,epoch:'e1',seq:2,r:'NOT_RESIDENT'});await advance(20000);await emit('heartbeat',{hubHealthy:true});await advance(20000);
    assert.equal(streams.length,1);assert.deepEqual(navigations,[]);await pushFull(3);assert.equal(panel.inert,false);
  } else if(scenario==='taken') {
    await pushFull();transport.taken(7,transport.tokens.get(7));await drain();assert.equal(panel.inert,true);assert.equal(streams[0].aborted,true);
    await visible(true);await advance(60000);await visible(false);
    const show=new Event('pageshow');Object.defineProperty(show,'persisted',{value:true});window.dispatchEvent(show);await advance(60000);
    assert.equal(streams.length,1,'taken caller never auto-reclaims ownership');
  } else if(scenario==='hub-down') {
    transport.up(false);await advance(4000);await broker.tick();await drain();
    await advance(context.StateDelta.connectionHealth.silenceMs - 4000); // silence and the following recovery deadline are separate clocks
    assert.equal(streams[0].aborted,true,'actual unavailable hub must lose transport liveness');assert.equal(panel.inert,true);
    await advance(29999);assert.deepEqual(navigations,[]);await advance(1);assert.deepEqual(navigations,['/?disconnected=1'],'hub loss retains the true-disconnect deadline');
  } else if(scenario==='disconnect') {
    await pushFull();streams[0].response.end();await drain();assert.equal(panel.inert,true);
    await advance(29999);assert.deepEqual(navigations,[]);await advance(1);assert.deepEqual(navigations,['/?disconnected=1'],'genuine disconnect retains the 30s deadline');
  } else if(scenario==='native-map') {
    const pulls=()=>{const walk=n=>n&&typeof n==='object'?[n,...(n.children??[]).flatMap(walk)]:[];return walk(node('#page')).filter(n=>n.className==='pull');};
    await pushFull();assert.equal(panel.inert,false);assert.deepEqual(pulls().map(n=>n.disabled),[false,false]);
    const reads=requests.filter(r=>r.url==='/api/gacha').length;
    transport.emit({v:1,t:'delta',cid:7,epoch:'e1',seq:2,ts:now,f:{map:'pay_dun00'}});await drain();
    assert.deepEqual(pulls().map(n=>n.disabled),[true,true],'Native departure closes the real gacha transaction controls');
    await emit('full',{...full(3,{map:'pay_dun00',x:21,y:20}),body:{character:{charId:7,map:'g8l_hub',updatedAt:now+10000},derived:{map:'g8l_hub',playerX:99,playerY:99}}});
    assert.deepEqual(pulls().map(n=>n.disabled),[true,true],'late body cannot overrule the Native map gate');
    await emit('full',full(4,{map:'g8l_hub'},'foreign',99));assert.deepEqual(pulls().map(n=>n.disabled),[true,true],'foreign character cannot reopen controls');
    await pushFull(4);assert.deepEqual(pulls().map(n=>n.disabled),[false,false]);
    assert.equal(requests.filter(r=>r.url==='/api/gacha').length,reads,'pushed Native map updates never read entry again');
  } else if(scenario==='c8') {
    await pushFull();
    await context.CommandTracking.post(async()=>({data:{command:{...command,status:'QUEUED'}}}),{commandId:id,charId:7});await drain();
    await pushFull(2,{epoch:'e2'});await drain();
    const reads=requests.filter(r=>r.url.startsWith('/api/ro/agents/7/ownership/commands/'));assert.equal(reads.length,1,'C8 full reads each accepted pending ID exactly once');
    assert.equal(context.StateDelta.commands.latest(id)?.status,'CONFIRMED');
    await emit('command',{cid:99,command:{...command,charId:99,status:'REJECTED'}});
    assert.equal(context.StateDelta.commands.latest(id)?.status,'CONFIRMED','foreign command cannot overwrite terminal');
  } else throw Error('unknown scenario');
  const before=streams.length;await stop();assert.ok(streams.every(s=>s.aborted||s.status!==200),'stop aborts every accepted fetch stream');
  const afterStop=[...navigations];await visible(true);await visible(false);await advance(60000);assert.equal(streams.length,before,'stopped caller never opens a stream');assert.deepEqual(navigations,afterStop);
  assert.equal(stateReads,0,'no state/DB reads');assert.equal(transport.snapshots.length,streams.filter(s=>s.status===200).length,'one bounded initial SNAP per accepted no-mirror connect, no waiting/event SNAP');
  assert.equal(requests.some(r=>/combat-snapshot|live-position|\/api\/state\?/.test(r.url)),false);
  assert.equal(requests.some(r=>r.method!=='GET'),false,'fixture must not send game writes');
  console.log(JSON.stringify({caller,scenario,streams:streams.length,stateReads,commandReads:requests.filter(r=>r.url.startsWith('/api/ro/agents/7/ownership/commands/')).length,virtualMs:now-1700000000000}));
} finally {
  context.CommandTracking?.cancelAll();for(const s of streams)if(!s.signal.aborted)s.response.emit('close');
  for(const v of [...broker.viewers])broker.close(v);relay.stop();
}
`;

for (const caller of ['gacha', 'auction']) for (const scenario of [
  'capacity', 'http503', 'disabled', 'reject', 'hidden', 'waiting', 'taken', 'disconnect', 'hub-down', 'c8',
  'healthy-reconnect', 'repeated429', 'repeated503', 'repeated-reject',
  ...(caller === 'gacha' ? ['native-map'] : []),
]) it(`${caller} real caller/default fetch SSE: ${scenario}`, async () => {
  const {stdout, stderr} = await run(process.execPath, ['--max-old-space-size=1024', '--experimental-vm-modules',
    '--input-type=module', '-e', fixture, root, caller, scenario], {
    cwd: root, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
  }).catch(error => {throw new Error(`${caller}/${scenario}: ${error.stderr || error.message}`);});
  console.log(stdout.trim());
  expect(stderr.replace(/\(node:\d+\) ExperimentalWarning: VM Modules is an experimental feature and might change at any time\r?\n/g, '')
    .replace(/\(Use .* to show where the warning was created\)\r?\n/g, '').trim()).toBe('');
}, 40_000);

for (const mutation of mutations) for (const caller of ['gacha', 'auction'])
  it(`${caller} real caller reverse mutation killed: ${mutation.name}`, async () => {
    const result = await run(process.execPath, ['--max-old-space-size=1024', '--experimental-vm-modules',
      '--import=' + mutationImport(mutation), '--input-type=module', '-e', fixture, root, caller, 'capacity'], {
      cwd: root, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
    }).then(value => ({code: 0, stderr: value.stderr}), error => ({code: error.code, stderr: String(error.stderr)}));
    expect(result.code, 'mutant must fail through a public-behavior assertion').toBe(1);
    expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]');
    expect(result.stderr).toContain(mutation.assertion);
    expect(result.stderr).not.toMatch(/(?:TypeError|ReferenceError|SyntaxError|MUTATION_TARGET_NOT_UNIQUE)/);
    console.log(`CALLER_MUTATION_KILLED ${caller} ${mutation.name}`);
  }, 40_000);
