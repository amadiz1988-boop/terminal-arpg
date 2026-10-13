// NON-PRODUCTION rehearsal fixtures. Every builder writes only under the
// rehearsal's own temp tree; Git runs with GIT_* stripped from the environment.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {sealReleaseData,validateReleaseData,assertReleaseScope,bytesHash,dataHash,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from './krm-release-data.mjs';
import {validateCutover,bundleMutationScope,TOOLING_REF,REPOSITORY,AUTHORITY_PATH} from './krm-v2-authority.mjs';
import {KRM} from './krm-release-identity.mjs';
import {hash,read,at,reference,STATE,BUNDLE_V2} from './krm-executor-contract.mjs';
import {cleanGitEnv} from './krm-isolated-authority.mjs';
import {classifyConsoleMessage,ignoredConsoleValid} from './krm-player-browser-evidence.mjs';

export const H=c=>c.repeat(64);
export const check=(ok,code,details)=>{if(!ok){const e=Error(code);if(details)e.details=details;throw e;}};
export const put=(root,rel,body)=>{const f=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(f,typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body,null,2)+'\n');return f;};
export function git(root,...args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',env:cleanGitEnv(),windowsHide:true,timeout:30000});
  check(r.status===0,'REHEARSAL_GIT_FAILED:'+args[0],{stderr:(r.stderr||'').slice(0,300)});return r.stdout.trim();
}
export function repo(dir){
  fs.mkdirSync(dir,{recursive:true});git(dir,'init','-q');git(dir,'checkout','-q','-b','main');
  for(const [k,v] of [['core.autocrlf','false'],['user.email','rehearsal@example.invalid'],['user.name','rehearsal'],['commit.gpgsign','false']])git(dir,'config',k,v);
  const commit=(files,m)=>{for(const [p,b] of Object.entries(files))put(dir,p,b);git(dir,'add','-A');git(dir,'commit','-q','-m',m);return git(dir,'rev-parse','HEAD');};
  return {dir,commit,git:(...a)=>git(dir,...a)};
}
// HP60 shape: the release pins an executor SHA; main then moves by a tooling-only merge.
export function toolingRepo(dir){
  const r=repo(dir);
  const pinned=r.commit({'ops/ro-stack/krm-release-executor.mjs':'executor v1\n','ops/ro-stack/dashboard/app.js':'web\n'},'release pin');
  r.git('checkout','-q','-b','tooling-fix');
  r.commit({'ops/ro-stack/krm-release-executor.mjs':'executor v2\n','ops/ro-stack/krm-deployment-monitor.mjs':'monitor\n','docs/notes.md':'tooling only\n'},'tooling fix');
  r.git('checkout','-q','main');r.git('merge','-q','--no-ff','-m','merge tooling-only fix','tooling-fix');
  return {...r,pinned,main:r.git('rev-parse','HEAD')};
}
export const admitted=d=>({schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
  executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:d.cutover.executor_exact_sha,executor_fingerprint:d.executor.sha256,
  release_admissions:{[d.release_id]:{status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version}}});
// The authority commit lives on its own ref, as the canonical authority branch does.
export function commitAuthority(r,d){
  r.git('checkout','-q','-b','authority-v2',d.cutover.executor_exact_sha);
  const sha=r.commit({[AUTHORITY_PATH]:admitted(d)},'admit '+d.release_id);r.git('checkout','-q','main');return sha;
}
// Release data sealed against the copy-mode bundle, in the same form a producer emits.
export function releaseForBundle(f,pinned,transactionId){
  const b=read(f.opts.bundleFile),dir=path.dirname(f.opts.bundleFile),manifest=read(at(dir,b.manifest.path));
  const state=read(at(f.root,STATE)),rows=[...b.native,...b.files],size=r=>fs.statSync(at(dir,r.source)).size;
  const fence=state.fencing_generation,c=KRM;
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:transactionId,owner_task_id:b.owner_task_id,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:H('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:b.release.web_sha},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/main',sha:b.release.native_sha},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:b.release.asset_sha}},
    predecessor:{product:{deploy_id:'previous',fence:fence-1,receipt_sha256:H('3'),inventory_sha256:H('4'),native_sha:f.oldJournal.release?.native_sha??b.release.native_sha,asset_sha:b.release.asset_sha},
      transaction:{transaction_id:f.oldOpts.transactionId,fence,revision:f.oldJournal.revision,status:'APPLIED',receipt_sha256:b.predecessor.journal.sha256}},
    inventory:rows.map(r=>({path:r.path,sha256:r.sha256,size:size(r),source_class:r.source_class??'NATIVE_BINARY'})),
    changes:rows.filter(r=>r.preimage_sha256?.toUpperCase()!==r.sha256.toUpperCase()).map(r=>({path:r.path,
      operation:r.preimage_sha256?'REPLACE':'ADD',before_sha256:r.preimage_sha256??null,after_sha256:r.sha256})),
    private_assets:{manifest_sha256:manifest.asset_manifest_sha256,package_sha256:manifest.asset_package_sha256,
      required_paths:b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
    database:{policy:'RETAIN',schema_before:H('9'),schema_after:H('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:transactionId,executor_exact_sha:pinned,
      sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[]),web_overlay_chain:[],mutation_scope:bundleMutationScope(b),
      bundle_sha256:f.opts.bundleSha256,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:dataHash(b.rollback),automatic_destructive_sql:false}}});
}
// Copy-mode seal (CURRENT_BASELINE_V1) over the applied fixture predecessor, as constructKrmBundle does.
export async function sealCopyMode(s,limits){
  const {rolloverFixture}=await import('./tests/krm-executor-fixture.mjs');
  const {krmCopyPlanSink,sealPredecessorObjects,writeCopySeal}=await import('./krm-release-bundle.mjs');
  const {inspectAppliedRolloverHistory}=await import('./krm-rollover-admission.mjs');
  const f=s.f=await rolloverFixture({predecessorFence:40}),b=f.successorBundle,dir=f.successorRoot,proof=read(at(dir,'preflight.json'));
  const closure='CURRENT_BASELINE_V1';
  KRM.rollover={...KRM.rollover,evidence_closure:closure,archive_limits:limits,predecessor:{...KRM.rollover.predecessor,journal_revision:f.oldJournal.revision}};
  const j=f.oldJournal,history=[reference(f.root,at(f.oldTx,'journal.json')),reference(f.root,at(f.oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,read(at(f.oldTx,'bundle/bundle.json')),j,j.lease,f.oldOpts.bundleSha256,
      f.oldOpts.transactionId,{testMode:true,objectFormat:true,evidenceClosure:closure,contract:KRM}),j.rollback];
  const predecessor={...proof.predecessor,history,evidence_closure:closure},seal=krmCopyPlanSink(null,false,true,closure,limits);
  seal.value('preflight.json',{...proof,predecessor});
  for(const name of ['manifest.json','baseline.json'])seal.source(name,at(dir,name),hash(at(dir,name)));
  for(const r of [...b.native,...b.sql,...b.files,...b.config])seal.source(r.source,at(dir,r.source),r.sha256);
  const output=path.join(f.base,'sealed-copy'),sealed=sealPredecessorObjects({productionRoot:f.root,output,predecessor,testMode:true,archive:seal});
  const bundle={...b,schema_version:BUNDLE_V2,preflight:seal.reference('preflight.json'),manifest:seal.reference('manifest.json'),baseline:seal.reference('baseline.json'),...sealed};
  const plan=writeCopySeal(seal,bundle,limits,output);
  Object.assign(f.opts,{bundleFile:at(output,'bundle.json'),bundleSha256:hash(at(output,'bundle.json'))});
  return plan;
}
// Console gate input: CDP messages classified by the live runner's own rule.
export const CONSOLE_ORIGIN='https://rehearsal.example.invalid';
export function consoleMessages(realError){
  const exception=url=>({method:'Runtime.exceptionThrown',params:{exceptionDetails:{text:'Uncaught Error',url,
    exception:{description:'Error: fixture'},stackTrace:{callFrames:[{url}]}}}});
  return [exception('https://static.cloudflareinsights.com/beacon.min.js'),...(realError?[exception(CONSOLE_ORIGIN+'/app.js')]:[])];
}
export function classifyConsole(messages,viewport){
  const v={console_errors:0,ignored_console_errors:[],errors:[]};
  for(const m of messages){const c=classifyConsoleMessage(m,CONSOLE_ORIGIN,viewport);
    if(c?.ignored)v.ignored_console_errors.push(c.ignored);else if(c){v.console_errors++;v.errors.push(c.error);}}
  check(ignoredConsoleValid(v.ignored_console_errors),'REHEARSAL_IGNORED_CONSOLE_INVALID');
  return v;
}
const PNG=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('rehearsal-png')]);
// Raw TEST_PLAYER observations, shaped as krm-test-player-browser writes them.
export function rawObservations(dir,t,consoleByViewport){
  fs.mkdirSync(dir,{recursive:true});
  const account={role:'TEST_PLAYER',id:'rehearsal-player',gm:false},binding={transaction_id:t.transaction_id,lease_id:t.lease_id,release:t.release,account};
  const checks=[{id:'a-gacha',observed:true,pass:true}],views={};
  for(const [name,size] of Object.entries({desktop:{width:1440,height:1000},mobile:{width:390,height:844}})){
    put(dir,name+'.png',PNG);const c=consoleByViewport[name];
    views[name]={...size,screenshot:name+'.png',checks,console_errors:c.console_errors,ignored_console_errors:c.ignored_console_errors,
      horizontal_overflow:false,scroll_width:size.width,client_width:size.width};
  }
  const file=(name,value)=>{const f=put(dir,name,value),bytes=fs.readFileSync(f);return {file:f,bytes,value:JSON.parse(bytes)};};
  return {health:file('health.json',{result:'HEALTH_PASS'}),
    functional:file('functional.json',{schema_version:'krm-functional-observation-v1',...binding,checks,
      performance:{api_p50_ms:20,api_p95_ms:80,long_task_count:0,fps_min:55,memory_mb:120}}),
    browser:file('browser.json',{schema_version:'krm-browser-observation-v1',...binding,...views}),requiredChecks:['a-gacha']};
}
// WEB_ONLY derivation and admission scope over a finalized fixture predecessor.
export async function webOnly(base){
  const {readFinalizedPredecessor,deriveWebRelease,gitSourceTree}=await import('./krm-web-only-inputs.mjs');
  const files={'ops/ro-stack/dashboard/app.js':'old app\n','ops/ro-stack/dashboard.mjs':'same\n'},sha=b=>bytesHash(Buffer.from(b));
  const prod=path.join(base,'web-production'),pred='REHEARSAL_WEB_PREDECESSOR',tx='.local/ro-stack/krm-transactions/'+pred,native='1'.repeat(40),asset='2'.repeat(40);
  for(const [p,b] of Object.entries(files))put(prod,p,b);
  const map='.local/ro-stack/rathena/map-server.exe';
  const rd=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:pred,owner_task_id:'REHEARSAL',kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:H('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:REPOSITORY,ref:'refs/heads/fixture-web',sha:'3'.repeat(40)},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/fixture-native',sha:native},
      assets:{repository:'https://github.com/amadiz1988-boop/ghost-island-assets.git',ref:'refs/heads/fixture-assets',sha:asset}},
    predecessor:{product:{deploy_id:'OLDER',fence:38,receipt_sha256:H('E'),inventory_sha256:H('F'),native_sha:native,asset_sha:asset},
      transaction:{transaction_id:'OLDER',fence:40,revision:13,status:'FINALIZED',receipt_sha256:H('E')}},
    inventory:[...Object.entries(files).map(([p,b])=>({path:p,sha256:sha(b),size:Buffer.byteLength(b),source_class:'GIT_SOURCE'})),
      {path:map,sha256:H('C'),size:3,source_class:'NATIVE_BINARY'}],
    changes:[{path:map,operation:'REPLACE',before_sha256:H('B'),after_sha256:H('C')}],
    private_assets:{manifest_sha256:H('a'),package_sha256:H('b'),required_paths:[]},
    database:{policy:'RETAIN',schema_before:H('9'),schema_after:H('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:pred,executor_exact_sha:'4'.repeat(40),
      sql_identity:H('a'),config_identity:H('b'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:H('c'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:H('d'),automatic_destructive_sql:false}}});
  const release={web_sha:rd.sources.web.sha,native_sha:native,asset_sha:asset};
  const manifest=put(prod,tx+'/bundle/manifest.json',{asset_release:'fixture-tag',asset_manifest_sha256:H('a'),asset_package_sha256:H('b')});
  const b=put(prod,tx+'/bundle/bundle.json',{release,files:Object.entries(files).map(([p,x])=>({path:p,sha256:sha(x),source_class:'GIT_SOURCE',preimage_sha256:sha(x)})),
    sql:[{path:'sql/a.sql',sha256:H('1')}],config:[{path:'ops/ro-stack/stack.config.psd1',sha256:H('2')}],native:[],manifest:{path:'manifest.json',sha256:hash(manifest)}});
  put(prod,tx+'/release-data.json',rd);
  const fr=put(prod,tx+'/final-receipt.json',{schema_version:'krm-deployment-receipt-v1',deploy_id:pred,transaction_id:pred,result:'PROMOTED',
    release,bundle:{path:tx+'/bundle/bundle.json',sha256:hash(b)},fencing_generation:41,release_manifest_digest:rd.digest});
  const finalRef={path:tx+'/final-receipt.json',sha256:hash(fr)};
  put(prod,tx+'/journal.json',{transaction_id:pred,status:'FINALIZED',revision:13,bundle_sha256:hash(b),lease:{fencing_generation:41,status:'ACTIVE'},final_receipt:finalRef});
  put(prod,tx+'/closed.json',{receipt:finalRef,transaction_id:pred});put(prod,tx+'/lease-released.json',{terminal_receipt:finalRef,transaction_id:pred});
  put(prod,STATE,{current_deploy_id:pred,fencing_generation:41,deployment_lease:'RELEASED',pending_krm_transaction:null,last_failed_transaction_closure:{fencing_generation:36},
    latest_deployment_transaction_state:{transaction_id:pred,status:'FINALIZED',fence:41,revision:13,receipt_sha256:finalRef.sha256}});
  const src=repo(path.join(base,'web-source')),head=src.commit({'ops/ro-stack/dashboard/app.js':'new app\n','ops/ro-stack/dashboard.mjs':'same\n'},'web');
  const p=readFinalizedPredecessor(prod,pred),d=deriveWebRelease({predecessor:p,source:gitSourceTree(src.dir,head),webRef:'refs/heads/rehearsal-web',
    owner:'REHEARSAL',transaction:'REHEARSAL_WEB',productVersion:'REHEARSAL_WEB',executor:{sha:'5'.repeat(40),fingerprint:H('A')}});
  validateReleaseData(d);check(validateCutover(d).kind==='WEB_ONLY','REHEARSAL_WEB_ONLY_KIND');
  assertReleaseScope({release_data:d,candidate_commit:head,web_git_sha:head,canonical_branch:'rehearsal-web',files:d.inventory.map(r=>({...r})),
    removed_files:d.changes.filter(x=>x.operation==='DELETE'),web_only_governance:{owner_task_id:'REHEARSAL',transaction_id:'REHEARSAL_WEB',product_predecessor:pred,
      product_fence:41,current_fence:41,native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:native,asset_sha:asset}},
  {owner:'REHEARSAL',product:{transaction_id:pred,fence:41},current_fence:41,native_sha:native,asset_sha:asset,baseline:p.files});
  return {changes:d.changes.length};
}
