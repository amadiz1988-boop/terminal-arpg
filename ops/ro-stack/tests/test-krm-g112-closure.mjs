import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {G112_TECHNICAL_CLOSURE as d,assertG112ClosureBinding,verifyAcceptanceGates,G111_VISUAL_FOLLOWUP} from '../krm-executor-contract.mjs';
import {G112_CLOSURE_CONTINUATION as p,validateG111AssetsContinuationAuthority,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex').toUpperCase();
test('G112 exact partial closure retains false gameplay browser human; rejects tampering',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g112-closure-'));
 try{
  const fact=data=>({data,sha256:hash(JSON.stringify(data))});
  const bound={transaction_id:d.transaction_id,release:d.release};
  const K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
  const values={functional:{...bound,pass:false,status:'GAMEPLAY_OPEN',full_buy_return_resume:false,candidate_count:35,
   unresolved:[[150069,'SKILL_516_NOT_ADMITTED'],[150039,'SUPPLY_RETURN_FUNDS_BLOCKED'],[150097,'SKILL_52_NOT_ADMITTED'],[150098,'SKILL_413_NOT_ADMITTED']].map(([character_id,reason])=>({character_id,status:'BLOCKED',reason,evidence:fact({isolated:true,character_id,reason})})),
   followup:{owner:'G8L-112',workline:'G112',evidence:fact({isolated:true,remaining:'buy-return-resume'})}},
   browser:{...bound,pass:false,status:'BROWSER_ACCEPTANCE_INCOMPLETE',full_player_e2e:false,observed:[],unresolved:['G112_DESKTOP_MOBILE_FINAL_ACCEPTANCE']},
   user_visual:{...bound,pass:false,observed:false,status:'FRESH_HUMAN_NOT_OBSERVED',history:{observed:true,pass:false,transaction_id:G111_VISUAL_FOLLOWUP.transaction_id,user_words:G111_VISUAL_FOLLOWUP.user_report}},
   health:{...bound,pass:true,record:{exit:0,phase:'health',result:{result:'HEALTH_PASS'}}}};
  const make=()=>({a:{...structuredClone(d),authorization:structuredClone(d),gates:{}},values:structuredClone(values)});
  const save=x=>{for(const [key,value] of Object.entries(x.values)){const bytes=JSON.stringify(value);fs.writeFileSync(path.join(dir,key+'.json'),bytes);x.a.gates[key]={pass:value.pass,evidence:{path:key+'.json',sha256:hash(bytes)}};}return x;};
  const good=save(make());const result=verifyAcceptanceGates(good.a,dir,K);
  assert.equal(result.technical_pass,true);for(const k of ['functional','browser','user_visual'])assert.equal(result[k].pass,false);assert.equal(result.product_pass,false);
  for(const edit of [x=>x.a.fencing_generation=21,x=>x.a.authorization=null,x=>x.a.release.web_sha='f'.repeat(40),x=>x.a.disposition='PRODUCT_PASS',x=>x.values.functional.pass=true,x=>x.values.functional.unresolved.pop(),x=>x.values.functional.full_buy_return_resume=true,x=>x.values.functional.candidate_count=34,x=>x.values.functional.followup.owner='other',x=>x.values.functional.unresolved[0].evidence.data.reason='changed',x=>x.values.browser.pass=true,x=>x.values.browser.full_player_e2e=true,x=>x.values.browser.unresolved=[],x=>x.values.user_visual.pass=true,x=>x.values.user_visual.history.pass=true,x=>x.values.health.pass=false,x=>x.values.health.record.exit=1]){
   const x=make();edit(x);save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  assertG112ClosureBinding(good.a,d);
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])assert.throws(()=>assertG112ClosureBinding(good.a,{...d,[key]:'wrong'}));
 }finally{assert.equal(path.dirname(dir),os.tmpdir());assert.ok(path.basename(dir).startsWith('g112-closure-'));fs.rmSync(dir,{recursive:true,force:true});}
});
test('G112 continuation preserves original producer; canonical adoption and closure-only actions required',()=>{
 const release={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
 const continuation={schema_version:'g112-technical-closure-continuation-v1',original:p,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64)};
 const authority={tooling_sha:continuation.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:continuation}}};
 const facts={head:continuation.executor_sha,remote_tooling_sha:continuation.executor_sha,clean:true,repository:REPOSITORY,fingerprint:continuation.fingerprint};
 assert.deepEqual(validateG111AssetsContinuationAuthority(release,authority,facts),continuation);
 for(const key of ['head','remote_tooling_sha','fingerprint','repository','clean'])assert.throws(()=>validateG111AssetsContinuationAuthority(release,authority,{...facts,[key]:false}));
 for(const key of ['release_id','owner_task_id','digest'])assert.throws(()=>validateG111AssetsContinuationAuthority({...release,[key]:'wrong'},authority,facts));
 assert.throws(()=>validateG111AssetsContinuationAuthority(release,{...authority,release_admissions:{}},facts));
 for(const action of ['health','acceptance','finalize'])assertG111BClosureAction({g112_technical_closure:continuation},action);
 for(const action of ['apply','resume','rollover','abort','mutation-entry','recover-runtime','recover-web'])assert.throws(()=>assertG111BClosureAction({g112_technical_closure:continuation},action));
});
