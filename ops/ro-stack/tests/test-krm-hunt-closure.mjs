import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {test} from 'node:test';import {createHash} from 'node:crypto';
import {HUNT_TECHNICAL_CLOSURE as d,HUNT_OPEN_ITEMS,assertHuntClosureBinding,verifyAcceptanceGates,verifyKrmFinalReceipt,relocatedScreenshotReference,reference,verifyReference} from '../krm-executor-contract.mjs';
import {copyVerified} from '../krm-release-bundle.mjs';
import {HUNT_CLOSURE_CONTINUATION as p,HUNT_CLOSURE_PATHS,HUNT_CLOSURE_AUTHORIZATION,validateHuntClosureAuthority,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex').toUpperCase();
const K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};


// Mirrors finalize(): copy screenshots into the transaction root, rewrite the Browser
// evidence with the relocation reference, then re-verify from the transaction root.
test('HUNT closure survives finalize screenshot relocation with real reference replacement',()=>{
 const src=fs.mkdtempSync(path.join(os.tmpdir(),'hunt-closure-src-')),tx=fs.mkdtempSync(path.join(os.tmpdir(),'hunt-closure-tx-'));
 try{
  const bound=Object.fromEntries(['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'].map(k=>[k,d[k]]));
  const unresolved=HUNT_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
  const data={account_id:2000163,char_id:150105,start_farm:{status:'CONFIRMED',payload_has_huntSafety:false},stop_farm:{status:'CONFIRMED'},kills:10,settings_save_roundtrip:'NOT_TESTED'};
  for(const v of ['desktop','mobile'])fs.writeFileSync(path.join(src,v+'.jpg'),'jpeg-bytes-'+v);
  const shot=(v,w,h)=>({path:v+'.jpg',sha256:hash('jpeg-bytes-'+v),format:'JPEG',pixel_width:w,pixel_height:h});
  const values={functional:{...bound,pass:false,product_pass:false,status:'PARTIAL',scope:'R1_NATIVE_COMPATIBILITY_FLAG_FALSE',unresolved,observations:{data,sha256:hash(JSON.stringify(data))}},
   browser:{...bound,pass:false,status:'PARTIAL',full_player_e2e:false,mode:'TEST_PLAYER_REAL_APP',account_id:2000163,character_id:150105,horizontal_overflow:false,unresolved,observed_issues:['a','b','c'],
    desktop:{presentation_pass:true,width:1440,height:1000,screenshot:shot('desktop',1425,990)},mobile:{presentation_pass:true,width:390,height:844,screenshot:shot('mobile',375,812)}},
   user_visual:{...bound,pass:false,observed:false,status:'NOT_OBSERVED'},
   health:{...bound,pass:true,phase:'health',record:{exitCode:0,stderr:'',stdout:'{"result":"HEALTH_PASS","product_promoted":false}\n'}}};
  const accepted={schema_version:'krm-acceptance-v1',...structuredClone(d),authorization:structuredClone(d),pass:false,product_pass:false,gates:{}};
  for(const [key,value] of Object.entries(values)){const bytes=JSON.stringify(value);fs.writeFileSync(path.join(src,key+'.json'),bytes);accepted.gates[key]={pass:value.pass,evidence:{path:key+'.json',sha256:hash(bytes)}};}
  const acceptanceFile=path.join(src,'acceptance.json');assert.equal(verifyAcceptanceGates(accepted,src,K).technical_pass,true);
  const finalizeCopy=relocate=>{
   const dir=fs.mkdtempSync(path.join(tx,'run-')),copied=structuredClone(accepted);fs.mkdirSync(path.join(dir,'acceptance'));
   for(const key of Object.keys(copied.gates)){
    const ref=copied.gates[key].evidence,dest=path.join(dir,'acceptance',key+'.json');
    if(key==='browser'){
     const browser=verifyReference(path.dirname(acceptanceFile),ref);
     for(const viewport of ['desktop','mobile']){
      const screenshot=browser[viewport].screenshot,target=path.join(dir,'acceptance',viewport+'.jpg');
      copyVerified(path.join(path.dirname(path.join(path.dirname(acceptanceFile),ref.path)),screenshot.path),target,screenshot.sha256);
      browser[viewport].screenshot=relocate(screenshot,reference(path.dirname(dest),target));
     }
     fs.writeFileSync(dest,JSON.stringify(browser,null,2)+'\n');
    }else copyVerified(path.join(path.dirname(acceptanceFile),ref.path),dest,ref.sha256);
    copied.gates[key].evidence=reference(dir,dest);
   }
   return ()=>verifyAcceptanceGates(copied,dir,K);
  };
  assert.throws(finalizeCopy((s,ref)=>ref),/KRM_HUNT_BROWSER_SCREENSHOT_REQUIRED/);
  const result=finalizeCopy((s,ref)=>relocatedScreenshotReference(d.transaction_id,s,ref))();
  assert.equal(result.technical_pass,true);assert.equal(result.product_pass,false);
  assert.deepEqual(relocatedScreenshotReference('OTHER_TRANSACTION',{format:'JPEG',path:'x'},{path:'y',sha256:'Z'}),{path:'y',sha256:'Z'});
 }finally{
  for(const dir of [src,tx]){assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});}
 }
});
test('HUNT closure keeps product, human, Browser and functional open; rejects false claims and unbound evidence',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hunt-closure-'));
 try{
  const bound=Object.fromEntries(['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'].map(k=>[k,d[k]]));
  const unresolved=HUNT_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
  const data={account_id:2000163,char_id:150105,start_farm:{status:'CONFIRMED',payload_has_huntSafety:false},stop_farm:{status:'CONFIRMED'},kills:10,settings_save_roundtrip:'NOT_TESTED'};
  const shot=(name,w,h)=>({path:name,sha256:hash('isolated-'+name),format:'JPEG',pixel_width:w,pixel_height:h});
  const values={functional:{...bound,pass:false,product_pass:false,status:'PARTIAL',scope:'R1_NATIVE_COMPATIBILITY_FLAG_FALSE',unresolved,observations:{data,sha256:hash(JSON.stringify(data))}},
   browser:{...bound,pass:false,status:'PARTIAL',full_player_e2e:false,mode:'TEST_PLAYER_REAL_APP',account_id:2000163,character_id:150105,horizontal_overflow:false,unresolved,
    observed_issues:['icons','pet','kill count'],
    desktop:{presentation_pass:true,width:1440,height:1000,screenshot:shot('desktop.jpg',1425,990)},
    mobile:{presentation_pass:true,width:390,height:844,screenshot:shot('mobile.jpg',375,812)}},
   user_visual:{...bound,pass:false,observed:false,status:'NOT_OBSERVED'},
   health:{...bound,pass:true,phase:'health',record:{exitCode:0,stderr:'',stdout:'{"result":"HEALTH_PASS","product_promoted":false}\n'}}};
  const make=()=>({a:{schema_version:'krm-acceptance-v1',...structuredClone(d),authorization:structuredClone(d),pass:false,product_pass:false,gates:{}},values:structuredClone(values)});
  const save=x=>{
   fs.writeFileSync(path.join(dir,'desktop.jpg'),'isolated-desktop.jpg');fs.writeFileSync(path.join(dir,'mobile.jpg'),'isolated-mobile.jpg');
   for(const [key,value] of Object.entries(x.values)){const bytes=JSON.stringify(value);fs.writeFileSync(path.join(dir,key+'.json'),bytes);x.a.gates[key]={pass:value.pass,evidence:{path:key+'.json',sha256:hash(bytes)}};}
   return x;
  };
  const good=save(make()),result=verifyAcceptanceGates(good.a,dir,K);
  assert.equal(result.technical_pass,true);assert.equal(result.pass,false);assert.equal(result.product_pass,false);
  for(const key of ['functional','browser','user_visual'])assert.equal(result[key].pass,false);
  assert.deepEqual(result.functional.unresolved,unresolved);assert.ok(unresolved.some(r=>r.id==='HUNT_HUMAN_VISUAL'));
  const edits=[x=>x.a.transaction_id='wrong',x=>x.a.bundle_sha256='0'.repeat(64),x=>x.a.fencing_generation=24,x=>x.a.lease_id='wrong',x=>x.a.release_digest='0'.repeat(64),x=>x.a.authorization=null,x=>x.a.release.native_sha='f'.repeat(40),x=>x.a.disposition='PRODUCT_PASS',x=>x.a.pass=true,x=>x.a.product_pass=true,
   x=>x.values.functional.pass=true,x=>x.values.functional.product_pass=true,x=>x.values.functional.status='PASS',x=>x.values.functional.unresolved.pop(),x=>x.values.functional.unresolved[0].status='CLOSED',
   x=>x.values.functional.observations.data.settings_save_roundtrip='PASS',x=>x.values.functional.observations.data.start_farm.payload_has_huntSafety=true,x=>x.values.functional.observations.data.kills=0,
   x=>x.values.browser.pass=true,x=>x.values.browser.status='PASS',x=>x.values.browser.full_player_e2e=true,x=>x.values.browser.unresolved=[],x=>x.values.browser.observed_issues=[],x=>x.values.browser.horizontal_overflow=true,
   x=>x.values.browser.desktop.presentation_pass=false,x=>x.values.browser.mobile.width=400,x=>delete x.values.browser.mobile.screenshot,x=>x.values.browser.desktop.screenshot.format='PNG',x=>delete x.values.browser.mobile.screenshot.pixel_width,
   x=>x.values.user_visual.pass=true,x=>x.values.user_visual.observed=true,x=>x.values.user_visual.status='PASS',x=>x.values.health.pass=false,x=>x.values.health.record.exitCode=1,x=>x.values.health.record.stdout='{"result":"FAIL"}',x=>delete x.values.health];
  for(const edit of edits){const x=make();edit(x);save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));}
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest']){
   assert.throws(()=>assertHuntClosureBinding(good.a,{...d,[key]:'wrong'}));
   const x=make();x.values.browser[key]='wrong';save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  for(const tamper of [x=>x.a.gates.health.evidence.sha256='0'.repeat(64),x=>fs.appendFileSync(path.join(dir,'health.json'),' '),x=>fs.appendFileSync(path.join(dir,'desktop.jpg'),'changed'),x=>fs.unlinkSync(path.join(dir,'mobile.jpg'))]){
   const x=save(make());tamper(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  const relocated=save(make());fs.mkdirSync(path.join(dir,'acceptance'));
  for(const viewport of ['desktop','mobile']){
   fs.copyFileSync(path.join(dir,viewport+'.jpg'),path.join(dir,'acceptance',viewport+'.jpg'));
   relocated.values.browser[viewport].screenshot.path='acceptance/'+viewport+'.jpg';
  }
  save(relocated);assert.equal(verifyAcceptanceGates(relocated.a,dir,K).technical_pass,true);
 }finally{
  assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('hunt-closure-'));
  fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('HUNT terminal receipt must stay technical-only',()=>{
 const receipt={schema_version:'krm-deployment-receipt-v1',result:'PROMOTED',release:d.release,transaction_id:d.transaction_id,live_acceptance_results:{pass:true}};
 assert.throws(()=>verifyKrmFinalReceipt(receipt,os.tmpdir(),{contract:K}),/KRM_TERMINAL_IDENTITY_INVALID/);
});

test('HUNT closure binds authority, diff, lease/fence and only permits closure actions',()=>{
 const release={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
 const continuation={schema_version:'hunt-closure-executor-continuation-v1',original:p,closure:HUNT_CLOSURE_AUTHORIZATION,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...HUNT_CLOSURE_PATHS].sort(),diff_sha256:'C'.repeat(64)};
 const authority={tooling_sha:continuation.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:continuation}}};
 const facts={head:continuation.executor_sha,remote_tooling_sha:continuation.executor_sha,clean:true,repository:REPOSITORY,fingerprint:continuation.fingerprint,hunt_changed_paths:continuation.changed_paths,hunt_diff_sha256:continuation.diff_sha256};
 assert.deepEqual(validateHuntClosureAuthority(release,authority,facts),continuation);
 for(const key of ['head','remote_tooling_sha','clean','repository','fingerprint','hunt_changed_paths','hunt_diff_sha256'])assert.throws(()=>validateHuntClosureAuthority(release,authority,{...facts,[key]:false}));
 for(const key of ['lease_id','fencing_generation','authority_parent','authorization_id','actions']){
  const a=structuredClone(authority);a.release_admissions[p.transaction_id].executor_continuation.closure[key]=false;
  assert.throws(()=>validateHuntClosureAuthority(release,a,facts));
 }
 for(const edit of [r=>r.digest='0'.repeat(64),r=>r.cutover.executor_exact_sha='f'.repeat(40),r=>r.cutover.bundle_sha256='0'.repeat(64),r=>r.executor.sha256='0'.repeat(64)]){
  const r=structuredClone(release);edit(r);assert.throws(()=>validateHuntClosureAuthority(r,authority,facts));
 }
 const same={...structuredClone(authority)};same.release_admissions[p.transaction_id].executor_continuation.executor_sha=p.producer;same.tooling_sha=p.producer;
 assert.throws(()=>validateHuntClosureAuthority(release,same,{...facts,head:p.producer,remote_tooling_sha:p.producer}));
 for(const action of ['health','acceptance','finalize'])assertG111BClosureAction({hunt_technical_closure:continuation},action);
 for(const action of ['apply','precheck','resume','abort','admit','seal','mutation-entry','recover-runtime','recover-web'])assert.throws(()=>assertG111BClosureAction({hunt_technical_closure:continuation},action));
});
