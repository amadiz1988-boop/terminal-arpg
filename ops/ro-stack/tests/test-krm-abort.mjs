import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {HANG_CEILING_MS} from '../../../scripts/lib/hang-ceiling.mjs';
import {KRM,krmDigest,krmAdditiveSqlRetention} from '../krm-release-identity.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {inspectAbortState,precheckKrmAbort,abortNativeGate,verifyAbortSqlState,awaitAbortNativeReady,precheckKrmAbortReconcile} from '../krm-abort.mjs';
import {createKrmAuthorityAdapterForTest,krmSqlSchemas} from '../krm-authority-adapter.mjs';
import {inspectAbortedLineage,verifyAbortedLineage} from '../krm-abort-lineage.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {rolloverBegin} from '../krm-rollover.mjs';
import {rolloverRollback} from '../krm-rollover-admission.mjs';
import {verifyBundle} from '../krm-release-bundle.mjs';
import {at,read,hash,writeNew,atomic,reference,verifyReference,STATE,identities,phaseRows,verifyAdoption} from '../krm-executor-contract.mjs';

const currentRef='refs/heads/codex/canonical-deployment-tooling-v2',currentWorkline='PC9_FIRST_BATCH_NATIVE_WEB_INTEGRATION_20261011';
function publishedGuard(git) {
  const source=fs.readFileSync('ops/ro-stack/krm-abort.mjs','utf8'),body=source.slice(source.indexOf('function verifyPublishedProof('),source.indexOf('// POST_FAILURE_RECONCILE'));
  return new Function('read','hash','git','check','sameHash','at','KRM','toolingRoot','TOOLING_REF',body+';return verifyPublishedProof;')(
    read,hash,git,(v,c)=>{if(!v)throw Error(c);},(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase(),at,KRM,process.cwd(),currentRef);
}
test('Current V2 published abort guard preserves proof authority and legacy routes',async t=>{
  const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'krm-current-abort-guard-'));
  t.after(()=>{assert.equal(path.dirname(temp),parent);assert.match(path.basename(temp),/^krm-current-abort-guard-/);fs.rmSync(temp,{recursive:true});assert.equal(fs.existsSync(temp),false);});
  const source='ops/ro-stack/krm-abort.mjs',head='a'.repeat(40),args={proofFile:path.join(temp,'proof.json')};
  const fixture=()=>{
    const proof={result:'PASS',workline:currentWorkline,production_touched:false,files:[{path:source,sha256:hash(source)}]},
      c={currentV2:true,contract:{workline:currentWorkline,tooling_ref:currentRef,web:{repository:KRM.web.repository}}},
      identity={executor_schema:'krm-fixed-executor-v2',release_manifest_schema:'krm-release-data-v2',executor_sha:head};
    const f={proof,c,identity,dirty:false,origin:KRM.web.repository,remote:head,symbolic:KRM.tooling_ref,calls:[]};
    f.guard=publishedGuard((_root,...a)=>{f.calls.push(a);if(a[0]==='rev-parse')return head;if(a[0]==='status')return f.dirty?' M source':'';
      if(a[0]==='remote')return f.origin;if(a[0]==='symbolic-ref')return f.symbolic;if(a[0]==='ls-remote')return f.remote+'\t'+a.at(-1);return '';});
    f.run=()=>{fs.writeFileSync(args.proofFile,JSON.stringify(proof));args.proofSha256=hash(args.proofFile);if(f.badHash)args.proofSha256='0'.repeat(64);return f.guard(args,currentWorkline,c,f.identity);};return f;
  };
  await t.test('accepts canonical exact authority without a local branch label',()=>{const f=fixture();f.run();assert.ok(!f.calls.some(a=>a[0]==='symbolic-ref'));});
  const negatives={workline:f=>f.proof.workline='foreign',hash:f=>f.badHash=true,result:f=>f.proof.result='FAIL',
    'production flag':f=>f.proof.production_touched=true,'source hash':f=>f.proof.files[0].sha256='0'.repeat(64),
    'empty sources':f=>f.proof.files=[],authority:f=>f.identity=null,'authority SHA':f=>f.identity.executor_sha='b'.repeat(40),
    'authority schema':f=>f.identity.executor_schema='foreign','release schema':f=>f.identity.release_manifest_schema='foreign',
    'contract workline':f=>f.c.contract.workline='foreign',ref:f=>f.c.contract.tooling_ref=KRM.tooling_ref,
    dirty:f=>f.dirty=true,origin:f=>f.origin='foreign',remote:f=>f.remote='b'.repeat(40)};
  for(const[name,edit]of Object.entries(negatives))await t.test('rejects '+name,()=>{const f=fixture();edit(f);assert.throws(f.run,/KRM_ABORT_/);});
  await t.test('legacy route keeps its historical published ref',()=>{const f=fixture();f.c.currentV2=false;f.identity=null;f.run();assert.ok(f.calls.some(a=>a[0]==='symbolic-ref'));});
  await t.test('legacy route rejects a canonical local branch',()=>{const f=fixture();f.c.currentV2=false;f.symbolic=currentRef;assert.throws(f.run,/PUBLISHED_TOOLING/);});
  const sourceText=fs.readFileSync(source,'utf8');assert.match(sourceText,/const authority=assertV2TransactionAuthority\(args\)/);
  assert.equal((sourceText.match(/verifyPublishedProof\(args,c\.currentV2\?c\.contract\.workline:[^\n]+c,authority\)/g)||[]).length,2);
  console.log(JSON.stringify({CURRENT_V2_ABORT_GUARD_CASES:18,fixtureBytes:fs.statSync(args.proofFile).size,transport:'Git and returned authority are component facts; no live authority proof'}));
});

// Reuse the existing true V2 reverse fixture without registering or running its old tests.
async function currentReverseFixture(t) {
  const p=path.resolve('ops/ro-stack/tests/test-krm-seal-binding.mjs'),url=pathToFileURL(p),text=fs.readFileSync(p,'utf8'),scope={};
  for(const m of text.matchAll(/^import (.*?) from ['"]([^'"]+)['"];\r?$/gm)){
    const ns=m[2]==='node:test'?{default:()=>{}}:await import(m[2].startsWith('.')?new URL(m[2],url).href:m[2]);
    if(m[1].startsWith('{'))for(const r of m[1].slice(1,-1).split(',')){const[a,b]=r.trim().split(/\s+as\s+/);scope[b||a]=ns[a];}
    else scope[m[1]]=ns.default;
  }
  let code=text.replace(/^import .*? from ['"][^'"]+['"];\r?\n/gm,'').replaceAll('import.meta.url',JSON.stringify(url.href));
  const identity="owner='G108 current fixture';contract.owner=owner;";assert.ok(code.includes(identity));
  code=code.replace(identity,"owner='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1';contract.owner=owner;contract.workline='"+currentWorkline+"';contract.tooling_ref='"+currentRef+"';");
  code=code.replaceAll("release_id:'ISOLATED_CURRENT'","release_id:'PC9_NATIVE_B5FB_WEB081_PRIVATE14DF_20261011'");
  code=code.replace(/import\('([.][^']+)'\)/g,(_m,r)=>'import('+JSON.stringify(new URL(r,url).href)+')');
  const fixture=vm.runInNewContext(code+'\n;reverseFixture;',{...scope,process,Buffer,URL,structuredClone,setTimeout,clearTimeout,
    console:{...console,log:()=>{}}},{filename:p,importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  return fixture(t,{huntConfig:true});
}
test('Current V2 isolated rollback proof for the new workline',{skip:!process.env.KRM_CURRENT_V2_ABORT_PROOF},async()=>{
  const {inspectAbortState}=await import('../krm-abort.mjs'),{assertV2TransactionAuthority}=await import('../krm-v2-authority.mjs'),
    {fixedExecutorIdentity}=await import('../krm-release-data.mjs'),after=[];let f,proof;
  try{
    f=await currentReverseFixture({after:fn=>after.push(fn)});const c=inspectAbortState(f.abort),journal=path.relative(f.root,at(f.tx,'journal.json')).replaceAll('\\','/'),
      before=c.preserved_history.filter(r=>r.path!==journal).map(r=>[r.path,hash(at(f.root,r.path))]);
    assert.equal(c.contract.workline,currentWorkline);assert.equal(c.contract.owner,'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1');
    const identity=assertV2TransactionAuthority(f.abort),head=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim(),fp=fixedExecutorIdentity(process.cwd());
    const input=f.write(f.base,'guard-input.json',{workline:currentWorkline,result:'PASS',production_touched:false,files:fp.files,evidence_domain:'ISOLATED_GUARD_INPUT_ONLY'});
    publishedGuard((root,...a)=>a[0]==='ls-remote'?head+'\t'+currentRef:spawnSync('git',a,{cwd:root,encoding:'utf8'}).stdout.trim())({proofFile:input,proofSha256:hash(input)},currentWorkline,c,identity);
    const result=await executeKrm(f.abort);assert.equal(result.result,'ABORTED');assert.deepEqual(Array.from(f.lifecycle),['stop','start']);
    const restored=[...c.restoreNative,...c.restoreConfig,...c.restorePayload].map(r=>({path:r.path,expected:r.sha256,actual:fs.existsSync(at(f.root,r.path))?hash(at(f.root,r.path)):null}));
    for(const r of restored)assert.equal(r.actual,r.expected);for(const[p,h]of before)assert.equal(hash(at(f.root,p)),h);
    assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');assert.equal(read(at(f.tx,'abort/intent.json')).max_attempts,1);
    assert.equal(read(at(f.tx,'abort/payload/deploy-receipt.json')).result,'RESTORED');assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
    assert.equal(fs.existsSync(at(f.tx,'final-receipt.json')),false);assert.equal(f.runtime.openkore_runtime_count,0);
    proof={schema_version:'current-v2-abort-isolated-proof-v1',workline:currentWorkline,result:'PASS',production_touched:false,
      source_git_sha:head,executor_fingerprint:fp.sha256,files:fp.files,owner:c.contract.owner,transaction_id:c.transactionId,
      restored,lifecycle:f.lifecycle,abort_receipt:read(at(f.tx,'abort/receipt.json')),preserved_history_count:before.length,
      evidence_domain:'ACTUAL_V2_ENTRY_AND_FILE_RESTORE_WITH_ISOLATED_NATIVE_SQL_GIT_FACTS',live_authority_verified:false};
  }finally{for(const fn of after)await fn();if(f)assert.equal(fs.existsSync(f.base),false);}
  const output=path.resolve(process.env.KRM_CURRENT_V2_ABORT_PROOF),expected=path.resolve('C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/b5fb-081-native-abort-isolated-proof-20261011.json');
  assert.equal(output,expected);const bytes=JSON.stringify({...proof,fixture_cleanup:'PASS'},null,2)+'\n';assert.ok(Buffer.byteLength(bytes)<4*2**20);
  fs.writeFileSync(output,bytes,{flag:'wx'});console.log(JSON.stringify({CURRENT_V2_ABORT_PROOF:{path:output,size:Buffer.byteLength(bytes),sha256:hash(output),workline:currentWorkline}}));
});

// Same record shape inspectKrmAppliedSql returns from the canonical classifier:
// {state,evidence:{path,sha256,table,reasons,information_schema,measured_at}}.
const canonicalSql=(state='AFTER')=>KRM.sql.map((r,i)=>({state,evidence:{path:r.path,sha256:r.git_blob_sha256,
  table:krmSqlSchemas()[i].table,reasons:[],information_schema:[],measured_at:'2026-09-29T00:00:00.000Z'}}));

// Runs the real classifier over caller-supplied information_schema rows inside
// an OS temporary fixture. SQL bytes are read-only git blobs of the accepted Native.
async function realClassification(t,rows) {
  const fixtureRoot=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-authority-test-')));
  t.after(()=>{assert.equal(path.dirname(fixtureRoot),fs.realpathSync.native(os.tmpdir()));fs.rmSync(fixtureRoot,{recursive:true,force:true});});
  const root=path.join(fixtureRoot,'production-fixture'),txRoot=path.join(root,'.local/ro-stack/krm-transactions/tx-sql');
  const bundleRoot=path.join(txRoot,'bundle'),put=(p,b)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b);};
  fs.mkdirSync(bundleRoot,{recursive:true});
  const native=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json'].map((n,i)=>{
    const bytes=Buffer.from('native-'+i);put(path.join(bundleRoot,'native/'+i),bytes);
    return {path:'.local/ro-stack/rathena/'+n,source:'native/'+i,sha256:krmDigest(bytes),preimage_sha256:krmDigest('pre-'+i)};
  });
  const sql=KRM.sql.map((r,i)=>{
    const g=spawnSync('git',['show',KRM.native.accepted_source_sha+':'+r.path],{cwd:KRM.native.source_root,windowsHide:true,timeout:HANG_CEILING_MS});
    assert.equal(g.status,0);assert.equal(krmDigest(g.stdout),r.git_blob_sha256);put(path.join(bundleRoot,'sql/'+i),g.stdout);
    return {path:r.path,source:'sql/'+i,sha256:r.git_blob_sha256};
  });
  const ctx={root,txRoot,bundleRoot,bundle:{native,sql},transactionId:'tx-sql',assertOwned:()=>{},
    lease:{promotion_mode:KRM.mode,status:'ACTIVE',owner_task_id:KRM.owner,lease_id:'lease-sql',transaction_id:'tx-sql'}};
  const a=await createKrmAuthorityAdapterForTest(ctx,{fixtureRoot,runtime:async()=>{throw Error('NO_RUNTIME');},
    sql:{read:async()=>structuredClone(rows),apply:async()=>{throw Error('NO_SQL_APPLY');}}});
  const out=[];for(let i=0;i<KRM.sql.length;i++)out.push(await a.inspectSql(i));return out;
}

function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-abort-')));
  const prior=structuredClone(KRM.rollover);t.after(()=>{KRM.rollover=prior;});
  const txId='isolated-abort-child',oldId='isolated-product',prefix=id=>'.local/ro-stack/krm-transactions/'+id;
  const tx=at(root,prefix(txId)),oldTx=at(root,prefix(oldId)),base=at(tx,'bundle');
  const put=(r,p,bytes)=>{const f=at(r,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);return hash(f);};
  const json=(r,p,o)=>{const f=at(r,p);writeNew(f,o);return reference(r,f);};
  const row=(p,bytes,sourceClass)=>({path:p,source:'payload/'+p,sha256:put(root,p,bytes),preimage_sha256:krmDigest('base-'+p).toUpperCase(),...(sourceClass?{source_class:sourceClass}:{})});
  const native=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json'].map(p=>row('.local/ro-stack/rathena/'+p,'old-'+p));
  const files=[row('ops/ro-stack/dashboard/app.js','old-web','GIT_SOURCE'),row('public/ro/fixture.png',Buffer.from([1,255,0]),'PRIVATE_ASSET_RELEASE'),
    row('ops/ro-stack/ro-stack.ps1','launcher','GIT_SOURCE')];
  const config=[row('ops/ro-stack/stack.config.psd1','fixed-config'),{...files[2]}].map(({path,source,sha256,preimage_sha256})=>({path,source,sha256,preimage_sha256}));
  config[0].source='config/stack.config.psd1';
  const sql=KRM.sql.map((r,i)=>({path:r.path,source:'sql/'+i+'.sql',sha256:krmDigest('sql-'+i)}));
  const pb={schema_version:'krm-admitted-bundle-v1',owner_task_id:KRM.owner,release:identities(),native,files,sql,config,
    config_identity_sha256:krmDigest(JSON.stringify(config))};
  const oldBase=at(oldTx,'bundle');
  pb.manifest=json(oldBase,'manifest.json',{files});pb.preflight=json(oldBase,'preflight.json',{eligible:true});
  pb.baseline=json(oldBase,'baseline.json',{});
  const oldBundleRef=json(root,prefix(oldId)+'/bundle/bundle.json',pb);
  const oldLease={schema_version:'krm-successor-lease-v1',status:'ACTIVE',promotion_mode:KRM.mode,owner_task_id:KRM.owner,
    lease_id:'isolated-lease',transaction_id:oldId,bundle_sha256:oldBundleRef.sha256,fencing_generation:5,config_identity_sha256:pb.config_identity_sha256};
  const bind=(id,bundleHash,fence)=>({transaction_id:id,lease_id:oldLease.lease_id,owner_task_id:KRM.owner,bundle_sha256:bundleHash,fencing_generation:fence,config_identity_sha256:pb.config_identity_sha256});
  const oldStages={};
  for(const s of [...sql.map((_,i)=>'sql-'+i),'config','native','assets','web']) {
    let actual={state:'AFTER'};
    if(s==='sql-3')actual={...actual,additive_sql_retention:krmAdditiveSqlRetention(),before:{state:'BEFORE'},automatic_destructive_sql:false};
    if(s==='config')actual={config_identity_sha256:pb.config_identity_sha256,files:config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))};
    if(s==='assets'||s==='web') {
      const rows=phaseRows(pb,s);
      actual={receipt:json(root,prefix(oldId)+'/payload/'+s+'/deploy-receipt.json',{
        ...bind(oldId,oldBundleRef.sha256,5),result:'COMPLETE',phase:s,files:rows.map(({path,sha256})=>({path,sha256,preimage_sha256:null}))})};
    }
    oldStages[s]=json(root,prefix(oldId)+'/stages/'+s+'.json',{...bind(oldId,oldBundleRef.sha256,5),stage:s,result:'COMPLETE',actual});
  }
  const pj={schema_version:'krm-executor-journal-v1',...bind(oldId,oldBundleRef.sha256,5),status:'APPLIED',revision:10,lease:oldLease,stages:oldStages};
  const pjRef=json(root,prefix(oldId)+'/journal.json',pj);
  const seal=ref=>{const dst='predecessor-evidence/'+ref.path;put(base,dst,fs.readFileSync(at(root,ref.path)));return {...ref,path:dst,original_path:ref.path};};
  json(root,'old-lease.json',oldLease);
  const history=[oldBundleRef,pjRef,...Object.values(oldStages),...['manifest','preflight','baseline'].map(k=>reference(root,at(oldBase,pb[k].path)))];
  for(const s of ['web','assets'])history.push(read(at(root,oldStages[s].path)).actual.receipt);
  const predecessor={transaction_id:oldId,bundle_sha256:oldBundleRef.sha256,journal:seal(pjRef),
    lease:seal(reference(root,at(root,'old-lease.json'))),history:history.map(seal)};
  const b={schema_version:'krm-admitted-bundle-v1',owner_task_id:KRM.owner,test_mode:true,production_root:root,
    release:identities(),predecessor,sql,sql_adoption_count:sql.length,config,config_mode:'ADOPT',config_identity_sha256:pb.config_identity_sha256,
    native:native.map(r=>({...r,preimage_sha256:r.sha256,sha256:put(root,r.path,'new-'+r.path)})),
    files:files.map(r=>({...r,preimage_sha256:r.sha256}))};
  b.files[0].sha256=krmDigest('new-web').toUpperCase();
  b.manifest=json(base,'manifest.json',{files:b.files});b.preflight=json(base,'preflight.json',{eligible:true});b.baseline=json(base,'baseline.json',{});
  const bundleRef=json(root,prefix(txId)+'/bundle/bundle.json',b);
  const lease={...oldLease,transaction_id:txId,bundle_sha256:bundleRef.sha256,fencing_generation:6,predecessor_transaction_id:oldId};
  const pending={transaction_id:txId,owner_task_id:KRM.owner,lease_id:lease.lease_id,fencing_generation:6,bundle_sha256:bundleRef.sha256,release:b.release};
  const state={production_drift:'OPEN',drift_reason:'KRM_SUCCESSOR_PENDING',pending_krm_transaction:txId,fencing_generation:6};
  json(root,KRM_LEASE,lease);json(root,KRM_PENDING,pending);json(root,STATE,state);
  const stageRefs={};
  for(const s of [...sql.map((_,i)=>'sql-'+i),'config','native','assets']) {
    const actual=s==='native'?{result:'COMPLETE',transaction_id:txId,lease_id:lease.lease_id,
      artifacts:b.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))}:
      {reused_from:{transaction_id:oldId,bundle_sha256:oldBundleRef.sha256,receipt:oldStages[s]}};
    stageRefs[s]=json(root,prefix(txId)+'/stages/'+s+'.json',{...bind(txId,bundleRef.sha256,6),stage:s,result:'COMPLETE',actual});
  }
  const rollback={predecessor_bundle_sha256:oldBundleRef.sha256,previous_web_sha:pb.release.web_sha,
    previous_native_sha:pb.release.native_sha,automatic_destructive_sql:false,native_preimages:native.map(r=>{
      const backup=prefix(txId)+'/rollback/'+r.path;put(root,backup,'old-'+r.path.replace('.local/ro-stack/rathena/',''));
      return {path:r.path,sha256:r.sha256,backup_path:backup};})};
  const rb=json(root,prefix(txId)+'/rollback.json',rollback);
  const handoff=json(root,prefix(txId)+'/handoff.intent.json',{original:{lease:oldLease},next:{lease}});
  json(root,prefix(txId)+'/handoff.complete.json',{...bind(txId,bundleRef.sha256,6),intent:handoff});
  const j={schema_version:'krm-executor-journal-v1',...bind(txId,bundleRef.sha256,6),lease,status:'READY',revision:8,stages:stageRefs,rollback:rb,handoff};
  json(root,prefix(txId)+'/journal.json',j);
  const web=phaseRows(b,'web'),failed={...bind(txId,bundleRef.sha256,6),result:'FAILED',phase:'web',automatic_rollback_attempted:true,
    automatic_rollback_result:'PREIMAGE_RESTORED',files_mutated:[web[0].path],files_restored:[web[0].path],files:web.map(r=>{
      const backup=prefix(txId)+'/payload/web/backup/'+r.path;put(root,backup,fs.readFileSync(at(root,r.path)));
      return {...r,backup_path:backup};})};
  json(root,prefix(txId)+'/payload/web/failure-isolated.json',failed);
  json(root,prefix(txId)+'/payload/web/deploy-intent.json',{...bind(txId,bundleRef.sha256,6),result:'INTENT'});
  json(root,prefix(txId)+'/stages/web.intent.json',{...bind(txId,bundleRef.sha256,6),stage:'web'});
  json(root,prefix(txId)+'/failures/failed-web.json',{transaction_id:txId,lease_id:lease.lease_id,bundle_sha256:bundleRef.sha256,result:'STOP_RECOVER',stage:'web',rollback_contract:rb});
  const spec={transaction_id:oldId,bundle_sha256:oldBundleRef.sha256,journal_sha256:pjRef.sha256,journal_revision:10,lease_id:lease.lease_id,release:pb.release};
  KRM.rollover={...prior,predecessor:spec};
  let generation=100;const calls=[];
  const snapshot=()=>({pass:true,counts:{login:1,char:1,map:1},pids:{login:generation+1,char:generation+2,map:generation+3},
    processes:Object.fromEntries(['login','char','map'].map((n,i)=>[n,{pid:generation+i+1,started_at:'2026-09-29T00:00:'+String(generation/100).padStart(2,'0')+'Z',in_any_job:false,executable_path:at(root,'.local/ro-stack/rathena/'+n+'-server.exe')}])),
    native_port_owners:{login:[generation+1],char:[generation+2],map:[generation+3]},database_pid:800,dashboard_pid:900,
    openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},lifecycle_lock_present:false,launcher_pids:[]});
  let stopped=false,failAfter=false,sqlResult=()=>canonicalSql(),notReady=0,mutate=null;const waits=[];
  const args={root,transactionId:txId,expectedRevision:8,leaseId:lease.lease_id,fence:6,testMode:true,
    readiness:{sleep:async ms=>{waits.push(ms);}},
    adapterFactory:()=>({runtime:async action=>{
      if(action==='stop'||action==='start'){
        abortNativeGate({root,transactionId:txId,owner:KRM.owner,leaseId:lease.lease_id,nativeAction:action,testMode:true});
        calls.push(action);stopped=action==='stop';if(action==='start')generation+=100;
      }
      const s=snapshot();if(stopped){s.counts={login:0,char:0,map:0};s.pids={};s.processes={};}
      if(failAfter&&generation>100)s.pass=false;
      // Models ProcDump attaching after Native start: startup not yet converged.
      if(generation>100&&!stopped&&notReady>0){notReady--;s.procdump_process_identity={PROCESS_IDENTITY_MATCH:'NO'};}
      if(generation>100&&!stopped&&mutate)mutate(s);
      return s;
    },sql:async()=>structuredClone(sqlResult()),health:async()=>true})};
  const lineage=()=>inspectAbortedLineage(root,{predecessor:spec,journal:pj,bundle:pb,lease:read(at(root,KRM_LEASE)),
    pending:read(at(root,KRM_PENDING)),state:read(at(root,STATE)),testMode:true});
  return {root,tx,oldTx,base,args,pj,pb,b,j,lease,pending,state,spec,rollback,calls,lineage,put,
    failAfter:()=>{failAfter=true;},setSql:v=>{sqlResult=v;},delayReady:n=>{notReady=n;},
    mutateRuntime:fn=>{mutate=fn;},waits};
}

test('READY fence6 abort restores exact product fence5, durable receipts and active lease; verified lineage passes',async t=>{
  const f=fixture(t),oldHash=hash(at(f.oldTx,'journal.json')),leaseHash=hash(at(f.root,KRM_LEASE));
  assert.equal((await precheckKrmAbort(f.args)).eligible,true);
  const r=await executeKrm({...f.args,action:'abort'});
  assert.equal(r.result,'ABORTED');assert.deepEqual(f.calls,['stop','start']);
  assert.equal(hash(at(f.oldTx,'journal.json')),oldHash);assert.equal(hash(at(f.root,KRM_LEASE)),leaseHash);
  assert.equal(read(at(f.tx,'journal.json')).revision,9);assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,6);
  for(const row of [...f.pb.native,...f.pb.files,...f.pb.config])assert.equal(hash(at(f.root,row.path)),row.sha256);
  assert.equal(f.lineage().lineage.length,1);
  const a=read(at(f.tx,'abort/receipt.json'));assert.equal(Object.keys(a.rollback_receipts).length,8);
  await assert.rejects(executeKrm({...f.args,action:'abort'}),/READY_REVISION/);
  assert.deepEqual(f.calls,['stop','start']);
});

for(const [name,override,pattern] of [['stale revision',{expectedRevision:7},/READY_REVISION/],['wrong lease',{leaseId:'wrong'},/LEASE_FENCE/],
  ['wrong fence',{fence:5},/LEASE_FENCE/],['wrong owner',{owner:'other'},/OWNER/]])test(name+' fails before mutation',async t=>{
  const f=fixture(t);await assert.rejects(executeKrm({...f.args,...override,action:'abort'}),pattern);assert.deepEqual(f.calls,[]);
});
for(const kind of ['rollback missing','rollback corrupt','stage receipt','web preimage','competitor','applied child','lease owner'])test(kind+' fails closed',async t=>{
  const f=fixture(t);
  if(kind==='rollback missing')fs.unlinkSync(at(f.root,f.rollback.native_preimages[0].backup_path));
  if(kind==='rollback corrupt')fs.appendFileSync(at(f.root,f.rollback.native_preimages[0].backup_path),'x');
  if(kind==='stage receipt')fs.appendFileSync(at(f.root,f.j.stages.native.path),' ');
  if(kind==='web preimage')fs.appendFileSync(at(f.root,f.pb.files[0].path),'x');
  if(kind==='competitor')writeNew(at(f.root,'.local/ro-stack/krm-transactions/competitor/journal.json'),{status:'READY'});
  if(kind==='applied child')atomic(at(f.tx,'journal.json'),{...f.j,status:'APPLIED'});
  if(kind==='lease owner')atomic(at(f.root,KRM_LEASE),{...f.lease,owner_task_id:'foreign'});
  await assert.rejects(executeKrm({...f.args,action:'abort'}));assert.deepEqual(f.calls,[]);
});
test('post restore health failure retains READY and one-attempt failure; no terminal abort',async t=>{
  const f=fixture(t);f.failAfter();await assert.rejects(executeKrm({...f.args,action:'abort'}),/SINGLE_RUNTIME/);
  assert.equal(read(at(f.tx,'journal.json')).status,'READY');assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);
  assert.equal(fs.existsSync(at(f.tx,'abort/failure.json')),true);assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,6);
});
test('unverified fence mismatch cannot become admission authority',t=>{
  const f=fixture(t);assert.throws(f.lineage);
});

// The SQL blobs are read with `git show <accepted sha>` from the private Native checkout; CI has no such checkout.
test('abort SQL double has the exact canonical classifier shape and real non-AFTER output fails closed',{skip:!fs.existsSync(KRM.native.source_root)&&'requires the local Native checkout at KRM.native.source_root'},async t=>{
  const real=await realClassification(t,[]);
  const shape=r=>({keys:Object.keys(r).sort(),evidence:Object.keys(r.evidence).sort(),path:r.evidence.path,sha256:r.evidence.sha256,table:r.evidence.table});
  assert.deepEqual(real.map(shape),canonicalSql().map(shape));
  assert.ok(real.every(r=>r.state!=='AFTER'&&Array.isArray(r.evidence.reasons)&&Array.isArray(r.evidence.information_schema)));
  const c={testMode:false,product:{sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}))}};
  assert.throws(()=>verifyAbortSqlState(c,real,'KRM_ABORT_SQL_STATE'),/KRM_ABORT_SQL_STATE/);
  assert.equal(verifyAbortSqlState(c,canonicalSql(),'KRM_ABORT_SQL_STATE').length,KRM.sql.length);
});
test('canonical all-AFTER classification passes precheck with exact per-migration identity',async t=>{
  const f=fixture(t),r=await precheckKrmAbort(f.args);
  assert.equal(r.eligible,true);assert.deepEqual(r.sql.map(x=>[x.path,x.sha256,x.state]),KRM.sql.map(x=>[x.path,x.git_blob_sha256,'AFTER']));
  assert.deepEqual(f.calls,[]);
});
for(const [name,mutate] of [
  ['one migration BEFORE',s=>{s[s.length-1].state='BEFORE';}],
  ['AMBIGUOUS classification',s=>{s[1].state='AMBIGUOUS';s[1].evidence.reasons=['PARTIAL_MIGRATION'];}],
  ['AFTER with classifier reasons',s=>{s[0].evidence.reasons=['CREATE_POSTCONDITIONS_INCOMPLETE'];}],
  ['unknown state',s=>{s[2].state='DONE';}],
  ['missing classification',s=>{s.pop();}],
  ['extra classification',s=>{s.push(structuredClone(s[0]));}],
  ['unknown migration path',s=>{s[0].evidence.path='sql-files/upgrades/unknown.sql';}],
  ['migration hash mismatch',s=>{s[1].evidence.sha256='0'.repeat(64);}],
  ['reordered classifications',s=>{[s[0],s[1]]=[s[1],s[0]];}],
  ['missing evidence',s=>{delete s[0].evidence;}],
  ['null classification',s=>{s[0]=null;}],
  ['legacy pass object',()=>({pass:true})],
  ['empty array',()=>[]],
  ['non-array shape',()=>({state:'AFTER'})]])test('abort SQL gate fails closed before mutation: '+name,async t=>{
  const f=fixture(t),bad=canonicalSql(),replaced=mutate(bad),value=replaced===undefined?bad:replaced;
  f.setSql(()=>value);
  await assert.rejects(precheckKrmAbort(f.args),/KRM_ABORT_SQL_STATE/);
  await assert.rejects(executeKrm({...f.args,action:'abort'}),/KRM_ABORT_SQL_STATE/);
  assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);
  assert.equal(read(at(f.tx,'journal.json')).status,'READY');
});
test('SQL drift after restore blocks terminal ABORTED',async t=>{
  const f=fixture(t),bad=canonicalSql();bad[0].state='AMBIGUOUS';bad[0].evidence.reasons=['PARTIAL_MIGRATION'];
  f.setSql(()=>f.calls.includes('start')?bad:canonicalSql());
  await assert.rejects(executeKrm({...f.args,action:'abort'}),/KRM_ABORT_SQL_POST_STATE/);
  assert.equal(read(at(f.tx,'journal.json')).status,'READY');assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);
  assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,6);
});
for(const kind of ['gap','lease','receipt hash','rollback receipt','history'])test('terminal lineage rejects '+kind,async t=>{
  const f=fixture(t);await executeKrm({...f.args,action:'abort'});
  if(kind==='gap')atomic(at(f.root,KRM_LEASE),{...f.lease,fencing_generation:7});
  if(kind==='lease')atomic(at(f.root,KRM_LEASE),{...f.lease,lease_id:'other'});
  if(kind==='receipt hash')fs.appendFileSync(at(f.tx,'abort/receipt.json'),' ');
  if(kind==='rollback receipt')fs.unlinkSync(at(f.tx,'abort/stages/native.json'));
  if(kind==='history')fs.appendFileSync(at(f.root,f.j.stages.native.path),' ');
  assert.throws(f.lineage);
});

// Reproduces the live G8L-72 failure: the original abort took one immediate
// post-start snapshot while ProcDump was still attaching.
async function failedAbort(f,notReady=5) {
  f.delayReady(notReady);
  await assert.rejects(executeKrm({...f.args,readiness:{attempts:1,sleep:async()=>{}},action:'abort'}),/KRM_SINGLE_RUNTIME_REQUIRED/);
  assert.equal(read(at(f.tx,'journal.json')).status,'READY');assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);
  return hash(at(f.tx,'abort/failure.json'));
}
const reconcile=(f,failureSha256,extra={})=>executeKrm({...f.args,action:'abort-reconcile',failureSha256,...extra});

for(const mode of ['abort','reconciled'])test('sealed verified '+mode+' lineage admits adopted receipts and real rollover handoff allocates fence7',async t=>{
  const f=fixture(t);
  if(mode==='abort')await executeKrm({...f.args,action:'abort'});
  else assert.equal((await reconcile(f,await failedAbort(f))).terminalization,'POST_FAILURE_RECONCILE');
  const lineage=f.lineage(),dir=at(f.root,'next-candidate');fs.mkdirSync(dir);
  const original=read(at(f.root,STATE)),oldJournalHash=hash(at(f.oldTx,'journal.json'));
  const history=[reference(f.root,at(f.oldTx,'journal.json')),reference(f.root,at(f.oldTx,'bundle/bundle.json')),
    ...lineage.history,...Object.values(f.pj.stages)];
  for(const k of ['preflight','manifest','baseline'])history.push(reference(f.root,at(f.oldTx,'bundle/'+f.pb[k].path)));
  for(const s of ['assets','web'])history.push(read(at(f.root,f.pj.stages[s].path)).actual.receipt);
  const seal=ref=>{const destination='predecessor-evidence/'+ref.path;f.put(dir,destination,fs.readFileSync(at(f.root,ref.path)));
    return {path:destination,sha256:ref.sha256,original_path:ref.path};};
  const p={transaction_id:f.spec.transaction_id,bundle_sha256:f.spec.bundle_sha256,
    journal:reference(f.root,at(f.oldTx,'journal.json')),lease:reference(f.root,at(f.root,KRM_LEASE)),
    pending:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE)),
    history:[...new Map(history.map(r=>[r.path,r])).values()],aborted_lineage:lineage.lineage};
  const predecessor={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
    ...Object.fromEntries(['journal','lease','pending','state'].map(k=>[k,seal(p[k])])),history:p.history.map(seal),aborted_lineage:p.aborted_lineage};
  const b={schema_version:'krm-admitted-bundle-v1',owner_task_id:KRM.owner,production_root:f.root,test_mode:true,
    release:identities(),predecessor,config:f.pb.config,config_mode:'ADOPT',config_identity_sha256:f.pb.config_identity_sha256,
    native:f.pb.native.map(r=>({...r,preimage_sha256:r.sha256})),sql:f.pb.sql,sql_adoption_count:4,
    files:f.pb.files.map(r=>({...r,preimage_sha256:r.sha256}))};
  for(const r of [...b.native,...b.files,...b.config])f.put(dir,r.source,fs.readFileSync(at(f.root,r.path)));
  for(const [i,r] of b.sql.entries())f.put(dir,r.source,'sql-'+i);
  const m={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'isolated-after-abort',candidate_root:dir,production_root:f.root,
    web_git_sha:KRM.web.accepted_source_sha,candidate_commit:KRM.web.accepted_source_sha,candidate_native_commit:KRM.native.accepted_source_sha,
    asset_git_sha:KRM.assets.git_sha,canonical_repository:KRM.web.repository,canonical_branch:KRM.web.release_ref.slice(11),
    asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256,
    generated_at:'isolated',file_count:b.files.length,removed_files:[],files:b.files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,
      candidate_sha256:r.sha256,source_class:r.source_class,size:fs.statSync(at(dir,r.source)).size,production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256}))};
  m.total_payload_bytes=m.files.reduce((s,r)=>s+r.size,0);m.manifest_digest=manifestDigest(m);
  writeNew(at(dir,'manifest.json'),m);b.manifest=reference(dir,at(dir,'manifest.json'));
  writeNew(at(dir,'baseline.json'),original);b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  b.rollback=rolloverRollback({bundle:f.pb,predecessor:p},m,{rows:b.config,mode:'ADOPT'});
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:p,
    admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback};
  writeNew(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  writeNew(at(dir,'bundle.json'),b);
  delete KRM.rollover.hub_package;KRM.rollover.config={...KRM.rollover.config,path:b.config[0].path,preimage_sha256:b.config[0].sha256,launcher_path:b.config[1].path};
  verifyBundle(at(dir,'bundle.json'),hash(at(dir,'bundle.json')),f.root,true);
  for(const s of ['sql-0','sql-1','sql-2','sql-3','assets','config'])
    assert.equal(verifyAdoption(b,dir,s,{reused_from:{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,receipt:f.pj.stages[s]}}).result,'COMPLETE');
  const locks=[];const lock=ctx=>{const file=at(ctx.txRoot,'executor.lock.json');writeNew(file,{pid:process.pid,transaction_id:ctx.transactionId});locks.push(file);return ()=>fs.unlinkSync(file);};
  const runtime=(await f.args.adapterFactory().runtime('snapshot'));
  const result=await rolloverBegin({root:f.root,transactionId:'isolated-next-fence7',testMode:true,bundleFile:at(dir,'bundle.json'),bundleSha256:hash(at(dir,'bundle.json'))},
    {lock,otherLocks:[],authority:async()=>({snapshot:async()=>runtime,inspectSql:async()=>({state:'AFTER'})}),
      context:(root,id)=>read(at(root,'.local/ro-stack/krm-transactions/'+id+'/journal.json'))});
  assert.equal(result.lease.fencing_generation,7);assert.equal(result.status,'READY');assert.equal(result.lease.lease_id,f.lease.lease_id);
  assert.equal(hash(at(f.oldTx,'journal.json')),oldJournalHash);assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');
  assert.equal(read(at(f.root,STATE)).drift_reason,'KRM_SUCCESSOR_PENDING');assert.equal(locks.length,3);
});

test('abort readiness waits for ProcDump attach delayed 6s and records bounded attempts',async t=>{
  // The start call's own returned snapshot consumes one not-ready observation.
  const f=fixture(t);f.delayReady(7);
  const r=await executeKrm({...f.args,action:'abort'});assert.equal(r.result,'ABORTED');
  const waited=f.waits.reduce((s,x)=>s+x,0);assert.equal(waited,6000);
  assert.deepEqual(read(at(f.tx,'abort/receipt.json')).readiness,{attempts:7,max_attempts:30});
  assert.deepEqual(f.calls,['stop','start']);
});
test('abort readiness times out after 30 x 1s and fails closed without terminal receipt',async t=>{
  const f=fixture(t);f.delayReady(31);
  await assert.rejects(executeKrm({...f.args,action:'abort'}),/KRM_SINGLE_RUNTIME_REQUIRED/);
  assert.equal(f.waits.length,29);assert.ok(f.waits.every(x=>x===1000));
  assert.equal(read(at(f.tx,'journal.json')).status,'READY');assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);
});
for(const [name,fn,pattern] of [['second runtime',s=>{s.counts.map=2;},/SECOND_RUNTIME/],
  ['OpenKore runtime',s=>{s.openkore_runtime_count=1;},/SECOND_RUNTIME_OR_OPENKORE/],
  ['caller-Job member',s=>{s.processes.map.in_any_job=true;},/RUNTIME_IDENTITY/]])test('abort readiness fails immediately on '+name,async t=>{
  const f=fixture(t);f.delayReady(3);f.mutateRuntime(fn);
  await assert.rejects(executeKrm({...f.args,action:'abort'}),pattern);assert.equal(f.waits.length,0);
});
test('readiness overrides are rejected outside isolated test mode',async()=>{
  await assert.rejects(awaitAbortNativeReady({testMode:false},{runtime:async()=>({})},{attempts:1}),/READINESS_TEST_ONLY/);
  await assert.rejects(awaitAbortNativeReady({testMode:true},{runtime:async()=>({})},{attempts:31}),/READINESS_BOUND/);
});

test('post-failure reconcile precheck is read-only and eligible after immediate-snapshot failure',async t=>{
  const f=fixture(t),failure=await failedAbort(f),list=()=>fs.readdirSync(at(f.tx,'abort'),{recursive:true}).sort();
  const before=list(),journal=hash(at(f.tx,'journal.json'));
  const r=await precheckKrmAbortReconcile({...f.args,failureSha256:failure});
  assert.equal(r.eligible,true);assert.equal(r.production_touched,false);assert.equal(r.fencing_generation,6);
  assert.deepEqual(list(),before);assert.equal(hash(at(f.tx,'journal.json')),journal);assert.deepEqual(f.calls,['stop','start']);
});
test('post-failure reconcile terminalizes without lifecycle or file mutation and preserves failure evidence',async t=>{
  const f=fixture(t),failure=await failedAbort(f),oldHash=hash(at(f.oldTx,'journal.json')),leaseHash=hash(at(f.root,KRM_LEASE));
  const failureBytes=fs.readFileSync(at(f.tx,'abort/failure.json')),nativeBefore=f.pb.native.map(r=>hash(at(f.root,r.path)));
  const r=await reconcile(f,failure);
  assert.equal(r.result,'ABORTED');assert.equal(r.fencing_generation,6);assert.deepEqual(f.calls,['stop','start']);
  assert.deepEqual(fs.readFileSync(at(f.tx,'abort/failure.json')),failureBytes);
  assert.equal(fs.existsSync(at(f.tx,'abort/stages/native.json')),false);
  assert.deepEqual(f.pb.native.map(r=>hash(at(f.root,r.path))),nativeBefore);
  const rec=read(at(f.tx,'abort/reconciliation.json')),receipt=read(at(f.tx,'abort/receipt.json'));
  assert.equal(rec.first_abort_terminalized,false);assert.equal(rec.original_attempt.failure_error,'KRM_SINGLE_RUNTIME_REQUIRED');
  assert.match(rec.statement,/FIRST ABORT DID NOT TERMINALIZE/);assert.equal(receipt.terminalization,'POST_FAILURE_RECONCILE');
  assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');assert.equal(read(at(f.tx,'journal.json')).revision,9);
  assert.equal(hash(at(f.oldTx,'journal.json')),oldHash);assert.equal(hash(at(f.root,KRM_LEASE)),leaseHash);
  assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,6);
  const lineage=f.lineage();assert.ok(lineage.history.some(x=>x.path.endsWith('abort/failure.json')));
  assert.ok(lineage.history.some(x=>x.path.endsWith('abort/reconciliation.json')));
  await assert.rejects(reconcile(f,failure),/READY_REVISION/);
  await assert.rejects(executeKrm({...f.args,action:'abort'}),/READY_REVISION/);assert.deepEqual(f.calls,['stop','start']);
});
test('reconcile is unavailable without a prior failed abort',async t=>{
  const f=fixture(t);await assert.rejects(reconcile(f,'0'.repeat(64)));
  assert.equal(fs.existsSync(at(f.tx,'abort')),false);assert.equal(read(at(f.tx,'journal.json')).status,'READY');
});
for(const [name,setup,extra,pattern] of [
  ['Native file mismatch',f=>fs.appendFileSync(at(f.root,f.pb.native[2].path),'x'),{},/./],
  ['Web mismatch',f=>fs.appendFileSync(at(f.root,f.pb.files[0].path),'x'),{},/./],
  ['asset mismatch',f=>fs.appendFileSync(at(f.root,f.pb.files[1].path),'x'),{},/./],
  ['config mismatch',f=>fs.appendFileSync(at(f.root,f.pb.config[0].path),'x'),{},/./],
  ['SQL mismatch',f=>{const bad=canonicalSql();bad[2].state='AMBIGUOUS';bad[2].evidence.reasons=['PARTIAL_MIGRATION'];f.setSql(()=>bad);},{},/KRM_ABORT_SQL_STATE/],
  ['lease mismatch',()=>{},{leaseId:'wrong'},/LEASE_FENCE/],
  ['fence mismatch',()=>{},{fence:5},/LEASE_FENCE/],
  ['revision mismatch',()=>{},{expectedRevision:7},/READY_REVISION/],
  ['failure receipt hash mismatch',()=>{},{failureSha256:'0'.repeat(64)},/RECONCILE_FAILURE/],
  ['wrong failure type',f=>{const x=read(at(f.tx,'abort/failure.json'));atomic(at(f.tx,'abort/failure.json'),{...x,error:'KRM_ABORT_NATIVE_STOP_FAILED'});},
    {rehash:true},/RECONCILE_FAILURE/],
  ['missing restoration receipt',f=>fs.unlinkSync(at(f.tx,'abort/stages/config.json')),{},/./],
  ['competing transaction',f=>writeNew(at(f.root,'.local/ro-stack/krm-transactions/competitor/journal.json'),{status:'READY'}),{},/COMPETING/],
  ['executor lock',f=>writeNew(at(f.tx,'executor.lock.json'),{pid:process.pid}),{},/ACTOR_EXISTS/],
  ['runtime health mismatch',f=>f.failAfter(),{},/KRM_SINGLE_RUNTIME_REQUIRED/],
  ['OpenKore non-zero',f=>f.mutateRuntime(s=>{s.openkore_runtime_count=1;}),{},/OPENKORE/],
  ['job ownership invalid',f=>f.mutateRuntime(s=>{s.processes.login.in_any_job=true;}),{},/RUNTIME_IDENTITY/]])
  test('post-failure reconcile fails closed without journal mutation: '+name,async t=>{
    const f=fixture(t),failure=await failedAbort(f),journal=hash(at(f.tx,'journal.json')),state=hash(at(f.root,STATE));
    setup(f);const {rehash,...override}=extra;
    await assert.rejects(reconcile(f,rehash?hash(at(f.tx,'abort/failure.json')):failure,override),pattern);
    assert.equal(hash(at(f.tx,'journal.json')),journal);assert.equal(hash(at(f.root,STATE)),state);
    assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);assert.equal(fs.existsSync(at(f.tx,'abort/reconciliation.json')),false);
    assert.deepEqual(f.calls,['stop','start']);assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,6);
  });
test('a failed live reconcile is durable and blocks a second reconcile',async t=>{
  const f=fixture(t),failure=await failedAbort(f);f.failAfter();
  await assert.rejects(reconcile(f,failure),/KRM_SINGLE_RUNTIME_REQUIRED/);
  assert.equal(read(at(f.tx,'abort/reconcile-failure.json')).journal_mutation_started,false);
  await assert.rejects(reconcile(f,failure),/RECONCILE_ATTEMPT_SHAPE/);
});
test('reconciled lineage rejects tampered reconciliation or failure evidence',async t=>{
  for(const target of ['reconciliation.json','failure.json']) {
    const f=fixture(t),failure=await failedAbort(f);await reconcile(f,failure);
    fs.appendFileSync(at(f.tx,'abort/'+target),' ');assert.throws(f.lineage);
  }
});
