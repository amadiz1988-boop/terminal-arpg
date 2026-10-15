import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {sealReleaseData,dataHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {validateToolingAuthority,acceptanceVerifierIdentity,verifyAcceptanceVerifierProvenance,TOOLING_REF,REPOSITORY,AUTHORITY_PATH} from '../krm-v2-authority.mjs';
import {isolatedLiveAuthority,ISOLATED_AUTHORITY_SCHEMA} from '../krm-isolated-authority.mjs';
import {errorHint} from '../krm-error-hints.mjs';
import {classifyToolingDiff,toolingContinuationFacts,validateToolingContinuation,verifyToolingContinuationRecord,
  assertContinuationRetainedTooling,headPublished,TOOLING_CONTINUATION_SCHEMA,TOOLING_PATHS_BY_SCHEMA} from '../krm-tooling-continuation.mjs';
import {assertMainPublicationFacts} from '../krm-hp60-authority-publication.mjs';
import {writeVerifiedFinalReceipt,finalVerifierProvenance} from '../krm-final-receipt.mjs';
import {verifyAbortedLineage} from '../krm-abort-lineage.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {realContinuationDiff,HP60_RELEASE_PIN,CONTINUATION_SELF_CHECK_PIN} from '../krm-rehearsal.mjs';

const h=x=>x.repeat(64),s=x=>x.repeat(40);
const MAP='.local/ro-stack/rathena/map-server.exe';
function release(pinned=s('a')){
  const c=KRM;
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'G8L179_FIXTURE_RELEASE',owner_task_id:'G8L-179',kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/main',sha:s('e')},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor:{product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:h('3'),inventory_sha256:h('4'),native_sha:s('f'),asset_sha:c.assets.git_sha},
      transaction:{transaction_id:'PRODUCT',fence:39,revision:12,status:'FINALIZED',receipt_sha256:h('3')}},
    inventory:[{path:'ops/ro-stack/dashboard/app.js',sha256:h('2'),size:10,source_class:'GIT_SOURCE'},{path:MAP,sha256:h('1'),size:10,source_class:'NATIVE_BINARY'}],
    changes:[{path:MAP,operation:'REPLACE',before_sha256:h('8'),after_sha256:h('1')}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('9'),schema_after:h('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'G8L179_FIXTURE_RELEASE',executor_exact_sha:pinned,
      sql_identity:h('a'),config_identity:h('b'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:h('c'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:h('d'),automatic_destructive_sql:false}}});
}
const authority=d=>({schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
  executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:d.cutover.executor_exact_sha,executor_fingerprint:h('7'),
  release_admissions:{[d.release_id]:{status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version}}});
const moved=(changed,{ancestor=true}={})=>({head:s('b'),remote_tooling_sha:s('b'),clean:true,repository:REPOSITORY,fingerprint:h('6'),
  tooling_continuation:{pinned_sha:s('a'),head_sha:s('b'),ancestor,changed_paths:changed,diff_sha256:h('5')}});
const code=(fn)=>{try{fn();}catch(e){return [e.message,e.details?.reason];}return null;};
test('V2 admits the new adapter while durable V1 retains its original path scope',()=>{
  const p='ops/ro-stack/krm-dashboard-web-only.ps1';
  assert.equal(classifyToolingDiff([p],release()).tooling_only,true);
  assert.equal(classifyToolingDiff([p],release(),'krm-tooling-only-continuation-v1').tooling_only,false);
});

test('tooling diff classification keeps release content and unknown paths fail-closed',()=>{
  const d=release();
  assert.deepEqual(classifyToolingDiff(['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/tests/test-x.mjs','docs/a.md',
    'ops/ro-stack/server-manager/RoServerManager.ps1','ops/ro-stack/native-runtime-adapter.ps1','.github/workflows/ci.yml'],d),{tooling_only:true,rejected:[]});
  for(const [p,reason] of [[MAP,'RELEASE_CONTENT'],['ops/ro-stack/krm-release-identity.mjs','RELEASE_CONTENT'],['package-lock.json','RELEASE_CONTENT'],
    ['docs/project-control/web-manifest-safety-policy.json','RELEASE_CONTENT'],['ops/ro-stack/dashboard/app.js','NOT_TOOLING'],
    ['ops/ro-stack/dashboard-service.ps1','NOT_TOOLING'],['app/game-shell.tsx','NOT_TOOLING'],['ops/ro-stack/ro-stack.ps1','NOT_TOOLING'],
    ['.github/CODEOWNERS','NOT_TOOLING'],['.github/actions/x/action.yml','NOT_TOOLING']])
    assert.deepEqual(classifyToolingDiff([p],d).rejected,[{path:p,reason}],p);
});
test('exact executor keeps the original identity without a continuation record',()=>{
  const d=release(),x=validateToolingAuthority(d,authority(d),{head:s('a'),remote_tooling_sha:s('a'),clean:true,repository:REPOSITORY,fingerprint:h('7')});
  assert.equal(x.executor_sha,s('a'));assert.equal(x.tooling_continuation,undefined);
  assert.throws(()=>validateToolingAuthority(d,authority(d),{head:s('a'),remote_tooling_sha:s('a'),clean:true,repository:REPOSITORY,fingerprint:h('0')}),/V2_EXECUTOR_CHANGED/);
});
test('tooling-only merge continues by default and binds the new identity',()=>{
  const d=release(),x=validateToolingAuthority(d,authority(d),moved(['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/tests/t.mjs']));
  const t=x.tooling_continuation;
  assert.equal(t.schema_version,TOOLING_CONTINUATION_SCHEMA);assert.equal(x.executor_sha,s('a'));
  assert.deepEqual([t.pinned_sha,t.head_sha,t.fingerprint,t.pinned_fingerprint],[s('a'),s('b'),h('6'),h('7')]);
  assert.match(t.record_sha256,/^[A-F0-9]{64}$/);
});
for(const [name,mutate,reason] of [
  ['release content in the diff',f=>f.tooling_continuation.changed_paths=[MAP],'RELEASE_CONTENT_CHANGED'],
  ['product file in the diff',f=>f.tooling_continuation.changed_paths=['ops/ro-stack/dashboard/app.js'],'RELEASE_CONTENT_CHANGED'],
  ['pin not an ancestor',f=>f.tooling_continuation.ancestor=false,'PIN_NOT_ANCESTOR_OF_HEAD'],
  ['dirty source',f=>f.clean=false,'SOURCE_NOT_CLEAN'],
  ['unpublished head',f=>f.remote_tooling_sha=s('c'),'HEAD_NOT_PUBLISHED_TOOLING_REF'],
  ['missing git facts',f=>delete f.tooling_continuation,'CONTINUATION_FACTS_MISSING'],
  ['facts for another head',f=>f.tooling_continuation.head_sha=s('c'),'CONTINUATION_FACTS_MISSING'],
  ['repository',f=>f.repository='https://github.com/x/y.git','REPOSITORY_CHANGED'],
])test('tooling continuation fails closed on '+name,()=>{
  const d=release(),f=moved(['ops/ro-stack/krm-release-executor.mjs']);mutate(f);
  const r=code(()=>validateToolingContinuation(d,authority(d),f,REPOSITORY));
  assert.deepEqual(r,['V2_EXECUTOR_EXACT_SHA_MISMATCH',reason]);
});
test('a moved authority pin is not a tooling continuation',()=>{
  const d=release(),a={...authority(d),tooling_sha:s('b')};
  assert.deepEqual(code(()=>validateToolingContinuation(d,a,moved(['docs/a.md']),REPOSITORY)),['V2_EXECUTOR_EXACT_SHA_MISMATCH','AUTHORITY_TOOLING_SHA_NOT_RELEASE_PIN']);
});

function repo(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-tooling-cont-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const put=(p,b)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});fs.writeFileSync(path.join(root,p),b);};
  const commit=(m)=>{git('add','-A');git('-c','user.name=t','-c','user.email=t@t','commit','-q','-m',m);return git('rev-parse','HEAD');};
  git('init','-q');git('config','core.autocrlf','false');
  put('ops/ro-stack/krm-release-executor.mjs','a\n');put(MAP,'native\n');
  return {root,git,put,commit,pinned:commit('pin')};
}
test('git facts and readback re-prove a tooling-only continuation and reject tampering',t=>{
  const r=repo(t);r.put('ops/ro-stack/krm-release-executor.mjs','b\n');r.put('ops/ro-stack/tests/test-y.mjs','t\n');const head=r.commit('tooling');
  const d=release(r.pinned),facts={head,remote_tooling_sha:head,clean:true,repository:REPOSITORY,fingerprint:h('6'),
    tooling_continuation:toolingContinuationFacts(r.root,r.pinned,head)};
  assert.deepEqual(facts.tooling_continuation.changed_paths,['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/tests/test-y.mjs']);
  const x=validateToolingContinuation(d,authority(d),facts,REPOSITORY);
  assert.equal(verifyToolingContinuationRecord(x,d,r.root),true);
  const legacy={...x,schema_version:'krm-tooling-only-continuation-v1'};delete legacy.record_sha256;
  assert.equal(verifyToolingContinuationRecord({...legacy,record_sha256:dataHash(legacy)},d,r.root),true);
  for(const bad of [{...x,changed_paths:[x.changed_paths[0]]},{...x,diff_sha256:h('0')},{...x,head_sha:r.pinned},{...x,fingerprint:h('1')}])
    assert.throws(()=>verifyToolingContinuationRecord(bad,d,r.root),/V2_TOOLING_CONTINUATION_RECORD/);
  assert.throws(()=>verifyToolingContinuationRecord(x,release(s('a')),r.root),/V2_TOOLING_CONTINUATION_RECORD/);
  assert.equal(toolingContinuationFacts(r.root,r.pinned,r.pinned),null);
});
test('git facts reject release content and a non-ancestor pin',t=>{
  const r=repo(t);r.put(MAP,'native 2\n');const head=r.commit('native');
  const d=release(r.pinned),facts={head,remote_tooling_sha:head,clean:true,repository:REPOSITORY,fingerprint:h('6'),
    tooling_continuation:toolingContinuationFacts(r.root,r.pinned,head)};
  assert.deepEqual(code(()=>validateToolingContinuation(d,authority(d),facts,REPOSITORY)),['V2_EXECUTOR_EXACT_SHA_MISMATCH','RELEASE_CONTENT_CHANGED']);
  r.git('checkout','-q','--orphan','other');r.put('docs/x.md','x\n');const orphan=r.commit('orphan');
  assert.equal(toolingContinuationFacts(r.root,r.pinned,orphan).ancestor,false);
});
test('a published head behind a moved main is accepted; an unpublished head is not',t=>{
  const r=repo(t);r.put('docs/a.md','a\n');const main=r.commit('main moved');
  assert.equal(headPublished(r.root,r.pinned,main),true);assert.equal(headPublished(r.root,main,r.pinned),false);
  const d=release(r.pinned),exact={head:r.pinned,remote_tooling_sha:main,clean:true,repository:REPOSITORY,fingerprint:h('7')};
  assert.equal(validateToolingContinuation(d,authority(d),{...exact,head_published:true},REPOSITORY),null);
  assert.deepEqual(code(()=>validateToolingContinuation(d,authority(d),{...exact,head_published:false},REPOSITORY)),
    ['V2_EXECUTOR_EXACT_SHA_MISMATCH','HEAD_NOT_PUBLISHED_TOOLING_REF']);
  const facts={repository:REPOSITORY,clean:true,head:r.pinned,remote_tooling_sha:main,fingerprint:h('7')};
  assert.throws(()=>assertMainPublicationFacts(facts,r.pinned),/MAIN_EXACT_PIN/);
  assert.doesNotThrow(()=>assertMainPublicationFacts({...facts,head_published:true},r.pinned));
  assert.throws(()=>assertMainPublicationFacts({...facts,head_published:true},main),/MAIN_EXACT_PIN/);
});
test('retained executor rows may differ only at continuation paths',()=>{
  const rows=[{path:'ops/ro-stack/a.mjs',sha256:'AA'},{path:'ops/ro-stack/b.mjs',sha256:'BB'}];
  const b={executor_tooling:rows,abort_tooling:[{path:'ops/ro-stack/krm-abort.mjs',sha256:'CC'},{path:'ops/ro-stack/krm-abort-lineage.mjs',sha256:'DD'}],
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:'EE'}};
  const live={'ops/ro-stack/a.mjs':'XX','ops/ro-stack/b.mjs':'BB','ops/ro-stack/krm-abort.mjs':'CC','ops/ro-stack/krm-abort-lineage.mjs':'DD','ops/ro-stack/dashboard-caller-job.ps1':'EE'};
  const files=[...rows.map(r=>r.path),'ops/ro-stack/new.mjs'],hashFile=p=>live[p];
  assert.equal(assertContinuationRetainedTooling(b,files,hashFile,['ops/ro-stack/a.mjs','ops/ro-stack/new.mjs']),true);
  assert.throws(()=>assertContinuationRetainedTooling(b,files,hashFile,['ops/ro-stack/a.mjs']),/RETAINED_TOOLING/);
  assert.throws(()=>assertContinuationRetainedTooling(b,files,hashFile,['ops/ro-stack/new.mjs']),/RETAINED_TOOLING/);
  live['ops/ro-stack/krm-abort.mjs']='ZZ';
  assert.throws(()=>assertContinuationRetainedTooling(b,files,hashFile,['ops/ro-stack/a.mjs','ops/ro-stack/new.mjs']),/RETAINED_TOOLING/);
});
test('final receipt is verified before it becomes durable',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-final-verify-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'final-receipt.json'),ctx={root:dir};
  assert.throws(()=>writeVerifiedFinalReceipt(ctx,file,{a:1},()=>{throw Error('V2_ACCEPTANCE_VERIFIER_PROVENANCE');}),/PROVENANCE/);
  assert.equal(fs.existsSync(file),false);
  let seen;writeVerifiedFinalReceipt(ctx,file,{a:1,skip:undefined},r=>{seen=r;});
  assert.deepEqual(seen,{a:1});assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{a:1});
});
test('final provenance binds a tooling continuation even without NOTIFICATION_ONLY',()=>{
  const tc={schema_version:TOOLING_CONTINUATION_SCHEMA},auth={executor_sha:s('a'),executor_fingerprint:h('6'),authority_sha:s('c'),authority_file_sha256:h('1'),tooling_continuation:tc};
  assert.deepEqual(finalVerifierProvenance({executionAuthority:auth},{user_visual:{disposition:'PASS'}}).verifier_provenance.tooling_continuation,tc);
  assert.deepEqual(finalVerifierProvenance({executionAuthority:{...auth,tooling_continuation:undefined}},{user_visual:{disposition:'PASS'}}),{});
  assert.deepEqual(finalVerifierProvenance({},{}),{});
});
test('abort receipt continuation is verified on lineage readback',()=>{
  const docs={r:{intent:{path:'i'},tooling_continuation:{schema_version:'tampered'},preserved_history:[
    {path:'.local/ro-stack/krm-transactions/TX/release-data.json'}]},j:{},i:{journal_before:{path:'b'}},b:{},
    '.local/ro-stack/krm-transactions/TX/release-data.json':release()};
  const resolve=ref=>docs[ref.path];
  const args={predecessor:{transaction_id:'P'},journal:{},bundle:{},lease:{},pending:{},state:{},testMode:true,resolve,
    lineage:[{transaction_id:'TX',receipt:{path:'.local/ro-stack/krm-transactions/TX/abort/receipt.json'},journal:{path:'.local/ro-stack/krm-transactions/TX/journal.json'}}]};
  docs['.local/ro-stack/krm-transactions/TX/abort/receipt.json']=docs.r;docs['.local/ro-stack/krm-transactions/TX/journal.json']=docs.j;
  assert.throws(()=>verifyAbortedLineage(args),/V2_TOOLING_CONTINUATION_RECORD/);
  docs.r.preserved_history=[];assert.throws(()=>verifyAbortedLineage(args),/KRM_ABORT_TOOLING_CONTINUATION_RELEASE/);
  delete docs.r.tooling_continuation;assert.throws(()=>verifyAbortedLineage(args),/KRM_ABORT_TERMINAL_INVALID/);
});
test('finalize provenance under a tooling-only merge round-trips and rejects tampering',t=>{
  const r=repo(t);r.git('checkout','-q','-b','tooling');r.put('ops/ro-stack/krm-release-executor.mjs','b\n');r.put('docs/n.md','n\n');r.commit('tooling');
  r.git('checkout','-q','-');r.git('-c','user.name=t','-c','user.email=t@t','merge','-q','--no-ff','-m','merge','tooling');
  const head=r.git('rev-parse','HEAD'),d=release(r.pinned);
  r.git('checkout','-q','-b','authority',r.pinned);r.put(AUTHORITY_PATH,JSON.stringify(authority(d)));const authoritySha=r.commit('authority');r.git('checkout','-q','-');
  const id=isolatedLiveAuthority(d,{schema_version:ISOLATED_AUTHORITY_SCHEMA,tooling_root:r.root,authority_sha:authoritySha,remote_tooling_sha:head,fingerprint:h('6')});
  assert.deepEqual(id.tooling_continuation.changed_paths,['docs/n.md','ops/ro-stack/krm-release-executor.mjs']);
  const receipt=JSON.parse(JSON.stringify({transaction_id:d.release_id,owner_task_id:d.owner_task_id,
    live_acceptance_results:{user_visual:{disposition:'NOTIFICATION_ONLY'}},...acceptanceVerifierIdentity(id)}));
  assert.equal(verifyAcceptanceVerifierProvenance(receipt,d,r.root),true);
  const tamper=fn=>{const x=structuredClone(receipt);fn(x.verifier_provenance);return code(()=>verifyAcceptanceVerifierProvenance(x,d,r.root))?.[0];};
  assert.equal(tamper(p=>{p.fingerprint=h('5');}),'V2_ACCEPTANCE_VERIFIER_TOOLING_CONTINUATION');
  assert.equal(tamper(p=>{p.tooling_continuation.changed_paths.pop();}),'V2_TOOLING_CONTINUATION_RECORD');
});
test('a pin object missing locally is CONTINUATION_FACTS_MISSING, never a non-ancestor',t=>{
  const r=repo(t);r.put('docs/a.md','a\n');const head=r.commit('docs');
  assert.equal(toolingContinuationFacts(r.root,s('0'),head),null);
  const d=release(s('0')),facts={head,remote_tooling_sha:head,clean:true,repository:REPOSITORY,fingerprint:h('6'),tooling_continuation:null};
  const e=(()=>{try{validateToolingContinuation(d,authority(d),facts,REPOSITORY);}catch(x){return x;}})();
  assert.equal(e.details.reason,'CONTINUATION_FACTS_MISSING');assert.match(errorHint(e).fix,/git fetch/);
});
test('readback judges a record with the allowlist frozen under its own schema',()=>{
  const d=release();
  assert.ok(Object.isFrozen(TOOLING_PATHS_BY_SCHEMA)&&Object.isFrozen(TOOLING_PATHS_BY_SCHEMA[TOOLING_CONTINUATION_SCHEMA]));
  assert.throws(()=>classifyToolingDiff(['docs/a.md'],d,'krm-tooling-only-continuation-v0'),/V2_TOOLING_CONTINUATION_RECORD/);
  assert.throws(()=>classifyToolingDiff(['docs/a.md'],d,'toString'),/V2_TOOLING_CONTINUATION_RECORD/);
  const x=validateToolingContinuation(d,authority(d),moved(['docs/a.md']),REPOSITORY),{record_sha256:_,...body}=x,v0={...body,schema_version:'krm-tooling-only-continuation-v0'};
  assert.throws(()=>verifyToolingContinuationRecord({...v0,record_sha256:dataHash(v0)},d),/V2_TOOLING_CONTINUATION_RECORD/);
});
test('the real-repo continuation diff classifies pin..HEAD and skips an absent pin',t=>{
  const r=repo(t),d=release();r.put('.github/workflows/ci.yml','on: pull_request\n');r.put('docs/a.md','a\n');r.commit('tooling');
  assert.deepEqual([realContinuationDiff(d,r.root,r.pinned).status,realContinuationDiff(d,r.root,r.pinned).paths],['TOOLING_ONLY',2]);
  assert.equal(realContinuationDiff(d,r.root,s('0')).status,'SKIPPED_PIN_ABSENT');
  r.put('app/game-shell.tsx','x\n');r.commit('product');
  const x=realContinuationDiff(d,r.root,r.pinned);
  assert.equal(x.status,'NOT_TOOLING');assert.deepEqual(x.rejected,[{path:'app/game-shell.tsx',reason:'NOT_TOOLING'}]);
});
test('this checkout: self-check pin..HEAD preserves the tooling continuation boundary',t=>{
  const d=release(CONTINUATION_SELF_CHECK_PIN),x=realContinuationDiff(d);
  if(x.status.startsWith('SKIPPED_')){t.skip(x.status+' (pin '+CONTINUATION_SELF_CHECK_PIN.slice(0,8)+')');return;}
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const facts={head:x.head,remote_tooling_sha:x.head,clean:true,repository:REPOSITORY,fingerprint:h('6'),
    tooling_continuation:toolingContinuationFacts(root,CONTINUATION_SELF_CHECK_PIN,x.head)};
  if(x.status==='NOT_TOOLING'){
    assert.ok(x.rejected.length>0);
    assert.deepEqual(code(()=>validateToolingContinuation(d,authority(d),facts,REPOSITORY)),
      ['V2_EXECUTOR_EXACT_SHA_MISMATCH','RELEASE_CONTENT_CHANGED']);
  }else{
    assert.equal(x.status,'TOOLING_ONLY');assert.ok(x.paths>0);
    assert.ok(validateToolingContinuation(d,authority(d),facts,REPOSITORY));
  }
});
test('real Git self-check accepts tooling and rejects Dashboard product imports',t=>{
  const r=repo(t),d=release(r.pinned);
  r.put('ops/ro-stack/krm-release-executor.mjs','tooling change\n');r.commit('tooling');
  const x=realContinuationDiff(d,r.root,r.pinned);
  assert.equal(x.status,'TOOLING_ONLY');assert.equal(x.paths,1);assert.deepEqual(x.rejected,[]);
  const product=['ops/ro-stack/dashboard.mjs','ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs'];
  r.put(product[0],"import './persistent-agent/teleport-request-dedupe.mjs';\n");
  r.put(product[1],'export const requestId=1;\n');const head=r.commit('product');
  const rejected=realContinuationDiff(d,r.root,r.pinned);
  assert.equal(rejected.status,'NOT_TOOLING');assert.equal(rejected.paths,3);
  assert.deepEqual(rejected.rejected,product.map(p=>({path:p,reason:'NOT_TOOLING'})));
  const facts={head,remote_tooling_sha:head,clean:true,repository:REPOSITORY,fingerprint:h('6'),
    tooling_continuation:toolingContinuationFacts(r.root,r.pinned,head)};
  assert.deepEqual(code(()=>validateToolingContinuation(d,authority(d),facts,REPOSITORY)),
    ['V2_EXECUTOR_EXACT_SHA_MISMATCH','RELEASE_CONTENT_CHANGED']);
});
test('operator plans are tooling; .gitignore and look-alike paths are not',()=>{
  const d=release();
  assert.deepEqual(classifyToolingDiff(['ops/ro-stack/plans/G8L-169-hp60-browser-scenario.json','ops/ro-stack/plans/x/y.json'],d),{tooling_only:true,rejected:[]});
  for(const p of ['.gitignore','ops/ro-stack/plans','ops/ro-stack/plansx/a.json','ops/plans/a.json','ops/ro-stack/dashboard/plans/a.json'])
    assert.deepEqual(classifyToolingDiff([p],d).rejected,[{path:p,reason:'NOT_TOOLING'}],p);
});
test('only the exact storage budget guard paths under scripts/ are tooling',()=>{
  const d=release();
  assert.deepEqual(classifyToolingDiff(['scripts/storage-budget-guard.mjs','scripts/test-storage-budget-guard.mjs'],d),{tooling_only:true,rejected:[]});
  for(const p of ['scripts/storage-budget-guard.mjsx','scripts/x/storage-budget-guard.mjs','scripts/test-storage-budget-guard.mjs.bak',
    'scripts/test-test-storage-budget-guard.mjs','scripts/prepare-native-candidate.mjs','scripts/build-native-candidate.py','.gitattributes','.gitignore'])
    assert.deepEqual(classifyToolingDiff([p],d).rejected,[{path:p,reason:'NOT_TOOLING'}],p);
});
test('this checkout: the finalized HP60 pin cannot be continued past the .gitignore change',t=>{
  const x=realContinuationDiff(release(),undefined,HP60_RELEASE_PIN);
  if(x.status.startsWith('SKIPPED_')){t.skip(x.status+' (pin '+HP60_RELEASE_PIN.slice(0,8)+')');return;}
  assert.equal(x.status,'NOT_TOOLING');assert.deepEqual(x.rejected.filter(r=>r.path==='.gitignore'),[{path:'.gitignore',reason:'NOT_TOOLING'}]);
  assert.equal(x.rejected.some(r=>r.path.startsWith('ops/ro-stack/plans/')),false);
});
