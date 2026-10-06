import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {execFileSync,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {bytesHash,dataHash} from '../krm-release-data.mjs';
import {materializationIdentity,validationEvidence,validationDependencyClosure,validationFixtureSource,incrementalValidation,writePhaseEvidence,phaseResumePlan,classifyExecutor,
  verifyRecoveryContract,completeDeadLockRecovery,verifyTerminalResume,profileValidation} from '../krm-accelerator-evidence.mjs';
import {runnerStatus,validateRunnerTask,prepareSessionRun,verifyRunnerDependency,discoverSessionRuns} from '../krm-session-runner.mjs';
import {deploymentMonitor,canonicalPhaseResume} from '../krm-live-state-collector.mjs';
import {browserAcceptanceDoctor} from '../krm-browser-doctor.mjs';
import {STATE,transactionPath} from '../krm-executor-contract.mjs';
import {KRM_LEASE} from '../krm-successor-contract.mjs';
import {runtimeClosure} from '../manifest-runtime-closure.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const h=s=>bytesHash(Buffer.from(s)),hash=p=>bytesHash(fs.readFileSync(p));
function temp(t){const parent=fs.realpathSync.native(os.tmpdir()),d=fs.mkdtempSync(path.join(parent,'g104-hardening-'));t.after(()=>{
  assert.equal(path.dirname(fs.realpathSync.native(d)),parent);assert.match(path.basename(d),/^g104-hardening-/);
  try {fs.rmSync(d,{recursive:true});} catch(error) {
    const size=p=>fs.lstatSync(p).isDirectory()?fs.readdirSync(p).reduce((n,s)=>n+size(path.join(p,s)),0):fs.lstatSync(p).size;
    let bytes='UNKNOWN';try {bytes=size(d);} catch {}
    console.error(JSON.stringify({fixture_cleanup:'FAIL',path:d,bytes,owner:'G8L-104'}));throw error;
  }
});return d;}
function write(p,v){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');return {path:p,sha256:hash(p)};}
const current=()=>({source_sha:'a'.repeat(40),executor_fingerprint:h('executor'),authority_semantic_identity:h('authority'),environment_identity:h('environment'),materialization_identity:h('materialization'),file_hashes:{'web.css':h('css'),'native.cpp':h('native'),'auth.json':h('auth')}});
const testDefinition=(test_id,p,depends_on=[])=>({test_id,graph_complete:true,dependency_closure:[p],fixture_version:'g104-replay-v1',depends_on});

test('P1 Acorn entry imports metadata monitor without parser and closure stays fail closed',t=>{
  const d=temp(t),state=write(path.join(d,STATE),{current_deploy_id:'P1_FIXTURE',fencing_generation:18}),
    journal=write(path.join(transactionPath(d,'P1_FIXTURE'),'journal.json'),{status:'FAILED',revision:2});
  const before=[state,journal].map(r=>hash(r.path)),env={...process.env};
  for(const k of Object.keys(env))if(k.toLowerCase()==='node_path')delete env[k];
  const monitor=new URL('../krm-live-state-collector.mjs',import.meta.url).href,
    closure=new URL('../manifest-runtime-closure.mjs',import.meta.url).href;
  const code=`import assert from 'node:assert/strict';import {createRequire} from 'node:module';
    const require=createRequire(${JSON.stringify(closure)});
    assert.throws(()=>require.resolve('acorn'),e=>e.code==='MODULE_NOT_FOUND');
    const {deploymentMonitor}=await import(${JSON.stringify(monitor)});
    const m=deploymentMonitor(${JSON.stringify(d)},{runDirectories:[],now:'2026-10-04T00:00:00Z'});
    assert.equal(m.read_only,true);assert.equal(m.transaction.id,'P1_FIXTURE');
    assert.equal(m.transaction.status,'FAILED');assert.equal(m.transaction.success_claim,false);
    assert.equal(m.product_success,false);assert.deepEqual(m.runners,[]);
    const {runtimeClosure}=await import(${JSON.stringify(closure)});
    assert.throws(()=>runtimeClosure({files:[]},${JSON.stringify(d)},${JSON.stringify(d)},true),
      e=>e.code==='MODULE_NOT_FOUND'&&e.message.includes('acorn'));
    console.log(JSON.stringify({metadata_projection:'PASS',missing_parser_closure:'FAIL_CLOSED',production_read:false}));`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],
    {cwd:root,env,windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:32768});
  assert.equal(child.status,0,child.stderr);assert.equal(child.error,undefined);
  assert.equal(JSON.parse(child.stdout).metadata_projection,'PASS');
  assert.deepEqual([state,journal].map(r=>hash(r.path)),before);
});

test('runtimeClosure parser retains AST syntax import export and path gates',async t=>{
  for(const mode of ['valid','syntax','missing module','missing export','path escape'])await t.test(mode,st=>{
    const d=temp(st),base='ops/ro-stack/dashboard/',entry=base+'fixture-entry.mjs',dependency=base+'fixture-dep.mjs';
    fs.mkdirSync(path.join(d,base),{recursive:true});
    fs.writeFileSync(path.join(d,entry),'import {value} from "./fixture-dep.mjs"; export const ready=value;');
    fs.writeFileSync(path.join(d,dependency),'export const value=1;');
    if(mode==='syntax')fs.writeFileSync(path.join(d,entry),'export const =');
    if(mode==='missing module')fs.rmSync(path.join(d,dependency));
    if(mode==='missing export')fs.writeFileSync(path.join(d,dependency),'export const other=1;');
    if(mode==='path escape')fs.writeFileSync(path.join(d,entry),'import "../../../../outside.mjs";');
    const result=runtimeClosure({files:[{path:entry},{path:dependency}]},d,d,true);
    if(mode==='valid')assert.equal(result.runtime_delivery_closure,true);
    else {assert.equal(result.runtime_delivery_closure,false);
      const expected={syntax:'PARSE_FAILED','missing module':'FILE_MISSING','missing export':'EXPORT_MISSING','path escape':'CLOSURE_PATH_ESCAPE'}[mode];
      assert.ok(result.errors.some(e=>e.includes(expected)),JSON.stringify(result.errors));}
  });
});
function reuseFixture(t){const d=temp(t),c=current(),tests=[testDefinition('browser','web.css',['materialization_identity']),testDefinition('native','native.cpp',['executor_fingerprint']),testDefinition('governance','auth.json',['authority_semantic_identity'])];
  const receipts=tests.map(q=>({...write(path.join(d,q.test_id+'.json'),validationEvidence({test:q,current:c,result:'PASS'})),test_id:q.test_id}));return {d,c,tests,receipts};}
test('cross-SHA reuse binds actual receipt bytes and complete dependency closure',t=>{const f=reuseFixture(t);f.c.source_sha='b'.repeat(40);assert.deepEqual(incrementalValidation({current:f.c,...f}).REUSE,['browser','native','governance']);});
for(const [label,p,expected] of [['CSS-only','web.css',['browser']],['Native-only','native.cpp',['native']],['authority file','auth.json',['governance']]])test('test impact '+label,t=>{const f=reuseFixture(t);f.c.file_hashes[p]=h('changed');assert.deepEqual(incrementalValidation({current:f.c,...f}).RERUN,expected);});
for(const key of ['fixture_version','graph_complete','dependency_closure'])test('unknown '+key+' reruns',t=>{const f=reuseFixture(t);delete f.tests[0][key];assert.deepEqual(incrementalValidation({current:f.c,...f}).RERUN,['browser']);});
test('authority semantic metadata only invalidates declaring tests',t=>{const f=reuseFixture(t);f.c.authority_semantic_identity=h('new');assert.deepEqual(incrementalValidation({current:f.c,...f}).RERUN,['governance']);});
test('materialization byte change invalidates declaring Browser proof',t=>{const f=reuseFixture(t);f.c.materialization_identity=h('new materialized bytes');assert.deepEqual(incrementalValidation({current:f.c,...f}).RERUN,['browser']);});
test('altered receipt cannot be reused',t=>{const f=reuseFixture(t);fs.appendFileSync(f.receipts[0].path,' ');assert.deepEqual(incrementalValidation({current:f.c,...f}).INVALIDATED_RECEIPTS,['browser']);});

test('dependency roots normalize exact root path and hash into evidence',()=>{
  const c=current(),q=testDefinition('roots','web.css');
  q.dependency_closure=[{root:'CANONICAL_TOOLING',path:'web.css',sha256:h('tool').toLowerCase()},'web.css'];
  const rows=validationEvidence({test:q,current:c,result:'PASS'}).dependencies.closure;
  assert.deepEqual(rows,[{root:'CANONICAL_TOOLING',path:'web.css',sha256:h('tool')},
    {root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css')}]);
});
for(const [label,row,code] of [
  ['unknown root',{root:'OTHER',path:'web.css',sha256:h('css')},/DEPENDENCY_ROOT/],
  ['missing root',{path:'web.css',sha256:h('css')},/DEPENDENCY_SHAPE/],
  ['undefined root',{root:undefined,path:'web.css',sha256:h('css')},/DEPENDENCY_ROOT/],
  ['extra field',{root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css'),fallback:true},/DEPENDENCY_SHAPE/],
  ['bad hash',{root:'CANONICAL_TOOLING',path:'web.css',sha256:'bad'},/DEPENDENCY_HASH_UNKNOWN/],
  ['traversal',{root:'CANONICAL_TOOLING',path:'../web.css',sha256:h('css')},/PATH_INVALID/],
  ['absolute path',{root:'CANONICAL_TOOLING',path:'C:/web.css',sha256:h('css')},/PATH_INVALID/]
])test('dependency roots reject '+label,()=>{
  const q=testDefinition('roots','web.css');q.dependency_closure=[row];
  assert.throws(()=>validationEvidence({test:q,current:current(),result:'PASS'}),code);
});
test('dependency roots changed tooling hash invalidates reuse',t=>{
  const d=temp(t),c=current(),q=testDefinition('tooling','auth.json');
  q.dependency_closure=[{root:'CANONICAL_TOOLING',path:'auth.json',sha256:h('auth')}];
  const ref=write(path.join(d,'receipt.json'),validationEvidence({test:q,current:c,result:'PASS'}));
  const input={current:c,tests:[q],receipts:[{test_id:q.test_id,...ref}]};
  assert.deepEqual(incrementalValidation(input).REUSE,['tooling']);
  q.dependency_closure[0].sha256=h('changed tooling');
  const r=incrementalValidation(input);assert.deepEqual(r.RERUN,['tooling']);assert.deepEqual(r.INVALIDATED_RECEIPTS,['tooling']);
  assert.equal(hash(ref.path),ref.sha256);
});
test('dependency roots changing only root invalidates same-path same-byte receipt',t=>{
  const d=temp(t),c=current(),q=testDefinition('roots','web.css');
  q.dependency_closure=[{root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css')}];
  const ref=write(path.join(d,'receipt.json'),validationEvidence({test:q,current:c,result:'PASS'}));
  q.dependency_closure[0].root='CANONICAL_TOOLING';
  assert.deepEqual(incrementalValidation({current:c,tests:[q],receipts:[{test_id:q.test_id,...ref}]}).RERUN,['roots']);
});
test('dependency roots legacy string equals explicit Product only',t=>{
  const f=reuseFixture(t),q=f.tests[0];
  assert.deepEqual(validationDependencyClosure(q,f.c),[{root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css')}]);
  q.dependency_closure=[{root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css')}];
  assert.deepEqual(incrementalValidation({current:f.c,...f}).REUSE,['browser','native','governance']);
});
test('dependency roots reject case-colliding rows within one root',()=>{
  const q=testDefinition('roots','web.css');q.dependency_closure=[
    {root:'CANONICAL_TOOLING',path:'same.js',sha256:h('one')},
    {root:'CANONICAL_TOOLING',path:'SAME.js',sha256:h('two')}];
  assert.throws(()=>validationDependencyClosure(q,current()),/DEPENDENCY_DUPLICATE/);
});

const fixtureSource=()=>({schema_version:'krm-fixture-source-v1',source_sha:'a'.repeat(40),
  files:[{path:'ops/ro-stack/tests/test-product.mjs',sha256:h('executed fixture')}]});
function fixtureSourceTest(){const q=testDefinition('fixture-source','web.css');q.fixture_source=fixtureSource();q.fixture_version=dataHash(q.fixture_source.files);return q;}
test('fixture source binds exact test source separately from two-root runtime closure',()=>{
  const q=fixtureSourceTest(),v=validationEvidence({test:q,current:current(),result:'PASS'});
  assert.deepEqual(v.dependencies.fixture_source,q.fixture_source);
  assert.deepEqual(v.dependencies.closure,[{root:'PRODUCT_CANDIDATE',path:'web.css',sha256:h('css')}]);
});
for(const [label,mutate,code] of [
  ['bad SHA',q=>q.fixture_source.source_sha='bad',/FIXTURE_SOURCE_SHA/],
  ['directory',q=>q.fixture_source.directory='C:/untrusted',/FIXTURE_SOURCE_SHAPE/],
  ['third root',q=>q.fixture_source.root='TEST_SOURCE',/FIXTURE_SOURCE_SHAPE/],
  ['runtime module',q=>q.fixture_source.files[0].path='ops/ro-stack/dashboard.mjs',/FIXTURE_SOURCE_PATH/],
  ['traversal',q=>q.fixture_source.files[0].path='ops/ro-stack/tests/../test-product.mjs',/PATH_INVALID/],
  ['bad hash',q=>q.fixture_source.files[0].sha256='bad',/FIXTURE_SOURCE_HASH/],
  ['changed path',q=>q.fixture_source.files[0].path='ops/ro-stack/tests/test-other.mjs',/FIXTURE_SOURCE_VERSION/],
  ['changed bytes',q=>q.fixture_source.files[0].sha256=h('different'),/FIXTURE_SOURCE_VERSION/],
  ['extra file field',q=>q.fixture_source.files[0].root='PRODUCT_CANDIDATE',/FIXTURE_SOURCE_FILE_SHAPE/],
  ['duplicate',q=>q.fixture_source.files.push({...q.fixture_source.files[0]}),/FIXTURE_SOURCE_DUPLICATE/],
  ['payload overlap',q=>q.dependency_closure.push({root:'PRODUCT_CANDIDATE',...q.fixture_source.files[0]}),/FIXTURE_SOURCE_DEPENDENCY_OVERLAP/]
])test('fixture source rejects '+label,()=>{const q=fixtureSourceTest();mutate(q);assert.throws(()=>validationEvidence({test:q,current:current(),result:'PASS'}),code);});
for(const [label,mutate] of [
  ['SHA',q=>q.fixture_source.source_sha='b'.repeat(40)],
  ['path',q=>q.fixture_source.files[0].path='ops/ro-stack/tests/test-other.mjs'],
  ['hash',q=>q.fixture_source.files[0].sha256=h('different')]
])test('fixture source changed '+label+' invalidates immutable receipt reuse',t=>{
  const d=temp(t),c=current(),q=fixtureSourceTest(),ref=write(path.join(d,'receipt.json'),validationEvidence({test:q,current:c,result:'PASS'}));
  const input={current:c,tests:[q],receipts:[{test_id:q.test_id,...ref}]};
  assert.deepEqual(incrementalValidation(input).REUSE,[q.test_id]);
  mutate(q);q.fixture_version=dataHash(q.fixture_source.files);
  assert.deepEqual(incrementalValidation(input).RERUN,[q.test_id]);assert.equal(hash(ref.path),ref.sha256);
});
test('fixture source absence retains legacy receipt shape and verification',t=>{
  const f=reuseFixture(t),before=f.receipts.map(r=>hash(r.path));
  for(const q of f.tests){assert.equal(validationFixtureSource(q),null);assert.deepEqual(Object.keys(validationEvidence({test:q,current:f.c,result:'PASS'}).dependencies),['closure','fixture_version','identities']);}
  assert.deepEqual(incrementalValidation({current:f.c,...f}).REUSE,['browser','native','governance']);assert.deepEqual(f.receipts.map(r=>hash(r.path)),before);
});
test('resume ledger reuses valid immutable prefix only and never grants journal authority',t=>{const d=temp(t),c=current(),tuple={transaction_sha256:h('tx'),owner:'G104',lease_sha256:h('lease'),fence:18};
  const phases=['admission','seal','apply'].map(id=>({id,test:testDefinition(id,id==='apply'?'native.cpp':'web.css')})),receipts=[];let previousSha256=null;
  for(const p of phases){const r=writePhaseEvidence({file:path.join(d,p.id+'.json'),phase:p.id,tuple,test:p.test,current:c,previousSha256,result:'COMPLETE'});receipts.push(r);previousSha256=r.sha256;}
  assert.equal(phaseResumePlan({tuple,phases,receipts,current:c}).CURRENT,'COMPLETE');
  c.file_hashes['native.cpp']=h('native changed');const r=phaseResumePlan({tuple,phases,receipts,current:c});assert.equal(r.FIRST_BROKEN_TRANSITION,'apply');assert.deepEqual(r.REUSE_PHASES,['admission','seal']);assert.equal(r.authority,'EVIDENCE_ONLY_EXISTING_KRM_JOURNAL');
  assert.throws(()=>writePhaseEvidence({file:receipts[0].path,phase:'admission',tuple,test:phases[0].test,current:c,result:'COMPLETE'}),/EEXIST/);
  fs.appendFileSync(receipts[0].path,' ');assert.deepEqual(phaseResumePlan({tuple,phases,receipts,current:c}).RERUN_PHASES,['admission','seal','apply']);
});
for(const [liveness,prefix,mutationStarted,expected] of [['LIVE',[],false,'LIVE_EXECUTOR'],['UNKNOWN',[],false,'UNKNOWN_EXECUTOR_STATE'],['DEAD',[],false,'DEAD_EXECUTOR_PRE_MUTATION'],['DEAD',[],true,'DEAD_EXECUTOR_PRE_TERMINAL'],['DEAD',['receipt'],true,'DEAD_EXECUTOR_WITH_TERMINAL_PREFIX'],['DEAD',[],undefined,'UNKNOWN_EXECUTOR_STATE']])test('executor classification '+expected+' '+String(mutationStarted),()=>assert.equal(classifyExecutor({lock:{pid:123},liveness,prefix,mutationStarted}),expected));
function recovery(){const contract={schema_version:'krm-governed-recovery-v1',allowed_recovery_count:1,tuple:{transaction_id:'T',owner_task_id:'G104',lease_id:'L',fence:18},anchors:{journal:h('j'),lease:h('l')},lock:{pid:9999,sha256:h('lock')},prefix:['receipt'],next_action:'RESUME_IMMUTABLE_TERMINAL_PLAN'};
  return {contract,observed:{tuple:contract.tuple,anchors:contract.anchors,lock:contract.lock,prefix:contract.prefix,liveness:'DEAD',competing_executor:false,consumed:false,mutation_started:true}};}
test('generic governed recovery is eligibility only',()=>assert.equal(verifyRecoveryContract(recovery()).authority,'CANONICAL_CALLER_REQUIRED'));
for(const [name,mutate] of [['live',v=>v.observed.liveness='LIVE'],['unknown',v=>v.observed.liveness='UNKNOWN'],['fence',v=>v.observed.tuple={...v.observed.tuple,fence:17}],['lease',v=>v.observed.anchors={...v.observed.anchors,lease:h('new')}],['competitor',v=>v.observed.competing_executor=true],['consumed',v=>v.observed.consumed=true],['prefix',v=>v.observed.prefix=[]],['unknown mutation',v=>delete v.observed.mutation_started]])test('recovery rejects '+name,()=>{const v=recovery();mutate(v);assert.throws(()=>verifyRecoveryContract(v));});
function recoveryCommit(t){const d=temp(t),lockFile=path.join(d,'lock.json'),archiveFile=path.join(d,'archive.json'),receiptFile=path.join(d,'receipt.json');fs.writeFileSync(lockFile,'{ "pid":9999 }\r\n');return {lockFile,archiveFile,receiptFile,sha256:hash(lockFile),pid:9999,isAlive:()=>false,verifyBoundary:()=>{},receipt:a=>({archive:a})};}
test('shared stale commit preserves raw bytes before exact lock removal',t=>{const f=recoveryCommit(t),before=fs.readFileSync(f.lockFile);completeDeadLockRecovery(f);assert.deepEqual(fs.readFileSync(f.archiveFile),before);assert.ok(!fs.existsSync(f.lockFile));assert.throws(()=>completeDeadLockRecovery(f),/CONSUMED/);});
for(const stage of [1,2,3,4])test('stale recovery interruption at boundary '+stage+' never removes lock',t=>{const f=recoveryCommit(t);let n=0;f.verifyBoundary=()=>{if(++n===stage)throw Error('cut');};assert.throws(()=>completeDeadLockRecovery(f),/cut/);assert.ok(fs.existsSync(f.lockFile));});
test('stale lock changed after archive fails closed',t=>{const f=recoveryCommit(t);let n=0;f.verifyBoundary=()=>{if(++n===2)fs.appendFileSync(f.lockFile,'changed');};assert.throws(()=>completeDeadLockRecovery(f));assert.ok(fs.existsSync(f.lockFile));});
function terminal(){const tuple={transaction_id:'T',owner_task_id:'G104',lease_id:'L',fence:18},producer={executor_sha:'a'.repeat(40),authority_sha:'b'.repeat(40),fingerprint:h('old')},resumer={executor_sha:'c'.repeat(40),authority_sha:'d'.repeat(40),fingerprint:h('new')};
  const planBytes=Buffer.from(JSON.stringify({producer,receipt:{...tuple,fencing_generation:18,result:'PROMOTED'}})),contract={schema_version:'krm-immutable-terminal-resume-v1',allowed_resume_count:1,tuple,producer,resumer,plan_sha256:bytesHash(planBytes),cas_index:3,prefix:['receipt','journal','state'],stale_lock:{sha256:h('lock')}};
  return {planBytes,contract,observed:{tuple,producer,resumer,prefix:contract.prefix,cas_index:3,stale_lock:contract.stale_lock,consumed:false,current_authority_exact:true}};}
test('immutable terminal plan retains historical producer and successor resumer separately',()=>{const v=terminal(),before=Buffer.from(v.planBytes),r=verifyTerminalResume(v);assert.notDeepEqual(r.producer,r.resumer);assert.deepEqual(v.planBytes,before);});
for(const [name,mutate] of [['plan bytes',v=>v.planBytes=Buffer.concat([v.planBytes,Buffer.from(' ')])],['producer',v=>v.observed.producer={}],['resumer',v=>v.observed.resumer={}],['CAS',v=>v.observed.cas_index=2],['prefix',v=>v.observed.prefix=[]],['consumed',v=>v.observed.consumed=true],['authority',v=>v.observed.current_authority_exact=false]])test('terminal resume rejects '+name,()=>{const v=terminal();mutate(v);assert.throws(()=>verifyTerminalResume(v));});
test('immutable cache equivalence rehashes each boundary and detects changed bytes',()=>{const p=profileValidation();let b=Buffer.from('immutable'),calls=0;const ref={sha256:bytesHash(b)},fn=x=>{calls++;return {value:x.toString()};};
  const one=p.immutableSync(ref,'manifest_validation',()=>b,fn),two=p.immutableSync(ref,'manifest_validation',()=>b,fn);assert.deepEqual(one,two);assert.equal(calls,1);two.value='caller mutation';assert.equal(p.immutableSync(ref,'manifest_validation',()=>b,fn).value,'immutable');b=Buffer.from('changed');assert.throws(()=>p.immutableSync(ref,'manifest_validation',()=>b,fn),/BYTES_CHANGED/);assert.equal(p.report().production_speedup,'NOT_MEASURED');});
test('profile measures every requested operation without inventing Production speedup',async()=>{const p=profileValidation();for(const op of ['complete_file_hashing','history_reconstruction','ownership_verification','git_materialization_checks','acceptance_evidence_hashing','manifest_validation','runtime_observation','authority_reload'])await p.measure(op,()=>h(op));assert.equal(p.report().rows.length,8);assert.ok(p.report().rows.every(r=>r.elapsed_ms>=0));});

function phaseChild(t,mode,enabled){
  const d=temp(t),file=path.join(d,'stderr.jsonl'),fd=fs.openSync(file,'wx');let result;
  const code=`import {profileValidation} from ${JSON.stringify(new URL('../krm-accelerator-evidence.mjs',import.meta.url).href)};
    const p=profileValidation({phaseEvidence:${enabled}});
    try {const result=await p.phase('entry',async()=>{p.phaseSync('release_load',()=>null);
      return p.phase('predecessor_baseline',async()=>{if(${JSON.stringify(mode)}==='blocked')while(true){};
        if(${JSON.stringify(mode)}==='error')throw Error('FIXTURE_SECRET');return p.measureSync('complete_file_hashing',()=>7);});});
      console.log(JSON.stringify({result,rows:p.report().rows.length}));
    } catch(e){console.log(JSON.stringify({error:e.message}));process.exitCode=7;}`;
  try {result=spawnSync(process.execPath,['--input-type=module','-e',code],{windowsHide:true,timeout:1000,maxBuffer:16384,stdio:['ignore','pipe',fd]});fs.fsyncSync(fd);}
  finally {fs.closeSync(fd);}
  const raw=fs.readFileSync(file,'utf8'),events=raw.trim()?raw.trim().split('\n').map(JSON.parse):[];
  console.log('PHASE_CHILD_EVIDENCE='+JSON.stringify({mode,enabled,status:result.status,signal:result.signal,error:result.error?.code??null,stderr:raw,stdout:result.stdout?.toString()}));
  return {...result,raw,events};
}
for(const mode of ['success','error','blocked'])for(const enabled of [false,true])test('phase evidence real child '+mode+' enabled='+enabled,t=>{
  const r=phaseChild(t,mode,enabled);assert.ok(Buffer.byteLength(r.raw)<=16384);assert.ok(!r.raw.includes('FIXTURE_SECRET'));
  if(enabled){assert.deepEqual(r.events.map(x=>x.sequence),r.events.map((_,i)=>i+1));
    assert.ok(r.events.every((x,i)=>Number.isFinite(x.elapsed_ms)&&x.elapsed_ms>=0&&(!i||x.elapsed_ms>=r.events[i-1].elapsed_ms)));
    assert.equal(r.events[0].stage,'entry');assert.equal(r.events[0].event,'ENTER');}
  else assert.equal(r.raw,'');
  if(mode==='blocked'){assert.equal(r.error?.code,'ETIMEDOUT');assert.equal(r.status,null);
    if(enabled){assert.deepEqual(r.events.at(-1).stage,'predecessor_baseline');assert.equal(r.events.at(-1).event,'ENTER');
      assert.equal(r.events.filter(x=>x.event==='COMPLETE').at(-1).stage,'release_load');}}
  else {assert.equal(r.error,undefined);assert.equal(r.status,mode==='error'?7:0);
    assert.deepEqual(JSON.parse(r.stdout.toString()),mode==='error'?{error:'FIXTURE_SECRET'}:{result:7,rows:1});
    if(enabled)assert.equal(r.events.at(-1).event,mode==='error'?'ERROR':'COMPLETE');}
});
for(const [label,args,expected] of [['success',['--action','accelerator-certification','--delay-ms','0'],0],
  ['load failure',['--action','v2-precheck'],1]])test('phase evidence canonical CLI '+label+' preserves default stdout and exit',()=>{
  const cli=fileURLToPath(new URL('../krm-release-executor.mjs',import.meta.url)),run=extra=>spawnSync(process.execPath,[cli,...args,...extra],{windowsHide:true,timeout:1000,encoding:'utf8'});
  const off=run([]),on=run(['--phase-evidence','true']);assert.equal(off.error,undefined);assert.equal(on.error,undefined);
  assert.equal(off.status,expected);assert.equal(on.status,expected);assert.equal(on.stdout,off.stdout);assert.equal(off.stderr,'');
  const rows=on.stderr.trim().split('\n').map(JSON.parse);assert.equal(rows[0].stage,'entry');
  if(expected){assert.ok(rows.some(x=>x.stage==='release_load'&&x.event==='ERROR'));assert.ok(!rows.some(x=>x.stage==='entry_authority'));}
  console.log('PHASE_CLI_EVIDENCE='+JSON.stringify({label,status:on.status,default_stdout_identical:true,stderr:on.stderr}));
});
test('phase evidence Web context error and legacy profile shape preserve original guard',async t=>{
  const {executeG95}=await import('../krm-web-only-executor.mjs'),d=temp(t),writes=[],write=fs.writeSync;
  try {fs.writeSync=(fd,line)=>{assert.equal(fd,2);writes.push(JSON.parse(line));return Buffer.byteLength(line);};
    await assert.rejects(executeG95({root:d,testMode:true,owner:'',transactionId:'fixture',validationProfile:profileValidation({phaseEvidence:true})}),/G95_OWNER_REQUIRED/);
  } finally {fs.writeSync=write;}
  assert.deepEqual(writes.map(x=>[x.stage,x.event]),[['web_context','ENTER'],['web_context','ERROR']]);
  await assert.rejects(executeG95({root:d,testMode:true,owner:'',transactionId:'fixture',validationProfile:{measureSync:(_,fn)=>fn()}}),/G95_OWNER_REQUIRED/);
});
test('phase evidence fixed stages event cap and unavailable sink do not leak payload or change results',()=>{
  const write=fs.writeSync,lines=[];try {fs.writeSync=(fd,line)=>{assert.equal(fd,2);lines.push(line);return Buffer.byteLength(line);};
    const p=profileValidation({phaseEvidence:true});for(let i=0;i<40;i++)assert.equal(p.phaseSync('source_published',()=> 'SECRET_PAYLOAD'),'SECRET_PAYLOAD');
    assert.equal(lines.length,64);assert.ok(lines.join('').length<=16384);assert.ok(!lines.join('').includes('SECRET_PAYLOAD'));
    assert.throws(()=>p.phaseSync('SECRET_STAGE',()=>null),/PHASE_DIAGNOSTIC_STAGE_INVALID/);
    fs.writeSync=()=>{throw Error('sink unavailable');};const q=profileValidation({phaseEvidence:true}),original=Error('original');
    assert.equal(q.phaseSync('entry',()=>7),7);assert.throws(()=>q.phaseSync('release_load',()=>{throw original;}),e=>e===original);
  } finally {fs.writeSync=write;}
});
function gitFixture(t){const d=temp(t),git=(...a)=>execFileSync('git',a,{cwd:d,windowsHide:true,stdio:['ignore','pipe','pipe']});git('init','-q');git('config','user.email','fixture@invalid');git('config','user.name','G104 fixture');git('config','core.autocrlf','true');for(const p of ['one.mjs','two.ps1'])fs.writeFileSync(path.join(d,p),'first\nsecond\n');git('add','--','one.mjs','two.ps1');git('commit','-qm','fixture');git('checkout-index','-f','--','one.mjs','two.ps1');const sourceSha=git('rev-parse','HEAD').toString().trim();
  for(const p of ['one.mjs','two.ps1'])fs.unlinkSync(path.join(d,p));git('checkout-index','-f','--','one.mjs','two.ps1');git('add','--','one.mjs','two.ps1');
  const executor=()=>{const files=['one.mjs','two.ps1'].map(p=>({path:p,sha256:hash(path.join(d,p))}));return {files,sha256:dataHash(files)};};return {d,git,sourceSha,executor,run:()=>materializationIdentity({root:d,sourceSha,executor:executor()})};}
test('LF blobs and checkout-filtered CRLF bytes define separate exact identities',t=>{const f=gitFixture(t),m=f.run();assert.equal(m.result,'PASS',JSON.stringify(m));assert.equal(m.checkout_filtered_match_count,2);assert.equal(m.raw_blob_match_count,0);assert.deepEqual(m.git_blob_eol,['LF']);assert.deepEqual(m.worktree_eol,['CRLF']);assert.ok(m.checkout_policy.config_origin['core.autocrlf'].includes('file:'));});
test('bound source exact bytes pass before hypothetical checkout conversion',t=>{
  const f=gitFixture(t);
  for(const p of ['one.mjs','two.ps1'])fs.writeFileSync(path.join(f.d,p),f.git('show',f.sourceSha+':'+p));
  f.git('add','--','one.mjs','two.ps1');
  const m=f.run();assert.equal(m.result,'PASS',JSON.stringify(m));
  assert.equal(m.raw_blob_match_count,2);assert.equal(m.checkout_filtered_match_count,0);
  assert.ok(m.files.every(r=>r.comparison==='BOUND_SOURCE_BYTES_EXACT'&&r.checkout_filtered_equal===null&&r.materialized_sha256===r.worktree_sha256));
  f.git('config','core.autocrlf','false');assert.equal(f.run().execution_identity,m.execution_identity);
});
test('identical bound bytes do not execute a hypothetical smudge filter',t=>{
  const f=gitFixture(t);
  for(const p of ['one.mjs','two.ps1'])fs.writeFileSync(path.join(f.d,p),f.git('show',f.sourceSha+':'+p));
  f.git('add','--','one.mjs','two.ps1');
  fs.writeFileSync(path.join(f.d,'.git','info','attributes'),'one.mjs filter=forbidden-smudge\n');
  f.git('config','filter.forbidden-smudge.smudge','exit 91');f.git('config','filter.forbidden-smudge.clean','cat');f.git('config','filter.forbidden-smudge.required','true');
  assert.equal(f.run().result,'PASS');
});
test('raw blob equality cannot replace the bound expected graph hash',t=>{
  const f=gitFixture(t);
  for(const p of ['one.mjs','two.ps1'])fs.writeFileSync(path.join(f.d,p),f.git('show',f.sourceSha+':'+p));
  f.git('add','--','one.mjs','two.ps1');
  const executor=f.executor();executor.files[0].sha256=h('different admitted bytes');
  const m=materializationIdentity({root:f.d,sourceSha:f.sourceSha,executor});
  assert.equal(m.result,'BLOCK');assert.ok(m.errors.some(r=>r.error==='MATERIALIZATION_BYTES_CHANGED'));
});
test('materialization content drift blocks despite recomputed fingerprint',t=>{const f=gitFixture(t);fs.appendFileSync(path.join(f.d,'one.mjs'),'new');assert.equal(f.run().result,'BLOCK');});
test('unexpected filter is fail-closed even identity filter yields same bytes',t=>{const f=gitFixture(t);fs.mkdirSync(path.join(f.d,'.git','info'),{recursive:true});fs.writeFileSync(path.join(f.d,'.git','info','attributes'),'one.mjs filter=unreviewed\n');assert.equal(f.run().result,'BLOCK');});
test('missing executor file is rejected',t=>{const f=gitFixture(t);fs.unlinkSync(path.join(f.d,'one.mjs'));assert.throws(f.run);});
test('policy-only metadata keeps materialized execution identity',t=>{const f=gitFixture(t),one=f.run();f.git('config','core.eol','crlf');const two=f.run();assert.equal(two.result,'PASS',JSON.stringify(two));assert.equal(one.execution_identity,two.execution_identity);assert.notEqual(one.checkout_policy_sha256,two.checkout_policy_sha256);});
function runnerFixture(t){const d=temp(t),node='C:/fixture/node.exe',desc=write(path.join(d,'descriptor.json'),{run_id:'R',node_path:node,node_sha256:h('node')});write(path.join(d,'claim.json'),{run_id:'R',descriptor_sha256:desc.sha256,path:node,sha256:h('node'),pid:9999});write(path.join(d,'heartbeat.json'),{run_id:'R',pid:9999,at:new Date().toISOString()});return d;}
test('runner reconnect validates durable claim and heartbeat',t=>{const d=runnerFixture(t);assert.equal(runnerStatus(d,{liveness:()=> 'LIVE'}).status,'RUNNING');assert.equal(runnerStatus(d,{liveness:()=> 'DEAD'}).status,'INTERRUPTED');assert.equal(runnerStatus(d,{liveness:()=> 'UNKNOWN'}).status,'UNKNOWN');});
test('stale heartbeat and malformed descriptor never produce success',t=>{const d=runnerFixture(t);assert.equal(runnerStatus(d,{now:Date.now()+60000,liveness:()=> 'LIVE'}).status,'UNKNOWN');fs.writeFileSync(path.join(d,'descriptor.json'),'broken');assert.equal(runnerStatus(d).status,'UNKNOWN');assert.equal(runnerStatus(d).product_success,false);});
test('final runner result binds stdout/stderr but never claims product success',t=>{const d=runnerFixture(t);for(const n of ['stdout','stderr'])fs.writeFileSync(path.join(d,n+'.log'),'fixture');write(path.join(d,'result.json'),{schema_version:'krm-session-runner-result-v1',run_id:'R',descriptor_sha256:hash(path.join(d,'descriptor.json')),status:'EXITED',exit_code:0,stdout_sha256:hash(path.join(d,'stdout.log')),stderr_sha256:hash(path.join(d,'stderr.log'))});assert.equal(runnerStatus(d).exit_code,0);assert.equal(runnerStatus(d).product_success,false);fs.appendFileSync(path.join(d,'stdout.log'),'tamper');assert.equal(runnerStatus(d).status,'UNKNOWN');});
for(const task of [{action:'arbitrary-command',argv:['stop']},{action:'certification',delay_ms:40000},{action:'canonical-operation',argv:['--action','v2-apply']}])test('runner rejects unbounded or unadmitted task '+JSON.stringify(task),()=>assert.throws(()=>validateRunnerTask(task)));
test('monitor separates prior successful product from failed current transaction',t=>{const d=temp(t),old='GOOD',bad='FAILED';const receipt=write(path.join(transactionPath(d,old),'final-receipt.json'),{transaction_id:old,result:'PROMOTED',product_version:'V1'});write(path.join(d,STATE),{current_deploy_id:old,last_successful_product_version:{deploy_id:old,receipt_sha256:receipt.sha256},fencing_generation:18});write(path.join(d,KRM_LEASE),{transaction_id:bad,owner_task_id:'G104'});write(path.join(transactionPath(d,bad),'journal.json'),{status:'FAILED',revision:2});const m=deploymentMonitor(d,{runDirectories:[]});assert.equal(m.last_successful_product.verified,true);assert.equal(m.transaction.id,bad);assert.equal(m.transaction.success_claim,false);assert.equal(m.transaction.recovery_required,true);assert.ok(m.phases.every(p=>p.status==='NOT_PROVEN'));});
test('monitor malformed journal exposes evidence error instead of green status',t=>{const d=temp(t);write(path.join(d,STATE),{current_deploy_id:'T'});fs.mkdirSync(transactionPath(d,'T'),{recursive:true});fs.writeFileSync(path.join(transactionPath(d,'T'),'journal.json'),'bad');const m=deploymentMonitor(d,{runDirectories:[]});assert.equal(m.transaction.status,'UNKNOWN');assert.ok(m.errors.length);assert.equal(m.product_success,false);});
for(const fence of [0,-1])test('phase evidence rejects invalid fence '+fence,t=>{const d=temp(t);assert.throws(()=>writePhaseEvidence({file:path.join(d,'phase.json'),phase:'apply',tuple:{transaction_sha256:h('tx'),owner:'G104',lease_sha256:h('lease'),fence},test:testDefinition('apply','web.css'),current:current(),result:'COMPLETE'}),/PHASE_TUPLE/);});
for(const [name,mutate] of [['empty owner',v=>v.contract.tuple.owner_task_id=''],['zero fence',v=>v.contract.tuple.fence=0],['invalid identity',v=>v.contract.producer.executor_sha='invalid']])test('terminal contract rejects '+name,()=>{const v=terminal();mutate(v);assert.throws(()=>verifyTerminalResume(v));});
test('runner refuses Production outputs before reading Git or claiming execution',()=>assert.throws(()=>prepareSessionRun({outputRoot:'C:/Users/Administrator/ghost-island-production/ro-stack/forbidden'}),/OUTPUT_PRODUCTION_FORBIDDEN/));
test('runner binds existing runtime package and rejects changed code before launch',t=>{
  const d=temp(t),packageRoot=path.join(d,'acorn'),entry=path.join(packageRoot,'dist/acorn.js');fs.mkdirSync(path.dirname(entry),{recursive:true});fs.writeFileSync(entry,'module.exports={}');
  const pkg=write(path.join(packageRoot,'package.json'),{name:'acorn',main:'dist/acorn.js'}),dep={module_name:'acorn',node_path:d,entry_path:entry,entry_sha256:hash(entry),package_path:pkg.path,package_sha256:pkg.sha256};
  assert.equal(verifyRunnerDependency(dep),dep);fs.appendFileSync(entry,'changed');assert.throws(()=>verifyRunnerDependency(dep),/DEPENDENCY_CHANGED/);
  fs.writeFileSync(entry,'module.exports={}');fs.appendFileSync(pkg.path,' ');assert.throws(()=>verifyRunnerDependency(dep),/PACKAGE_CHANGED/);
});
test('supervisor discovers exact runner claims and rejects changed descriptors',t=>{
  const d=temp(t),id='00000000-0000-0000-0000-000000000001',run=path.join(d,id),desc=write(path.join(run,'descriptor.json'),{run_id:id});
  write(path.join(d,'execution-'+h('run')+'.json'),{run_id:id,run_directory:run,descriptor_sha256:desc.sha256});
  assert.deepEqual(discoverSessionRuns(d),[run]);fs.appendFileSync(desc.path,' ');assert.throws(()=>discoverSessionRuns(d),/DESCRIPTOR_CHANGED/);
});
test('phase resume reads original KRM journal and stops on changed admission bytes',t=>{
  const d=temp(t),tx='T',td=transactionPath(d,tx),manifest=write(path.join(td,'manifest.json'),{files:[]});
  const admission=write(path.join(td,'admission.json'),{transaction_id:tx,owner_task_id:'G104',eligible:true,manifest});
  const lease={lease_id:'L',fence:18},plan=write(path.join(td,'web-only-plan.json'),{transaction_id:tx,owner_task_id:'G104',lease,admission,manifest});
  const receipt=write(path.join(td,'web-receipt.json'),{health_after:true}),journal={transaction_id:tx,owner_task_id:'G104',lease,status:'APPLIED',stages:{web:receipt}};
  const r=canonicalPhaseResume({root:d,transactionId:tx,journal});assert.deepEqual(r.REUSE_PHASES,['admission','seal','apply']);assert.equal(r.CURRENT,'health');
  fs.appendFileSync(admission.path,' ');const bad=canonicalPhaseResume({root:d,transactionId:tx,journal});assert.equal(bad.error,'PHASE_DEPENDENCY_CHANGED');assert.deepEqual(bad.REUSE_PHASES,[]);assert.ok(fs.existsSync(plan.path));
});
test('monitor finalized journal requires exact terminal receipt binding',t=>{
  const d=temp(t),tx='T',receipt=write(path.join(transactionPath(d,tx),'final-receipt.json'),{transaction_id:tx,result:'PROMOTED'});
  write(path.join(d,STATE),{current_deploy_id:tx,last_successful_product_version:{deploy_id:tx,receipt_sha256:receipt.sha256}});
  write(path.join(transactionPath(d,tx),'journal.json'),{transaction_id:tx,status:'FINALIZED',final_receipt:receipt});
  assert.equal(deploymentMonitor(d,{runDirectories:[]}).resume.CURRENT,'COMPLETE');
  write(path.join(transactionPath(d,tx),'journal.json'),{transaction_id:tx,status:'FINALIZED',final_receipt:{...receipt,sha256:h('wrong')}});
  assert.ok(deploymentMonitor(d,{runDirectories:[]}).errors.includes('PHASE_TERMINAL_REFERENCE'));
});
test('canonical Admin monitor handler preserves Player Support identity and origin boundaries',async()=>{
  const source=fs.readFileSync(path.join(root,'ops/ro-stack/dashboard.mjs'),'utf8'),start=source.indexOf('async function handleDashboardRequest('),end=source.indexOf('    let supportMutationDecision = null;',start);
  assert.ok(start>=0&&end>start);const prefix=source.slice(start,end).replace("await import('./krm-live-state-collector.mjs')",'monitorModule')+'  } catch (error) { throw error; }\n}\nhandleDashboardRequest';
  let reads=0;
  const handler=vm.runInNewContext(prefix,{URL,performance,root,monitorModule:{deploymentMonitor:()=>{reads++;return {read_only:true};}},recordRequestMetric(){},metricDomain(){},
    discordRouteHandler:async()=>false,isAdminSurfaceHost:r=>r.adminHost===true,adminActorFromRequest:r=>r.admin===true,
    mutationOriginAllowed:r=>r.originAllowed!==false,adminRecoveryTransportContext:r=>r.recovery===true,
    serveFile:async()=>false,sessionAccount:async r=>({support:r.support}),supportContextFromAccount:a=>a.support?{}:null,
    mutationMethods:new Set(['POST','PUT','PATCH','DELETE']),json:(res,status,body)=>({status,body})});
  for(const [flags,expected] of [[{},403],[{adminHost:true},403],[{admin:true,support:true},403],[{admin:true,originAllowed:false},403],[{admin:true},200],[{adminHost:true,recovery:true},200],[{admin:true,method:'POST'},405]]){
    const result=await handler({url:'/api/admin/deployment/status',method:'GET',headers:{host:'fixture'},...flags},{once(){}});assert.equal(result.status,expected,JSON.stringify(flags));
  }
  assert.equal(reads,2);
});
test('real Chromium Browser Doctor replay and read-only desktop/mobile monitor',async t=>{
  const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE??'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}}),session=await page.context().newCDPSession(page);
  const html='<style>body{margin:0}.overlay{position:fixed;inset:0;z-index:100;background:white}#below{position:absolute;top:2000px}</style><button id="visible">visible</button><button id="hidden" style="display:none">hidden</button><button id="disabled" disabled>disabled</button><button id="below">below</button>';
  await page.setContent(html);
  for(const [selector,expected,scroll] of [['#missing','TARGET_MISSING',false],['#hidden','TARGET_HIDDEN',false],['#disabled','TARGET_DISABLED',false],['#below','TARGET_OUTSIDE_VIEWPORT',false],['#below','TARGET_HITTABLE_AFTER_SCROLL',true],['[','DIAGNOSTIC_RUNTIME_EXCEPTION',false]]){
    const r=await browserAcceptanceDoctor(session,{selector,scroll});assert.equal(r.classification,expected,JSON.stringify(r));}
  await page.evaluate(()=>scrollTo(0,0));await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="overlay" id="cover"></div>'));const occluded=await browserAcceptanceDoctor(session,{selector:'#visible'});assert.equal(occluded.classification,'TARGET_OCCLUDED');assert.equal(occluded.overlays[0].id,'cover');assert.ok(occluded.elements_from_point.length);
  const exception=await browserAcceptanceDoctor({send:async(method,args)=>method==='Runtime.enable'?{}:session.send(method,{...args,expression:'(()=>{throw new Error("G104 full exception fixture")})()'}),on(){},off(){}},{selector:'#visible'});
  assert.equal(exception.classification,'DIAGNOSTIC_RUNTIME_EXCEPTION');assert.match(exception.exceptionDetails.exception.description,/G104 full exception fixture/);assert.ok(Number.isInteger(exception.exceptionDetails.lineNumber));assert.ok(exception.exceptionDetails.stackTrace.callFrames.length);
  const fixture={schema_version:'krm-deployment-monitor-v1',observed_at:new Date().toISOString(),product_drift:'CLOSED',errors:[],last_successful_product:{id:'G95',verified:true,version:'GOOD',receipt:{sha256:h('receipt')}},transaction:{id:'NEW',status:'FAILED',revision:2,owner:'G104',fence:18,lease_present:true,pending_present:true,terminal_prefix:1,recovery_required:true,stages:[]},phases:['admission','seal','apply','health','acceptance','finalize'].map(id=>({id,status:'NOT_PROVEN'})),runners:[{status:'INTERRUPTED',run_id:'run1',product_success:false}],anchors:{journal:{sha256:h('journal')}}};
  let apiError=false;await page.route('http://g104.fixture/**',async route=>{const u=new URL(route.request().url());
    if(u.pathname==='/api/admin/deployment/status')return route.fulfill({status:apiError?503:200,contentType:'application/json',body:JSON.stringify(apiError?{error:'offline fixture interrupted'}:fixture)});
    if(u.pathname==='/api/admin/server/status')return route.fulfill({contentType:'application/json',body:JSON.stringify({processes:{},connectivity:[],webExperience:{checks:[],readModel:{}},overallHealth:'UNKNOWN'})});
    if(u.pathname.startsWith('/api/'))return route.fulfill({contentType:'application/json',body:JSON.stringify(u.pathname.includes('characters')?[]:{})});
    const rel=u.pathname==='/admin/server-ops'?'ops/ro-stack/dashboard/admin/server-ops.html':'ops/ro-stack/dashboard'+u.pathname;
    const p=path.resolve(root,rel);if(!fs.existsSync(p))return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')||p.endsWith('.mjs')?'text/javascript':p.endsWith('.css')?'text/css':'text/html'});
  });
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]){await page.setViewportSize(viewport);await page.goto('http://g104.fixture/admin/server-ops');await page.getByRole('tab',{name:'發布監督',exact:true}).click();await assert.doesNotReject(()=>page.getByText('G95',{exact:false}).first().waitFor());const text=await page.locator('body').innerText();assert.match(text,/FAILED/);assert.match(text,/INTERRUPTED/);assert.match(text,/GOOD|G95/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);}
  apiError=true;await page.reload();await page.getByRole('tab',{name:'發布監督',exact:true}).click();await page.waitForTimeout(100);assert.match(await page.locator('body').innerText(),/offline fixture interrupted|503|無法|失敗|讀取/);
});
