import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.formal-health-once',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const packet=read(D+'/concentrated-admission-and-recovery.json'),review=read(D+'/named-admission-review.json');
const pub=read(D+'/named-publication.json');
assert.equal(pub.result,'PUBLISHED_EXACT_NAMED_AUTHORITY');
assert.equal(ref(packet.bundle.path).sha256,packet.bundle.sha256);
assert.equal(ref(packet.cutover.path).sha256,packet.cutover.sha256);
const admission=read(D+'/formal-admit-attempt1.stdout.txt'),admitExecution=read(D+'/formal-admit-attempt1.execution.json');
assert.equal(admitExecution.code,0);assert.equal(admission.eligible,true);assert.equal(admission.result,'V2_ADMITTED_BUNDLE_VERIFIED');
assert.equal(admission.executor_sha,packet.tool);assert.equal(admission.release_manifest_digest,packet.release_digest);
assert.equal(admission.production_touched,false);assert.equal(admission.lease_acquired,false);
assert.equal(ref(admitExecution.stdout.path).sha256,admitExecution.stdout.sha256);
assert.equal(read(D+'/fresh-health-capacity.json').result,'PASS');
const qualification=read(D+'/current-preapply-qualification.json');assert.equal(qualification.result,'PASS');
assert.equal(ref(qualification.proof.path).sha256,qualification.proof.sha256);
const applied=read(D+'/live-apply-attempt1.stdout.txt'),applyExecution=read(D+'/live-apply-attempt1.execution.json');
assert.equal(applyExecution.code,0);assert.equal(applied.result,'APPLIED_AWAITING_ACCEPTANCE');
assert.equal(applied.transaction_id,packet.transaction);assert.equal(applied.bundle_sha256,packet.bundle.sha256.toUpperCase());
const liveJournal=read('C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/krm-transactions/'+packet.transaction+'/journal.json');
assert.equal(liveJournal.status,'APPLIED');assert.equal(liveJournal.owner_task_id,packet.owner);
assert.equal(liveJournal.lease_id,applied.lease_id);assert.equal(liveJournal.fencing_generation,applied.fencing_generation);
const argv=[packet.commands.executor,...packet.commands.health],env={...process.env,...review.environment};
delete env.GIT_INDEX_FILE;
for(const k of Object.keys(review.environment))assert.ok(['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'].includes(k));
const prefix=D+'/live-health-attempt1',started=new Date().toISOString();
fs.writeFileSync(prefix+'.intent.json',JSON.stringify({schema:'hunt-exact-stage-attempt-v1',event:'EXACT_V2_HEALTH_ATTEMPT1_INTENT',
 attempt:1,started,owner:packet.owner,transaction:packet.transaction,source:packet.tool,
 authority:review.authority_child,argv,executable:process.execPath,production_touched:false},null,2)+'\n',{flag:'wx'});
const out=fs.openSync(prefix+'.stdout.txt','wx'),err=fs.openSync(prefix+'.stderr.txt','wx');
console.log(JSON.stringify({event:'FORMAL_HEALTH_STARTED',transaction:packet.transaction,started}));
const child=spawn(process.execPath,argv,{cwd:S,env,stdio:['ignore',out,err],windowsHide:true});
let error=null;child.on('error',e=>{error=e.message;});
const status=await new Promise(resolve=>child.on('close',(code,signal)=>resolve({code,signal})));
fs.closeSync(out);fs.closeSync(err);
const P='C:/Users/Administrator/ghost-island-production/ro-stack',tx=P+'/.local/ro-stack/krm-transactions/'+packet.transaction;
const state=read(P+'/.local/ro-stack/production-deployment-state.json'),j=fs.existsSync(tx+'/journal.json')?read(tx+'/journal.json'):null,
 leasePath=P+'/.local/ro-stack/production-deployment-lease/lease.json',lease=fs.existsSync(leasePath)?read(leasePath):null;
const control={state:{current_deploy_id:state.current_deploy_id,production_drift:state.production_drift,
 deployment_lease:state.deployment_lease,pending_krm_transaction:state.pending_krm_transaction,fencing_generation:state.fencing_generation},
 journal:j?{status:j.status,revision:j.revision,lease_id:j.lease_id,fencing_generation:j.fencing_generation,
 owner_task_id:j.owner_task_id,transaction_id:j.transaction_id,stage_names:Object.keys(j.stages||{})}:null,
 lease:lease?{status:lease.status,owner_task_id:lease.owner_task_id,transaction_id:lease.transaction_id,
 lease_id:lease.lease_id,fencing_generation:lease.fencing_generation}:null};
const productionTouched=fs.existsSync(tx)||(lease?.transaction_id===packet.transaction);
const receipt={schema:'hunt-exact-stage-result-v1',started,finished:new Date().toISOString(),...status,error,
 stdout:ref(prefix+'.stdout.txt'),stderr:ref(prefix+'.stderr.txt'),intent:ref(prefix+'.intent.json'),
 transaction:packet.transaction,action:'v2-health',production_touched:productionTouched,control};
fs.writeFileSync(prefix+'.execution.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({event:'FORMAL_HEALTH_FINISHED',code:status.code,signal:status.signal,
 execution:ref(prefix+'.execution.json'),stdout:receipt.stdout,stderr:receipt.stderr}));
if(status.code!==0)process.exitCode=1;

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
