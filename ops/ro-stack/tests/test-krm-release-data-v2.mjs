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
async function fixture(t){
  const profile={...G95,sha:'a'.repeat(40),ref:'refs/heads/v2-release-one',mode:V2_MODE,schema:RELEASE_SCHEMA,release_id:'V2_ONE'};
  const f=await webFixture(t,profile);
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
test('A01 same fixed KRM engine finalizes two different Web releases without Native lifecycle',async t=>{
  const f=await fixture(t),identity=fp(),native=structuredClone(f.runtime.processes);await f.admit();await f.apply();f.accept();await f.finish();
  const firstTx=at(f.root,'.local/ro-stack/krm-transactions/V2_ONE'),receipt=reference(f.root,at(firstTx,'final-receipt.json'));
  assert.equal(read(at(f.root,STATE)).current_deploy_id,'V2_ONE');
  f.b.state=read(at(f.root,STATE));f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=14;
  f.b.baseline=f.m.files.map(({path,sha256,source_class})=>({path,sha256,source_class}));
  f.b.product={transaction_id:'V2_ONE',fence:14,final_receipt:receipt};
  f.b.transaction={transaction_id:'V2_ONE',fence:14,revision:3,status:'FINALIZED',receipt_sha256:receipt.sha256};
  f.b.failed_closure=null;f.b.history=[receipt];
  f.profile.replaced=[...f.profile.paths];f.profile.added=[];
  for(const r of f.m.files){r.production_preimage='PRESENT';r.production_preimage_sha256=r.sha256;
    if(f.profile.paths.includes(r.path)){put(at(f.stage,r.path),'second '+r.path);r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=fs.statSync(at(f.stage,r.path)).size;}}
  f.configure('V2_TWO','b'.repeat(40));await f.admit();await f.apply();f.accept();await f.finish();
  assert.equal(read(at(f.root,STATE)).current_deploy_id,'V2_TWO');assert.equal(read(at(f.root,STATE)).fencing_generation,15);
  assert.equal(f.counters.deploy,2);assert.deepEqual(f.runtime.processes,native);assert.equal(fp(),identity);
  for(const r of f.b.native)assert.equal(hash(at(f.root,r.path)),r.sha256);
});
test('A02 immutable source, executor and authority identities reject before mutation',async t=>{
  const f=await fixture(t);const before=hash(at(f.root,STATE)),beforeTree=tree(f.root);assert.deepEqual(f.preflight(),f.preflight());
  assert.deepEqual(tree(f.root),beforeTree);
  const inputs={release:f.m.release_data,authority:f.args.releaseAuthority,snapshot:f.snapshot()};
  const cli=['ops/ro-stack/krm-release-executor.mjs','--action','v2-preflight','--candidate-root',f.stage];
  for(const [key,value] of Object.entries(inputs)){const file=at(f.stage,key+'-offline.json');put(file,JSON.stringify(value));cli.push('--'+key,file,'--'+key+'-sha256',hash(file));}
  const run=()=>spawnSync(process.execPath,cli,{cwd:root,encoding:'utf8',windowsHide:true});
  const first=run(),second=run();assert.equal(first.status,0,first.stdout+first.stderr);assert.equal(first.stdout,second.stdout);
  assert.equal(JSON.parse(first.stdout).production_adoption,false);assert.deepEqual(tree(f.root),beforeTree);
  const missing=f.snapshot();delete missing.native_identity;assert.throws(()=>preflightRelease({release:f.m.release_data,authority:f.args.releaseAuthority,snapshot:missing,candidateRoot:f.stage,executorSha256:fp()}),/NATIVE_IDENTITY/);
  for(const k of ['repository','ref','sha']){const auth=structuredClone(f.args.releaseAuthority);auth.sources.web[k]='wrong';
    assert.throws(()=>preflightRelease({release:f.m.release_data,authority:auth,snapshot:f.snapshot(),candidateRoot:f.stage,executorSha256:fp()}));}
  for(const k of ['clean','tracked','published']){f.args.releaseAuthority[k]=false;await assert.rejects(f.admit);f.args.releaseAuthority[k]=true;}
  const forged=structuredClone(f.m.release_data);forged.inventory[0].sha256='f'.repeat(64);assert.throws(()=>validateReleaseData(forged),/DIGEST/);
  assert.equal(hash(at(f.root,STATE)),before);assert.equal(f.counters.deploy,0);assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));
  for(const p of ['../outside','C:/outside','a\\b','a/CON.json'])assert.throws(()=>safePath(p));
});
test('A03 stale fence/revision/closed owner and authority lost after start all reject',async t=>{
  for(const field of ['fence','revision']){const f=await fixture(t);f.b.transaction[field]++;await assert.rejects(f.admit,/STALE_TRANSACTION|FENCE/);}
  const f=await fixture(t);f.args.releaseAuthority.task_status='CLOSED';await assert.rejects(f.admit,/SOURCE_AUTHORITY/);
  f.args.releaseAuthority.task_status='ACTIVE';await f.admit();
  f.adapter.cut=s=>{if(s==='web-intent'){f.write(f.root,STATE,{...read(at(f.root,STATE)),fencing_generation:99});}};
  await assert.rejects(f.apply,/FENCE/);assert.equal(f.counters.deploy,0);
  const g=await fixture(t);await g.admit();g.adapter.cut=s=>{if(s==='web-intent')g.args.releaseAuthority.task_status='CLOSED';};
  await assert.rejects(g.apply,/SOURCE_AUTHORITY/);assert.equal(g.counters.deploy,0);
});
test('A04 simultaneous canonical lease contenders have one mutation owner',async t=>{
  const f=await fixture(t);await f.admit();
  const other=structuredClone(f.m);other.candidate_id='V2_OTHER';other.web_only_governance.transaction_id='V2_OTHER';
  const d=body(other.release_data);d.release_id='V2_OTHER';other.release_data=sealReleaseData(d);other.manifest_digest=manifestDigest(other);
  const otherFile=at(f.stage,'other-manifest.json');put(otherFile,JSON.stringify(other));
  const rival={...f.args,transactionId:'V2_OTHER',manifestFile:otherFile,manifestSha256:hash(otherFile),
    releaseAuthority:{...f.args.releaseAuthority,release_id:'V2_OTHER',manifest_digest:other.release_data.digest}};
  const output=at(f.stage,'other-admission.json');await executeG95({...rival,action:'admit',output});
  rival.admissionFile=output;rival.admissionSha256=hash(output);
  // Start the competing claim while the first transaction owns the global lease.
  let competition;f.adapter.cut=s=>{if(s==='lease')competition=executeG95({...rival,action:'apply'}).then(()=>({passed:true}),error=>({error}));};
  try{await f.apply();}catch(error){assert.match(error.message,/FOREIGN_EXECUTOR/);}
  assert.ok((await competition).error);await f.resume();assert.equal(f.counters.deploy,1);
  const results=await Promise.allSettled([f.resume(),f.resume()]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.counters.deploy,1);
  f.write(f.root,KRM_LEASE,{owner_task_id:'foreign',status:'ACTIVE'});await assert.rejects(f.resume,/LEASE/);
});
test('A05 canonical PowerShell ADD REPLACE DELETE rollback restores bytes metadata ACL and unmanaged files',async t=>{
  const f=await fixture(t),removed='ops/ro-stack/dashboard/retired.css';
  put(at(f.root,removed),'body {color:red}');const oldHash=hash(at(f.root,removed));
  f.b.baseline.push({path:removed,sha256:oldHash,source_class:'GIT_SOURCE'});
  // Valid JavaScript/CSS/HTML keeps the actual closure parser in the test.
  for(const r of f.m.files){if(!f.profile.paths.includes(r.path))continue;const content=r.path.endsWith('.html')?'<!doctype html><p>test</p>':r.path.endsWith('.css')?'body {color:blue}':
    r.source_class==='PRIVATE_ASSET_RELEASE'?'private sentinel':'export const release = 2;';
    put(at(f.stage,r.path),content);r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=Buffer.byteLength(content);}
  f.configure('V2_FILES','c'.repeat(40));
  const d=body(f.m.release_data);d.changes.push({path:removed,operation:'DELETE',before_sha256:oldHash,after_sha256:null});
  f.m.release_data=sealReleaseData(d);f.m.removed_files=d.changes.filter(r=>r.operation==='DELETE');f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.m.total_payload_bytes=f.m.files.reduce((n,r)=>n+r.size,0);f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);
  put(at(f.root,'runtime-user-data.txt'),'untouched');
  const tool=path.join(root,'ops/ro-stack/deploy-dashboard-manifest.ps1');
  const run=(...args)=>{const r=spawnSync('powershell.exe',['-NoProfile','-File',tool,'-TestMode','-Manifest',f.args.manifestFile,
    '-ProductionRoot',f.root,'-OwnerTaskId',f.args.owner,...args],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:60000});let j;
    try{j=JSON.parse(r.stdout);}catch{assert.fail(r.stdout+r.stderr);}assert.equal(r.status,0,JSON.stringify(j));return j;};
  const meta=p=>{const r=spawnSync('powershell.exe',['-NoProfile','-Command',
    "$f=Get-Item -LiteralPath '"+p.replaceAll("'","''")+"'; [ordered]@{sddl=(Get-Acl -LiteralPath $f.FullName).Sddl;modified=$f.LastWriteTimeUtc.Ticks;created=$f.CreationTimeUtc.Ticks;attributes=[int]$f.Attributes}|ConvertTo-Json"],
    {encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const before=new Map([...f.m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>r.path),removed].map(p=>[p,meta(at(f.root,p))]));
  f.args.manifestSha256=hash(f.args.manifestFile);
  for(const [i,n] of ['login','char','map'].entries()){f.runtime.pids[n]=11+i;f.runtime.processes[n].pid=11+i;f.runtime.native_port_owners[n]=[11+i];}
  f.adapter.deploy=async(intent,rollback)=>{
    g95PayloadGate({...f.args,phase:rollback?'rollback':'web'});
    if(rollback)return run('-Rollback','-ReceiptPath',at(f.root,intent.receipt_path),'-V2TestRunRoot',at(f.root,intent.run_root));
    return run('-Deploy','-V2TestRunRoot',at(f.root,intent.run_root));
  };
  await f.admit();await f.apply();assert.ok(!fs.existsSync(at(f.root,removed)));
  assert.equal((await executeG95({...f.args,action:'rollback'})).result,'ROLLBACK_RESTORED');
  for(const [p,m] of before)assert.deepEqual(meta(at(f.root,p)),m);
  for(const r of f.m.files)assert.equal(fs.existsSync(at(f.root,r.path))?hash(at(f.root,r.path)):null,r.production_preimage_sha256);
  assert.equal(hash(at(f.root,removed)),oldHash);assert.equal(fs.readFileSync(at(f.root,'runtime-user-data.txt'),'utf8'),'untouched');
});
test('A06 rollback drift refuses unknown bytes and retains canonical lease',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();put(at(f.root,f.profile.added[0]),'foreign data');
  await assert.rejects(()=>executeG95({...f.args,action:'rollback'}));assert.equal(fs.readFileSync(at(f.root,f.profile.added[0]),'utf8'),'foreign data');
  assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
});
test('A07 every release phase interruption has a safe decision and canonical durable cuts resume',async t=>{
  for(const phase of PHASES)assert.equal(recoveryDecision({phase,intent:true,observed:'UNKNOWN'}),'RECOVERY_REQUIRED');
  for(const cut of ['plan','lease','state','journal.json','web-intent','web-receipt','applied']){
    const f=await fixture(t);await f.admit();let hit=false;f.adapter.cut=s=>{if(!hit&&s===cut){hit=true;throw Error('CUT');}};
    await assert.rejects(f.apply,/CUT/);assert.ok(hit);await f.resume();assert.equal(f.counters.deploy,1);
    assert.notEqual(read(at(f.root,STATE)).current_deploy_id,f.args.transactionId);
  }
});
test('A08 intent before mutation and receipt gap never cause duplicate dispatch',async t=>{
  assert.equal(recoveryDecision({phase:'apply',intent:true,observed:'BEFORE'}),'UNAPPLIED_EXPLICIT_RECOVERY');
  assert.equal(recoveryDecision({phase:'apply',intent:true,observed:'AFTER'}),'APPLIED_RECONCILE_NO_REPLAY');
  const f=await fixture(t);await f.admit();f.adapter.deploy=()=>{throw Error('LOST_RESPONSE');};await assert.rejects(f.apply);
  await assert.rejects(f.resume,/AMBIGUOUS/);assert.equal(f.counters.deploy,0);
});
test('A09 finalize resumes every durable prefix without reapply or duplicate product advancement',async t=>{
  for(const cut of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json']){
    const f=await fixture(t);await f.admit();await f.apply();f.accept();let hit=false;
    f.adapter.cut=s=>{if(!hit&&s===cut){hit=true;throw Error('CUT');}};await assert.rejects(f.finish,/CUT/);assert.ok(hit);
    await f.finish();await f.finish();assert.equal(f.counters.deploy,1);assert.equal(read(at(f.root,STATE)).fencing_generation,14);
  }
});
test('A10 interrupted rollback missing backup corrupt journal disk-full retain recovery evidence',async t=>{
  for(const field of ['backup','journal','disk'])assert.equal(recoveryDecision({phase:'apply',[field]:false}),'RECOVERY_REQUIRED');
  for(const failure of ['backup','journal','disk']){
    const f=await fixture(t);await f.admit();await f.apply();const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId);
    if(failure==='journal')put(at(tx,'journal.json'),'{corrupt');
    else if(failure==='backup'){const intent=read(at(tx,'web.intent.json'));fs.unlinkSync(at(f.root,intent.run_root+'/backup/'+f.profile.replaced[0]));}
    else f.adapter.deploy=()=>{throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});};
    await assert.rejects(()=>executeG95({...f.args,action:'rollback'}));assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
    assert.ok(!fs.existsSync(at(tx,'final-receipt.json')));
  }
});
test('A11 missing private bytes wrong digest/private SHA reject without leaking payload',async t=>{
  const f=await fixture(t);const p=f.m.release_data.private_assets.required_paths[0];fs.unlinkSync(at(f.stage,p));
  assert.throws(f.preflight);await assert.rejects(f.admit);
  const d=body(f.m.release_data);d.sources.assets.sha='e'.repeat(40);assert.throws(()=>validateReleaseData(sealReleaseData(d)),/WEB_ONLY/);
  assert.ok(!JSON.stringify(f.snapshot()).includes('private sentinel'));assert.equal(f.counters.deploy,0);
});
test('A12 health success cannot substitute Browser failure; governed rollback remains available',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();
  const a=read(f.args.acceptanceFile);a.desktop.pass=false;f.write(f.stage,'acceptance.json',a);f.args.acceptanceSha256=hash(f.args.acceptanceFile);
  await assert.rejects(f.finish,/ACCEPTANCE/);assert.notEqual(read(at(f.root,STATE)).current_deploy_id,'V2_ONE');
  assert.equal((await executeG95({...f.args,action:'rollback'})).result,'ROLLBACK_RESTORED');
});
test('A13 failed closure consumes fence while product remains previous successful release',async t=>{
  const f=await fixture(t);const s=f.snapshot(),m=stateModel(s);
  assert.equal(m.last_successful_product_version.fence,12);assert.equal(m.latest_deployment_transaction_state.fence,13);
  assert.equal(m.latest_deployment_transaction_state.status,'FAILED_CLOSED');assert.equal(f.preflight().predecessor.next_fence,14);
  await f.admit();await f.apply();assert.equal(read(at(f.root,STATE)).current_deploy_id,s.product.deploy_id);
});
test('A14 protected Web overlay survives Native successor planning; delayed release/rollback reject',async t=>{
  const f=await fixture(t),s=f.snapshot(),overlay={...s.product,deploy_id:'NEW_WEB',fence:14,result:'PROMOTED',predecessor:s.product.deploy_id,receipt_sha256:'e'.repeat(64)};
  const transaction={...s.transaction,transaction_id:'NEW_WEB',fence:14,status:'FINALIZED'};
  assert.throws(()=>compositePredecessor({...s,overlays:[overlay],transaction,nativeSuccessor:f.m.release_data.predecessor}),/PROTECTED/);
  assert.equal(compositePredecessor({...s,overlays:[overlay],transaction,nativeSuccessor:{product:overlay,transaction}}).next_fence,15);
  const native=body(f.m.release_data);native.kind='NATIVE_SUCCESSOR';native.executor.adapter='canonical-krm-native';native.sources.native.sha='d'.repeat(40);
  assert.equal(validateReleaseData(sealReleaseData(native)).kind,'NATIVE_SUCCESSOR');
  await f.admit();await f.apply();f.accept();await f.finish();
  await assert.rejects(()=>executeG95({...f.args,action:'rollback'}));await assert.rejects(()=>precheckG95(f.args));assert.equal(f.counters.deploy,1);
});
test('A15 cancellation stale cleanup and supervisor competitor never revoke a live owner or replay',async t=>{
  for(const processStatus of ['ALIVE','UNKNOWN'])assert.equal(staleRecovery({ownerMatches:true,fenceMatches:true,processStatus,hasIntent:false,hasLease:true}),'REJECT');
  assert.equal(staleRecovery({ownerMatches:true,fenceMatches:true,processStatus:'DEAD',hasIntent:true,hasLease:true}),'RETAIN_LEASE_RECONCILE_OR_RECOVER');
  assert.equal(staleRecovery({ownerMatches:true,fenceMatches:true,processStatus:'DEAD',hasIntent:false,hasLease:false}),'ARCHIVE_ABANDONED_PREFLIGHT');
  const f=await fixture(t);await f.admit();f.adapter.cut=s=>{if(s==='web-intent')writeNew(at(f.root,'.local/ro-stack/dashboard-deploy.lock'),{owner:'watchdog'});};
  await assert.rejects(f.apply,/COMPETING/);assert.equal(f.counters.deploy,0);
});
test('A16 partial MariaDB DDL cannot claim rollback; incompatible old code is rejected',async t=>{
  const f=await fixture(t),d=body(f.m.release_data);d.database.old_code_compatible=false;
  assert.throws(()=>validateReleaseData(sealReleaseData(d)),/DB_POLICY/);
  assert.equal(recoveryDecision({phase:'apply',intent:true,observed:'PARTIAL_DDL',dbCompatible:false}),'RECOVERY_REQUIRED');
  f.adapter.sql=async()=>({pass:true});await assert.rejects(f.admit,/SQL/);assert.equal(f.counters.deploy,0);
});
test('A17 process fault simulation never reports host restart or power-loss proof',async t=>{
  assert.deepEqual(durabilityEvidence({processKill:true}),{process_kill:'PASS',host_restart:'NOT_VERIFIED',power_loss:'NOT_VERIFIED'});
  const f=await fixture(t);assert.throws(()=>preflightRelease({...f.snapshot()}));
  await assert.rejects(()=>executeG95({...f.args,testMode:false}),/CANONICAL_PRODUCTION_REQUIRED|SOURCE_ONLY/);
});
