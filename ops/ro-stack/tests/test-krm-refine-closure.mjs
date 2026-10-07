import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {test} from 'node:test';import {createHash} from 'node:crypto';
import {REFINE_TECHNICAL_CLOSURE as d,REFINE_OPEN_ITEMS,HUNT_OPEN_ITEMS,assertRefineClosureBinding,verifyAcceptanceGates,reference} from '../krm-executor-contract.mjs';
import {REFINE_CLOSURE_CONTINUATION as p,REFINE_CLOSURE_PATHS,REFINE_CLOSURE_AUTHORIZATION,validateRefineClosureAuthority,assertRefineRetainedTooling,refineReleaseFromSealed,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
import {sealAcceptanceEvidence} from '../krm-release-executor.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex').toUpperCase();
const K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
const bound=Object.fromEntries(['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'].map(k=>[k,d[k]]));
const unresolved=REFINE_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
const data={account_id:2000163,char_id:150105,zeny_before:10001,zeny_after:10005,kills:2,material_natural_drop:'UNPROVEN',recovery:'RECOVERY_BLOCKED_NO_LEGAL_ACTION',ram_final_save:'UNPROVEN',stop_confirmed:true,per_roll_receipt:'NOT_CAPTURED',materials:[{id:1010,before:2,after:2},{id:1011,before:0,after:0},{id:6223,before:0,after:0},{id:6224,before:0,after:0}]};
function fixture(){return {a:{schema_version:'krm-acceptance-v1',...structuredClone(d),authorization:structuredClone(d),pass:false,product_pass:false,gates:{}},values:{
 functional:{...structuredClone(bound),pass:false,product_pass:false,status:'GAMEPLAY_OPEN',unresolved:structuredClone(unresolved),observations:{data:structuredClone(data),sha256:hash(JSON.stringify(data))}},
 browser:{...structuredClone(bound),pass:false,observed:false,status:'NOT_RUN',full_player_e2e:false,unresolved:structuredClone(unresolved)},
 user_visual:{...structuredClone(bound),pass:false,observed:false,status:'NOT_OBSERVED'},
 health:{...structuredClone(bound),pass:true,phase:'health',record:{exitCode:0,stderr:'',stdout:'{"result":"HEALTH_PASS","product_promoted":false}'}}}};}
function saved(dir,x=fixture()){
 for(const [key,value] of Object.entries(x.values)){const bytes=JSON.stringify(value);fs.writeFileSync(path.join(dir,key+'.json'),bytes);x.a.gates[key]={pass:value.pass,evidence:{path:key+'.json',sha256:hash(bytes)}};}
 return x;
}
function temporary(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'refine-closure-'));try{return fn(dir);}finally{
 assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('refine-closure-'));
 fs.rmSync(dir,{recursive:true,force:true});}}

test('refine preserves inherited twenty OPEN and unproven material/recovery/human facts',()=>temporary(dir=>{
 assert.equal(HUNT_OPEN_ITEMS.length,20);assert.deepEqual(REFINE_OPEN_ITEMS.slice(0,20),HUNT_OPEN_ITEMS);
 const x=saved(dir),r=verifyAcceptanceGates(x.a,dir,K);assert.equal(r.technical_pass,true);assert.equal(r.pass,false);assert.equal(r.product_pass,false);
 for(const k of ['functional','browser','user_visual'])assert.equal(r[k].pass,false);
 assert.deepEqual(r.functional.unresolved,unresolved);assert.equal(r.functional.ram_final_save,'UNPROVEN');assert.equal(r.browser.status,'NOT_RUN');
}));
test('refine rejects wrong identities, changed facts, missing debts and false acceptance claims',()=>temporary(dir=>{
 const edits=[x=>x.a.pass=true,x=>x.a.product_pass=true,x=>x.a.authorization=null,x=>delete x.values.health,
 x=>x.values.functional.pass=true,x=>x.values.functional.product_pass=true,x=>x.values.functional.unresolved.pop(),x=>x.values.functional.unresolved[0].status='CLOSED',
 x=>x.values.functional.observations.data.material_natural_drop='PASS',x=>x.values.functional.observations.data.ram_final_save='PASS',
 x=>x.values.functional.observations.data.stop_confirmed=false,x=>x.values.functional.observations.data.materials[0].after=3,
 x=>x.values.browser.pass=true,x=>x.values.browser.observed=true,x=>x.values.browser.status='PASS',x=>x.values.browser.full_player_e2e=true,x=>x.values.browser.desktop={},x=>x.values.browser.unresolved=[],
 x=>x.values.user_visual.pass=true,x=>x.values.user_visual.observed=true,x=>x.values.health.pass=false,x=>x.values.health.record.exitCode=1,x=>x.values.health.record.stdout='{"result":"FAIL"}'];
 for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])edits.push(x=>x.a[key]='wrong');
 for(const key of Object.keys(bound))edits.push(x=>x.values.browser[key]='wrong');
 for(const edit of edits){const x=fixture();edit(x);saved(dir,x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));}
 for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])assert.throws(()=>assertRefineClosureBinding(fixture().a,{...d,[key]:'wrong'}));
 const x=saved(dir);fs.appendFileSync(path.join(dir,'health.json'),' ');assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
}));
test('finalize evidence copy actually seals exact NOT_RUN Browser without screenshot dereference',()=>temporary(dir=>{
 const x=saved(dir),tx=path.join(dir,'tx');fs.mkdirSync(tx);fs.mkdirSync(path.join(tx,'acceptance'));
 const {sealed,copied}=sealAcceptanceEvidence({txRoot:tx,contract:K},x.a,path.join(dir,'input.json'));
 assert.ok(fs.existsSync(sealed));assert.equal(copied.gates.browser.pass,false);
 const browser=JSON.parse(fs.readFileSync(path.join(tx,'acceptance/browser.json')));assert.deepEqual(browser,x.values.browser);
 assert.deepEqual(fs.readdirSync(path.join(tx,'acceptance')).sort(),['browser.json','functional.json','health.json','user_visual.json']);
 assert.equal(verifyAcceptanceGates(copied,tx,K).technical_pass,true);
 assert.deepEqual(sealAcceptanceEvidence({txRoot:tx,contract:K},x.a,path.join(dir,'input.json')),{sealed,copied});
 const bad=saved(dir);bad.a.pass=true;assert.throws(()=>sealAcceptanceEvidence({txRoot:tx,contract:K},bad.a,path.join(dir,'input.json')));
}));
test('other transaction Browser screenshot copying retains existing behavior',()=>temporary(dir=>{
 const tx=path.join(dir,'tx');fs.mkdirSync(tx);fs.mkdirSync(path.join(tx,'acceptance'));
 const x=fixture();x.a.transaction_id='OTHER_TRANSACTION';x.values.browser.desktop={screenshot:{path:'desktop.png',sha256:hash('desktop')}};x.values.browser.mobile={screenshot:{path:'mobile.png',sha256:hash('mobile')}};
 fs.writeFileSync(path.join(dir,'desktop.png'),'desktop');fs.writeFileSync(path.join(dir,'mobile.png'),'mobile');saved(dir,x);
 sealAcceptanceEvidence({txRoot:tx,contract:K},x.a,path.join(dir,'input.json'));
 for(const v of ['desktop','mobile'])assert.equal(fs.readFileSync(path.join(tx,'acceptance',v+'.png'),'utf8'),v);
}));
function authorityFixture(){
 const release={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
 const continuation={schema_version:'refine-closure-executor-continuation-v1',original:p,closure:REFINE_CLOSURE_AUTHORIZATION,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...REFINE_CLOSURE_PATHS].sort(),diff_sha256:'C'.repeat(64)};
 const authority={tooling_sha:continuation.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:continuation}}};
 const facts={head:continuation.executor_sha,remote_tooling_sha:continuation.executor_sha,clean:true,repository:REPOSITORY,fingerprint:continuation.fingerprint,refine_changed_paths:continuation.changed_paths,refine_diff_sha256:continuation.diff_sha256};return {release,continuation,authority,facts};
}
test('refine immutable adoption binds clean source, exact five paths, diff and authority',()=>{
 const {release,continuation,authority,facts}=authorityFixture();assert.deepEqual(validateRefineClosureAuthority(release,authority,facts),continuation);assert.equal(REFINE_CLOSURE_PATHS.length,5);
 for(const key of Object.keys(facts))assert.throws(()=>validateRefineClosureAuthority(release,authority,{...facts,[key]:false}));
 for(const key of Object.keys(REFINE_CLOSURE_AUTHORIZATION)){const x=structuredClone(authority);x.release_admissions[p.transaction_id].executor_continuation.closure[key]=false;assert.throws(()=>validateRefineClosureAuthority(release,x,facts));}
 for(const edit of [x=>x.digest='wrong',x=>x.cutover.bundle_sha256='0'.repeat(64),x=>x.cutover.executor_exact_sha='b'.repeat(40),x=>x.executor.sha256='0'.repeat(64)]){const x=structuredClone(release);edit(x);assert.throws(()=>validateRefineClosureAuthority(x,authority,facts));}
 for(const action of ['health','acceptance','finalize'])assertG111BClosureAction({refine_technical_closure:continuation},action);
 for(const action of ['apply','resume','rollover','abort','seal','admit','precheck','recover-runtime','recover-web'])assert.throws(()=>assertG111BClosureAction({refine_technical_closure:continuation},action));
});
test('retained tooling rejects unrelated byte changes and preserves abort/dashboard helpers',()=>{
 const files=['ops/ro-stack/krm-v2-authority.mjs','unchanged.mjs'],rows=files.map(p=>({path:p,sha256:hash(p)}));
 const b={executor_tooling:rows,abort_tooling:[{path:'abort',sha256:hash('abort')},{path:'lineage',sha256:hash('lineage')}],dashboard_caller_helper:{path:'helper',sha256:hash('helper')}};
 assert.equal(assertRefineRetainedTooling(b,files,hash),true);
 for(const target of ['unchanged.mjs','abort','lineage','helper'])assert.throws(()=>assertRefineRetainedTooling(b,files,p=>hash(p===target?'changed':p)));
 assert.throws(()=>assertRefineRetainedTooling(b,[...files,'extra'],hash));
});
test('terminal live bundle binding accepts case-equivalent digest only; other identities remain exact',()=>{
 const a=fixture().a;
 for(const value of [d.bundle_sha256.toLowerCase(),d.bundle_sha256.toUpperCase()])assertRefineClosureBinding(a,{...d,bundle_sha256:value});
 for(const value of ['0'.repeat(64),'invalid',null])assert.throws(()=>assertRefineClosureBinding(a,{...d,bundle_sha256:value}));
 for(const key of ['transaction_id','owner_task_id','lease_id','release_digest'])assert.throws(()=>assertRefineClosureBinding(a,{...d,[key]:d[key].toLowerCase()===d[key]?d[key].toUpperCase():d[key].toLowerCase()}));
});
test('actual immutable refine producer reconstructs exact rebound release without reseal',{skip:!process.env.REFINE_SEALED_ROOT},()=>{
 const root=process.env.REFINE_SEALED_ROOT,bytes=fs.readFileSync(path.join(root,'bundle.json')),b=JSON.parse(bytes);
 const r=JSON.parse(fs.readFileSync(path.join(root,b.producer_binding.release.path)));
 const terminalReference=reference(root,path.join(root,'bundle.json'));
 assert.equal(terminalReference.sha256,d.bundle_sha256.toUpperCase());
 assertRefineClosureBinding(fixture().a,{...d,bundle_sha256:terminalReference.sha256});
 assert.equal(refineReleaseFromSealed(b,hash(bytes).toLowerCase(),r).digest,d.release_digest);
 assert.throws(()=>refineReleaseFromSealed(b,'0'.repeat(64),r));
 const wrong=structuredClone(b);wrong.producer_binding.release.sha256='0'.repeat(64);assert.throws(()=>refineReleaseFromSealed(wrong,p.bundle_sha256,r));
});
