import assert from 'node:assert/strict';
import {test} from 'node:test';
import {krmNativeRollbackRows} from '../krm-successor-contract.mjs';
const hash='ab'.repeat(32),row={path:'conf/card_synthesis_pools.json',sha256:hash};
test('identical restored Native paths have one logical preimage without changing inputs',()=>{
  const rows=[row,{...row,sha256:hash.toUpperCase(),action:'RESTORE_PREIMAGE'}];
  const before=structuredClone(rows);
  assert.deepEqual(krmNativeRollbackRows(rows),[row]);
  assert.deepEqual(rows,before);
});
test('distinct Native paths retain coverage and order',()=>{
  const rows=[row,{...row,path:'conf/world_tree_job_change.json'}];
  assert.deepEqual(krmNativeRollbackRows(rows),rows);
});
for(const [name,duplicate] of [
  ['different hash',{...row,sha256:'cd'.repeat(32)}],
  ['missing hash',{...row,sha256:null}],
  ['remove action',{...row,action:'REMOVE_CREATED_PATH'}],
  ['unknown action',{...row,action:'OTHER'}],
])test('duplicate Native path rejects '+name,()=>{
  assert.throws(()=>krmNativeRollbackRows([row,duplicate]),/KRM_ROLLBACK_COVERAGE_INVALID/);
  assert.throws(()=>krmNativeRollbackRows([duplicate,row]),/KRM_ROLLBACK_COVERAGE_INVALID/);
});
