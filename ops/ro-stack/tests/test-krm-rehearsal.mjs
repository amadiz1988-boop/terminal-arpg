import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {runRehearsal,realContinuationDiff,REHEARSAL_STAGES,NOT_COVERED} from '../krm-rehearsal.mjs';
import {CONSOLE_ORIGIN} from '../krm-rehearsal-fixtures.mjs';
import {fileURLToPath} from 'node:url';
import {runChecks,preflightChecks} from '../krm-preflight-report.mjs';
import {errorHint,failureCollector} from '../krm-error-hints.mjs';
import {sealReleaseData,bytesHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {REPOSITORY,TOOLING_REF} from '../krm-v2-authority.mjs';
import {KRM} from '../krm-release-identity.mjs';

const H=c=>c.repeat(64),S=c=>c.repeat(40);
test('HP60-shaped rehearsal passes end-to-end on a temp root and cleans up',async()=>{
  const r=await runRehearsal({faults:{continuation:s=>{
    // Measure the real Git diff of this rehearsal's tooling-only fixture.
    s.realDiff=d=>realContinuationDiff(d,s.repo.dir,s.repo.pinned);
  }}});
  assert.equal(r.result,'PASS',JSON.stringify(r.failures));assert.equal(r.mode,'NON_PRODUCTION_REHEARSAL');
  assert.equal(r.scenario,'HP60_COPY_MODE_TOOLING_MERGE_NOTIFICATION_ONLY');
  assert.deepEqual(r.stages.map(s=>s.stage),[...REHEARSAL_STAGES]);
  assert.ok(r.stages.every(s=>s.status==='PASS'&&s.duration_ms>=0));
  const by=Object.fromEntries(r.stages.map(s=>[s.stage,s.detail]));
  assert.equal(by.pin_facts.head_published,true);assert.equal(by.capacity.kind,'copy_plan');
  assert.ok(by.continuation.changed_paths.includes('ops/ro-stack/krm-release-executor.mjs'));
  assert.equal(by.continuation.real_diff.status,'TOOLING_ONLY');
  assert.equal(by.continuation.real_diff.pin,by.pin.pinned);
  assert.ok(by.continuation.real_diff.paths>0);
  assert.equal(by.authority.executor_sha,by.pin.pinned);assert.equal(by.finalize.verifier_executor_sha,by.pin.pinned);
  assert.equal(by.browser.ignored_console_errors,2);
  assert.deepEqual(r.not_covered,[...NOT_COVERED]);assert.ok(r.not_covered.length>0);
  assert.equal(r.production_touched,false);
  assert.equal(fs.existsSync(r.base),false);assert.equal(fs.existsSync(r.fixture_base),false);
});
test('an injected-fault run lists every injected HP60 fault at once and blocks only dependents',async()=>{
  const r=await runRehearsal({faults:{
    pin_facts:s=>{s.unpublishedMain=true;},
    capacity:s=>{s.capacityLimits={objects:1,references:1,physical_bytes:1};},
    continuation:s=>{s.releaseContentMerge=true;},
    browser:s=>{s.consoleRealError=true;}}});
  assert.equal(r.result,'BLOCK');
  assert.deepEqual(r.failures.map(f=>[f.stage,f.error_code,f.details?.reason]),[
    ['pin_facts','KRM_HP60_PUBLICATION_MAIN_EXACT_PIN',undefined],
    ['capacity','KRM_SEAL_CAPACITY_ARCHIVE_CAP_objects',undefined],
    ['continuation','V2_EXECUTOR_EXACT_SHA_MISMATCH','RELEASE_CONTENT_CHANGED'],
    ['browser','KRM_ACCEPTANCE_GENERATOR_BROWSER_NOT_PASS',undefined]]);
  assert.ok(r.failures.every(f=>f.cause&&f.fix&&f.cause!=='未分類錯誤'));
  assert.deepEqual(r.failures.find(f=>f.stage==='continuation').details.rejected,[{path:'package.json',reason:'RELEASE_CONTENT'}]);
  assert.deepEqual(r.failures.find(f=>f.stage==='browser').details.console_errors,[CONSOLE_ORIGIN+'/app.js']);
  const by=Object.fromEntries(r.stages.map(s=>[s.stage,s]));
  for(const id of ['pin','seal','bind','precheck','admit','web_only'])assert.equal(by[id].status,'PASS',id);
  assert.deepEqual([by.authority.status,by.authority.blocked_by],['BLOCKED','continuation']);
  for(const id of ['apply','health','acceptance','finalize','provenance','lease_release','drift_close','monitor'])assert.equal(by[id].status,'BLOCKED',id);
  assert.equal(fs.existsSync(r.base),false);
});
test('rehearsal CLI refuses a production cwd and keeps timing in a temp directory',t=>{
  const cli=fileURLToPath(new URL('../krm-rehearsal.mjs',import.meta.url));
  const prod=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-rehearsal-cwd-'))),cwd=path.join(prod,'ghost-island-production');
  t.after(()=>fs.rmSync(prod,{recursive:true,force:true}));fs.mkdirSync(cwd);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k!=='KRM_TIMING_DIR'));
  const r=spawnSync(process.execPath,[cli],{cwd,env,encoding:'utf8',windowsHide:true,timeout:60000});
  assert.equal(r.status,2,r.stderr);assert.equal(JSON.parse(r.stdout).error_code,'REHEARSAL_PRODUCTION_CWD');
  assert.deepEqual(fs.readdirSync(cwd),[]);
});
test('executor CLI entry is timed per action, including v2 entries',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-timing-cli-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../krm-release-executor.mjs',import.meta.url));
  const r=spawnSync(process.execPath,[cli,'--action','v2-precheck','--test-mode','true'],{env:{...process.env,KRM_TIMING_DIR:dir},encoding:'utf8',windowsHide:true,timeout:60000});
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).error,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
  const [file]=fs.readdirSync(dir),report=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
  assert.deepEqual(report.steps.map(s=>[s.phase,s.status]),[['executor.cli.v2-precheck','FAILED']]);
});

function releaseFile(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-preflight-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const c=KRM,map='.local/ro-stack/rathena/map-server.exe';
  const d=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'PREFLIGHT_FIXTURE',owner_task_id:'G8L-179',kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:H('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/main',sha:S('e')},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor:{product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:H('3'),inventory_sha256:H('4'),native_sha:S('f'),asset_sha:c.assets.git_sha},
      transaction:{transaction_id:'PRODUCT',fence:39,revision:12,status:'FINALIZED',receipt_sha256:H('3')}},
    inventory:[{path:map,sha256:H('1'),size:10,source_class:'NATIVE_BINARY'}],changes:[{path:map,operation:'REPLACE',before_sha256:H('8'),after_sha256:H('1')}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:H('9'),schema_after:H('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'PREFLIGHT_FIXTURE',executor_exact_sha:S('a'),
      sql_identity:H('a'),config_identity:H('b'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:H('c'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:H('d'),automatic_destructive_sql:false}}});
  const file=path.join(dir,'release-data.json'),bytes=Buffer.from(JSON.stringify(d));fs.writeFileSync(file,bytes);
  return {d,file,sha:bytesHash(bytes)};
}
const authority=d=>({sha:S('c'),value:{schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
  executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:S('a'),executor_fingerprint:H('7'),release_admissions:{}}});
test('preflight lists every independent problem with a cause and fix in one report',t=>{
  const r=releaseFile(t);
  const facts={repository:REPOSITORY,head:S('b'),remote_tooling_sha:S('c'),clean:false,fingerprint:H('6'),head_published:false,
    tooling_continuation:{pinned_sha:S('a'),head_sha:S('b'),ancestor:true,changed_paths:['.local/ro-stack/rathena/map-server.exe','app/x.tsx'],diff_sha256:H('5')}};
  const report=runChecks(preflightChecks({releaseFile:r.file,releaseSha256:r.sha,gitFacts:()=>facts,authority:()=>authority(r.d)}));
  assert.equal(report.result,'BLOCK');
  const by=Object.fromEntries(report.failures.map(f=>[f.check,f]));
  assert.deepEqual(Object.keys(by).sort(),['authority.admission','git.clean','git.published','git.tooling_diff']);
  // authority.tooling would only repeat the first git.* failure, so it reports BLOCKED instead.
  assert.deepEqual(report.checks.filter(c=>c.id==='authority.tooling').map(c=>[c.status,c.blocked_by]),[['BLOCKED','git.clean']]);
  assert.equal(by['git.clean'].details.reason,'SOURCE_NOT_CLEAN');
  assert.equal(by['git.published'].details.reason,'HEAD_NOT_PUBLISHED_TOOLING_REF');
  assert.deepEqual(by['git.tooling_diff'].details.rejected.map(x=>x.reason),['RELEASE_CONTENT','NOT_TOOLING']);
  assert.equal(by['authority.admission'].error_code,'V2_RELEASE_NOT_ADMITTED');
  assert.ok(report.failures.every(f=>f.cause&&f.fix&&f.hint_version));
  assert.ok(report.checks.find(c=>c.id==='release.data').status==='PASS');
});
test('preflight blocks dependent checks when the release file is not hash-bound',t=>{
  const r=releaseFile(t),report=runChecks(preflightChecks({releaseFile:r.file,releaseSha256:H('0'),gitFacts:()=>{throw Error('unreachable');},authority:()=>{throw Error('unreachable');}}));
  assert.deepEqual(report.failures.map(f=>f.error_code),['V2_RELEASE_BYTES_CHANGED']);
  assert.ok(report.checks.filter(c=>c.id!=='release.hash_bound').every(c=>c.status==='BLOCKED'&&c.blocked_by));
});
test('error hints explain continuation reasons, known codes and unknown codes',()=>{
  const e=Error('V2_EXECUTOR_EXACT_SHA_MISMATCH');e.details={reason:'RELEASE_CONTENT_CHANGED',rejected:[{path:'a',reason:'NOT_TOOLING'}]};
  assert.match(errorHint(e).fix,/重新 seal/);assert.deepEqual(errorHint(e).details,e.details);
  assert.match(errorHint('KRM_HP60_PUBLICATION_MAIN_EXACT_PIN').fix,/origin\/main/);
  assert.match(errorHint('V2_RELEASE_NOT_ADMITTED').cause,/admission/);
  assert.equal(errorHint('KEEPALIVE_FETCH_RESET').fix,'REOBSERVE_WITH_FRESH_CONNECTION');
  assert.ok(errorHint('SOMETHING_NEW').fix);
  const c=failureCollector();c.run('A',()=>{throw e;});c.run('B',()=>1);c.run('C',()=>{throw Error('V2_EXECUTOR_CHANGED');});
  assert.deepEqual(c.errors,[{transition:'A',error_code:'V2_EXECUTOR_EXACT_SHA_MISMATCH'},{transition:'C',error_code:'V2_EXECUTOR_CHANGED'}]);
  assert.equal(c.failures()[0].details.reason,'RELEASE_CONTENT_CHANGED');assert.ok(c.failures()[1].cause);
});
test('stage markers persist sequential per-stage timing',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-timing-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const timing=new URL('../krm-timing.mjs',import.meta.url).href;
  const r=spawnSync(process.execPath,['--input-type=module','-e',
    `import {markPhase} from '${timing}';markPhase('stage.sql-0');markPhase('stage.native');markPhase(null);markPhase('stage.web');process.exitCode=3;`],
    {env:{...process.env,KRM_TIMING_DIR:dir},encoding:'utf8',windowsHide:true});
  assert.equal(r.status,3,r.stderr);
  const [file]=fs.readdirSync(dir),report=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
  assert.deepEqual(report.steps.map(s=>[s.phase,s.status]),[['stage.sql-0','COMPLETED'],['stage.native','COMPLETED'],['stage.web','FAILED']]);
  assert.ok(report.steps.every(s=>s.duration_ms>=0));
});
test('preflight reports seal capacity and foreign fence, lease and pending together',t=>{
  const r=releaseFile(t),root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-preflight-root-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(rel,v)=>{const f=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v));};
  put('.local/ro-stack/production-deployment-state.json',{fencing_generation:41});
  put('.local/ro-stack/production-deployment-lease/lease.json',{transaction_id:'OTHER'});put('.local/ro-stack/krm-successor.pending.json',{transaction_id:'OTHER'});
  const facts={repository:REPOSITORY,head:S('a'),remote_tooling_sha:S('a'),clean:true,fingerprint:H('7'),head_published:true,tooling_continuation:null};
  const copy_plan={schema_version:'krm-copy-seal-plan-v1',evidence_closure:'CURRENT_BASELINE_V1',objects:3,references:3,physical_bytes:30,metadata_reserve_bytes:10,
    files:['bundle.json','preflight.json','x'].map((p,i)=>({path:p,sha256:H(String(i+1)),bytes:10}))};
  const admitted=authority(r.d);admitted.value.release_admissions={[r.d.release_id]:{status:'ACTIVE',owner_task_id:r.d.owner_task_id,
    manifest_digest:r.d.digest,product_version:r.d.cutover.product_version}};
  const report=runChecks(preflightChecks({releaseFile:r.file,releaseSha256:r.sha,root,bundleFile:'b.json',bundleSha256:H('c'),gitFacts:()=>facts,
    authority:()=>admitted,verifyBundle:()=>({bundle:{copy_plan}}),archiveLimits:{objects:2,references:2,physical_bytes:100}}));
  const by=Object.fromEntries(report.failures.map(f=>[f.check,f.error_code]));
  assert.deepEqual(by,{'capacity.seal_plan':'KRM_SEAL_CAPACITY_ARCHIVE_CAP_objects','state.fence':'V2_DURABLE_FENCE_CHANGED',
    'state.lease':'KRM_FOREIGN_LEASE','state.pending':'KRM_FOREIGN_PENDING'});
  assert.ok(report.failures.every(f=>f.cause!=='未分類錯誤'));
  assert.equal(report.checks.find(c=>c.id==='authority.tooling').status,'PASS');
});
test('git rows wait for valid release data instead of failing on it',t=>{
  const r=releaseFile(t),bad={...r.d,cutover:{...r.d.cutover,executor_exact_sha:'not-a-sha'}};
  const bytes=Buffer.from(JSON.stringify(bad));fs.writeFileSync(r.file,bytes);
  const report=runChecks(preflightChecks({releaseFile:r.file,releaseSha256:bytesHash(bytes),gitFacts:()=>{throw Error('unreachable');},authority:()=>authority(r.d)}));
  assert.ok(report.checks.filter(c=>c.id.startsWith('git.')).every(c=>c.status==='BLOCKED'));
  assert.ok(report.failures.every(f=>!/Cannot read|unreachable/.test(f.error_code)));
});
test('error hints route provenance, archive plans and exact-SHA mismatches to their own causes',()=>{
  const cause=c=>errorHint(c).cause;
  assert.match(cause('V2_ACCEPTANCE_VERIFIER_PROVENANCE'),/provenance/);
  assert.match(cause('V2_ACCEPTANCE_VERIFIER_TOOLING_CONTINUATION'),/provenance/);
  for(const c of ['KRM_FINITE_ARCHIVE_CAP:objects','KRM_FINITE_ARCHIVE_PLAN_REQUIRED','KRM_SEAL_CAPACITY_ARCHIVE_PLAN_MISSING','KRM_SEAL_CAPACITY_ARCHIVE_CAP_objects'])
    assert.match(cause(c),/archive limits/,c);
  assert.match(errorHint('V2_EXECUTOR_EXACT_SHA_MISMATCH').fix,/v2-preflight --collect-all/);
  assert.match(cause('KRM_FOREIGN_PENDING'),/pending/);
  for(const c of ['KRM_LEASE_NOT_OWNED','V2_LEASE_FENCE_MISMATCH','LEASE_MISSING'])assert.match(cause(c),/lease/,c);
  for(const c of ['V2_PRODUCER_RELEASE_CHANGED','KRM_RELEASE_SCOPE'])assert.doesNotMatch(cause(c),/lease/,c);
});
test('the continuation stage blocks when the real pin..HEAD diff is not tooling-only',async()=>{
  const r=await runRehearsal({stages:['pin','seal','bind','continuation'],faults:{continuation:s=>{
    s.realDiff=d=>{const pin=s.repo.git('rev-parse','HEAD');s.repo.commit({'app/game-shell.tsx':'x\n'},'product');
      return realContinuationDiff(d,s.repo.dir,pin);};}}});
  assert.equal(r.result,'BLOCK');
  const f=r.failures.find(x=>x.stage==='continuation');
  assert.equal(f.error_code,'REHEARSAL_REAL_DIFF_NOT_TOOLING');assert.deepEqual(f.details.rejected,[{path:'app/game-shell.tsx',reason:'NOT_TOOLING'}]);
  assert.equal(fs.existsSync(r.base),false);
});
