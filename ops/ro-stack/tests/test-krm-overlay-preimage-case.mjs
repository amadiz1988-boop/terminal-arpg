import test from 'node:test';import assert from 'node:assert/strict';
import {webOverlayScopeBaseline} from '../krm-executor-contract.mjs';
import {dataHash} from '../krm-release-data.mjs';
const fixture=()=>{const rows=[{path:'a',sha256:'a'.repeat(64),source_class:'GIT_SOURCE'},{path:'b',sha256:'b'.repeat(64),source_class:'PRIVATE_ASSET_RELEASE'}];
  return {rows,m:{files:rows.map(r=>({...r,production_preimage_sha256:r.sha256.toUpperCase()})),release_data:{changes:[],predecessor:{product:{inventory_sha256:dataHash(rows.map(r=>({...r,sha256:r.sha256.toUpperCase()})))}}}}};};
test('overlay uses authenticated preimage case without mutating prior rows',()=>{const {m,rows}=fixture(),before=structuredClone(rows);
  assert.deepEqual(webOverlayScopeBaseline(m,rows).map(r=>r.sha256),rows.map(r=>r.sha256.toUpperCase()));assert.deepEqual(rows,before);
  m.release_data.predecessor.product.inventory_sha256=dataHash(rows);assert.equal(webOverlayScopeBaseline(m,rows),rows);});
for(const [name,change]of [['changed byte',m=>m.files[0].production_preimage_sha256='c'.repeat(64)],
 ['missing preimage',m=>delete m.files[0].production_preimage_sha256],['source class',m=>m.files[0].source_class='PRIVATE_ASSET_RELEASE'],
 ['wrong digest',m=>m.release_data.predecessor.product.inventory_sha256='0'.repeat(64)]])
 test('overlay rejects '+name,()=>{const {m,rows}=fixture();change(m);assert.throws(()=>webOverlayScopeBaseline(m,rows),/KRM_OVERLAY_PREIMAGE/);});
test('changed and deleted rows use exact before hash, not postimage',()=>{const {m,rows}=fixture();m.files[0].sha256='c'.repeat(64);m.files.pop();
  m.release_data.changes=[{path:'a',operation:'REPLACE',before_sha256:'A'.repeat(64)},{path:'b',operation:'DELETE',before_sha256:'B'.repeat(64)}];
  assert.equal(webOverlayScopeBaseline(m,rows)[0].sha256,'A'.repeat(64));m.release_data.changes[0].before_sha256='C'.repeat(64);
  assert.throws(()=>webOverlayScopeBaseline(m,rows),/KRM_OVERLAY_PREIMAGE_IDENTITY/);});
