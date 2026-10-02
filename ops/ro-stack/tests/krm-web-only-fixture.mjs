import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {executeG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,reference,writeNew,assertFiles,webOverlayReferences,verifyReference,verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const put=(f,s)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
export async function webFixture(t,profile=G95){
  const f=failedClosureFixture(t),state=read(at(f.root,STATE));
  state.deployment_disposition='PROMOTED';state.current_asset_git_sha=f.b.release.asset_sha;state.last_deploy_receipt_sha256=f.pins.productReceipt;
  f.write(f.root,STATE,state);f.pins.state=hash(at(f.root,STATE));await f.close();
  const stage=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g95-stage-')));t.after(()=>fs.rmSync(stage,{recursive:true,force:true}));
  const owner=profile.fixtureOwner||'G95_ISOLATED_OWNER',transactionId=profile.release_id||'G95_ISOLATED_TX';
  for(const name of ['index.html','styles.css','ro-ui-kit.css'])put(at(f.root,'ops/ro-stack/dashboard/'+name),'accepted '+name);
  for(const p of profile.fixtureRetainedPaths||[])put(at(f.root,p),'accepted '+p);
  const paths=[...profile.replaced,'ops/ro-stack/dashboard/styles.css','ops/ro-stack/dashboard/ro-ui-kit.css','ops/ro-stack/dashboard/assets/retained.bin',...(profile.fixtureRetainedPaths||[])];
  const baseRows=paths.map(p=>({path:p,sha256:hash(at(f.root,p)),source_class:p.endsWith('.bin')?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE'}));
  const b={state:read(at(f.root,STATE)),state_sha256:hash(at(f.root,STATE)),product:{transaction_id:f.pins.productId,fence:12,web_sha:'c8232daf',final_receipt:{path:state.last_deploy_receipt,sha256:f.pins.productReceipt}},
    current_fence:13,failed_closure:{transaction_id:f.pins.transaction,receipt:read(at(f.tx,'journal.json')).failed_closure,terminal_receipt:read(at(f.tx,'journal.json')).terminal_receipt},
    baseline:baseRows,native:f.b.native,config:f.b.config,sql:f.b.sql,absent:[],release:f.b.release,history:[]};
  // This fixture substitutes external I/O only. Admission, canonical SQL shape,
  // failed closure, leases, receipts, CAS, dispatch and resume all run unchanged.
  b.release.native_sha='5b8c789e1192d24ccfa75b1fb390116493210735';b.release.asset_sha='591f755faef9cc235c2d4d5f009ca072dbcbf7e9';
  const files=[...baseRows,...profile.added.map(p=>({path:p,source_class:'GIT_SOURCE'}))].map(r=>{
    const bytes=profile.paths.includes(r.path)?Buffer.from('new '+r.path):fs.readFileSync(at(f.root,r.path));put(at(stage,r.path),bytes);
    return {...r,relative_path:r.path,sha256:sha(bytes),candidate_sha256:sha(bytes),size:bytes.length,
      production_preimage:r.sha256?'PRESENT':'ABSENT',production_preimage_sha256:r.sha256||null};
  });
  const m={schema_version:'web-complete-v1',promotion_mode:profile.mode,candidate_id:'G95_TEST',candidate_commit:profile.sha,web_git_sha:profile.sha,
    candidate_native_commit:b.release.native_sha,candidate_root:stage,source_root:stage,production_root:f.root,
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:profile.ref.slice(11),generated_at:'2026-09-30T00:00:00Z',
    asset_release:'existing',asset_package_sha256:'a'.repeat(64),asset_manifest_sha256:'b'.repeat(64),files,file_count:files.length,
    total_payload_bytes:files.reduce((n,r)=>n+r.size,0),removed_files:[],web_only_governance:{schema_version:profile.schema,
      owner_task_id:owner,transaction_id:transactionId,product_predecessor:b.product.transaction_id,product_fence:12,current_fence:13,
      native_sha:b.release.native_sha,asset_sha:b.release.asset_sha,native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  const manifestFile=at(stage,'manifest.json');m.manifest_digest=manifestDigest(m);f.write(stage,'manifest.json',m);
  b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,m[k]]));
  put(at(stage,'browser.log'),'observed isolated candidate controls');
  const testsFile=f.write(stage,'tests.json',{schema_version:'g95-source-browser-tests-v1',web_sha:profile.sha,owner_task_id:owner,pass:true,
    source_test_count:55,protected_login_select:'PASS',desktop:{pass:true,browser_observed:true,control_count:36},mobile:{pass:true,browser_observed:true,control_count:36},
    evidence:[{path:at(stage,'browser.log'),sha256:hash(at(stage,'browser.log'))}]});
  const counters={deploy:0},adapter={...f.adapter,closurePins:f.pins,baseline:async()=>structuredClone(b),sources:()=>({source:{sha:profile.sha},tooling:{sha:'a'.repeat(40)}}),
    closure:()=>({post_deploy_import_closure:true}),ownership:()=>true};
  const args={root:f.root,owner,transactionId,testMode:true,adapter,manifestFile,manifestSha256:hash(manifestFile),testsFile,testsSha256:hash(testsFile),execute:true};
  adapter.deploy=async (intent,rollback=false)=>{
    g95PayloadGate({...args,phase:rollback?'rollback':'web'});
    if(rollback){
      counters.rollback=(counters.rollback||0)+1;
      for(const r of files.filter(r=>profile.paths.includes(r.path))){
        assert.equal(hash(at(f.root,r.path)),r.sha256);
        if(r.production_preimage==='ABSENT')fs.unlinkSync(at(f.root,r.path));
        else put(at(f.root,r.path),fs.readFileSync(at(f.root,intent.run_root+'/backup/'+r.path)));
      }
      f.write(f.root,intent.run_root+'/rollback-receipt.json',{mode:'ROLLBACK',result:'PREIMAGE_RESTORED',final_state:'ORIGINAL_PREIMAGE',rollback_performed:true,
        manifest_sha256:hash(manifestFile),candidate_commit:profile.sha,health_after:true,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),files_changed:profile.paths});return;
    }
    counters.deploy++;
    for(const r of files.filter(r=>profile.paths.includes(r.path))){if(r.production_preimage!=='ABSENT')put(at(f.root,intent.run_root+'/backup/'+r.path),fs.readFileSync(at(f.root,r.path)));put(at(f.root,r.path),fs.readFileSync(at(stage,r.path)));}
    const l=read(at(f.root,KRM_LEASE));
    f.write(f.root,intent.receipt_path,{mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:true,
      owner_task_id:owner,transaction_id:args.transactionId,lease_id:l.lease_id,fencing_generation:l.fencing_generation,
      manifest_sha256:hash(manifestFile),candidate_commit:profile.sha,web_git_sha:profile.sha,native_git_sha:b.release.native_sha,
      health_after:true,rollback_performed:false,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),
      files_changed:profile.paths,files:files.filter(r=>profile.paths.includes(r.path)).map(r=>({path:r.path,candidate_sha256:r.sha256,
        production_preimage_sha256:r.production_preimage==='ABSENT'?'ABSENT':r.production_preimage_sha256}))});
  };
  const admit=async()=>{const output=at(stage,'admission.json');await executeG95({...args,action:'admit',output});args.admissionFile=output;args.admissionSha256=hash(output);};
  const apply=()=>executeG95({...args,action:'apply'}),resume=()=>executeG95({...args,action:'resume'});
  const accept=()=>{args.acceptanceFile=f.write(stage,'acceptance.json',{schema_version:'g95-live-acceptance-v1',transaction_id:args.transactionId,owner_task_id:owner,
    web_sha:profile.sha,manifest_sha256:hash(manifestFile),pass:true,console_errors:0,protected_login_select:'PASS',
    desktop:{pass:true,browser_observed:true,control_count:36},mobile:{pass:true,browser_observed:true,control_count:36},
    evidence:[{path:at(stage,'browser.log'),sha256:hash(at(stage,'browser.log'))}]});args.acceptanceSha256=hash(args.acceptanceFile);};
  return {...f,b,m,args,adapter,counters,stage,admit,apply,resume,accept,finish:()=>executeG95({...args,action:'finalize'}),newTx:at(f.root,'.local/ro-stack/krm-transactions/'+transactionId)};
}
