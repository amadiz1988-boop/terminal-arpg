import assert from 'node:assert/strict';
import {test} from 'node:test';
import {krmNativeRollbackRows} from '../krm-successor-contract.mjs';
import {G108_SERVICE_ROLLBACK,validateG108ServiceRollbackAuthority,REPOSITORY} from '../krm-v2-authority.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {G108_SERVICE_VISUAL_DEFERRAL,verifyAcceptanceGates,hash as fileHash} from '../krm-executor-contract.mjs';
const hash='ab'.repeat(32),row={path:'conf/card_synthesis_pools.json',sha256:hash};
test('identical restored Native paths have one logical preimage without changing inputs',()=>{
  const rows=[row,{...row,sha256:hash.toUpperCase(),action:'RESTORE_PREIMAGE'}];
  const before=structuredClone(rows);
  assert.deepEqual(krmNativeRollbackRows(rows),[row]);
  assert.deepEqual(rows,before);
});

function continuation() {
  const p=G108_SERVICE_ROLLBACK,sha='a'.repeat(40),fingerprint='B'.repeat(64);
  const amendment={schema_version:'g108-service-rollback-continuation-v1',original:{...p},executor_sha:sha,fingerprint};
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,
    cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
  return {d,authority:{tooling_sha:sha,release_admissions:{[p.transaction_id]:{rollback_continuation:amendment}}},
    facts:{head:sha,remote_tooling_sha:sha,clean:true,repository:REPOSITORY,fingerprint}};
}
test('one unchanged producer release accepts independently pinned corrected consumer',()=>{
  const {d,authority,facts}=continuation(),before=structuredClone(d);
  assert.equal(validateG108ServiceRollbackAuthority(d,authority,facts).executor_sha,facts.head);
  assert.deepEqual(d,before);
});
for(const field of ['head','remote_tooling_sha','clean','repository','fingerprint'])
  test('corrected consumer still rejects changed '+field,()=>{
    const {d,authority,facts}=continuation();facts[field]=field==='clean'?false:'changed';
    assert.throws(()=>validateG108ServiceRollbackAuthority(d,authority,facts),/SERVICE_ROLLBACK_EXECUTOR/);
  });
for(const change of [d=>d.release_id='other',d=>d.owner_task_id='other',d=>d.digest='A'.repeat(64),
  d=>d.cutover.bundle_sha256='A'.repeat(64),d=>d.cutover.executor_exact_sha='b'.repeat(40),d=>d.executor.sha256='A'.repeat(64)])
  test('continuation cannot adopt a different historical operation '+change.toString(),()=>{
    const {d,authority,facts}=continuation();change(d);
    assert.throws(()=>validateG108ServiceRollbackAuthority(d,authority,facts),/SERVICE_ROLLBACK_ORIGINAL/);
  });
test('continuation refuses missing authority or altered immutable handoff pin',()=>{
  const {d,authority,facts}=continuation(),a=authority.release_admissions[d.release_id];
  a.rollback_continuation.original.handoff_sha256='A'.repeat(64);
  assert.throws(()=>validateG108ServiceRollbackAuthority(d,authority,facts),/SERVICE_ROLLBACK_ORIGINAL/);
  delete a.rollback_continuation;
  assert.throws(()=>validateG108ServiceRollbackAuthority(d,authority,facts),/SERVICE_ROLLBACK_ORIGINAL/);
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

// Isolated contract fixtures only; these are not real Browser acceptance facts.
for(const mutation of ['none','wrong bundle','browser failed','screenshot changed','human observed'])
  test('service-index sleep deferral: '+mutation,t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'g108-rollback-gates-'));
    t.after(()=>{assert(path.resolve(base).startsWith(path.resolve(os.tmpdir())+path.sep+'g108-rollback-gates-'));
      fs.rmSync(base,{recursive:true,force:true});});
    const d=structuredClone(G108_SERVICE_VISUAL_DEFERRAL),release=d.release;
    const contract={web:{accepted_source_sha:release.web_sha},native:{accepted_source_sha:release.native_sha},assets:{git_sha:release.asset_sha}};
    const a={transaction_id:d.transaction_id,lease_id:d.lease_id,bundle_sha256:d.bundle_sha256,release,gates:{}};
    fs.writeFileSync(path.join(base,'fixture.jpg'),'isolated screenshot hash fixture');
    const screenshot={path:'fixture.jpg',sha256:fileHash(path.join(base,'fixture.jpg'))};
    const proofs={functional:{pass:true,release,transaction_id:d.transaction_id},
      browser:{pass:true,release,transaction_id:d.transaction_id,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
        desktop:{pass:true,width:1440,height:1000,screenshot},mobile:{pass:true,width:390,height:844,screenshot}},
      user_visual:{pass:false,release,transaction_id:d.transaction_id,authorization:d,observed:false,status:d.status,disposition:d.disposition}};
    if(mutation==='wrong bundle')a.bundle_sha256='F'.repeat(64);
    if(mutation==='browser failed')proofs.browser.desktop.pass=false;
    if(mutation==='screenshot changed')proofs.browser.desktop.screenshot={...screenshot,sha256:'F'.repeat(64)};
    if(mutation==='human observed')proofs.user_visual.observed=true;
    for(const [key,proof] of Object.entries(proofs)){
      const file=key+'.json';fs.writeFileSync(path.join(base,file),JSON.stringify(proof));
      a.gates[key]={pass:proof.pass,evidence:{path:file,sha256:fileHash(path.join(base,file))}};
    }
    if(mutation==='none'){
      const result=verifyAcceptanceGates(a,base,contract);assert.equal(result.technical_pass,true);
      assert.equal(result.user_visual.pass,false);assert.equal(result.user_visual.status,'HUMAN_VISUAL_PENDING');
    }else assert.throws(()=>verifyAcceptanceGates(a,base,contract));
  });
