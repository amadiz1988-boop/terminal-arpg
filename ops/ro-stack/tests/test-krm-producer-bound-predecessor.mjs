import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KRM } from '../krm-release-identity.mjs';
import { verifiedPredecessorOwner,read,at } from '../krm-executor-contract.mjs';
import { inspectAppliedRolloverHistory } from '../krm-rollover-admission.mjs';

// Read-only against a real finalized producer-bound predecessor (no writes).
const root=process.env.G111_PRODUCER_PREDECESSOR_ROOT,contractFile=process.env.G111_PRODUCER_CONTRACT;
const id='G108_SERVICE_INDEX_20261006_bfd4c1a',base='.local/ro-stack/krm-transactions/'+id;
test('producer-bound finalized predecessor proves its owner through its own sealed binding',{skip:!root},()=>{
  const b=read(at(root,base+'/bundle/bundle.json')),spec={transaction_id:id,bundle_sha256:read(at(root,base+'/journal.json')).bundle_sha256};
  assert.equal(verifiedPredecessorOwner(spec,root,b),'G8L-108');
  assert.equal(verifiedPredecessorOwner(spec,root),'G8L-108','owner resolves without a caller-supplied bundle');
  assert.equal(verifiedPredecessorOwner({transaction_id:'legacy'},root,{owner_task_id:KRM.owner}),KRM.owner);
  assert.throws(()=>verifiedPredecessorOwner({...spec,bundle_sha256:'0'.repeat(64)},root,b),/OWNER_UNBOUND/);
  assert.throws(()=>verifiedPredecessorOwner({...spec,transaction_id:'foreign'},root,b),/OWNER_UNBOUND/);
  assert.throws(()=>verifiedPredecessorOwner(spec,root,{...b,owner_task_id:'G8L-999'}),/BUNDLE_CHANGED/);
});
test('predecessor SQL rows are checked against the current release contract',{skip:!root||!contractFile},()=>{
  const contract=read(contractFile),b=read(at(root,base+'/bundle/bundle.json')),j=read(at(root,base+'/journal.json'));
  assert.equal(b.sql.length,5);assert.equal(KRM.sql.length,4);
  const history=inspectAppliedRolloverHistory(root,b,j,j.lease,j.bundle_sha256,id,{objectFormat:true,evidenceClosure:'ACCEPTED_BASELINE_V1',contract});
  assert.ok(history.length>0);
  const wrong=structuredClone(contract);wrong.sql[4]={...wrong.sql[4],git_blob_sha256:'0'.repeat(64)};
  assert.throws(()=>inspectAppliedRolloverHistory(root,b,j,j.lease,j.bundle_sha256,id,{objectFormat:true,evidenceClosure:'ACCEPTED_BASELINE_V1',contract:wrong}),/SQL_IDENTITY_CHANGED/);
});