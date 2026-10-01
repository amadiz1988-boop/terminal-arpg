import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {historyFixture,SUPPORT,BEFORE,AFTER,G93} from './krm-history-runtime-support-fixture.mjs';
import {webRuntimeSourceClass} from '../web-runtime-source-policy.mjs';
import {predecessorLease,predecessorNextFence,assertCompositeState} from '../krm-executor-contract.mjs';

test('A: hash-bound FINALIZED predecessor + exact G93 support REPLACE yields composite product fence16 and derived17',t=>{
  const f=historyFixture(),temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,'g96-history-'));
  t.after(()=>{assert.equal(path.dirname(root),temp);fs.rmSync(root,{recursive:true,force:true});});
  for(const [name,bytes]of f.docs){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);}
  fs.mkdirSync(path.join(root,'.local/ro-stack'),{recursive:true});fs.writeFileSync(path.join(root,'.local/ro-stack/KRM_TEST_ROOT'),'isolated');
  const lease=predecessorLease(f.predecessor,root),chain=f.run();
  assert.equal(lease.fencing_generation,15);assert.equal(chain.last.transaction_id,G93);
  assert.equal(chain.last.fence,16);assert.equal(chain.files.find(r=>r.path===SUPPORT).sha256,AFTER);
  assert.equal(f.baseFiles.find(r=>r.path===SUPPORT).sha256,BEFORE);
  const fence=assertCompositeState(root,f.state,{chain,baseRelease:f.baseRelease,closureOptions:{testMode:true}});
  assert.deepEqual(fence,{product_fence:16,current_fence:16,next_fence:17,failed_closure:null});
  assert.equal(predecessorNextFence({web_overlays:[f.overlay]},lease),fence.current_fence+1);
});
for(const sibling of ['ops/ro-stack/anything.mjs','ops/ro-stack/dashboard-helper-outside.mjs'])test('B: reject arbitrary sibling '+sibling,()=>{
  assert.equal(webRuntimeSourceClass(sibling),null);
  assert.throws(()=>historyFixture({supportPath:sibling}).run(),/V2_WEB_ONLY_BOUNDARY/);
});
for(const badClass of ['UNKNOWN',undefined])test('C: reject wrong or missing support class '+String(badClass),()=>{
  const f=historyFixture();f.manifest.files[0].source_class=badClass;f.data.inventory[0].source_class=badClass;f.seal();
  if(badClass===undefined){delete f.manifest.files[0].source_class;delete f.data.inventory[0].source_class;f.seal();}
  assert.throws(f.run,/V2_FILE_IDENTITY/);
});
for(const location of ['baseline','candidate'])test('D: reject private substitution at '+location,()=>{
  const f=historyFixture();
  if(location==='baseline')f.baseFiles[0].source_class='PRIVATE_ASSET_RELEASE';
  else {f.manifest.files[0].source_class='PRIVATE_ASSET_RELEASE';f.data.inventory[0].source_class='PRIVATE_ASSET_RELEASE';}
  f.seal();assert.throws(f.run,/V2_(BASE_INVENTORY|WEB_ONLY_BOUNDARY)/);
});
test('E: reject wrong deployed predecessor preimage SHA',()=>{
  const f=historyFixture();f.dashboard.files[0].production_preimage_sha256='0'.repeat(64);f.seal();
  assert.throws(f.run,/KRM_WEB_OVERLAY_FILE_CHAIN_INVALID/);
});
test('E: reject wrong release-data predecessor preimage SHA',()=>{
  const f=historyFixture();f.data.changes[0].before_sha256='0'.repeat(64);f.seal();assert.throws(f.run,/V2_PREIMAGE_CHANGED/);
});
test('F: reject wrong deploy receipt candidate SHA',()=>{
  const f=historyFixture();f.dashboard.files[0].candidate_sha256='0'.repeat(64);f.seal();
  assert.throws(f.run,/KRM_WEB_OVERLAY_FILE_CHAIN_INVALID/);
});
test('G: support policy cannot bypass release profile exclusion',()=>{
  const f=historyFixture();f.data.changes=[];f.data.inventory[0].sha256=BEFORE;f.manifest.files[0].sha256=BEFORE;f.seal();
  assert.throws(f.run,/KRM_G95_COMPLETE_MANIFEST_CHANGED/);
});
test('H: reject extra changed sibling even when claimed by manifest and receipt',()=>{
  const f=historyFixture(),row={path:'ops/ro-stack/anything.mjs',sha256:'4'.repeat(64),size:1,source_class:'GIT_SOURCE',
    production_preimage:'ABSENT',production_preimage_sha256:null};
  f.manifest.files.push(row);f.data.inventory.push({path:row.path,sha256:row.sha256,size:row.size,source_class:row.source_class});
  f.data.changes.push({path:row.path,operation:'ADD',before_sha256:null,after_sha256:row.sha256});f.final.files.push(row);
  f.dashboard.files_changed.push(row.path);f.dashboard.files.push({path:row.path,production_preimage_sha256:'ABSENT',candidate_sha256:row.sha256});
  f.seal();assert.throws(f.run,/V2_WEB_ONLY_BOUNDARY/);
});
test('I: reject complete manifest bytes tampered after final receipt binding',()=>{
  const f=historyFixture(),ref=f.overlay.complete_manifest;f.docs.set(ref.path,Buffer.from('{}'));
  assert.throws(f.run,/history reference hash changed/);
});
test('J: reject stale release digest even with re-bound complete manifest and receipts',()=>{
  const f=historyFixture();f.data.digest=f.manifest.release_data.digest;f.data.database.schema_after='4'.repeat(64);f.seal({sealData:false});
  assert.throws(f.run,/V2_MANIFEST_DIGEST/);
});
for(const refName of ['final_receipt','closed','lease_released','dashboard_receipt'])test('immutable '+refName+' hash tamper rejects',()=>{
  const f=historyFixture();f.docs.set(f.overlay[refName].path,Buffer.from('{}'));assert.throws(f.run,/history reference hash changed/);
});
for(const field of ['executor_sha','release_manifest_digest','product_version'])test('wrong V2 receipt '+field+' rejects after re-binding',()=>{
  const f=historyFixture();f.final[field]='0'.repeat(field==='executor_sha'?40:64);f.seal({bindIdentity:false});assert.throws(f.run,/V2_OVERLAY_RELEASE_IDENTITY/);
});
// Exercise the replacement reader itself, independently of the governed V2
// release validator, so an earlier gate cannot hide an unsafe reader predicate.
for(const sibling of ['ops/ro-stack/anything.mjs','ops/ro-stack/dashboard-helper-outside.mjs'])test('reader itself rejects ungoverned sibling '+sibling,()=>{
  const f=historyFixture({supportPath:sibling});f.final.schema_version='web-only-login-final-v1';f.seal();
  assert.throws(f.run,/KRM_WEB_OVERLAY_FILE_CHAIN_INVALID/);
});
for(const location of ['baseline','row'])for(const badClass of ['UNKNOWN','PRIVATE_ASSET_RELEASE',undefined])test('reader support class gate '+location+' '+String(badClass),()=>{
  const f=historyFixture();f.final.schema_version='web-only-login-final-v1';
  if(location==='baseline')f.baseFiles[0].source_class=badClass;else f.final.files[0].source_class=badClass;
  f.seal();assert.throws(f.run,/KRM_WEB_OVERLAY_FILE_CHAIN_INVALID/);
});
test('legacy dashboard subtree replacement keeps its original path and class behavior',()=>{
  const legacy='ops/ro-stack/dashboard/legacy-opaque.bin',f=historyFixture({supportPath:legacy});
  assert.equal(webRuntimeSourceClass(legacy),null);f.final.schema_version='web-only-login-final-v1';
  delete f.final.files[0].source_class;f.seal();assert.equal(f.run().files.find(r=>r.path===legacy).sha256,AFTER);
});
