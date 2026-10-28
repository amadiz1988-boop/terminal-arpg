import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildWebAuthorityProposal,assertWebPublicationBytes,assertWebPublicationPredecessor,parseWebPublicationArgs} from '../krm-web-authority-publication.mjs';
import {WEB_FORWARD_SHA,WEB_FORWARD_OWNER,WEB_FORWARD_PREDECESSOR,webMainToolingAuthority,isMainWebForward,assertMainWebForward} from '../krm-web-main-pin.mjs';
import {toolingRefForRelease,hp60ToolingAuthority,LEGACY_TOOLING_REF} from '../krm-hp60-successor.mjs';
import {REPOSITORY,AUTHORITY_REF,AUTHORITY_PATH,validateToolingAuthority} from '../krm-v2-authority.mjs';
import {createAuthorityCommit,assertAuthorityCommit,authorityPushArgs} from '../krm-hp60-authority-publication.mjs';
import {sealReleaseData,bytesHash,dataHash,fixedExecutorIdentity,GACHA_CLOSED_CONTROL_TRANSACTION} from '../krm-release-data.mjs';
import {webTransactionId} from '../krm-web-only-inputs.mjs';
const h=s=>bytesHash(Buffer.from(s)),sha=s=>h(s).slice(0,40);
function fixture(){
  const p='ops/ro-stack/dashboard/app.js',before=Buffer.from('old app'),after=Buffer.from('new app'),n=sha('native'),a=sha('assets');
  const baseline=[{path:p,sha256:bytesHash(before),size:before.length,source_class:'GIT_SOURCE'}];
  const change={path:p,operation:'REPLACE',before_sha256:bytesHash(before),after_sha256:bytesHash(after)};
  const tx='PC10_G8L169_WEB6B18_FORWARD_20261013',ref={repository:REPOSITORY,ref:'refs/heads/exact-web',sha:WEB_FORWARD_SHA};
  const body={schema_version:'krm-release-data-v2',release_id:tx,owner_task_id:WEB_FORWARD_OWNER,kind:'WEB_ONLY',
    executor:{schema_version:'krm-fixed-executor-v2',sha256:h('executor'),adapter:'canonical-dashboard'},
    sources:{web:ref,native:{...ref,sha:n},assets:{...ref,sha:a}},
    predecessor:{product:{deploy_id:WEB_FORWARD_PREDECESSOR,fence:41,receipt_sha256:h('receipt'),inventory_sha256:dataHash(baseline),native_sha:n,asset_sha:a},
      transaction:{transaction_id:WEB_FORWARD_PREDECESSOR,fence:41,revision:16,status:'FINALIZED',receipt_sha256:h('receipt')}},
    inventory:[{path:p,sha256:bytesHash(after),size:after.length,source_class:'GIT_SOURCE'}],changes:[change],
    private_assets:{manifest_sha256:h('asset manifest'),package_sha256:h('asset package'),required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('SQL'),schema_after:h('SQL'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:tx,executor_exact_sha:sha('main'),sql_identity:h('SQL'),config_identity:h('config'),
      web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:null,
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash([{path:p,before_sha256:change.before_sha256}])}}};
  const facts={head:sha('main'),remote_tooling_sha:sha('main'),repository:REPOSITORY,clean:true,fingerprint:h('executor')};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:sha('old'),executor_fingerprint:h('old executor'),
    executor_schema:'krm-fixed-executor-v2',release_manifest_schema:'krm-release-data-v2',release_admissions:{OLD:{manifest_digest:h('history')}},history:{retained:true}};
  return {body,release:sealReleaseData(body),facts,authority,baseline,source:{paths:[p],read:()=>after}};
}
test('WEB_ONLY main pin passes the real consumer and preserves every historical field',()=>{
  const f=fixture(),saved=structuredClone(f.authority),proposal=buildWebAuthorityProposal(f.authority,f.release,f.facts);
  assert.equal(toolingRefForRelease(f.release),'refs/heads/main');
  assert.equal(validateToolingAuthority(f.release,proposal,f.facts).executor_sha,f.facts.head);
  assert.equal(proposal.release_admissions[f.release.release_id].manifest_digest,dataHash(f.body));
  delete proposal.release_admissions[f.release.release_id];assert.deepEqual(proposal,saved);assert.deepEqual(f.authority,saved);
  assert.equal(webMainToolingAuthority({release_id:'OLD'},saved),saved);
  assert.equal(toolingRefForRelease({release_id:'OLD'}),saved.tooling_ref);
});
function closedFixture(){
  const f=fixture(),t={transaction_id:GACHA_CLOSED_CONTROL_TRANSACTION,fence:42,revision:2,status:'FAILED_CLOSED',receipt_sha256:h('terminal')};
  f.body.predecessor.transaction=t;f.release=sealReleaseData(f.body);
  const proof={pass:true,krm_base:WEB_FORWARD_PREDECESSOR,product_fence:41,current_fence:42,next_fence:43,
    lease_id:'verified-product-lease',authority:{base_spec:{lease_id:'verified-product-lease'}},
    failed_closure:{transaction_id:t.transaction_id,terminal_receipt:{sha256:t.receipt_sha256}}};
  return {...f,proof};
}
test('publisher derives fence43 from separate finalized product and closed control identities',()=>{
  const f=closedFixture();assert.equal(assertWebPublicationPredecessor(f.release,f.proof),43);
  assert.equal(validateToolingAuthority(f.release,buildWebAuthorityProposal(f.authority,f.release,f.facts),f.facts).executor_sha,f.facts.head);
  const old=fixture(),proof={...f.proof,current_fence:41,next_fence:42,failed_closure:null};
  assert.equal(assertWebPublicationPredecessor(old.release,proof),42,'historical finalized route retains fence42');
});
for(const [name,mutate] of [
  ['unclosed control',f=>f.body.predecessor.transaction.status='READY'],
  ['ACTIVE control',f=>f.body.predecessor.transaction.status='ACTIVE'],
  ['control fence gap',f=>f.body.predecessor.transaction.fence=43],
  ['control fence reuse',f=>f.body.predecessor.transaction.fence=41],
  ['foreign closed control',f=>f.body.predecessor.transaction.transaction_id='FOREIGN'],
  ['nonterminal revision',f=>f.body.predecessor.transaction.revision=1],
  ['product receipt as closure',f=>f.body.predecessor.transaction.receipt_sha256=f.body.predecessor.product.receipt_sha256],
  ['next fence gap',f=>f.proof.next_fence=44],
  ['next fence reuse',f=>f.proof.next_fence=42],
  ['missing terminal proof',f=>f.proof.failed_closure=null],
  ['terminal proof changed',f=>f.proof.failed_closure.terminal_receipt.sha256=h('other')],
  ['proof control fence',f=>f.proof.current_fence=41],
  ['proof product fence',f=>f.proof.product_fence=42],
  ['unverified lease',f=>f.proof.lease_id='foreign'],
  ['failed precheck',f=>f.proof.pass=false],
])test('fence43 publication refuses '+name,()=>{
  const f=closedFixture();mutate(f);
  assert.throws(()=>assertWebPublicationPredecessor(sealReleaseData(f.body),f.proof),e=>/^(KRM_|V2_)/.test(e.message));
});
test('NATIVE_SUCCESSOR retaining web 6b18929 stays outside the WEB_ONLY pin (G8L-175)',()=>{
  const f=fixture(),saved=structuredClone(f.authority);
  const d={...structuredClone(f.body),release_id:'PC10_NATIVE_SUCCESSOR_KEEPS_WEB6B18_20261013',kind:'NATIVE_SUCCESSOR',
    executor:{...f.body.executor,adapter:'canonical-krm-native'}};
  d.cutover.mutation_scope=['NATIVE'];
  assert.equal(d.sources.web.sha,WEB_FORWARD_SHA);assert.equal(isMainWebForward(d),false);
  assert.doesNotThrow(()=>assertMainWebForward(d));
  assert.equal(toolingRefForRelease(d),LEGACY_TOOLING_REF);
  assert.equal(webMainToolingAuthority(d,f.authority),f.authority);assert.equal(hp60ToolingAuthority(d,f.authority),f.authority);
  assert.deepEqual(f.authority,saved);
});
test('non-gacha WEB_ONLY on c7f6e98d keeps the legacy tooling route and passes source checks',()=>{
  const f=fixture(),d=structuredClone(f.body),saved=structuredClone(f.authority);
  d.sources.web.sha='c7f6e98d353a7582ca2d153c255e1ec1c212241a';
  d.release_id=webTransactionId({webSha:d.sources.web.sha,date:'2026-10-14'});
  d.cutover.product_version=d.release_id;
  assert.equal(d.release_id,'PC10_G8L169_WEBC7F6_FORWARD_20261014');
  assert.equal(isMainWebForward(d),false);
  assert.doesNotThrow(()=>assertMainWebForward(d));
  assert.equal(toolingRefForRelease(d),LEGACY_TOOLING_REF);
  assert.equal(webMainToolingAuthority(d,f.authority),f.authority);
  assert.equal(hp60ToolingAuthority(d,f.authority),f.authority);
  assert.doesNotThrow(()=>assertWebPublicationBytes(sealReleaseData(d),f.baseline,f.source));
  assert.deepEqual(f.authority,saved);
});
test('WEB_ONLY 6b189292 path keeps strict checks (G8L-175)',()=>{
  const f=fixture();assert.equal(isMainWebForward(f.body),true);assert.doesNotThrow(()=>assertMainWebForward(f.body));
  for(const mutate of [d=>d.owner_task_id='other',d=>d.executor.adapter='other',d=>d.release_id='PC10_OTHER_20261013'])
  {const d=structuredClone(f.body);mutate(d);assert.equal(isMainWebForward(d),true);assert.throws(()=>assertMainWebForward(d),/KRM_WEB_MAIN_SCOPE/);}
  const byId=structuredClone(f.body);byId.sources.web.sha=sha('other');
  assert.equal(isMainWebForward(byId),true);assert.throws(()=>assertMainWebForward(byId),/KRM_WEB_MAIN_SCOPE/);
});
for(const [name,mutate] of [
  ['dirty',f=>f.facts.clean=false],['main changed',f=>f.facts.remote_tooling_sha=sha('advanced')],
  ['checkout',f=>f.facts.head=sha('branch')],['owner',f=>f.body.owner_task_id='other'],
  ['kind',f=>f.body.kind='WEB_PRIVATE_ADD'],['source',f=>f.body.sources.web.sha=sha('other')],
  ['predecessor',f=>f.body.predecessor.product.deploy_id='other'],['active predecessor',f=>f.body.predecessor.transaction.status='APPLIED'],
  ['fence',f=>f.body.predecessor.transaction.fence=42],['receipt',f=>f.body.predecessor.transaction.receipt_sha256=h('other')],
  ['native',f=>f.body.sources.native.sha=sha('other')],['assets',f=>f.body.sources.assets.sha=sha('other')],
  ['rollback',f=>f.body.cutover.rollback.automatic_destructive_sql=true],['mutation',f=>f.body.cutover.mutation_scope.push('SQL')],
  ['executor',f=>f.facts.fingerprint=h('changed')],['duplicate',f=>f.authority.release_admissions[f.body.release_id]={status:'ACTIVE'}],
])test('main admission rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>buildWebAuthorityProposal(f.authority,sealReleaseData(f.body),f.facts));});
test('handwritten digest is rejected',()=>{const f=fixture();f.release.digest=h('fake');assert.throws(()=>buildWebAuthorityProposal(f.authority,f.release,f.facts),/MANIFEST_DIGEST/);});
for(const [name,mutate] of [
  ['missing pin',a=>delete a.tooling_pin],['legacy ref',a=>a.tooling_pin.tooling_ref='refs/heads/codex/canonical-deployment-tooling-v2'],
  ['pin sha',a=>a.tooling_pin.tooling_sha=sha('other')],['fingerprint',a=>a.tooling_pin.executor_fingerprint=h('other')],
  ['unknown field',a=>a.tooling_pin.skip_hash=true],['digest',a=>a.manifest_digest=h('other')],['owner',a=>a.owner_task_id='other'],
])test('consumer refuses forged '+name,()=>{const f=fixture(),p=buildWebAuthorityProposal(f.authority,f.release,f.facts);
  mutate(p.release_admissions[f.body.release_id]);assert.throws(()=>validateToolingAuthority(f.release,p,f.facts));});
test('actual bytes reproduce inventory, changes, and retained rollback',()=>{const f=fixture();assertWebPublicationBytes(f.release,f.baseline,f.source);});
test('publication verifies retirement of unused imports and historical POC, rejecting retained stale inventory',()=>{
  const f=fixture(),retired=['ops/ro-stack/gacha-media.mjs','ops/ro-stack/persistent-agent/first-job-content.mjs',
    'ops/ro-stack/dashboard/poc/gacha-v1/preview-server.mjs'];
  for(const p of retired){
    f.baseline.push({path:p,sha256:h('old module'),size:10,source_class:'GIT_SOURCE'});
    f.body.changes.push({path:p,operation:'DELETE',before_sha256:h('old module'),after_sha256:null});
  }
  f.source.paths.push(retired[0]);
  f.body.predecessor.product.inventory_sha256=dataHash(f.baseline);
  f.body.changes.sort((a,b)=>a.path.localeCompare(b.path));
  f.body.cutover.rollback.preimages_sha256=dataHash(f.body.changes.map(({path,before_sha256})=>({path,before_sha256})));
  assertWebPublicationBytes(sealReleaseData(f.body),f.baseline,f.source);
  const stale=structuredClone(f.body);stale.changes=stale.changes.filter(r=>r.path!==retired[0]);
  stale.inventory.push(f.baseline.find(r=>r.path===retired[0]));stale.inventory.sort((a,b)=>a.path.localeCompare(b.path));
  stale.cutover.rollback.preimages_sha256=dataHash(stale.changes.map(({path,before_sha256})=>({path,before_sha256})));
  assert.throws(()=>assertWebPublicationBytes(sealReleaseData(stale),f.baseline,f.source),/SOURCE_CHANGES/);
});
for(const [name,mutate] of [
  ['changed bytes',f=>f.source.read=()=>Buffer.from('different')],['omitted changes',f=>f.body.changes=[]],
  ['extra inventory',f=>f.body.inventory.push({path:'ops/ro-stack/dashboard/extra.js',sha256:h('extra'),size:5,source_class:'GIT_SOURCE'})],
  ['rollback preimage',f=>f.body.cutover.rollback.preimages_sha256=h('fake')],['private reclassification',f=>f.baseline[0].source_class='PRIVATE_ASSET_RELEASE'],
])test('publication bytes reject '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>assertWebPublicationBytes(sealReleaseData(f.body),f.baseline,f.source));});
test('publication CLI rejects digest flags and missing explicit execute',()=>{
  assert.throws(()=>parseWebPublicationArgs(['prepare','--digest',h('manual')]));
  assert.throws(()=>parseWebPublicationArgs(['publish']));assert.throws(()=>parseWebPublicationArgs(['pin','--execute','true']));
  assert.equal(parseWebPublicationArgs(['publish','--execute','true']).action,'publish');
});
test('publisher and pin module are part of the real executor fingerprint',()=>{
  const root=path.resolve(import.meta.dirname,'../../..'),identity=fixedExecutorIdentity(root);
  for(const p of ['ops/ro-stack/krm-web-authority-publication.mjs','ops/ro-stack/krm-web-main-pin.mjs',
    'ops/ro-stack/krm-dashboard-web-only.ps1','ops/ro-stack/krm-dashboard-web-gate.mjs','ops/ro-stack/krm-durable-record.mjs'])assert.ok(identity.files.some(f=>f.path===p),p);
});
test('WEB_ONLY authority commit uses isolated index and competing publication stays rejected',t=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'web-authority-'))),source=path.join(root,'source'),remote=path.join(root,'remote.git');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.mkdirSync(source);
  const run=(a,ok=true)=>{const r=spawnSync('git',['-C',source,...a],{encoding:'utf8',windowsHide:true});if(ok)assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  run(['init','-b','main']);run(['config','user.name','Fixture']);run(['config','user.email','fixture@example.invalid']);
  fs.mkdirSync(path.dirname(path.join(source,AUTHORITY_PATH)),{recursive:true});fs.writeFileSync(path.join(source,AUTHORITY_PATH),'{}\n');
  run(['add','--',AUTHORITY_PATH]);run(['commit','-m','fixture']);const parent=run(['rev-parse','HEAD']);
  assert.equal(spawnSync('git',['init','--bare',remote],{windowsHide:true}).status,0);run(['remote','add','origin',remote]);run(['push','origin','HEAD:'+AUTHORITY_REF]);
  const f=fixture(),proposal=buildWebAuthorityProposal(f.authority,f.release,f.facts),one=path.join(root,'one'),two=path.join(root,'two');fs.mkdirSync(one);fs.mkdirSync(two);
  const child=createAuthorityCommit({root:source,parent,proposal,output:one,messageText:'G8L-171: 登記 WEB_ONLY 准入'});
  assertAuthorityCommit({root:source,parent,child,proposal});assert.equal(run(['status','--porcelain']), '');
  const competing=createAuthorityCommit({root:source,parent,proposal:{...proposal,note:'competing'},output:two});
  run(authorityPushArgs(child));const denied=spawnSync('git',['-C',source,...authorityPushArgs(competing)],{encoding:'utf8',windowsHide:true});
  assert.notEqual(denied.status,0);assert.ok(run(['ls-remote','origin',AUTHORITY_REF]).startsWith(child));
});
