import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {WEB_CHECKS,PLAYER_VIEWPORTS,assertPlayer,assertScenario,compareObservation,performanceEvidence,rawEvidence,readPinnedJson} from '../krm-player-browser-evidence.mjs';
import {LOGIN_READY,parsePlayerBrowserArgs,observeStep} from '../krm-test-player-browser.mjs';
import {bytesHash} from '../krm-release-data.mjs';
const row={isTest:true,groupId:0,accountState:0,accountId:100,charId:200};
const session={account:{accountId:100,characterId:200,adminSurface:false}};
const scenario=()=>({schema_version:'krm-test-player-scenario-v1',checks:WEB_CHECKS.map(id=>({id,description:id,
  steps:[{action:'assert',observe:'visible',selector:'#real-control',operator:'eq',expected:true}]}))});
test('only current ordinary TEST_PLAYER eligibility and the exact session can prove identity',()=>{assert.equal(assertPlayer(row,session).role,'TEST_PLAYER');});
for(const [name,change] of [['GM',r=>r.groupId=99],['ordinary human',r=>r.isTest=false],['locked',r=>r.accountState=1],['missing role',r=>delete r.isTest]])
test('identity rejects '+name,()=>{const r={...row};change(r);assert.throws(()=>assertPlayer(r,session));});
test('support/admin/other character sessions are rejected',()=>{
  for(const s of [{account:{...session.account,characterId:201}},{...session,supportSession:{}},{account:{...session.account,adminSurface:true}}])assert.throws(()=>assertPlayer(row,s));
});
test('all seven functional checks require measured assertions, no pass input',()=>{assertScenario(scenario());
  for(const mutate of [s=>s.checks.pop(),s=>s.checks[0].pass=true,s=>s.checks[0].steps=[{action:'click',selector:'#button'}],
    s=>s.checks[0].steps[0].path='//external.invalid',s=>s.checks[0].steps[0].action='fake']){
    const s=scenario();mutate(s);if(s.checks[0]?.steps[0]?.path){s.checks[0].steps[0].observe='api';s.checks[0].steps[0].field='status';}assert.throws(()=>assertScenario(s));}
});
test('undefined observations never PASS and comparisons use the actual value',()=>{
  assert.equal(compareObservation(null,'eq',null),false);assert.equal(compareObservation(undefined,'eq',true),false);
  assert.equal(compareObservation('QUEUED','eq','CONFIRMED'),false);assert.equal(compareObservation('CONFIRMED','eq','CONFIRMED'),true);
  assert.equal(compareObservation(13,'lte',10),false);assert.equal(compareObservation('actual potion.png','match','potion\\.png$'),true);
});
test('p50/p95, FPS, long tasks, and memory derive from raw observations',()=>{
  const p=performanceEvidence([30,10,20,40],{longTasks:2,tasks:[{duration:90}],fps:[60,55]},10*2**20);
  assert.equal(p.api_p50_ms,20);assert.equal(p.api_p95_ms,40);assert.equal(p.fps_min,55);assert.equal(p.memory_mb,10);assert.equal(p.long_task_count,2);
  const missing=performanceEvidence([],null,undefined);for(const k of ['api_p50_ms','api_p95_ms','fps_min','memory_mb','long_task_count'])assert.equal(missing[k],null);
});
test('raw evidence keeps FAIL and missing metrics for the generator to reject',()=>{
  const id={transaction_id:'tx',lease_id:'lease',release:{web_sha:'a'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)}};
  const view={...PLAYER_VIEWPORTS.desktop,checks:[{id:'a-gacha',pass:false,observed:{visible:false}}],performance:{api_p50_ms:2}};
  const r=rawEvidence(id,{desktop:view},assertPlayer(row),{path:'/raw/scenario.json',sha256:'d'.repeat(64)});
  assert.equal(r.functional.checks[0].pass,false);assert.equal(r.functional.performance.api_p50_ms,null);assert.equal(r.browser.mobile,undefined);
});
test('raw schemas and viewport sizes match PR #29 generator input contract',()=>{
  assert.deepEqual(PLAYER_VIEWPORTS,{desktop:{width:1440,height:1000},mobile:{width:390,height:844}});
  const r=rawEvidence({release:{},transaction_id:'tx',lease_id:'lease'},{},assertPlayer(row),{});
  assert.equal(r.functional.schema_version,'krm-functional-observation-v1');assert.equal(r.browser.schema_version,'krm-browser-observation-v1');
});
test('changed raw identity/scenario bytes reject before any live UI work',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'player-pin-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'raw.json'),b=Buffer.from('{"actual":true}');fs.writeFileSync(file,b);
  assert.deepEqual(readPinnedJson(file,bytesHash(b)),{actual:true});fs.writeFileSync(file,'{}');assert.throws(()=>readPinnedJson(file,bytesHash(b)),/PIN_CHANGED/);
});
test('runner requires explicit execution and bounded measurement',()=>{
  assert.throws(()=>parsePlayerBrowserArgs(['--origin','https://play.g8land.com']));
  const a=['--execute','true','--origin','https://play.g8land.com','--char-id','200'];
  assert.equal(parsePlayerBrowserArgs(a).sampleMs,10000);assert.throws(()=>parsePlayerBrowserArgs([...a,'--sample-ms','0']));
  assert.throws(()=>parsePlayerBrowserArgs([...a,'--origin','https://other.invalid']));
});
test('API assertions require an HTTP success and authoritative JSON field',async()=>{
  const expressions=[],cdp={evaluate:async e=>{expressions.push(e);return 'QUEUED';}};
  assert.equal(await observeStep(cdp,{observe:'api',path:'/api/commands/exact',field:'command.status'}),'QUEUED');
  assert.match(expressions[0],/if\(!r.ok\)/);assert.match(expressions[0],/AbortSignal.timeout/);
});
test('login waits for the enabled, laid-out #loginSubmit, not only #username',()=>{
  const ready=dom=>new Function('document','return '+LOGIN_READY)({querySelector:s=>dom[s]??null});
  const button=(disabled,width)=>({disabled,getBoundingClientRect:()=>({width,height:width?28:0})});
  assert.equal(ready({'#username':{},'#loginSubmit':button(true,43)}),false);
  assert.equal(ready({'#username':{},'#loginSubmit':button(false,0)}),false);
  assert.equal(ready({'#loginSubmit':button(false,72)}),false);
  assert.equal(ready({'#username':{},'#loginSubmit':button(false,72)}),true);
});
