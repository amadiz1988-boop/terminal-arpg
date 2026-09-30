import test from 'node:test';
import assert from 'node:assert/strict';
import * as complete from '../web-complete-manifest.mjs';
import {G95} from '../krm-web-only-admission.mjs';

const hash=c=>c.repeat(64);
function manifest(){
  const files=[...G95.replaced,...G95.added,'ops/ro-stack/dashboard/styles.css'].map(p=>({
    path:p,relative_path:p,sha256:hash('b'),candidate_sha256:hash('b'),size:1,source_class:'GIT_SOURCE',
    production_preimage:G95.added.includes(p)?'ABSENT':'PRESENT',
    production_preimage_sha256:G95.added.includes(p)?null:hash(G95.replaced.includes(p)?'a':'b')
  }));
  const m={schema_version:complete.schema,promotion_mode:G95.mode,candidate_commit:G95.sha,web_git_sha:G95.sha,
    candidate_native_commit:'5b8c789e1192d24ccfa75b1fb390116493210735',candidate_id:'G95_TEST',
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:G95.ref.slice(11),
    generated_at:'2026-09-30T13:04:00Z',asset_release:'existing-private-release',asset_package_sha256:hash('c'),
    asset_manifest_sha256:hash('d'),files,file_count:files.length,total_payload_bytes:files.length,removed_files:[],
    web_only_governance:{schema_version:G95.schema,owner_task_id:'G95_TEST_OWNER',transaction_id:'G95_TEST_TX',
      product_predecessor:'S15',product_fence:12,current_fence:13,
      native_sha:'5b8c789e1192d24ccfa75b1fb390116493210735',asset_sha:'591f755faef9cc235c2d4d5f009ca072dbcbf7e9',
      native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  m.manifest_digest=complete.manifestDigest(m);return m;
}
test('canonical complete-manifest header admits the exact G95 release shape',()=>{
  const m=manifest();assert.equal(complete.validateHeader(m).file_count,9);
});
test('full manifest retains all rows but mutation plan contains only eight G95 paths',()=>{
  const m=manifest();assert.deepEqual(complete.mutationRows(m).map(r=>r.path).sort(),[...G95.paths].sort());
  assert.equal(m.files.length,9);assert.equal(complete.mutationRows(m).filter(r=>r.production_preimage==='ABSENT').length,6);
});
for(const [name,change] of [
  ['unrelated Web mutation',m=>m.files.at(-1).production_preimage_sha256=hash('a')],
  ['missing ABSENT addition',m=>{m.files.splice(2,1);m.file_count--;m.total_payload_bytes--;}],
  ['Native restart',m=>m.web_only_governance.native_restart=true],
  ['wrong exact source',m=>{m.candidate_commit=m.web_git_sha='f'.repeat(40);}],
  ['wrong ref',m=>m.canonical_branch='main'],
  ['missing owner',m=>m.web_only_governance.owner_task_id=''],
  ['untyped authority claim',m=>delete m.web_only_governance]
])test('canonical G95 plan rejects '+name,()=>{
  const m=manifest();change(m);m.manifest_digest=complete.manifestDigest(m);
  assert.throws(()=>{complete.validateHeader(m);complete.mutationRows(m);},/G95_|COMPLETE_MANIFEST_HEADER_INVALID/);
});
test('ordinary complete manifest still includes every row in its mutation plan',()=>{
  const m=manifest();m.promotion_mode='NORMAL';m.canonical_branch='main';delete m.web_only_governance;
  m.manifest_digest=complete.manifestDigest(m);assert.deepEqual(complete.mutationRows(m),m.files);
});
