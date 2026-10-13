import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {bytesHash} from '../krm-release-data.mjs';
import {deploymentMonitor} from '../dashboard/deployment-status-read-model.mjs';

const STATE='.local/ro-stack/production-deployment-state.json',LEASE='.local/ro-stack/production-deployment-lease/lease.json';
const PENDING='.local/ro-stack/krm-successor.pending.json',dir=id=>'.local/ro-stack/krm-transactions/'+id+'/';
function fixture(t,{web=false}={}){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-monitor-paths-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,b)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});
    const bytes=Buffer.from(typeof b==='string'?b:JSON.stringify(b));fs.writeFileSync(path.join(root,p),bytes);return {path:p,sha256:bytesHash(bytes)};};
  const krmTx=(id,owner)=>{const manifest=put(dir(id)+'bundle/manifest.json',{files:[{path:'ops/ro-stack/dashboard/app.js',sha256:'A'.repeat(64)}]});
    const b={schema_version:'krm-release-bundle-v2',owner_task_id:owner,native:[],files:[],manifest:{path:'manifest.json',sha256:manifest.sha256}};
    return {manifest,b,bundle:put(dir(id)+'bundle/bundle.json',b)};};
  const old=krmTx('PRODUCT','G8L-160'),cur=krmTx('APPLIED_NATIVE','G8L-166');
  const webManifest=web?put(dir('PRODUCT')+'manifest.json',{files:[{path:'public/a.png',sha256:'B'.repeat(64)}]}):null;
  const receipt=put(dir('PRODUCT')+'final-receipt.json',{schema_version:web?'web-only-deployment-receipt-v1':'krm-deployment-receipt-v1',
    result:'PROMOTED',transaction_id:'PRODUCT',product_version:'PRODUCT',...(web?{complete_manifest:webManifest}:{bundle:old.bundle})});
  const lease={status:'ACTIVE',transaction_id:'APPLIED_NATIVE',owner_task_id:'G8L-166',lease_id:'L',fencing_generation:41,bundle_sha256:cur.bundle.sha256};
  const stages=Object.fromEntries(['native','web','health'].map(s=>[s,put(dir('APPLIED_NATIVE')+'stages/'+s+'.json',{result:'COMPLETE',stage:s})]));
  const journal={schema_version:'krm-executor-journal-v1',transaction_id:'APPLIED_NATIVE',owner_task_id:'G8L-166',lease,
    bundle_sha256:cur.bundle.sha256,revision:12,status:'APPLIED',stages};
  put(dir('APPLIED_NATIVE')+'journal.json',journal);
  put(STATE,{current_deploy_id:'PRODUCT',fencing_generation:41,production_drift:'OPEN',
    last_successful_product_version:{deploy_id:'PRODUCT',receipt_sha256:receipt.sha256}});
  put(LEASE,lease);put(PENDING,lease);
  const monitor=()=>deploymentMonitor(root,{runnerRoot:path.join(root,'no-runs'),now:'2026-10-13T00:00:00.000Z'});
  return {root,put,old,cur,journal,stages,monitor};
}
test('monitor reads the KRM v2 bundle manifest for the active Native transaction and the finalized product',t=>{
  const m=fixture(t).monitor();
  assert.deepEqual(m.errors,[]);
  assert.equal(m.transaction.status,'APPLIED');assert.equal(m.transaction.recovery_required,false);
  assert.equal(m.last_successful_product.verified,true);assert.equal(m.product_success,true);
  assert.match(m.anchors.manifest.path,/APPLIED_NATIVE\/bundle\/manifest\.json$/);
  assert.deepEqual(m.phases.map(p=>p.status),['NOT_PROVEN','HASH_BOUND_COMPLETE','HASH_BOUND_COMPLETE','NOT_PROVEN','NOT_PROVEN','NOT_PROVEN']);
  assert.equal(m.phases[2].evidence.length,3);
});
test('legacy Web complete_manifest receipts keep their old read path',t=>{
  const m=fixture(t,{web:true}).monitor();
  assert.deepEqual(m.errors,[]);assert.equal(m.last_successful_product.verified,true);
});
function finalized(t){
  const f=fixture(t),id='APPLIED_NATIVE',receipt=f.put(dir(id)+'final-receipt.json',{schema_version:'krm-deployment-receipt-v1',
    result:'PROMOTED',transaction_id:id,product_version:id,bundle:f.cur.bundle});
  f.put(dir(id)+'journal.json',{...f.journal,status:'FINALIZED',revision:13,final_receipt:receipt});
  f.put(dir(id)+'lease-released.json',{transaction_id:id,terminal_receipt:receipt});f.put(dir(id)+'closed.json',{transaction_id:id,receipt});
  f.put(STATE,{current_deploy_id:id,fencing_generation:41,production_drift:'CLOSED',deployment_lease:'RELEASED',
    last_successful_product_version:{deploy_id:id,receipt_sha256:receipt.sha256}});
  fs.rmSync(path.join(f.root,LEASE));fs.rmSync(path.join(f.root,PENDING));
  return {...f,id,receipt};
}
test('a finalized Native KRM transaction is verified without a Web terminal intent',t=>{
  const m=finalized(t).monitor();
  assert.deepEqual(m.errors,[]);assert.equal(m.transaction.status,'FINALIZED');assert.equal(m.transaction.terminal_prefix,7);
  assert.equal(m.transaction.recovery_required,false);assert.equal(m.product_success,true);
  assert.ok(m.phases.every(p=>p.status==='RECEIPT_BOUND_COMPLETE'));
});
for(const [name,mutate,error] of [
  ['lease still present',f=>f.put(LEASE,{transaction_id:f.id}),'NATIVE_TERMINAL_LEASE_OPEN'],
  ['closed receipt missing',f=>fs.rmSync(path.join(f.root,dir(f.id)+'closed.json')),'NATIVE_TERMINAL_CLOSURE_INCOMPLETE'],
  ['released receipt rebound',f=>f.put(dir(f.id)+'lease-released.json',{transaction_id:f.id,terminal_receipt:{path:f.receipt.path,sha256:'0'.repeat(64)}}),'NATIVE_TERMINAL_CLOSURE_INCOMPLETE'],
])test('finalized Native monitor fails closed on '+name,t=>{
  const f=finalized(t);mutate(f);const m=f.monitor();
  assert.ok(m.errors.includes(error),JSON.stringify(m.errors));assert.equal(m.product_success,false);assert.equal(m.transaction.recovery_required,true);
});
for(const [name,mutate,error] of [
  ['current manifest drift',f=>f.put(f.cur.manifest.path,{files:[]}),'KRM_BUNDLE_MANIFEST_CHANGED'],
  ['current bundle drift',f=>f.put(f.cur.bundle.path,{...f.cur.b,owner_task_id:'other'}),'KRM_BUNDLE_UNVERIFIED'],
  ['finalized bundle drift',f=>f.put(f.old.bundle.path,{...f.old.b,native:[1]}),'FINAL_MANIFEST_UNVERIFIED'],
  ['finalized manifest drift',f=>f.put(f.old.manifest.path,{files:[]}),'FINAL_MANIFEST_UNVERIFIED'],
  ['stage drift',f=>f.put(f.stages.web.path,{}),'PHASE_REFERENCE_CHANGED'],
])test('monitor fails closed on '+name,t=>{
  const f=fixture(t);mutate(f);const m=f.monitor();
  assert.ok(m.errors.includes(error),JSON.stringify(m.errors));
  assert.equal(m.transaction.status,'UNKNOWN');assert.equal(m.transaction.recovery_required,true);
  assert.ok(m.phases.every(p=>p.status==='NOT_PROVEN'));
});
