import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.qualify-preapply',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const P='C:/Users/Administrator/ghost-island-production/ro-stack';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const review=read(D+'/named-admission-review.json'),packet=read(D+'/concentrated-admission-and-recovery.json');
for(const[k,v]of Object.entries(review.environment)){assert.ok(['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'].includes(k));process.env[k]=v;}
delete process.env.GIT_INDEX_FILE;
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{windowsHide:true,encoding:'utf8',maxBuffer:2*2**20}).trim();
const proofPath='C:/Users/Administrator/.codex/visualizations/2026/10/11/01a12b50-2405-72a3-898d-9d41ab2aeb5b/current-recovery-proof-20261012/current-v2-abort-isolated-proof.json';
assert.equal(process.argv.length,3);assert.match(process.argv[2],/^[0-9a-f]{64}$/i);
const started=new Date().toISOString();
try{
 const proof=read(proofPath);assert.equal(ref(proofPath).sha256,process.argv[2].toLowerCase());
 const {fixedExecutorIdentity}=await import('file:///'+S+'/ops/ro-stack/krm-release-data.mjs'),fp=fixedExecutorIdentity(S);
 assert.equal(proof.result,'PASS');assert.equal(proof.production_touched,false);
 assert.equal(proof.workline,packet.workline);assert.equal(proof.source_git_sha,packet.tool);
 assert.equal(proof.owner,packet.owner);
 const app=read(path.dirname(proofPath)+'/applicability.json');assert.equal(app.result,'PASS');
 assert.equal(app.proof.sha256,ref(proofPath).sha256);assert.equal(app.formal_authority.authority_sha,review.authority_child);
 assert.equal(app.verifyPublishedProof.result,'PASS');assert.equal(app.verifyPublishedProof.extracted_unmodified,true);
 assert.equal(ref(app.verifyPublishedProof.source.path).sha256,app.verifyPublishedProof.source.sha256);
 for(const e of app.fixture_cleanup.events.filter(e=>e.stage==='after_cleanup'))assert.equal(fs.existsSync(e.root),false);
 assert.equal(proof.executor_fingerprint,packet.fingerprint);assert.deepEqual(proof.files,fp.files);
 assert.equal(proof.fixture_cleanup,'PASS');assert.equal(proof.live_authority_verified,false);
 assert.equal(fp.files.length,71);assert.equal(fp.sha256,packet.fingerprint);
 assert.equal(git(S,'rev-parse','HEAD'),packet.tool);assert.equal(git(S,'status','--porcelain=v1'),'');
 for(const[source,root,branch]of [
  [packet.native,'C:/Users/Administrator/.codex/worktrees/hunt-settings-v3-native','refs/heads/codex/hunt-recovery-return-20261012'],
  [packet.web,'C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007','refs/heads/codex/g106-cr-supply-test-entry-20261012']]){
  assert.equal(git(root,'rev-parse','HEAD'),source);assert.equal(git(root,'status','--porcelain=v1','--untracked-files=no'),'');
  assert.ok(git(root,'ls-remote','origin',branch).startsWith(source+'\t'));
 }
 const d=read(packet.cutover.path),contract=read(review.contract.path);
 const {canonicalLiveAuthority}=await import('file:///'+S+'/ops/ro-stack/krm-v2-authority.mjs'),authority=canonicalLiveAuthority(d);
 assert.equal(authority.authority_sha,review.authority_child);
 const state=read(P+'/.local/ro-stack/production-deployment-state.json');
 assert.equal(state.current_deploy_id,d.predecessor.product.deploy_id);assert.equal(state.deployment_lease,'RELEASED');
 assert.equal(state.production_drift,'CLOSED');assert.equal(state.pending_krm_transaction,null);
 assert.equal(fs.existsSync(P+'/.local/ro-stack/krm-transactions/'+d.release_id),false);
 assert.equal(fs.existsSync(P+'/.local/ro-stack/production-deployment-lease/lease.json'),false);
 const preimages=d.changes.map(r=>{const file=P+'/'+r.path,actual=fs.existsSync(file)?ref(file).sha256:null;
  assert.equal(actual,r.before_sha256?.toLowerCase()??null);return {path:r.path,sha256:actual};});
 assert.equal(ref(P+'/ops/ro-stack/stack.config.psd1').sha256,contract.rollover.config.sha256.toLowerCase());
 const {runtimeAdapter}=await import('file:///'+S+'/ops/ro-stack/deploy-native-candidate.mjs');
 const runtime=await runtimeAdapter(P,'READ_ONLY_COLLECTOR','')('snapshot');
 assert.equal(runtime.pass,true);assert.equal(runtime.openkore_runtime_count,0);
 for(const n of ['login','char','map','dashboard','database'])assert.equal(runtime.counts[n],1);
 const result={schema:'hunt-current-preapply-qualification-v1',result:'PASS',started,finished:new Date().toISOString(),
  transaction:d.release_id,tool:packet.tool,authority:authority.authority_sha,fingerprint:fp.sha256,
  native_source:packet.native,web_source:packet.web,proof:ref(proofPath),proof_domain:proof.evidence_domain,
  proof_live_authority:false,proof_source_files_checked:71,changed_preimages:preimages,
  config:ref(P+'/ops/ro-stack/stack.config.psd1'),
  control:{current_deploy:state.current_deploy_id,fence:state.fencing_generation,lease:state.deployment_lease,
   pending:state.pending_krm_transaction,new_transaction_exists:false,owned_tuple:'NOT_CREATED_BEFORE_APPLY'},
  runtime:{pass:runtime.pass,counts:runtime.counts,pids:runtime.pids,openkore:runtime.openkore_runtime_count,
   port_owners:runtime.native_port_owners,lifecycle_lock_present:runtime.lifecycle_lock_present},
  capacity:'Run exact apply-complete-chain-capacity-plan.json immediately before mutation',
  production_touched:false,lease_acquired:false,actor_commands:0};
 put('current-preapply-qualification.json',result);
 console.log(JSON.stringify({result:'PREAPPLY_QUALIFICATION_PASS',proof:result.proof,runtime:result.runtime,
  qualification:ref(D+'/current-preapply-qualification.json'),productionTouched:false}));
}catch(e){put('current-preapply-qualification-error.json',{started,finished:new Date().toISOString(),error:e.message,stack:e.stack,production_touched:false});console.error(e.stack);process.exitCode=1;}

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
