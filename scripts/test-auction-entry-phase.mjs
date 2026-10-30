import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {dashboardModuleScriptUrl, dashboardModuleUrl, readDashboardTestFile} from './lib/dashboard-asset-version-test.mjs';

const root = process.env.AUCTION_ENTRY_TEST_ROOT || fileURLToPath(new URL('../ops/ro-stack',import.meta.url));
const fallback = process.env.AUCTION_ENTRY_TEST_FALLBACK || root;
const read = relative => readDashboardTestFile(path.join(fs.existsSync(path.join(root,relative))?root:fallback,relative),'utf8');
const shell = read('dashboard/auction-shell.mjs');
const bootstrap = read('dashboard/poc/auction-v1/live-bootstrap.mjs');
const app = read('dashboard/poc/auction-v1/app.js');
// Keep the client under test (including mutation roots), but resolve every dependency to a real module.
const clientSource=read('dashboard/auction-client.mjs').replace(/from '(\.\/[^']+)'/g,(_match,specifier)=>{
 const relative=path.join('dashboard',specifier),base=fs.existsSync(path.join(root,relative))?root:fallback;
 return 'from '+JSON.stringify(pathToFileURL(path.join(base,relative)).href);
});
const {createAuctionClient}=await import('data:text/javascript;base64,'+Buffer.from(clientSource).toString('base64'));
function fixture() {
 const ownership={charId:20,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,agentMode:'PERSISTENT_IDLE',revision:8};
 const controller={charId:20,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:8,
 liveStatus:{fresh:true,resident:true,revision:8,map:'g8l_hub',phase:'IDLE'}};
 return {ownership,controller};
}
// G8L-112 (#179): the auction card no longer has its own pre-gate; it uses the shared service entry like
// Merchant/Refine/Kafra/Card Synthesis. The mount still verifies the Native AUCTION snapshot on g8l_hub.
test('auction card has no auction-only click pre-gate',()=>{
 assert.ok(!shell.includes('stopImmediatePropagation'));assert.ok(!/addEventListener\('click'[^\n]*true\)/.test(shell));
 assert.ok(!shell.includes('world-tree-return'));assert.ok(!shell.includes('auction-entry-flow'));
 // The removed auction-only gate showed this refusal text; it must not come back.
 assert.ok(!shell.includes('\u8acb\u5148\u5230\u4e16\u754c\u6a39'));
 assert.ok(!/ownership|getControllerState|controller\.liveStatus/.test(shell));
});
test('auction registration has a close callback that clears its surface',()=>{
 assert.match(shell,/registerServiceEntry\('AUCTION', \{preview:true, close\(\) \{ if \(auctionHost\) auctionHost\.textContent = '';/);
});
test('auction registers through the shared service entry with the g8l_hub AUCTION mount check',()=>{
 assert.match(shell,/import \{registerServiceEntry\} from '\.\/service-entry\.mjs'/);
 assert.match(shell,/registerServiceEntry\('AUCTION', \{preview:true/);
 assert.match(shell,/s\.serviceKind === 'AUCTION' && s\.npcName === 'G8L_HubAuction' && s\.targetMap === 'g8l_hub'/);
});
test('fixture shape unchanged',()=>{assert.equal(fixture().controller.liveStatus.phase,'IDLE');});

async function live(raw, pending=null) {
 const client={raw,pending,refresh:async()=>{},detach(){},acceptPush(value){this.raw=value;return true;}};
 const context={...http,ReasonText,createAuctionClient:()=>client,auctionProjection:value=>value,
 CommandTracking:globalThis.CommandTracking,connectServicePush:()=>({stop(){}}),
 localStorage:{getItem:()=>null},fetch:async()=>({ok:false,json:async()=>({})}),location:{assign(){}},window:new EventTarget(),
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
 const html=read('dashboard/poc/auction-v1/live.html');
 // PR326: module src and the queryless import-map alias must both match the actual content hash.
 const entry=dashboardModuleScriptUrl(html,'poc/auction-v1/live-bootstrap.mjs','/poc/auction-v1/live.html');
 assert.equal(dashboardModuleUrl('./live-bootstrap.mjs',html,'/poc/auction-v1/live.html'),entry);
 const stale=html.replace(/(src="\.\/live-bootstrap\.mjs\?v=)[a-f0-9]{16}/,'$10000000000000000');
 assert.notEqual(stale,html,'the actual module entry must be content-versioned');
 assert.throws(()=>dashboardModuleScriptUrl(stale,'poc/auction-v1/live-bootstrap.mjs','/poc/auction-v1/live.html'),/content URL/);
 const unmapped=html.replace(/<script type="importmap"[^>]*>[\s\S]*?<\/script>/,'');
 assert.throws(()=>dashboardModuleScriptUrl(unmapped,'poc/auction-v1/live-bootstrap.mjs','/poc/auction-v1/live.html'),/import map/);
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
   if(options.method==='POST'){posts++;return {ok:false,status:422,json:async()=>({code:'NATIVE_TEST_REJECT',admission:'refused'})};}
   return {ok:true,json:async()=>snapshot};
 }});
 await client.refresh();await assert.rejects(client.command('service_auction_buy',{listingId:1,listingVersion:1,expectedTotal:100}),expected);
 assert.equal(posts,postCount);assert.equal(client.pending,null);
});
