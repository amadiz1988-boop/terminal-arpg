import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {runRehearsal,REHEARSAL_STAGES} from '../krm-rehearsal.mjs';
import {runChecks,preflightChecks} from '../krm-preflight-report.mjs';
import {errorHint,failureCollector} from '../krm-error-hints.mjs';
import {sealReleaseData,bytesHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {REPOSITORY,TOOLING_REF} from '../krm-v2-authority.mjs';
import {KRM} from '../krm-release-identity.mjs';

const H=c=>c.repeat(64),S=c=>c.repeat(40);
test('rehearsal runs every stage in one pass on a temp root',async()=>{
  const before=fs.readdirSync(os.tmpdir()).filter(n=>n.startsWith('krm-rehearsal-')).length;
  const r=await runRehearsal();
  assert.equal(r.result,'PASS',JSON.stringify(r.failures));assert.equal(r.mode,'NON_PRODUCTION_REHEARSAL');
  assert.deepEqual(r.stages.map(s=>s.stage),[...REHEARSAL_STAGES]);
  assert.ok(r.stages.every(s=>s.status==='PASS'&&s.duration_ms>=0));
  assert.equal(r.production_touched,false);
  assert.equal(fs.readdirSync(os.tmpdir()).filter(n=>n.startsWith('krm-rehearsal-')).length,before);
});
test('rehearsal reports every failure at once and blocks only dependent stages',async()=>{
  const boom=code=>()=>{throw Error(code);};
  const r=await runRehearsal({faults:{continuation:boom('V2_EXECUTOR_CHANGED'),seal:boom('KRM_FINITE_ARCHIVE_CAP:objects'),web_only:boom('V2_RELEASE_NOT_ADMITTED')}});
  assert.equal(r.result,'BLOCK');
  assert.deepEqual(r.failures.map(f=>[f.stage,f.error_code]),[['continuation','V2_EXECUTOR_CHANGED'],['seal','KRM_FINITE_ARCHIVE_CAP:objects'],['web_only','V2_RELEASE_NOT_ADMITTED']]);
  assert.ok(r.failures.every(f=>f.cause&&f.fix));
  const by=Object.fromEntries(r.stages.map(s=>[s.stage,s]));
  for(const id of ['pin','bind','authority'])assert.equal(by[id].status,'PASS');
  assert.deepEqual([by.precheck.status,by.precheck.blocked_by],['BLOCKED','seal']);
  for(const id of ['admit','apply','health','acceptance','browser','finalize','lease_release','drift_close','monitor'])assert.equal(by[id].status,'BLOCKED');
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
  assert.deepEqual(Object.keys(by).sort(),['authority.admission','authority.tooling','git.clean','git.published','git.tooling_diff']);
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
