import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {hp60Contract} from './hp60-contract-fixture.mjs';
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF,LEGACY_TOOLING_REF} from '../krm-hp60-successor.mjs';
import {REPOSITORY,TOOL_ROOT,validateToolingAuthority,assertG111BClosureAction} from '../krm-v2-authority.mjs';
import {sealReleaseData,bytesHash,dataHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA,fixedExecutorIdentity} from '../krm-release-data.mjs';
import {HP60_CONTINUATION as P,HP60_CONTINUATION_PATHS,HP60_CONTINUATION_ACTIONS,hp60RecordHash,hp60ProposalFacts,hp60SourceFacts,
  hp60IsAncestor,blobExecutorFingerprint,validateHp60Continuation,assertHp60RetainedTooling,hp60ContinuationReceipt,
  verifyHp60ContinuationReceipt} from '../krm-hp60-executor-continuation.mjs';
import {buildHp60ContinuationRecord,buildHp60ContinuationProposal,hp60ContinuationAction} from '../krm-hp60-continuation-publication.mjs';
const h=s=>bytesHash(Buffer.from(s));
const sha=s=>h(s).slice(0,40);
const NEW=sha('merged main with G8L-169'),PARENT=sha('authority parent');
const PR_FILES=['ops/ro-stack/krm-acceptance-generator.mjs','ops/ro-stack/krm-player-browser-evidence.mjs',
  'ops/ro-stack/krm-test-player-browser.mjs','ops/ro-stack/krm-web-live-acceptance.mjs','ops/ro-stack/krm-web-only-inputs.mjs',
  'ops/ro-stack/tests/test-krm-acceptance-generator.mjs','ops/ro-stack/tests/test-krm-player-browser.mjs',
  'ops/ro-stack/tests/test-krm-player-live-acceptance.mjs','ops/ro-stack/tests/test-krm-web-only-inputs.mjs'];
function fixture(){
  const c=hp60Contract(),native=h('isolated new map binary bytes'),web=h('isolated retained web bytes');
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:S.transaction,owner_task_id:S.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:P.sealed_fingerprint,adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:c.native.repository,ref:c.native.release_ref,sha:S.native},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor:{product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:h('final receipt'),inventory_sha256:h('inventory'),native_sha:S.parent,asset_sha:c.assets.git_sha},
      transaction:{transaction_id:S.predecessor,fence:S.fence,revision:S.revision,status:'APPLIED',receipt_sha256:S.journal}},
    inventory:[{path:'ops/ro-stack/dashboard/app.js',sha256:web,size:27,source_class:'GIT_SOURCE'},
      {path:'.local/ro-stack/rathena/map-server.exe',sha256:native,size:29,source_class:'NATIVE_BINARY'}],
    changes:[{path:'.local/ro-stack/rathena/map-server.exe',operation:'REPLACE',before_sha256:h('old binary bytes'),after_sha256:native}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('SQL'),schema_after:h('SQL'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:S.transaction,executor_exact_sha:P.pinned_sha,
      sql_identity:h('SQL'),config_identity:h('CONFIG'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:h('bundle'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:h('rollback'),automatic_destructive_sql:false}}});
  const parentAuthority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:LEGACY_TOOLING_REF,tooling_sha:sha('legacy tool'),executor_fingerprint:h('legacy executor'),
    executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,
    release_admissions:{OLD:{status:'ACTIVE',owner_task_id:'old',manifest_digest:h('old'),product_version:'OLD'},
      [S.transaction]:{status:'ACTIVE',owner_task_id:S.owner,manifest_digest:release.digest,product_version:S.transaction,
        tooling_pin:{schema_version:'krm-exact-tooling-pin-v1',tooling_ref:MAIN_TOOLING_REF,tooling_sha:P.pinned_sha,executor_fingerprint:P.sealed_fingerprint}}}};
  const facts={repository:REPOSITORY,head:NEW,remote_tooling_sha:NEW,clean:true,fingerprint:h('working copy executor bytes')};
  const source={changed_paths:[...PR_FILES,'ops/ro-stack/krm-v2-authority.mjs'].sort(),diff_sha256:h('exact git diff'),
    pinned_fingerprint:P.pinned_fingerprint,new_fingerprint:h('blob executor graph at merged main')};
  const f={release,parentAuthority,facts,source,ancestor:true,authorityParent:PARENT,reason:'G8L-169 D1: Grok Bot technical decision, not user approval'};
  f.record=buildHp60ContinuationRecord(f);f.proposal=buildHp60ContinuationProposal(f);
  f.consumer=hp60ProposalFacts({...f,authorityParent:f.record.authority_parent});
  return f;
}
const rehash=x=>({...x,record_sha256:hp60RecordHash(x)});
// Replace the published record (and its exact authority bytes) with a forged one.
function publish(f,record){
  f.proposal.release_admissions[S.transaction].executor_continuation=record;f.consumer.hp60_authority_bytes=JSON.stringify(f.proposal);
}

test('allowlist is literal: the 9 PR #38/#39 files plus the gate files of this PR',()=>{
  for(const p of PR_FILES)assert.ok(HP60_CONTINUATION_PATHS.includes(p),p);
  assert.equal(HP60_CONTINUATION_PATHS.length,18);
  assert.deepEqual(HP60_CONTINUATION_ACTIONS,['acceptance','finalize','abort']);
});
test('published record admits the current main executor for acceptance, finalize and abort',()=>{
  const f=fixture();
  for(const action of [...HP60_CONTINUATION_ACTIONS,undefined]){
    const identity=validateToolingAuthority(f.release,f.proposal,f.consumer,action);
    assert.deepEqual(identity.hp60_executor_continuation,f.record);
    assert.doesNotThrow(()=>assertG111BClosureAction(identity,action??'finalize'));
  }
  assert.equal(f.record.record_sha256,hp60RecordHash(f.record));
  assert.equal(f.record.new_sha,NEW);assert.equal(f.record.pinned_sha,P.pinned_sha);assert.equal(f.record.authority_parent,PARENT);
});
test('without a record the original error codes are unchanged',()=>{
  const f=fixture();
  for(const action of ['acceptance','finalize','abort',undefined])
    assert.throws(()=>validateToolingAuthority(f.release,f.parentAuthority,f.facts,action),/V2_EXECUTOR_EXACT_SHA_MISMATCH/);
  const atPin={...f.facts,head:P.pinned_sha,remote_tooling_sha:P.pinned_sha};
  assert.throws(()=>validateToolingAuthority(f.release,f.parentAuthority,atPin,'finalize'),/V2_EXECUTOR_CHANGED/);
  assert.equal(validateToolingAuthority(f.release,f.parentAuthority,{...atPin,fingerprint:P.sealed_fingerprint},'finalize').hp60_executor_continuation,undefined);
});
test('apply, seal, admit and other actions stay on the original path even with a record',()=>{
  const f=fixture();
  for(const action of ['apply','seal','admit','precheck','health','rollover','abort-reconcile'])
    assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,action),/V2_EXECUTOR_EXACT_SHA_MISMATCH/,action);
  const identity=validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize');
  for(const action of ['apply','seal','admit','upgrade','mutation-entry'])
    assert.throws(()=>assertG111BClosureAction(identity,action),/V2_HP60_CONTINUATION_ACTION/,action);
  assert.throws(()=>assertG111BClosureAction(identity,'mutation-entry','mutation-entry'),/V2_HP60_CONTINUATION_ACTION/);
  assert.doesNotThrow(()=>assertG111BClosureAction(identity,'mutation-entry','abort'));
});
test('rejects a pinned SHA that is not an ancestor of current remote main',()=>{
  const f=fixture();f.consumer.hp60_pinned_is_ancestor=false;
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/V2_HP60_CONTINUATION_NOT_ANCESTOR/);
  assert.throws(()=>buildHp60ContinuationRecord({...fixture(),ancestor:false}),/NOT_ANCESTOR/);
});
test('rejects a changed path outside the allowlist',()=>{
  const f=fixture(),outside=[...f.source.changed_paths,'ops/ro-stack/dashboard.mjs'].sort();
  assert.throws(()=>buildHp60ContinuationRecord({...f,source:{...f.source,changed_paths:outside}}),/SOURCE_SCOPE/);
  f.consumer.hp60_source={...f.source,changed_paths:outside};publish(f,rehash({...f.record,changed_paths:outside}));
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/V2_HP60_CONTINUATION_SOURCE_SCOPE/);
  const g=fixture();g.consumer.hp60_source={...g.source,changed_paths:outside};
  assert.throws(()=>validateToolingAuthority(g.release,g.proposal,g.consumer,'finalize'),/V2_HP60_CONTINUATION_SOURCE_SCOPE/);
});
test('rejects a diff hash mismatch',()=>{
  const f=fixture();f.consumer.hp60_source={...f.source,diff_sha256:h('another diff')};
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'acceptance'),/V2_HP60_CONTINUATION_DIFF_HASH/);
});
for(const [name,change,code] of [
  ['tampered field without rehash',x=>({...x,new_sha:sha('other')}),/RECORD_HASH/],
  ['tampered record hash',x=>({...x,record_sha256:h('forged')}),/RECORD_HASH/],
  ['extra field',x=>rehash({...x,skip_checks:true}),/RECORD_HASH/],
  ['forged pinned SHA',x=>rehash({...x,pinned_sha:sha('forged pin')}),/ORIGINAL/],
  ['forged sealed fingerprint',x=>rehash({...x,sealed_fingerprint:h('forged')}),/ORIGINAL/],
  ['widened actions',x=>rehash({...x,allowed_actions:['acceptance','finalize','abort','apply']}),/ORIGINAL/],
  ['forged new SHA',x=>rehash({...x,new_sha:sha('other main')}),/EXECUTOR/],
  ['forged diff hash',x=>rehash({...x,diff_sha256:h('forged')}),/DIFF_HASH/],
  ['forged authority parent',x=>rehash({...x,authority_parent:sha('other parent')}),/AUTHORITY_PARENT/],
  ['empty reason',x=>rehash({...x,reason:' '}),/REASON/],
])test('rejects forged record: '+name,()=>{
  const f=fixture();publish(f,change(f.record));
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),code);
});
test('rejects a record that is missing from the published authority bytes',()=>{
  const f=fixture(),bytes=structuredClone(f.proposal);delete bytes.release_admissions[S.transaction].executor_continuation;
  f.consumer.hp60_authority_bytes=JSON.stringify(bytes);
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/AUTHORITY_DELTA/);
});
for(const [name,change] of [
  ['global tooling field',a=>{a.tooling_sha=sha('moved');}],
  ['other admission',a=>{a.release_admissions.OLD.status='REVOKED';}],
  ['new admission',a=>{a.release_admissions.EXTRA={status:'ACTIVE'};}],
  ['HP60 digest',a=>{a.release_admissions[S.transaction].manifest_digest=h('other');}],
])test('rejects an extra authority change besides the record: '+name,()=>{
  const f=fixture(),bytes=JSON.parse(f.consumer.hp60_authority_bytes);change(bytes);f.consumer.hp60_authority_bytes=JSON.stringify(bytes);
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/AUTHORITY_DELTA/);
});
test('a replacement record over an earlier record is admitted; other parent differences and ambiguous parents are not',()=>{
  const f=fixture(),earlier=structuredClone(f.proposal);
  earlier.release_admissions[S.transaction].executor_continuation=rehash({...f.record,new_sha:sha('older main')});
  f.consumer.hp60_parent_authority_bytes=JSON.stringify(earlier);
  assert.deepEqual(validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize').hp60_executor_continuation,f.record);
  const next=buildHp60ContinuationRecord({...fixture(),parentAuthority:earlier});assert.equal(next.new_sha,NEW);
  earlier.release_admissions.OLD.status='REVOKED';f.consumer.hp60_parent_authority_bytes=JSON.stringify(earlier);
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/AUTHORITY_DELTA/);
  const g=fixture();g.consumer.hp60_authority_parents=[PARENT,sha('second parent')];
  assert.throws(()=>validateToolingAuthority(g.release,g.proposal,g.consumer,'finalize'),/AUTHORITY_PARENT/);
});
test('a fingerprint taken from the working copy instead of Git blobs is rejected',()=>{
  const f=fixture();publish(f,rehash({...f.record,new_fingerprint:f.facts.fingerprint}));
  assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/V2_HP60_CONTINUATION_FINGERPRINT/);
  const g=fixture();g.consumer.hp60_source={...g.source,pinned_fingerprint:P.sealed_fingerprint};
  assert.throws(()=>validateToolingAuthority(g.release,g.proposal,g.consumer,'finalize'),/V2_HP60_CONTINUATION_FINGERPRINT/);
  assert.throws(()=>buildHp60ContinuationProposal({...fixture(),record:rehash({...fixture().record,pinned_fingerprint:P.sealed_fingerprint})}),/ORIGINAL|CONSUMER/);
});
test('rejects dirty or unpublished main checkouts',()=>{
  for(const change of [c=>c.clean=false,c=>c.remote_tooling_sha=sha('unpublished'),c=>c.head=sha('other checkout')]){
    const f=fixture();change(f.consumer);
    assert.throws(()=>validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),/V2_HP60_CONTINUATION_EXECUTOR/);
  }
});
test('non-HP60 releases never read the record',()=>{
  const f=fixture(),other={...f.release,release_id:'OTHER',sources:{...f.release.sources,native:{...f.release.sources.native,sha:S.parent}}};
  assert.equal(validateHp60Continuation(other,f.proposal,f.consumer,'finalize'),null);
});
test('final and abort receipts bind the exact published record',()=>{
  const f=fixture(),identity={...validateToolingAuthority(f.release,f.proposal,f.consumer,'finalize'),authority_sha:sha('child'),
    authority_ref:'refs/heads/codex/canonical-deployment-authority-v2'};
  const bound=hp60ContinuationReceipt(identity),read=()=>JSON.stringify(f.proposal);
  assert.deepEqual(bound.hp60_executor_continuation.record,f.record);
  assert.equal(bound.hp60_executor_continuation.record_sha256,f.record.record_sha256);
  assert.deepEqual(hp60ContinuationReceipt({executor_sha:P.pinned_sha}),{});
  for(const receipt of [{schema_version:'krm-deployment-receipt-v1',transaction_id:S.transaction,...bound},
    {schema_version:'krm-abort-receipt-v1',transaction_id:S.transaction,transaction_state:'ABORTED',...bound}])
    assert.equal(verifyHp60ContinuationReceipt(receipt,f.release,read),true);
  assert.equal(verifyHp60ContinuationReceipt({transaction_id:S.transaction},f.release,read),true);
  const tampered={transaction_id:S.transaction,hp60_executor_continuation:{...bound.hp60_executor_continuation,
    record:{...f.record,new_sha:sha('other')}}};
  assert.throws(()=>verifyHp60ContinuationReceipt(tampered,f.release,read),/V2_HP60_CONTINUATION_RECEIPT/);
  assert.throws(()=>verifyHp60ContinuationReceipt({transaction_id:'OTHER',...bound},f.release,read),/V2_HP60_CONTINUATION_RECEIPT/);
  assert.throws(()=>verifyHp60ContinuationReceipt({transaction_id:S.transaction,...bound},f.release,()=>JSON.stringify(f.parentAuthority)),
    /V2_HP60_CONTINUATION_RECEIPT_AUTHORITY/);
});
test('retained sealed tooling may differ only at record paths',()=>{
  const rows=['ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-hp60-successor.mjs'].map(p=>({path:p,sha256:h(p)}));
  const bundle={executor_tooling:rows,abort_tooling:[{path:'ops/ro-stack/krm-abort.mjs',sha256:h('abort')},
    {path:'ops/ro-stack/krm-abort-lineage.mjs',sha256:h('lineage')}],dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:h('helper')}};
  const current={'ops/ro-stack/krm-v2-authority.mjs':h('changed'),'ops/ro-stack/krm-hp60-successor.mjs':h('ops/ro-stack/krm-hp60-successor.mjs'),
    'ops/ro-stack/krm-abort.mjs':h('changed abort'),'ops/ro-stack/krm-abort-lineage.mjs':h('lineage'),'ops/ro-stack/dashboard-caller-job.ps1':h('helper')};
  const files=rows.map(r=>r.path),changed=['ops/ro-stack/krm-abort.mjs','ops/ro-stack/krm-v2-authority.mjs'];
  assert.equal(assertHp60RetainedTooling(bundle,files,p=>current[p],changed),true);
  assert.throws(()=>assertHp60RetainedTooling(bundle,files,p=>current[p],['ops/ro-stack/krm-v2-authority.mjs']),/RETAINED_TOOLING/);
  assert.throws(()=>assertHp60RetainedTooling(bundle,files,p=>({...current,'ops/ro-stack/krm-hp60-successor.mjs':h('x')})[p],changed),/RETAINED_TOOLING/);
});
test('CLI rejects test mode, wrong scope and publication without explicit execute before Git',async()=>{
  const base={action:'hp60-continuation-publish',owner:S.owner,transaction:S.transaction};
  await assert.rejects(hp60ContinuationAction(base),/EXPLICIT_PUBLICATION_REQUIRED/);
  await assert.rejects(hp60ContinuationAction({...base,execute:'true','test-mode':'true'}),/EXACT_SCOPE/);
  await assert.rejects(hp60ContinuationAction({...base,execute:'true',owner:'other'}),/EXACT_SCOPE/);
  await assert.rejects(hp60ContinuationAction({...base,execute:'true',transaction:'OTHER'}),/EXACT_SCOPE/);
  await assert.rejects(hp60ContinuationAction({...base,action:'hp60-continuation-prepare',execute:'true'}),/PREPARE_READ_ONLY/);
  await assert.rejects(hp60ContinuationAction({...base,action:'hp60-continuation-other'}),/ACTION/);
});
test('blob fingerprint reads committed LF bytes, not the CRLF working copy',t=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-blob-fp-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const run=args=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  run(['init','-b','main']);run(['config','user.name','Isolated KRM Test']);run(['config','user.email','fixture@example.invalid']);
  run(['config','core.autocrlf','false']);
  const roots=fixedExecutorIdentity(TOOL_ROOT).files.map(r=>r.path).filter(p=>!p.endsWith('.mjs'));
  for(const p of [...roots,'ops/ro-stack/krm-web-authority-publication.mjs','ops/ro-stack/krm-release-executor.mjs',
    'ops/ro-stack/krm-web-only-executor.mjs','ops/ro-stack/krm-release-data.mjs']){
    fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});fs.writeFileSync(path.join(root,p),'line one\nline two\n');
  }
  run(['add','-A']);run(['commit','-m','isolated LF graph']);const commit=run(['rev-parse','HEAD']);
  const lf=fixedExecutorIdentity(root).sha256;
  fs.writeFileSync(path.join(root,'ops/ro-stack/krm-release-data.mjs'),'line one\r\nline two\r\n');
  const crlf=fixedExecutorIdentity(root).sha256;
  assert.notEqual(crlf,lf);
  assert.equal(blobExecutorFingerprint(root,commit),lf);
});
test('real repository: pinned blob fingerprint and the PR #38/#39 scope are reproducible from Git objects',t=>{
  const main='fcfa60c19f57f490b577279a199719bbb5f39d0e';
  if(spawnSync('git',['-C',TOOL_ROOT,'cat-file','-e',main+'^{commit}'],{windowsHide:true}).status!==0)return t.skip('main base not present');
  assert.equal(hp60IsAncestor(TOOL_ROOT,P.pinned_sha,main),true);
  assert.equal(hp60IsAncestor(TOOL_ROOT,main,P.pinned_sha),false);
  const s=hp60SourceFacts(TOOL_ROOT,P.pinned_sha,main);
  assert.equal(s.pinned_fingerprint,P.pinned_fingerprint);
  assert.deepEqual(s.changed_paths,[...PR_FILES].sort());
  assert.ok(s.changed_paths.every(p=>HP60_CONTINUATION_PATHS.includes(p)));
  assert.match(s.diff_sha256,/^[A-F0-9]{64}$/);assert.notEqual(s.new_fingerprint,dataHash([]));
});
