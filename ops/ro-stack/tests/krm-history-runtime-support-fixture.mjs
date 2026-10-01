// Synthetic metadata only. Exact G93 before/after hashes are immutable inputs;
// no private media, Production bytes, leases or deployment actions are copied.
import assert from 'node:assert/strict';
import {bytesHash,dataHash,sealReleaseData,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {KRM} from '../krm-release-identity.mjs';

export const SUPPORT='ops/ro-stack/dashboard-db.mjs';
export const BEFORE='A289CF3E12B2F7350289AFEE1385C5309BF3B7E42181220C39D78F6377E48989';
export const AFTER='8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7';
export const G93='G93_V2_FORMATTER_20261001T030840Z_371d7b58';
export function historyFixture({supportPath=SUPPORT}={}) {
  const base='ISOLATED_FINALIZED_PREDECESSOR',baseFence=15,owner='G8L-96_HISTORY_FIXTURE';
  const baseRelease={web_sha:'b'.repeat(40),native_sha:'5'.repeat(40),asset_sha:'a'.repeat(40)};
  const baseFiles=[{path:supportPath,sha256:BEFORE,size:101,source_class:'GIT_SOURCE'},
    {path:'ops/ro-stack/dashboard/app.js',sha256:'C'.repeat(64),size:103,source_class:'GIT_SOURCE'},
    {path:'public/ro/history-private.png',sha256:'D'.repeat(64),size:107,source_class:'PRIVATE_ASSET_RELEASE'}];
  const docs=new Map(),baseDir='.local/ro-stack/krm-transactions/'+base+'/',dir='.local/ro-stack/krm-transactions/'+G93+'/';
  const dashboardPath='.local/ro-stack/dashboard/deploy-receipts/manifest-'+'9'.repeat(32)+'/deploy-receipt.json';
  const put=(path,value)=>{const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');docs.set(path,bytes);return {path,sha256:bytesHash(bytes)};};
  const load=ref=>{const bytes=docs.get(ref.path);assert.ok(bytes,'missing fixture reference '+ref.path);
    assert.equal(bytesHash(bytes),ref.sha256.toUpperCase(),'history reference hash changed: '+ref.path);return JSON.parse(bytes);};
  const oldBundle={release:baseRelease,files:baseFiles,native:[],config:[]};
  const bundleRef=put(baseDir+'bundle/bundle.json',oldBundle);
  const lease={transaction_id:base,lease_id:'ISOLATED_BASE_LEASE',owner_task_id:KRM.owner,status:'ACTIVE',
    bundle_sha256:bundleRef.sha256,fencing_generation:baseFence};
  const terminalIdentity={transaction_id:base,lease_id:lease.lease_id,bundle_sha256:bundleRef.sha256,fencing_generation:baseFence};
  const baseFinal=put(baseDir+'final-receipt.json',{...terminalIdentity,result:'PROMOTED'});
  const baseClosed=put(baseDir+'closed.json',{...terminalIdentity,status:'CLOSED',receipt:baseFinal});
  const baseReleased=put(baseDir+'lease-released.json',{...terminalIdentity,terminal_receipt:baseFinal});
  const baseJournal=put(baseDir+'journal.json',{transaction_id:base,status:'FINALIZED',owner_task_id:KRM.owner,
    bundle_sha256:bundleRef.sha256,lease,final_receipt:baseFinal,revision:4});
  const predecessor={transaction_id:base,bundle_sha256:bundleRef.sha256,terminal:{final_receipt:baseFinal,closed:baseClosed,lease_released:baseReleased},
    lease:null,pending:null,journal:baseJournal};
  const files=baseFiles.map(r=>({...r,sha256:r.path===supportPath?AFTER:r.sha256,
    production_preimage:'PRESENT',production_preimage_sha256:r.sha256}));
  const source=(name,sha)=>({repository:'https://github.com/example/'+name+'.git',ref:'refs/heads/accepted',sha});
  const data={schema_version:RELEASE_SCHEMA,release_id:G93,owner_task_id:owner,kind:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:'E'.repeat(64),adapter:'canonical-dashboard'},
    sources:{web:source('web','f'.repeat(40)),native:source('native',baseRelease.native_sha),assets:source('assets',baseRelease.asset_sha)},
    predecessor:{product:{deploy_id:base,fence:baseFence,receipt_sha256:baseFinal.sha256,
      inventory_sha256:dataHash(baseFiles.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
      native_sha:baseRelease.native_sha,asset_sha:baseRelease.asset_sha},
      transaction:{transaction_id:base,fence:baseFence,revision:4,status:'FINALIZED',receipt_sha256:baseFinal.sha256}},
    inventory:files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),
    changes:[{path:supportPath,operation:'REPLACE',before_sha256:BEFORE,after_sha256:AFTER}],
    private_assets:{manifest_sha256:'1'.repeat(64),package_sha256:'2'.repeat(64),required_paths:['public/ro/history-private.png']},
    database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:G93,executor_exact_sha:'e'.repeat(40),
      sql_identity:dataHash([]),config_identity:dataHash([]),web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:null,
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
        preimages_sha256:dataHash([{path:supportPath,before_sha256:BEFORE}])}}};
  const manifest={schema_version:'web-complete-v1',candidate_id:G93,candidate_commit:data.sources.web.sha,
    web_git_sha:data.sources.web.sha,canonical_branch:'accepted',files,removed_files:[],
    web_only_governance:{owner_task_id:owner,transaction_id:G93,product_predecessor:base,product_fence:baseFence,current_fence:baseFence,
      native_sha:baseRelease.native_sha,asset_sha:baseRelease.asset_sha,native_changed:false,native_restart:false,
      assets_changed:false,sql_changed:false,config_changed:false},release_data:null};
  const dashboard={mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:false,
    candidate_commit:data.sources.web.sha,web_git_sha:data.sources.web.sha,native_git_sha:baseRelease.native_sha,
    owner_task_id:owner,rollback_performed:false,native_pids_before:[11,12,13],native_pids_after:[11,12,13],
    files_changed:[supportPath],files:[{path:supportPath,production_preimage_sha256:BEFORE,candidate_sha256:AFTER}]};
  const final={schema_version:'web-only-v2-final-v1',deploy_id:G93,transaction_id:G93,result:'PROMOTED',predecessor:base,
    lease_id:'ISOLATED_G93_LEASE',owner_task_id:owner,web_git_sha:data.sources.web.sha,native_git_sha:baseRelease.native_sha,
    asset_git_sha:baseRelease.asset_sha,web_changed:true,native_changed:false,native_restart:false,assets_changed:false,
    sql_changed:false,config_changed:false,fencing_generation:baseFence+1,product_fence:baseFence,previous_control_fence:baseFence,
    consumed_failed_evidence:[],consumed_failed_fence:null,health:'PASS',openkore_runtime_count:0,
    live_acceptance_results:{pass:true},dashboard_deploy_receipt:dashboardPath,product_version:G93,files:[],removed_files:[]};
  const spec={transaction_id:base,final_receipt_sha256:baseFinal.sha256,web_overlays:[]};
  let overlay,state;
  function seal({sealData=true,bindIdentity=true}={}) {
    manifest.release_data=sealData?sealReleaseData(data):structuredClone(data);
    manifest.manifest_digest=manifestDigest(manifest);
    const manifestRef=put(dir+'manifest.json',manifest),dashboardRef=put(dashboardPath,dashboard),d=manifest.release_data;
    Object.assign(final,{complete_manifest:manifestRef,dashboard_deploy_receipt_sha256:dashboardRef.sha256});
    if(bindIdentity)Object.assign(final,{executor_schema:d.executor.schema_version,executor_sha:d.cutover.executor_exact_sha,
      release_manifest_schema:d.schema_version,release_manifest_digest:d.digest,
      receipt_identity:{EXECUTOR_SCHEMA:d.executor.schema_version,EXECUTOR_SHA:d.cutover.executor_exact_sha,
        MANIFEST_SCHEMA:d.schema_version,MANIFEST_DIGEST:d.digest}});
    // Tests may explicitly set receipt files to challenge the exact profile gate.
    if(!final.files.length)final.files=manifest.files.filter(r=>r.path===supportPath);
    const finalRef=put(dir+'final-receipt.json',final);
    const closed=put(dir+'closed.json',{transaction_id:G93,status:'CLOSED'});
    const released=put(dir+'lease-released.json',{transaction_id:G93,lease_id:final.lease_id,final_receipt_sha256:finalRef.sha256});
    overlay={transaction_id:G93,final_receipt:finalRef,closed,lease_released:released,dashboard_receipt:dashboardRef,
      complete_manifest:manifestRef,consumed_failed_evidence:[]};
    spec.web_overlays=[{transaction_id:G93,final_receipt_sha256:finalRef.sha256}];
    state={production_drift:'CLOSED',deployment_lease:'RELEASED',pending_krm_transaction:null,deployment_disposition:'PROMOTED',
      current_deploy_id:G93,current_web_git_sha:final.web_git_sha,current_native_git_sha:baseRelease.native_sha,
      current_asset_git_sha:baseRelease.asset_sha,fencing_generation:final.fencing_generation,
      last_deploy_receipt:finalRef.path,last_deploy_receipt_sha256:finalRef.sha256};
    return overlay;
  }
  seal();
  const run=()=>verifyWebOverlayChain({spec,overlays:[overlay],load,base,baseRelease,baseFence,baseFiles});
  return {base,baseFence,baseRelease,baseFiles,predecessor,docs,put,load,data,manifest,dashboard,final,spec,seal,run,
    get overlay(){return overlay;},get state(){return state;}};
}
