import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fixture} from './krm-release-data-fixture.mjs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {closeG95FailedTransaction} from '../krm-g95-failed-closure.mjs';
import {executeG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {precheckPostapplyClosure,closePostapply,verifyPostapplyTerminal,readMetadata,diffPostapplyProof,postapplyProofSemanticEqual} from '../krm-g95-postapply-closure.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket} from '../krm-g95-failed-closure.mjs';
import {STATE,at,hash,read,reference,verifyReference,assertCompositeState} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
const semanticSample=()=>({transaction_id:'tx',owner_task_id:'owner',lease_id:'lease',fencing_generation:15,
  product_predecessor:'product',plan:{path:'plan',sha256:'hash'},rollback_receipt:{path:'rollback',sha256:'hash'},
  tooling:{sha:'tool',publication:{sha256:'pub'}},health:{native:{map:{pid:11,started_at:'fixed'}},
  sql:[{state:'AFTER',evidence:{path:'sql-a',sha256:'hash-a',table:'a',reasons:[],information_schema:[{name:'column-a',ordinal:1}],measured_at:'2026-10-01T00:00:00.000Z'}},
       {state:'AFTER',evidence:{path:'sql-b',sha256:'hash-b',table:'b',reasons:[],information_schema:[],measured_at:'2026-10-01T00:00:00.000Z'}}]}});
test('structured diff lists every typed path deterministically without erasing raw observations',()=>{
  const a=semanticSample(),b=structuredClone(a);b.health.sql[0].evidence.measured_at='2026-10-01T00:00:01.000Z';b.health.sql[1].evidence.table='foreign';b.owner_task_id='foreign';
  const rows=diffPostapplyProof(a,b);
  assert.deepEqual(rows.map(r=>r.PATH),['health.sql[0].evidence.measured_at','health.sql[1].evidence.table','owner_task_id']);
  assert.equal(rows[0].CLASSIFICATION,'VOLATILE_OBSERVATION');assert.equal(rows[1].CLASSIFICATION,'EXACT_REQUIRED');
  assert.deepEqual(rows[0].VALUE_TYPE,{old:'string',new:'string'});assert.equal(rows[0].OLD_VALUE,a.health.sql[0].evidence.measured_at);assert.equal(rows[0].NEW_VALUE,b.health.sql[0].evidence.measured_at);
  assert.deepEqual(diffPostapplyProof(a,b),rows);assert.equal(postapplyProofSemanticEqual(a,b),false);
});
test('only exact SQL observation timestamps differ: old comparator rejects, bounded comparator accepts',()=>{
  const a=semanticSample(),b=structuredClone(a);for(const r of b.health.sql)r.evidence.measured_at='2026-10-01T00:00:01.000Z';
  assert.notEqual(JSON.stringify(a),JSON.stringify(b));assert.equal(postapplyProofSemanticEqual(a,b),true);assert.equal(diffPostapplyProof(a,b).length,2);
});
for(const [name,mutate]of [
 ['SQL state',p=>p.health.sql[0].state='BEFORE'],
 ['schema row',p=>p.health.sql[0].evidence.information_schema[0].name='other'],
 ['schema row order',p=>p.health.sql[0].evidence.information_schema.reverse().push({name:'extra'})],
 ['reasons',p=>p.health.sql[0].evidence.reasons.push('drift')],
 ['SQL path',p=>p.health.sql[0].evidence.path='other'],
 ['SQL hash',p=>p.health.sql[0].evidence.sha256='other'],
 ['SQL table',p=>p.health.sql[0].evidence.table='other'],
 ['SQL index order',p=>p.health.sql.reverse()],
 ['SQL row deletion',p=>p.health.sql.pop()],
 ['SQL row addition',p=>p.health.sql.push(structuredClone(p.health.sql[0]))],
 ['native',p=>p.health.native.map.pid++],
 ['native timestamp',p=>p.health.native.map.started_at='changed'],
 ['product',p=>p.product_predecessor='other'],
 ['receipt',p=>p.rollback_receipt.sha256='other'],
 ['owner',p=>p.owner_task_id='other'],['lease',p=>p.lease_id='other'],['fence',p=>p.fencing_generation++],
 ['transaction',p=>p.transaction_id='other'],['plan',p=>p.plan.path='other'],['tooling',p=>p.tooling.sha='other'],
 ['publication',p=>p.tooling.publication.sha256='other'],
 ['unknown timestamp',p=>p.measured_at='new'],
 ['nested timestamp',p=>p.health.sql[0].evidence.information_schema[0].measured_at='new'],
 ['lookalike dot key',p=>p['health.sql[0].evidence.measured_at']='new'],
 ['missing allowed timestamp',p=>delete p.health.sql[0].evidence.measured_at],
 ['type changed timestamp',p=>p.health.sql[0].evidence.measured_at=null]
 ,['invalid timestamp',p=>p.health.sql[0].evidence.measured_at='invalid']
 ,['prototype-named extra field',p=>p.toString='unexpected']
])test('semantic rejects '+name,()=>{const a=semanticSample(),b=structuredClone(a);mutate(b);assert.equal(postapplyProofSemanticEqual(a,b),false);assert.ok(diffPostapplyProof(a,b).some(r=>r.CLASSIFICATION==='EXACT_REQUIRED'));});
const comparisonDirs=f=>fs.readdirSync(f.stage).filter(n=>n.startsWith('postapply-comparison-')).map(n=>at(f.stage,n));
function tickingSql(f){let tick=Date.now();f.closeArgs.adapter.sql=async()=>f.classifications.map(r=>({...structuredClone(r),evidence:{...structuredClone(r.evidence),measured_at:new Date(++tick).toISOString()}}));}
test('precheck then real delay and fresh timestamp passes close with both exact raw proofs retained',async t=>{
  const f=await setup(t);tickingSql(f);const proof=await precheckPostapplyClosure(f.closeArgs);
  const raw=Buffer.from(JSON.stringify(proof,null,4)+'\r\n');fs.writeFileSync(f.closeArgs.proofFile,raw);f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);
  await new Promise(r=>setTimeout(r,15));await f.close();
  const dir=comparisonDirs(f)[0],record=read(at(dir,'comparison.json')),receipt=read(at(f.tx,'failed-closure/receipt.json'));
  assert.deepEqual(fs.readFileSync(at(dir,'approved.json')),raw);assert.equal(hash(at(dir,'approved.json')).toLowerCase(),record.approved.sha256);
  assert.equal(hash(at(dir,'fresh.json')).toLowerCase(),record.fresh.sha256);assert.notEqual(record.approved.sha256,record.fresh.sha256);
  assert.deepEqual(Buffer.from(receipt.proof_comparison.approved.raw_base64,'base64'),raw);
  assert.deepEqual(Buffer.from(receipt.proof_comparison.fresh.raw_base64,'base64'),fs.readFileSync(at(dir,'fresh.json')));
  assert.equal(record.differences.length,f.classifications.length);assert.ok(record.differences.every(r=>r.CLASSIFICATION==='VOLATILE_OBSERVATION'));
  if(process.env.G95_POSTAPPLY_TEST_EVIDENCE_DIR){
    const out=process.env.G95_POSTAPPLY_TEST_EVIDENCE_DIR;fs.mkdirSync(out,{recursive:true});
    for(const n of ['approved.json','fresh.json','comparison.json'])fs.copyFileSync(at(dir,n),at(out,n));
    fs.writeFileSync(at(out,'scope.json'),JSON.stringify({scope:'ISOLATED_FIXTURE_NOT_LIVE',result:'PASS',raw_equal:false,semantic_equal:true}));
  }
});
test('unknown schema diff writes full raw pair and structured rejection before any durable intent',async t=>{
  const f=await setup(t),sql=structuredClone(f.classifications);sql[0].evidence.information_schema.push({unknown:'drift'});
  f.closeArgs.adapter.sql=async()=>sql;
  await assert.rejects(f.close(),/POST_PROOF_SEMANTIC_CHANGED EXTRA_DIFF_PATHS=.*health.sql\[0\]/);
  const record=read(at(comparisonDirs(f)[0],'comparison.json'));
  assert.ok(record.differences.some(r=>r.PATH.includes('information_schema')));assert.ok(record.approved.raw_base64&&record.fresh.raw_base64);
  assert.equal(fs.existsSync(at(f.tx,'failed-closure/intent.json')),false);assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('timestamp-changing durable resume '+point,async t=>{
  const f=await setup(t);tickingSql(f);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  const original=fs.readFileSync(at(f.tx,'failed-closure/intent.json'));delete f.closeArgs.afterDurable;
  await f.close();assert.deepEqual(fs.readFileSync(at(f.tx,'failed-closure/intent.json')),original);
  assert.equal(comparisonDirs(f).length,2);assert.equal((await f.close()).result,'FAILED_CLOSED');
});
test('resume rejects unknown extra diff and preserves existing CAS prefix',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  const sql=structuredClone(f.classifications);sql[0].evidence.table+='-other';f.closeArgs.adapter.sql=async()=>sql;
  await assert.rejects(f.close(),/POST_PROOF_SEMANTIC_CHANGED/);assert.equal(fs.existsSync(at(f.tx,'failed-closure/receipt.json')),false);
});
test('resume rejects replacement approved raw bytes even when parsed proof is equal',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  fs.appendFileSync(f.closeArgs.proofFile,' ');f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);await assert.rejects(f.close(),/POST_APPROVED_PROOF_CHANGED/);
});
test('raw proof tampering inside interrupted durable intent is rejected',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  const p=read(at(f.tx,'failed-closure/intent.json'));p.receipt.proof_comparison.approved.raw_base64=Buffer.from('{}').toString('base64');f.write(f.tx,'failed-closure/intent.json',p);
  await assert.rejects(f.close(),/POST_RAW_PROOF_HASH_CHANGED/);
});
test('old exact8de reproduces timestamp rejection and legacy terminal remains verifiable',async t=>{
  const f=await setup(t),old=spawnSync('git',['show','8de270298537ff56745703f0b5bd8d0bebbd63ec:ops/ro-stack/krm-g95-postapply-closure.mjs'],{encoding:'utf8',windowsHide:true});
  assert.equal(old.status,0,old.stderr);
  const source=old.stdout.replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL('../'+p.slice(2),import.meta.url).href));
  const file=at(f.stage,'exact8de-closure.mjs');fs.writeFileSync(file,source);const legacy=await import(pathToFileURL(file));
  const originalSql=f.closeArgs.adapter.sql;tickingSql(f);await assert.rejects(legacy.closePostapply(f.closeArgs,{lock:lockExecutor}),/POST_PRECHECK_CHANGED/);
  f.closeArgs.adapter.sql=originalSql;
  await legacy.closePostapply(f.closeArgs,{lock:lockExecutor});
  assert.equal(verifyPostapplyTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}).result,'FAILED_ROLLED_BACK');
});
async function withFence14(t,profile){
  const saved={...profile};Object.assign(profile,G95);delete profile.release_id;
  const f=await webFixture(t,profile);await f.admit();f.adapter.cut=n=>{if(n==='journal.json')throw Error('PREDISPATCH_CUT')};await assert.rejects(f.apply(),/PREDISPATCH_CUT/);delete f.adapter.cut;
  const tx=f.newTx,j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json')),processes={actors:[],dashboard:[{pid:123}],mariadb:[{pid:456}],openkore:[]};
  const failure=f.write(f.stage,'prior-failure.json',{result:'STOP_RECOVER',error:'fetch failed'}),health=f.write(f.stage,'prior-health.json',{processes});
  const pins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:14,tooling:a.source.tooling.sha,ui:a.source.source.sha,
    ...Object.fromEntries(['journal','plan','admission','manifest'].map(n=>[n,hash(at(tx,n==='plan'?'web-only-plan.json':n+'.json'))])),state:hash(at(f.root,STATE)),lease:hash(at(f.root,KRM_LEASE)),pending:hash(at(f.root,KRM_PENDING)),failure:{path:failure,sha256:hash(failure)},health:{path:health,sha256:hash(health)}};
  await closeG95FailedTransaction({root:f.root,owner:pins.owner,transactionId:pins.transaction,testMode:true,pins,adapter:{...f.adapter,processes:()=>processes},execute:true},{lock:lockExecutor});
  const terminal=read(at(tx,'journal.json'));f.b.state=read(at(f.root,STATE));f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=14;
  f.b.failed_closure={transaction_id:pins.transaction,receipt:terminal.failed_closure,terminal_receipt:terminal.terminal_receipt};
  f.b.transaction={transaction_id:pins.transaction,status:'FAILED_CLOSED',revision:2,fence:14,receipt_sha256:terminal.terminal_receipt.sha256};
  f.adapter.historyOptions={testMode:true,pins:f.adapter.closurePins,g95Pins:pins};
  Object.assign(profile,saved);f.m.promotion_mode=profile.mode;f.m.web_only_governance.schema_version=profile.schema;
  return f;
}
async function setup(t,real=false,prior=false){
  const f=await fixture(t,prior?withFence14:webFixture);
  if(real){
    for(const r of f.m.files.filter(r=>f.profile.paths.includes(r.path))){const content=r.path.endsWith('.html')?'<!doctype html><p>isolated</p>':r.path.endsWith('.css')?'body {color:blue}':'export const isolated = 1;';
      fs.writeFileSync(at(f.stage,r.path),content);r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=Buffer.byteLength(content);}
    f.configure('V2_PS_ROLLBACK',f.profile.sha);
    for(const [i,n]of ['login','char','map'].entries()){f.runtime.pids[n]=11+i;f.runtime.processes[n].pid=11+i;f.runtime.native_port_owners[n]=[11+i];}
    f.adapter.deploy=async(intent,rollback)=>{
      g95PayloadGate({...f.args,phase:rollback?'rollback':'web'});
      const args=['-NoProfile','-File',fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url)),'-TestMode','-Manifest',f.args.manifestFile,'-ProductionRoot',f.root,'-OwnerTaskId',f.args.owner,'-V2TestRunRoot',at(f.root,intent.run_root),rollback?'-Rollback':'-Deploy'];
      if(rollback)args.push('-ReceiptPath',at(f.root,intent.receipt_path));
      const result=spawnSync('powershell.exe',args,{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:60000});assert.equal(result.status,0,result.stdout+result.stderr);
    };
  }
  await f.admit();await f.apply();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json'));
  const intent=read(at(tx,'web.intent.json')),d=read(at(f.root,intent.receipt_path));
  const md={sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32};
  if(!real){const rows=f.m.release_data.changes.filter(r=>r.before_sha256!==null).map(r=>{
    const file=f.write(f.root,intent.run_root+'/backup/'+r.path+'.metadata.json',md);return {path:r.path,sha256:hash(file)};
  });
  const mi=f.write(f.root,intent.run_root+'/rollback-metadata.json',{files:rows});d.rollback_metadata_sha256=hash(mi);f.write(f.root,intent.receipt_path,d);
  j.stages.web=reference(f.root,at(f.root,intent.receipt_path));f.write(tx,'journal.json',j);}
  const pins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:j.lease.fencing_generation,tooling:a.source.tooling.sha,ui:a.source.source.sha,
    admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:hash(at(f.root,intent.receipt_path))};
  const failure=f.write(f.stage,'browser-fail.json',{pass:false,consoleErrors:[{status:401}]});pins.failure={path:failure,sha256:hash(failure)};
  await executeG95({...f.args,action:'rollback'});
  if(!real){const rb=read(at(f.root,intent.run_root+'/rollback-receipt.json'));rb.files=d.files;f.write(f.root,intent.run_root+'/rollback-receipt.json',rb);
    const jr=read(at(tx,'journal.json'));jr.rollback=reference(f.root,at(f.root,intent.run_root+'/rollback-receipt.json'));f.write(tx,'journal.json',jr);}
  const args={root:f.root,transactionId:pins.transaction,owner:pins.owner,testMode:true,pins,execute:true,
    adapter:{...f.adapter,metadata:real?readMetadata:()=>md,historyOptions:{pins:f.adapter.closurePins,...f.adapter.historyOptions}}};
  const proof=await precheckPostapplyClosure(args);args.proofFile=f.write(f.stage,'post-proof.json',proof);args.proofSha256=hash(args.proofFile);
  return {...f,tx,pins,closeArgs:args,close:()=>closePostapply(args,{lock:lockExecutor})};
}
test('rollback terminal preserves product and consumed fence, releases once, verifies predecessor',async t=>{
  const f=await setup(t),before=read(at(f.root,STATE));assert.equal((await f.close()).result,'FAILED_CLOSED');
  const s=read(at(f.root,STATE));assert.equal(s.current_deploy_id,before.current_deploy_id);assert.equal(s.current_web_git_sha,before.current_web_git_sha);
  assert.equal(s.fencing_generation,f.pins.fence);assert.equal(s.pending_krm_transaction,null);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal((await f.close()).disposition,'FAILED_ROLLED_BACK');
  const options={testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  assert.equal(verifyFailedClosureTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),options).consumed_fence_count,2);
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);
  assert.equal(verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),options).result,'FAILED_ROLLED_BACK');
  const last={...f.b.product,web_sha:s.current_web_git_sha};
  assert.equal(assertCompositeState(f.root,s,{chain:{last},baseRelease:{native_sha:s.current_native_git_sha,asset_sha:s.current_asset_git_sha},closureOptions:options}).next_fence,f.pins.fence+1);
  f.b.state=s;f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=f.pins.fence;
  const closed=read(at(f.tx,'journal.json'));
  f.b.failed_closure={transaction_id:f.pins.transaction,receipt:closed.failed_closure,terminal_receipt:closed.terminal_receipt};
  f.b.transaction={transaction_id:f.pins.transaction,status:'FAILED_CLOSED',revision:4,fence:f.pins.fence,receipt_sha256:closed.terminal_receipt.sha256};
  f.adapter.historyOptions=options;f.configure('V2_CORRECTIVE','b'.repeat(40));await f.admit();
  assert.equal(read(f.args.admissionFile).scope.next_fence,f.pins.fence+1);
  assert.equal(read(f.args.admissionFile).baseline.product.transaction_id,before.current_deploy_id);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('durable crash/resume '+point,async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('ISOLATED_CRASH')};await assert.rejects(f.close(),/ISOLATED_CRASH/);
  delete f.closeArgs.afterDurable;assert.equal((await f.close()).result,'FAILED_CLOSED');
});
for(const [name,mutate]of [
  ['owner',f=>f.closeArgs.owner='foreign'],['transaction',f=>f.closeArgs.transactionId='foreign'],
  ['lease',f=>{const l=read(at(f.root,KRM_LEASE));l.lease_id='foreign';f.write(f.root,KRM_LEASE,l)}],
  ['fence',f=>{const s=read(at(f.root,STATE));s.fencing_generation++;f.write(f.root,STATE,s)}],
  ['missing rollback',f=>fs.unlinkSync(at(f.root,read(at(f.tx,'journal.json')).rollback.path))],
  ['apply hash',f=>f.pins.applyReceipt='f'.repeat(64)],['admission hash',f=>f.pins.admission='f'.repeat(64)],
  ['plan',f=>f.write(f.tx,'web-only-plan.json',{})],['unverified status',f=>{const j=read(at(f.tx,'journal.json'));j.status='APPLIED';f.write(f.tx,'journal.json',j)}],
  ['unknown receipt',f=>f.write(f.tx,'surprise-receipt.json',{})],
  ['restored drift',f=>fs.writeFileSync(at(f.root,f.profile.replaced[0]),'foreign')],
  ['native drift',f=>fs.writeFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'foreign')],
  ['missing backup',f=>fs.unlinkSync(at(f.root,read(at(f.tx,'web.intent.json')).run_root+'/backup/'+f.profile.replaced[0]))],
  ['metadata drift',f=>f.closeArgs.adapter.metadata=()=>({})],['health',f=>f.closeArgs.adapter.web=async()=>({ok:false})],
  ['competing executor',f=>f.write(f.tx,'executor.lock.json',{pid:process.pid,transaction_id:f.pins.transaction})],
  ['foreign lock',f=>f.write(f.root,'.local/ro-stack/dashboard-deploy.lock',{})],
  ['no execute',f=>f.closeArgs.execute=false],['proof hash',f=>f.closeArgs.proofSha256='f'.repeat(64)]
])test('reject '+name,async t=>{const f=await setup(t);mutate(f);await assert.rejects(f.close());assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));});
test('wrong order and terminal tampering fail closed',async t=>{const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close());delete f.closeArgs.afterDurable;
  fs.unlinkSync(at(f.root,KRM_PENDING));await assert.rejects(f.close(),/CAS_PREFIX/);
});
test('real canonical PowerShell restores preimages and ACL metadata then terminal release and fresh admission',async t=>{
  const f=await setup(t,true,true);assert.equal(f.pins.fence,15);await f.close();const s=read(at(f.root,STATE)),j=read(at(f.tx,'journal.json'));
  f.b.state=s;f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=f.pins.fence;
  f.b.failed_closure={transaction_id:f.pins.transaction,receipt:j.failed_closure,terminal_receipt:j.terminal_receipt};
  f.b.transaction={transaction_id:f.pins.transaction,status:'FAILED_CLOSED',revision:4,fence:f.pins.fence,receipt_sha256:j.terminal_receipt.sha256};
  f.adapter.historyOptions={...f.adapter.historyOptions,testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  const packet=failedClosurePacket(f.root,f.pins.transaction,f.adapter.historyOptions);
  assert.equal(verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),f.adapter.historyOptions).consumed_fence_count,3);
  f.configure('V2_PS_CORRECTIVE','b'.repeat(40));await f.admit();
  assert.equal(read(f.args.admissionFile).scope.next_fence,f.pins.fence+1);
  assert.equal(read(f.args.admissionFile).baseline.product.transaction_id,s.current_deploy_id);
});
test('disk write failure retains ownership and resumes exact CAS prefix',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close());delete f.closeArgs.afterDurable;
  const original=fs.openSync;fs.openSync=(p,...args)=>{if(String(p).endsWith('failed-closure/receipt.json')||String(p).endsWith('failed-closure\\receipt.json'))throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});return original(p,...args)};
  try{await assert.rejects(f.close(),/ENOSPC/);assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));}finally{fs.openSync=original;}
  await f.close();
});
test('real process exit resumes canonical abandoned lock without replay',async t=>{
  const f=await setup(t),payload=f.write(f.stage,'child-close.json',{...f.closeArgs,adapter:null,runtime:f.runtime,sql:f.classifications,historyOptions:f.closeArgs.adapter.historyOptions});
  const code=`import fs from 'node:fs';import {closePostapply} from ${JSON.stringify(new URL('../krm-g95-postapply-closure.mjs',import.meta.url).href)};import {lockExecutor} from ${JSON.stringify(new URL('../krm-release-executor.mjs',import.meta.url).href)};
    const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));p.adapter={snapshot:async()=>p.runtime,sql:async()=>p.sql,web:async()=>({ok:true}),metadata:()=>({sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32}),historyOptions:p.historyOptions};
    p.afterDurable=n=>{if(n==='state')process.exit(73)};await closePostapply(p,{lock:lockExecutor});`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code,payload],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(child.status,73,child.stderr);
  assert.ok(fs.existsSync(at(f.tx,'executor.lock.json')));await f.close();
  assert.ok(fs.readdirSync(f.tx).some(p=>/^abandoned-lock-/.test(p)));assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
test('history rejects tampered receipt and missing dispatch packet',async t=>{
  const f=await setup(t);await f.close();const options={testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);
  assert.throws(()=>verifyFailedClosurePacket(packet.filter(r=>!r.path.endsWith('/rollback.dispatch.json')),r=>verifyReference(f.root,r),options));
  f.write(f.tx,'failed-closure/receipt.json',{});assert.throws(()=>verifyPostapplyTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}));
});
