import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {KRM,G112_NATIVE_SHA,krmServiceHistoryIndex,krmServiceHistorySpec,krmNativeConfigPaths} from '../krm-release-identity.mjs';
import {validateG112RetainedObservation,G112_BUILD_EVIDENCE} from '../krm-successor-contract.mjs';
import {verifyKrmBuildTestCoverage} from '../krm-release-precheck.mjs';
import {krmPayloadSources,copyVerified,sealPredecessorObjects,verifyKrmSqlSuperset} from '../krm-release-bundle.mjs';
import {BUNDLE_V2,at,reference,hash,verifyPredecessorObjects,resolveEvidenceFile} from '../krm-executor-contract.mjs';
import {sealReleaseData,validateReleaseData} from '../krm-release-data.mjs';
import {validateToolingAuthority} from '../krm-v2-authority.mjs';
import {assertRetainedDataAbort} from '../krm-abort.mjs';

test('G112 retains exact SQL5 and includes Kafra config, rejecting other tuples',()=>{
 const c=structuredClone(KRM);c.native.accepted_source_sha=G112_NATIVE_SHA;
 c.sql=[...c.sql.slice(0,4),{path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()}];
 const paths=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json','npc/kafras/functions_kafras.txt'];
 c.native_build={config_paths:paths};assert.ok(krmServiceHistoryIndex(c));assert.deepEqual(krmNativeConfigPaths(c),paths);
 for(const edit of [x=>x.sql[4].git_blob_sha256='0'.repeat(64),x=>x.sql.push(x.sql[4])]){const x=structuredClone(c);edit(x);assert.throws(()=>krmServiceHistoryIndex(x),/SERVICE_INDEX_CONTRACT_INVALID/);}
 for(const edited of [paths.slice(0,3),[...paths,'npc/unbound.txt']])assert.throws(()=>krmNativeConfigPaths({...c,native_build:{config_paths:edited}}),/NATIVE_CONFIG_PATHS/);
 const prior=structuredClone(c);prior.native.accepted_source_sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';prior.native_build.config_paths=paths.slice(0,3);assert.ok(krmServiceHistoryIndex(prior));assert.deepEqual(krmNativeConfigPaths(prior),paths.slice(0,3));
});

test('retained G112 observation rejects failed build, stale source tests and runtime claims',()=>{
 const b={nativeSha:G112_NATIVE_SHA,fullSolutionBuild:'PASS Release x64',exitCode:0,cleanTrackedSource:true,runtimeStarted:false,productionTouched:false,at:'2026-10-07T04:40:22Z',inputs:[{path:'src/map/persistent_agent.cpp',sha256:'a'.repeat(64)}]};
 const r={result:'PASS',layer:'EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES',runtime_started:false,trade_proven:false,source_unchanged_during_run:true,source_sha256:'a'.repeat(64)},log='G112_SUPPLY_HUB checks=59 total=144 failed=0 trade_proven=false\n';
 assert.equal(validateG112RetainedObservation(b,r,log),true);
 for(const edit of [x=>x.exitCode=1,x=>x.nativeSha='b'.repeat(40),x=>x.runtimeStarted=true,x=>x.cleanTrackedSource=false]){const x=structuredClone(b);edit(x);assert.throws(()=>validateG112RetainedObservation(x,r,log),/BUILD_OBSERVATION/);}
 for(const edit of [x=>x.source_sha256='b'.repeat(64),x=>x.trade_proven=true,x=>x.runtime_started=true,x=>x.source_unchanged_during_run=false]){const x=structuredClone(r);edit(x);assert.throws(()=>validateG112RetainedObservation(b,x,log),/TEST_OBSERVATION/);}
 assert.throws(()=>validateG112RetainedObservation(b,r,log+'FAIL wrong\n'),/TEST_OBSERVATION/);
});

test('precheck consumes retained coverage without relabeling historical suites as new runs',()=>{
 const b={native_build:{profile:'G112_RETAINED_BUILD_V1'},native_git_sha:G112_NATIVE_SHA,evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_result:'PASS',tests_run:[{test_suite:'G112_SUPPLY_HUB',result:'PASS',checks:144,layer:'EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES'}],test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',receipt:{sha256:G112_BUILD_EVIDENCE.baseline}}],original_build:{references:Object.fromEntries(Object.entries(G112_BUILD_EVIDENCE).map(([k,sha256])=>[k,{sha256}]))}};
 assert.equal(verifyKrmBuildTestCoverage(b),true);
 for(const edit of [x=>x.test_applicability=[],x=>x.original_build.references.log.sha256='0'.repeat(64),x=>x.tests_run[0].layer='LIVE',x=>x.tests_run[0].checks=0]){const x=structuredClone(b);edit(x);assert.throws(()=>verifyKrmBuildTestCoverage(x),/G112_RETAINED_COVERAGE/);}
 assert.throws(()=>verifyKrmBuildTestCoverage({tests_run:[]}),/BASELINE_REGRESSION_REQUIRED/);
});

test('payload and predecessor use one actual v2 object; launcher and changed bytes keep distinct payloads',t=>{
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-g112-'))),root=path.join(base,'runtime'),out=path.join(base,'sealed');fs.mkdirSync(root);fs.mkdirSync(out);
 t.after(()=>{assert.equal(path.dirname(base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(base),/^krm-g112-/);fs.rmSync(base,{recursive:true});});
 const p='.local/ro-stack/krm-transactions/OLD/bundle/payload/image.bin',f=at(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,Buffer.from([0,255,4,12]));
 const ref=reference(root,f),predecessor={history:[ref,ref],journal:null,lease:null,pending:null,state:null};
 const files=[{path:'public/image.bin',sha256:ref.sha256},{path:'public/same.bin',sha256:ref.sha256.toLowerCase()},{path:'launcher.ps1',sha256:ref.sha256},{path:'public/changed.bin',sha256:'a'.repeat(64)}];
 const sources=krmPayloadSources({files},predecessor,'launcher.ps1');assert.equal(sources[0].source,sources[1].source);
 assert.match(sources[0].source,/^predecessor-objects\/[A-F0-9]{64}\.bin$/);assert.equal(sources[2].source,'payload/launcher.ps1');assert.equal(sources[3].source,'payload/public/changed.bin');
 copyVerified(f,at(out,sources[0].source),ref.sha256);copyVerified(f,at(out,sources[1].source),ref.sha256);
 const b={schema_version:BUNDLE_V2,...sealPredecessorObjects({productionRoot:root,output:out,predecessor,testMode:true})};
 const context=verifyPredecessorObjects(b,out);assert.equal(resolveEvidenceFile(context,b.predecessor.history[0]),at(out,sources[0].source));
 assert.equal(fs.readdirSync(at(out,'predecessor-objects')).length,1);assert.equal(fs.statSync(at(out,sources[0].source)).size,4);
 assert.equal(fs.existsSync(at(out,'payload/public/image.bin')),false);assert.equal(hash(f),ref.sha256);
 fs.writeFileSync(at(out,sources[0].source),'corrupt');assert.throws(()=>verifyPredecessorObjects(b,out),/HASH_CHANGED/);
 assert.throws(()=>copyVerified(f,at(out,sources[0].source),ref.sha256),/COPY_CHANGED/);
 assert.deepEqual(krmPayloadSources({files:files.slice(0,1)},null).map(r=>r.source),['payload/public/image.bin']);
});

const release=()=>sealReleaseData({schema_version:'krm-release-data-v2',release_id:'G112_TEST',owner_task_id:'G8L-112',kind:'NATIVE_SUCCESSOR',executor:{schema_version:'krm-fixed-executor-v2',sha256:'A'.repeat(64),adapter:'canonical-krm-native'},sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',ref:'refs/heads/test',sha:k==='native'?G112_NATIVE_SHA:'b'.repeat(40)}])),predecessor:{product:{deploy_id:'OLD',fence:21,receipt_sha256:'C'.repeat(64),inventory_sha256:'D'.repeat(64),native_sha:'e'.repeat(40),asset_sha:'f'.repeat(40)},transaction:{transaction_id:'OLD',fence:21,revision:12,status:'FINALIZED',receipt_sha256:'C'.repeat(64)}},inventory:[{path:'ops/a.mjs',sha256:'A'.repeat(64),size:1,source_class:'GIT_SOURCE'}],changes:[],private_assets:{manifest_sha256:'A'.repeat(64),package_sha256:'B'.repeat(64),required_paths:[]},database:{policy:'RETAIN',schema_before:'A'.repeat(64),schema_after:'A'.repeat(64),old_code_compatible:false,automatic_destructive_rollback:false,post_start_recovery:{policy:'RETAIN_HUB_STATE_STOP_ON_NATIVE_FAILURE_V1',plan_sha256:'B'.repeat(64)}},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'G112_TEST',executor_exact_sha:'a'.repeat(40),sql_identity:'A'.repeat(64),config_identity:'A'.repeat(64),web_overlay_chain:[],mutation_scope:['WEB','NATIVE'],rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:'A'.repeat(64),automatic_destructive_sql:false},bundle_sha256:'A'.repeat(64)}});
test('incompatible old code is truthful preparation data; exact recovery approval remains mandatory',()=>{
 const d=release();assert.doesNotThrow(()=>validateReleaseData(d));
 for(const edit of [x=>delete x.database.post_start_recovery,x=>x.database.post_start_recovery.plan_sha256=null,x=>x.database.old_code_compatible=true]){const x=structuredClone(d);edit(x);assert.throws(()=>validateReleaseData(sealReleaseData(x)),/DB_/);}
 const entry={status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version};
 const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:d.sources.web.repository,tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:d.cutover.executor_exact_sha,executor_schema:d.executor.schema_version,release_manifest_schema:d.schema_version,release_admissions:{G112_TEST:entry}};
 const facts={head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:d.executor.sha256};
 assert.throws(()=>validateToolingAuthority(d,authority,facts),/POST_START_RECOVERY_NOT_ADMITTED/);
 entry.post_start_recovery_accepted=true;entry.post_start_recovery=structuredClone(d.database.post_start_recovery);assert.doesNotThrow(()=>validateToolingAuthority(d,authority,facts));
 entry.post_start_recovery.plan_sha256='C'.repeat(64);assert.throws(()=>validateToolingAuthority(d,authority,facts),/POST_START_RECOVERY_NOT_ADMITTED/);
});
test('prestart abort remains distinct from failed-start or completed-start rollback',()=>{
 const d=release();assert.doesNotThrow(()=>assertRetainedDataAbort(d,false,false));
 for(const [started,receipt] of [[true,false],[false,true],[true,true]])assert.throws(()=>assertRetainedDataAbort(d,started,receipt),/POST_START_ABORT_FORBIDDEN/);
 assert.doesNotThrow(()=>assertRetainedDataAbort({database:{old_code_compatible:true}},true,true));
});

// Six retained migrations keep their ordered source identity and current authority.
import {WEB_COLUMN_PATH,WEB_COLUMN_HASH,webColumnSpec} from '../krm-web-column.mjs';
const sixSqlFixture=()=>{
 const c=structuredClone(KRM);
 c.sql=[...c.sql.slice(0,4),{path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()},
  {path:WEB_COLUMN_PATH,git_blob_sha256:WEB_COLUMN_HASH,source_authority:'WEB',source_sha:c.web.accepted_source_sha,schema_contract:webColumnSpec()}];
 const sql=c.sql.map((r,i)=>({path:r.path,source:`sql/${i}.sql`,sha256:r.git_blob_sha256}));
 return {c,b:{sql,sql_adoption_count:6},p:{sql:structuredClone(sql)}};
};
test('six SQL retention accepts exact six-to-six and preserves five-to-six',()=>{
 const {c,b,p}=sixSqlFixture();assert.equal(verifyKrmSqlSuperset(b,p,c),true);
 assert.equal(verifyKrmSqlSuperset({...b,sql_adoption_count:5},{sql:p.sql.slice(0,5)},c),true);
});
test('six SQL retention rejects missing changed reordered unapproved and count mismatch',()=>{
 const edits=[(b,p)=>b.sql.pop(),(b,p)=>p.sql.pop(),b=>b.sql_adoption_count=5,b=>delete b.sql_adoption_count,
  b=>b.sql[0].sha256='0'.repeat(64),b=>b.sql[1].source='sql/other.sql',b=>b.sql.reverse(),
  (b,p)=>{b.sql.push(b.sql[0]);p.sql.push(p.sql[0]);b.sql_adoption_count=7;},
  (b,p)=>{b.sql[0].path='sql-files/unapproved.sql';p.sql[0].path=b.sql[0].path;},
  (b,p)=>{b.sql[0].sha256='0'.repeat(64);p.sql[0].sha256=b.sql[0].sha256;},
  (b,p)=>{b.sql[0].source='sql/other.sql';p.sql[0].source=b.sql[0].source;}];
 for(const edit of edits){const {c,b,p}=sixSqlFixture();edit(b,p);assert.throws(()=>verifyKrmSqlSuperset(b,p,c),/SQL_SUPERSET_INVALID/);}
});
test('six SQL retention validates current service and Web contracts',()=>{
 for(const edit of [c=>c.sql[4].schema_contract={},c=>c.sql[5].source_authority='NATIVE',c=>c.sql[5].schema_contract={},c=>c.sql[5].source_sha='0'.repeat(40)]){
  const {c,b,p}=sixSqlFixture();edit(c);assert.throws(()=>verifyKrmSqlSuperset(b,p,c),/CONTRACT_INVALID/);
 }
});
