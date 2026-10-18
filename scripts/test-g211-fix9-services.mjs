// W2 fix9: real service/auction consumers; held HTTP and deterministic pushed results.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel} from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {snapshot as kafraSnapshot} from './kafra-test-data.mjs';
import {refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {input as refineInput} from './fixtures/refine.mjs';
const id='11111111-2222-4333-8444-555555555555';
const flush=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const reply=(data,status=200)=>({ok:status<400,status,json:async()=>data});
const tracked=promise=>{const s={done:false};promise.then(value=>Object.assign(s,{done:true,value}),error=>Object.assign(s,{done:true,error}));return s;};
function storage(){const values=new Map();return{values,getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};}
function busRig(){const ctx={AbortController,console,setTimeout,clearTimeout};ctx.globalThis=ctx;
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js',import.meta.url),'utf8'),ctx);
  const timers=new Map();let serial=0;
  const bus=ctx.StateDelta.createCommandBus({setTimer:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial;},clearTimer:k=>timers.delete(k)});
  return{bus,timers};}
function setup(name,c){let snapshot,submit;
  if(name==='kafra'){snapshot=kafraSnapshot();submit=()=>c.submit(snapshot.inventory[1],'DEPOSIT',2);}
  else if(name==='merchant'){const shop={npcName:'ToolDealer',targetMap:'prontera',shopType:'NORMAL_ZENY',buy:[{itemId:501,unitPrice:50,maxQuantityPerCommand:30000}],sell:[]};
    snapshot={charId:7,accountId:8,revision:20,inventoryGeneration:10,zeny:1000,available:true,consistent:true,inventory:[],shops:[shop]};submit=()=>c.submit(shop,shop.buy[0],'BUY',1);}
  else if(name==='refine'){snapshot=refineSnapshot(refineInput());c.snapshot=snapshot;c.loadedAt=c.now();assert.equal(c.select(snapshot.items[0],snapshot.items[0].options[0],false,snapshot.services[0]),true);submit=()=>c.submit({riskConfirmed:true});}
  else{snapshot={charId:7,accountId:8,revision:20,inventoryGeneration:10,expiresInMs:15000,zeny:1000000,consistent:true,available:true,services:[{npcName:'G8L_HubCardSynthesis',targetMap:'g8l_hub'}],pools:[{name:'BOSS',inputCount:3,zenyCost:100000}],holdings:[{inventoryIndex:2,itemId:4001,amount:3,pool:'BOSS',synthesisEligible:true}]};
    c.snapshot=snapshot;assert.equal(c.select('BOSS',[{inventoryIndex:2,itemId:4001,quantity:3}],snapshot.services[0]),true);submit=()=>c.submit();}
  c.snapshot=snapshot;return{snapshot,submit};}
for(const[name,Ctor]of[['kafra',KafraController],['merchant',MerchantController],['refine',RefineController],['card',CardSynthesisController]]){
  for(const phase of['headers','body'])test(`${name}: pushed terminal closes before held POST ${phase}, late HTTP cannot reverse it`,async()=>{
    const b=busRig(),s=storage(),late=deferred(),events=[],calls=[];let snapshot,post;
    const savedFetch=globalThis.fetch;
    globalThis.fetch=async(url,options={})=>{calls.push({url,options});if(options.method==='POST'){post=JSON.parse(options.body);return phase==='headers'?late.promise:{ok:true,status:202,json:()=>late.promise};}return reply(snapshot);};
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,update:(...a)=>events.push(a)});
    try{const configured=setup(name,c);snapshot=configured.snapshot;const work=tracked(configured.submit());await flush();
      assert.ok(post,'real selection/preflight must reach POST');
      assert.deepEqual(Array.from(b.bus.pending()),[id],'observer must already exist while POST is unanswered');
      b.bus.deliver({command:{commandId:id,charId:7,action:post.action,status:'REJECTED',reasonCode:'NATIVE_REJECT'}});await flush();
      assert.equal(c.state,'REJECTED','push is not held hostage by HTTP');assert.equal(c.pending,null);assert.equal(c.busy,false);assert.equal(work.done,true);
      const count=events.length,lateBody={command:{...post,charId:7,status:'QUEUED'}};late.resolve(phase==='headers'?reply(lateBody,202):lateBody);await flush();
      assert.equal(c.state,'REJECTED');assert.equal(c.pending,null);assert.equal(events.length,count,'old HTTP cannot emit WAITING or run stale finally');
      assert.equal(calls.filter(x=>x.options.method==='POST').length,1);
    }finally{c.detach();late.resolve(reply({}));globalThis.fetch=savedFetch;await flush();}
  });
  test(`${name}: unknown transport catch keeps original observer and never reads state`,async()=>{
    const b=busRig(),s=storage(),late=deferred(),calls=[];let snapshot,post;
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,request:async(url,options={})=>{calls.push({url,options});if(options.method==='POST'){post=JSON.parse(options.body);return late.promise;}return snapshot;}});
    try{const configured=setup(name,c);snapshot=configured.snapshot;configured.submit();await flush();const before=calls.length;
      late.reject(new TypeError('connection lost'));await flush();assert.deepEqual(Array.from(b.bus.pending()),[id]);
      assert.equal(calls.length,before,'unknown catch never GETs a package or command');assert.equal(c.pending.commandId,id);
      b.bus.deliver({command:{commandId:id,charId:7,action:post.action,status:'REJECTED',reasonCode:'LATE_NATIVE'}});await flush();assert.equal(c.state,'REJECTED');assert.equal(c.pending,null);
    }finally{c.detach();await flush();}
  });
  test(`${name}: detach before held POST catch/finally cannot affect next lifecycle`,async()=>{
    const b=busRig(),s=storage(),late=deferred(),events=[];let snapshot;
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,update:(...a)=>events.push(a),request:async(_url,options={})=>options.method==='POST'?late.promise:snapshot});
    try{const configured=setup(name,c);snapshot=configured.snapshot;configured.submit();await flush();const pending=c.pending;
      c.detach();c.state='READY';c.detail='next lifecycle';const count=events.length;late.reject(new TypeError('late transport'));await flush();
      assert.equal(c.state,'READY');assert.equal(c.detail,'next lifecycle');assert.equal(c.pending,pending);assert.equal(events.length,count);assert.deepEqual(Array.from(b.bus.pending()),[]);
    }finally{c.detach();await flush();}
  });
  for(const status of[400,422,429])test(`${name}: authoritative HTTP ${status} refuses without waiting for nonexistent Native`,async()=>{
    const b=busRig(),s=storage();let snapshot;
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,request:async(_url,options={})=>{if(options.method==='POST')throw Object.assign(Error('VALIDATION_REJECTED'),{status});return snapshot;}});
    try{const configured=setup(name,c);snapshot=configured.snapshot;await configured.submit();await flush();
      assert.equal(c.state,'REJECTED');assert.equal(c.pending,null);assert.equal(c.busy,false);assert.deepEqual(Array.from(b.bus.pending()),[]);
    }finally{c.detach();await flush();}
  });
}
test('auction outer liveWork ignores late success/catch/finally after its UI scope ended',async()=>{
  const source=readFileSync(new URL('../ops/ro-stack/dashboard/poc/auction-v1/app.js',import.meta.url),'utf8');
  const start=source.indexOf('async function liveWork('),end=source.indexOf('const liveInventory',start),late=deferred(),scope=new AbortController(),effects=[];
  const context={LIVE:{scope:()=>({signal:scope.signal,abort:()=>scope.abort()}),isCurrent:()=>!scope.signal.aborted,showResult:()=>effects.push('result'),message:x=>x},S:{tab:'mail'},liveView:0,
    document:{activeElement:{id:'q',selectionStart:1},getElementById:()=>({focus:()=>effects.push('focus'),setSelectionRange:()=>{}})},
    liveApply:()=>effects.push('apply'),closeSheet:()=>effects.push('close'),render:()=>effects.push('render'),toast:()=>effects.push('toast')};
  runInNewContext(source.slice(start,end),context);
  const button={disabled:false,classList:{contains:()=>false,add:()=>{},remove:()=>effects.push('finally')}};
  const work=context.liveWork(button,()=>late.promise);scope.abort();late.resolve({state:'CONFIRMED'});await work;
  assert.deepEqual(effects,[],'late outer consumer must not render, close, show result, focus or release another scope');
});
test('mail panel detach suppresses pending load and out-of-scope result feedback',async()=>{
  const savedDocument=globalThis.document,late=deferred();let callback;
  class Element{constructor(){this.children=[];this.textContent='';}append(...nodes){this.children.push(...nodes);}replaceChildren(){this.children=[];}querySelector(selector){return this.children.find(n=>n.className===selector.slice(1))??null;}}
  globalThis.document={createElement:()=>new Element()};const host=new Element();
  const client={raw:auctionSnapshot(),setUpdate:fn=>{callback=fn;},refresh:()=>late.promise,detach(){}};
  try{const panel=createMailPanel({host,client});assert.equal(typeof panel.detach,'function','owner/close needs explicit panel invalidation');
    const pending=panel.load();panel.detach();const children=host.children.slice(),status=host.querySelector('.mail-status')?.textContent;
    callback({state:'UNCERTAIN'});late.resolve(client.raw);await pending;
    assert.deepEqual(host.children,children);assert.equal(host.querySelector('.mail-status')?.textContent,status);
  }finally{late.resolve(client.raw);await flush();globalThis.document=savedDocument;}
});
function auctionSnapshot(){return{accountId:8,charId:7,name:'測試角色',map:'g8l_hub',consistent:true,revision:20,items:{},market:[],myListings:[],orders:[],myOrders:[],inventory:[],attachments:[],mail:[],watches:[],watchListings:[],watchOrders:[],mailSummary:[{count:0,unread:0,unclaimed:0}],capabilities:{textMail:false}};}
for(const action of['service_mail_claim','auction_cancel'])test(`${action}: auction observer runs before held POST and late response is inert`,async()=>{
  const saved=globalThis.StateDelta,b=busRig(),s=storage(),late=deferred(),events=[],calls=[];let body;
  globalThis.StateDelta={commands:b.bus};
  const client=createAuctionClient({storage:s,uuid:()=>id,update:r=>events.push(r),fetcher:async(url,options={})=>{calls.push({url,options});if(options.method==='POST'){body=JSON.parse(options.body);return late.promise;}return reply(auctionSnapshot());}});
  try{await client.refresh();const fields=action==='service_mail_claim'?{attachments:[{attachmentId:1,version:1,claimId:'22222222-2222-4222-8222-222222222222'}]}:{listingId:1,listingVersion:1};
    const work=tracked(client.command(action,fields));await flush();assert.ok(body);assert.deepEqual(Array.from(b.bus.pending()),[id]);
    b.bus.deliver({command:{commandId:id,charId:7,action,status:'REJECTED',reasonCode:'NATIVE_REJECT'}});await flush();
    assert.equal(work.done,true);assert.equal(work.value?.state,'REJECTED');assert.equal(client.pending,null);assert.equal(client.following,false);
    const count=events.length;late.resolve(reply({command:{commandId:id,charId:7,action,status:'QUEUED'}},202));await flush();assert.equal(events.length,count);assert.equal(client.pending,null);
    assert.equal(calls.length,2,'terminal rejection performs no fallback GET');
  }finally{client.detach();late.resolve(reply({}));globalThis.StateDelta=saved;await flush();}
});
