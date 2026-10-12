import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {CF970 as p,CF970_SCHEMA,CF970_PATHS,validateCF970Continuation,cf970ReleaseFromSealed,assertCF970RetainedTooling} from '../krm-hunt-cf970-continuation.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {recoveryFixture} from './test-krm-g95-postapply-closure.mjs';
import {at,hash,read,atomic,reference,STATE,stagesFor,adoptsStage} from '../krm-executor-contract.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {effectivePredecessorInventoryHash} from '../krm-rollover-admission.mjs';
import {KRM_LEASE} from '../krm-successor-contract.mjs';
import {spawnSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {sealReleaseData,dataHash,bytesHash} from '../krm-release-data.mjs';
import {AUTHORITY_PATH} from '../krm-v2-authority.mjs';
test('CF970 continuation binds exact producer, executor, admission, diff and actions',()=>{
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{bundle_sha256:p.bundle_sha256,executor_exact_sha:p.producer},executor:{sha256:p.fingerprint}};
  const entry={status:'ACTIVE',owner_task_id:p.owner,manifest_digest:d.digest,product_version:p.transaction_id};
  const old={schema_version:'authority-v2',status:'ACTIVE',repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',tooling_sha:p.producer,executor_fingerprint:p.fingerprint,release_admissions:{[p.transaction_id]:entry}};
  const x={schema_version:CF970_SCHEMA,original:p,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...CF970_PATHS].sort(),diff_sha256:'C'.repeat(64)};
  const authority={...old,tooling_sha:x.executor_sha,executor_fingerprint:x.fingerprint,release_admissions:{[p.transaction_id]:{...entry,executor_continuation:x}}};
  const facts={head:x.executor_sha,remote_tooling_sha:x.executor_sha,repository:old.repository,clean:true,fingerprint:x.fingerprint,cf970_changed_paths:x.changed_paths,cf970_diff_sha256:x.diff_sha256,cf970_original_authority_bytes:JSON.stringify(old)};
  for(const action of ['admit','apply','health','acceptance','finalize'])assert.deepEqual(validateCF970Continuation(d,authority,facts,action),x);
  for(const action of ['abort','resume','recover-web','close-failed'])assert.throws(()=>validateCF970Continuation(d,authority,facts,action),/ACTION/);
  for(const mutate of [a=>a.release_admissions[p.transaction_id].executor_continuation.original.bundle_sha256='F'.repeat(64),a=>a.executor_fingerprint='F'.repeat(64),a=>a.release_admissions[p.transaction_id].manifest_digest='F'.repeat(64),a=>a.release_admissions[p.transaction_id].executor_continuation.changed_paths.pop(),a=>a.release_admissions[p.transaction_id].executor_continuation.diff_sha256='F'.repeat(64)]){
    const a=structuredClone(authority);mutate(a);assert.throws(()=>validateCF970Continuation(d,a,facts,'apply'));
  }
  for(const mutate of [f=>f.clean=false,f=>f.head=p.producer,f=>f.remote_tooling_sha=p.producer,f=>f.cf970_original_authority_bytes=JSON.stringify({...old,tooling_sha:x.executor_sha})]){
    const f=structuredClone(facts);mutate(f);assert.throws(()=>validateCF970Continuation(d,authority,f,'apply'));
  }
});
test('real rollover safely reenters a failure-only directory through health and finalize',async t=>{
  const f=await rolloverFixture({terminal:true});t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});}});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),failure=at(tx,'failures/retained-first-handoff.json');
  fs.mkdirSync(path.dirname(failure),{recursive:true});fs.writeFileSync(failure,JSON.stringify({transaction_id:f.opts.transactionId,bundle_sha256:f.opts.bundleSha256,error:'KRM_TERMINAL_FAILED_FENCE_CONTEXT'}));
  const before=hash(failure);assert.equal(fs.existsSync(at(tx,'journal.json')),false);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(hash(failure),before);assert.equal(read(at(tx,'journal.json')).lease.fencing_generation,(f.oldJournal.lease.fencing_generation??0)+1);
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');assert.equal(hash(failure),before);
});
test('CF970 original sealed producer reconstructs the exact immutable cutover', {skip:!process.env.G124_CF970_BUNDLE},()=>{
  const b=JSON.parse(fs.readFileSync(process.env.G124_CF970_BUNDLE)),base=path.dirname(process.env.G124_CF970_BUNDLE),producer=JSON.parse(fs.readFileSync(at(base,b.producer_binding.release.path)));
  assert.equal(cf970ReleaseFromSealed(b,p.bundle_sha256,producer).digest,p.release_digest);
  const source='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline',files=b.executor_tooling.map(r=>r.path);
  assert.equal(assertCF970RetainedTooling(b,files,r=>hash(at(source,r))),true);
  assert.throws(()=>assertCF970RetainedTooling(b,files,r=>r===b.abort_tooling[0].path?'F'.repeat(64):hash(at(source,r))),/RETAINED_TOOLING/);
  assert.throws(()=>cf970ReleaseFromSealed({...b,owner_task_id:'foreign'},p.bundle_sha256,producer),/BUNDLE/);
});
test('actual rollover authenticates retained failed closure with zero overlays and preserved failure-only evidence',async t=>{
  const r=await recoveryFixture(t);await r.close();
  const f=await rolloverFixture({terminal:true,initialFence:30});t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});}});
  const transactions='.local/ro-stack/krm-transactions/';
  for(const id of new Set([r.pins.transaction,r.pins.product,r.adapter.closurePins.transaction])){
    const from=at(r.root,transactions+id);if(fs.existsSync(from))fs.cpSync(from,at(f.root,transactions+id),{recursive:true,errorOnExist:true,force:false});
  }
  const dashboard='.local/ro-stack/dashboard/deploy-receipts';fs.cpSync(at(r.root,dashboard),at(f.root,dashboard),{recursive:true,errorOnExist:true,force:false});
  const marker=read(at(r.root,STATE)).last_failed_transaction_closure;
  const old=read(at(f.oldTx,'bundle/bundle.json')),j=read(at(f.oldTx,'journal.json'));
  atomic(at(f.oldTx,'bundle/'+old.baseline.path),read(at(r.root,STATE)));old.baseline=reference(at(f.oldTx,'bundle'),at(f.oldTx,'bundle/'+old.baseline.path));old.baseline_sha256=old.baseline.sha256;
  atomic(at(f.oldTx,'bundle/bundle.json'),old);const bh=hash(at(f.oldTx,'bundle/bundle.json'));
  j.bundle_sha256=bh;j.lease.bundle_sha256=bh;j.fencing_generation=j.lease.fencing_generation=30;
  for(const [stage,ref]of Object.entries(j.stages)){
    const value=read(at(f.root,ref.path));value.bundle_sha256=bh;value.fencing_generation=30;
    if(value.actual.receipt){const payload=read(at(f.root,value.actual.receipt.path));payload.bundle_sha256=bh;atomic(at(f.root,value.actual.receipt.path),payload);value.actual.receipt=reference(f.root,at(f.root,value.actual.receipt.path));}
    atomic(at(f.root,ref.path),value);j.stages[stage]=reference(f.root,at(f.root,ref.path));
  }
  const frFile=at(f.oldTx,'final-receipt.json'),fr=read(frFile);fr.bundle_sha256=bh;fr.fencing_generation=30;fr.bundle=reference(f.root,at(f.oldTx,'bundle/bundle.json'));fr.stages=j.stages;
  atomic(frFile,fr);j.final_receipt=reference(f.root,frFile);atomic(at(f.oldTx,'journal.json'),j);
  for(const [name,key]of [['closed.json','receipt'],['lease-released.json','terminal_receipt']]){const file=at(f.oldTx,name),value=read(file);value.bundle_sha256=bh;value.fencing_generation=30;value[key]=j.final_receipt;atomic(file,value);}
  const state=read(at(f.root,STATE));state.last_failed_transaction_closure=marker;state.last_deploy_receipt_sha256=j.final_receipt.sha256;
  state.latest_deployment_transaction_state={transaction_id:j.transaction_id,status:'FINALIZED',fence:j.lease.fencing_generation,revision:j.revision,receipt_sha256:j.final_receipt.sha256};atomic(at(f.root,STATE),state);
  const b=f.successorBundle,dir=f.successorRoot,pred=b.predecessor;
  const rebind=ref=>{const source=at(f.root,ref.original_path),target=at(dir,ref.path);fs.copyFileSync(source,target);return {...ref,sha256:hash(source)};};
  pred.bundle_sha256=bh;pred.journal=rebind(pred.journal);pred.state=rebind(pred.state);pred.history=pred.history.map(rebind);
  pred.terminal=Object.fromEntries(Object.entries(pred.terminal).map(([k,v])=>[k,rebind(v)]));
  const spec=KRM.rollover.predecessor;spec.bundle_sha256=bh;spec.journal_sha256=pred.journal.sha256;spec.final_receipt_sha256=pred.terminal.final_receipt.sha256;
  const raw=ref=>ref?{path:ref.original_path,sha256:ref.sha256}:null;
  const proof=read(at(dir,b.preflight.path));proof.predecessor={...proof.predecessor,bundle_sha256:bh,journal:raw(pred.journal),state:raw(pred.state),history:pred.history.map(raw),terminal:Object.fromEntries(Object.entries(pred.terminal).map(([k,v])=>[k,raw(v)]))};
  b.rollback.predecessor_bundle_sha256=bh;b.rollback.previous_receipt=raw(pred.journal);proof.rollback_plan=b.rollback;
  atomic(at(dir,b.baseline.path),state);b.baseline=reference(dir,at(dir,b.baseline.path));b.baseline_sha256=b.baseline.sha256;
  atomic(at(dir,b.preflight.path),proof);b.preflight=reference(dir,at(dir,b.preflight.path));f.reseal();
  const tx=at(f.root,transactions+f.opts.transactionId),failure=at(tx,'failures/first.json');fs.mkdirSync(path.dirname(failure),{recursive:true});fs.writeFileSync(failure,'retained original handoff refusal');const before=hash(failure);
  const args={...f.opts,closurePins:r.adapter.closurePins,closureAdapter:{postPins:r.pins}};
  assert.equal((await executeKrm({...args,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(read(at(tx,'journal.json')).lease.fencing_generation,31);assert.equal(hash(failure),before);
  assert.equal((await executeKrm({...args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...args,action:'finalize',...f.acceptance()})).result,'FINALIZED');assert.equal(hash(failure),before);
});

// Rebind only immutable CF970 fixture pins in four exact modules. The true
// finalize/context/receipt consumers and Git provenance reconstruction run
// unchanged; real CF970 pins are separately exercised against its live receipt.
async function cf970Finalizer(t){
  const f=await rolloverFixture({terminal:true,initialFence:0});
  t.diagnostic(JSON.stringify({fixture_created:f.base}));
  t.after(()=>{try{f.restoreSpec();}finally{assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);
    const total=dir=>fs.readdirSync(dir,{withFileTypes:true}).reduce((n,r)=>n+(r.isDirectory()?total(at(dir,r.name)):fs.statSync(at(dir,r.name)).size),0),bytes=total(f.base);
    fs.rmSync(f.base,{recursive:true});assert.equal(fs.existsSync(f.base),false);t.diagnostic(JSON.stringify({fixture_path:f.base,bytes_before_cleanup:bytes,exists_after:false}));}});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),b=f.successorBundle;
  const inventory=[...b.files,...b.native].map(r=>({path:r.path,sha256:r.sha256,size:fs.statSync(at(f.successorRoot,r.source)).size,source_class:r.source_class||'NATIVE_BINARY'}));
  const old=read(at(f.oldTx,'bundle/bundle.json')),oldReceipt=read(at(f.oldTx,'final-receipt.json'));
  const product={deploy_id:f.oldOpts.transactionId,fence:oldReceipt.fencing_generation??0,receipt_sha256:hash(at(f.oldTx,'final-receipt.json')),inventory_sha256:effectivePredecessorInventoryHash(old.files),native_sha:old.release.native_sha,asset_sha:old.release.asset_sha};
  const d=sealReleaseData({schema_version:'krm-release-data-v2',release_id:f.opts.transactionId,owner_task_id:f.opts.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:'krm-fixed-executor-v2',sha256:p.fingerprint,adapter:'canonical-krm-native'},
    sources:{web:{repository:KRM.web.repository,ref:KRM.web.release_ref,sha:KRM.web.accepted_source_sha},native:{repository:KRM.native.repository,ref:KRM.native.release_ref,sha:KRM.native.accepted_source_sha},assets:{repository:'https://github.com/'+KRM.assets.repository+'.git',ref:KRM.assets.release_ref,sha:KRM.assets.git_sha}},
    predecessor:{product,transaction:{transaction_id:product.deploy_id,fence:product.fence,revision:f.oldJournal.revision,status:'FINALIZED',receipt_sha256:product.receipt_sha256}},inventory,
    changes:[...b.files,...b.native].map(r=>({path:r.path,operation:r.preimage_sha256===null?'ADD':'REPLACE',before_sha256:r.preimage_sha256,after_sha256:r.sha256})),
    private_assets:{manifest_sha256:KRM.assets.manifest_sha256,package_sha256:KRM.assets.package_sha256,required_paths:b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
    database:{policy:'RETAIN',schema_before:'c'.repeat(64),schema_after:'c'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'cf970-finalizer-fixture',executor_exact_sha:p.producer,sql_identity:dataHash(b.sql),config_identity:dataHash(b.config),web_overlay_chain:[],mutation_scope:[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),bundle_sha256:f.opts.bundleSha256,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(b.rollback)}}});
  const releaseFile=at(f.base,'release-data.json');atomic(releaseFile,d);
  await executeKrm({...f.opts,action:'rollover',releaseFile,releaseSha256:hash(releaseFile)});const calls=structuredClone(f.calls);
  const saved=Object.fromEntries(['GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_INDEX_FILE'].map(k=>[k,process.env[k]]));
  const objects=at(f.base,'authority-objects');fs.mkdirSync(objects);process.env.GIT_OBJECT_DIRECTORY=objects;
  process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES=[saved.GIT_OBJECT_DIRECTORY,saved.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(';');process.env.GIT_INDEX_FILE=at(f.base,'authority.index');
  t.after(()=>{for(const [k,v]of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;});
  const root=fileURLToPath(new URL('../../..',import.meta.url)),git=(args,input)=>{const r=spawnSync('git',['-C',root,...args],{input,windowsHide:true,maxBuffer:4*1024*1024});assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
  const commit=(value,parent)=>{git(['read-tree',parent]);const blob=git(['hash-object','-w','--stdin'],JSON.stringify(value)+'\n').toString().trim();git(['update-index','--add','--cacheinfo','100644',blob,AUTHORITY_PATH]);return git(['commit-tree',git(['write-tree']).toString().trim(),'-p',parent,'-m','isolated CF970 provenance authority']).toString().trim();};
  const original=JSON.parse(git(['show',p.authority_sha+':'+AUTHORITY_PATH]));original.release_admissions[d.release_id]={status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version};
  const pins={...p,transaction_id:d.release_id,owner:d.owner_task_id,bundle_sha256:f.opts.bundleSha256.toUpperCase(),release_digest:d.digest,authority_sha:commit(original,p.authority_sha)};
  const sha='7c524c378f711cda6b71d320abbeb71c51ecdf52',fp='9703FACFF2F3F1560FA306C6E31839E778195EB768880803A1476B731042A914';
  const x={schema_version:CF970_SCHEMA,original:pins,executor_sha:sha,fingerprint:fp,changed_paths:[...CF970_PATHS].sort(),diff_sha256:bytesHash(git(['diff','--binary','--no-ext-diff',p.producer,sha]))};
  const a={...original,tooling_sha:sha,executor_fingerprint:fp,release_admissions:{...original.release_admissions,[d.release_id]:{...original.release_admissions[d.release_id],executor_continuation:x}}},authoritySha=commit(a,pins.authority_sha);
  const identity={executor_sha:sha,executor_fingerprint:fp,authority_sha:authoritySha,authority_file_sha256:bytesHash(git(['show',authoritySha+':'+AUTHORITY_PATH])),cf970_continuation:x};
  const selected=new Set(['krm-release-executor.mjs','krm-executor-contract.mjs','krm-v2-authority.mjs','krm-hunt-cf970-continuation.mjs'].map(n=>pathToFileURL(at(root,'ops/ro-stack/'+n)).href)),query='?cf970-fixture='+path.basename(f.base);
  const hooks=registerHooks({resolve(s,c,next){const r=next(s,c),url=r.url.split('?')[0];return selected.has(url)?{...r,url:url+query}:r;},load(url,c,next){const r=next(url,c);if(url===pathToFileURL(at(root,'ops/ro-stack/krm-hunt-cf970-continuation.mjs')).href+query)return {...r,source:String(r.source).replace(/export const CF970=Object.freeze\(\{[\s\S]*?\}\);/,'export const CF970=Object.freeze('+JSON.stringify(pins)+');')};return r;}});
  t.after(()=>hooks.deregister());const engine=await import(pathToFileURL(at(root,'ops/ro-stack/krm-release-executor.mjs')).href+query);
  const args={...f.opts,adapterFactory:ctx=>{ctx.executionAuthority=identity;return f.opts.adapterFactory(ctx);}};
  const accepted=f.acceptance(),dir=path.dirname(accepted.acceptanceFile),acceptance=read(accepted.acceptanceFile);
  for(const viewport of ['desktop','mobile'])fs.writeFileSync(at(dir,viewport+'.png'),'isolated viewport '+viewport);
  atomic(at(dir,'browser.json'),{pass:true,transaction_id:d.release_id,release:f.bundle.release,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.png'))},mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.png'))}});
  atomic(at(dir,'user_visual.json'),{pass:false,observed:false,transaction_id:d.release_id,release:f.bundle.release,status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'});
  for(const key of ['browser','user_visual'])acceptance.gates[key]={pass:key==='browser',evidence:reference(dir,at(dir,key+'.json'))};atomic(accepted.acceptanceFile,acceptance);accepted.acceptanceSha256=hash(accepted.acceptanceFile);
  return {f,tx,d,a,identity,args,accepted,calls,execute:engine.executeKrm};
}
test('CF970 provenance actual NOTIFICATION_ONLY finalize verifies Git authority and releases lease',async t=>{
  const x=await cf970Finalizer(t);assert.equal((await x.execute({...x.args,action:'finalize',...x.accepted})).result,'FINALIZED');
  const r=read(at(x.tx,'final-receipt.json'));assert.equal(r.verifier_provenance.continuation,null);assert.equal(r.verifier_provenance.executor_sha,x.identity.executor_sha);
  assert.equal(r.live_acceptance_results.user_visual.disposition,'NOTIFICATION_ONLY');assert.deepEqual(x.f.calls,x.calls);assert.equal(read(at(x.f.root,STATE)).deployment_lease,'RELEASED');
});
test('CF970 provenance actual finalize resumes retained receipt without replay or rewriting',async t=>{
  const x=await cf970Finalizer(t);await assert.rejects(x.execute({...x.args,action:'finalize',...x.accepted,afterDurable:async point=>{if(point==='final-receipt')throw Error('ISOLATED_RECEIPT_PREFIX_STOP');}}),/ISOLATED_RECEIPT_PREFIX_STOP/);
  const file=at(x.tx,'final-receipt.json'),bytes=fs.readFileSync(file),before=hash(file);assert.equal(read(at(x.tx,'journal.json')).status,'APPLIED');
  for(const edit of [r=>r.transaction_id='foreign',r=>r.owner_task_id='foreign',r=>r.lease_id='foreign',r=>r.fencing_generation=999,
    r=>r.bundle.sha256='0'.repeat(64),r=>r.verifier_provenance.authority_sha='0'.repeat(40),r=>r.verifier_provenance.authority_file_sha256='0'.repeat(64),
    r=>r.verifier_provenance.executor_sha='0'.repeat(40),r=>r.verifier_provenance.fingerprint='0'.repeat(64)]){
    const r=JSON.parse(bytes);edit(r);atomic(file,r);try{await assert.rejects(x.execute({...x.args,action:'finalize',...x.accepted}));assert.equal(fs.existsSync(at(x.tx,'closed.json')),false);}
    finally{fs.writeFileSync(file,bytes);}
  }
  assert.equal((await x.execute({...x.args,action:'finalize',...x.accepted})).result,'FINALIZED');assert.equal(hash(file),before);assert.deepEqual(x.f.calls,x.calls);
  assert.equal(read(at(x.tx,'journal.json')).status,'FINALIZED');assert.equal(fs.existsSync(at(x.f.root,KRM_LEASE)),false);
});
