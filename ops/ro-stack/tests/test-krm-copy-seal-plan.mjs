import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {FiniteArchiveSeal,copySealPlan,COPY_SEAL_PLAN} from '../krm-finite-archive.mjs';
import {krmCopyPlanSink,sealPredecessorObjects,sealRolloverConfigPayloads} from '../krm-release-bundle.mjs';
import {hash} from '../krm-executor-contract.mjs';
import {krmDigest} from '../krm-release-identity.mjs';

const roots=[];
const temp=()=>{const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-copy-plan-')));roots.push(r);return r;};
test.after(()=>{for(const r of roots)fs.rmSync(r,{recursive:true,force:true});});
const tree=dir=>fs.existsSync(dir)?fs.readdirSync(dir,{recursive:true}).sort():null;

test('plan-only sink: CURRENT_BASELINE_V1 copy plan, ACCEPTED and other modes unchanged',()=>{
 assert.ok(krmCopyPlanSink(null,true,true,'CURRENT_BASELINE_V1') instanceof FiniteArchiveSeal);
 const finite=new FiniteArchiveSeal();
 assert.equal(krmCopyPlanSink(finite,true,true,'ACCEPTED_BASELINE_V1'),null);
 for(const [planOnly,rollover,closure] of [[false,true,'CURRENT_BASELINE_V1'],[false,true,undefined],[false,false,undefined],[false,true,'ACCEPTED_BASELINE_V1']])
  assert.equal(krmCopyPlanSink(null,planOnly,rollover,closure),null);
 for(const [rollover,closure] of [[true,undefined],[false,'CURRENT_BASELINE_V1'],[false,undefined],[true,'OTHER']])
  assert.throws(()=>krmCopyPlanSink(null,true,rollover,closure),/^Error: KRM_FINITE_ARCHIVE_PLAN_MODE$/);
 // A real CURRENT_BASELINE_V1 seal records its plan once archive_limits are pinned.
 const limits={objects:10,references:10,physical_bytes:1000};
 assert.ok(krmCopyPlanSink(null,false,true,'CURRENT_BASELINE_V1',limits) instanceof FiniteArchiveSeal);
 assert.equal(krmCopyPlanSink(null,false,true,'ACCEPTED_BASELINE_V1',limits),null);
 assert.equal(krmCopyPlanSink(finite,false,true,'ACCEPTED_BASELINE_V1',limits),null);
 assert.throws(()=>krmCopyPlanSink(null,false,true,'CURRENT_BASELINE_V1',{objects:10}),/KRM_FINITE_ARCHIVE_LIMITS_REQUIRED/);
});

test('copy plan hashes every source byte and rejects same-size content changes',()=>{
 const root=temp(),file=path.join(root,'native.exe');fs.writeFileSync(file,'native-AAAA');
 const sha=hash(file),plan=new FiniteArchiveSeal();
 plan.source('native/map-server.exe',file,sha);plan.value('preflight.json',{eligible:true});
 const result=copySealPlan(plan,{schema_version:'x'},'CURRENT_BASELINE_V1',undefined,{planOnly:true}).plan;
 assert.equal(result.schema_version,COPY_SEAL_PLAN);assert.equal(result.evidence_closure,'CURRENT_BASELINE_V1');
 assert.deepEqual(result.files.map(r=>r.path),['bundle.json','native/map-server.exe','preflight.json']);
 const row=result.files.find(r=>r.path==='native/map-server.exe');
 assert.equal(row.sha256,sha.toUpperCase());assert.equal(row.bytes,fs.statSync(file).size);
 assert.equal(result.files.find(r=>r.path==='bundle.json').sha256,krmDigest(Buffer.from(JSON.stringify({schema_version:'x'},null,2)+'\n')).toUpperCase());
 assert.equal(result.physical_bytes,result.files.reduce((n,r)=>n+r.bytes,0));assert.equal(result.objects,3);
 fs.writeFileSync(file,'native-BBBB');
 assert.throws(()=>new FiniteArchiveSeal().source('native/map-server.exe',file,sha),/KRM_FINITE_ARCHIVE_SOURCE_CHANGED/);
});

test('copy plan seals predecessor evidence with full hashes and creates no output',()=>{
 const root=temp(),output=path.join(temp(),'sealed'),prefix='.local/ro-stack/krm-transactions/tx-current/';
 const put=(name,bytes)=>{const f=path.join(root,prefix+name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);
  return {path:prefix+name,sha256:hash(f)};};
 const p={transaction_id:'tx-current',bundle_sha256:'0'.repeat(64),evidence_closure:'CURRENT_BASELINE_V1',
  journal:put('journal.json','{"j":1}'),lease:put('lease.json','{"l":1}'),pending:null,state:put('state.json','{"s":1}'),
  history:[put('bundle/bundle.json','{"b":1}'),put('attempt.json','{"a":1}')]};
 const before=tree(root),plan=new FiniteArchiveSeal();
 const sealed=sealPredecessorObjects({productionRoot:root,output,predecessor:p,testMode:true,archive:plan});
 assert.equal(fs.existsSync(output),false);assert.deepEqual(tree(root),before);
 assert.equal(sealed.predecessor.evidence_closure,'CURRENT_BASELINE_V1');
 assert.equal(sealed.predecessor_evidence.objects.length,5);
 plan.value('preflight.json',{eligible:true});const rows=copySealPlan(plan,{},'CURRENT_BASELINE_V1',undefined,{planOnly:true}).plan.files;
 for(const o of sealed.predecessor_evidence.objects)assert.ok(rows.some(r=>r.path===o.path&&r.sha256===o.sha256));
 fs.writeFileSync(path.join(root,prefix+'attempt.json'),'{"a":2}');
 assert.throws(()=>sealPredecessorObjects({productionRoot:root,output,predecessor:p,testMode:true,archive:new FiniteArchiveSeal()}),/KRM_BUNDLE_SOURCE_CHANGED/);
 assert.equal(fs.existsSync(output),false);
});

test('copy plan config payloads keep coverage and hash checks without writing',()=>{
 const output=path.join(temp(),'sealed'),bytes=Buffer.from('@{ FeatureOverride = $true }');
 const config={rows:[{path:'ops/ro-stack/stack.config.psd1',source:'config/stack.config.psd1',sha256:krmDigest(bytes)},
  {path:'ops/ro-stack/ro-stack.ps1',source:'payload/ops/ro-stack/ro-stack.ps1',sha256:'1'.repeat(64)}],bytes};
 const plan=new FiniteArchiveSeal();sealRolloverConfigPayloads(output,config,plan);
 assert.equal(fs.existsSync(output),false);
 assert.deepEqual(plan.reference('config/stack.config.psd1'),{path:'config/stack.config.psd1',sha256:krmDigest(bytes).toUpperCase()});
 assert.throws(()=>sealRolloverConfigPayloads(output,{...config,bytes:Buffer.from('changed')},new FiniteArchiveSeal()),/KRM_CONFIG_SEAL_COLLISION/);
 assert.throws(()=>sealRolloverConfigPayloads(output,{...config,rows:[config.rows[0],{...config.rows[1],source:'config/x'}]},new FiniteArchiveSeal()),/KRM_CONFIG_PAYLOAD_COVERAGE_INVALID/);
 assert.equal(fs.existsSync(output),false);
});
