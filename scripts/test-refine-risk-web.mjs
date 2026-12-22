import test from 'node:test';
import assert from 'node:assert/strict';
import {refineRisk,refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {input,commandId} from './fixtures/refine.mjs';
const risks=(mayBreak,mayDowngrade)=>[
 {useBlessing:false,riskKnown:true,mayBreak,mayDowngrade,riskReason:''},
 {useBlessing:true,riskKnown:true,mayBreak:false,mayDowngrade:false,riskReason:''}];
async function harness(records=risks(false,false),blessing=false){
 let snapshot=refineSnapshot(input()),posts=[];
 snapshot.items[0].options[0].risks=records;
 const c=new RefineController({storage:{getItem:()=>null,setItem(){},removeItem(){}},newId:()=>commandId,
  wait:async()=>{},request:async(path,options)=>{
   if(path==='/api/refine')return structuredClone(snapshot);
   if(options){posts.push(JSON.parse(options.body));return {command:{status:'QUEUED'}};}
   return {command:{commandId,action:'service_refine_item',status:'ACCEPTED',reasonCode:'REFINE_RESULT_UNKNOWN'}};
  }});
 await c.resume();
 const select=()=>c.select(c.snapshot.items[0],c.snapshot.items[0].options[0],blessing,c.snapshot.services[0]);
 return {c,posts,select,change:fn=>fn(snapshot)};
}
for(const [name,records] of [
 ['missing',undefined],['empty',[]],['duplicate',[...risks(false,false).slice(0,1),...risks(false,false).slice(0,1)]],
 ['unknown',[{useBlessing:false,riskKnown:false,mayBreak:null,mayDowngrade:null,riskReason:'UNKNOWN'},risks(false,false)[1]]],
 ['null known',[{...risks(false,false)[0],mayBreak:null},risks(false,false)[1]]],
 ['string flag',[{...risks(false,false)[0],mayDowngrade:'false'},risks(false,false)[1]]]
])test(`risk ${name} fails closed before selection or POST`,async()=>{
 const h=await harness();h.c.snapshot.items[0].options[0].risks=records;
 assert.equal(refineRisk(h.c.snapshot.items[0].options[0],false).riskKnown,false);
 assert.throws(h.select,/REFINE_RISK_UNKNOWN/);assert.equal(await h.c.submit({riskConfirmed:true}),false);assert.equal(h.posts.length,0);
});
for(const [name,b,d] of [['BREAK',true,false],['DOWNGRADE',false,true],['BOTH',true,true]]){
 test(`${name} requires explicit confirmation and double submit posts once`,async()=>{
  const denied=await harness(risks(b,d));denied.select();assert.equal(await denied.c.submit(),false);assert.equal(denied.posts.length,0);
  assert.equal(denied.c.detail,'REFINE_RISK_CONFIRMATION_REQUIRED');
  const h=await harness(risks(b,d));h.select();await Promise.all([h.c.submit({riskConfirmed:true}),h.c.submit({riskConfirmed:true})]);
  assert.equal(h.posts.length,1);assert.equal(h.posts[0].commandId,commandId);assert.equal('riskConfirmed' in h.posts[0],false);
 });
}
test('known safe option needs no extra confirmation',async()=>{const h=await harness();h.select();await h.c.submit();assert.equal(h.posts.length,1);});
test('Blessing uses its own authoritative risk, not unprotected flags',async()=>{const h=await harness(risks(true,true),true);h.select();await h.c.submit();assert.equal(h.posts.length,1);assert.equal(h.posts[0].useBlessing,true);});
for(const [name,change] of [
 ['revision',s=>s.revision++],['generation',s=>s.inventoryGeneration++],
 ['current refine',s=>s.items[0].currentRefine++],['full identity',s=>s.items[0].identity.uniqueId='replacement'],
 ['cost',s=>s.items[0].options[0].zeny++],['risk changed',s=>s.items[0].options[0].risks[0].mayBreak=true],
 ['risk unknown',s=>s.items[0].options[0].risks[0]={useBlessing:false,riskKnown:false,mayBreak:null,mayDowngrade:null,riskReason:'STALE'}],
 ['option removed',s=>s.items[0].options.shift()],['catalog stale',s=>s.consistent=false],
 ['account',s=>s.accountId++],['character',s=>s.charId++],['expired refreshed projection',s=>s.expiresInMs=0]
])test(`pre-submit refresh rejects changed ${name}`,async()=>{const h=await harness();h.select();h.change(change);assert.equal(await h.c.submit({riskConfirmed:true}),false);assert.equal(h.posts.length,0);});
test('a risk confirmed 60 s after the window opened counts only while the fresh read still has that risk',async()=>{for(const changed of [false,true]){const h=await harness(risks(true,false));let now=0;h.c.now=()=>now;await h.c.resume();h.select();now=60000;if(changed)h.change(s=>s.items[0].options[0].risks[0].mayDowngrade=true);await h.c.submit({riskConfirmed:true});assert.equal(h.posts.length,changed?0:1);}});
