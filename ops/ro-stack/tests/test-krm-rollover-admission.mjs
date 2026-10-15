import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {KRM,krmDigest} from '../krm-release-identity.mjs';
import {prepareRolloverConfig,inspectRolloverPredecessor,inspectAppliedRolloverHistory,verifyPredecessorRollback,effectivePredecessorInventoryHash} from '../krm-rollover-admission.mjs';
import {dataHash} from '../krm-release-data.mjs';
import {writeNew,at,reference,STATE} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {sealPredecessorObjects} from '../krm-release-bundle.mjs';
import {BUNDLE_V2,verifyPredecessorObjects,verifyHistoryReference,predecessorEvidence,hash} from '../krm-executor-contract.mjs';

function fixture() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-admission-')),source=path.join(root,'source');
  const put=(base,p,data)=>{const file=at(base,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);return krmDigest(data);};
  const old=structuredClone(KRM.rollover);
  // This fixture proves the pre-Hub two-file config contract.
  delete KRM.rollover.hub_package;
  // These fixtures prove the APPLIED-predecessor contract.
  delete KRM.rollover.predecessor.terminal;delete KRM.rollover.predecessor.final_receipt_sha256;delete KRM.rollover.asset_additions;
  delete KRM.rollover.predecessor.web_overlays;
  const before="\ufeff@{\r\n  PersistentAgentServiceNpcAllowlist = @('Kafra','Tool Dealer#Extended_Prt')\r\n  WebM1AcceptanceFixtureEnabled = $true # preserve override\r\n}\r\n";
  const after=before.replace("@('Kafra','Tool Dealer#Extended_Prt')","@('Kafra','Tool Dealer#Extended_Prt','Hollgrehenn')\r\n  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn')");
  const c=KRM.rollover.config;
  c.mode='APPLY';KRM.rollover.native_mode='APPLY';
  c.changed_keys=['PersistentAgentServiceNpcAllowlist','PersistentAgentRefineNpcAllowlist'];
  c.preimage_sha256=put(root,c.path,before);c.sha256=krmDigest(after);c.source_sha256=put(source,c.path,after);
  c.launcher_sha256=put(source,c.launcher_path,'new launcher');
  const pre=put(root,c.launcher_path,'old launcher');
  const manifest={files:[{path:c.launcher_path,source_class:'GIT_SOURCE',sha256:c.launcher_sha256,production_preimage_sha256:pre}]};
  return {root,source,before,after,manifest,put,close:()=>{KRM.rollover=old;fs.rmSync(root,{recursive:true,force:true});}};
}
test('effective predecessor inventory retains final projection and ignores metadata/order only',()=>{
  const a={path:'a.js',sha256:'a'.repeat(64),source_class:'GIT_SOURCE'},
    z={path:'z.png',sha256:'b'.repeat(64),source_class:'PRIVATE_ASSET_RELEASE'};
  const expected=dataHash([a,z]);
  assert.equal(effectivePredecessorInventoryHash([{...z,size:27,source:'sealed/z'},a]),expected);
  assert.notEqual(effectivePredecessorInventoryHash([a]),expected);
  assert.notEqual(effectivePredecessorInventoryHash([a,{...z,sha256:'c'.repeat(64)}]),expected);
  assert.notEqual(effectivePredecessorInventoryHash([a,{...z,source_class:'GIT_SOURCE'}]),expected);
  // Aggregate inventory digest preserves existing serialized hash case.
  assert.notEqual(effectivePredecessorInventoryHash([{...a,sha256:a.sha256.toUpperCase()},z]),expected);
});

test('pre-Native config keeps BOM CRLF and unrelated Production overrides byte exact',()=>{
  const f=fixture();try {
    const x=prepareRolloverConfig(f.root,f.source,f.manifest);
    assert.equal(x.bytes.toString('utf8'),f.after);assert.equal(x.rows.length,2);
    assert.equal(fs.readFileSync(at(f.root,KRM.rollover.config.path),'utf8'),f.before);
    assert.equal(x.evidence.unrelated_bytes_preserved,true);
  } finally {f.close();}
});
test('config admission rejects CRLF to LF conversion despite equal normalized text',()=>{
  const f=fixture();try {
    const changed=f.before.replace(/\r\n/g,'\n');
    assert.notEqual(changed,f.before);f.put(f.root,KRM.rollover.config.path,changed);
    assert.throws(()=>prepareRolloverConfig(f.root,f.source,f.manifest),/KRM_CONFIG/);
  } finally {f.close();}
});
for(const name of ['preimage','source','launcher','derived config','duplicate key','extra NPC'])test('config admission rejects '+name,()=>{
  const f=fixture();try {
    const c=KRM.rollover.config;
    if(name==='preimage')f.put(f.root,c.path,f.before+' ');
    if(name==='source')f.put(f.source,c.path,f.after+' ');
    if(name==='launcher')f.manifest.files[0].sha256='a'.repeat(64);
    if(name==='derived config')c.sha256='b'.repeat(64);
    if(name==='duplicate key')c.preimage_sha256=f.put(f.root,c.path,f.before+"PersistentAgentServiceNpcAllowlist = @('extra')\r\n");
    if(name==='extra NPC')c.source_sha256=f.put(f.source,c.path,f.after.replace("'Hollgrehenn')","'Hollgrehenn','arbitrary')"));
    assert.throws(()=>prepareRolloverConfig(f.root,f.source,f.manifest),/KRM_CONFIG/);
  }finally{f.close();}
});

test('predecessor rollback preserves absent Native config semantics and existing backups',()=>{
  const f=fixture();try{
    const native={path:'.local/ro-stack/rathena/conf/card_synthesis_pools.json',preimage_sha256:null},
      restored={path:'old.exe',sha256:f.put(f.root,'backup.exe','old'),backup_path:'backup.exe'},
      added={path:native.path,sha256:null,action:'REMOVE_CREATED_PATH'},
      b={native:[native]},r={automatic_destructive_sql:false,sql:KRM.rollback.sql,native_preimages:[restored,added],web_preimages:[]};
    assert.equal(verifyPredecessorRollback(f.root,r,b),true);
    for(const change of [r=>r.native_preimages[1].action='RESTORE_PREIMAGE',r=>r.native_preimages[1].path='unbound',
      r=>r.native_preimages[1].backup_path='unexpected',r=>r.native_preimages[0].sha256='0'.repeat(64)]){
      const bad=structuredClone(r);change(bad);assert.throws(()=>verifyPredecessorRollback(f.root,bad,b),/KRM_PREDECESSOR_ROLLBACK/);
    }
    assert.throws(()=>verifyPredecessorRollback(f.root,r,{native:[{...native,preimage_sha256:'0'.repeat(64)}]}),/KRM_PREDECESSOR_ROLLBACK_INVALID/);
  }finally{f.close();}
});

test('predecessor admission requires bound COMPLETE history and refuses asset or SQL identity drift',()=>{
  const f=fixture();try {
    const s=KRM.rollover.predecessor,tx='.local/ro-stack/krm-transactions/'+s.transaction_id;
    const add=(p,v)=>{writeNew(at(f.root,p),v);return reference(f.root,at(f.root,p));};
    const byte=f.put(f.root,'public/ro/asset.png','private asset');
    const row={path:'public/ro/asset.png',sha256:byte,source_class:'PRIVATE_ASSET_RELEASE'};
    const manifest={files:[{...row,production_preimage_sha256:byte}]};
    const rollback={automatic_destructive_sql:false,sql:KRM.rollback.sql,native_preimages:[],web_preimages:[]};
    const rb=add(tx+'/rollback.json',rollback);
    const priorManifest=add(tx+'/bundle/manifest.json',manifest);
    const proof=add(tx+'/bundle/preflight.json',{eligible:true,admission_manifest_sha256:priorManifest.sha256});
    const b={owner_task_id:KRM.owner,release:s.release,files:[row],native:[],sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256})),
      manifest:{...priorManifest,path:'manifest.json'},preflight:{...proof,path:'preflight.json'}};
    const br=add(tx+'/bundle/bundle.json',b);s.bundle_sha256=br.sha256;
    const lease={status:'ACTIVE',lease_id:s.lease_id,transaction_id:s.transaction_id,owner_task_id:KRM.owner,bundle_sha256:br.sha256};
    add(KRM_LEASE,lease);add(KRM_PENDING,{...lease,release:s.release});
    add(STATE,{production_drift:'OPEN',pending_krm_transaction:s.transaction_id,drift_reason:'KRM_SUCCESSOR_PENDING'});
    const stages={};
    for(const stage of [...KRM.sql.map((_,i)=>'sql-'+i),'native','assets','web']) {
      let actual={};
      if(stage.startsWith('sql-'))actual={state:'AFTER',evidence:{sha256:b.sql[Number(stage.slice(4))].sha256}};
      if(stage==='assets'||stage==='web')actual={receipt:add(tx+'/payload/'+stage+'/deploy-receipt.json',{
        ...lease,result:'COMPLETE',phase:stage,files:stage==='assets'?[{...row,preimage_sha256:null}]:[]})};
      stages[stage]=add(tx+'/stages/'+stage+'.json',{...lease,stage,result:'COMPLETE',actual});
    }
    const journal=add(tx+'/journal.json',{status:'APPLIED',revision:s.journal_revision,transaction_id:s.transaction_id,
      owner_task_id:KRM.owner,bundle_sha256:br.sha256,lease,stages,rollback:rb});
    s.journal_sha256=journal.sha256;
    const result=inspectRolloverPredecessor(f.root,manifest);
    assert.equal(result.predecessor.transaction_id,s.transaction_id);
    assert.equal(result.productionHashesMatch,true);
    assert.equal(result.effective_inventory_sha256,dataHash([row]));
    manifest.files[0].sha256='a'.repeat(64);
    assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/ASSET_IDENTITY_CHANGED/);
    manifest.files[0].sha256=byte;
    f.put(f.root,row.path,'changed');assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/FILE_STATE_CHANGED/);
    f.put(f.root,row.path,'private asset');
    add(tx+'/closed.json',{});assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/ALREADY_TERMINAL/);
  }finally{f.close();}
});

test('current baseline seals direct Web ownership and rejects missing or changed proof',()=>{
  const f=fixture(),output=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-ownership-seal-')));try {
    const id='OWNERSHIP',tx='.local/ro-stack/krm-transactions/'+id;
    const add=(p,v)=>{writeNew(at(f.root,p),v);return reference(f.root,at(f.root,p));};
    const relative=r=>({...r,path:path.posix.basename(r.path)});
    const b={owner_task_id:KRM.owner,native:[],files:[],sql:[],
      preflight:relative(add(tx+'/bundle/preflight.json',{})),
      manifest:relative(add(tx+'/bundle/manifest.json',{})),
      baseline:relative(add(tx+'/bundle/baseline.json',{}))};
    const bundleRef=add(tx+'/bundle/bundle.json',b);
    const lease={lease_id:'ownership-lease',transaction_id:id,owner_task_id:KRM.owner,bundle_sha256:bundleRef.sha256};
    const ownership=add(tx+'/payload/web/dashboard-start-ownership.json',{schema_version:'fixture-hash-bound-ownership'});
    const stages={};
    for(const stage of ['sql-0','sql-1','sql-2','native','assets','web']) {
      if(stage.startsWith('sql-'))continue;
      const actual=stage==='native'?{}:{receipt:add(tx+'/payload/'+stage+'/deploy-receipt.json',{
        ...lease,result:'COMPLETE',phase:stage,files:[],...(stage==='web'?{job_independence:ownership}:{})})};
      stages[stage]=add(tx+'/stages/'+stage+'.json',{...lease,stage,result:'COMPLETE',actual});
    }
    const journal={stages};
    const run=()=>inspectAppliedRolloverHistory(f.root,b,journal,lease,bundleRef.sha256,id,
      {testMode:true,objectFormat:true,evidenceClosure:'CURRENT_BASELINE_V1'});
    const history=run();
    assert.deepEqual(history.filter(r=>r.path===ownership.path),[ownership]);
    const predecessor={transaction_id:id,bundle_sha256:bundleRef.sha256,history,
      journal:add(tx+'/journal.json',journal),lease:null,pending:null,state:add(STATE,{})};
    const sealed={schema_version:BUNDLE_V2,...sealPredecessorObjects({productionRoot:fs.realpathSync.native(f.root),output,predecessor,testMode:true})};
    assert.equal(predecessorEvidence(sealed,output,ownership).value.schema_version,'fixture-hash-bound-ownership');
    assert.throws(()=>predecessorEvidence(sealed,output,{...ownership,sha256:'0'.repeat(64)}),/KRM_PREDECESSOR_EVIDENCE_NOT_SEALED/);
    assert.throws(()=>predecessorEvidence(sealed,output,{...ownership,path:tx+'/unlisted.json'}),/KRM_PREDECESSOR_EVIDENCE_NOT_SEALED/);
    const original=fs.readFileSync(at(f.root,ownership.path));
    fs.writeFileSync(at(f.root,ownership.path),'{}');
    assert.throws(run,/KRM_REFERENCE_CHANGED|KRM_EVIDENCE_HASH_CHANGED/);
    fs.writeFileSync(at(f.root,ownership.path),original);
    fs.unlinkSync(at(f.root,ownership.path));assert.throws(run,/ENOENT|KRM_EVIDENCE_HASH_CHANGED/);
  } finally {f.close();assert.equal(path.dirname(output),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(output),/^krm-ownership-seal-/);fs.rmSync(output,{recursive:true});}
});

test('v2 objects preserve ordered aliases and repeated history rows, reject tamper and unknown format',async t=>{
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-v2-input-'))),
    root=path.join(base,'runtime'),output=path.join(base,'sealed');fs.mkdirSync(root);fs.mkdirSync(output);
  t.after(()=>{assert.equal(path.dirname(base),fs.realpathSync.native(os.tmpdir()));
    assert.match(path.basename(base),/^krm-v2-input-/);fs.rmSync(base,{recursive:true});});
  const put=(p,bytes)=>{const file=at(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes);return reference(root,file);};
  const prefix='.local/ro-stack/krm-transactions/OLD/bundle/',json=Buffer.from('{"unchanged":true}\r\n'),
    opaque=Buffer.from([0xc3,0x28,0xff,0]);
  const rows=[put(prefix+'manifest.json',json),put(prefix+'preflight.json',json),
    put(prefix+'hub-package/db/import/map_cache.dat',opaque),put(prefix+'hub-package/service-item-ids.txt',opaque)];
  const p={transaction_id:'OLD',bundle_sha256:'A'.repeat(64),history:[...rows,rows[0]],
    journal:put('.local/ro-stack/krm-transactions/OLD/journal.json','{"transaction_id":"OLD"}'),
    lease:null,pending:null,state:put(STATE,'{"snapshot":"old"}')};
  const before=[...rows,p.journal,p.state].map(r=>({path:r.path,sha256:hash(at(root,r.path))})),
    b={schema_version:BUNDLE_V2,...sealPredecessorObjects({productionRoot:root,output,predecessor:p,testMode:true})};
  assert.deepEqual(b.predecessor.history.map(r=>({path:r.original_path,sha256:r.sha256})),p.history);
  assert.equal(b.predecessor_evidence.objects.length,4);assert.equal(b.predecessor_evidence.aliases.length,6);
  for(const r of before)assert.equal(hash(at(root,r.path)),r.sha256);
  const context=verifyPredecessorObjects(b,output);
  for(const r of b.predecessor.history)verifyHistoryReference(context,r);
  put('unadmitted-copy.json',json);
  const outside=structuredClone(p);outside.history[0].source_path='unadmitted-copy.json';
  assert.throws(()=>sealPredecessorObjects({productionRoot:root,output,predecessor:outside,testMode:true}),
    /KRM_EVIDENCE_ALIAS_INVALID/);
  const cases=[
    ['unknown bundle version',x=>{x.schema_version='krm-admitted-bundle-v99';}],
    ['unknown evidence version',x=>{x.predecessor_evidence.schema_version='krm-predecessor-objects-v99';}],
    ['extra table field',x=>{x.predecessor_evidence.extra=true;}],
    ['object size changed',x=>{x.predecessor_evidence.objects[0].bytes++;}],
    ['object path escape',x=>{x.predecessor_evidence.objects[0].path='../outside.bin';}],
    ['alias path escape',x=>{x.predecessor_evidence.aliases[0].path='.local/ro-stack/../escape';}],
    ['duplicate alias',x=>{x.predecessor_evidence.aliases.push({...x.predecessor_evidence.aliases[0]});}],
    ['alias hash changed',x=>{x.predecessor_evidence.aliases[0].sha256='B'.repeat(64);}],
    ['alias order changed',x=>{x.predecessor_evidence.aliases.reverse();}],
    ['object omitted',x=>{x.predecessor_evidence.objects.pop();}],
    ['reference original identity changed',x=>{x.predecessor.history[0].original_path=STATE;}],
    ['arbitrary reference field',x=>{x.predecessor.history[0].extra=true;}]
  ];
  for(const[name,change]of cases)await t.test(name,()=>{const altered=structuredClone(b);change(altered);
    assert.throws(()=>verifyPredecessorObjects(altered,output),/KRM_/);});
  const file=at(output,b.predecessor_evidence.objects[0].path),bytes=fs.readFileSync(file);
  fs.appendFileSync(file,'!');assert.throws(()=>verifyPredecessorObjects(b,output),/KRM_EVIDENCE_HASH_CHANGED/);
  fs.rmSync(file);assert.throws(()=>verifyPredecessorObjects(b,output),/ENOENT|KRM_EVIDENCE_HASH_CHANGED/);
  fs.writeFileSync(file,bytes);assert.ok(verifyPredecessorObjects(b,output));
});
