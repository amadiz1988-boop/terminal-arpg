// W2 fix9: real service/auction consumers; held HTTP and deterministic pushed results.
import {auctionLifeExpression} from './lib/service-page-source.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {JobChangeSession} from '../ops/ro-stack/dashboard/job-change-session.mjs';
import {serviceRequest} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {createMailPanel} from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {snapshot as kafraSnapshot,syntheticTransfer} from './kafra-test-data.mjs';
import {refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {input as refineInput} from './fixtures/refine.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const id='11111111-2222-4333-8444-555555555555';
const flush=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const reply=(data,status=200)=>({ok:status<400,status,json:async()=>data});
const tracked=promise=>{const s={done:false};promise.then(value=>Object.assign(s,{done:true,value}),error=>Object.assign(s,{done:true,error}));return s;};
function storage(){const values=new Map();return{values,getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};}
function busRig(){const ctx={AbortController,console,setTimeout,clearTimeout};ctx.globalThis=ctx;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const timers=new Map();let serial=0;
  const bus=ctx.StateDelta.createCommandBus({setTimer:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial;},clearTimer:k=>timers.delete(k)});
  return{bus,timers};}
function setup(name,c){let snapshot,submit;
  if(name==='kafra'){snapshot=kafraSnapshot();submit=()=>c.submit(snapshot.inventory[1],'DEPOSIT',2);}
  else if(name==='merchant'){const shop={npcName:'ToolDealer',targetMap:'prontera',shopType:'NORMAL_ZENY',buy:[{itemId:501,unitPrice:50,maxQuantityPerCommand:30000}],sell:[]};
    snapshot={charId:7,accountId:8,revision:20,inventoryGeneration:10,zeny:1000,available:true,consistent:true,inventory:[],shops:[shop]};submit=()=>c.submit(shop,shop.buy[0],'BUY',1);}
  else if(name==='refine'){snapshot=refineSnapshot(refineInput());c.snapshot=snapshot;c.loadedAt=c.now();assert.equal(c.select(snapshot.items[0],snapshot.items[0].options[0],false,snapshot.services[0]),true);submit=()=>c.submit({riskConfirmed:true});}
  else{snapshot={charId:7,accountId:8,revision:20,inventoryGeneration:10,expiresInMs:15000,zeny:1000000,consistent:true,available:true,services:[{npcName:'G8L_HubCardSynthesis',targetMap:'g8l_hub'}],pools:[{name:'BOSS',inputCount:3}],holdings:[{inventoryIndex:2,itemId:4001,amount:3,pool:'BOSS',synthesisEligible:true}]};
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
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,request:async(_url,options={})=>{if(options.method==='POST')throw Object.assign(Error('VALIDATION_REJECTED'),{status,data:{error:'VALIDATION_REJECTED',admission:'refused'}});return snapshot;}});
    try{const configured=setup(name,c);snapshot=configured.snapshot;await configured.submit();await flush();
      assert.equal(c.state,'REJECTED');assert.equal(c.pending,null);assert.equal(c.busy,false);assert.deepEqual(Array.from(b.bus.pending()),[]);
    }finally{c.detach();await flush();}
  });
}
test('Kafra CONFIRMED push cancels only acceptance transport before its receipt readback finishes',async()=>{
  const b=busRig(),s=storage(),post=deferred(),readback=deferred(),savedFetch=globalThis.fetch;let posted,reads=0;
  globalThis.fetch=async(_url,options={})=>{if(options.method==='POST'){posted=options;return post.promise;}reads++;return readback.promise;};
  const c=new KafraController({storage:s,results:b.bus,newId:()=>id});
  try{const configured=setup('kafra',c);configured.submit();await flush();
    const intent=JSON.parse(posted.body),{after,receipt}=syntheticTransfer(configured.snapshot,intent);
    b.bus.deliver({command:{commandId:id,charId:7,action:intent.action,status:'CONFIRMED',resultingRevision:receipt.resultingRevision,receipt}});await flush();
    assert.equal(posted.signal.aborted,true,'Native terminal must stop acceptance resends even while independent readback is pending');
    assert.equal(c.pending.commandId,id,'transport cancellation must not cancel result projection');assert.equal(reads,1);
    readback.resolve(reply(after));await flush();assert.equal(c.state,'CONFIRMED');assert.equal(c.pending,null);assert.equal(reads,1);
  }finally{c.detach();readback.resolve(reply(kafraSnapshot()));post.resolve(reply({}));await flush();globalThis.fetch=savedFetch;}
});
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

function writerRig(mode) {
  let token='writer-token', valid=true;
  const first={charId:7,token:()=>token,isCurrent:()=>valid};
  globalThis.stateWriter=first;
  return () => {
    if(mode==='identity')globalThis.stateWriter={charId:7,token:()=>token,isCurrent:()=>true};
    else if(mode==='token')token='new-writer-token';
    else valid=false;
  };
}
for(const mode of ['identity','token','inactive']) {
  for(const[name,Ctor]of[['kafra',KafraController],['merchant',MerchantController],['refine',RefineController],['card',CardSynthesisController]])
    test(`${name}: real transport cancellation after silent writer ${mode} cannot mutate parent UI or pending`,async()=>{
      const savedFetch=globalThis.fetch,savedWriter=globalThis.stateWriter,b=busRig(),s=storage(),late=deferred(),events=[];
      const replaceWriter=writerRig(mode);let snapshot,body;
      globalThis.fetch=async(_url,options={})=>{if(options.method==='POST'){body=JSON.parse(options.body);return late.promise;}return reply(snapshot);};
      const c=new Ctor({storage:s,results:b.bus,newId:()=>id,update:(...a)=>events.push(a)});
      try{const configured=setup(name,c);snapshot=configured.snapshot;configured.submit();await flush();assert.ok(body);
        const pending=c.pending;replaceWriter();c.state='READY';c.detail='new writer UI';c.busy=true;const count=events.length;
        late.resolve(reply({command:{...body,charId:7,status:'QUEUED'}},202));await flush();
        assert.equal(events.length,count,'real helper CANCELLED must not run parent catch/finally');
        assert.equal(c.state,'READY');assert.equal(c.detail,'new writer UI');assert.equal(c.busy,true);assert.equal(c.pending,pending);
        b.bus.deliver({command:{commandId:id,charId:7,action:body.action,status:'REJECTED',reasonCode:'OLD_WRITER'}});await flush();
        assert.equal(events.length,count,'old observer cannot project into replacement writer');assert.equal(c.pending,pending);
      }finally{c.detach();late.resolve(reply({}));await flush();globalThis.fetch=savedFetch;globalThis.stateWriter=savedWriter;}
    });
  test(`auction: real transport cancellation after silent writer ${mode} suppresses update and retains original pending`,async()=>{
    const savedWriter=globalThis.stateWriter,savedBus=globalThis.StateDelta,b=busRig(),s=storage(),late=deferred(),events=[];
    const replaceWriter=writerRig(mode);globalThis.StateDelta={commands:b.bus};let body;
    const client=createAuctionClient({storage:s,uuid:()=>id,update:r=>events.push(r),fetcher:async(_url,options={})=>{
      if(options.method==='POST'){body=JSON.parse(options.body);return late.promise;}return reply(auctionSnapshot());}});
    try{await client.refresh();client.command('auction_cancel',{listingId:1,listingVersion:1});await flush();assert.ok(body);
      replaceWriter();const count=events.length,pending=JSON.stringify(client.pending);
      late.resolve(reply({command:{...body,charId:7,status:'QUEUED'}},202));await flush();assert.equal(events.length,count,'CANCELLED cannot produce stale UNCERTAIN');
      b.bus.deliver({command:{commandId:id,charId:7,action:body.action,status:'REJECTED',reasonCode:'OLD_WRITER'}});await flush();
      assert.equal(events.length,count);assert.equal(JSON.stringify(client.pending),pending);
    }finally{client.detach();late.resolve(reply({}));await flush();globalThis.stateWriter=savedWriter;globalThis.StateDelta=savedBus;}
  });
}

async function bootstrapRig() {
  const pages=[];let reads=0,connections=0,callbacks;
  const client={raw:auctionSnapshot(),refresh:async()=>{reads++;},detach(){},acceptPush(value){this.raw=value;return true;},pending:null};
  const document={querySelector:()=>({replaceChildren(){},append(){}})},window={addEventListener(){},dispatchEvent(){}};
  const source=readFileSync(new URL('../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs',import.meta.url),'utf8');
  const life=runInNewContext(auctionLifeExpression(source),{CommandTracking:globalThis.CommandTracking,ReasonText,console,Event,
    createAuctionClient:()=>client,auctionProjection:x=>x,auctionResultLines:()=>[]})({document,window,showPage:live=>pages.push(live),
    connectServicePush:options=>{connections++;callbacks=options;return{stop(){}};}});
  await life.opened;
  return{get reads(){return reads;},get connections(){return connections;},pages,taken:()=>globalThis.CommandTracking.cancelAll(),reenter:()=>callbacks.onReenter(),close:()=>life.dispose()};
}
// The auction is a panel of the game page (12/24): the page owns the takeover screen and, on pagehide, takes the whole panel down
// (service-entry.mjs). What is left here: a takeover ends this panel's reads, and 繼續 (the stream is back) reads once, never before.
test('auction panel: another device takes the character, nothing is read until the stream is back, then once',async()=>{
  const h=await bootstrapRig();try{h.taken();await flush();assert.equal(h.reads,1,'taken requires explicit continue here');
    h.reenter();h.reenter();await flush();assert.equal(h.reads,2);assert.equal(h.connections,2);assert.equal(h.pages.length,1);
  }finally{h.close();await flush();}
});
test('auction panel: an ordinary reconnect reads nothing, and a closed panel never reads again',async()=>{
  const h=await bootstrapRig();try{h.reenter();await flush();assert.equal(h.reads,1);h.close();h.reenter();await flush();assert.equal(h.reads,1);
  }finally{await flush();}
});
for(const mode of ['identity','token','inactive'])test(`mail panel silent writer ${mode} suppresses real canceled load catch/finally`,async()=>{
  const savedDocument=globalThis.document,savedWriter=globalThis.stateWriter,late=deferred(),replaceWriter=writerRig(mode);
  class Element{constructor(){this.children=[];this.textContent='';}append(...nodes){this.children.push(...nodes);}replaceChildren(){this.children=[];}querySelector(selector){return this.children.find(n=>n.className===selector.slice(1))??null;}}
  globalThis.document={createElement:()=>new Element()};const host=new Element();
  const client=createAuctionClient({storage:storage(),fetcher:async()=>late.promise});let panel;
  try{panel=createMailPanel({host,client});const work=panel.load();await flush();const children=host.children.slice(),status=host.querySelector('.mail-status').textContent;
    replaceWriter();late.resolve(reply(auctionSnapshot()));await work;await flush();
    assert.deepEqual(host.children,children,'mail load cancellation cannot redraw replacement writer');assert.equal(host.querySelector('.mail-status').textContent,status);
  }finally{panel?.detach();late.resolve(reply(auctionSnapshot()));await flush();globalThis.document=savedDocument;globalThis.stateWriter=savedWriter;}
});

for(const[name,Ctor]of[['kafra',KafraController],['merchant',MerchantController],['refine',RefineController],['card',CardSynthesisController]])
  test(`${name}: global scope cancellation without detach suppresses submit parent finally`,async()=>{
    const savedFetch=globalThis.fetch,b=busRig(),s=storage(),late=deferred(),events=[];let snapshot,body;
    globalThis.fetch=async(_url,options={})=>{if(options.method==='POST'){body=JSON.parse(options.body);return late.promise;}return reply(snapshot);};
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id,update:(...a)=>events.push(a)});
    try{const configured=setup(name,c);snapshot=configured.snapshot;configured.submit();await flush();assert.ok(body);const pending=c.pending;
      globalThis.CommandTracking.cancelAll();c.state='READY';c.detail='replacement frame';c.busy=true;const count=events.length;
      await flush();late.resolve(reply({command:{...body,charId:7,status:'QUEUED'}},202));await flush();
      assert.equal(events.length,count,'canceled submit parent cannot emit finally');assert.equal(c.state,'READY');assert.equal(c.detail,'replacement frame');assert.equal(c.busy,true);assert.equal(c.pending,pending);
      assert.deepEqual(Array.from(b.bus.pending()),[]);
    }finally{c.detach();late.resolve(reply({}));await flush();globalThis.fetch=savedFetch;}
  });

for(const status of [400,422,429])test(`auction first-attempt HTTP ${status} refusal is surfaced, not swallowed by observer cancellation`,async()=>{
  const savedBus=globalThis.StateDelta,b=busRig(),s=storage(),calls=[];globalThis.StateDelta={commands:b.bus};
  const client=createAuctionClient({storage:s,uuid:()=>id,fetcher:async(url,options={})=>{calls.push({url,options});return options.method==='POST'?reply({code:'SERVICE_ENTRY_BUSY',error:'refused',admission:'refused'},status):reply(auctionSnapshot());}});
  try{await client.refresh();const work=tracked(client.command('auction_cancel',{listingId:1,listingVersion:1}));await flush();
    assert.equal(work.done,true);assert.equal(work.error?.status,status,'a real admission refusal must reach outer feedback');
    assert.equal(client.pending,null);assert.equal(client.following,false);assert.equal(calls.length,2);
  }finally{client.detach();await flush();globalThis.StateDelta=savedBus;}
});
for(const[name,Ctor]of[['kafra',KafraController],['merchant',MerchantController],['refine',RefineController],['card',CardSynthesisController]])
  test(`${name}: real wrapper preserves unknown acceptance across a resend HTTP 429`,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});const savedFetch=globalThis.fetch,b=busRig(),s=storage(),posts=[],errors=[];let snapshot;
    globalThis.fetch=async(_url,options={})=>{if(options.method!=='POST')return reply(snapshot);posts.push(options.body);
      if(posts.length===1)throw new TypeError('lost first acceptance body');return reply({code:'SERVICE_ENTRY_BUSY',error:'busy'},429);};
    const c=new Ctor({storage:s,results:b.bus,newId:()=>id}),real=c.request;
    c.request=async(...args)=>{try{return await real(...args);}catch(error){errors.push(error);throw error;}};
    try{const configured=setup(name,c);snapshot=configured.snapshot;const work=tracked(configured.submit());await flush();assert.equal(posts.length,1);
      t.mock.timers.tick(500);await flush();assert.equal(posts.length,2);assert.equal(posts[1],posts[0]);
      assert.equal(errors.find(error=>error.status===429)?.acceptanceUnknown,true,'wrapper must not discard shared helper metadata');
      assert.equal(work.done,true);assert.equal(c.state,'UNCERTAIN');assert.equal(c.pending.commandId,id);assert.deepEqual(Array.from(b.bus.pending()),[id]);
      b.bus.deliver({command:{commandId:id,charId:7,action:JSON.parse(posts[0]).action,status:'REJECTED',reasonCode:'FINAL_NATIVE'}});await flush();assert.equal(c.pending,null);
    }finally{c.detach();await flush();globalThis.fetch=savedFetch;}
  });
test('auction real wrapper preserves original observer after unknown acceptance then resend HTTP 429',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const savedBus=globalThis.StateDelta,b=busRig(),s=storage(),posts=[],updates=[];globalThis.StateDelta={commands:b.bus};
  const client=createAuctionClient({storage:s,uuid:()=>id,update:r=>updates.push(r),fetcher:async(_url,options={})=>{
    if(options.method!=='POST')return reply(auctionSnapshot());posts.push(options.body);
    if(posts.length===1)throw new TypeError('lost first acceptance body');return reply({code:'SERVICE_ENTRY_BUSY',error:'busy'},429);}});
  try{await client.refresh();const work=tracked(client.command('auction_cancel',{listingId:1,listingVersion:1}));await flush();assert.equal(posts.length,1);
    t.mock.timers.tick(500);await flush();assert.equal(posts.length,2);assert.equal(posts[1],posts[0]);
    assert.equal(work.done,true);assert.equal(work.error,undefined);assert.equal(work.value?.state,'UNCERTAIN');assert.equal(client.pending.commandId,id);assert.deepEqual(Array.from(b.bus.pending()),[id]);
    b.bus.deliver({command:{commandId:id,charId:7,action:'auction_cancel',status:'REJECTED',reasonCode:'FINAL_NATIVE'}});await flush();assert.equal(client.pending,null);assert.equal(updates.at(-1).state,'REJECTED');
  }finally{client.detach();await flush();globalThis.StateDelta=savedBus;}
});
function outerWorkRig(){
  const source=readFileSync(new URL('../ops/ro-stack/dashboard/poc/auction-v1/app.js',import.meta.url),'utf8');
  const start=source.indexOf('async function liveWork('),end=source.indexOf('const liveInventory',start),effects=[];let token='old-token',valid=true;
  const context={stateWriter:{token:()=>token,isCurrent:()=>valid},LIVE:{scope:()=>globalThis.CommandTracking.scope(),isCurrent:()=>true,showResult:()=>effects.push('result'),message:x=>x},S:{tab:'mail'},liveView:0,
    document:{activeElement:{id:'q',selectionStart:1},getElementById:()=>({focus:()=>effects.push('focus'),setSelectionRange(){}})},
    liveApply:()=>effects.push('apply'),closeSheet:()=>effects.push('close'),render:()=>effects.push('render'),toast:()=>effects.push('toast')};
  runInNewContext(source.slice(start,end),context);
  return{effects,run:work=>context.liveWork({disabled:false,classList:{contains:()=>false,add(){},remove:()=>effects.push('finally')}},work),
    replace(mode){if(mode==='identity')context.stateWriter={token:()=>token,isCurrent:()=>true};else if(mode==='token')token='new-token';else valid=false;}};
}
for(const mode of ['identity','token','inactive'])for(const phase of ['inner-null','late-rejection'])
  test(`auction outer liveWork silent writer ${mode} ${phase} cannot release buttons, focus or report stale failure`,async()=>{
    const h=outerWorkRig(),late=deferred(),work=h.run(()=>late.promise);h.replace(mode);
    if(phase==='inner-null')late.resolve(null);else late.reject(new Error('stale acceptance error'));
    await work;assert.deepEqual(h.effects,[],'outer catch/finally must share the writer lifetime, not only the inner client');
  });
test('auction outer liveWork global cancellation suppresses late success with otherwise current writer',async()=>{
  const h=outerWorkRig(),late=deferred(),work=h.run(()=>late.promise);globalThis.CommandTracking.cancelAll();late.resolve({state:'CONFIRMED'});await work;
  assert.deepEqual(h.effects,[]);
});
// 409 不自動重試（G211_PUSH_PRINCIPLES §五）：只有 service_enter 可以在 stale_revision 後補送一次（test-service-entry-context.mjs）；會花東西的指令一次都不補。
// Real transport: fetch answers, so a resend added to the page or to the shared POST helpers is seen here. 轉蛋 has the same check in test-g211-fix6-gacha.mjs.
for(const name of ['kafra','merchant','refine','card','job','auction'])test(`${name}: a stale_revision refusal is shown and never sent again`,async()=>{
  const savedFetch=globalThis.fetch,savedBus=globalThis.StateDelta,b=busRig(),s=storage(),calls=[],states=[];let snapshot,c,submit,serial=0;
  const newId=()=>`11111111-2222-4333-8444-${String(++serial).padStart(12,'0')}`;
  const fetcher=async(url,options={})=>{calls.push(`${options.method??'GET'} ${url}`);if(options.method==='POST')return reply({code:'stale_revision',error:'stale_revision',admission:'refused'},409);
    return reply(String(url).endsWith('/ownership')?{ownership:{charId:7,accountId:8,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,agentMode:'PERSISTENT_IDLE'}}:snapshot);};
  globalThis.fetch=fetcher;globalThis.StateDelta={commands:b.bus};
  try{
    if(name==='auction'){snapshot=auctionSnapshot();c=createAuctionClient({storage:s,uuid:newId,fetcher});await c.refresh();submit=()=>c.command('auction_cancel',{listingId:1,listingVersion:1}).catch(error=>states.push(error.status===409?'REJECTED':error));}
    else if(name==='job'){c=new JobChangeSession({storage:s,results:b.bus,newId,request:serviceRequest,update:state=>states.push(state)});
      submit=()=>c.confirm({charId:7,accountId:8,revision:20,currentJob:0,baseLevel:12,jobLevel:10,available:true,consistent:true,options:[{nextJob:1}]},1);}
    else{c=new ({kafra:KafraController,merchant:MerchantController,refine:RefineController,card:CardSynthesisController})[name]({storage:s,results:b.bus,newId,update:state=>states.push(state)});({snapshot,submit}=setup(name,c));}
    const before=calls.length;await submit();await flush();
    const sent=calls.slice(before);assert.equal(sent.filter(call=>call.startsWith('POST')).length,1,sent.join());assert.ok(!sent.some(call=>call.endsWith('/ownership')),'no new version is asked for either');
    assert.equal(states.at(-1),'REJECTED','the player is told and presses again');assert.equal(c.pending??null,null);assert.deepEqual(Array.from(b.bus.pending()),[]);
  }finally{c?.detach();await flush();globalThis.fetch=savedFetch;globalThis.StateDelta=savedBus;}
});
