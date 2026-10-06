import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {G111_ASSETS_RECOVERY,claimG111AssetsRecovery,isG111AssetsRecovery,hash} from '../krm-executor-contract.mjs';
import {G111_ASSETS_CONTINUATION,G111_ASSETS_CONTINUATION_PATHS,validateG111AssetsContinuationAuthority} from '../krm-v2-authority.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
// Static regression for the G111 apply stop: every executor adoption check must
// carry the release contract (accepted-baseline closure lives only there).
export function adoptionCallsWithoutContract(source){
  return source.split(/\r?\n/).map((l,i)=>({l,i:i+1})).filter(({l})=>/verifyAdoption\(/.test(l)&&!/import/.test(l))
    .filter(({l})=>!/verifyAdoption\([^;]*,\s*ctx\.contract\|\|historicalKrm\)/.test(l)).map(({i})=>i);
}
test('executor passes the release contract to every verifyAdoption call',()=>{
  const src=fs.readFileSync(path.join(here,'../krm-release-executor.mjs'),'utf8');
  assert.deepEqual(adoptionCallsWithoutContract(src),[]);
  const before='if(x){verifyAdoption(ctx.bundle,ctx.bundleRoot,s,r.actual.adoption);}\n  verifyAdoption(ctx.bundle,ctx.bundleRoot,s,a,ctx.contract||historicalKrm);';
  assert.deepEqual(adoptionCallsWithoutContract(before),[1],'detector flags the pre-fix form');
});

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-g111-assets-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const p=G111_ASSETS_RECOVERY,txRoot=path.join(dir,'tx'),put=(f,v)=>{
    fs.mkdirSync(path.dirname(path.join(txRoot,f)),{recursive:true});fs.writeFileSync(path.join(txRoot,f),typeof v==='string'?v:JSON.stringify(v));};
  const runtime={pids:{login:1,char:2,map:3},dashboard_pid:9};
  const assetRows=[{path:'public/ro/client/world-map/rainbow-world-map.png',sha256:'A'.repeat(64),preimage_sha256:null,source_class:'PRIVATE_ASSET_RELEASE'}];
  const webRows=[{path:'ops/ro-stack/dashboard/app.js',sha256:'B'.repeat(64),preimage_sha256:'C'.repeat(64),source_class:'GIT_SOURCE'},
    {path:'ops/ro-stack/dashboard/world-map-grid.js',sha256:'D'.repeat(64),preimage_sha256:null,source_class:'GIT_SOURCE'}];
  const assetsSeen=assetRows.map(r=>({path:r.path,sha256:null}));
  put('journal.json',{status:'READY',revision:8,stages:Object.fromEntries(p.completed.map(s=>[s,{}]))});
  put('stages/assets.intent.json',{stage:'assets',transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,expected:{files:assetsSeen,runtime}});
  put(p.failure.path,{stage:'assets',result:'STOP_RECOVER',error:p.failure.error,transaction_id:p.transaction_id,lease_id:p.lease_id});
  const pins={...p,journal_sha256:hash(path.join(txRoot,'journal.json')),intent_sha256:hash(path.join(txRoot,'stages/assets.intent.json')),
    failure:{...p.failure,sha256:hash(path.join(txRoot,p.failure.path))}};
  const ctx={root:dir,txRoot,transactionId:p.transaction_id,bundleHash:p.bundle_sha256,
    lease:{lease_id:p.lease_id,fencing_generation:20,owner_task_id:'G8L-111'},bundle:{files:[...assetRows,...webRows]},assertOwned:()=>{}};
  const observed=()=>({assets:{files:structuredClone(assetsSeen),runtime:structuredClone(runtime)},
    web:webRows.map(r=>({path:r.path,sha256:r.preimage_sha256}))});
  return {ctx,pins,txRoot,put,observed,claim:(o=observed())=>claimG111AssetsRecovery(ctx,o,{pins})};
}
test('G111 assets recovery claims exactly once and returns the original intent',t=>{
  const f=fixture(t);assert.equal(isG111AssetsRecovery(f.ctx),true);
  const intent=f.claim();assert.equal(intent.stage,'assets');
  const c=JSON.parse(fs.readFileSync(path.join(f.txRoot,f.pins.claim_path),'utf8'));
  assert.equal(c.automatic_retry,false);assert.equal(c.authorization.authorization_id,G111_ASSETS_RECOVERY.authorization_id);
  assert.throws(()=>f.claim(),/KRM_G111_ASSETS_RECOVERY_CONSUMED/);
});
test('G111 assets recovery rejects changed binding without writing a claim',t=>{
  for(const file of ['journal.json','stages/assets.intent.json',G111_ASSETS_RECOVERY.failure.path]){
    const f=fixture(t);fs.appendFileSync(path.join(f.txRoot,file),' ');
    assert.throws(()=>f.claim(),/KRM_G111_ASSETS_RECOVERY_BINDING/);assert.equal(fs.existsSync(path.join(f.txRoot,f.pins.claim_path)),false);
  }
  for(const change of [c=>c.lease.fencing_generation=21,c=>c.lease.lease_id='other',c=>c.bundleHash='0'.repeat(64),c=>c.transactionId='other',c=>c.lease.owner_task_id='G8L-108']){
    const f=fixture(t);change(f.ctx);assert.throws(()=>f.claim(),/KRM_G111_ASSETS_RECOVERY_BINDING/);
  }
});
test('G111 assets recovery rejects any completion or abort evidence',t=>{
  for(const file of ['stages/assets.json','stages/web.intent.json','stages/web.json','payload/assets/x','payload/web/x','abort/intent.json']){
    const f=fixture(t);f.put(file,{});
    assert.throws(()=>f.claim(),/KRM_G111_ASSETS_REPLAY_FORBIDDEN/);assert.equal(fs.existsSync(path.join(f.txRoot,f.pins.claim_path)),false);
  }
});
test('G111 assets recovery rejects changed asset or web bytes and runtime generation',t=>{
  const cases=[o=>{o.assets.files[0].sha256='A'.repeat(64);},o=>{o.web[0].sha256='B'.repeat(64);},o=>{o.web[1].sha256='D'.repeat(64);},
    o=>{o.web.pop();}];
  for(const change of cases){const f=fixture(t),o=f.observed();change(o);assert.throws(()=>f.claim(o),/KRM_G111_ASSETS_PREIMAGE_CHANGED/);}
  for(const change of [o=>{o.assets.runtime.dashboard_pid=10;},o=>{o.assets.runtime.pids.map=4;}]){
    const f=fixture(t),o=f.observed();change(o);assert.throws(()=>f.claim(o),/KRM_G111_ASSETS_RUNTIME_CHANGED/);
  }
});
test('production pins match the retained G111 transaction shape',()=>{
  const p=G111_ASSETS_RECOVERY;assert.equal(p.fencing_generation,20);assert.equal(p.journal_revision,8);
  assert.match(p.claim_path,/^recovery\//);assert.equal(p.bundle_sha256,G111_ASSETS_CONTINUATION.bundle_sha256);
});

test('G111 executor continuation admits only the exact original release and current executor',()=>{
  const p=G111_ASSETS_CONTINUATION,exec='e'.repeat(40),fp='F'.repeat(64);
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,executor:{sha256:p.producer_fingerprint},
    cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256}};
  const authority={tooling_sha:exec,release_admissions:{[p.transaction_id]:{executor_continuation:
    {schema_version:'g111-assets-executor-continuation-v1',original:{...p},executor_sha:exec,fingerprint:fp}}}};
  const facts={head:exec,remote_tooling_sha:exec,clean:true,repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',fingerprint:fp};
  assert.equal(validateG111AssetsContinuationAuthority(d,authority,facts).executor_sha,exec);
  const bad=(fn,re)=>{const a=structuredClone(authority),dd=structuredClone(d),ff=structuredClone(facts);fn(a,dd,ff);
    assert.throws(()=>validateG111AssetsContinuationAuthority(dd,a,ff),re);};
  bad((a)=>{a.release_admissions[p.transaction_id].executor_continuation.original.bundle_sha256='0'.repeat(64);},/G111_CONTINUATION_ORIGINAL/);
  bad((a,dd)=>{dd.digest='0'.repeat(64);},/G111_CONTINUATION_ORIGINAL/);
  bad((a,dd)=>{dd.executor.sha256='0'.repeat(64);},/G111_CONTINUATION_ORIGINAL/);
  bad((a)=>{a.tooling_sha='f'.repeat(40);},/G111_CONTINUATION_EXECUTOR/);
  bad((a,dd,ff)=>{ff.fingerprint='0'.repeat(64);},/G111_CONTINUATION_EXECUTOR/);
  bad((a,dd,ff)=>{ff.clean=false;},/G111_CONTINUATION_EXECUTOR/);
  bad((a)=>{const c=a.release_admissions[p.transaction_id].executor_continuation;c.executor_sha=p.producer;a.tooling_sha=p.producer;},/G111_CONTINUATION_EXECUTOR/);
  assert.deepEqual([...G111_ASSETS_CONTINUATION_PATHS].sort(),[...new Set(G111_ASSETS_CONTINUATION_PATHS)].sort());
});