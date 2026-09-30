import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {webFixture} from './krm-web-only-fixture.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {executeG95,precheckG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,writeNew,reference} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {EXECUTOR_SCHEMA,RELEASE_SCHEMA,V2_MODE,sealReleaseData,validateReleaseData,preflightRelease,
  dataHash,fixedExecutorIdentity,stateModel,compositePredecessor,recoveryDecision,staleRecovery,durabilityEvidence,PHASES,safePath} from '../krm-release-data.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const fp=()=>fixedExecutorIdentity(root).sha256;
const put=(f,b)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);};
const tree=r=>fs.readdirSync(r,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(path.join(r,e.name)):[[path.join(r,e.name),hash(path.join(r,e.name))]]);
const body=d=>{const {digest,...rest}=d;return rest;};
export async function fixture(t,baseFactory=webFixture){
  const profile={...G95,sha:'a'.repeat(40),ref:'refs/heads/v2-release-one',mode:V2_MODE,schema:RELEASE_SCHEMA,release_id:'V2_ONE'};
  const f=await baseFactory(t,profile);
  const configure=(releaseId,sha)=>{
    profile.sha=sha;profile.release_id=releaseId;profile.ref='refs/heads/'+releaseId;
    f.args.transactionId=releaseId;f.m.candidate_id=releaseId;f.m.candidate_commit=sha;f.m.web_git_sha=sha;f.m.canonical_branch=releaseId;
    const product={deploy_id:f.b.product.transaction_id,fence:f.b.product.fence,receipt_sha256:f.b.product.final_receipt.sha256,
      inventory_sha256:dataHash(f.b.baseline.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
      native_sha:f.b.release.native_sha,asset_sha:f.b.release.asset_sha};
    f.b.transaction??={transaction_id:f.pins.transaction,fence:f.b.current_fence,revision:7,status:'FAILED_CLOSED',receipt_sha256:f.b.failed_closure.receipt.sha256};
    const sources=Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/amadiz1988-boop/'+(k==='web'?'terminal-arpg':k==='native'?'ghost-island-rathena':'private-assets')+'.git',
      ref:k==='web'?profile.ref:'refs/heads/accepted',sha:k==='web'?sha:f.b.release[k==='native'?'native_sha':'asset_sha']}]));
    f.m.release_data=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:releaseId,owner_task_id:f.args.owner,kind:'WEB_ONLY',
      executor:{schema_version:EXECUTOR_SCHEMA,sha256:fp(),adapter:'canonical-dashboard'},sources,predecessor:{product,transaction:f.b.transaction},
      inventory:f.m.files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),
      changes:f.m.files.filter(r=>profile.paths.includes(r.path)).map(r=>({path:r.path,operation:r.production_preimage==='ABSENT'?'ADD':'REPLACE',
        before_sha256:r.production_preimage_sha256,after_sha256:r.sha256})),
      private_assets:{manifest_sha256:f.m.asset_manifest_sha256,package_sha256:f.m.asset_package_sha256,
        required_paths:f.m.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
      database:{policy:'RETAIN',schema_before:'c'.repeat(64),schema_after:'c'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
      acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
    f.m.web_only_governance={...f.m.web_only_governance,transaction_id:releaseId,product_predecessor:product.deploy_id,
      product_fence:product.fence,current_fence:f.b.current_fence};
    const tests=read(f.args.testsFile);tests.schema_version='v2-source-browser-tests-v1';tests.web_sha=sha;
    f.write(f.stage,'tests.json',tests);f.args.testsSha256=hash(f.args.testsFile);
    f.m.total_payload_bytes=f.m.files.reduce((n,r)=>n+r.size,0);f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
    f.args.releaseAuthority={sources,release_id:releaseId,owner_task_id:f.args.owner,manifest_digest:f.m.release_data.digest,
      executor_sha256:fp(),task_status:'ACTIVE',clean:true,tracked:true,published:true};
    f.args.executorSha256=fp();
  };
  configure('V2_ONE',profile.sha);
  f.admit=async()=>{const output=at(f.stage,f.args.transactionId+'-admission.json');await executeG95({...f.args,action:'admit',output});
    f.args.admissionFile=output;f.args.admissionSha256=hash(output);};
  const oldAccept=f.accept;f.accept=()=>{oldAccept();const a=read(f.args.acceptanceFile);a.schema_version='v2-live-acceptance-v1';
    a.web_sha=profile.sha;a.manifest_sha256=f.args.manifestSha256;f.write(f.stage,'acceptance.json',a);f.args.acceptanceSha256=hash(f.args.acceptanceFile);};
  const nativeIdentity=()=>Object.fromEntries(['login','char','map'].map(k=>[k,{...f.runtime.processes[k],sha256:hash(at(f.root,'.local/ro-stack/rathena/'+k+'-server.exe'))}]));
  const snapshot=()=>({state:f.b.state,product:f.m.release_data.predecessor.product,transaction:f.b.transaction,lease:null,pending:null,
    private_manifest_sha256:f.m.asset_manifest_sha256,private_package_sha256:f.m.asset_package_sha256,database_schema:'c'.repeat(64),
    native_identity:nativeIdentity(),expected_native_identity:nativeIdentity()});
  f.preflight=()=>preflightRelease({release:f.m.release_data,authority:f.args.releaseAuthority,snapshot:snapshot(),candidateRoot:f.stage,executorSha256:fp()});
  return {...f,profile,configure,snapshot};
}
