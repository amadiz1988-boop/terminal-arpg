import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = process.env.AUCTION_ENTRY_TEST_ROOT || fileURLToPath(new URL('../ops/ro-stack',import.meta.url));
const fallback = process.env.AUCTION_ENTRY_TEST_FALLBACK || root;
const read = relative => fs.readFileSync(path.join(fs.existsSync(path.join(root,relative))?root:fallback,relative),'utf8');
const shell = read('dashboard/auction-shell.mjs');
const bootstrap = read('dashboard/poc/auction-v1/live-bootstrap.mjs');
const app = read('dashboard/poc/auction-v1/app.js');
const contractUrl='data:text/javascript;base64,'+Buffer.from(read('dashboard/auction-contract.mjs')).toString('base64');
const clientSource=read('dashboard/auction-client.mjs').replace("'./auction-contract.mjs'",JSON.stringify(contractUrl));
const {createAuctionClient}=await import('data:text/javascript;base64,'+Buffer.from(clientSource).toString('base64'));
function fixture() {
 const ownership={charId:20,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,agentMode:'PERSISTENT_IDLE',revision:8};
 const controller={charId:20,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:8,
 liveStatus:{fresh:true,resident:true,revision:8,map:'g8l_hub',phase:'IDLE'}};
 return {ownership,controller};
}
// G8L-112: the gate moved verbatim into auction-entry-flow.mjs (auctionEntryReady); the shell runs it via
// createAuctionAutoEntry. These cases keep the #170 gate semantics.
const flowUrl='data:text/javascript;base64,'+Buffer.from(read('dashboard/auction-entry-flow.mjs')).toString('base64');
const {auctionEntryReady,createAuctionAutoEntry}=await import(flowUrl);
async function enter(mutate=()=>{}, {identityChanged=false}={}) {
 const state=fixture();mutate(state);const calls=[];let id=20;
 const flow=createAuctionAutoEntry({identity:()=>id,idleTimeoutMs:0,wait:async()=>{},
  hubReturn:{run:async()=>({status:'FAILED',reason:'TEST_NO_TRAVEL'})},
  request:async url=>{calls.push(url);if(identityChanged)id=21;return url.endsWith('/ownership')?{ownership:state.ownership}:state.controller;}});
 const result=await flow.run(20);
 return {admitted:result.status==='READY'?1:0,result,calls,ready:auctionEntryReady(state.ownership,state.controller,20)};
}
test('actual live phase IDLE without live agentMode admits the World Tree entry',async()=>{
 const result=await enter();assert.equal(result.admitted,1);assert.equal(result.calls.length,2);
 assert.ok(result.calls.every(url=>url.endsWith('/ownership')||url.endsWith('/controller')));
});
test('shell keeps one in-flight entry and uses the flow module',()=>{
 assert.match(shell,/if \(auctionEntryChecking\) return;/);assert.match(shell,/createAuctionAutoEntry\(/);
 assert.match(shell,/from '\.\/world-tree-return\.mjs\?v=g197-v4'/);
});
for(const [name,mutate] of [
 ['wrong map',s=>s.controller.liveStatus.map='prontera'],
 ['stale live',s=>s.controller.liveStatus.fresh=false],
 ['not resident',s=>s.controller.liveStatus.resident=false],
 ['live revision mismatch',s=>s.controller.liveStatus.revision=7],
 ['controller revision mismatch',s=>s.controller.revision=7],
 ['ownership running',s=>s.ownership.agentMode='FARM'],
 ['owner not server',s=>s.ownership.owner='PLAYER'],
 ['ownership not server',s=>s.ownership.ownershipState='PLAYER'],
 ['owner disabled',s=>s.ownership.agentEnabled=false],
 ['controller disabled',s=>s.controller.agentEnabled=false],
 ['controller unavailable',s=>s.controller.available=false],
 ['controller not server',s=>s.controller.controller='PLAYER'],
 ['controller ownership not server',s=>s.controller.ownershipState='PLAYER'],
 ['wrong ownership character',s=>s.ownership.charId=21],
 ['wrong controller character',s=>s.controller.charId=21],
 ['missing live status',s=>delete s.controller.liveStatus],
 ['unknown live phase',s=>delete s.controller.liveStatus.phase],
 ['active live phase despite idle legacy field',s=>Object.assign(s.controller.liveStatus,{phase:'HUNT',agentMode:'PERSISTENT_IDLE'})],
]) test('entry rejects '+name,async()=>{const r=await enter(mutate);assert.equal(r.admitted,0);assert.equal(r.ready,false);});
test('entry rejects character selection change during read',async()=>{const r=await enter(()=>{},{identityChanged:true});assert.equal(r.admitted,0);assert.equal(r.result.reason,'AUCTION_ENTRY_CHARACTER_CHANGED');});

async function live(raw, pending=null) {
 const client={raw,pending,refresh:async()=>{}};
 const context={createAuctionClient:()=>client,auctionProjection:value=>value,
 localStorage:{getItem:()=>null},fetch:async()=>({ok:false}),location:{assign(){}},window:{},
 document:{createElement:()=>({}),body:{append(){}},querySelector(){throw Error('unexpected error branch');}},setTimeout,clearTimeout};
 await vm.runInNewContext('(async()=>{'+bootstrap.replace(/^\uFEFF?import [^\r\n]*\r?\n/gm,'')+'})()',context);
 return context.window.AUCTION_LIVE;
}
const raw=()=>({consistent:true,map:'g8l_hub',zeny:100,weight:0,maxWeight:1000,items:{}});
const att={id:1,state:'UNCLAIMED',zeny:10};
test('live bootstrap enables claim in consistent World Tree snapshot',async()=>{
 const result=await live(raw());assert.equal(result.claimAdmission([att]).ok,true);
 assert.ok(!result.message('AUCTION_WORLD_TREE_REQUIRED').includes('尚未接妥'));
});
for(const [name,change,pending] of [
 ['other map',s=>s.map='prontera',null],['inconsistent data',s=>s.consistent=false,null],['pending command',()=>{},{commandId:'pending'}],
]) test('claim remains locked for '+name,async()=>{const state=raw();change(state);const result=await live(state,pending);assert.equal(result.claimAdmission([att]).ok,false);});
const noteLine=app.split('\n').find(line=>line.includes("note.textContent = LIVE.client.pending"));
function note(raw,pending=null) {
 const element={};vm.runInNewContext(noteLine,{LIVE:{client:{raw,pending}},document:{querySelector:()=>element}});return element.textContent;
}
test('existing UI removes world-tree trading lock text when gate snapshot is ready',()=>{
 assert.equal(note(raw()),'交易以伺服器收據為準');assert.match(note({...raw(),map:'prontera'}),/需位於世界樹/);
 assert.match(note({...raw(),consistent:false}),/暫停交易/);assert.match(note(raw(),{}),/待確認/);
});
test('live HTML loads live bootstrap and contains no permanent trading lock',()=>{
 const html=read('dashboard/poc/auction-v1/live.html');assert.match(html,/type="module" src="\.\/live-bootstrap\.mjs"/);
 assert.ok(!html.includes('傳送入口尚未接妥'));
});
for(const [name,change,expected,postCount] of [
 ['World Tree consistent',()=>{},/NATIVE_TEST_REJECT/,1],
 ['other map',s=>s.map='prontera',/AUCTION_WORLD_TREE_REQUIRED/,0],
 ['inconsistent snapshot',s=>s.consistent=false,/AUCTION_READ_MODEL_STALE/,0],
]) test('actual trading client gate '+name,async()=>{
 const snapshot={...raw(),accountId:10,charId:20,revision:8};change(snapshot);
 let posts=0;const storage=new Map();
 const client=createAuctionClient({storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
 uuid:()=> '11111111-1111-4111-8111-111111111111',fetcher:async(_url,options)=>{
   if(options.method==='POST'){posts++;return {ok:false,status:422,json:async()=>({code:'NATIVE_TEST_REJECT'})};}
   return {ok:true,json:async()=>snapshot};
 }});
 await client.refresh();await assert.rejects(client.command('service_auction_buy',{listingId:1,listingVersion:1,expectedTotal:100}),expected);
 assert.equal(posts,postCount);assert.equal(client.pending,null);
});
