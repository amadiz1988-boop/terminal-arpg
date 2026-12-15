// G8L-211 fix6 M1/m1: real bus, deterministic deadlines; no Native/DB/runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {waitPastDeadline, waitJoinPastDeadline} from '../ops/ro-stack/dashboard/command-wait.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel} from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const read = n => readFileSync(new URL('../ops/ro-stack/dashboard/' + n, import.meta.url), 'utf8');
const flush = async () => { for (let n=0;n<8;n++) await new Promise(setImmediate); };
function harness() {
  const timers = new Map(); let serial=0;
  const ctx = {AbortController, console, setTimeout, clearTimeout}; ctx.globalThis=ctx;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus=ctx.StateDelta.createCommandBus({setTimer:(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)});
  const fire=ms=>{for(const [id,t] of [...timers]) if(t.ms===ms){timers.delete(id);t.fn();}};
  return {bus,timers,fire};
}
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
const id='623e4567-e89b-42d3-a456-426614174000';
const row=(status,reasonCode=null)=>({commandId:id,charId:7,action:'auction_order_cancel',status,reasonCode});
for(const join of [false,true]) test(`m1 ${join?'join':'row'}: abort after deadline releases observer without any later push`,async()=>{
  const h=harness(), stop=new AbortController();let deadlines=0;
  const options={charId:7,timeoutMs:25,signal:stop.signal,onDeadline:()=>deadlines++};
  const pending=join?waitJoinPastDeadline(h.bus,id,()=>false,options):waitPastDeadline(h.bus,id,options);
  await flush();h.fire(25);await flush();
  assert.equal(deadlines,1);assert.ok(h.bus.pending().includes(id));
  stop.abort();await flush();
  assert.equal(h.bus.pending().length,0,'scope abort must unwatch without a command arriving');
  assert.equal(await pending,null);assert.equal(h.timers.size,0);
});
for(const [status,reason,expected] of [['REJECTED','AUCTION_NOT_FOUND','REJECTED'],['CANCELLED','AUCTION_RESULT_UNKNOWN','CLOSED']])
 test(`M1 auction: deadline then UNCERTAIN then ${status} settles original command and clears pending`,async()=>{
  const h=harness();globalThis.StateDelta={commands:h.bus};const calls=[],updates=[];
  const snapshot={accountId:8,charId:7,revision:10,consistent:true,map:'g8l_hub',mail:[],attachments:[],items:{}};
  const client=createAuctionClient({storage:storage(),uuid:()=>id,update:v=>updates.push(v),fetcher:async(url,opts)=>{
    calls.push([url,opts?.method??'GET']);return {ok:true,json:async()=>opts?.method==='POST'?{command:row('QUEUED')}:snapshot};
  }});
  await client.refresh();let done=false;const sent=client.command('auction_order_cancel',{orderId:5});sent.then(()=>done=true);
  await flush();h.fire(30000);await flush();
  assert.equal(done,false,'deadline is not completion');
  assert.equal(updates.at(-1)?.state,'CHECKING','deadline must stop the spinner with Chinese checking feedback');
  h.bus.deliver({command:row('ACCEPTED','AUCTION_RESULT_UNKNOWN')});await flush();
  assert.equal(done,false,'UNCERTAIN is not terminal');assert.ok(h.bus.pending().includes(id));
  h.bus.deliver({command:row(status,reason)});
  assert.equal((await sent).state,expected);assert.equal(client.pending,null);
  assert.equal(calls.filter(([,m])=>m==='POST').length,1);
  assert.equal(calls.filter(([,m])=>m==='GET').length,1,'no deadline/UNCERTAIN readback');
  assert.equal(h.bus.pending().length,0);
 });
test('m1 service: detach after 90s removes indefinite join immediately, retaining original persisted intent',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};const saved=storage(),calls=[],states=[];
 const session=new ServiceEntrySession({storage:saved,newId:()=>id,update:s=>states.push(s),request:async(path,opts)=>{
   calls.push(path);if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:10,agentMode:'PERSISTENT_IDLE'}};
   if(opts?.method==='POST')return {command:{...row('QUEUED'),action:'service_enter'}};throw Error('unexpected read');
 }});
 const entered=session.enter('KAFRA',7,async()=> 'ended');await flush();h.fire(90000);await flush();
 assert.equal(session.state,'CHECKING');session.detach();await flush();
 assert.equal(h.bus.pending().length,0,'detach must cancel a join even when no old character pushes again');
 assert.equal(await entered,false);assert.equal(states.at(-1),'CHECKING');
 assert.equal(JSON.parse(saved.getItem('service-entry-pending-7')).commandId,id);
 assert.equal(calls.length,2);
});
test('auction: scope ends while POST is in flight; its late response cannot clear persisted intent or update old view',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};const saved=storage(),updates=[];let resolvePost;
 const snapshot={accountId:8,charId:7,revision:10,consistent:true,map:'g8l_hub',mail:[],attachments:[],items:{}};
 const client=createAuctionClient({storage:saved,uuid:()=>id,update:v=>updates.push(v),fetcher:async(url,opts)=>{
   if(opts?.method==='POST')return new Promise(resolve=>{resolvePost=resolve;});
   return {ok:true,json:async()=>snapshot};
 }});
 await client.refresh();const sent=client.command('auction_order_cancel',{orderId:5});await flush();
 globalThis.CommandTracking.cancelAll();resolvePost({ok:true,json:async()=>({command:row('REJECTED','AUCTION_NOT_FOUND')})});
 assert.equal(await sent,null);assert.equal(client.pending.commandId,id);assert.equal(updates.length,0);
});
test('auction: UNCERTAIN feedback is not downgraded by the original deadline',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};const updates=[];
 const snapshot={accountId:8,charId:7,revision:10,consistent:true,map:'g8l_hub',mail:[],attachments:[],items:{}};
 const client=createAuctionClient({storage:storage(),uuid:()=>id,update:v=>updates.push(v),fetcher:async(url,opts)=>({ok:true,json:async()=>opts?.method==='POST'?{command:row('QUEUED')}:snapshot})});
 await client.refresh();const sent=client.command('auction_order_cancel',{orderId:5});await flush();
 h.bus.deliver({command:row('ACCEPTED','AUCTION_RESULT_UNKNOWN')});await flush();
 assert.equal(updates.at(-1).state,'UNCERTAIN');h.fire(30000);await flush();assert.equal(updates.at(-1).state,'UNCERTAIN');assert.ok(!updates.some(v=>v.state==='CHECKING'),'even a transient downgrade is forbidden');
 h.bus.deliver({command:row('REJECTED','AUCTION_NOT_FOUND')});await sent;
});
test('auction: explicit HTTP 429 rejection clears unsent intent instead of waiting for an impossible terminal',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};
 const snapshot={accountId:8,charId:7,revision:10,consistent:true,map:'g8l_hub',mail:[],attachments:[],items:{}};
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?{ok:false,status:429,json:async()=>({code:'RATE_LIMITED',admission:'refused'})}:{ok:true,json:async()=>snapshot}});
 await client.refresh();const sent=client.command('auction_order_cancel',{orderId:5});let caught=null;
 sent.catch(e=>{caught=e;});await flush();
 assert.equal(client.pending,null);assert.equal(caught?.status,429);assert.equal(h.bus.pending().length,0);assert.equal(h.timers.size,0);
});
const mailSnapshot = (charId=7) => ({accountId:8,charId,capabilities:{textMail:true},revision:10,consistent:true,map:'g8l_hub',name:'fixture',zeny:0,items:{},attachments:[{id:9,version:1,mailId:'1',kind:'ZENY',zeny:100,state:'UNCLAIMED'}],market:[],myListings:[],orders:[],myOrders:[],inventory:[],watches:[],watchListings:[],watchOrders:[],mail:[{id:'1',sender_kind:'PLAYER',sender_name:'fixture',title:'mail',body:'body',read:1,createdAt:1}]});
const response = data => ({ok:true,json:async()=>data});
test('auction: cancelled old HTTP cannot hold the next character busy',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};let snapshot=mailSnapshot(),resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>{
   if(opts?.method!=='POST')return response(snapshot);
   if(snapshot.charId===7)return new Promise(resolve=>{resolvePost=resolve;});
   return response({command:{...row('REJECTED','AUCTION_NOT_FOUND'),charId:8}});
 }});
 await client.refresh();const first=client.command('auction_order_cancel',{orderId:5});await flush();
 globalThis.CommandTracking.cancelAll();snapshot=mailSnapshot(8);await client.refresh();let error=null;
 try{await client.command('auction_order_cancel',{orderId:5});}catch(e){error=e;}
 resolvePost(response({command:row('REJECTED','AUCTION_NOT_FOUND')}));await first;
 assert.equal(error,null,'old scope cannot keep busy across characters');
});
class MailElement {
 constructor(){this.children=[];this.className='';this.dataset={};this.textContent='';}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=[...nodes];}
 querySelector(selector){return this.children.find(n=>n.className.split(' ').includes(selector.slice(1)))??this.children.map(n=>n.querySelector(selector)).find(Boolean)??null;}
}
test('mail: null cancelled claim result cannot write into the next character panel',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let snapshot=mailSnapshot(),resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{resolvePost=resolve;}):response(snapshot)});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   host.querySelector('.mail-reader').querySelector('.primary').onclick();await flush();
   globalThis.CommandTracking.cancelAll();snapshot=mailSnapshot(8);await panel.load();assert.equal(host.querySelector('.mail-status').textContent,'');
   host.querySelector('.mail-toolbar').querySelector('.primary').onclick();
   const draft=host.querySelector('.mail-compose');draft.children[1].children[1].value='unsent-new-character-draft';
   resolvePost(response({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'}}));await flush();
   assert.equal(host.querySelector('.mail-status').textContent,'','old result cannot publish pending feedback');
   assert.equal(host.querySelector('.mail-compose'),draft,'cancelled action cannot rerender a new character draft');
   assert.equal(draft.children[1].children[1].value,'unsent-new-character-draft');
 }finally{delete globalThis.document;}
});
test('mail: a cancelled claim in the original view does not rerender',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{resolvePost=resolve;}):response(mailSnapshot())});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   const reader=host.querySelector('.mail-reader');reader.querySelector('.primary').onclick();await flush();
   globalThis.CommandTracking.cancelAll();
   resolvePost(response({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'}}));await flush();
   assert.equal(host.querySelector('.mail-reader'),reader,'cancelled result must not redraw even the original view');
   assert.equal(host.querySelector('.mail-status').textContent,'');
 }finally{delete globalThis.document;}
});
test('mail: same-character navigation still publishes a claim terminal into the list',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{resolvePost=resolve;}):response(mailSnapshot())});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   host.querySelector('.mail-reader').querySelector('.primary').onclick();await flush();
   host.querySelector('.mail-reader').children[0].onclick();
   resolvePost(response({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'}}));await flush();
   assert.notEqual(host.querySelector('.mail-status').textContent,'','same-character navigation cannot swallow terminal feedback');
   assert.ok(host.querySelector('.mail-list'));assert.equal(client.pending,null);
 }finally{delete globalThis.document;}
});
test('mail: a stale rejected metadata transport cannot rerender the new character draft',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let snapshot=mailSnapshot(),rejectPost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?new Promise((resolve,reject)=>{rejectPost=reject;}):response(snapshot)});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   const actions=host.querySelector('.mail-actions');actions.children[1].onclick();await flush();
   globalThis.CommandTracking.cancelAll();snapshot=mailSnapshot(8);await panel.load();
   host.querySelector('.mail-toolbar').querySelector('.primary').onclick();const draft=host.querySelector('.mail-compose');
   draft.children[1].children[1].value='unsent-after-transport-error';
   rejectPost(Error('offline'));await flush();
   assert.equal(host.querySelector('.mail-compose'),draft);assert.equal(host.querySelector('.mail-status').textContent,'');
 }finally{delete globalThis.document;}
});
for (const terminalBeforeRead of [false,true]) test(`mail: same-character refresh preserves terminal feedback, terminal-before-read=${terminalBeforeRead}`,async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let resolvePost,resolveRead,refreshing=false;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>{
   if(opts?.method==='POST')return new Promise(resolve=>{resolvePost=resolve;});
   if(refreshing)return new Promise(resolve=>{resolveRead=resolve;});
   return response(mailSnapshot());
 }});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   host.querySelector('.mail-reader').querySelector('.primary').onclick();await flush();
   refreshing=true;const loading=panel.load();await flush();
   const terminal=()=>resolvePost(response({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'}}));
   if(terminalBeforeRead){terminal();await flush();}
   resolveRead(response(mailSnapshot()));await loading;
   if(!terminalBeforeRead){terminal();await flush();}
   assert.notEqual(host.querySelector('.mail-status').textContent,'','same-character refresh cannot erase or discard terminal feedback');
   assert.notEqual(host.querySelector('.mail-status').textContent,'正在讀取信件…');assert.equal(client.pending,null);
 }finally{delete globalThis.document;}
});
test('mail: same-character refresh retains the original successful claim feedback',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement(),calls=[];let snapshot=mailSnapshot(),resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>{
   calls.push([url,opts?.method??'GET']);
   if(opts?.method==='POST')return new Promise(resolve=>{resolvePost=resolve;});
   return response(url.includes('/ownership/commands/')?{command:{...row('QUEUED'),action:'service_mail_claim'}}:snapshot);
 }});
 try{
   const panel=createMailPanel({host,client});await panel.load();host.querySelector('.mail-row').onclick();
   host.querySelector('.mail-reader').querySelector('.primary').onclick();await flush();
   snapshot={...mailSnapshot(),revision:11,inventoryGeneration:1,zeny:100,
     attachments:[{...mailSnapshot().attachments[0],state:'CLAIMED'}]};
   await panel.load();await flush();
   const command={...row('CONFIRMED'),action:'service_mail_claim',resultingRevision:11,receipt:{
     commandId:id,accountId:8,charId:7,action:'service_mail_claim',operation:'MAIL_CLAIM',
     outcome:'CONFIRMED',status:'CONFIRMED',resultingRevision:11,inventoryGenerationBefore:0,inventoryGenerationAfter:1,
     ops:[{intentId:id,kind:'MAIL_CLAIM',outcome:'CONFIRMED',params:{},itemId:0,
       itemAmountBefore:0,itemAmountAfter:0,zenyBefore:0,zenyAfter:100,resultId:9}],
   }};
   h.bus.deliver({command});await flush();resolvePost(response({command}));await flush();
   assert.equal(client.pending,null,'the original successful command must settle');
   assert.equal(host.querySelector('.mail-status').textContent,'附件已領取','JD2_REFRESH_CLAIM_FEEDBACK: refresh cannot invalidate the original claim action');
   assert.equal(calls.filter(([,method])=>method==='POST').length,1);
   assert.equal(calls.filter(([url])=>url.includes('/ownership/commands/')).length,1,'only the explicit refresh reads the existing command');
   assert.equal(calls.filter(([url])=>url.includes('/snapshot?')).length,2,'terminal push does not trigger another snapshot read');
 }finally{client.detach();delete globalThis.document;}
});
test('mail: recovered auction command reports a neutral completion, not a claimed attachment',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const saved=storage(),host=new MailElement();
 saved.setItem('auction-command:8:7',JSON.stringify({commandId:id,action:'auction_order_cancel'}));
 const client=createAuctionClient({storage:saved,fetcher:async url=>response(url.includes('/ownership/commands/')?{command:{...row('CONFIRMED'),values:{orders:[{id:'5',version:'3',state:'CANCELLED',depositRemaining:0}]},receipt:{schema:'g8l-auction-close-v1',commandId:id,charId:7,action:'auction_order_cancel',outcome:'CONFIRMED',targetId:5}}}:mailSnapshot())});
 try{const panel=createMailPanel({host,client});await panel.load();await flush();
   assert.equal(host.querySelector('.mail-status').textContent,'原指令已完成');assert.equal(client.pending,null);
 }finally{client.detach();delete globalThis.document;}
});

test('one continuation implementation: classic and ESM delegate to CommandTracking, with no raw consumer waits',()=>{
 assert.match(read('command-wait.mjs'),/command-tracking\.js/);
 assert.match(read('state-delta-commands.js'),/CommandTracking\.pastDeadline/);
 assert.doesNotMatch(read('auction-client.mjs'),/\bwaitForCommand\(/);
});

for(const cached of [false,true]) test(`command observer rejects another character before cache/rank adoption; cached=${cached}`,async()=>{
 const h=harness(),stop=new AbortController(),wrong={...row('REJECTED','AUCTION_NOT_FOUND'),charId:9};
 if(cached)h.bus.deliver({command:wrong});
 let done=false;const waiting=h.bus.wait(id,{charId:7,timeoutMs:null,signal:stop.signal});waiting.then(()=>done=true);
 try{
   if(!cached)assert.equal(h.bus.deliver({command:wrong}),false,'wrong character is not admitted to the watched ID');
   await flush();assert.equal(done,false,'a cached foreign terminal cannot resolve the current character');
   assert.deepEqual(Array.from(h.bus.pending()),[id],'C8 must retain the real character in-flight ID');
   assert.equal(h.bus.charOf(id),7);assert.equal(h.bus.latest(id),null);
   h.bus.deliver({command:row('REJECTED','AUCTION_NOT_FOUND')});
   assert.equal((await waiting).charId,7);assert.equal(h.bus.pending().length,0);
 }finally{stop.abort();}
});

for(const foreignFirst of [false,true]) test(`cached command terminal stays character-scoped in either arrival order; foreignFirst=${foreignFirst}`,async()=>{
 const h=harness(),stop=new AbortController(),correct=row('REJECTED','AUCTION_NOT_FOUND'),foreign={...correct,charId:9};
 for(const command of foreignFirst?[foreign,correct]:[correct,foreign])h.bus.deliver({command});
 let result;const waiting=h.bus.wait(id,{charId:7,timeoutMs:null,signal:stop.signal}).then(value=>{result=value;});
 try{await flush();assert.equal(result?.charId,7,'the real cached terminal must survive another character before observation');await waiting;}
 finally{stop.abort();}
});

for(const leave of [false,true]) test(`mail recovery keeps one original observer through refresh; leave=${leave}`,async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const saved=storage(),calls=[],host=new MailElement();
 const intent=JSON.stringify({commandId:id,action:'service_mail_claim'});
 saved.setItem('auction-command:8:7',intent);saved.setItem('auction-command:99:7',intent);saved.setItem('auction-command:8:9',intent);
 const client=createAuctionClient({storage:saved,fetcher:async url=>{calls.push(url);return response(url.includes('/ownership/commands/')?{command:{...row('QUEUED'),action:'service_mail_claim'}}:mailSnapshot());}});
 try{
   const panel=createMailPanel({host,client});await panel.load();await flush();
   assert.deepEqual(Array.from(h.bus.pending()),[id]);await panel.load();await flush();
   assert.equal(calls.filter(url=>url.includes('/ownership/commands/')).length,2,'each explicit refresh reads the original command once without replacing its observer');
   h.bus.deliver({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim',charId:9}});await flush();
   assert.equal(client.pending.commandId,id,'another character cannot close the original ID');
   if(leave){globalThis.CommandTracking.cancelAll();await flush();assert.equal(client.pending.commandId,id);assert.equal(h.bus.pending().length,0);}
   else{h.bus.deliver({command:{...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'}});await flush();assert.equal(client.pending,null);assert.equal(h.bus.pending().length,0);assert.notEqual(host.querySelector('.mail-status').textContent,'');}
   assert.equal(saved.getItem('auction-command:99:7'),intent);assert.equal(saved.getItem('auction-command:8:9'),intent);
   assert.equal(calls.filter(url=>url.includes('/ownership/commands/')).length,2,'late terminal or departure adds no read after the two explicit refreshes');
 }finally{client.detach();delete globalThis.document;}
});

test('RV67 mail reopening must recover the persisted original command',async()=>{
 const h=harness(); globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const saved=storage(),calls=[];const terminal={...row('REJECTED','AUCTION_NOT_FOUND'),action:'service_mail_claim'};
 saved.setItem('auction-command:8:7',JSON.stringify({commandId:id,action:'service_mail_claim'}));
 const client=createAuctionClient({storage:saved,fetcher:async(url)=>{calls.push(url);return response(url.includes('/ownership/commands/')?{command:terminal}:mailSnapshot());}});
 try{const panel=createMailPanel({host:new MailElement(),client});await panel.load();await flush();await panel.load();await flush();
 console.log('RV67 mail',JSON.stringify({calls,pending:client.pending,watched:h.bus.pending()}));
 assert.equal(client.pending,null,'opening/manual refresh must recover and close the original terminal ID');
 }finally{client.detach();delete globalThis.document;}
});

// r6: a request of an ended scope must not publish into the screen that replaced it. Every layer is redundant on
// the cancelAll path, so each case ends the scope without aborting the transport (writer swap / identity change)
// and lets the late response arrive: one case per guard, so removing any one guard turns exactly its case red.
test('auction client: an error from a request whose writer ended publishes nothing and settles null',async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};const updates=[];let resolvePost;
 const writer=token=>({token:()=>token,isCurrent:()=>true});
 globalThis.stateWriter=writer('character-7');
 const client=createAuctionClient({storage:storage(),uuid:()=>id,update:v=>updates.push(v),fetcher:async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{resolvePost=resolve;}):response(mailSnapshot())});
 try{
   await client.refresh();const sent=client.command('auction_order_cancel',{orderId:5});await flush();
   globalThis.stateWriter=writer('character-8');
   resolvePost({ok:false,status:500,json:async()=>({code:'INTERNAL'})});
   assert.equal(await sent,null,'the ended scope settles null instead of an UNCERTAIN result');
   assert.ok(!updates.some(v=>v.state==='UNCERTAIN'),'the old scope cannot publish its transport error');
 }finally{delete globalThis.stateWriter;delete globalThis.document;}
});
for(const outcome of ['failure','success']) test(`mail: a text send of the previous character that ends in ${outcome} cannot touch the new character screen`,async()=>{
 const h=harness();globalThis.StateDelta={commands:h.bus};globalThis.document={createElement:()=>new MailElement()};
 const host=new MailElement();let snapshot=mailSnapshot(),resolvePost;
 const client=createAuctionClient({storage:storage(),uuid:()=>id,fetcher:async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{resolvePost=resolve;}):response(snapshot)});
 try{
   const panel=createMailPanel({host,client});await panel.load();
   host.querySelector('.mail-toolbar').querySelector('.primary').onclick();
   host.querySelector('.mail-compose').onsubmit({preventDefault(){}});await flush();
   snapshot=mailSnapshot(8);await panel.load();await flush();
   // A new draft stays open after a failure; after a success the new character sits on its list, where a stray done() would show.
   let draft=null;if(outcome==='failure'){host.querySelector('.mail-toolbar').querySelector('.primary').onclick();draft=host.querySelector('.mail-compose');draft.children[1].children[1].value='unsent-new-character-draft';}
   resolvePost(outcome==='failure'?{ok:false,status:500,json:async()=>({code:'INTERNAL'})}:response({confirmed:true,requestId:id}));await flush();
   assert.equal(host.querySelector('.mail-status').textContent,'','the previous character send cannot publish feedback');
   if(draft){assert.equal(host.querySelector('.mail-compose'),draft,'the previous character send cannot rerender the new draft');assert.equal(draft.children[1].children[1].value,'unsent-new-character-draft');}
   else assert.ok(host.querySelector('.mail-list'),'the new character list stays in place');
 }finally{delete globalThis.document;}
});
