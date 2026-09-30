import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {KRM,krmDigest} from '../krm-release-identity.mjs';
import {prepareRolloverConfig,inspectRolloverPredecessor} from '../krm-rollover-admission.mjs';
import {writeNew,at,reference,STATE} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';

function fixture() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-admission-')),source=path.join(root,'source');
  const put=(base,p,data)=>{const file=at(base,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);return krmDigest(data);};
  const old=structuredClone(KRM.rollover);
  // This fixture proves the pre-Hub two-file config contract.
  delete KRM.rollover.hub_package;
  // These fixtures prove the APPLIED-predecessor contract.
  delete KRM.rollover.predecessor.terminal;delete KRM.rollover.predecessor.final_receipt_sha256;delete KRM.rollover.asset_additions;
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

test('predecessor admission requires bound COMPLETE history and refuses asset or SQL identity drift',()=>{
  const f=fixture();try {
    // This case constructs an ACTIVE precursor; composite terminal overlays
    // belong to separate cases and must not leak from the release contract.
    delete KRM.rollover.predecessor.web_overlays;
    const s=KRM.rollover.predecessor,tx='.local/ro-stack/krm-transactions/'+s.transaction_id;
    const add=(p,v)=>{writeNew(at(f.root,p),v);return reference(f.root,at(f.root,p));};
    const byte=f.put(f.root,'public/ro/asset.png','private asset');
    const row={path:'public/ro/asset.png',sha256:byte,source_class:'PRIVATE_ASSET_RELEASE'};
    const manifest={files:[{...row,production_preimage_sha256:byte}]};
    const rollback={automatic_destructive_sql:false,sql:KRM.rollback.sql,native_preimages:[],web_preimages:[]};
    const rb=add(tx+'/rollback.json',rollback);
    const priorManifest=add(tx+'/bundle/manifest.json',manifest);
    const proof=add(tx+'/bundle/preflight.json',{eligible:true,admission_manifest_sha256:priorManifest.sha256});
    const b={release:s.release,files:[row],native:[],sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256})),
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
    manifest.files[0].sha256='a'.repeat(64);
    assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/ASSET_IDENTITY_CHANGED/);
    manifest.files[0].sha256=byte;
    f.put(f.root,row.path,'changed');assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/FILE_STATE_CHANGED/);
    f.put(f.root,row.path,'private asset');
    add(tx+'/closed.json',{});assert.throws(()=>inspectRolloverPredecessor(f.root,manifest),/ALREADY_TERMINAL/);
  }finally{f.close();}
});
