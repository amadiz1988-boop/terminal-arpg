import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {test} from 'node:test';import {createHash} from 'node:crypto';
import {G105_TECHNICAL_CLOSURE as d,G105_OPEN_ITEMS,assertG105ClosureBinding,verifyAcceptanceGates} from '../krm-executor-contract.mjs';
import {G105_UNSTARTED_CONTINUATION as p,G105_CLOSURE_PATHS,G105_CLOSURE_AUTHORIZATION,validateG105ContinuationAuthority,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex').toUpperCase();
const K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};

test('G105 exact closure preserves partial Browser and open gameplay/human; rejects false claims and unbound evidence',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-closure-'));
 try{
  const bound=Object.fromEntries(['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'].map(k=>[k,d[k]]));
  const unresolved=G105_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
  const observation={mode:'TEST_PLAYER_REAL_APP',account_id:2000163,char_id:150105,scope:'ISOLATED_ACCEPTANCE_CONTRACT_TEST',zeny:9882};
  const data={account_id:2000163,char_id:150105,zeny_before:9685,zeny_first:9703,zeny_stopped:9882,per_roll_receipt:'NOT_CAPTURED',ram_final_save:'UNPROVEN',stop_confirmed:true,kill_cursors:[887,893,896,902]};
  const values={functional:{...bound,pass:false,product_pass:false,status:'GAMEPLAY_OPEN',unresolved,observations:{data,sha256:hash(JSON.stringify(data))}},
   browser:{...bound,pass:false,status:'PARTIAL',scope:'G105_ZENY_READBACK_ONLY',full_player_e2e:false,mode:'TEST_PLAYER_REAL_APP',account_id:2000163,character_id:150105,horizontal_overflow:false,unresolved,
    observations:{data:observation,sha256:hash(JSON.stringify(observation))},
    desktop:{presentation_pass:true,width:1440,height:1000,screenshot:{path:'desktop.jpg',sha256:hash('isolated-desktop')}},
    mobile:{presentation_pass:true,width:390,height:844,screenshot:{path:'mobile.jpg',sha256:hash('isolated-mobile')}}},
   user_visual:{...bound,pass:false,observed:false,status:'NOT_OBSERVED'},
   health:{...bound,pass:true,phase:'health',record:{exitCode:0,stderr:'',stdout:'{"result":"HEALTH_PASS","product_promoted":false}\n'}}};
  const make=()=>({a:{schema_version:'krm-acceptance-v1',...structuredClone(d),authorization:structuredClone(d),pass:false,product_pass:false,gates:{}},values:structuredClone(values)});
  const save=x=>{
   fs.writeFileSync(path.join(dir,'desktop.jpg'),'isolated-desktop');fs.writeFileSync(path.join(dir,'mobile.jpg'),'isolated-mobile');
   for(const [key,value] of Object.entries(x.values)){const bytes=JSON.stringify(value);fs.writeFileSync(path.join(dir,key+'.json'),bytes);x.a.gates[key]={pass:value.pass,evidence:{path:key+'.json',sha256:hash(bytes)}};}
   return x;
  };
  const good=save(make()),result=verifyAcceptanceGates(good.a,dir,K);
  assert.equal(result.technical_pass,true);assert.equal(result.pass,false);assert.equal(result.product_pass,false);
  for(const key of ['functional','browser','user_visual'])assert.equal(result[key].pass,false);
  assert.equal(result.browser.status,'PARTIAL');assert.deepEqual(result.functional.unresolved,unresolved);
  const edits=[x=>x.a.transaction_id='wrong',x=>x.a.bundle_sha256='0'.repeat(64),x=>x.a.fencing_generation=22,x=>x.a.lease_id='wrong',x=>x.a.release_digest='0'.repeat(64),x=>x.a.authorization=null,x=>x.a.release.web_sha='f'.repeat(40),x=>x.a.disposition='PRODUCT_PASS',x=>x.a.pass=true,x=>x.a.product_pass=true,
   x=>x.values.functional.pass=true,x=>x.values.functional.product_pass=true,x=>x.values.functional.unresolved.pop(),x=>x.values.functional.unresolved[0].status='CLOSED',
   x=>x.values.browser.pass=true,x=>x.values.browser.status='PASS',x=>x.values.browser.full_player_e2e=true,x=>x.values.browser.unresolved=[],x=>x.values.browser.desktop.presentation_pass=false,x=>x.values.browser.mobile.width=400,x=>delete x.values.browser.mobile.screenshot,x=>x.values.browser.observations.data.account_id=9,
   x=>x.values.user_visual.pass=true,x=>x.values.user_visual.observed=true,x=>x.values.user_visual.status='PASS',x=>x.values.health.pass=false,x=>x.values.health.record.exitCode=1,x=>x.values.health.record.stdout='{"result":"FAIL"}',x=>delete x.values.health];
  for(const edit of edits){const x=make();edit(x);save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));}
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest']){
   assert.throws(()=>assertG105ClosureBinding(good.a,{...d,[key]:'wrong'}));
   const x=make();x.values.browser[key]='wrong';save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  for(const tamper of [x=>x.a.gates.health.evidence.sha256='0'.repeat(64),x=>fs.appendFileSync(path.join(dir,'health.json'),' '),x=>fs.appendFileSync(path.join(dir,'desktop.jpg'),'changed'),x=>fs.unlinkSync(path.join(dir,'mobile.jpg'))]){
   const x=save(make());tamper(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  // Finalization relocates screenshots with unchanged bytes and rewrites only references.
  const relocated=save(make());fs.mkdirSync(path.join(dir,'acceptance'));
  for(const viewport of ['desktop','mobile']){
   fs.copyFileSync(path.join(dir,viewport+'.jpg'),path.join(dir,'acceptance',viewport+'.jpg'));
   relocated.values.browser[viewport].screenshot.path='acceptance/'+viewport+'.jpg';
  }
  save(relocated);assert.equal(verifyAcceptanceGates(relocated.a,dir,K).technical_pass,true);
 }finally{
  assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('g106-closure-'));
  fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('G105 closure binds authority, diff, lease/fence and only permits closure actions',()=>{
 const release={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
 const continuation={schema_version:'g105-closure-executor-continuation-v1',original:p,closure:G105_CLOSURE_AUTHORIZATION,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...G105_CLOSURE_PATHS].sort(),diff_sha256:'C'.repeat(64)};
 const authority={tooling_sha:continuation.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:continuation}}};
 const facts={head:continuation.executor_sha,remote_tooling_sha:continuation.executor_sha,clean:true,repository:REPOSITORY,fingerprint:continuation.fingerprint,g105_changed_paths:continuation.changed_paths,g105_diff_sha256:continuation.diff_sha256};
 assert.deepEqual(validateG105ContinuationAuthority(release,authority,facts),continuation);
 for(const key of ['head','remote_tooling_sha','clean','repository','fingerprint','g105_changed_paths','g105_diff_sha256'])assert.throws(()=>validateG105ContinuationAuthority(release,authority,{...facts,[key]:false}));
 for(const key of ['lease_id','fencing_generation','authority_parent','authorization_id','actions']){
  const a=structuredClone(authority);a.release_admissions[p.transaction_id].executor_continuation.closure[key]=false;
  assert.throws(()=>validateG105ContinuationAuthority(release,a,facts));
 }
 for(const action of ['health','acceptance','finalize'])assertG111BClosureAction({g105_technical_closure:continuation},action);
 for(const action of ['apply','precheck','resume','abort','admit','seal','mutation-entry','recover-runtime','recover-web'])assert.throws(()=>assertG111BClosureAction({g105_technical_closure:continuation},action));
});
