import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {KRM} from '../krm-release-identity.mjs';
import {G95,assertG95WebOnlyScope,readV2InheritedAssetProof,assertV2InheritedAssetSet} from '../krm-web-only-admission.mjs';
import {recoverySuccessor} from './test-krm-g95-consumed-fence.mjs';
import {at,read,hash as fileHash,STATE} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';

test('HUNT seal inherited proof authenticates its process-held preclaim lock',async t=>{
  const f=await recoverySuccessor(t),d=f.m.release_data,tx=at(f.root,'.local/ro-stack/krm-transactions/'+d.release_id);
  const proof=()=>readV2InheritedAssetProof(f.m,f.options),state=fileHash(at(f.root,STATE));
  assertV2InheritedAssetSet(f.m,proof());
  const unlock=lockExecutor({root:f.root,txRoot:tx,transactionId:d.release_id,owner:d.owner_task_id,releaseData:d,action:'seal'});
  try{assertV2InheritedAssetSet(f.m,proof());validateHeader(f.m,undefined,undefined,proof());}finally{unlock();}
  assert.equal(fileHash(at(f.root,STATE)),state);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assertV2InheritedAssetSet(f.m,proof());
});

test('HUNT seal inherited proof rejects forged claims and preserves transaction conflicts',async t=>{
  const f=await recoverySuccessor(t),d=f.m.release_data,tx=at(f.root,'.local/ro-stack/krm-transactions/'+d.release_id);
  const proof=()=>readV2InheritedAssetProof(f.m,f.options),file=at(tx,'executor.lock.json');
  const ctx={root:f.root,txRoot:tx,transactionId:d.release_id,owner:d.owner_task_id,releaseData:d,action:'seal'};
  const withFile=(dir,name,value,run)=>{const p=at(dir,name),saved=fs.existsSync(p)?fs.readFileSync(p):null;
    try{f.write(dir,name,value);run();}finally{if(saved)fs.writeFileSync(p,saved);else fs.unlinkSync(p);}};
  const unlock=lockExecutor(ctx);
  try{
    for(const [name,patch]of [['token',{token:'forged'}],['foreign pid',{pid:process.ppid}],['transaction',{transaction_id:'foreign'}],['missing token',{token:undefined}]])
      await t.test(name,()=>withFile(tx,'executor.lock.json',{...unlock.claim,...patch},()=>assert.throws(proof,/FOREIGN_EXECUTOR/)));
    for(const [name,dir,filename,value]of [
      ['own active journal',tx,'journal.json',{status:'READY'}],['own handoff',tx,'handoff.intent.json',{}],
      ['other live lock',at(f.root,'.local/ro-stack/krm-transactions/FOREIGN'),'executor.lock.json',{pid:process.pid}],
      ['other active journal',at(f.root,'.local/ro-stack/krm-transactions/FOREIGN'),'journal.json',{status:'READY'}],
      ['other handoff',at(f.root,'.local/ro-stack/krm-transactions/FOREIGN'),'handoff.intent.json',{}]
    ])await t.test(name,()=>withFile(dir,filename,value,()=>assert.throws(proof,/PRECLAIM_STATE|FOREIGN_EXECUTOR|ACTIVE_JOURNAL|FOREIGN_HANDOFF/)));
    for(const [name,field,value]of [['release digest','digest','0'.repeat(64)],['release owner','owner_task_id','FOREIGN']])
      await t.test(name,()=>{const original=d[field];try{d[field]=value;assert.throws(proof,/FOREIGN_EXECUTOR/);}finally{d[field]=original;}});
    assertV2InheritedAssetSet(f.m,proof());
  }finally{unlock();}
  await t.test('released claim cannot be replayed as self',()=>withFile(tx,'executor.lock.json',unlock.claim,()=>{
    assert.throws(()=>readV2InheritedAssetProof(f.m,{...f.options,self:d.release_id}),/FOREIGN_EXECUTOR/);
  }));
  for(const [name,patch]of [['foreign root',{root:at(f.root,'foreign')}],['non-seal action',{action:'precheck'}],['wrong owner',{owner:'FOREIGN'}]])
    await t.test(name,()=>{const release=lockExecutor({...ctx,...patch});try{assert.throws(proof,/FOREIGN_EXECUTOR/);}finally{release();}});
  assert.equal(fs.existsSync(file),false);assertV2InheritedAssetSet(f.m,proof());
});

test('G106 inherited private set uses sealed product and verified control via WeakMap before and during own successor',async t=>{
  const f=await recoverySuccessor(t),proof=()=>readV2InheritedAssetProof(f.m,f.options);
  const original=structuredClone(f.m.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'));
  const p=proof();assert.equal(p.fence,26);assert.equal(p.transaction_id,'ISOLATED_G105');assertV2InheritedAssetSet(f.m,p);
  assert.throws(()=>assertV2InheritedAssetSet(f.m,{...p}),/AUTHORITY_INVALID/);
  assert.throws(()=>readV2InheritedAssetProof(f.m,{postPins:f.pins}),/TEST_ONLY/);
  const row=f.m.files.find(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  for(const [key,value]of [['size',row.size+1],['sha256','0'.repeat(64)],['source_class','GIT_SOURCE'],['production_preimage','ABSENT']]){
    const before=row[key];try{row[key]=value;assert.throws(()=>assertV2InheritedAssetSet(f.m,p));}finally{row[key]=before;}
  }
  f.m.files.push({...row});assert.throws(()=>assertV2InheritedAssetSet(f.m,p),/SET_INVALID/);f.m.files.pop();
  for(const patch of [{status:'FINALIZED'},{transaction_id:'foreign'},{fence:28},{receipt_sha256:'0'.repeat(64)}]){
    const original=f.m.release_data.predecessor.transaction;try{f.m.release_data.predecessor.transaction={...original,...patch};assert.throws(()=>assertV2InheritedAssetSet(f.m,proof()));}finally{f.m.release_data.predecessor.transaction=original;}
  }
  for(const relative of ['failed-closure/receipt.json','failed-closure/terminal.json','failed-closure/lease-released.json']){
    const file=at(f.tx,relative),saved=fs.readFileSync(file);try{f.write(f.tx,relative,{...JSON.parse(saved),result:'FORGED'});assert.throws(proof);}finally{fs.writeFileSync(file,saved);}
  }
  await f.admit();await f.apply();const active=proof();assertV2InheritedAssetSet(f.m,active);
  assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,28);assert.deepEqual(f.m.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'),original);
  for(const [relative,mutate]of [[KRM_LEASE,x=>x.owner_task_id='foreign'],[KRM_PENDING,x=>x.transaction_id='foreign'],[STATE,x=>x.current_deploy_id='foreign']]){
    const file=at(f.root,relative),bytes=fs.readFileSync(file);try{const x=JSON.parse(bytes);mutate(x);f.write(f.root,relative,x);assert.throws(proof);}finally{fs.writeFileSync(file,bytes);}
  }
  // Proof is an authenticated read snapshot; a fresh read detects later drift.
  const receipt=at(f.root,f.b.product.final_receipt.path),saved=fs.readFileSync(receipt);try{fs.appendFileSync(receipt,' ');assert.throws(proof);}finally{fs.writeFileSync(receipt,saved);}
  assertV2InheritedAssetSet(f.m,proof());
  f.accept();await f.finish();assertV2InheritedAssetSet(f.m,proof());
});
import {webPath,manifestDigest,validateHeader,mutationRows,validateFiles} from '../web-complete-manifest.mjs';

const pins=KRM.assets.additional_paths.filter(r=>r.relative_path.endsWith('.mp4'));
for(const point of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE])
test('G106 inherited proof authenticates successor terminal prefix '+point,async t=>{
  const f=await recoverySuccessor(t);await f.admit();await f.apply();f.accept();
  f.adapter.cut=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.finish(),/CUT/);delete f.adapter.cut;
  const proof=()=>readV2InheritedAssetProof(f.m,f.options);assertV2InheritedAssetSet(f.m,proof());
  const file=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId+'/terminal.intent.json'),saved=fs.readFileSync(file);
  try{const x=JSON.parse(saved);x.state.current_native_git_sha='foreign';fs.writeFileSync(file,JSON.stringify(x));assert.throws(proof);}finally{fs.writeFileSync(file,saved);}
  await f.finish();assertV2InheritedAssetSet(f.m,proof());assert.equal(f.counters.deploy,2);
});
const hash=c=>c.repeat(64);
function fixture(){
  // Metadata only: private media bytes are never fabricated or committed.
  const baseline=[...G95.replaced,'ops/ro-stack/dashboard/styles.css'].map(path=>({path,sha256:hash('a'),size:1,source_class:'GIT_SOURCE'}));
  baseline.push(...pins.map(r=>({path:r.relative_path,sha256:r.sha256,size:r.size,source_class:'PRIVATE_ASSET_RELEASE'})));
  const files=baseline.map(r=>({...r,relative_path:r.path,
    sha256:G95.replaced.includes(r.path)?hash('b'):r.sha256,
    candidate_sha256:G95.replaced.includes(r.path)?hash('b'):r.sha256,
    production_preimage:'PRESENT',production_preimage_sha256:r.sha256}));
  files.push(...G95.added.map(path=>({path,relative_path:path,size:1,source_class:'GIT_SOURCE',sha256:hash('b'),candidate_sha256:hash('b'),production_preimage:'ABSENT',production_preimage_sha256:null})));
  const m={schema_version:'web-complete-v1',promotion_mode:G95.mode,candidate_commit:G95.sha,web_git_sha:G95.sha,
    candidate_native_commit:'5b8c789e1192d24ccfa75b1fb390116493210735',candidate_id:'G95_MP4_GUARD_TEST',
    canonical_repository:KRM.web.repository,canonical_branch:G95.ref.slice(11),generated_at:'2026-09-30T00:00:00Z',
    asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256,
    files,removed_files:[],web_only_governance:{schema_version:G95.schema,owner_task_id:'G95_TEST_OWNER',transaction_id:'G95_TEST_TX',
      product_predecessor:'S15',product_fence:12,current_fence:13,native_sha:'5b8c789e1192d24ccfa75b1fb390116493210735',asset_sha:KRM.assets.git_sha,
      native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  const authority={owner:'G95_TEST_OWNER',baseline,product:{transaction_id:'S15',fence:12},current_fence:13,native_sha:m.candidate_native_commit,asset_sha:KRM.assets.git_sha};
  const seal=()=>{m.file_count=m.files.length;m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);};seal();
  return {m,authority,seal,row:m.files.find(r=>r.path===pins[0].relative_path),verify(){validateHeader(m);return assertG95WebOnlyScope(m,authority);}};
}

test('A: canonical inherited set contains all 21 pinned MP4 rows',()=>assert.equal(pins.length,21));
for(const pin of pins)test('A: admits inherited pinned MP4 '+pin.relative_path,()=>{
  const f=fixture();assert.equal(webPath(pin.relative_path,f.m),pin.relative_path);f.verify();
});
for(const [name,alter] of [
  ['B: unpinned MP4',f=>{f.row.path=f.row.relative_path='ops/ro-stack/dashboard/assets/unpinned.mp4';}],
  ['C: pinned path with wrong hash',f=>{f.row.sha256=f.row.candidate_sha256=hash('f');}],
  ['D: pinned path with wrong size',f=>f.row.size++],
  ['E: same hash on unauthorized path',f=>{f.row.path=f.row.relative_path='public/ro/renamed.mp4';}],
  ['F: pinned MP4 mutation and forged matching preimage',f=>{f.row.sha256=f.row.candidate_sha256=f.row.production_preimage_sha256=hash('f');}],
  ['G: deleted pinned MP4',f=>{f.m.files=f.m.files.filter(r=>r!==f.row);}],
  ['H: new unpinned MP4 addition',f=>{f.m.files.push({...f.row,path:'ops/ro-stack/dashboard/assets/new.mp4',relative_path:'ops/ro-stack/dashboard/assets/new.mp4',production_preimage:'ABSENT',production_preimage_sha256:null});}],
  ['H: pinned path claimed as a new MP4',f=>{f.row.production_preimage='ABSENT';f.row.production_preimage_sha256=null;}],
  ['J: assets_changed true',f=>f.m.web_only_governance.assets_changed=true],
  ['wrong private asset class',f=>f.row.source_class='GIT_SOURCE'],
  ['wrong private asset SHA',f=>f.m.web_only_governance.asset_sha='f'.repeat(40)],
  ['wrong asset release',f=>f.m.asset_release='foreign'],
  ['wrong asset package',f=>f.m.asset_package_sha256=hash('f')],
  ['wrong asset manifest',f=>f.m.asset_manifest_sha256=hash('f')],
  ['missing preimage',f=>delete f.row.production_preimage_sha256],
  ['different predecessor hash',f=>f.row.production_preimage_sha256=hash('f')],
  ['hash alias drift',f=>f.row.candidate_sha256=hash('f')],
  ['case-alias path',f=>{f.row.path=f.row.relative_path=f.row.path.replace('dashboard','Dashboard');}],
  ['path and relative path disagree',f=>f.row.relative_path=pins[1].relative_path],
  ['baseline source class mismatch',f=>f.authority.baseline.find(r=>r.path===f.row.path).source_class='GIT_SOURCE'],
  ['baseline accepted hash mismatch',f=>f.authority.baseline.find(r=>r.path===f.row.path).sha256=hash('f')],
  ['pinned file absent from independently verified baseline',f=>f.authority.baseline=f.authority.baseline.filter(r=>r.path!==f.row.path)],
])test('reject '+name,()=>{const f=fixture();alter(f);f.seal();assert.throws(()=>f.verify(),/G95_|UNAUTHORIZED_WEB_PATH|ROLLBACK_COVERAGE_MISSING|MANIFEST_FILE_HASH_INVALID/);});

test('I/J: only the eight approved UI files mutate; MP4 rows are retained and assets_changed stays false',()=>{
  const f=fixture(),before=structuredClone(f.m);const scope=f.verify();
  assert.deepEqual(scope.changed_files,[...G95.paths].sort());assert.equal(scope.assets_changed,false);
  assert.deepEqual(mutationRows(f.m).map(r=>r.path).sort(),[...G95.paths].sort());
  assert.equal(f.m.files.filter(r=>r.path.endsWith('.mp4')).length,21);assert.deepEqual(f.m,before);
});
test('an explicit removed_files request cannot delete inherited MP4',()=>{
  const f=fixture();f.m.removed_files=[f.row.path];f.seal();assert.throws(()=>validateHeader(f.m),/REMOVALS_REQUIRE_SEPARATE_REVIEW/);
});
test('G95 path exception needs the matching complete-manifest row and explicit authority',()=>{
  const f=fixture();assert.throws(()=>webPath(f.row.path,{promotion_mode:G95.mode}),/G95_/);
  delete f.m.web_only_governance;assert.throws(()=>webPath(f.row.path,f.m),/G95_/);
});
test('normal Web mode continues to reject the same pinned MP4',()=>{
  const f=fixture();f.m.promotion_mode='NORMAL';f.m.canonical_branch='main';f.seal();assert.throws(()=>validateHeader(f.m),/UNAUTHORIZED_WEB_PATH/);
});
test('independent scope validation also rejects forged MP4 pins without header validation',()=>{
  const f=fixture();f.row.size++;f.seal();assert.throws(()=>assertG95WebOnlyScope(f.m,f.authority),/G95_/);
});

// Optional licensed fixture, never fetched from Production by this test. Both
// file trees are private OS-temp copies and are checked against canonical pins.
const privateFixture=process.env.G95_PRIVATE_MP4_FIXTURE_ROOT;
test('actual pinned candidate/predecessor byte binding in isolated file trees', {skip:!privateFixture},async t=>{
  const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,'g95-mp4-bytes-'));
  t.after(()=>{assert.equal(path.dirname(root),temp);assert.ok(path.basename(root).startsWith('g95-mp4-bytes-'));fs.rmSync(root,{recursive:true,force:true});});
  const candidateRoot=path.join(root,'candidate'),productionRoot=path.join(root,'predecessor');
  for(const pin of pins)for(const base of [candidateRoot,productionRoot]){
    const dest=path.join(base,pin.relative_path);fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(privateFixture,pin.relative_path),dest);
  }
  const f=fixture();f.m.files=f.m.files.filter(r=>r.path.endsWith('.mp4'));f.seal();
  const options={candidateRoot,productionRoot,expected:{paths:pins.map(r=>r.relative_path),tracked:new Set(),assets:new Map(pins.map(r=>[r.relative_path,r]))}};
  await t.test('all 21 actual files match pinned SHA/size and unchanged predecessor',()=>{
    assert.equal(validateFiles(f.m,options).ROLLBACK_COVERAGE_FILE_COUNT,21);
  });
  for(const [name,base,expected] of [
    ['same-size candidate byte mutation',candidateRoot,/PRESTAGE_HASH_MISMATCH/],
    ['current accepted byte drift',productionRoot,/ROLLBACK_PREIMAGE_MISMATCH/],
  ])await t.test(name+' rejects',()=>{
    const file=path.join(base,pins[0].relative_path),bytes=fs.readFileSync(file),changed=Buffer.from(bytes);changed[0]^=1;
    fs.writeFileSync(file,changed);try{assert.throws(()=>validateFiles(f.m,options),expected);}finally{fs.writeFileSync(file,bytes);}
  });
  await t.test('missing candidate MP4 rejects before any mutation',()=>{
    const file=path.join(candidateRoot,pins[0].relative_path),bytes=fs.readFileSync(file);fs.unlinkSync(file);
    try{assert.throws(()=>validateFiles(f.m,options),/PRESTAGE_MISSING/);}finally{fs.writeFileSync(file,bytes);}
  });
});
