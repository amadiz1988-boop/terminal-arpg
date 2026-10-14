import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {FiniteArchiveSeal,copySealPlan} from '../krm-finite-archive.mjs';
import {sealPlanSource,buildSealCapacityPlan,runCapacityGuard} from '../krm-seal-capacity.mjs';

const roots=[];
const temp=()=>{const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-capacity-')));roots.push(r);return r;};
test.after(()=>{for(const r of roots)fs.rmSync(r,{recursive:true,force:true});});
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const put=(dir,name,value)=>{const f=path.join(dir,name);fs.writeFileSync(f,typeof value==='string'?value:JSON.stringify(value));return {file:f,sha256:sha(fs.readFileSync(f))};};
const limits={objects:8192,references:8192,physical_bytes:1073741824};
function copyOutput(){
  const seal=new FiniteArchiveSeal();seal.bytes('native/map-server.exe',Buffer.alloc(1000,1));seal.value('preflight.json',{eligible:true,ms:12});
  return {copy_plan:copySealPlan(seal,{sealed_at:'2026-10-13T00:00:00.000Z',count:3},'CURRENT_BASELINE_V1',undefined,{planOnly:true}).plan,production_touched:false,output_created:false};
}

test('copy plan carries the finite metadata reserve and requires preflight',()=>{
  const plan=copyOutput().copy_plan;
  // count:3 and ms:12 headroom (31+30), plus the fixed 256 B limit-field allowance.
  assert.equal(plan.metadata_reserve_bytes,31+30+256);
  assert.throws(()=>copySealPlan(new FiniteArchiveSeal(),{},'CURRENT_BASELINE_V1'),/KRM_FINITE_ARCHIVE_PREFLIGHT_REQUIRED/);
});

test('copy_plan source keeps every row and real bytes, fails closed on missing or bad plans',()=>{
  const out=copyOutput(),s=sealPlanSource(out,limits);
  assert.equal(s.kind,'copy_plan');assert.deepEqual(s.files,out.copy_plan.files);
  assert.equal(s.extraBytes,out.copy_plan.metadata_reserve_bytes);
  assert.equal(s.files.reduce((n,r)=>n+r.bytes,0),out.copy_plan.physical_bytes);
  const bad=(patch,re)=>assert.throws(()=>sealPlanSource({...out,copy_plan:{...out.copy_plan,...patch}},limits),re);
  assert.throws(()=>sealPlanSource({production_touched:false,output_created:false},limits),/PLAN_REQUIRED/);
  assert.throws(()=>sealPlanSource(null,limits),/PLAN_REQUIRED/);
  assert.throws(()=>sealPlanSource({...out,archive_plan:{}},limits),/PLAN_AMBIGUOUS/);
  assert.throws(()=>sealPlanSource({...out,output_created:true},limits),/PLAN_ONLY_REQUIRED/);
  bad({metadata_reserve_bytes:undefined},/COPY_PLAN_RESERVE_REQUIRED/);
  bad({physical_bytes:out.copy_plan.physical_bytes-1},/COPY_PLAN_TOTALS/);
  bad({objects:out.copy_plan.objects+1},/COPY_PLAN_TOTALS/);
  bad({references:out.copy_plan.objects+1},/COPY_PLAN_TOTALS/);
  bad({files:null},/FILES_REQUIRED/);
  bad({files:out.copy_plan.files.filter(r=>r.path!=='preflight.json')},/COPY_PLAN_METADATA_ROWS/);
  bad({files:[...out.copy_plan.files,out.copy_plan.files[0]],objects:4},/DUPLICATE_PATH/);
  bad({schema_version:'other'},/COPY_PLAN_SCHEMA/);
  bad({evidence_closure:'ACCEPTED_BASELINE_V1'},/COPY_PLAN_SCHEMA/);
  assert.throws(()=>sealPlanSource(out,{...limits,physical_bytes:out.copy_plan.physical_bytes-1}),/ARCHIVE_CAP_physical_bytes/);
  assert.throws(()=>sealPlanSource(out,{...limits,objects:2}),/ARCHIVE_CAP_objects/);
  assert.throws(()=>sealPlanSource(out,{...limits,references:2}),/ARCHIVE_CAP_references/);
});

test('archive_plan path is unchanged: files plus metadata_reserve_bytes under the same caps',()=>{
  const archive={schema_version:'krm-finite-archive-v1',files:[{path:'bundle.json',sha256:'A'.repeat(64),bytes:10}],
    physical_bytes:10,objects:1,references:3,metadata_reserve_bytes:300};
  const s=sealPlanSource({archive_plan:archive,production_touched:false,output_created:false},limits);
  assert.deepEqual([s.kind,s.files,s.extraBytes],['archive_plan',archive.files,300]);
  assert.throws(()=>sealPlanSource({archive_plan:{...archive,references:9000},production_touched:false,output_created:false},limits),/ARCHIVE_CAP_references/);
  assert.throws(()=>sealPlanSource({archive_plan:{...archive,metadata_reserve_bytes:null},production_touched:false,output_created:false},limits),/ARCHIVE_PLAN_INVALID/);
});

test('builder writes a hash-pinned storage plan and rejects changed inputs',()=>{
  const dir=temp(),plan=put(dir,'archive-plan.json',copyOutput()),caps=put(dir,'limits.json',limits);
  const previous=put(dir,'previous.json',{archive_plan:{physical_bytes:521308356}});
  const a={'archive-plan':plan.file,'archive-plan-sha256':plan.sha256,'archive-limits':caps.file,'archive-limits-sha256':caps.sha256,
    'previous-bundle':previous.file,owner:'OWNER','output-root':path.join(dir,'sealed')};
  const p=buildSealCapacityPlan(a),out=JSON.parse(fs.readFileSync(plan.file));
  assert.equal(p.schema,'storage-plan-v1');assert.equal(p.operation,'seal');assert.equal(p.scope,'NON_PRODUCTION');
  assert.deepEqual(p.files,out.copy_plan.files);assert.equal(p.extraBytes,out.copy_plan.metadata_reserve_bytes);
  assert.equal(p.previousBytes,521308356);assert.equal(p.source.kind,'copy_plan');assert.equal(p.source.archive_plan_sha256,plan.sha256);
  assert.throws(()=>buildSealCapacityPlan({...a,'archive-plan-sha256':'0'.repeat(64)}),/ARCHIVE_PLAN_HASH/);
  assert.throws(()=>buildSealCapacityPlan({...a,'archive-plan':path.join(dir,'missing.json')}),/ARCHIVE_PLAN_MISSING/);
  const empty=put(dir,'previous-empty.json',{});
  assert.throws(()=>buildSealCapacityPlan({...a,'previous-bundle':empty.file}),/PREVIOUS_BYTES_UNKNOWN/);
  // A CURRENT_BASELINE_V1 predecessor carries copy_plan; both plans at once fail closed.
  const copyPrevious=put(dir,'previous-copy.json',{copy_plan:{physical_bytes:565046478}});
  assert.equal(buildSealCapacityPlan({...a,'previous-bundle':copyPrevious.file}).previousBytes,565046478);
  const both=put(dir,'previous-both.json',{archive_plan:{physical_bytes:1},copy_plan:{physical_bytes:1}});
  assert.throws(()=>buildSealCapacityPlan({...a,'previous-bundle':both.file}),/PREVIOUS_PLAN_AMBIGUOUS/);
  fs.mkdirSync(a['output-root']);assert.throws(()=>buildSealCapacityPlan(a),/OUTPUT_ROOT_NOT_FRESH/);
});

test('guard wrapper saves raw stdout and stderr before reporting a block',()=>{
  const dir=temp(),plan=put(dir,'plan.json',{schema:'storage-plan-v1'});
  const guard=(name,body)=>put(dir,name,body);
  const blocked=guard('blocked.mjs',"console.log(JSON.stringify({result:'BLOCKED',errors:['FREE_RESERVE']}));console.error('{\"note\":1}');process.exitCode=2;");
  const args=(g,n)=>({guard:g.file,'guard-sha256':g.sha256,plan:plan.file,'plan-sha256':plan.sha256,
    result:path.join(dir,n+'-result.json'),raw:path.join(dir,n+'-raw.json')});
  const b=runCapacityGuard(args(blocked,'b'));
  assert.equal(b.exit,2);assert.equal(fs.existsSync(path.join(dir,'b-result.json')),false);
  const raw=JSON.parse(fs.readFileSync(path.join(dir,'b-raw.json')));
  assert.deepEqual([raw.exit,raw.stdout_json.errors,raw.stderr_json],[2,['FREE_RESERVE'],{note:1}]);
  assert.equal(raw.plan.sha256,plan.sha256);
  const lying=guard('lying.mjs',"console.log(JSON.stringify({result:'BLOCKED'}));");
  assert.equal(runCapacityGuard(args(lying,'l')).exit,2);
  const pass=guard('pass.mjs',"console.log(JSON.stringify({result:'PASS',errors:[],authority:'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT'}));");
  const r=runCapacityGuard(args(pass,'p'));assert.equal(r.exit,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.result)),{result:'PASS',errors:[],authority:'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT',plan_sha256:plan.sha256});
  assert.throws(()=>runCapacityGuard(args(pass,'p')),/RESULT_NOT_FRESH/);
  assert.throws(()=>runCapacityGuard({...args(pass,'q'),'guard-sha256':'0'.repeat(64)}),/GUARD_HASH/);
});
