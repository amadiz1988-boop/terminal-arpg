import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {executeG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,reference,writeNew,assertFiles,webOverlayReferences,verifyReference,verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const put=(f,s)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
async function fixture(t){
  const f=failedClosureFixture(t),state=read(at(f.root,STATE));
  state.deployment_disposition='PROMOTED';state.current_asset_git_sha=f.b.release.asset_sha;state.last_deploy_receipt_sha256=f.pins.productReceipt;
  f.write(f.root,STATE,state);f.pins.state=hash(at(f.root,STATE));await f.close();
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'g95-stage-'));t.after(()=>fs.rmSync(stage,{recursive:true,force:true}));
  const owner='G95_ISOLATED_OWNER',transactionId='G95_ISOLATED_TX';
  for(const name of ['index.html','styles.css','ro-ui-kit.css'])put(at(f.root,'ops/ro-stack/dashboard/'+name),'accepted '+name);
  const paths=[...G95.replaced,'ops/ro-stack/dashboard/styles.css','ops/ro-stack/dashboard/ro-ui-kit.css','ops/ro-stack/dashboard/assets/retained.bin'];
  const baseRows=paths.map(p=>({path:p,sha256:hash(at(f.root,p)),source_class:p.endsWith('.bin')?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE'}));
  const b={state:read(at(f.root,STATE)),state_sha256:hash(at(f.root,STATE)),product:{transaction_id:f.pins.productId,fence:12,web_sha:'c8232daf',final_receipt:{path:state.last_deploy_receipt,sha256:f.pins.productReceipt}},
    current_fence:13,failed_closure:{transaction_id:f.pins.transaction,receipt:read(at(f.tx,'journal.json')).failed_closure,terminal_receipt:read(at(f.tx,'journal.json')).terminal_receipt},
    baseline:baseRows,native:f.b.native,config:f.b.config,sql:f.b.sql,absent:[],release:f.b.release,history:[]};
  // This fixture substitutes external I/O only. Admission, canonical SQL shape,
  // failed closure, leases, receipts, CAS, dispatch and resume all run unchanged.
  b.release.native_sha='5b8c789e1192d24ccfa75b1fb390116493210735';b.release.asset_sha='591f755faef9cc235c2d4d5f009ca072dbcbf7e9';
  const files=[...baseRows,...G95.added.map(p=>({path:p,source_class:'GIT_SOURCE'}))].map(r=>{
    const bytes=G95.paths.includes(r.path)?Buffer.from('new '+r.path):fs.readFileSync(at(f.root,r.path));put(at(stage,r.path),bytes);
    return {...r,relative_path:r.path,sha256:sha(bytes),candidate_sha256:sha(bytes),size:bytes.length,
      production_preimage:r.sha256?'PRESENT':'ABSENT',production_preimage_sha256:r.sha256||null};
  });
  const m={schema_version:'web-complete-v1',promotion_mode:G95.mode,candidate_id:'G95_TEST',candidate_commit:G95.sha,web_git_sha:G95.sha,
    candidate_native_commit:b.release.native_sha,candidate_root:stage,source_root:stage,production_root:f.root,
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:G95.ref.slice(11),generated_at:'2026-09-30T00:00:00Z',
    asset_release:'existing',asset_package_sha256:'a'.repeat(64),asset_manifest_sha256:'b'.repeat(64),files,file_count:files.length,
    total_payload_bytes:files.reduce((n,r)=>n+r.size,0),removed_files:[],web_only_governance:{schema_version:G95.schema,
      owner_task_id:owner,transaction_id:transactionId,product_predecessor:b.product.transaction_id,product_fence:12,current_fence:13,
      native_sha:b.release.native_sha,asset_sha:b.release.asset_sha,native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  const manifestFile=at(stage,'manifest.json');m.manifest_digest=manifestDigest(m);f.write(stage,'manifest.json',m);
  b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,m[k]]));
  put(at(stage,'browser.log'),'observed isolated candidate controls');
  const testsFile=f.write(stage,'tests.json',{schema_version:'g95-source-browser-tests-v1',web_sha:G95.sha,owner_task_id:owner,pass:true,
    source_test_count:55,protected_login_select:'PASS',desktop:{pass:true,browser_observed:true,control_count:36},mobile:{pass:true,browser_observed:true,control_count:36},
    evidence:[{path:at(stage,'browser.log'),sha256:hash(at(stage,'browser.log'))}]});
  const counters={deploy:0},adapter={...f.adapter,closurePins:f.pins,baseline:async()=>structuredClone(b),sources:()=>({source:{sha:G95.sha},tooling:{sha:'a'.repeat(40)}}),
    closure:()=>({post_deploy_import_closure:true}),ownership:()=>true};
  const args={root:f.root,owner,transactionId,testMode:true,adapter,manifestFile,manifestSha256:hash(manifestFile),testsFile,testsSha256:hash(testsFile),execute:true};
  adapter.deploy=async (intent,rollback=false)=>{
    g95PayloadGate({...args,phase:rollback?'rollback':'web'});
    if(rollback){
      counters.rollback=(counters.rollback||0)+1;
      for(const r of files.filter(r=>G95.paths.includes(r.path))){
        assert.equal(hash(at(f.root,r.path)),r.sha256);
        if(r.production_preimage==='ABSENT')fs.unlinkSync(at(f.root,r.path));
        else put(at(f.root,r.path),fs.readFileSync(at(f.root,intent.run_root+'/backup/'+r.path)));
      }
      f.write(f.root,intent.run_root+'/rollback-receipt.json',{mode:'ROLLBACK',result:'PREIMAGE_RESTORED',final_state:'ORIGINAL_PREIMAGE',rollback_performed:true,
        manifest_sha256:hash(manifestFile),candidate_commit:G95.sha,health_after:true,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),files_changed:G95.paths});return;
    }
    counters.deploy++;
    for(const r of files.filter(r=>G95.paths.includes(r.path))){if(r.production_preimage!=='ABSENT')put(at(f.root,intent.run_root+'/backup/'+r.path),fs.readFileSync(at(f.root,r.path)));put(at(f.root,r.path),fs.readFileSync(at(stage,r.path)));}
    const l=read(at(f.root,KRM_LEASE));
    f.write(f.root,intent.receipt_path,{mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:true,
      owner_task_id:owner,transaction_id:transactionId,lease_id:l.lease_id,fencing_generation:l.fencing_generation,
      manifest_sha256:hash(manifestFile),candidate_commit:G95.sha,web_git_sha:G95.sha,native_git_sha:b.release.native_sha,
      health_after:true,rollback_performed:false,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),
      files_changed:G95.paths,files:files.filter(r=>G95.paths.includes(r.path)).map(r=>({path:r.path,candidate_sha256:r.sha256,
        production_preimage_sha256:r.production_preimage==='ABSENT'?'ABSENT':r.production_preimage_sha256}))});
  };
  const admit=async()=>{const output=at(stage,'admission.json');await executeG95({...args,action:'admit',output});args.admissionFile=output;args.admissionSha256=hash(output);};
  const apply=()=>executeG95({...args,action:'apply'}),resume=()=>executeG95({...args,action:'resume'});
  const accept=()=>{args.acceptanceFile=f.write(stage,'acceptance.json',{schema_version:'g95-live-acceptance-v1',transaction_id:transactionId,owner_task_id:owner,
    web_sha:G95.sha,manifest_sha256:hash(manifestFile),pass:true,console_errors:0,protected_login_select:'PASS',
    desktop:{pass:true,browser_observed:true,control_count:36},mobile:{pass:true,browser_observed:true,control_count:36},
    evidence:[{path:at(stage,'browser.log'),sha256:hash(at(stage,'browser.log'))}]});args.acceptanceSha256=hash(args.acceptanceFile);};
  return {...f,b,m,args,adapter,counters,stage,admit,apply,resume,accept,finish:()=>executeG95({...args,action:'finalize'}),newTx:at(f.root,'.local/ro-stack/krm-transactions/'+transactionId)};
}
test('read-only admission, one Web apply, duplicate resume, finalize and duplicate finalize',async t=>{
  const f=await fixture(t),before=hash(at(f.root,STATE)),pids=structuredClone(f.runtime.pids);
  await f.admit();assert.equal(hash(at(f.root,STATE)),before);assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));
  assert.equal((await f.apply()).result,'APPLIED');assert.equal((await f.resume()).replayed,false);f.accept();
  const r=await f.finish();assert.equal(r.result,'FINALIZED');assert.equal((await f.finish()).result,'FINALIZED');
  assert.equal(f.counters.deploy,1);assert.deepEqual(f.runtime.pids,pids);assertFiles(f.root,[...f.b.native,...f.b.config]);
  assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));assert.ok(!fs.existsSync(at(f.root,KRM_PENDING)));assert.equal(read(at(f.root,STATE)).fencing_generation,14);
});
for(const step of ['plan','lease','krm-successor.pending.json','state','journal.json','web-intent','web-receipt','applied'])test('resume after '+step+' does not replay completed Web',async t=>{
  const f=await fixture(t);await f.admit();let used=false;f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.apply,/POWER_CUT/);assert.ok(used);await f.resume();assert.equal(f.counters.deploy,1);
});
for(const step of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json'])test('finalize resumes durable prefix '+step,async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();let used=false;
  f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.finish,/POWER_CUT/);assert.ok(used);assert.equal((await f.finish()).result,'FINALIZED');assert.equal(f.counters.deploy,1);
});
test('unknown Web attempt never replayed',async t=>{const f=await fixture(t);await f.admit();f.adapter.deploy=()=>{throw Error('INTERRUPTED');};await assert.rejects(f.apply,/INTERRUPTED/);await assert.rejects(f.resume,/AMBIGUOUS/);assert.equal(f.counters.deploy,0);});
for(const [name,change] of [
  ['wrong owner',f=>f.args.owner='foreign'],['stale fence',f=>f.write(f.root,STATE,{...f.b.state,fencing_generation:12})],
  ['foreign active lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'foreign'})],
  ['changed failed closure hash',f=>fs.appendFileSync(at(f.tx,'failed-closure/receipt.json'),' ')],
  ['Native binary drift',f=>fs.appendFileSync(at(f.root,f.b.native[0].path),'drift')],
  ['Native restart',f=>f.runtime.processes.map.started_at='2026-09-30T23:00:00Z'],
  ['SQL unknown',f=>f.adapter.sql=async()=>({pass:true})],
  ['candidate byte drift',f=>fs.appendFileSync(at(f.stage,G95.added[0]),'drift')],
  ['unhealthy runtime',f=>f.runtime.pass=false]
])test(name+' fails before Web mutation',async t=>{const f=await fixture(t);await f.admit();change(f);await assert.rejects(f.apply);assert.equal(f.counters.deploy,0);});
test('direct underlying gate requires canonical executor dispatch',async t=>{const f=await fixture(t);await f.admit();assert.throws(()=>g95PayloadGate({...f.args,phase:'web'}));assert.equal(f.counters.deploy,0);});
test('missing actual Browser acceptance fails closed while retaining lease',async t=>{const f=await fixture(t);await f.admit();await f.apply();await assert.rejects(f.finish);assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');});
test('governed rollback restores six ABSENT additions once and retains recovery hold',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();
  for(let n=0;n<2;n++)assert.equal((await executeG95({...f.args,action:'rollback'})).result,'ROLLBACK_RESTORED');
  assert.equal(f.counters.deploy,1);assert.equal(f.counters.rollback,1);assertFiles(f.root,f.b.baseline);
  for(const p of G95.added)assert.ok(!fs.existsSync(at(f.root,p)));assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
  await assert.rejects(f.resume,/JOURNAL_STATE/);
});
test('binary Hub history is hash verified without JSON parsing',async t=>{
  const f=await fixture(t),p='.local/ro-stack/krm-transactions/HISTORY/bundle/hub-package/db/import/map_cache.dat';
  put(at(f.root,p),Buffer.from([255,0,1,254]));f.b.history.push(reference(f.root,at(f.root,p)));
  await f.admit();assert.equal(f.counters.deploy,0);
});
for(const [name,change] of [
  ['foreign lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'other'})],
  ['early pending removal',f=>fs.unlinkSync(at(f.root,KRM_PENDING))],
  ['forged terminal Native identity',f=>{const p=read(at(f.newTx,'terminal.intent.json'));p.state.current_native_git_sha='forged';f.write(f.newTx,'terminal.intent.json',p);}]
])test('terminal prefix rejects '+name+' before further metadata writes',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();f.adapter.cut=s=>{if(s==='terminal-intent')throw Error('CUT');};
  await assert.rejects(f.finish,/CUT/);f.adapter.cut=()=>{};change(f);await assert.rejects(f.finish);
  assert.ok(!fs.existsSync(at(f.newTx,'final-receipt.json')));
});
async function promoted(t){const f=await fixture(t);await f.admit();await f.apply();f.accept();await f.finish();
  const o=webOverlayReferences(f.root,f.args.transactionId);
  const options={spec:{final_receipt_sha256:f.pins.productReceipt,web_overlays:[{transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}]},
    overlays:[o],base:f.pins.productId,baseFence:12,baseRelease:f.b.release,baseFiles:f.b.baseline,
    load:r=>verifyReference(f.root,r),closureOptions:{testMode:true,pins:f.pins}};
  return {...f,o,options};}
test('successful G95 overlay carries complete S16 failed-fence proof and six additions into next baseline',async t=>{
  const f=await promoted(t),chain=verifyWebOverlayChain(f.options);
  assert.equal(chain.last.fence,14);assert.equal(chain.last.web_sha,G95.sha);assert.equal(chain.files.length,f.b.baseline.length+6);
  for(const r of f.m.files)assert.equal(chain.files.find(x=>x.path===r.path).sha256,r.sha256);
  // Offline sealed copies preserve both raw hashes and original logical paths.
  const copies=new Map();for(const ref of [f.o.final_receipt,f.o.closed,f.o.lease_released,f.o.dashboard_receipt,f.o.complete_manifest,...f.o.consumed_failed_evidence]){
    const p='sealed/'+ref.path;put(at(f.stage,p),fs.readFileSync(at(f.root,ref.path)));copies.set(ref.path,{path:p,sha256:ref.sha256,original_path:ref.path});}
  const overlay={...f.o,...Object.fromEntries(['final_receipt','closed','lease_released','dashboard_receipt','complete_manifest'].map(k=>[k,copies.get(f.o[k].path)])),
    consumed_failed_evidence:f.o.consumed_failed_evidence.map(r=>copies.get(r.path))};
  assert.equal(verifyWebOverlayChain({...f.options,overlays:[overlay],load:r=>verifyReference(f.stage,r)}).last.fence,14);
});
for(const [name,change] of [
  ['missing failed receipt',f=>f.o.consumed_failed_evidence.pop()],
  ['wrong failed receipt hash',f=>f.o.consumed_failed_evidence[0].sha256='f'.repeat(64)],
  ['wrong complete manifest hash',f=>f.o.complete_manifest.sha256='f'.repeat(64)],
  ['wrong dashboard receipt hash',f=>fs.appendFileSync(at(f.root,f.o.dashboard_receipt.path),' ')],
  ['stale predecessor fence',f=>f.options.baseFence=11]
])test('future baseline rejects '+name,async t=>{const f=await promoted(t);change(f);assert.throws(()=>verifyWebOverlayChain(f.options));});
