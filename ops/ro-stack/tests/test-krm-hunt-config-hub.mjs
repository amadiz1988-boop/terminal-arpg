import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareRolloverConfig,huntSafetyFlagBytes,verifyHuntSafetyHubUpdate} from '../krm-rollover-admission.mjs';
import {verifyKrmHubConfigMode} from '../krm-release-bundle.mjs';
import {applyRolloverConfig} from '../krm-rollover.mjs';
import {assertKrmBoundPredecessorState} from '../krm-release-precheck.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const put=(root,p,b)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return hash(b);};
const json=(root,p,o)=>({path:p,sha256:put(root,p,JSON.stringify(o))});
const hubPaths=['db/import/map_cache.dat','db/import/map_index.txt','conf/import/map_conf.txt',
  'npc/scripts_custom.conf','conf/import/g8l_hub_map.conf','npc/custom/g8l_service_hub.txt',
  'npc/custom/g8l_service_hub_merchant.txt','npc/g8l_service_hub.conf'].map(p=>'.local/ro-stack/rathena/'+p);
function fixture(t) {
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-hunt-config-')));
  t.after(()=>{assert.equal(path.dirname(temp),fs.realpathSync.native(os.tmpdir()));fs.rmSync(temp,{recursive:true,force:true});});
  const root=path.join(temp,'production-fixture'),source=path.join(temp,'source');
  const before=Buffer.from('@{\r\n  WebNativeSupplyPolicyEnabled = $true\r\n  Other = 17\r\n}\r\n');
  const paths=['ops/ro-stack/stack.config.psd1','ops/ro-stack/ro-stack.ps1',...hubPaths];
  const rows=paths.map((p,i)=>{
    const sha256=put(root,p,i===0?before:Buffer.from('retained-'+i));
    return {path:p,source:i===0?'config/stack.config.psd1':i===1?'payload/'+p:'config/'+p,
      sha256,preimage_sha256:hash('older-'+i)};
  });
  const sourceHash=put(source,paths[0],before),bytes=huntSafetyFlagBytes(before,true);
  const c={path:paths[0],launcher_path:paths[1],preimage_sha256:rows[0].sha256,source_sha256:sourceHash,
    sha256:hash(bytes),launcher_sha256:rows[1].sha256,mode:'APPLY',changed_keys:['WebHuntSafetyEnabled'],value:true};
  const contract={rollover:{config:c,hub_package:{targets:rows.slice(2).map(r=>({path:r.path,sha256:r.sha256,preimage_sha256:r.sha256}))}}};
  const baseline={bundle:{config:rows,config_identity_sha256:hash(JSON.stringify(rows))}};
  const manifest={files:[{path:paths[1],sha256:rows[1].sha256,production_preimage_sha256:rows[1].sha256,source_class:'GIT_SOURCE'}]};
  return {root,source,before,bytes,rows,c,contract,baseline,manifest,
    prepare:()=>prepareRolloverConfig(root,source,manifest,baseline,contract)};
}
function stage(f) {
  const prepared=f.prepare(),txRoot=path.join(f.root,'.local/fixture-tx'),bundleRoot=path.join(txRoot,'bundle');
  for(const p of prepared.payloads)put(bundleRoot,p.source,p.bytes);
  put(bundleRoot,prepared.rows[1].source,fs.readFileSync(path.join(f.root,prepared.rows[1].path)));
  const backups=prepared.rows.map(r=>({path:r.path,sha256:r.preimage_sha256,action:'RESTORE_PREIMAGE',
    backup_path:'.local/fixture-tx/rollback/'+r.path}));
  for(const r of backups)put(f.root,r.backup_path,fs.readFileSync(path.join(f.root,r.path)));
  const rollback=json(f.root,'.local/fixture-tx/rollback.json',{config_preimages:backups});
  json(txRoot,'journal.json',{rollback});
  const bundle={config:prepared.rows,config_mode:'APPLY',config_identity_sha256:hash(JSON.stringify(prepared.rows))};
  let checks=0;
  return {prepared,backups,ctx:{root:f.root,txRoot,bundleRoot,bundle,contract:f.contract,
    transactionId:'fixture-hunt',assertOwned:()=>{checks++;}},checks:()=>checks};
}
test('HUNT Hub prepare retains all ten rows and exact absent-key preimage',t=>{
  const f=fixture(t),p=f.prepare();
  assert.equal(p.rows.length,10);assert.equal(p.payloads.length,9);assert.equal(p.evidence.preserved_hub_targets,8);
  assert.deepEqual(p.bytes,f.bytes);assert.deepEqual(fs.readFileSync(path.join(f.root,f.c.path)),f.before);
  assert.equal(p.rows[0].sha256,hash(f.bytes));
  for(let i=1;i<10;i++)assert.deepEqual(p.rows[i],{...f.rows[i],preimage_sha256:f.rows[i].sha256});
  assert.ok(verifyHuntSafetyHubUpdate(p.rows,f.baseline.bundle,f.contract));
  assert.ok(verifyKrmHubConfigMode({config:p.rows,config_mode:'APPLY'},f.baseline.bundle,f.contract));
});
for(const [name,change,code] of [
  ['wrong key',f=>f.c.changed_keys=['Other'],/KRM_HUB_CONFIG_CONTRACT_INVALID/],
  ['wrong path',f=>{put(f.root,'other.psd1',f.before);put(f.source,'other.psd1',f.before);f.c.path='other.psd1';},/KRM_HUNT_HUB_CONTRACT/],
  ['wrong value',f=>f.c.value=false,/KRM_HUNT_HUB_CONTRACT/],
  ['wrong source hash',f=>f.c.source_sha256='0'.repeat(64),/KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED/],
  ['wrong source bytes',f=>put(f.source,f.c.path,'different'),/KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED/],
  ['wrong preimage hash',f=>f.c.preimage_sha256='0'.repeat(64),/KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED/],
  ['wrong postimage',f=>f.c.sha256='0'.repeat(64),/KRM_HUNT_FLAG_HASH_CHANGED/],
  ['live config drift',f=>put(f.root,f.c.path,'different'),/KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED/],
  ['Hub drift',f=>put(f.root,hubPaths[3],'different'),/KRM_FILE_STATE_CHANGED/],
  ['Hub missing row',f=>f.contract.rollover.hub_package.targets.pop(),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['Hub reordered',f=>f.contract.rollover.hub_package.targets.reverse(),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['Hub changed hash',f=>f.contract.rollover.hub_package.targets[0].sha256='0'.repeat(64),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['Hub changed preimage',f=>f.contract.rollover.hub_package.targets[0].preimage_sha256='0'.repeat(64),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['missing baseline row',f=>f.baseline.bundle.config.pop(),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['wrong baseline identity',f=>f.baseline.bundle.config_identity_sha256='0'.repeat(64),/KRM_HUNT_HUB_UNRELATED_CHANGE/],
  ['launcher changed',f=>f.manifest.files[0].sha256='0'.repeat(64),/KRM_HUNT_HUB_LAUNCHER_CHANGED/],
  ['launcher preimage changed',f=>f.manifest.files[0].production_preimage_sha256='0'.repeat(64),/KRM_HUNT_HUB_LAUNCHER_CHANGED/],
  ['launcher source class',f=>f.manifest.files[0].source_class='PRIVATE_ASSET_RELEASE',/KRM_HUNT_HUB_LAUNCHER_CHANGED/]
])test('HUNT Hub rejects '+name,t=>{const f=fixture(t);change(f);assert.throws(f.prepare,code);});
test('HUNT Hub sealed verification rejects extra edits and adoption mode',t=>{
  const f=fixture(t),p=f.prepare();
  const edited=structuredClone(p.rows);edited[2].sha256='0'.repeat(64);
  assert.throws(()=>verifyHuntSafetyHubUpdate(edited,f.baseline.bundle,f.contract),/KRM_HUNT_HUB_UNRELATED_CHANGE/);
  assert.throws(()=>verifyKrmHubConfigMode({config:p.rows,config_mode:'ADOPT'},f.baseline.bundle,f.contract),/KRM_HUNT_HUB_CONFIG_MODE/);
});
test('HUNT Hub apply writes exactly one row and leaves nine file identities unchanged',async t=>{
  const f=fixture(t),s=stage(f),before=f.rows.slice(1).map(r=>fs.statSync(path.join(f.root,r.path),{bigint:true}));
  const events=[];const result=await applyRolloverConfig(s.ctx,async event=>events.push(event));
  assert.deepEqual(events,['config:file:0']);assert.deepEqual(fs.readFileSync(path.join(f.root,f.c.path)),f.bytes);
  assert.equal(result.files.length,10);assert.ok(s.checks()>0);
  f.rows.slice(1).forEach((r,i)=>{
    const st=fs.statSync(path.join(f.root,r.path),{bigint:true}),old=before[i];
    for(const k of ['ino','size','mtimeNs','ctimeNs'])assert.equal(st[k],old[k],r.path+' '+k);
  });
  assert.deepEqual(fs.readFileSync(path.join(f.root,s.backups[0].backup_path)),f.before);
  await assert.rejects(()=>applyRolloverConfig(s.ctx),/KRM_FILE_STATE_CHANGED/);
});
test('HUNT Hub apply rejects corrupt backup before writing the flag',async t=>{
  const f=fixture(t),s=stage(f);put(f.root,s.backups[0].backup_path,'corrupt');
  await assert.rejects(()=>applyRolloverConfig(s.ctx),/KRM_CONFIG_BACKUP_CHANGED/);
  assert.deepEqual(fs.readFileSync(path.join(f.root,f.c.path)),f.before);
});
test('HUNT Hub apply interruption preserves exact rollback bytes and all Hub files',async t=>{
  const f=fixture(t),s=stage(f);
  await assert.rejects(()=>applyRolloverConfig(s.ctx,async()=>{throw Error('INTERRUPTED_AFTER_CONFIG');}),/INTERRUPTED_AFTER_CONFIG/);
  assert.deepEqual(fs.readFileSync(path.join(f.root,f.c.path)),f.bytes);
  assert.deepEqual(fs.readFileSync(path.join(f.root,s.backups[0].backup_path)),f.before);
  for(const r of f.rows.slice(1))assert.equal(hash(fs.readFileSync(path.join(f.root,r.path))),r.sha256);
});
test('HUNT failed-control precheck binds actual product and terminal revision without mutation',()=>{
  const p={product:{deploy_id:'product',fence:29,native_sha:'a'.repeat(40),asset_sha:'b'.repeat(40),receipt_sha256:'c'.repeat(64)},
    transaction:{transaction_id:'failed',status:'FAILED_CLOSED',fence:30,revision:4,receipt_sha256:'d'.repeat(64)}};
  const s={current_deploy_id:'product',fencing_generation:30,current_native_git_sha:p.product.native_sha,
    current_asset_git_sha:p.product.asset_sha,last_deploy_receipt_sha256:p.product.receipt_sha256,
    production_drift:'CLOSED',deployment_lease:'RELEASED',pending_krm_transaction:null,
    latest_deployment_transaction_state:{...p.transaction},
    last_failed_transaction_closure:{transaction_id:'failed',fencing_generation:30,terminal_receipt:{sha256:p.transaction.receipt_sha256}}};
  const original=structuredClone(s);assert.ok(assertKrmBoundPredecessorState(p,s));assert.deepEqual(s,original);
  for(const mutate of [
    x=>x.current_deploy_id='failed',x=>x.fencing_generation=29,
    x=>x.last_deploy_receipt_sha256='0'.repeat(64),x=>x.current_native_git_sha='0'.repeat(40),
    x=>x.production_drift='OPEN',x=>x.deployment_lease='ACTIVE',x=>x.pending_krm_transaction='other',
    x=>delete x.last_failed_transaction_closure,x=>x.last_failed_transaction_closure.terminal_receipt.sha256='0'.repeat(64),
    x=>x.last_failed_transaction_closure.fencing_generation=29,
    x=>x.latest_deployment_transaction_state.revision=3,x=>x.latest_deployment_transaction_state.status='FINALIZED',
    x=>x.latest_deployment_transaction_state.transaction_id='other',x=>delete x.latest_deployment_transaction_state
  ]){const changed=structuredClone(s);mutate(changed);assert.throws(()=>assertKrmBoundPredecessorState(p,changed),/KRM_SEAL_BINDING_/);}
});
